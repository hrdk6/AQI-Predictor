"""Exact official CPCB National Air Quality Index (NAQI, 2014) calculation & compliance audit."""

from __future__ import annotations

from typing import Dict, List, Optional, Tuple
import numpy as np
import pandas as pd

from .config import AQI_BUCKETS, CPCB_BREAKPOINTS

# Mapping from clean internal column names to CPCB breakpoint keys
INTERNAL_TO_CPCB_KEY: Dict[str, str] = {
    "pm25": "PM2.5",
    "pm10": "PM10",
    "no2": "NO2",
    "so2": "SO2",
    "co": "CO",
    "o3": "Ozone",
    "nh3": "NH3",
}


def compute_subindex_scalar(value: Optional[float], pollutant: str) -> Optional[float]:
    """Compute official CPCB linear sub-index for a single pollutant reading.

    Follows CPCB (2014) piecewise linear interpolation across standard breakpoints,
    with linear extrapolation above the final breakpoint capped at 500 only when
    explicitly requested by callers (here we match CPCB portal reporting: capped at 500
    for AQI output, raw extrapolation retained if desired via cap=False).
    """
    if value is None or not np.isfinite(value) or value < 0:
        return None
    bps = CPCB_BREAKPOINTS[pollutant]
    for c_lo, c_hi, i_lo, i_hi in bps:
        if value <= c_hi:
            # Handle continuous step transition using CPCB formulation
            si = i_lo + (value - c_lo) * (i_hi - i_lo) / (c_hi - c_lo)
            return float(np.clip(si, 0.0, 500.0))
    # Above upper breakpoint -> CPCB portal caps AQI at 500
    return 500.0


def compute_subindex_array(values: np.ndarray, pollutant: str, cap_500: bool = True) -> np.ndarray:
    """Vectorized official CPCB sub-index calculation for a NumPy array."""
    arr = np.asarray(values, dtype=np.float64)
    out = np.full(arr.shape, np.nan, dtype=np.float64)
    valid = np.isfinite(arr) & (arr >= 0.0)
    if not np.any(valid):
        return out

    bps = CPCB_BREAKPOINTS[pollutant]
    v = arr[valid]
    res = np.full(v.shape, np.nan, dtype=np.float64)
    assigned = np.zeros(v.shape, dtype=bool)

    for c_lo, c_hi, i_lo, i_hi in bps:
        mask = (~assigned) & (v <= c_hi)
        if np.any(mask):
            res[mask] = i_lo + (v[mask] - c_lo) * (i_hi - i_lo) / (c_hi - c_lo)
            assigned |= mask

    # Above final breakpoint
    above = ~assigned
    if np.any(above):
        c_lo, c_hi, i_lo, i_hi = bps[-1]
        if cap_500:
            res[above] = 500.0
        else:
            res[above] = i_lo + (v[above] - c_lo) * (i_hi - i_lo) / (c_hi - c_lo)

    out[valid] = np.clip(res, 0.0, 500.0) if cap_500 else np.maximum(res, 0.0)
    return out


def compute_naqi_dataframe(df: pd.DataFrame, enforce_min_three: bool = True) -> pd.DataFrame:
    """Compute CPCB sub-indices, NAQI, valid count, and dominant pollutant for a DataFrame.

    Statutory CPCB NAQI rule:
      - At least 3 pollutants must have valid readings, AND
      - At least one of them must be PM2.5 or PM10.
    """
    sub_cols: Dict[str, np.ndarray] = {}
    for col, key in INTERNAL_TO_CPCB_KEY.items():
        if col in df.columns:
            sub_cols[key] = compute_subindex_array(df[col].to_numpy(dtype=np.float64), key, cap_500=True)

    result = pd.DataFrame(index=df.index)
    if not sub_cols:
        result["calc_aqi"] = np.nan
        result["calc_valid_pollutants"] = 0
        result["calc_dominant_pollutant"] = None
        return result

    names = list(sub_cols.keys())
    mat = np.column_stack([sub_cols[k] for k in names])
    for k in names:
        result[f"si_{k.lower().replace('.', '')}"] = sub_cols[k]

    valid_mask = np.isfinite(mat)
    valid_count = valid_mask.sum(axis=1)
    result["calc_valid_pollutants"] = valid_count

    has_pm = np.zeros(len(df), dtype=bool)
    if "PM2.5" in sub_cols:
        has_pm |= np.isfinite(sub_cols["PM2.5"])
    if "PM10" in sub_cols:
        has_pm |= np.isfinite(sub_cols["PM10"])

    # Replace NaN with -inf for safe max/argmax
    mat_safe = np.where(valid_mask, mat, -np.inf)
    max_si = mat_safe.max(axis=1)
    arg_max = mat_safe.argmax(axis=1)

    eligible = (valid_count >= 3) & has_pm if enforce_min_three else (valid_count >= 1)
    result["calc_aqi"] = np.where(eligible & np.isfinite(max_si), np.round(max_si), np.nan)

    dom = np.array(names, dtype=object)[arg_max]
    dom = np.where(eligible & np.isfinite(max_si), dom, None)
    result["calc_dominant_pollutant"] = dom
    return result


def compute_naqi_single(readings: Dict[str, Optional[float]]) -> Dict:
    """Compute full statutory CPCB NAQI breakdown for a single set of pollutant readings.

    Accepts keys in either internal format (pm25, pm10, no2, so2, co, o3, nh3)
    or display format (PM2.5, PM10, NO2, SO2, CO, Ozone, NH3).
    """
    alias = {k.lower(): v for k, v in INTERNAL_TO_CPCB_KEY.items()}
    alias.update({v.lower(): v for v in INTERNAL_TO_CPCB_KEY.values()})
    alias["o3"] = "Ozone"
    alias["pm2_5"] = "PM2.5"

    sub_indices: Dict[str, float] = {}
    for raw_k, raw_v in readings.items():
        if raw_v is None:
            continue
        key = alias.get(raw_k.strip().lower())
        if key is None:
            continue
        si = compute_subindex_scalar(float(raw_v), key)
        if si is not None:
            sub_indices[key] = round(si, 1)

    has_pm = ("PM2.5" in sub_indices) or ("PM10" in sub_indices)
    valid_count = len(sub_indices)
    meets_statutory = (valid_count >= 3) and has_pm

    if valid_count == 0:
        return {
            "aqi": None,
            "category": None,
            "color": "#64748b",
            "advisory": "No valid pollutant readings supplied.",
            "dominant_pollutant": None,
            "sub_indices": {},
            "valid_pollutant_count": 0,
            "meets_cpcb_rule": False,
        }

    dom_pollutant, max_si = max(sub_indices.items(), key=lambda kv: kv[1])
    aqi_val = int(round(min(max_si, 500.0)))
    bucket = aqi_to_bucket(aqi_val)
    return {
        "aqi": aqi_val,
        "category": bucket["name"],
        "bucket_id": bucket["id"],
        "color": bucket["color"],
        "advisory": bucket["advisory"],
        "dominant_pollutant": dom_pollutant,
        "sub_indices": sub_indices,
        "valid_pollutant_count": valid_count,
        "meets_cpcb_rule": meets_statutory,
        "note": None if meets_statutory else "Indicative only: CPCB requires >=3 pollutants including PM2.5 or PM10.",
    }


def aqi_to_bucket_id(aqi: float) -> int:
    """Map numeric AQI [0, 500] to CPCB bucket id 0..5."""
    if aqi <= 50:
        return 0
    if aqi <= 100:
        return 1
    if aqi <= 200:
        return 2
    if aqi <= 300:
        return 3
    if aqi <= 400:
        return 4
    return 5


def aqi_to_bucket_id_array(aqi: np.ndarray) -> np.ndarray:
    """Vectorized mapping of AQI values to bucket ids 0..5."""
    arr = np.asarray(aqi, dtype=np.float64)
    return np.digitize(arr, bins=[50.00001, 100.00001, 200.00001, 300.00001, 400.00001]).astype(np.int64)


def aqi_to_bucket(aqi: float) -> Dict:
    """Return full bucket metadata dictionary for an AQI value."""
    return AQI_BUCKETS[aqi_to_bucket_id(aqi)]
