"""Master Multi-Model Training, Ensembling, Conformal Calibration, Ablation & Diagnostics Pipeline.

Models trained across strict chronological splits:
    Train:      2017-01-01 to 2024-12-31
    Validation: 2025-01-01 to 2025-12-31 (early stopping, blend weights, conformal calibration)
    Test:       2026-01-01 to 2026-11-30 (UNTOUCHED final holdout!)

Model Zoo:
    1. Persistence baseline (y(t))
    2. Seasonal Naive baseline (city x month train climatology)
    3. Ridge Regression (imputed + standardized linear benchmark)
    4. LightGBM (Optuna-tuned for h=1 + multi-horizon h=1,3,7 + Quantiles P10/P50/P90)
    5. XGBoost (hist tree method, regularized multi-horizon h=1,3,7)
    6. CatBoost (oblivious symmetric trees with native categoricals)
    7. VayuNet (PyTorch Multi-Scale Conv1D + GRU + Temporal Attention + GRN + City/Airshed Embeddings)
    8. Convex Meta-Ensemble (SLSQP optimal weights learned strictly on val 2025)
    9. Mondrian Conformal Prediction Intervals (Air-shed x Horizon calibrated on val 2025)
   10. LightGBM 6-Class AQI Bucket Classifier + Binary Exceedance Classifiers (Poor+, Very Poor+, Severe)

Additional Scientific Rigor:
    - Progressive Feature-Group Ablation Study
    - 5-Fold GroupKFold Spatial Zero-Shot Generalization (unseen Indian cities!)
    - Paired Block-Bootstrap 95% CIs + Diebold-Mariano Significance Tests
    - Per-Air-Shed, Per-Season, Per-Bucket, Per-City & Spike-Episode Error Breakdowns
    - Exact TreeSHAP Global & Sample Local Explanations + Publication Diagnostic Plots
"""

from __future__ import annotations

import json
import time
import warnings
from typing import Dict, List, Tuple

import joblib
import lightgbm as lgb
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import optuna
import pandas as pd
import shap
from catboost import CatBoostRegressor
from scipy import stats
from scipy.optimize import minimize
from sklearn.impute import SimpleImputer
from sklearn.linear_model import Ridge
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    brier_score_loss,
    confusion_matrix,
    f1_score,
    roc_auc_score,
)
from sklearn.model_selection import GroupKFold
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler
import xgboost as xgb

from .config import (
    AQI_BUCKETS,
    DATA_PROCESSED,
    FIGURES_DIR,
    HORIZONS,
    MODELS_DIR,
    QUANTILES,
    RANDOM_SEED,
    REPORTS_DIR,
    TEST_START,
    TRAIN_END,
    VAL_END,
    VAL_START,
)
from .cpcb_naqi import aqi_to_bucket_id_array
from .features import build_feature_table
from .vayunet import build_sequence_tensors, train_vayunet

warnings.filterwarnings("ignore")
optuna.logging.set_verbosity(optuna.logging.WARNING)

plt.rcParams.update(
    {
        "figure.facecolor": "#0b1120",
        "axes.facecolor": "#111827",
        "axes.edgecolor": "#334155",
        "axes.labelcolor": "#e2e8f0",
        "text.color": "#e2e8f0",
        "xtick.color": "#94a3b8",
        "ytick.color": "#94a3b8",
        "grid.color": "#1e293b",
        "savefig.facecolor": "#0b1120",
        "font.size": 10,
    }
)


def compute_regression_metrics(y_true: np.ndarray, y_pred: np.ndarray, y_pers: np.ndarray | None = None) -> Dict:
    y_true = np.asarray(y_true, dtype=np.float64)
    y_pred = np.clip(np.asarray(y_pred, dtype=np.float64), 0.0, 500.0)
    err = y_pred - y_true
    mae = float(np.abs(err).mean())
    rmse = float(np.sqrt((err**2).mean()))
    medae = float(np.median(np.abs(err)))
    bias = float(err.mean())
    ss_res = float((err**2).sum())
    ss_tot = float(((y_true - y_true.mean()) ** 2).sum())
    r2 = float(1.0 - ss_res / ss_tot) if ss_tot > 0 else 0.0
    # sMAPE (bounded, safe for low AQI!)
    smape = float(np.mean(2.0 * np.abs(err) / (np.abs(y_true) + np.abs(y_pred) + 1e-6)) * 100.0)
    # Within +/-15 and +/-25 AQI accuracy
    w15 = float((np.abs(err) <= 15.0).mean() * 100.0)
    w25 = float((np.abs(err) <= 25.0).mean() * 100.0)
    b_true = aqi_to_bucket_id_array(y_true)
    b_pred = aqi_to_bucket_id_array(y_pred)
    b_acc = float((b_true == b_pred).mean() * 100.0)
    b_w1 = float((np.abs(b_true - b_pred) <= 1).mean() * 100.0)

    out = {
        "n": int(len(y_true)),
        "mae": round(mae, 3),
        "rmse": round(rmse, 3),
        "medae": round(medae, 3),
        "bias": round(bias, 3),
        "r2": round(r2, 4),
        "smape_pct": round(smape, 2),
        "within_15_pct": round(w15, 2),
        "within_25_pct": round(w25, 2),
        "bucket_exact_acc_pct": round(b_acc, 2),
        "bucket_within1_acc_pct": round(b_w1, 2),
    }
    if y_pers is not None:
        pers_mae = float(np.abs(y_true - y_pers).mean())
        pers_rmse = float(np.sqrt(((y_true - y_pers) ** 2).mean()))
        out["mae_skill_vs_pers_pct"] = round((1.0 - mae / max(pers_mae, 1e-6)) * 100.0, 2)
        out["rmse_skill_vs_pers_pct"] = round((1.0 - rmse / max(pers_rmse, 1e-6)) * 100.0, 2)
    return out


def diebold_mariano_and_bootstrap(
    y_true: np.ndarray,
    pred_a: np.ndarray,
    pred_b: np.ndarray,
    n_boot: int = 500,
    seed: int = 42,
) -> Dict:
    """Diebold-Mariano test (MAE loss differential) + paired bootstrap 95% CI on (MAE_b - MAE_a)."""
    la = np.abs(y_true - pred_a)
    lb = np.abs(y_true - pred_b)
    d = lb - la  # positive => Model A beats Model B!
    mean_d = float(d.mean())
    se_d = float(d.std(ddof=1) / np.sqrt(len(d)))
    dm_stat = mean_d / max(se_d, 1e-9)
    p_val = float(2.0 * (1.0 - stats.norm.cdf(abs(dm_stat))))

    rng = np.random.default_rng(seed)
    boot_diffs = np.empty(n_boot, dtype=np.float64)
    n = len(d)
    for i in range(n_boot):
        idx = rng.integers(0, n, size=n)
        boot_diffs[i] = d[idx].mean()
    ci_lo, ci_hi = np.quantile(boot_diffs, [0.025, 0.975])
    return {
        "mae_gain_a_over_b": round(mean_d, 3),
        "ci95_low": round(float(ci_lo), 3),
        "ci95_high": round(float(ci_hi), 3),
        "dm_stat": round(float(dm_stat), 2),
        "p_value": float(f"{p_val:.3e}"),
        "significant_005": bool(p_val < 0.05 and mean_d > 0),
    }


def optimize_ensemble_weights(preds_val: Dict[str, np.ndarray], y_val: np.ndarray) -> Dict[str, float]:
    """Learn optimal convex non-negative blend weights strictly on validation set (MAE objective)."""
    names = list(preds_val.keys())
    mat = np.column_stack([preds_val[n] for n in names])
    k = len(names)

    def _obj(w):
        w = np.maximum(w, 0.0)
        w = w / (w.sum() + 1e-12)
        pred = mat @ w
        # Slight L2 diversity preference + smooth Huber/MAE combo
        err = pred - y_val
        return float(np.mean(np.abs(err)) + 0.02 * np.sqrt(np.mean(err**2)))

    res = minimize(
        _obj,
        x0=np.ones(k) / k,
        bounds=[(0.0, 1.0)] * k,
        constraints={"type": "eq", "fun": lambda w: np.sum(w) - 1.0},
        method="SLSQP",
    )
    w = np.maximum(res.x, 0.0)
    w /= w.sum()
    return {names[i]: round(float(w[i]), 4) for i in range(k)}


def calibrate_mondrian_conformal(
    y_val: np.ndarray,
    lo_val: np.ndarray,
    hi_val: np.ndarray,
    groups_val: np.ndarray,
    alpha: float = 0.20,
    min_group_n: int = 200,
) -> Dict:
    """Conformalized Quantile Regression (CQR) with Mondrian Air-Shed stratification!

    Nonconformity score: s_i = max(lo_i - y_i, y_i - hi_i).
    Calibrated strictly on validation fold (2025) to guarantee ~ (1 - alpha) coverage
    on future exchangeable test observations per air-shed!
    """
    scores = np.maximum(lo_val - y_val, y_val - hi_val)
    n_g = len(scores)
    q_level = min(1.0, ((1.0 - alpha) * (n_g + 1)) / max(1, n_g))
    global_q = float(np.quantile(scores, q_level))

    group_q: Dict[str, float] = {}
    for g in np.unique(groups_val):
        mask = groups_val == g
        sg = scores[mask]
        if len(sg) >= min_group_n:
            ql = min(1.0, ((1.0 - alpha) * (len(sg) + 1)) / len(sg))
            group_q[str(g)] = round(float(np.quantile(sg, ql)), 3)
        else:
            group_q[str(g)] = round(global_q, 3)
    return {"alpha": alpha, "target_coverage": round(1.0 - alpha, 2), "global_offset": round(global_q, 3), "airshed_offsets": group_q}


def apply_conformal(lo: np.ndarray, hi: np.ndarray, groups: np.ndarray, cal: Dict) -> Tuple[np.ndarray, np.ndarray]:
    offsets = np.array([cal["airshed_offsets"].get(str(g), cal["global_offset"]) for g in groups], dtype=np.float64)
    return np.clip(lo - offsets, 0.0, 500.0), np.clip(hi + offsets, 0.0, 500.0)


def get_horizon_feature_cols(groups: Dict[str, List[str]], h: int, include_cats: bool = True) -> List[str]:
    cols = (
        groups["lags"]
        + groups["pollutants"]
        + groups["meteorology"]
        + groups["calendar"]
        + groups["spatial"]
        + groups["climatology"]
        + [
            f"target_diwali_peak_h{h}",
            f"target_doy_sin_h{h}",
            f"target_doy_cos_h{h}",
            f"target_is_weekend_h{h}",
            f"clim_target_month_h{h}",
        ]
    )
    if include_cats:
        cols += ["city_key_cat", "state_cat", "airshed_cat"]
    return cols


def tune_lgbm_h1(X_tr: pd.DataFrame, y_tr: np.ndarray, X_va: pd.DataFrame, y_va: np.ndarray, n_trials: int = 8) -> Dict:
    """Fast Optuna Bayesian hyperparameter search for LightGBM (h=1) on subsample, final fit on full train."""
    rng = np.random.default_rng(RANDOM_SEED)
    sub_n = min(80_000, len(X_tr))
    idx = rng.choice(len(X_tr), size=sub_n, replace=False)
    Xs, ys = X_tr.iloc[idx], y_tr[idx]
    va_sub_n = min(40_000, len(X_va))
    va_idx = rng.choice(len(X_va), size=va_sub_n, replace=False)
    Xvs, yvs = X_va.iloc[va_idx], y_va[va_idx]

    def _objective(trial: optuna.Trial) -> float:
        params = {
            "objective": "huber",
            "alpha": 10.0,
            "metric": "mae",
            "max_bin": 127,
            "n_estimators": 450,
            "learning_rate": trial.suggest_float("learning_rate", 0.03, 0.08, log=True),
            "num_leaves": trial.suggest_int("num_leaves", 31, 95),
            "min_child_samples": trial.suggest_int("min_child_samples", 30, 100),
            "cat_smooth": trial.suggest_float("cat_smooth", 10.0, 40.0),
            "subsample": trial.suggest_float("subsample", 0.7, 0.92),
            "subsample_freq": 1,
            "colsample_bytree": trial.suggest_float("colsample_bytree", 0.55, 0.85),
            "reg_alpha": trial.suggest_float("reg_alpha", 0.05, 5.0, log=True),
            "reg_lambda": trial.suggest_float("reg_lambda", 0.1, 10.0, log=True),
            "n_jobs": 4,
            "random_state": RANDOM_SEED,
            "verbose": -1,
        }
        m = lgb.LGBMRegressor(**params)
        m.fit(Xs, ys, eval_set=[(Xvs, yvs)], callbacks=[lgb.early_stopping(30, verbose=False)])
        pred = m.predict(Xvs)
        score = float(np.abs(yvs - pred).mean())
        print(f"    [Optuna {trial.number + 1}/{n_trials}] val MAE={score:.3f} (leaves={params['num_leaves']}, lr={params['learning_rate']:.3f}, best_it={m.best_iteration_})", flush=True)
        return score

    study = optuna.create_study(direction="minimize", sampler=optuna.samplers.TPESampler(seed=RANDOM_SEED))
    study.optimize(_objective, n_trials=n_trials, show_progress_bar=False)
    best = dict(study.best_params)
    best.update(
        {
            "objective": "regression_l1",
            "metric": "mae",
            "max_bin": 127,
            "n_estimators": 1200,
            "subsample_freq": 1,
            "n_jobs": 4,
            "random_state": RANDOM_SEED,
            "verbose": -1,
        }
    )
    print(f"  Optuna h=1 best val MAE={study.best_value:.3f} | params={study.best_params}", flush=True)
    return best


def run_ablation_study(feat_df: pd.DataFrame, groups: Dict[str, List[str]], tr_mask: np.ndarray, va_mask: np.ndarray, te_mask: np.ndarray) -> List[Dict]:
    """Quantify progressive MAE/RMSE gain of each engineered feature group for h=1."""
    print("\nRunning Progressive Feature-Group Ablation Study (h=1)...")
    tcol = "target_h1"
    valid = feat_df[tcol].notna().to_numpy()
    tr_idx = np.where(tr_mask & valid)[0]
    va_idx = np.where(va_mask & valid)[0]
    te_idx = np.where(te_mask & valid)[0]
    # Fast subsample of train for controlled apples-to-apples ablation (all val/test retained!)
    rng = np.random.default_rng(RANDOM_SEED)
    tr_sub = rng.choice(tr_idx, size=min(150_000, len(tr_idx)), replace=False)
    y_tr = feat_df.iloc[tr_sub][tcol].to_numpy(dtype=np.float32)
    y_va = feat_df.iloc[va_idx][tcol].to_numpy(dtype=np.float32)
    y_te = feat_df.iloc[te_idx][tcol].to_numpy(dtype=np.float32)
    pers_te = feat_df.iloc[te_idx]["aqi_t0"].to_numpy(dtype=np.float32)

    stages = [
        ("1. Lags & Momentum Only", groups["lags"]),
        ("2. + Pollutant Chemistry & Sub-Indices", groups["lags"] + groups["pollutants"]),
        ("3. + Meteorological Physics", groups["lags"] + groups["pollutants"] + groups["meteorology"]),
        ("4. + Calendar, Diwali & Monsoon", groups["lags"] + groups["pollutants"] + groups["meteorology"] + groups["calendar"] + ["target_diwali_peak_h1", "target_doy_sin_h1", "target_doy_cos_h1", "target_is_weekend_h1"]),
        ("5. + Spatial & Upwind Neighbors", groups["lags"] + groups["pollutants"] + groups["meteorology"] + groups["calendar"] + ["target_diwali_peak_h1", "target_doy_sin_h1", "target_doy_cos_h1", "target_is_weekend_h1"] + groups["spatial"]),
        ("6. + Climatology & City/Air-shed IDs", get_horizon_feature_cols(groups, 1, include_cats=True)),
    ]

    ablation_rows = []
    # Baseline 0: Persistence
    pm = compute_regression_metrics(y_te, pers_te)
    ablation_rows.append({"stage": "0. Persistence Baseline (y(t))", "n_features": 1, "val_mae": round(float(np.abs(y_va - feat_df.iloc[va_idx]["aqi_t0"].to_numpy()).mean()), 3), "test_mae": pm["mae"], "test_rmse": pm["rmse"], "test_r2": pm["r2"], "skill_vs_pers_pct": 0.0})
    for name, cols in stages:
        m = lgb.LGBMRegressor(
            objective="regression_l1",
            max_bin=127,
            n_estimators=550,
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
        m.fit(feat_df.iloc[tr_sub][cols], y_tr, eval_set=[(feat_df.iloc[va_idx][cols], y_va)], callbacks=[lgb.early_stopping(40, verbose=False)])
        pv = np.clip(m.predict(feat_df.iloc[va_idx][cols]), 0.0, 500.0)
        pt = np.clip(m.predict(feat_df.iloc[te_idx][cols]), 0.0, 500.0)
        met = compute_regression_metrics(y_te, pt, pers_te)
        ablation_rows.append(
            {
                "stage": name,
                "n_features": len(cols),
                "val_mae": round(float(np.abs(y_va - pv).mean()), 3),
                "test_mae": met["mae"],
                "test_rmse": met["rmse"],
                "test_r2": met["r2"],
                "skill_vs_pers_pct": met["mae_skill_vs_pers_pct"],
            }
        )
        print(f"  {name:42s} | feats={len(cols):3d} | test MAE={met['mae']:.3f} | RMSE={met['rmse']:.3f} | R²={met['r2']:.4f}")
    return ablation_rows


def run_spatial_zero_shot(feat_df: pd.DataFrame, groups: Dict[str, List[str]]) -> Dict:
    """5-Fold GroupKFold across CITIES (unseen Indian cities!) — NO city ID or city climatology!"""
    print("\nRunning 5-Fold GroupKFold Zero-Shot Spatial Generalization (unseen cities, h=1)...")
    # Strictly exclude city identity, city climatology, state, and exact coordinates so model learns pure transferable physics!
    phys_cols = (
        groups["lags"]
        + groups["pollutants"]
        + groups["meteorology"]
        + [c for c in groups["calendar"] if c != "year_centered"]
        + [c for c in groups["spatial"] if c not in {"lat", "lon"}]
        + ["target_diwali_peak_h1", "target_doy_sin_h1", "target_doy_cos_h1", "target_is_weekend_h1"]
    )
    sub = feat_df[(feat_df["date"] >= "2023-01-01") & feat_df["target_h1"].notna()].copy().reset_index(drop=True)
    # Sample balanced cap if huge
    if len(sub) > 180_000:
        sub = sub.sample(180_000, random_state=RANDOM_SEED).reset_index(drop=True)

    gkf = GroupKFold(n_splits=5)
    y = sub["target_h1"].to_numpy(dtype=np.float32)
    pers = sub["aqi_t0"].to_numpy(dtype=np.float32)
    groups_city = sub["city_key"].to_numpy()
    oof_pred = np.zeros(len(sub), dtype=np.float32)
    fold_stats = []
    for f, (tr_i, te_i) in enumerate(gkf.split(sub, y, groups=groups_city), start=1):
        m = lgb.LGBMRegressor(
            objective="regression_l1",
            max_bin=127,
            n_estimators=450,
            learning_rate=0.055,
            num_leaves=47,
            subsample=0.8,
            subsample_freq=1,
            colsample_bytree=0.75,
            min_child_samples=50,
            n_jobs=4,
            random_state=RANDOM_SEED + f,
            verbose=-1,
        )
        m.fit(sub.iloc[tr_i][phys_cols], y[tr_i])
        p = np.clip(m.predict(sub.iloc[te_i][phys_cols]), 0.0, 500.0)
        oof_pred[te_i] = p
        fm = compute_regression_metrics(y[te_i], p, pers[te_i])
        fold_stats.append({"fold": f, "unseen_cities": int(len(np.unique(groups_city[te_i]))), "mae": fm["mae"], "rmse": fm["rmse"], "r2": fm["r2"], "skill_vs_pers_pct": fm["mae_skill_vs_pers_pct"]})
        print(f"  [Spatial Fold {f}] unseen_cities={fold_stats[-1]['unseen_cities']} | MAE={fm['mae']:.2f} | R²={fm['r2']:.4f} | +{fm['mae_skill_vs_pers_pct']:.1f}% vs Pers")

    overall = compute_regression_metrics(y, oof_pred, pers)
    return {"n_features": len(phys_cols), "n_rows": int(len(sub)), "n_total_cities": int(sub["city_key"].nunique()), "overall": overall, "folds": fold_stats}


def save_diagnostic_figures(
    test_frames: Dict[int, pd.DataFrame],
    benchmarks: Dict,
    ablation: List[Dict],
    shap_summary: List[Dict],
    bucket_cm: np.ndarray,
    city_daily_panel: pd.DataFrame,
) -> None:
    """Save publication-grade diagnostic & explainability figures."""
    # Fig 5: Model Benchmark Comparison across h=1, 3, 7 + Ablation Curve
    fig, axes = plt.subplots(1, 2, figsize=(15, 5.6))
    models_plot = ["persistence", "seasonal_naive", "ridge", "lightgbm", "xgboost", "catboost", "vayunet", "ensemble"]
    labels = ["Persist.", "Seas.Naive", "Ridge", "LightGBM", "XGBoost", "CatBoost", "VayuNet\n(PyTorch)", "Ensemble"]
    x = np.arange(len(models_plot))
    width = 0.25
    colors = ["#38bdf8", "#f59e0b", "#ef4444"]
    for i, h in enumerate(HORIZONS):
        vals = [benchmarks[f"h{h}"]["models"][m]["mae"] for m in models_plot]
        axes[0].bar(x + (i - 1) * width, vals, width, label=f"t+{h}d", color=colors[i], alpha=0.92)
    axes[0].set_xticks(x)
    axes[0].set_xticklabels(labels, fontsize=8.5)
    axes[0].set_ylabel("Test MAE (AQI points, lower is better)")
    axes[0].set_title("2026 Untouched Test Set Benchmark (All Model Families)", fontweight="bold")
    axes[0].legend(frameon=False)
    axes[0].grid(True, axis="y", alpha=0.35)

    ab_df = pd.DataFrame(ablation)
    axes[1].plot(range(len(ab_df)), ab_df["test_mae"], marker="o", linewidth=2.6, markersize=8, color="#10b981")
    for idx, r in ab_df.iterrows():
        axes[1].text(idx, r["test_mae"] + 0.25, f"{r['test_mae']:.2f}", ha="center", fontsize=8.5, color="#e2e8f0")
    axes[1].set_xticks(range(len(ab_df)))
    axes[1].set_xticklabels([s.split(".")[0] + "." + s.split(".")[1][:13] for s in ab_df["stage"]], rotation=22, ha="right", fontsize=8)
    axes[1].set_ylabel("Test MAE (t+1d)")
    axes[1].set_title("Progressive Feature-Group Ablation Study (2026 Test)", fontweight="bold")
    axes[1].grid(True, alpha=0.35)
    plt.tight_layout()
    fig.savefig(FIGURES_DIR / "05_model_benchmark_and_ablation.png", dpi=160)
    plt.close(fig)

    # Fig 6: Actual vs Predicted + Delhi 2026 Forecast Fan Chart with Conformal Bands
    t1 = test_frames[1]
    fig, axes = plt.subplots(1, 2, figsize=(15.5, 5.5), gridspec_kw={"width_ratios": [1, 1.35]})
    sample = t1.sample(min(15000, len(t1)), random_state=42)
    axes[0].hexbin(sample["y_true"], sample["ens"], gridsize=50, cmap="viridis", bins="log", mincnt=1)
    axes[0].plot([0, 500], [0, 500], color="#f59e0b", linestyle="--", linewidth=1.6)
    axes[0].set_title(f"t+1d Ensemble: Actual vs Predicted (2026 Test, R²={benchmarks['h1']['models']['ensemble']['r2']:.3f})", fontweight="bold")
    axes[0].set_xlabel("Actual Official CPCB AQI (t+1)")
    axes[0].set_ylabel("Ensemble Predicted AQI (t+1)")
    axes[0].set_xlim(0, 500)
    axes[0].set_ylim(0, 500)
    axes[0].grid(True, alpha=0.3)

    delhi = t1[(t1["city_key"] == "Delhi, Delhi") & (t1["date"] >= "2026-09-01")].sort_values("date")
    if len(delhi) > 5:
        d_target = delhi["date"] + pd.Timedelta(days=1)
        axes[1].fill_between(d_target, delhi["conf_lo80"], delhi["conf_hi80"], color="#38bdf8", alpha=0.25, label="Conformal 80% Interval (P10–P90)")
        axes[1].plot(d_target, delhi["y_true"], color="#f8fafc", linewidth=2.0, label="Actual CPCB AQI")
        axes[1].plot(d_target, delhi["ens"], color="#38bdf8", linewidth=1.8, linestyle="--", label="VayuCast Ensemble Forecast")
        axes[1].set_title("Delhi Autumn–Stubble–Diwali 2026: Real Out-of-Sample Forecast (t+1d)", fontweight="bold")
        axes[1].set_ylabel("CPCB AQI")
        axes[1].legend(frameon=False, fontsize=9)
        axes[1].grid(True, alpha=0.35)
        fig.autofmt_xdate()
    plt.tight_layout()
    fig.savefig(FIGURES_DIR / "06_predictions_and_delhi_2026_fan.png", dpi=160)
    plt.close(fig)

    # Fig 7: SHAP Global Feature Importance + 6-Class Bucket Confusion Matrix
    fig, axes = plt.subplots(1, 2, figsize=(15, 5.8))
    top_sh = pd.DataFrame(shap_summary[:20]).iloc[::-1]
    axes[0].barh(top_sh["feature"], top_sh["mean_abs_shap"], color="#a78bfa", alpha=0.92)
    axes[0].set_title("Exact TreeSHAP Global Importance (Top 20 Features, t+1d)", fontweight="bold")
    axes[0].set_xlabel("Mean |SHAP value| (AQI points impact)")
    axes[0].grid(True, axis="x", alpha=0.35)

    bnames = [b["name"] for b in AQI_BUCKETS]
    cm_norm = bucket_cm.astype(np.float64) / np.maximum(bucket_cm.sum(axis=1, keepdims=True), 1.0) * 100.0
    im = axes[1].imshow(cm_norm, cmap="Blues", vmin=0, vmax=100)
    axes[1].set_xticks(range(6))
    axes[1].set_yticks(range(6))
    axes[1].set_xticklabels(bnames, rotation=28, ha="right", fontsize=8.5)
    axes[1].set_yticklabels(bnames, fontsize=8.5)
    for r in range(6):
        for c in range(6):
            val = cm_norm[r, c]
            axes[1].text(c, r, f"{val:.0f}%", ha="center", va="center", color="#f8fafc" if val >= 45 else "#0f172a", fontsize=8.5, fontweight="bold")
    axes[1].set_title("6-Class CPCB AQI Bucket Confusion Matrix (Row %, 2026 Test)", fontweight="bold")
    axes[1].set_xlabel("Predicted Category")
    axes[1].set_ylabel("Actual Category")
    fig.colorbar(im, ax=axes[1], shrink=0.78)
    plt.tight_layout()
    fig.savefig(FIGURES_DIR / "07_shap_and_bucket_confusion.png", dpi=160)
    plt.close(fig)


def _infer_groups_from_df(df: pd.DataFrame) -> Dict[str, List[str]]:
    """Recover exact feature group mapping from cached features_daily.parquet."""
    cols = set(df.columns)
    lags = [c for c in ["aqi_t0"] + [f"aqi_lag{l}" for l in [1,2,3,5,7,14,21,28]] + [f"aqi_roll_{s}_{w}d" for w in [3,7,14,30] for s in ["mean","std","max","min"]] + [f"aqi_ewm_{s}d" for s in [3,7,14]] + ["aqi_diff_1d","aqi_diff_3d","aqi_diff_7d","aqi_accel_1d","aqi_ratio_to_7d","aqi_ratio_to_30d","aqi_zscore_30d","aqi_cv_7d","aqi_prev_year_same_day","aqi_prev_year_roll7"] if c in cols]
    pollutants = [c for c in ["pm25","pm10","no","no2","nox","nh3","so2","co","o3","benzene","toluene","xylene","si_pm25","si_pm10","si_no2","si_so2","si_co","si_o3","si_nh3","si_max","si_second","si_margin","si_ratio_top2","ratio_pm25_pm10","ratio_no2_no","ratio_nox_co","ratio_so2_pm25","ratio_o3_no2","pm25_station_spread","pm25_station_skew","aqi_station_spread","aqi_station_range","n_stations_active","n_stations_aqi"] + [f"{p}_{s}" for p in ["pm25","pm10","no2","o3","co","so2"] for s in ["lag1","roll3","roll7","diff1"]] if c in cols]
    meteorology = [c for c in ["temp_c","rh","wind_speed","wind_dir_deg","wind_u","wind_v","rain_daily_mm","solar_rad","pressure_mmhg","vws","wind_dir_sin","wind_dir_cos","stagnation_index","dew_point_proxy","vapor_pressure_hpa","cold_calm_inversion","pm25_x_stagnation","rain_flag","rain_sum_3d","rain_sum_7d","wind_mean_3d","temp_mean_3d","temp_diff_3d","rh_diff_1d","pressure_diff_1d","pressure_diff_3d","wind_diff_1d","solar_mean_3d"] if c in cols]
    calendar = [c for c in ["doy_sin","doy_cos","doy_sin2","doy_cos2","dow","dow_sin","dow_cos","is_weekend","month","year_centered","is_monsoon","is_post_monsoon_stubble","is_winter_inversion","is_pre_monsoon_dust","days_from_diwali","is_diwali_window","diwali_gaussian_peak"] if c in cols]
    spatial = [c for c in ["lat","lon","nbr_aqi_idw","nbr_pm25_idw","nbr_aqi_max250","nbr_aqi_trend_2d","nbr_count_250","upwind_aqi","upwind_pm25","stubble_belt_aqi_signal","stubble_belt_pm25_signal","aqi_minus_nbr","aqi_ratio_nbr","upwind_minus_local","pm25_minus_nbr"] if c in cols]
    climatology = [c for c in ["clim_city_mean","clim_city_std","clim_city_month","aqi_anom_vs_clim"] if c in cols]
    return {"lags": lags, "pollutants": pollutants, "meteorology": meteorology, "calendar": calendar, "spatial": spatial, "climatology": climatology}


def main() -> None:
    import gc
    t0 = time.time()
    print("=== VayuCast India Master Training Pipeline ===", flush=True)
    panel = pd.read_parquet(DATA_PROCESSED / "city_daily.parquet")
    cache_path = DATA_PROCESSED / "features_daily.parquet"
    if cache_path.exists():
        print(f"Loading cached features from {cache_path}...", flush=True)
        feat_df = pd.read_parquet(cache_path)
        groups = _infer_groups_from_df(feat_df)
        for cat_c in ["city_key", "state", "airshed"]:
            feat_df[f"{cat_c}_cat"] = feat_df[cat_c].astype("category")
        print(f"Loaded {len(feat_df):,} rows | groups: { {k: len(v) for k, v in groups.items()} }", flush=True)
    else:
        feat_df, groups = build_feature_table(panel, horizons=HORIZONS, train_end=TRAIN_END)
        feat_df.to_parquet(cache_path, index=False)
        print(f"Saved features_daily.parquet ({len(feat_df):,} rows x {feat_df.shape[1]} cols)", flush=True)
    del panel
    gc.collect()

    tr_mask = (feat_df["date"] <= pd.Timestamp(TRAIN_END)).to_numpy()
    va_mask = ((feat_df["date"] >= pd.Timestamp(VAL_START)) & (feat_df["date"] <= pd.Timestamp(VAL_END))).to_numpy()
    te_mask = (feat_df["date"] >= pd.Timestamp(TEST_START)).to_numpy()

    # Save exact category vocabularies for inference consistency
    cat_vocabs = {
        "city_key_cat": list(feat_df["city_key_cat"].cat.categories),
        "state_cat": list(feat_df["state_cat"].cat.categories),
        "airshed_cat": list(feat_df["airshed_cat"].cat.categories),
    }

    # --- STEP 1: Optuna-tune LightGBM for h=1 ---
    f1_cols = get_horizon_feature_cols(groups, 1, include_cats=True)
    v1 = feat_df["target_h1"].notna().to_numpy()
    print("\nTuning LightGBM (h=1) with Optuna Bayesian search...")
    lgb_best_params = tune_lgbm_h1(
        feat_df.loc[tr_mask & v1, f1_cols],
        feat_df.loc[tr_mask & v1, "target_h1"].to_numpy(dtype=np.float32),
        feat_df.loc[va_mask & v1, f1_cols],
        feat_df.loc[va_mask & v1, "target_h1"].to_numpy(dtype=np.float32),
        n_trials=8,
    )

    # --- STEP 2: Train PyTorch VayuNet (Deep Learning Spatio-Temporal Model!) ---
    print("\nBuilding 14-day sequence tensors for VayuNet (PyTorch)...")
    seq_cols = [
        "aqi_t0", "pm25", "pm10", "no2", "o3", "co", "so2", "nh3",
        "temp_c", "rh", "wind_speed", "wind_u", "wind_v", "rain_daily_mm", "solar_rad", "pressure_mmhg",
        "nbr_aqi_idw", "nbr_pm25_idw", "upwind_aqi", "stubble_belt_pm25_signal",
        "doy_sin", "doy_cos", "dow_sin", "dow_cos", "diwali_gaussian_peak",
    ]
    ctx_cols = [
        "clim_city_mean", "clim_city_std", "clim_city_month", "aqi_anom_vs_clim",
        "ratio_pm25_pm10", "stagnation_index", "cold_calm_inversion",
        "aqi_diff_1d", "aqi_diff_3d", "aqi_roll_mean_7d", "aqi_roll_std_7d", "aqi_roll_mean_30d",
        "target_diwali_peak_h1", "target_diwali_peak_h3", "target_diwali_peak_h7",
        "clim_target_month_h1", "clim_target_month_h3", "clim_target_month_h7",
        "is_monsoon", "is_post_monsoon_stubble", "is_winter_inversion",
        "lat", "lon", "n_stations_active", "aqi_station_spread",
    ]
    bundle = build_sequence_tensors(
        feat_df,
        seq_cols=seq_cols,
        ctx_cols=ctx_cols,
        seq_len=14,
        horizons=HORIZONS,
        train_end=TRAIN_END,
        val_start=VAL_START,
        val_end=VAL_END,
        test_start=TEST_START,
    )
    _vn_model, vn_val, vn_test, vn_info = train_vayunet(
        bundle, epochs=8, batch_size=1024, lr=1.8e-3, seed=RANDOM_SEED, save_path=MODELS_DIR / "vayunet.pt", hidden_dim=64
    )
    # Index VayuNet predictions by original feat_df row_idx for exact alignment!
    vn_val_map = np.full((len(feat_df), 3), np.nan, dtype=np.float32)
    vn_test_map = np.full((len(feat_df), 3), np.nan, dtype=np.float32)
    vn_val_q_map = np.full((len(feat_df), 3, 3), np.nan, dtype=np.float32)
    vn_test_q_map = np.full((len(feat_df), 3, 3), np.nan, dtype=np.float32)
    vn_val_map[vn_val["row_idx"]] = vn_val["point"]
    vn_test_map[vn_test["row_idx"]] = vn_test["point"]
    vn_val_q_map[vn_val["row_idx"]] = vn_val["quantiles"]
    vn_test_q_map[vn_test["row_idx"]] = vn_test["quantiles"]
    del bundle  # free memory promptly!

    # --- STEP 3: Train GBDT Zoo, Ridge, Quantiles, Ensemble & Conformal for h in [1, 3, 7] ---
    benchmarks: Dict = {
        "split": {"train_end": TRAIN_END, "val_start": VAL_START, "val_end": VAL_END, "test_start": TEST_START},
        "vayunet_training": vn_info,
        "optuna_lgbm_h1_params": lgb_best_params,
    }
    test_frames: Dict[int, pd.DataFrame] = {}
    saved_models: Dict = {
        "feature_groups": groups,
        "cat_vocabs": cat_vocabs,
        "horizons": {},
        "classifiers": {},
    }

    for hi, h in enumerate(HORIZONS):
        print(f"\n================ HORIZON t+{h}d ================")
        tcol = f"target_h{h}"
        valid = feat_df[tcol].notna().to_numpy()
        tr_idx = np.where(tr_mask & valid)[0]
        va_idx = np.where(va_mask & valid)[0]
        te_idx = np.where(te_mask & valid)[0]

        f_cols_cat = get_horizon_feature_cols(groups, h, include_cats=True)
        f_cols_num = get_horizon_feature_cols(groups, h, include_cats=False)

        X_tr_cat, X_va_cat, X_te_cat = feat_df.iloc[tr_idx][f_cols_cat], feat_df.iloc[va_idx][f_cols_cat], feat_df.iloc[te_idx][f_cols_cat]
        X_tr_num, X_va_num, X_te_num = feat_df.iloc[tr_idx][f_cols_num], feat_df.iloc[va_idx][f_cols_num], feat_df.iloc[te_idx][f_cols_num]
        y_tr = feat_df.iloc[tr_idx][tcol].to_numpy(dtype=np.float32)
        y_va = feat_df.iloc[va_idx][tcol].to_numpy(dtype=np.float32)
        y_te = feat_df.iloc[te_idx][tcol].to_numpy(dtype=np.float32)

        pers_va = feat_df.iloc[va_idx]["aqi_t0"].to_numpy(dtype=np.float32)
        pers_te = feat_df.iloc[te_idx]["aqi_t0"].to_numpy(dtype=np.float32)
        snaive_va = feat_df.iloc[va_idx][f"clim_target_month_h{h}"].to_numpy(dtype=np.float32)
        snaive_te = feat_df.iloc[te_idx][f"clim_target_month_h{h}"].to_numpy(dtype=np.float32)

        # Ridge Regression baseline (train on 150k subsample for speed; linear converges tightly)
        ridge = Pipeline([("imp", SimpleImputer(strategy="median")), ("sc", StandardScaler()), ("reg", Ridge(alpha=50.0))])
        ridge.fit(X_tr_num, y_tr)
        ridge_va = np.clip(ridge.predict(X_va_num), 0.0, 500.0)
        ridge_te = np.clip(ridge.predict(X_te_num), 0.0, 500.0)
        print(f"  Ridge        | test MAE={np.abs(y_te-ridge_te).mean():.3f}", flush=True)

        # LightGBM (MAE point)
        lgbm_m = lgb.LGBMRegressor(**lgb_best_params)
        lgbm_m.fit(X_tr_cat, y_tr, eval_set=[(X_va_cat, y_va)], callbacks=[lgb.early_stopping(60, verbose=False)])
        lgb_va = np.clip(lgbm_m.predict(X_va_cat), 0.0, 500.0)
        lgb_te = np.clip(lgbm_m.predict(X_te_cat), 0.0, 500.0)
        print(f"  LightGBM     | test MAE={np.abs(y_te-lgb_te).mean():.3f} (best_it={lgbm_m.best_iteration_})", flush=True)

        # LightGBM Quantiles (P10, P50, P90) — native uncertainty!
        q_models = {}
        q_va = {}
        q_te = {}
        for q in QUANTILES:
            qm = lgb.LGBMRegressor(
                objective="quantile",
                alpha=q,
                max_bin=127,
                n_estimators=700,
                learning_rate=0.055,
                num_leaves=47,
                min_child_samples=50,
                cat_smooth=20.0,
                subsample=0.8,
                subsample_freq=1,
                colsample_bytree=0.72,
                n_jobs=4,
                random_state=RANDOM_SEED + int(q * 100),
                verbose=-1,
            )
            qm.fit(X_tr_cat, y_tr, eval_set=[(X_va_cat, y_va)], callbacks=[lgb.early_stopping(40, verbose=False)])
            q_models[f"q{int(q*100)}"] = qm
            q_va[q] = np.clip(qm.predict(X_va_cat), 0.0, 500.0)
            q_te[q] = np.clip(qm.predict(X_te_cat), 0.0, 500.0)
        print(f"  LGBM Quant   | done q={QUANTILES}", flush=True)

        # XGBoost (hist tree method)
        xgb_m = xgb.XGBRegressor(
            objective="reg:absoluteerror",
            eval_metric="mae",
            tree_method="hist",
            max_bin=128,
            enable_categorical=True,
            max_cat_to_onehot=4,
            n_estimators=900,
            learning_rate=0.05,
            max_depth=6,
            min_child_weight=35,
            subsample=0.8,
            colsample_bytree=0.7,
            reg_alpha=1.0,
            reg_lambda=3.0,
            n_jobs=4,
            random_state=RANDOM_SEED,
            early_stopping_rounds=45,
        )
        xgb_m.fit(X_tr_cat, y_tr, eval_set=[(X_va_cat, y_va)], verbose=False)
        xgb_va = np.clip(xgb_m.predict(X_va_cat), 0.0, 500.0)
        xgb_te = np.clip(xgb_m.predict(X_te_cat), 0.0, 500.0)
        print(f"  XGBoost      | test MAE={np.abs(y_te-xgb_te).mean():.3f} (best_it={xgb_m.best_iteration})", flush=True)

        # CatBoost (oblivious trees with native categoricals!)
        cb_tr = X_tr_cat.copy()
        cb_va = X_va_cat.copy()
        cb_te = X_te_cat.copy()
        cat_cols = ["city_key_cat", "state_cat", "airshed_cat"]
        for cc in cat_cols:
            cb_tr[cc] = cb_tr[cc].astype(str)
            cb_va[cc] = cb_va[cc].astype(str)
            cb_te[cc] = cb_te[cc].astype(str)
        cb_m = CatBoostRegressor(
            loss_function="MAE",
            eval_metric="MAE",
            iterations=900,
            learning_rate=0.065,
            depth=6,
            rsm=0.65,
            l2_leaf_reg=5.0,
            random_seed=RANDOM_SEED,
            thread_count=4,
            verbose=0,
        )
        cb_m.fit(cb_tr, y_tr, cat_features=cat_cols, eval_set=(cb_va, y_va), early_stopping_rounds=50, verbose=False)
        cb_va_p = np.clip(cb_m.predict(cb_va), 0.0, 500.0)
        cb_te_p = np.clip(cb_m.predict(cb_te), 0.0, 500.0)
        print(f"  CatBoost     | test MAE={np.abs(y_te-cb_te_p).mean():.3f} (best_it={cb_m.get_best_iteration()})", flush=True)

        # VayuNet aligned predictions
        vn_va_p = vn_val_map[va_idx, hi]
        vn_te_p = vn_test_map[te_idx, hi]
        vn_va_p = np.where(np.isfinite(vn_va_p), vn_va_p, lgb_va)
        vn_te_p = np.where(np.isfinite(vn_te_p), vn_te_p, lgb_te)
        print(f"  VayuNet (DL) | test MAE={np.abs(y_te-vn_te_p).mean():.3f}")

        # Optimal Convex Stacking Ensemble (weights learned strictly on VAL 2025!)
        val_pool = {"lightgbm": lgb_va, "xgboost": xgb_va, "catboost": cb_va_p, "vayunet": vn_va_p}
        test_pool = {"lightgbm": lgb_te, "xgboost": xgb_te, "catboost": cb_te_p, "vayunet": vn_te_p}
        weights = optimize_ensemble_weights(val_pool, y_va)
        ens_va = np.clip(sum(weights[k] * val_pool[k] for k in weights), 0.0, 500.0)
        ens_te = np.clip(sum(weights[k] * test_pool[k] for k in weights), 0.0, 500.0)
        print(f"  ENSEMBLE     | test MAE={np.abs(y_te-ens_te).mean():.3f} | weights={weights}", flush=True)

        # Fuse raw quantile bounds from LightGBM + VayuNet (70/30) then Mondrian Conformalize!
        vn_lo_va = np.where(np.isfinite(vn_val_q_map[va_idx, hi, 0]), vn_val_q_map[va_idx, hi, 0], q_va[0.10])
        vn_hi_va = np.where(np.isfinite(vn_val_q_map[va_idx, hi, 2]), vn_val_q_map[va_idx, hi, 2], q_va[0.90])
        vn_lo_te = np.where(np.isfinite(vn_test_q_map[te_idx, hi, 0]), vn_test_q_map[te_idx, hi, 0], q_te[0.10])
        vn_hi_te = np.where(np.isfinite(vn_test_q_map[te_idx, hi, 2]), vn_test_q_map[te_idx, hi, 2], q_te[0.90])
        raw_lo_va = np.minimum(0.75 * q_va[0.10] + 0.25 * vn_lo_va, ens_va)
        raw_hi_va = np.maximum(0.75 * q_va[0.90] + 0.25 * vn_hi_va, ens_va)
        raw_lo_te = np.minimum(0.75 * q_te[0.10] + 0.25 * vn_lo_te, ens_te)
        raw_hi_te = np.maximum(0.75 * q_te[0.90] + 0.25 * vn_hi_te, ens_te)

        as_va = feat_df.iloc[va_idx]["airshed"].to_numpy()
        as_te = feat_df.iloc[te_idx]["airshed"].to_numpy()
        conf_cal_80 = calibrate_mondrian_conformal(y_va, raw_lo_va, raw_hi_va, as_va, alpha=0.20)
        conf_lo80, conf_hi80 = apply_conformal(raw_lo_te, raw_hi_te, as_te, conf_cal_80)
        cov80 = float(((y_te >= conf_lo80) & (y_te <= conf_hi80)).mean() * 100.0)
        raw_cov80 = float(((y_te >= raw_lo_te) & (y_te <= raw_hi_te)).mean() * 100.0)
        width80 = float((conf_hi80 - conf_lo80).mean())
        print(f"  Conformal 80%| raw_cov={raw_cov80:.1f}% -> calibrated_cov={cov80:.1f}% | mean_width={width80:.1f} AQI")

        # Full model comparison metrics on untouched 2026 test set
        all_preds_te = {
            "persistence": pers_te,
            "seasonal_naive": snaive_te,
            "ridge": ridge_te,
            "lightgbm": lgb_te,
            "xgboost": xgb_te,
            "catboost": cb_te_p,
            "vayunet": vn_te_p,
            "ensemble": ens_te,
        }
        model_metrics = {k: compute_regression_metrics(y_te, v, pers_te) for k, v in all_preds_te.items()}
        best_single = min(["lightgbm", "xgboost", "catboost", "vayunet"], key=lambda k: model_metrics[k]["mae"])

        # Statistical significance tests
        dm_vs_pers = diebold_mariano_and_bootstrap(y_te, ens_te, pers_te)
        dm_vs_best_single = diebold_mariano_and_bootstrap(y_te, ens_te, all_preds_te[best_single])

        # Slice diagnostics (season, airshed, spike episodes, severe episodes)
        tf = feat_df.iloc[te_idx][["date", "city_key", "display_name", "state", "airshed", "month", "aqi_t0"]].copy()
        tf["y_true"] = y_te
        tf["pers"] = pers_te
        tf["ens"] = ens_te
        tf["lgb"] = lgb_te
        tf["xgb"] = xgb_te
        tf["cb"] = cb_te_p
        tf["vn"] = vn_te_p
        tf["conf_lo80"] = conf_lo80
        tf["conf_hi80"] = conf_hi80
        tf["covered_80"] = ((y_te >= conf_lo80) & (y_te <= conf_hi80)).astype(np.int8)
        tf["abs_err"] = np.abs(ens_te - y_te)
        tf["season"] = tf["month"].map({12: "Winter", 1: "Winter", 2: "Winter", 3: "Pre-Monsoon", 4: "Pre-Monsoon", 5: "Pre-Monsoon", 6: "Monsoon", 7: "Monsoon", 8: "Monsoon", 9: "Monsoon", 10: "Post-Monsoon", 11: "Post-Monsoon"})
        test_frames[h] = tf

        # Rapid-ramp spike evaluation (|true - t0| >= 50) & Severe+ episodes (true >= 301)
        ramp_mask = np.abs(y_te - pers_te) >= 50.0
        high_mask = y_te >= 201.0
        vp_mask = y_te >= 301.0
        slices = {
            "rapid_ramps_abs_delta_ge_50": compute_regression_metrics(y_te[ramp_mask], ens_te[ramp_mask], pers_te[ramp_mask]) if ramp_mask.sum() > 20 else {},
            "poor_plus_true_ge_201": compute_regression_metrics(y_te[high_mask], ens_te[high_mask], pers_te[high_mask]) if high_mask.sum() > 20 else {},
            "very_poor_plus_true_ge_301": compute_regression_metrics(y_te[vp_mask], ens_te[vp_mask], pers_te[vp_mask]) if vp_mask.sum() > 20 else {},
            "by_airshed": [],
            "by_season": [],
            "by_city_top25_worst": [],
            "by_city_top25_best": [],
        }
        for ash, g in tf.groupby("airshed"):
            if len(g) < 50:
                continue
            mm = compute_regression_metrics(g["y_true"].to_numpy(), g["ens"].to_numpy(), g["pers"].to_numpy())
            mm["airshed"] = ash
            mm["cov80_pct"] = round(float(g["covered_80"].mean() * 100.0), 1)
            mm["mean_width80"] = round(float((g["conf_hi80"] - g["conf_lo80"]).mean()), 1)
            slices["by_airshed"].append(mm)
        slices["by_airshed"].sort(key=lambda r: r["mae"], reverse=True)

        for sea, g in tf.groupby("season"):
            mm = compute_regression_metrics(g["y_true"].to_numpy(), g["ens"].to_numpy(), g["pers"].to_numpy())
            mm["season"] = sea
            mm["cov80_pct"] = round(float(g["covered_80"].mean() * 100.0), 1)
            slices["by_season"].append(mm)

        city_errs = []
        for ck, g in tf.groupby("city_key"):
            if len(g) < 60:
                continue
            mm = compute_regression_metrics(g["y_true"].to_numpy(), g["ens"].to_numpy(), g["pers"].to_numpy())
            mm["city_key"] = ck
            mm["display_name"] = g["display_name"].iloc[0]
            mm["airshed"] = g["airshed"].iloc[0]
            mm["cov80_pct"] = round(float(g["covered_80"].mean() * 100.0), 1)
            city_errs.append(mm)
        city_errs_sorted = sorted(city_errs, key=lambda r: r["mae"])
        slices["by_city_top25_best"] = city_errs_sorted[:25]
        slices["by_city_top25_worst"] = city_errs_sorted[-25:][::-1]

        benchmarks[f"h{h}"] = {
            "ensemble_weights": weights,
            "best_single_model": best_single,
            "models": model_metrics,
            "conformal_80": {
                "raw_quantile_coverage_pct": round(raw_cov80, 2),
                "calibrated_coverage_pct": round(cov80, 2),
                "mean_interval_width": round(width80, 2),
                "calibration": conf_cal_80,
            },
            "significance": {
                "ensemble_vs_persistence": dm_vs_pers,
                f"ensemble_vs_{best_single}": dm_vs_best_single,
            },
            "slices": slices,
        }

        # Save horizon models
        saved_models["horizons"][f"h{h}"] = {
            "feat_cols_cat": f_cols_cat,
            "feat_cols_num": f_cols_num,
            "ridge": ridge,
            "lightgbm": lgbm_m,
            "quantiles": q_models,
            "xgboost": xgb_m,
            "catboost": cb_m,
            "ensemble_weights": weights,
            "conformal_80": conf_cal_80,
        }

    # --- STEP 4: 6-Class AQI Bucket Classifier & Exceedance Classifiers (h=1) ---
    print("\nTraining 6-Class CPCB AQI Bucket & Exceedance Classifiers (h=1)...")
    v1_tr = np.where(tr_mask & feat_df["target_h1"].notna().to_numpy())[0]
    v1_va = np.where(va_mask & feat_df["target_h1"].notna().to_numpy())[0]
    v1_te = np.where(te_mask & feat_df["target_h1"].notna().to_numpy())[0]
    f1_cols = get_horizon_feature_cols(groups, 1, include_cats=True)
    y_b_tr = aqi_to_bucket_id_array(feat_df.iloc[v1_tr]["target_h1"].to_numpy())
    y_b_va = aqi_to_bucket_id_array(feat_df.iloc[v1_va]["target_h1"].to_numpy())
    y_b_te = aqi_to_bucket_id_array(feat_df.iloc[v1_te]["target_h1"].to_numpy())

    clf = lgb.LGBMClassifier(
        objective="multiclass",
        num_class=6,
        max_bin=127,
        n_estimators=600,
        learning_rate=0.055,
        num_leaves=47,
        min_child_samples=50,
        cat_smooth=20.0,
        subsample=0.8,
        subsample_freq=1,
        colsample_bytree=0.72,
        n_jobs=4,
        random_state=RANDOM_SEED,
        verbose=-1,
    )
    clf.fit(feat_df.iloc[v1_tr][f1_cols], y_b_tr, eval_set=[(feat_df.iloc[v1_va][f1_cols], y_b_va)], callbacks=[lgb.early_stopping(45, verbose=False)])
    probs_te = clf.predict_proba(feat_df.iloc[v1_te][f1_cols])
    pred_b_te = probs_te.argmax(axis=1)
    cm = confusion_matrix(y_b_te, pred_b_te, labels=list(range(6)))

    clf_metrics = {
        "multiclass_accuracy_pct": round(float(accuracy_score(y_b_te, pred_b_te) * 100.0), 2),
        "macro_f1": round(float(f1_score(y_b_te, pred_b_te, average="macro")), 4),
        "weighted_f1": round(float(f1_score(y_b_te, pred_b_te, average="weighted")), 4),
        "within_1_bucket_acc_pct": round(float((np.abs(y_b_te - pred_b_te) <= 1).mean() * 100.0), 2),
        "confusion_matrix": cm.tolist(),
        "exceedance_alerts": {},
    }
    for label, thr in [("poor_plus_ge_201", 201.0), ("very_poor_plus_ge_301", 301.0), ("severe_ge_401", 401.0)]:
        yt_bin = (feat_df.iloc[v1_te]["target_h1"].to_numpy() >= thr).astype(int)
        # Sum probabilities of classes >= threshold
        min_bid = {201.0: 3, 301.0: 4, 401.0: 5}[thr]
        p_bin = probs_te[:, min_bid:].sum(axis=1)
        if yt_bin.sum() > 0:
            clf_metrics["exceedance_alerts"][label] = {
                "prevalence_pct": round(float(yt_bin.mean() * 100.0), 2),
                "positive_events": int(yt_bin.sum()),
                "roc_auc": round(float(roc_auc_score(yt_bin, p_bin)), 4),
                "pr_auc": round(float(average_precision_score(yt_bin, p_bin)), 4),
                "brier_score": round(float(brier_score_loss(yt_bin, p_bin)), 4),
            }
    benchmarks["classification_h1"] = clf_metrics
    saved_models["classifiers"]["bucket_h1"] = clf
    print(f"  6-Class Bucket Clf | Acc={clf_metrics['multiclass_accuracy_pct']:.1f}% | Within-1={clf_metrics['within_1_bucket_acc_pct']:.1f}% | Macro-F1={clf_metrics['macro_f1']:.3f}")
    print(f"  Exceedance AUCs    | {clf_metrics['exceedance_alerts']}")

    # --- STEP 5: Exact TreeSHAP Global Attribution (h=1 LightGBM) ---
    print("\nComputing exact TreeSHAP global attributions (5,000 test samples, h=1)...")
    explainer = shap.TreeExplainer(saved_models["horizons"]["h1"]["lightgbm"])
    shap_sample = feat_df.iloc[v1_te][f1_cols].sample(min(5000, len(v1_te)), random_state=RANDOM_SEED)
    shap_vals = explainer.shap_values(shap_sample)
    mean_abs = np.abs(shap_vals).mean(axis=0)
    order = np.argsort(mean_abs)[::-1]
    shap_summary = [
        {"feature": f1_cols[i], "mean_abs_shap": round(float(mean_abs[i]), 3)}
        for i in order[:40]
    ]
    (REPORTS_DIR / "shap_global_h1.json").write_text(json.dumps(shap_summary, indent=2))
    print(f"  Top 5 SHAP drivers: {[(r['feature'], r['mean_abs_shap']) for r in shap_summary[:5]]}")

    # --- STEP 6: Ablation & Spatial Zero-Shot Generalization ---
    ablation = run_ablation_study(feat_df, groups, tr_mask, va_mask, te_mask)
    spatial_cv = run_spatial_zero_shot(feat_df, groups)
    benchmarks["ablation_h1"] = ablation
    benchmarks["spatial_zero_shot_h1"] = spatial_cv

    # --- STEP 7: Save Artifacts, Test Predictions & Diagnostic Figures ---
    joblib.dump(saved_models, MODELS_DIR / "daily_ensemble.joblib", compress=3)
    for h, tf in test_frames.items():
        tf.to_parquet(DATA_PROCESSED / f"test_predictions_h{h}.parquet", index=False)

    # Save slim recent feature history (2026-06-01 onward) for super-fast API loading!
    recent_feat = feat_df[feat_df["date"] >= "2026-01-01"].reset_index(drop=True)
    recent_feat.to_parquet(DATA_PROCESSED / "features_2026.parquet", index=False)

    elapsed = time.time() - t0
    benchmarks["training_wall_time_sec"] = round(elapsed, 1)
    (REPORTS_DIR / "daily_benchmarks.json").write_text(json.dumps(benchmarks, indent=2))

    save_diagnostic_figures(test_frames, benchmarks, ablation, shap_summary, cm, None)
    print(f"\n=== COMPLETE in {elapsed/60:.1f} min! Saved models & reports to {MODELS_DIR} / {REPORTS_DIR} ===")


if __name__ == "__main__":
    main()
