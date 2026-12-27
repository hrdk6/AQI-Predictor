"""Strictly causal spatio-temporal feature engineering for India AQI forecasting.

Design guarantee:
    Every feature computed for anchor row (city_key, date=t) uses ONLY information
    available at or before day t (<= t). Targets are strictly future AQI at t+h (h >= 1),
    verified against actual calendar day shifts (NOT naive row shifts across missing dates!).
"""

from __future__ import annotations

from typing import Dict, List, Tuple

import numpy as np
import pandas as pd

from .config import DIWALI_DATES, STUBBLE_SOURCE_STATES

# Feature group registry for systematic ablation studies
FEATURE_GROUPS: Dict[str, List[str]] = {}


def _haversine_matrix_km(lats: np.ndarray, lons: np.ndarray) -> np.ndarray:
    """Pairwise great-circle distance matrix in km."""
    R = 6371.0
    lat1 = np.radians(lats)[:, None]
    lat2 = np.radians(lats)[None, :]
    lon1 = np.radians(lons)[:, None]
    lon2 = np.radians(lons)[None, :]
    dlat = lat2 - lat1
    dlon = lon2 - lon1
    a = np.sin(dlat / 2.0) ** 2 + np.cos(lat1) * np.cos(lat2) * np.sin(dlon / 2.0) ** 2
    return 2.0 * R * np.arcsin(np.sqrt(np.clip(a, 0.0, 1.0)))


def _bearing_matrix_rad(lats: np.ndarray, lons: np.ndarray) -> np.ndarray:
    """Bearing FROM city j TO city i (in radians, 0=North, pi/2=East)."""
    lat_j = np.radians(lats)[None, :]  # source j
    lat_i = np.radians(lats)[:, None]  # target i
    dlon = np.radians(lons)[:, None] - np.radians(lons)[None, :]
    y = np.sin(dlon) * np.cos(lat_i)
    x = np.cos(lat_j) * np.sin(lat_i) - np.sin(lat_j) * np.cos(lat_i) * np.cos(dlon)
    return np.arctan2(y, x)


def _compute_diwali_proximity(dates: pd.Series) -> np.ndarray:
    """Signed days from nearest Diwali date (e.g., 0 = Diwali day, +1 = day after)."""
    diwali_ord = np.array([pd.Timestamp(d).toordinal() for d in DIWALI_DATES], dtype=np.int64)
    d_ord = dates.map(pd.Timestamp.toordinal).to_numpy(dtype=np.int64)
    diffs = d_ord[:, None] - diwali_ord[None, :]
    idx = np.abs(diffs).argmin(axis=1)
    return diffs[np.arange(len(d_ord)), idx]


def _reindex_city_daily(df: pd.DataFrame) -> pd.DataFrame:
    """Insert explicit calendar grid per city so shifts/rolling are TRUE calendar days (never jumping gaps!)."""
    # Only span each city's [first_date, last_date] so we don't explode memory with pre-launch years
    grids = []
    for ck, g in df.groupby("city_key", sort=False):
        dmin, dmax = g["date"].min(), g["date"].max()
        idx = pd.date_range(dmin, dmax, freq="D")
        gg = pd.DataFrame({"city_key": ck, "date": idx})
        grids.append(gg)
    full_grid = pd.concat(grids, ignore_index=True)

    merged = full_grid.merge(df, on=["city_key", "date"], how="left")
    # Forward-fill static metadata within city
    static_cols = ["state", "city", "display_name", "airshed", "lat", "lon", "coord_source"]
    for c in static_cols:
        if c in merged.columns:
            merged[c] = merged.groupby("city_key")[c].ffill().bfill()
    merged["is_observed_aqi"] = merged["aqi"].notna()
    return merged


def _build_spatial_neighbor_features(
    df: pd.DataFrame, k_neighbors: int = 8, max_dist_km: float = 500.0
) -> pd.DataFrame:
    """Compute strictly causal day-t spatial neighbor & upwind-aligned transport features.

    For each target city i on day t, computes:
      - Inverse-distance weighted (1/d^2) neighbor AQI & PM2.5 (from day t, strictly <= t!)
      - Regional max neighbor AQI & PM2.5 within 250 km (detects approaching dust/smoke plumes!)
      - Upwind-weighted neighbor AQI & PM2.5 aligned with target city's observed wind vector
      - Stubble-corridor (Punjab/Haryana) mean PM2.5 & AQI lag signal for North Indian receptor cities
      - Delta: city AQI - spatial neighbor AQI (local spike vs regional air-mass episode!)
      - Distance-weighted neighbor AQI trend (today minus 2 days ago)
    """
    cities = (
        df[["city_key", "state", "lat", "lon"]]
        .drop_duplicates("city_key")
        .dropna(subset=["lat", "lon"])
        .sort_values("city_key")
        .reset_index(drop=True)
    )
    ck_list = cities["city_key"].tolist()
    n_c = len(ck_list)
    lats = cities["lat"].to_numpy(dtype=np.float64)
    lons = cities["lon"].to_numpy(dtype=np.float64)
    states = cities["state"].to_numpy()

    dist_km = _haversine_matrix_km(lats, lons)
    np.fill_diagonal(dist_km, np.inf)
    # Bearing FROM j TO i (direction wind must blow TO carry pollution from j to i)
    bearing_j_to_i = _bearing_matrix_rad(lats, lons)
    # Unit vector of bearing FROM j TO i: (sin=east, cos=north)
    bj_e = np.sin(bearing_j_to_i)
    bj_n = np.cos(bearing_j_to_i)

    # Precompute static IDW weights for top-k neighbors within max_dist_km
    w_idw = np.zeros((n_c, n_c), dtype=np.float64)
    w_near = np.zeros((n_c, n_c), dtype=np.float64)
    for i in range(n_c):
        d_row = dist_km[i]
        valid = np.where(d_row <= max_dist_km)[0]
        if len(valid) > 0:
            order = valid[np.argsort(d_row[valid])][:k_neighbors]
            w_idw[i, order] = 1.0 / np.maximum(d_row[order], 15.0) ** 1.5
            near = valid[d_row[valid] <= 250.0]
            if len(near) > 0:
                w_near[i, near] = 1.0

    # Pivot daily matrices (dates x cities)
    pivot_aqi = df.pivot(index="date", columns="city_key", values="aqi").reindex(columns=ck_list)
    pivot_pm25 = df.pivot(index="date", columns="city_key", values="pm25").reindex(columns=ck_list)
    pivot_u = df.pivot(index="date", columns="city_key", values="wind_u").reindex(columns=ck_list)
    pivot_v = df.pivot(index="date", columns="city_key", values="wind_v").reindex(columns=ck_list)

    dates = pivot_aqi.index
    A = pivot_aqi.to_numpy(dtype=np.float64)  # (T, C)
    P = pivot_pm25.to_numpy(dtype=np.float64)
    U = pivot_u.to_numpy(dtype=np.float64)  # eastward wind component at target city
    V = pivot_v.to_numpy(dtype=np.float64)  # northward wind component at target city

    A_valid = np.isfinite(A).astype(np.float64)
    A_zero = np.where(np.isfinite(A), A, 0.0)
    P_valid = np.isfinite(P).astype(np.float64)
    P_zero = np.where(np.isfinite(P), P, 0.0)

    # Vectorized IDW neighbor AQI and PM2.5 (matrix multiply: (T, C) @ (C, C).T!)
    num_a = A_zero @ w_idw.T
    den_a = A_valid @ w_idw.T
    nbr_aqi_idw = np.divide(num_a, den_a, out=np.full_like(num_a, np.nan), where=den_a > 1e-12)

    num_p = P_zero @ w_idw.T
    den_p = P_valid @ w_idw.T
    nbr_pm25_idw = np.divide(num_p, den_p, out=np.full_like(num_p, np.nan), where=den_p > 1e-12)

    # Neighbor count reporting
    nbr_count_250 = A_valid @ w_near.T

    # Regional IDW trend (day t vs day t-2)
    nbr_aqi_lag2 = np.roll(nbr_aqi_idw, 2, axis=0)
    nbr_aqi_lag2[:2, :] = np.nan
    nbr_aqi_trend_2d = nbr_aqi_idw - nbr_aqi_lag2

    # Regional max neighbor AQI within 250 km (only compute across precomputed neighbor indices)
    near_lists = [np.where(w_near[i] > 0)[0] for i in range(n_c)]
    nbr_aqi_max250 = np.full_like(A, np.nan)
    for i, idxs in enumerate(near_lists):
        if len(idxs) > 0:
            sub = A[:, idxs]
            has_any = np.any(np.isfinite(sub), axis=1)
            if np.any(has_any):
                nbr_aqi_max250[has_any, i] = np.nanmax(sub[has_any], axis=1)

    # Upwind-aligned neighbor AQI: weight = w_idw[i, j] * max(0, cos(angle(wind_i, bearing j->i)))
    # Note: wind vector (U[t,i], V[t,i]) points WHERE wind blows TO.
    # If bearing j->i aligns with (U, V), then j is UPWIND of i!
    spd = np.sqrt(np.where(np.isfinite(U) & np.isfinite(V), U**2 + V**2, np.nan))
    u_unit = np.divide(U, spd, out=np.zeros_like(U), where=(np.isfinite(spd) & (spd > 0.2)))
    v_unit = np.divide(V, spd, out=np.zeros_like(V), where=(np.isfinite(spd) & (spd > 0.2)))
    # Fast per-city dot product across top-k neighbors (k<=8, super fast!)
    upwind_aqi = np.full_like(A, np.nan)
    upwind_pm25 = np.full_like(P, np.nan)
    for i in range(n_c):
        idxs = np.where(w_idw[i] > 0)[0]
        if len(idxs) == 0:
            continue
        base_w = w_idw[i, idxs][None, :]  # (1, K)
        # cos_align: (T, K)
        cos_align = u_unit[:, i : i + 1] * bj_e[i, idxs][None, :] + v_unit[:, i : i + 1] * bj_n[i, idxs][None, :]
        # Smooth positive directional alignment (keep slight baseline 0.05 if wind calm/missing)
        dir_w = np.where(np.isfinite(spd[:, i : i + 1]) & (spd[:, i : i + 1] > 0.2), np.maximum(0.0, cos_align) + 0.05, 1.0)
        eff_w = base_w * dir_w
        wa = eff_w * A_valid[:, idxs]
        da = wa.sum(axis=1)
        upwind_aqi[:, i] = np.divide((eff_w * A_zero[:, idxs]).sum(axis=1), da, out=np.full(len(dates), np.nan), where=da > 1e-12)
        wp = eff_w * P_valid[:, idxs]
        dp = wp.sum(axis=1)
        upwind_pm25[:, i] = np.divide((eff_w * P_zero[:, idxs]).sum(axis=1), dp, out=np.full(len(dates), np.nan), where=dp > 1e-12)

    # Stubble source belt (Punjab & Haryana) mean AQI & PM2.5 (national synoptic smoke signal, weighted by inverse distance to target!)
    stubble_mask = np.isin(states, list(STUBBLE_SOURCE_STATES))
    stubble_mean_aqi = np.nanmean(A[:, stubble_mask], axis=1) if stubble_mask.any() else np.full(len(dates), np.nan)
    stubble_mean_pm25 = np.nanmean(P[:, stubble_mask], axis=1) if stubble_mask.any() else np.full(len(dates), np.nan)
    # Distance to centroid of Punjab/Haryana (~30.4N, 75.8E)
    dist_stubble = np.sqrt(((lats - 30.4) * 111.0) ** 2 + ((lons - 75.8) * 96.0) ** 2)
    stubble_prox = np.exp(-dist_stubble / 450.0)  # strong for Delhi/NCR/UP, tiny for Chennai/Kochi
    stubble_aqi_weighted = stubble_mean_aqi[:, None] * stubble_prox[None, :]
    stubble_pm25_weighted = stubble_mean_pm25[:, None] * stubble_prox[None, :]

    # Melt back cleanly to long table
    def _unpivot(mat: np.ndarray, col_name: str) -> pd.Series:
        return pd.DataFrame(mat, index=dates, columns=ck_list).stack(future_stack=True).rename(col_name)

    spatial_df = pd.concat(
        [
            _unpivot(nbr_aqi_idw, "nbr_aqi_idw"),
            _unpivot(nbr_pm25_idw, "nbr_pm25_idw"),
            _unpivot(nbr_aqi_max250, "nbr_aqi_max250"),
            _unpivot(nbr_aqi_trend_2d, "nbr_aqi_trend_2d"),
            _unpivot(nbr_count_250, "nbr_count_250"),
            _unpivot(upwind_aqi, "upwind_aqi"),
            _unpivot(upwind_pm25, "upwind_pm25"),
            _unpivot(stubble_aqi_weighted, "stubble_belt_aqi_signal"),
            _unpivot(stubble_pm25_weighted, "stubble_belt_pm25_signal"),
        ],
        axis=1,
    ).reset_index()
    spatial_df.columns = ["date", "city_key"] + list(spatial_df.columns[2:])
    return spatial_df


def build_feature_table(
    panel: pd.DataFrame,
    horizons: List[int] = [1, 3, 7],
    train_end: str = "2024-12-31",
) -> Tuple[pd.DataFrame, Dict[str, List[str]]]:
    """Build full leak-free modeling table with exact calendar-day targets y_h{h}."""
    print(f"Building calendar-regularized spatio-temporal features for {panel['city_key'].nunique()} cities...")
    base = _reindex_city_daily(panel.sort_values(["city_key", "date"]).copy())
    base = base.sort_values(["city_key", "date"]).reset_index(drop=True)
    g = base.groupby("city_key", sort=False)

    # 1. Exact calendar-day targets (future AQI at t + h)
    for h in horizons:
        base[f"target_h{h}"] = g["aqi"].shift(-h)
        # Residual target vs today's AQI (useful for optional residual modeling / spike metrics)
        base[f"target_delta_h{h}"] = base[f"target_h{h}"] - base["aqi"]

    # 2. Temporal / AQI autoregressive & trajectory features (Group: lags)
    base["aqi_t0"] = base["aqi"]
    lag_feats = ["aqi_t0"]
    for lag in [1, 2, 3, 5, 7, 14, 21, 28]:
        c = f"aqi_lag{lag}"
        base[c] = g["aqi"].shift(lag)
        lag_feats.append(c)

    for w in [3, 7, 14, 30]:
        s_rm = g["aqi"].transform(lambda s: s.rolling(w, min_periods=max(1, w // 2)).mean())
        s_rs = g["aqi"].transform(lambda s: s.rolling(w, min_periods=max(2, w // 2)).std())
        s_rmax = g["aqi"].transform(lambda s: s.rolling(w, min_periods=max(1, w // 2)).max())
        s_rmin = g["aqi"].transform(lambda s: s.rolling(w, min_periods=max(1, w // 2)).min())
        base[f"aqi_roll_mean_{w}d"] = s_rm
        base[f"aqi_roll_std_{w}d"] = s_rs
        base[f"aqi_roll_max_{w}d"] = s_rmax
        base[f"aqi_roll_min_{w}d"] = s_rmin
        lag_feats.extend([f"aqi_roll_mean_{w}d", f"aqi_roll_std_{w}d", f"aqi_roll_max_{w}d", f"aqi_roll_min_{w}d"])

    # Exponentially weighted moving averages (recency-weighted)
    for span in [3, 7, 14]:
        c = f"aqi_ewm_{span}d"
        base[c] = g["aqi"].transform(lambda s: s.ewm(span=span, min_periods=1).mean())
        lag_feats.append(c)

    # Momentum, acceleration, volatility & ratio signals
    base["aqi_diff_1d"] = base["aqi_t0"] - base["aqi_lag1"]
    base["aqi_diff_3d"] = base["aqi_t0"] - base["aqi_lag3"]
    base["aqi_diff_7d"] = base["aqi_t0"] - base["aqi_lag7"]
    base["aqi_accel_1d"] = (base["aqi_t0"] - base["aqi_lag1"]) - (base["aqi_lag1"] - base["aqi_lag2"])
    base["aqi_ratio_to_7d"] = base["aqi_t0"] / (base["aqi_roll_mean_7d"] + 1.0)
    base["aqi_ratio_to_30d"] = base["aqi_t0"] / (base["aqi_roll_mean_30d"] + 1.0)
    base["aqi_zscore_30d"] = (base["aqi_t0"] - base["aqi_roll_mean_30d"]) / (base["aqi_roll_std_30d"] + 1.0)
    base["aqi_cv_7d"] = base["aqi_roll_std_7d"] / (base["aqi_roll_mean_7d"] + 1.0)
    base["aqi_prev_year_same_day"] = g["aqi"].shift(365)
    base["aqi_prev_year_roll7"] = g["aqi"].shift(365).groupby(base["city_key"]).transform(
        lambda s: s.rolling(15, center=False, min_periods=3).mean()
    )
    lag_feats.extend(
        [
            "aqi_diff_1d", "aqi_diff_3d", "aqi_diff_7d", "aqi_accel_1d",
            "aqi_ratio_to_7d", "aqi_ratio_to_30d", "aqi_zscore_30d", "aqi_cv_7d",
            "aqi_prev_year_same_day", "aqi_prev_year_roll7",
        ]
    )

    # 3. Pollutant chemistry, sub-indices & intra-city dispersion (Group: pollutants)
    poll_cols = ["pm25", "pm10", "no", "no2", "nox", "nh3", "so2", "co", "o3", "benzene", "toluene", "xylene"]
    si_cols = [c for c in ["si_pm25", "si_pm10", "si_no2", "si_so2", "si_co", "si_o3", "si_nh3"] if c in base.columns]
    poll_feats = [c for c in poll_cols if c in base.columns] + si_cols

    # Lags & rolling for primary particulate/gas drivers
    for pcol in ["pm25", "pm10", "no2", "o3", "co", "so2"]:
        if pcol not in base.columns:
            continue
        base[f"{pcol}_lag1"] = g[pcol].shift(1)
        base[f"{pcol}_roll3"] = g[pcol].transform(lambda s: s.rolling(3, min_periods=1).mean())
        base[f"{pcol}_roll7"] = g[pcol].transform(lambda s: s.rolling(7, min_periods=2).mean())
        base[f"{pcol}_diff1"] = base[pcol] - base[f"{pcol}_lag1"]
        poll_feats.extend([f"{pcol}_lag1", f"{pcol}_roll3", f"{pcol}_roll7", f"{pcol}_diff1"])

    # Atmospheric chemistry source-signature ratios
    base["ratio_pm25_pm10"] = np.clip(base["pm25"] / (base["pm10"] + 1.0), 0.0, 2.0)
    base["ratio_no2_no"] = np.clip(base["no2"] / (base["no"] + 1.0), 0.0, 30.0)
    base["ratio_nox_co"] = np.clip(base["nox"] / (base["co"] + 0.05), 0.0, 500.0)
    base["ratio_so2_pm25"] = np.clip(base["so2"] / (base["pm25"] + 1.0), 0.0, 10.0)
    base["ratio_o3_no2"] = np.clip(base["o3"] / (base["no2"] + 1.0), 0.0, 30.0)
    base["pm25_station_spread"] = base["pm25_station_std"]
    base["pm25_station_skew"] = (base["pm25_station_max"] - base["pm25"]) / (base["pm25"] + 1.0)
    base["aqi_station_spread"] = base["aqi_station_std"]
    base["aqi_station_range"] = base["aqi_station_max"] - base["aqi_station_min"]
    base["n_stations_active"] = base["n_stations_active"]
    base["n_stations_aqi"] = base["n_stations_aqi"]
    # How close is the 2nd highest sub-index to the max (indicates multi-pollutant cocktail)?
    if len(si_cols) >= 2:
        si_mat = base[si_cols].to_numpy(dtype=np.float64)
        si_sorted = np.sort(np.where(np.isfinite(si_mat), si_mat, -1.0), axis=1)
        base["si_max"] = np.where(si_sorted[:, -1] >= 0, si_sorted[:, -1], np.nan)
        base["si_second"] = np.where(si_sorted[:, -2] >= 0, si_sorted[:, -2], np.nan)
        base["si_margin"] = base["si_max"] - base["si_second"]
        base["si_ratio_top2"] = base["si_second"] / (base["si_max"] + 1.0)
        poll_feats.extend(["si_max", "si_second", "si_margin", "si_ratio_top2"])

    poll_feats.extend(
        [
            "ratio_pm25_pm10", "ratio_no2_no", "ratio_nox_co", "ratio_so2_pm25", "ratio_o3_no2",
            "pm25_station_spread", "pm25_station_skew", "aqi_station_spread", "aqi_station_range",
            "n_stations_active", "n_stations_aqi",
        ]
    )

    # 4. Meteorological physics features (Group: meteorology)
    met_base = ["temp_c", "rh", "wind_speed", "wind_dir_deg", "wind_u", "wind_v", "rain_daily_mm", "solar_rad", "pressure_mmhg", "vws"]
    met_feats = [c for c in met_base if c in base.columns]
    # Wind direction cyclical encoding
    wd_rad = np.radians(base["wind_dir_deg"])
    base["wind_dir_sin"] = np.sin(wd_rad)
    base["wind_dir_cos"] = np.cos(wd_rad)
    # Atmospheric stagnation & ventilation proxies
    base["stagnation_index"] = 1.0 / (base["wind_speed"].clip(lower=0.0) + 0.5)
    base["dew_point_proxy"] = base["temp_c"] - ((100.0 - base["rh"].clip(0, 100)) / 5.0)
    # Magnus saturation vapor pressure proxy (hPa) & actual vapor pressure
    es = 6.112 * np.exp((17.67 * base["temp_c"]) / (base["temp_c"] + 243.5))
    base["vapor_pressure_hpa"] = es * (base["rh"].clip(0, 100) / 100.0)
    # Thermal-photochemical & inversion proxies
    base["cold_calm_inversion"] = (base["temp_c"].clip(upper=30.0) < 16.0).astype(np.float32) * base["stagnation_index"]
    base["pm25_x_stagnation"] = base["pm25"] * base["stagnation_index"]
    base["rain_flag"] = (base["rain_daily_mm"] > 0.5).astype(np.float32)
    base["rain_sum_3d"] = g["rain_daily_mm"].transform(lambda s: s.fillna(0).rolling(3, min_periods=1).sum())
    base["rain_sum_7d"] = g["rain_daily_mm"].transform(lambda s: s.fillna(0).rolling(7, min_periods=1).sum())
    base["wind_mean_3d"] = g["wind_speed"].transform(lambda s: s.rolling(3, min_periods=1).mean())
    base["temp_mean_3d"] = g["temp_c"].transform(lambda s: s.rolling(3, min_periods=1).mean())
    base["temp_diff_3d"] = base["temp_c"] - g["temp_c"].shift(3)
    base["rh_diff_1d"] = base["rh"] - g["rh"].shift(1)
    base["pressure_diff_1d"] = base["pressure_mmhg"] - g["pressure_mmhg"].shift(1)
    base["pressure_diff_3d"] = base["pressure_mmhg"] - g["pressure_mmhg"].shift(3)
    base["wind_diff_1d"] = base["wind_speed"] - g["wind_speed"].shift(1)
    base["solar_mean_3d"] = g["solar_rad"].transform(lambda s: s.rolling(3, min_periods=1).mean())
    met_feats.extend(
        [
            "wind_dir_sin", "wind_dir_cos", "stagnation_index", "dew_point_proxy",
            "vapor_pressure_hpa", "cold_calm_inversion", "pm25_x_stagnation",
            "rain_flag", "rain_sum_3d", "rain_sum_7d", "wind_mean_3d", "temp_mean_3d",
            "temp_diff_3d", "rh_diff_1d", "pressure_diff_1d", "pressure_diff_3d",
            "wind_diff_1d", "solar_mean_3d",
        ]
    )

    # 5. Calendar, Cyclical, Indian Seasonal & Festival Domain Features (Group: calendar)
    doy = base["date"].dt.dayofyear.to_numpy(dtype=np.float64)
    month = base["date"].dt.month.to_numpy(dtype=np.int32)
    dow = base["date"].dt.dayofweek.to_numpy(dtype=np.int32)
    year = base["date"].dt.year.to_numpy(dtype=np.int32)

    base["doy_sin"] = np.sin(2.0 * np.pi * doy / 365.25)
    base["doy_cos"] = np.cos(2.0 * np.pi * doy / 365.25)
    base["doy_sin2"] = np.sin(4.0 * np.pi * doy / 365.25)
    base["doy_cos2"] = np.cos(4.0 * np.pi * doy / 365.25)
    base["dow"] = dow
    base["dow_sin"] = np.sin(2.0 * np.pi * dow / 7.0)
    base["dow_cos"] = np.cos(2.0 * np.pi * dow / 7.0)
    base["is_weekend"] = (dow >= 5).astype(np.float32)
    base["month"] = month
    base["year_centered"] = year - 2022
    # Indian atmospheric regime flags
    base["is_monsoon"] = np.isin(month, [6, 7, 8, 9]).astype(np.float32)
    base["is_post_monsoon_stubble"] = np.isin(month, [10, 11]).astype(np.float32)
    base["is_winter_inversion"] = np.isin(month, [11, 12, 1]).astype(np.float32)
    base["is_pre_monsoon_dust"] = np.isin(month, [3, 4, 5]).astype(np.float32)

    # Exact astronomical Diwali proximity (known far in advance — completely causal!)
    diwali_days = _compute_diwali_proximity(base["date"])
    base["days_from_diwali"] = np.clip(diwali_days, -30, 30)
    base["is_diwali_window"] = ((diwali_days >= -3) & (diwali_days <= 5)).astype(np.float32)
    base["diwali_gaussian_peak"] = np.exp(-0.5 * ((diwali_days - 1.0) / 2.2) ** 2)
    # Also Diwali proximity at horizon t+h (calendar date t+h is known deterministically!)
    for h in horizons:
        dd_h = _compute_diwali_proximity(base["date"] + pd.Timedelta(days=h))
        base[f"target_diwali_peak_h{h}"] = np.exp(-0.5 * ((dd_h - 1.0) / 2.2) ** 2)
        doy_h = (base["date"] + pd.Timedelta(days=h)).dt.dayofyear.to_numpy(dtype=np.float64)
        base[f"target_doy_sin_h{h}"] = np.sin(2.0 * np.pi * doy_h / 365.25)
        base[f"target_doy_cos_h{h}"] = np.cos(2.0 * np.pi * doy_h / 365.25)
        base[f"target_is_weekend_h{h}"] = ((base["date"] + pd.Timedelta(days=h)).dt.dayofweek >= 5).astype(np.float32)

    cal_feats = [
        "doy_sin", "doy_cos", "doy_sin2", "doy_cos2",
        "dow", "dow_sin", "dow_cos", "is_weekend", "month", "year_centered",
        "is_monsoon", "is_post_monsoon_stubble", "is_winter_inversion", "is_pre_monsoon_dust",
        "days_from_diwali", "is_diwali_window", "diwali_gaussian_peak",
    ]

    # 6. Causal Spatial Neighbor & Upwind Transport Features (Group: spatial)
    print("Computing causal inverse-distance & upwind-aligned spatial neighbor features...")
    spatial_df = _build_spatial_neighbor_features(base, k_neighbors=8, max_dist_km=500.0)
    base = base.merge(spatial_df, on=["date", "city_key"], how="left")
    base["aqi_minus_nbr"] = base["aqi_t0"] - base["nbr_aqi_idw"]
    base["aqi_ratio_nbr"] = base["aqi_t0"] / (base["nbr_aqi_idw"] + 1.0)
    base["upwind_minus_local"] = base["upwind_aqi"] - base["aqi_t0"]
    base["pm25_minus_nbr"] = base["pm25"] - base["nbr_pm25_idw"]

    # Geographic coordinates & coastal/elevation proxies
    spatial_feats = [
        "lat", "lon", "nbr_aqi_idw", "nbr_pm25_idw", "nbr_aqi_max250",
        "nbr_aqi_trend_2d", "nbr_count_250", "upwind_aqi", "upwind_pm25",
        "stubble_belt_aqi_signal", "stubble_belt_pm25_signal",
        "aqi_minus_nbr", "aqi_ratio_nbr", "upwind_minus_local", "pm25_minus_nbr",
    ]

    # 7. Leak-Free Train-Only Climatology Prior (fit strictly on date <= train_end!)
    train_mask = base["date"] <= pd.Timestamp(train_end)
    tr = base.loc[train_mask & base["is_observed_aqi"]].copy()
    city_mean = tr.groupby("city_key")["aqi"].mean()
    city_std = tr.groupby("city_key")["aqi"].std().fillna(tr["aqi"].std())
    city_mo_mean = tr.groupby(["city_key", "month"])["aqi"].mean()
    airshed_mo_mean = tr.groupby(["airshed", "month"])["aqi"].mean()
    global_mean = float(tr["aqi"].mean())

    base["clim_city_mean"] = base["city_key"].map(city_mean).fillna(base["airshed"].map(tr.groupby("airshed")["aqi"].mean())).fillna(global_mean)
    base["clim_city_std"] = base["city_key"].map(city_std).fillna(float(tr["aqi"].std()))
    # Map (city_key, month) with fallback to (airshed, month) -> global
    cm_idx = pd.MultiIndex.from_frame(base[["city_key", "month"]])
    am_idx = pd.MultiIndex.from_frame(base[["airshed", "month"]])
    base["clim_city_month"] = city_mo_mean.reindex(cm_idx).to_numpy()
    as_mo_arr = airshed_mo_mean.reindex(am_idx).to_numpy()
    base["clim_city_month"] = np.where(np.isfinite(base["clim_city_month"]), base["clim_city_month"], as_mo_arr)
    base["clim_city_month"] = np.where(np.isfinite(base["clim_city_month"]), base["clim_city_month"], global_mean)
    base["aqi_anom_vs_clim"] = base["aqi_t0"] - base["clim_city_month"]
    # Seasonal climatology at target month t+h!
    for h in horizons:
        tmo = (base["date"] + pd.Timedelta(days=h)).dt.month
        tm_idx = pd.MultiIndex.from_arrays([base["city_key"], tmo])
        ta_idx = pd.MultiIndex.from_arrays([base["airshed"], tmo])
        arr = city_mo_mean.reindex(tm_idx).to_numpy()
        arr2 = airshed_mo_mean.reindex(ta_idx).to_numpy()
        arr = np.where(np.isfinite(arr), arr, arr2)
        arr = np.where(np.isfinite(arr), arr, global_mean)
        base[f"clim_target_month_h{h}"] = arr

    clim_feats = ["clim_city_mean", "clim_city_std", "clim_city_month", "aqi_anom_vs_clim"]

    # Keep only rows where anchor day t is actually observed (we forecast FROM real observations!)
    feat_df = base[base["is_observed_aqi"]].drop(columns=["is_observed_aqi"]).reset_index(drop=True)

    # Encode categoricals consistently as category / int codes
    for cat_c in ["city_key", "state", "airshed"]:
        feat_df[f"{cat_c}_cat"] = feat_df[cat_c].astype("category")

    groups = {
        "lags": lag_feats,
        "pollutants": poll_feats,
        "meteorology": met_feats,
        "calendar": cal_feats,
        "spatial": spatial_feats,
        "climatology": clim_feats,
    }
    print(f"Feature table ready: {len(feat_df):,} rows | groups: { {k: len(v) for k, v in groups.items()} }")
    return feat_df, groups
