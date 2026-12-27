# AQI Forecaster

**Real-World Spatio-Temporal Multi-Horizon Air Quality Forecasting & Intelligence Platform for India (2017–2026)**

Built entirely on **official real-world Central Pollution Control Board (CPCB)** monitoring data — **zero synthetic data** — covering **535,619 daily city-AQI records across 327 cities & 658 stations**, **1.7M+ station-day pollutant & meteorology records**, and **12.5 million valid hourly readings** through November/December 2026.

---

## Highlights
- **Multi-Family Diverse Ensemble** across `t+1d`, `t+3d`, and `t+7d`:
  - **LightGBM** (Optuna-tuned + Quantiles `P10/P50/P90` + 6-Class Category & Exceedance Classifiers)
  - **XGBoost** (`hist`, regularized multi-horizon)
  - **CatBoost** (oblivious symmetric trees with native categoricals)
  - **VayuNet (PyTorch)** — Multi-scale Dilated Conv1D + GRU + Temporal Attention + Gated Residual Network + City/Air-shed Embeddings over 14-day causal sequences (earns **`41.7%`** ensemble weight at `t+7d`!)
- **Untouched 2026 Chronological Holdout:** `MAE = 13.659` (`t+1d`, **`+27.1%`** vs persistence, **`+44.8%`** on rapid-ramp shocks `|ΔAQI| ≥ 50`, **`R² = 0.8430`**), `22.224` (`t+3d`), `25.026` (`t+7d`).
- **Mondrian Conformal Prediction:** Air-shed-stratified 80% prediction intervals calibrated on 2025 achieve **`81.0%` / `81.2%` / `80.8%`** empirical coverage on untouched 2026 data.
- **Zero-Shot Spatial Generalization:** 5-fold GroupKFold on *unseen* Indian cities hits **`MAE = 15.035`**, **`R² = 0.8635`**, **`+27.1%`** vs persistence.
- **Exact Statutory CPCB NAQI Engine:** Reconciled across 528,806 real city-days (`r = 0.9509`, median error `7.0`, `99.48%` within ±1 bucket).
- **Exact TreeSHAP Explainability** (global & local per-city, per-date drivers) + **Causal What-If Policy/Weather Simulator** + **40-City Hourly Forecaster** (`+1h` MAE `1.37`, `+6h` `5.77`, `+12h` `9.89`, `+24h` `15.35`).
- **Forensic 2026 Drift Audit:** Quantifies matched-cohort trends (194 constant cities 2022–2026) and flags the CPCB 2026 portal-revamp shift on `CO` (`PSI = 0.44`) and `wind_speed` (`PSI = 0.22`).
- **100% Offline-Capable Interactive Web Dashboard:** FastAPI + Apache ECharts (vendored locally) + simplified Indian States GeoJSON map — no CDN required.

---

## Quick Start

```bash
# 1. Inspect / run dashboard immediately (models & processed data included!)
make serve
# Open http://localhost:8000

# 2. Run unit, causality/leakage & API tests
make test

# 3. Full reproduction from raw CPCB parquet files
make prep    # Data QC, NAQI reconciliation & city/hourly panel build
make eda     # Matched-cohort analysis, PSI drift audit & figs 01–04
make train   # Daily multi-model ensemble + hourly forecaster + figs 05–07
```

## Project Layout
```
├── api/index.py         # Vercel Python Function entrypoint exporting FastAPI app
├── app/static/          # Interactive dashboard (HTML/CSS/JS, vendored ECharts, India GeoJSON)
├── data/
│   ├── raw/             # Official CPCB Parquet files (gitignored; download via Vonter/india-cpcb-aqi)
│   └── processed/       # Runtime ZSTD Parquet panels, features_2026 & diurnal profiles
├── docs/MODEL_CARD.md   # Full scientific methodology, benchmarks, drift & limitations
├── models/              # Saved ensemble (25 MB), VayuNet PyTorch (472 KB), hourly LGB (9 MB)
├── reports/
│   ├── *.json           # Audit, EDA, benchmarks, ablation, spatial CV, SHAP, hourly metrics
│   └── figures/         # 7 publication-grade dark-theme diagnostic PNGs
├── src/vayucast/        # Modular Python package (config, cpcb_naqi, data_prep, features, vayunet, train_daily, train_hourly, predict, api)
├── tests/               # pytest suite (NAQI accuracy, zero-leakage invariance, API contracts)
├── requirements.txt     # Lean runtime deps (CPU PyTorch index) for deployment
├── requirements-train.txt # Full training, EDA, Optuna & testing deps
└── vercel.json          # Vercel deployment & bundle exclusion configuration
```

## Data Attribution & License
- Official **Central Pollution Control Board (CPCB)** India data via [`Vonter/india-cpcb-aqi`](https://github.com/Vonter/india-cpcb-aqi) (Open Database License, ODbL 1.0).
- Station coordinates from [`saketlab/vayuayanR`](https://github.com/saketlab/vayuayanR) (`cpcb_station_directory.json`); 10 small-town fallback coordinates via OpenStreetMap Nominatim.
- See [docs/MODEL_CARD.md](docs/MODEL_CARD.md) for full scientific documentation and limitations.
