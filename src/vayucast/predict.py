"""Production Inference Engine for VayuCast India (Ensemble + VayuNet + Conformal + Local SHAP + What-If)."""

from __future__ import annotations

import json
import threading
from typing import Dict, List, Optional

import joblib
import numpy as np
import pandas as pd
import shap
import torch

from .config import (
    AQI_BUCKETS,
    DATA_PROCESSED,
    HOURLY_HORIZONS,
    HORIZONS,
    MODELS_DIR,
    REPORTS_DIR,
)
from .cpcb_naqi import aqi_to_bucket, compute_naqi_single, compute_subindex_scalar
from .vayunet import VayuNet


def apply_conformal(
    lo: np.ndarray, hi: np.ndarray, groups: np.ndarray, cal: Dict
) -> tuple[np.ndarray, np.ndarray]:
    """Apply air-shed-stratified Mondrian conformal offsets to raw quantile bounds."""
    offsets = np.array(
        [cal["airshed_offsets"].get(str(g), cal["global_offset"]) for g in groups],
        dtype=np.float64,
    )
    return np.clip(lo - offsets, 0.0, 500.0), np.clip(hi + offsets, 0.0, 500.0)


def _safe_float(v, default=None):
    try:
        f = float(v)
        return round(f, 2) if np.isfinite(f) else default
    except (TypeError, ValueError):
        return default


def _sanitize_for_json(obj):
    if isinstance(obj, dict):
        return {k: _sanitize_for_json(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_sanitize_for_json(v) for v in obj]
    if isinstance(obj, (np.integer,)):
        return int(obj)
    if isinstance(obj, (np.floating, float)):
        return None if not np.isfinite(obj) else round(float(obj), 4)
    if isinstance(obj, (np.bool_,)):
        return bool(obj)
    return obj


class VayuCastEngine:
    """Thread-safe singleton inference engine serving real CPCB data & trained ensembles."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.ready = False
        self.cities_df: pd.DataFrame = pd.DataFrame()
        self.city_daily: pd.DataFrame = pd.DataFrame()
        self.feat_2026: pd.DataFrame = pd.DataFrame()
        self.diurnal_df: pd.DataFrame = pd.DataFrame()
        self.hourly_wide: pd.DataFrame = pd.DataFrame()
        self.daily_models: Dict = {}
        self.hourly_models: Dict = {}
        self.vayunet: Optional[VayuNet] = None
        self.vn_ckpt: Optional[Dict] = None
        self.shap_explainer_h1 = None
        self.reports: Dict = {}
        self.latest_date: Optional[pd.Timestamp] = None
        self._city_feat_index: Dict[str, pd.DataFrame] = {}
        self._city_last_obs: pd.DataFrame = pd.DataFrame()

    def load(self) -> None:
        with self._lock:
            if self.ready:
                return
            self.cities_df = pd.read_parquet(DATA_PROCESSED / "city_coords.parquet")
            self.city_daily = pd.read_parquet(
                DATA_PROCESSED / "city_daily.parquet",
                columns=[
                    "city_key", "display_name", "state", "city", "airshed", "lat", "lon",
                    "date", "aqi", "aqi_bucket", "prominent_primary", "prominent_params",
                    "pm25", "pm10", "no2", "so2", "co", "o3", "nh3",
                    "temp_c", "rh", "wind_speed", "wind_dir_deg", "rain_daily_mm",
                    "calc_aqi", "calc_dominant_pollutant", "n_stations_active", "aqi_station_std",
                ],
            )
            self.city_daily["date"] = pd.to_datetime(self.city_daily["date"])
            self.latest_date = self.city_daily["date"].max()
            self._city_last_obs = (
                self.city_daily.sort_values("date")
                .groupby("city_key", as_index=False)
                .last()[["city_key", "date", "aqi"]]
                .rename(columns={"date": "last_recorded_date", "aqi": "last_recorded_aqi"})
            )

            self.feat_2026 = pd.read_parquet(DATA_PROCESSED / "features_2026.parquet")
            self.feat_2026["date"] = pd.to_datetime(self.feat_2026["date"])
            for ck, g in self.feat_2026.groupby("city_key", sort=False):
                self._city_feat_index[ck] = g.sort_values("date").reset_index(drop=True)

            self.diurnal_df = pd.read_parquet(DATA_PROCESSED / "diurnal_profiles.parquet")
            self.hourly_wide = pd.read_parquet(DATA_PROCESSED / "city_hourly_wide_2022_2026.parquet")
            self.hourly_wide["date"] = pd.to_datetime(self.hourly_wide["date"])

            # Load trained model bundles
            self.daily_models = joblib.load(MODELS_DIR / "daily_ensemble.joblib")
            self.shap_explainer_h1 = shap.TreeExplainer(self.daily_models["horizons"]["h1"]["lightgbm"])

            vn_path = MODELS_DIR / "vayunet.pt"
            if vn_path.exists():
                self.vn_ckpt = torch.load(vn_path, map_location="cpu", weights_only=False)
                cfg = self.vn_ckpt["config"]
                self.vayunet = VayuNet(
                    seq_features=cfg["seq_features"],
                    ctx_features=cfg["ctx_features"],
                    n_cities=cfg["n_cities"],
                    n_airsheds=cfg["n_airsheds"],
                    n_horizons=cfg["n_horizons"],
                    hidden_dim=cfg["hidden_dim"],
                    dropout=cfg["dropout"],
                )
                self.vayunet.load_state_dict(self.vn_ckpt["state_dict"])
                self.vayunet.eval()

            hm_path = MODELS_DIR / "hourly_forecaster.joblib"
            if hm_path.exists():
                self.hourly_models = joblib.load(hm_path)

            # Load JSON reports
            for key, fname in [
                ("audit", "data_prep_audit.json"),
                ("eda", "eda_summary.json"),
                ("daily_benchmarks", "daily_benchmarks.json"),
                ("hourly_metrics", "hourly_metrics.json"),
                ("shap_global", "shap_global_h1.json"),
            ]:
                p = REPORTS_DIR / fname
                if p.exists():
                    self.reports[key] = json.loads(p.read_text())

            self.ready = True

    def list_cities(self) -> List[Dict]:
        self.load()
        latest_sub = (
            self.city_daily[self.city_daily["date"] >= self.latest_date - pd.Timedelta(days=14)]
            .sort_values("date")
            .groupby("city_key", as_index=False)
            .last()
        )
        m = self.cities_df.merge(
            latest_sub[["city_key", "date", "aqi", "prominent_primary", "pm25", "pm10", "wind_speed", "temp_c"]],
            on="city_key",
            how="left",
        ).merge(self._city_last_obs, on="city_key", how="left")
        hourly_set = set(self.hourly_models.get("selected_cities", [])) if self.hourly_models else set()
        out = []
        for _, r in m.iterrows():
            aqi_v = _safe_float(r.get("aqi"))
            b = aqi_to_bucket(aqi_v) if aqi_v is not None else None
            out.append(
                {
                    "city_key": r["city_key"],
                    "display_name": r["display_name"],
                    "city": r["city"],
                    "state": r["state"],
                    "airshed": r["airshed"],
                    "lat": _safe_float(r["lat"]),
                    "lon": _safe_float(r["lon"]),
                    "total_stations": int(r["total_stations"]) if pd.notna(r["total_stations"]) else 0,
                    "latest_date": str(r["date"].date()) if pd.notna(r.get("date")) else None,
                    "latest_aqi": aqi_v,
                    "last_recorded_date": str(r["last_recorded_date"].date()) if pd.notna(r.get("last_recorded_date")) else None,
                    "last_recorded_aqi": _safe_float(r.get("last_recorded_aqi")),
                    "latest_category": b["name"] if b else None,
                    "latest_color": b["color"] if b else "#64748b",
                    "dominant_pollutant": r["prominent_primary"] if pd.notna(r.get("prominent_primary")) else None,
                    "pm25": _safe_float(r.get("pm25")),
                    "pm10": _safe_float(r.get("pm10")),
                    "has_hourly_model": r["city_key"] in hourly_set,
                    "has_2026_features": r["city_key"] in self._city_feat_index,
                }
            )
        out.sort(key=lambda x: (-(x["latest_aqi"] or -1), x["display_name"]))
        return out

    def get_map_snapshot(self, date_str: Optional[str] = None) -> Dict:
        self.load()
        target_d = pd.Timestamp(date_str) if date_str else self.latest_date
        # Pick each city's observation on target_d (or closest within 3 days prior if requested latest)
        win = self.city_daily[(self.city_daily["date"] <= target_d) & (self.city_daily["date"] >= target_d - pd.Timedelta(days=3))]
        snap = win.sort_values("date").groupby("city_key", as_index=False).last()
        pts = []
        for _, r in snap.iterrows():
            if pd.isna(r["lat"]) or pd.isna(r["lon"]):
                continue
            aqi_v = float(r["aqi"])
            b = aqi_to_bucket(aqi_v)
            pts.append(
                {
                    "city_key": r["city_key"],
                    "name": r["display_name"],
                    "state": r["state"],
                    "airshed": r["airshed"],
                    "lat": round(float(r["lat"]), 4),
                    "lon": round(float(r["lon"]), 4),
                    "date": str(r["date"].date()),
                    "aqi": round(aqi_v, 1),
                    "category": b["name"],
                    "color": b["color"],
                    "dominant": r["prominent_primary"] if pd.notna(r["prominent_primary"]) else None,
                    "pm25": _safe_float(r["pm25"]),
                    "pm10": _safe_float(r["pm10"]),
                    "wind_speed": _safe_float(r["wind_speed"]),
                    "temp_c": _safe_float(r["temp_c"]),
                    "has_2026_features": r["city_key"] in self._city_feat_index,
                }
            )
        # Forecastable cities without a reading inside the 3-day window of target_d
        reported_keys = {p["city_key"] for p in pts}
        fc_keys = set(self._city_feat_index.keys())
        missing_keys = fc_keys - reported_keys
        missing_pts = []
        if missing_keys:
            prior = (
                self.city_daily[(self.city_daily["city_key"].isin(missing_keys)) & (self.city_daily["date"] <= target_d)]
                .sort_values("date")
                .groupby("city_key", as_index=False)
                .last()[["city_key", "date", "aqi"]]
                .rename(columns={"date": "last_date_before", "aqi": "last_aqi_before"})
            )
            miss_df = (
                self.cities_df[self.cities_df["city_key"].isin(missing_keys)]
                .merge(prior, on="city_key", how="left")
                .merge(self._city_last_obs, on="city_key", how="left")
            )
            for _, r in miss_df.iterrows():
                if pd.isna(r["lat"]) or pd.isna(r["lon"]):
                    continue
                ld = r["last_date_before"] if pd.notna(r.get("last_date_before")) else r.get("last_recorded_date")
                la = r["last_aqi_before"] if pd.notna(r.get("last_aqi_before")) else r.get("last_recorded_aqi")
                missing_pts.append(
                    {
                        "city_key": r["city_key"],
                        "name": r["display_name"],
                        "state": r["state"],
                        "airshed": r["airshed"],
                        "lat": round(float(r["lat"]), 4),
                        "lon": round(float(r["lon"]), 4),
                        "last_date": str(ld.date()) if pd.notna(ld) else None,
                        "last_aqi": _safe_float(la),
                        "has_2026_features": True,
                    }
                )
            missing_pts.sort(key=lambda x: x["name"])

        # Summary counts by bucket
        counts = {b["name"]: 0 for b in AQI_BUCKETS}
        for p in pts:
            counts[p["category"]] += 1
        aqis = [p["aqi"] for p in pts]
        return {
            "date": str(target_d.date()),
            "n_cities": len(pts),
            "n_forecast_cities": len(fc_keys),
            "n_total_cities": int(len(self.cities_df)),
            "national_mean_aqi": round(float(np.mean(aqis)), 1) if aqis else None,
            "national_median_aqi": round(float(np.median(aqis)), 1) if aqis else None,
            "national_max": max(pts, key=lambda x: x["aqi"]) if pts else None,
            "national_min": min(pts, key=lambda x: x["aqi"]) if pts else None,
            "bucket_counts": counts,
            "points": pts,
            "missing_forecast_cities": missing_pts,
        }

    def get_city_history(self, city_key: str, days: int = 365) -> Dict:
        self.load()
        sub = self.city_daily[self.city_daily["city_key"] == city_key].sort_values("date")
        if sub.empty:
            raise KeyError(f"Unknown city: {city_key}")
        tail = sub.tail(days) if days > 0 else sub
        records = []
        for _, r in tail.iterrows():
            records.append(
                {
                    "date": str(r["date"].date()),
                    "aqi": _safe_float(r["aqi"]),
                    "calc_aqi": _safe_float(r["calc_aqi"]),
                    "pm25": _safe_float(r["pm25"]),
                    "pm10": _safe_float(r["pm10"]),
                    "no2": _safe_float(r["no2"]),
                    "so2": _safe_float(r["so2"]),
                    "co": _safe_float(r["co"]),
                    "o3": _safe_float(r["o3"]),
                    "nh3": _safe_float(r["nh3"]),
                    "temp_c": _safe_float(r["temp_c"]),
                    "rh": _safe_float(r["rh"]),
                    "wind_speed": _safe_float(r["wind_speed"]),
                    "rain_mm": _safe_float(r["rain_daily_mm"]),
                    "dominant": r["prominent_primary"] if pd.notna(r["prominent_primary"]) else None,
                }
            )
        # Monthly seasonality across all years for this city
        sub_m = sub.assign(month=sub["date"].dt.month)
        monthly = (
            sub_m.groupby("month")
            .agg(mean_aqi=("aqi", "mean"), p90_aqi=("aqi", lambda s: s.quantile(0.90)), mean_pm25=("pm25", "mean"))
            .round(1)
            .reset_index()
            .to_dict(orient="records")
        )
        # Yearly trend
        sub_y = sub.assign(year=sub["date"].dt.year)
        yearly = (
            sub_y.groupby("year")
            .agg(days=("aqi", "size"), mean_aqi=("aqi", "mean"), p95_aqi=("aqi", lambda s: s.quantile(0.95)), mean_pm25=("pm25", "mean"))
            .round(1)
            .reset_index()
            .to_dict(orient="records")
        )
        # Available 2026 anchor dates for interactive backtest date-picker
        fsub = self._city_feat_index.get(city_key)
        anchor_dates = [str(d.date()) for d in fsub["date"].tolist()] if fsub is not None else []
        meta = self.cities_df[self.cities_df["city_key"] == city_key].iloc[0]
        return _sanitize_for_json(
            {
                "city_key": city_key,
                "display_name": meta["display_name"],
                "state": meta["state"],
                "airshed": meta["airshed"],
                "lat": _safe_float(meta["lat"]),
                "lon": _safe_float(meta["lon"]),
                "total_stations": int(meta["total_stations"]) if pd.notna(meta["total_stations"]) else 0,
                "total_history_days": int(len(sub)),
                "date_min": str(sub["date"].min().date()),
                "date_max": str(sub["date"].max().date()),
                "recent_history": records,
                "monthly_seasonality": monthly,
                "yearly_trend": yearly,
                "available_forecast_dates": anchor_dates[-180:],
            }
        )

    def _run_vayunet_single(self, city_key: str, anchor_ts: pd.Timestamp, ctx_row: pd.Series) -> Optional[Tuple[np.ndarray, np.ndarray]]:
        if self.vayunet is None or self.vn_ckpt is None:
            return None
        fsub = self._city_feat_index.get(city_key)
        if fsub is None:
            return None
        ckpt = self.vn_ckpt
        seq_len = ckpt["config"]["seq_len"]
        seq_cols = ckpt["seq_cols"]
        ctx_cols = ckpt["ctx_cols"]
        mask_ch = ckpt["mask_channels"]

        # Build exact trailing calendar window [anchor_ts - seq_len + 1 .. anchor_ts]
        win_dates = pd.date_range(anchor_ts - pd.Timedelta(days=seq_len - 1), anchor_ts, freq="D")
        hist = fsub[fsub["date"] <= anchor_ts].set_index("date").reindex(win_dates)
        # Allow perturbed ctx_row values at the last timestep anchor_ts for realistic What-If simulation!
        for col in seq_cols:
            if col in ctx_row.index:
                hist.loc[anchor_ts, col] = ctx_row[col]

        raw_seq = hist[seq_cols].to_numpy(dtype=np.float32)
        obs_m = np.isfinite(raw_seq).astype(np.float32)
        norm_seq = (raw_seq - ckpt["seq_means"][None, :]) / ckpt["seq_stds"][None, :]
        norm_seq = np.where(np.isfinite(norm_seq), np.clip(norm_seq, -8.0, 8.0), 0.0).astype(np.float32)
        x_seq = np.concatenate([norm_seq, obs_m[:, mask_ch]], axis=1)[None, :, :]

        raw_ctx = np.array([ctx_row[c] if c in ctx_row.index else np.nan for c in ctx_cols], dtype=np.float32)
        norm_ctx = (raw_ctx - ckpt["ctx_means"]) / ckpt["ctx_stds"]
        norm_ctx = np.where(np.isfinite(norm_ctx), np.clip(norm_ctx, -8.0, 8.0), 0.0).astype(np.float32)[None, :]

        c_idx = ckpt["city_vocab"].get(city_key, 0)
        a_idx = ckpt["airshed_vocab"].get(str(ctx_row["airshed"]), 0)
        anc = np.array([float(ctx_row["aqi_t0"])], dtype=np.float32)

        with torch.no_grad():
            pt, qt = self.vayunet(
                torch.from_numpy(x_seq),
                torch.from_numpy(norm_ctx),
                torch.tensor([c_idx], dtype=torch.long),
                torch.tensor([a_idx], dtype=torch.long),
                torch.from_numpy(anc),
            )
        return np.clip(pt.numpy()[0], 0.0, 500.0), np.clip(qt.numpy()[0], 0.0, 500.0)

    def _prepare_cat_frame(self, row_df: pd.DataFrame, cols: List[str]) -> pd.DataFrame:
        out = row_df[cols].copy()
        vocabs = self.daily_models["cat_vocabs"]
        for cc, cats in vocabs.items():
            if cc in out.columns:
                out[cc] = pd.Categorical(out[cc].astype(str), categories=cats)
        return out

    def _predict_row(self, city_key: str, row: pd.Series, include_shap: bool = True) -> Dict:
        anchor_ts = pd.Timestamp(row["date"])
        row_df = pd.DataFrame([row])
        airshed = str(row["airshed"])
        vn_res = self._run_vayunet_single(city_key, anchor_ts, row)

        forecasts = []
        for hi, h in enumerate(HORIZONS):
            hm = self.daily_models["horizons"][f"h{h}"]
            f_cat = self._prepare_cat_frame(row_df, hm["feat_cols_cat"])
            f_cb = f_cat.copy()
            for cc in ["city_key_cat", "state_cat", "airshed_cat"]:
                f_cb[cc] = f_cb[cc].astype(str)

            lgb_p = float(np.clip(hm["lightgbm"].predict(f_cat)[0], 0.0, 500.0))
            xgb_p = float(np.clip(hm["xgboost"].predict(f_cat)[0], 0.0, 500.0))
            cb_p = float(np.clip(hm["catboost"].predict(f_cb)[0], 0.0, 500.0))
            vn_p = float(vn_res[0][hi]) if vn_res is not None else lgb_p

            w = hm["ensemble_weights"]
            ens_p = float(
                np.clip(
                    w.get("lightgbm", 0.0) * lgb_p
                    + w.get("xgboost", 0.0) * xgb_p
                    + w.get("catboost", 0.0) * cb_p
                    + w.get("vayunet", 0.0) * vn_p,
                    0.0,
                    500.0,
                )
            )

            q10 = float(np.clip(hm["quantiles"]["q10"].predict(f_cat)[0], 0.0, 500.0))
            q90 = float(np.clip(hm["quantiles"]["q90"].predict(f_cat)[0], 0.0, 500.0))
            vn_lo = float(vn_res[1][hi, 0]) if vn_res is not None else q10
            vn_hi = float(vn_res[1][hi, 2]) if vn_res is not None else q90
            raw_lo = min(0.75 * q10 + 0.25 * vn_lo, ens_p)
            raw_hi = max(0.75 * q90 + 0.25 * vn_hi, ens_p)
            conf_lo, conf_hi = apply_conformal(np.array([raw_lo]), np.array([raw_hi]), np.array([airshed]), hm["conformal_80"])
            bucket = aqi_to_bucket(ens_p)

            actual = _safe_float(row.get(f"target_h{h}"))
            forecasts.append(
                {
                    "horizon_days": h,
                    "target_date": str((anchor_ts + pd.Timedelta(days=h)).date()),
                    "ensemble_aqi": round(ens_p, 1),
                    "conformal_lo80": round(float(conf_lo[0]), 1),
                    "conformal_hi80": round(float(conf_hi[0]), 1),
                    "category": bucket["name"],
                    "color": bucket["color"],
                    "advisory": bucket["advisory"],
                    "models": {
                        "lightgbm": round(lgb_p, 1),
                        "xgboost": round(xgb_p, 1),
                        "catboost": round(cb_p, 1),
                        "vayunet_dl": round(vn_p, 1),
                    },
                    "actual_aqi": actual,
                    "abs_error": round(abs(ens_p - actual), 1) if actual is not None else None,
                }
            )

        # Bucket probabilities & exceedance alerts for t+1d
        f1_cat = self._prepare_cat_frame(row_df, self.daily_models["horizons"]["h1"]["feat_cols_cat"])
        clf_probs = self.daily_models["classifiers"]["bucket_h1"].predict_proba(f1_cat)[0]
        bucket_probs = [
            {"bucket": AQI_BUCKETS[i]["name"], "color": AQI_BUCKETS[i]["color"], "prob_pct": round(float(clf_probs[i] * 100.0), 1)}
            for i in range(6)
        ]
        alerts = {
            "poor_plus_ge_201_pct": round(float(clf_probs[3:].sum() * 100.0), 1),
            "very_poor_plus_ge_301_pct": round(float(clf_probs[4:].sum() * 100.0), 1),
            "severe_ge_401_pct": round(float(clf_probs[5:].sum() * 100.0), 1),
        }

        shap_drivers = []
        if include_shap and self.shap_explainer_h1 is not None:
            sv = self.shap_explainer_h1.shap_values(f1_cat)[0]
            cols = self.daily_models["horizons"]["h1"]["feat_cols_cat"]
            base_v = float(np.atleast_1d(self.shap_explainer_h1.expected_value)[0])
            order = np.argsort(np.abs(sv))[::-1][:12]
            for i in order:
                raw_val = f1_cat.iloc[0, i]
                val_fmt = str(raw_val) if isinstance(raw_val, (str,)) else _safe_float(raw_val)
                shap_drivers.append(
                    {
                        "feature": cols[i],
                        "value": val_fmt,
                        "shap_impact": round(float(sv[i]), 2),
                        "direction": "up" if sv[i] >= 0 else "down",
                    }
                )
        else:
            base_v = None

        return {
            "anchor_date": str(anchor_ts.date()),
            "anchor_aqi": _safe_float(row["aqi_t0"]),
            "anchor_category": aqi_to_bucket(float(row["aqi_t0"]))["name"],
            "anchor_color": aqi_to_bucket(float(row["aqi_t0"]))["color"],
            "dominant_pollutant": row["prominent_primary"] if pd.notna(row.get("prominent_primary")) else None,
            "snapshot": {
                "pm25": _safe_float(row.get("pm25")),
                "pm10": _safe_float(row.get("pm10")),
                "no2": _safe_float(row.get("no2")),
                "so2": _safe_float(row.get("so2")),
                "co": _safe_float(row.get("co")),
                "o3": _safe_float(row.get("o3")),
                "nh3": _safe_float(row.get("nh3")),
                "temp_c": _safe_float(row.get("temp_c")),
                "rh": _safe_float(row.get("rh")),
                "wind_speed": _safe_float(row.get("wind_speed")),
                "rain_mm": _safe_float(row.get("rain_daily_mm")),
                "nbr_aqi_idw": _safe_float(row.get("nbr_aqi_idw")),
                "upwind_aqi": _safe_float(row.get("upwind_aqi")),
                "stagnation_index": _safe_float(row.get("stagnation_index")),
            },
            "forecasts": forecasts,
            "bucket_probabilities_h1": bucket_probs,
            "exceedance_alerts_h1": alerts,
            "shap_base_value": round(base_v, 1) if base_v is not None else None,
            "shap_drivers_h1": shap_drivers,
        }

    def forecast_city(self, city_key: str, anchor_date: Optional[str] = None) -> Dict:
        self.load()
        fsub = self._city_feat_index.get(city_key)
        if fsub is None or fsub.empty:
            raise KeyError(f"No 2026 forecast features available for city: {city_key}")
        if anchor_date:
            ts = pd.Timestamp(anchor_date)
            matches = fsub[fsub["date"] <= ts]
            row = matches.iloc[-1] if not matches.empty else fsub.iloc[-1]
        else:
            row = fsub.iloc[-1]
        res = self._predict_row(city_key, row, include_shap=True)
        meta = self.cities_df[self.cities_df["city_key"] == city_key].iloc[0]
        res.update(
            {
                "city_key": city_key,
                "display_name": meta["display_name"],
                "state": meta["state"],
                "airshed": meta["airshed"],
                "lat": _safe_float(meta["lat"]),
                "lon": _safe_float(meta["lon"]),
            }
        )
        return _sanitize_for_json(res)

    def simulate_what_if(self, city_key: str, anchor_date: Optional[str], overrides: Dict) -> Dict:
        """Causal physical what-if simulation: re-computes NAQI, physics ratios & runs ML ensemble."""
        self.load()
        fsub = self._city_feat_index.get(city_key)
        if fsub is None or fsub.empty:
            raise KeyError(f"Unknown city: {city_key}")
        if anchor_date:
            matches = fsub[fsub["date"] <= pd.Timestamp(anchor_date)]
            base_row = (matches.iloc[-1] if not matches.empty else fsub.iloc[-1]).copy()
        else:
            base_row = fsub.iloc[-1].copy()

        base_res = self._predict_row(city_key, base_row, include_shap=False)
        sim_row = base_row.copy()

        # Apply pollutant % adjustments
        for pcol, k in [("pm25", "pm25_delta_pct"), ("pm10", "pm10_delta_pct"), ("no2", "no2_delta_pct")]:
            pct = float(overrides.get(k, 0.0) or 0.0)
            if pct != 0.0 and pd.notna(sim_row.get(pcol)):
                sim_row[pcol] = max(0.0, float(sim_row[pcol]) * (1.0 + pct / 100.0))

        # Apply meteorology perturbations
        if overrides.get("wind_speed_override") is not None:
            sim_row["wind_speed"] = max(0.1, float(overrides["wind_speed_override"]))
        if overrides.get("rain_mm_override") is not None:
            rm = max(0.0, float(overrides["rain_mm_override"]))
            sim_row["rain_daily_mm"] = rm
            sim_row["rain_flag"] = 1.0 if rm > 0.5 else 0.0
            sim_row["rain_sum_3d"] = max(rm, float(base_row["rain_sum_3d"] or 0.0) - float(base_row["rain_daily_mm"] or 0.0) + rm)
        if overrides.get("temp_delta_c"):
            sim_row["temp_c"] = float(sim_row["temp_c"] or 25.0) + float(overrides["temp_delta_c"])
        if overrides.get("rh_delta_pct"):
            sim_row["rh"] = float(np.clip(float(sim_row["rh"] or 50.0) + float(overrides["rh_delta_pct"]), 5.0, 100.0))
        if overrides.get("upwind_aqi_delta_pct"):
            fac = 1.0 + float(overrides["upwind_aqi_delta_pct"]) / 100.0
            for sc in ["nbr_aqi_idw", "upwind_aqi", "stubble_belt_aqi_signal"]:
                if pd.notna(sim_row.get(sc)):
                    sim_row[sc] = np.clip(float(sim_row[sc]) * fac, 0.0, 500.0)

        # Recompute exact statutory CPCB sub-indices & current anchor AQI consistently!
        readings = {p: (float(sim_row[p]) if pd.notna(sim_row.get(p)) else None) for p in ["pm25", "pm10", "no2", "so2", "co", "o3", "nh3"]}
        naqi_sim = compute_naqi_single(readings)
        for p, k in [("pm25", "PM2.5"), ("pm10", "PM10"), ("no2", "NO2"), ("so2", "SO2"), ("co", "CO"), ("o3", "Ozone"), ("nh3", "NH3")]:
            si = compute_subindex_scalar(readings[p], k)
            sim_row[f"si_{p}"] = si if si is not None else np.nan
        if naqi_sim["aqi"] is not None:
            # Adjust anchor AQI proportionally by NAQI delta if base calc exists, else directly
            sim_row["aqi_t0"] = float(naqi_sim["aqi"])
            sim_row["aqi_anom_vs_clim"] = sim_row["aqi_t0"] - float(sim_row["clim_city_month"])
            if pd.notna(sim_row.get("aqi_lag1")):
                sim_row["aqi_diff_1d"] = sim_row["aqi_t0"] - float(sim_row["aqi_lag1"])
            if pd.notna(sim_row.get("nbr_aqi_idw")):
                sim_row["aqi_minus_nbr"] = sim_row["aqi_t0"] - float(sim_row["nbr_aqi_idw"])
                sim_row["aqi_ratio_nbr"] = sim_row["aqi_t0"] / (float(sim_row["nbr_aqi_idw"]) + 1.0)
            if pd.notna(sim_row.get("aqi_roll_mean_7d")):
                sim_row["aqi_ratio_to_7d"] = sim_row["aqi_t0"] / (float(sim_row["aqi_roll_mean_7d"]) + 1.0)

        # Recompute physics ratios
        ws = float(sim_row["wind_speed"]) if pd.notna(sim_row.get("wind_speed")) else 2.0
        tc = float(sim_row["temp_c"]) if pd.notna(sim_row.get("temp_c")) else 25.0
        rh = float(sim_row["rh"]) if pd.notna(sim_row.get("rh")) else 50.0
        sim_row["stagnation_index"] = 1.0 / (max(ws, 0.0) + 0.5)
        sim_row["cold_calm_inversion"] = (1.0 if tc < 16.0 else 0.0) * sim_row["stagnation_index"]
        sim_row["dew_point_proxy"] = tc - ((100.0 - rh) / 5.0)
        if pd.notna(sim_row.get("pm25")):
            sim_row["pm25_x_stagnation"] = float(sim_row["pm25"]) * sim_row["stagnation_index"]
        if pd.notna(sim_row.get("pm25")) and pd.notna(sim_row.get("pm10")):
            sim_row["ratio_pm25_pm10"] = float(np.clip(float(sim_row["pm25"]) / (float(sim_row["pm10"]) + 1.0), 0.0, 2.0))

        sim_res = self._predict_row(city_key, sim_row, include_shap=False)
        deltas = []
        for bf, sf in zip(base_res["forecasts"], sim_res["forecasts"]):
            deltas.append(
                {
                    "horizon_days": bf["horizon_days"],
                    "baseline_aqi": bf["ensemble_aqi"],
                    "simulated_aqi": sf["ensemble_aqi"],
                    "delta_aqi": round(sf["ensemble_aqi"] - bf["ensemble_aqi"], 1),
                    "delta_pct": round((sf["ensemble_aqi"] - bf["ensemble_aqi"]) / max(bf["ensemble_aqi"], 1.0) * 100.0, 1),
                    "simulated_category": sf["category"],
                    "simulated_color": sf["color"],
                }
            )
        return _sanitize_for_json(
            {
                "city_key": city_key,
                "anchor_date": base_res["anchor_date"],
                "baseline_naqi_t0": base_res["anchor_aqi"],
                "simulated_naqi_t0": naqi_sim["aqi"],
                "simulated_dominant_pollutant": naqi_sim["dominant_pollutant"],
                "horizon_deltas": deltas,
                "simulated_alerts_h1": sim_res["exceedance_alerts_h1"],
                "baseline_alerts_h1": base_res["exceedance_alerts_h1"],
            }
        )

    def get_city_diurnal_and_hourly(self, city_key: str) -> Dict:
        self.load()
        dsub = self.diurnal_df[self.diurnal_df["city_key"] == city_key]
        hcols = [f"h{h:02d}" for h in range(24)]
        profiles = {}
        for _, r in dsub.iterrows():
            profiles[r["season"]] = [_safe_float(r[c]) for c in hcols]

        # Recent 72 real hourly observations + live LightGBM hourly forecast (+1, +6, +12, +24h)
        hsub = self.hourly_wide[self.hourly_wide["city_key"] == city_key].sort_values("date").tail(14)
        hour_cols = [f"{h:02}:00:00" for h in range(24)]
        hourly_points = []
        for _, r in hsub.iterrows():
            for h_idx, hc in enumerate(hour_cols):
                v = r[hc]
                if pd.notna(v):
                    hourly_points.append({"ts": str(r["date"] + pd.Timedelta(hours=h_idx)), "aqi": round(float(v), 1)})

        forecasts = []
        if self.hourly_models and city_key in self.hourly_models.get("selected_cities", []) and len(hourly_points) >= 168:
            # Build exact trailing series on hourly grid
            s_df = pd.DataFrame(hourly_points)
            s_df["ts"] = pd.to_datetime(s_df["ts"])
            full_idx = pd.date_range(s_df["ts"].min(), s_df["ts"].max(), freq="h")
            ser = s_df.set_index("ts")["aqi"].reindex(full_idx)
            ts = full_idx[-1]
            row_dict = {
                "aqi_t0": float(ser.iloc[-1]),
                "hour": ts.hour,
                "hour_sin": np.sin(2.0 * np.pi * ts.hour / 24.0),
                "hour_cos": np.cos(2.0 * np.pi * ts.hour / 24.0),
                "dow": ts.dayofweek,
                "month": ts.month,
                "doy_sin": np.sin(2.0 * np.pi * ts.dayofyear / 365.25),
                "doy_cos": np.cos(2.0 * np.pi * ts.dayofyear / 365.25),
            }
            for l in [1, 2, 3, 6, 12, 23, 24, 25, 48, 72, 168]:
                row_dict[f"lag_{l}h"] = float(ser.iloc[-1 - l]) if len(ser) > l and pd.notna(ser.iloc[-1 - l]) else np.nan
            for w in [6, 24, 72]:
                tail_w = ser.iloc[-w:]
                row_dict[f"roll_mean_{w}h"] = float(tail_w.mean()) if tail_w.notna().any() else np.nan
                row_dict[f"roll_std_{w}h"] = float(tail_w.std()) if tail_w.notna().sum() >= 2 else np.nan
            row_dict["diff_1h"] = row_dict["aqi_t0"] - row_dict["lag_1h"] if pd.notna(row_dict["lag_1h"]) else np.nan
            row_dict["diff_3h"] = row_dict["aqi_t0"] - row_dict["lag_3h"] if pd.notna(row_dict["lag_3h"]) else np.nan
            row_dict["diff_6h"] = row_dict["aqi_t0"] - row_dict["lag_6h"] if pd.notna(row_dict["lag_6h"]) else np.nan
            row_dict["diff_24h"] = row_dict["aqi_t0"] - row_dict["lag_24h"] if pd.notna(row_dict["lag_24h"]) else np.nan
            row_dict["ratio_24h"] = row_dict["aqi_t0"] / (row_dict["roll_mean_24h"] + 1.0) if pd.notna(row_dict["roll_mean_24h"]) else np.nan

            meta = self.cities_df[self.cities_df["city_key"] == city_key].iloc[0]
            X = pd.DataFrame([row_dict])
            X["city_cat"] = pd.Categorical([city_key], categories=self.hourly_models["city_categories"])
            X["airshed_cat"] = pd.Categorical([meta["airshed"]], categories=self.hourly_models["airshed_categories"])
            X = X[self.hourly_models["feat_cols"]]
            for h in HOURLY_HORIZONS:
                pred = float(np.clip(self.hourly_models["models"][f"{h}h"].predict(X)[0], 0.0, 500.0))
                b = aqi_to_bucket(pred)
                forecasts.append(
                    {
                        "horizon_hours": h,
                        "target_ts": str(ts + pd.Timedelta(hours=h)),
                        "predicted_aqi": round(pred, 1),
                        "category": b["name"],
                        "color": b["color"],
                    }
                )
        return _sanitize_for_json(
            {
                "city_key": city_key,
                "diurnal_profiles_ist": profiles,
                "recent_hourly_72h": hourly_points[-72:],
                "hourly_forecasts": forecasts,
            }
        )


engine = VayuCastEngine()
