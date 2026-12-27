"""Short-horizon Hourly AQI Forecaster (t+1h, t+6h, t+12h, t+24h) on real CPCB hourly city AQI."""

from __future__ import annotations

import json
from typing import Dict, List

import joblib
import lightgbm as lgb
import numpy as np
import pandas as pd

from .config import (
    DATA_PROCESSED,
    HOURLY_HORIZONS,
    MODELS_DIR,
    RANDOM_SEED,
    REPORTS_DIR,
    TEST_START,
    TRAIN_END,
    VAL_END,
    VAL_START,
)


def train_hourly_forecaster() -> Dict:
    """Train LightGBM short-horizon hourly forecasters across major Indian cities.

    Uses wide-to-long real CPCB hourly city AQI (2022-2026) with strictly causal
    diurnal lags, rolling stats, momentum, cyclical hour-of-day, and city effects.
    """
    print("Loading hourly city AQI wide table (2022–2026)...")
    hq = pd.read_parquet(DATA_PROCESSED / "city_hourly_wide_2022_2026.parquet")
    cities_df = pd.read_parquet(DATA_PROCESSED / "city_coords.parquet")
    airshed_map = dict(zip(cities_df["city_key"], cities_df["airshed"]))

    # Select top 40 major/diverse cities with best coverage across all Indian airsheds so RAM stays sleek (<1GB)
    cov = hq.groupby("city_key").size().sort_values(ascending=False)
    priority = [
        "Delhi, Delhi", "Mumbai, Maharashtra", "Bengaluru, Karnataka", "Kolkata, West Bengal",
        "Chennai, Tamil Nadu", "Hyderabad, Telangana", "Ahmedabad, Gujarat", "Pune, Maharashtra",
        "Jaipur, Rajasthan", "Lucknow, Uttar Pradesh", "Kanpur, Uttar Pradesh", "Patna, Bihar",
        "Gurugram, Haryana", "Noida, Uttar Pradesh", "Ghaziabad, Uttar Pradesh", "Faridabad, Haryana",
        "Chandigarh, Chandigarh", "Amritsar, Punjab", "Ludhiana, Punjab", "Bhopal, Madhya Pradesh",
        "Indore, Madhya Pradesh", "Nagpur, Maharashtra", "Surat, Gujarat", "Visakhapatnam, Andhra Pradesh",
        "Coimbatore, Tamil Nadu", "Kochi, Kerala", "Thiruvananthapuram, Kerala", "Guwahati, Assam",
        "Bhubaneswar, Odisha", "Ranchi, Jharkhand", "Raipur, Chhattisgarh", "Dehradun, Uttarakhand",
        "Varanasi, Uttar Pradesh", "Agra, Uttar Pradesh", "Jodhpur, Rajasthan", "Udaipur, Rajasthan",
        "Mysuru, Karnataka", "Vijayawada, Andhra Pradesh", "Srinagar, Jammu and Kashmir", "Shillong, Meghalaya",
    ]
    selected = [c for c in priority if c in cov.index]
    # Add more high-coverage cities if any missing
    for c in cov.index:
        if len(selected) >= 40:
            break
        if c not in selected:
            selected.append(c)

    sub = hq[hq["city_key"].isin(selected)].copy()
    hour_cols = [f"{h:02}:00:00" for h in range(24)]
    long_df = sub.melt(
        id_vars=["city_key", "date"],
        value_vars=hour_cols,
        var_name="hour_str",
        value_name="aqi",
    )
    long_df["hour"] = long_df["hour_str"].str.slice(0, 2).astype(np.int16)
    long_df["ts"] = long_df["date"] + pd.to_timedelta(long_df["hour"], unit="h")
    long_df = long_df.drop(columns=["hour_str", "date"]).sort_values(["city_key", "ts"]).reset_index(drop=True)
    long_df["airshed"] = long_df["city_key"].map(airshed_map).fillna("Other")

    # Build exact hourly calendar grid per city so shifts never jump missing hours
    grids = []
    for ck, g in long_df.groupby("city_key", sort=False):
        idx = pd.date_range(g["ts"].min(), g["ts"].max(), freq="h")
        grids.append(pd.DataFrame({"city_key": ck, "ts": idx}))
    grid = pd.concat(grids, ignore_index=True)
    df = grid.merge(long_df, on=["city_key", "ts"], how="left").sort_values(["city_key", "ts"]).reset_index(drop=True)
    df["airshed"] = df.groupby("city_key")["airshed"].ffill().bfill()
    df["hour"] = df["ts"].dt.hour.astype(np.int16)
    df["dow"] = df["ts"].dt.dayofweek.astype(np.int16)
    df["month"] = df["ts"].dt.month.astype(np.int16)
    df["doy"] = df["ts"].dt.dayofyear.astype(np.int16)

    g = df.groupby("city_key", sort=False)
    df["aqi_t0"] = df["aqi"]
    lags = [1, 2, 3, 6, 12, 23, 24, 25, 48, 72, 168]
    for l in lags:
        df[f"lag_{l}h"] = g["aqi"].shift(l)
    for w in [6, 24, 72]:
        df[f"roll_mean_{w}h"] = g["aqi"].transform(lambda s: s.rolling(w, min_periods=max(2, w // 3)).mean())
        df[f"roll_std_{w}h"] = g["aqi"].transform(lambda s: s.rolling(w, min_periods=max(2, w // 3)).std())
    df["diff_1h"] = df["aqi_t0"] - df["lag_1h"]
    df["diff_3h"] = df["aqi_t0"] - df["lag_3h"]
    df["diff_6h"] = df["aqi_t0"] - df["lag_6h"]
    df["diff_24h"] = df["aqi_t0"] - df["lag_24h"]
    df["ratio_24h"] = df["aqi_t0"] / (df["roll_mean_24h"] + 1.0)
    df["hour_sin"] = np.sin(2.0 * np.pi * df["hour"] / 24.0)
    df["hour_cos"] = np.cos(2.0 * np.pi * df["hour"] / 24.0)
    df["doy_sin"] = np.sin(2.0 * np.pi * df["doy"] / 365.25)
    df["doy_cos"] = np.cos(2.0 * np.pi * df["doy"] / 365.25)
    df["city_cat"] = df["city_key"].astype("category")
    df["airshed_cat"] = df["airshed"].astype("category")

    for h in HOURLY_HORIZONS:
        df[f"target_h{h}h"] = g["aqi"].shift(-h)

    # Filter observed anchor hours
    df = df[df["aqi_t0"].notna()].reset_index(drop=True)

    feat_cols = (
        ["aqi_t0"]
        + [f"lag_{l}h" for l in lags]
        + [f"roll_mean_{w}h" for w in [6, 24, 72]]
        + [f"roll_std_{w}h" for w in [6, 24, 72]]
        + ["diff_1h", "diff_3h", "diff_6h", "diff_24h", "ratio_24h",
           "hour", "hour_sin", "hour_cos", "dow", "month", "doy_sin", "doy_cos",
           "city_cat", "airshed_cat"]
    )

    tr_mask = (df["ts"] <= pd.Timestamp(TRAIN_END) + pd.Timedelta(hours=23)).to_numpy()
    va_mask = ((df["ts"] >= pd.Timestamp(VAL_START)) & (df["ts"] <= pd.Timestamp(VAL_END) + pd.Timedelta(hours=23))).to_numpy()
    te_mask = (df["ts"] >= pd.Timestamp(TEST_START)).to_numpy()

    results: Dict = {
        "n_cities": len(selected),
        "cities": selected,
        "train_rows": int(tr_mask.sum()),
        "val_rows": int(va_mask.sum()),
        "test_rows": int(te_mask.sum()),
        "horizons": {},
    }

    artifacts = {
        "feat_cols": feat_cols,
        "city_categories": list(df["city_cat"].cat.categories),
        "airshed_categories": list(df["airshed_cat"].cat.categories),
        "selected_cities": selected,
        "models": {},
    }

    for h in HOURLY_HORIZONS:
        tcol = f"target_h{h}h"
        valid = df[tcol].notna().to_numpy()
        tr_idx = np.where(tr_mask & valid)[0]
        va_idx = np.where(va_mask & valid)[0]
        te_idx = np.where(te_mask & valid)[0]

        X_tr, y_tr = df.iloc[tr_idx][feat_cols], df.iloc[tr_idx][tcol].to_numpy(dtype=np.float32)
        X_va, y_va = df.iloc[va_idx][feat_cols], df.iloc[va_idx][tcol].to_numpy(dtype=np.float32)
        X_te, y_te = df.iloc[te_idx][feat_cols], df.iloc[te_idx][tcol].to_numpy(dtype=np.float32)

        # Persistence baseline
        p_te = df.iloc[te_idx]["aqi_t0"].to_numpy(dtype=np.float32)
        pers_mae = float(np.abs(y_te - p_te).mean())
        pers_rmse = float(np.sqrt(((y_te - p_te) ** 2).mean()))

        model = lgb.LGBMRegressor(
            objective="regression_l1",
            max_bin=127,
            n_estimators=700,
            learning_rate=0.055,
            num_leaves=47,
            cat_smooth=20.0,
            subsample=0.8,
            subsample_freq=1,
            colsample_bytree=0.75,
            min_child_samples=50,
            n_jobs=4,
            random_state=RANDOM_SEED,
            verbose=-1,
        )
        model.fit(
            X_tr,
            y_tr,
            eval_set=[(X_va, y_va)],
            callbacks=[lgb.early_stopping(50, verbose=False)],
        )
        pred_te = np.clip(model.predict(X_te), 0.0, 500.0)
        mae = float(np.abs(y_te - pred_te).mean())
        rmse = float(np.sqrt(((y_te - pred_te) ** 2).mean()))
        r2 = float(1.0 - ((y_te - pred_te) ** 2).sum() / ((y_te - y_te.mean()) ** 2).sum())

        results["horizons"][f"{h}h"] = {
            "test_n": int(len(y_te)),
            "lgbm_mae": round(mae, 3),
            "lgbm_rmse": round(rmse, 3),
            "lgbm_r2": round(r2, 4),
            "persistence_mae": round(pers_mae, 3),
            "persistence_rmse": round(pers_rmse, 3),
            "mae_skill_vs_persistence_pct": round((1.0 - mae / pers_mae) * 100.0, 2),
            "best_iteration": int(model.best_iteration_),
        }
        artifacts["models"][f"{h}h"] = model
        print(f"  [Hourly +{h:2d}h] Test MAE={mae:.2f} (vs Pers {pers_mae:.2f}, +{results['horizons'][f'{h}h']['mae_skill_vs_persistence_pct']:.1f}%) | R²={r2:.4f}")

    joblib.dump(artifacts, MODELS_DIR / "hourly_forecaster.joblib")
    (REPORTS_DIR / "hourly_metrics.json").write_text(json.dumps(results, indent=2))
    print(f"Saved hourly forecaster & metrics ({MODELS_DIR / 'hourly_forecaster.joblib'})")
    return results


if __name__ == "__main__":
    train_hourly_forecaster()
