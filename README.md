<div align="center">

<img src="docs/assets/hero-banner.svg" alt="AQI Forecaster — Animated India Air Quality Intelligence Banner" width="100%" />

<br/>

[![Live Demo](https://img.shields.io/badge/Live_Demo-aqi--predictor--ten.vercel.app-0ea5e9?style=for-the-badge&logo=vercel&logoColor=white)](https://aqi-predictor-ten.vercel.app)
[![Download Android APK](https://img.shields.io/badge/Android_APK-v1.0.0_(2.7_MB)-0f6b6e?style=for-the-badge&logo=android&logoColor=white)](https://github.com/hrdk6/AQI-Predictor/releases/latest)
[![GitHub Repo](https://img.shields.io/badge/GitHub-hrdk6%2FAQI--Predictor-181717?style=for-the-badge&logo=github&logoColor=white)](https://github.com/hrdk6/AQI-Predictor)
[![Python 3.12](https://img.shields.io/badge/Python-3.12-3776ab?style=for-the-badge&logo=python&logoColor=white)](https://www.python.org/)
[![PyTorch CPU](https://img.shields.io/badge/PyTorch-VayuNet_DL-ee4c2c?style=for-the-badge&logo=pytorch&logoColor=white)](src/vayucast/vayunet.py)
[![FastAPI](https://img.shields.io/badge/FastAPI-Production_API-009688?style=for-the-badge&logo=fastapi&logoColor=white)](src/vayucast/api.py)
[![Tests](https://img.shields.io/badge/Tests-5%2F5_Passing-10b981?style=for-the-badge&logo=pytest&logoColor=white)](tests/)
[![Data](https://img.shields.io/badge/Data-CPCB_ODbL_1.0-6366f1?style=for-the-badge)](https://github.com/Vonter/india-cpcb-aqi)

<p>
  <a href="#-live-features"><b>Live Features</b></a> •
  <a href="#-system-architecture"><b>Architecture</b></a> •
  <a href="#-real-world-dataset--forensic-qc"><b>Dataset & QC</b></a> •
  <a href="#-vayunet-deep-learning"><b>VayuNet DL</b></a> •
  <a href="#-benchmarks--ablation"><b>Benchmarks</b></a> •
  <a href="#-visual-showcase"><b>Visual Showcase</b></a> •
  <a href="#-api-reference"><b>API</b></a> •
  <a href="#-quick-start"><b>Quick Start</b></a>
</p>

<img src="docs/assets/aqi-spectrum.svg" alt="Animated Official CPCB National Air Quality Index Spectrum" width="100%" />

</div>

<img src="docs/assets/section-wave.svg" width="100%" alt="" />

## Why AQI Forecaster Is Different

Most India AQI projects rely on a **2015–2020 Kaggle CSV (26 cities, ~29K rows)** or **synthetic / mathematically back-calculated pollutants**, with random train/test splits that leak future observations.

**AQI Forecaster** is engineered from the ground up for **real-world atmospheric rigor** and **production interactivity**:

| Dimension | Typical Demo Project | **AQI Forecaster** |
| :--- | :--- | :--- |
| **Data Source** | 26-city 2015–2020 CSV or synthetic | **Official CPCB 2017–2026** (`535,619` city-days, **327 cities**, **658 stations**, **12.5M hourly readings**) |
| **Geocoding** | Hardcoded top 10 metros | **327 / 327 (100%)** verified station coordinates (CPCB directory + 10 OSM towns) |
| **Validation** | Random K-Fold (leaks time!) | **Strict chronological split** (Train `≤2024` → Val/Cal `2025` → **Untouched Test `2026`**) + **5-Fold Leave-Cities-Out** |
| **Leakage Proof** | None | Automated **bit-identical future-perturbation invariance test** in `pytest` |
| **Model Diversity** | Single Random Forest / XGBoost | **8 models across 4 families:** LightGBM + XGBoost + CatBoost + **PyTorch `VayuNet` (Conv1D+GRU+Attn)** |
| **Uncertainty** | Point guess only | **Air-shed Mondrian Conformal 80% Intervals** (`81.0%` / `81.2%` / `80.8%` empirical coverage in 2026!) |
| **Explainability** | Bar chart of gain | **Exact TreeSHAP** (global 5,000-row + live local per-city, per-date drivers) |
| **Interactive App** | Static notebook | **Deployed live on Vercel** with Dual Dark/Light themes, animated ECharts, India GeoJSON & What-If Simulator |

---

## Live Features

Open **[aqi-predictor-ten.vercel.app](https://aqi-predictor-ten.vercel.app)** — 6 interactive views powered by real trained models:

1. **National Map** — Interactive India GeoJSON network with rippling hotspot beacons, date scrubber (`Diwali+1 2026`, `Monsoon Clean`, `Winter Peak`, `Latest`), category donut, air-shed risk bars, and clickable hotspot/cleanest tables.
2. **Forecast Studio** — Multi-horizon (`t+1d`, `t+3d`, `t+7d`) ensemble cards, individual model votes (`LGBM`, `XGB`, `CatB`, `VayuNet`), conformal 80% fan chart with **Diwali 2026 live backtest**, local TreeSHAP attribution, 6-class exceedance alerts, and 10-year seasonality.
3. **Hourly & Diurnal Lab** — Indian seasonal diurnal curves from **12.5 million real hourly readings** + live 40-city LightGBM `+1h / +6h / +12h / +24h` forecasts.
4. **What-If Counterfactual Lab** — Perturb `PM2.5`, `PM10`, `NO₂`, upwind stubble signal, wind speed, rainfall, and temperature with 1-click presets (*GRAP-IV Curb*, *Western Disturbance*, *Rain Washout*, *Stubble Surge*) — recomputes statutory CPCB NAQI + physics ratios and executes the real trained ensemble.
5. **CPCB NAQI Calculator** — Official CPCB (2014) piecewise-linear sub-index engine enforcing the statutory **≥3 pollutants including PM₂.₅ or PM₁₀** rule, dominant pollutant identification, and health advisories.
6. **ML Lab & Drift Observatory** — Interactive 2026 untouched test leaderboard, Diebold-Mariano significance, ablation curve, global TreeSHAP, Mondrian conformal coverage by air-shed, **2024 vs 2026 PSI drift audit**, 194-city matched-cohort trend, and 7 publication figures.

<img src="docs/assets/section-wave.svg" width="100%" alt="" />

## System Architecture

```mermaid
flowchart TB
    subgraph SRC["1. Official Real-World Data"]
        A1["CPCB Daily Pollutants & Met\n(1.70M station-days, 2016–2026)"]
        A2["CPCB Official 4 p.m. AQI\n(535K city-days, 327 cities)"]
        A3["CPCB Hourly City AQI\n(12.5M valid readings, 2018–2026)"]
        A4["Verified Station Coords\n(CPCB Directory + 10 OSM)"]
    end

    subgraph PREP["2. QC & Statutory NAQI"]
        B1["Physical Bounds &\n7-Day Flatline Filter"]
        B2["Robust City Median &\nCircular Vector Wind"]
        B3["CPCB NAQI Engine\n(r = 0.9509 Audit)"]
    end

    subgraph FEAT["3. Strictly Causal Features (207 cols)"]
        C1["Multi-Scale Lags, EWMAs\n& Volatility (38)"]
        C2["Chemistry Ratios &\nSub-Indices (57)"]
        C3["Met Physics: Stagnation,\nInversion & Washout (28)"]
        C4["Diwali, Stubble, Monsoon\n& Cyclical Calendar (17)"]
        C5["IDW & Upwind Spatial\nNeighbor Transport (15)"]
    end

    subgraph ZOO["4. Diverse Model Zoo"]
        D1["LightGBM (Optuna)\nPoint + P10/P50/P90 + Clf"]
        D2["XGBoost (Hist)\nMulti-Horizon"]
        D3["CatBoost (Oblivious)\nNative Categoricals"]
        D4["VayuNet (PyTorch)\nConv1D + GRU + Attention"]
    end

    subgraph CAL["5. Calibration & XAI"]
        E1["SLSQP Convex\nMeta-Ensemble"]
        E2["Mondrian Conformal\n80% Intervals"]
        E3["Exact TreeSHAP\nGlobal & Local"]
    end

    subgraph APP["6. Production Serving (Vercel)"]
        F1["FastAPI Python 3.12\nFluid Compute + Large Fn"]
        F2["Interactive ECharts UI\nDark/Light Glass + GeoJSON"]
    end

    A1 & A2 & A4 --> B1 --> B2 --> B3
    A3 --> B2
    B3 --> C1 & C2 & C3 & C4 & C5
    C1 & C2 & C3 & C4 & C5 --> D1 & D2 & D3 & D4
    D1 & D2 & D3 & D4 --> E1 --> E2 & E3
    E2 & E3 --> F1 --> F2

    style SRC fill:#0f2942,stroke:#38bdf8,stroke-width:2px,color:#e0f2fe
    style PREP fill:#162a3d,stroke:#2dd4bf,stroke-width:2px,color:#ccfbf1
    style FEAT fill:#1e2447,stroke:#818cf8,stroke-width:2px,color:#e0e7ff
    style ZOO fill:#2d1f47,stroke:#c084fc,stroke-width:2px,color:#f3e8ff
    style CAL fill:#12342c,stroke:#34d399,stroke-width:2px,color:#d1fae5
    style APP fill:#38211b,stroke:#fb923c,stroke-width:2px,color:#ffedd5
```

<img src="docs/assets/section-wave.svg" width="100%" alt="" />

## Strict Zero-Leakage Validation Design

```mermaid
flowchart LR
    T1["TRAIN SET\n2017-01-01 to 2024-12-31\n(~369K city-days)"] --> T2["VALIDATION & CALIBRATION\n2025-01-01 to 2025-12-31\nEarly stopping • Blend weights\nMondrian conformal offsets"] --> T3["UNTOUCHED FINAL TEST\n2026-01-01 to 2026-11-30\n(~81.5K city-days, post-revamp)\nNever seen during tuning!"]
    T4["ZERO-SHOT SPATIAL CV\n5-Fold GroupKFold by City\nNo city ID • No coordinates\nNo city climatology"] --> T5["Transferable Physics Check\nMAE 15.035 • R² 0.8635\n+27.1% vs Persistence"]

    style T1 fill:#1e3a5f,stroke:#38bdf8,stroke-width:2px,color:#f0f9ff
    style T2 fill:#3b2f63,stroke:#a78bfa,stroke-width:2px,color:#f5f3ff
    style T3 fill:#134e4a,stroke:#2dd4bf,stroke-width:2px,color:#f0fdfa
    style T4 fill:#422006,stroke:#fbbf24,stroke-width:2px,color:#fefce8
    style T5 fill:#14532d,stroke:#4ade80,stroke-width:2px,color:#f0fdf4
```

> **Causal Guarantee (`tests/test_core.py`):** Every feature at anchor day `t` is verified by a **future-perturbation invariance test** — overwriting all future AQI, PM₂.₅, and wind values after cutoff day `t` with extreme values (`499`, `999`, `25 m/s`) leaves every single feature row `≤ t` **bit-identical**!

---

## VayuNet (PyTorch) Deep Architecture

Why combine gradient-boosted trees with a deep sequence model? At `t+1d`, tabular pollutant sub-indices dominate; by **`t+7d`**, multi-week synoptic weather waves and regional persistence govern air quality — and **VayuNet automatically earns the #1 blend weight (`41.7%`) at `t+7d`**!

```mermaid
flowchart TD
    IN1["14-Day Causal Multivariate Sequence\n(B, 14, 31): Pollutants, Met, Spatial, Calendar + Masks"] --> CV1["Conv1d (k=3, d=1)\n3-Day Fronts"]
    IN1 --> CV2["Conv1d (k=3, d=2)\n5-Day Synoptic Waves"]
    CV1 & CV2 --> CAT1["Concat + LayerNorm + GELU + Dropout"]
    CAT1 --> GRU["GRU Temporal Encoder\n(hidden = 64)"]
    GRU --> LAST["Last Hidden State\n(t_last)"]
    GRU --> ATTN["Additive Temporal\nAttention Pooling"]

    IN2["Anchor Context Snapshot\n(B, 25): Climatology, Ratios, Targets"] --> CTX["Gated Residual Network\n(GRN + GLU)"]
    E1["City Embedding\n(327 → 16)"] --> CTX
    E2["Air-Shed Embedding\n(12 → 6)"] --> CTX

    LAST & ATTN & CTX --> FUSE["Fusion GRN\n(3H → 2H → H)"]
    FUSE --> HEAD["Multi-Horizon Residual Head\n(anchor AQI + Δ)"]
    HEAD --> OUT1["Point Forecasts\nt+1d, t+3d, t+7d (Huber)"]
    HEAD --> OUT2["Quantile Heads\nP10, P50, P90 (Pinball)"]

    style IN1 fill:#0c4a6e,stroke:#38bdf8,stroke-width:2px,color:#e0f2fe
    style IN2 fill:#312e81,stroke:#818cf8,stroke-width:2px,color:#e0e7ff
    style E1 fill:#312e81,stroke:#a5b4fc,stroke-width:1.5px,color:#e0e7ff
    style E2 fill:#312e81,stroke:#a5b4fc,stroke-width:1.5px,color:#e0e7ff
    style CV1 fill:#155e75,stroke:#22d3ee,stroke-width:1.5px,color:#ecfeff
    style CV2 fill:#155e75,stroke:#22d3ee,stroke-width:1.5px,color:#ecfeff
    style GRU fill:#4c1d95,stroke:#c084fc,stroke-width:2px,color:#f3e8ff
    style ATTN fill:#581c87,stroke:#e879f9,stroke-width:2px,color:#fdf4ff
    style CTX fill:#1e3a8a,stroke:#60a5fa,stroke-width:2px,color:#dbeafe
    style FUSE fill:#065f46,stroke:#34d399,stroke-width:2px,color:#d1fae5
    style OUT1 fill:#14532d,stroke:#4ade80,stroke-width:2px,color:#f0fdf4
    style OUT2 fill:#7c2d12,stroke:#fb923c,stroke-width:2px,color:#ffedd5
```

<img src="docs/assets/section-wave.svg" width="100%" alt="" />

## Benchmarks & Progressive Ablation

### Untouched 2026 Test Set Leaderboard (`Jan–Nov 2026`)

| Model Family | t+1d MAE ↓ | t+1d R² ↑ | t+3d MAE ↓ | t+3d R² ↑ | t+7d MAE ↓ | t+7d R² ↑ |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| Persistence Baseline (`y(t)`) | 18.740 | 0.7016 | 26.272 | 0.4676 | 30.663 | 0.2976 |
| Seasonal Naive (`City × Month`) | 36.897 | 0.1217 | 36.803 | 0.1220 | 36.570 | 0.1298 |
| Ridge Regression | 15.627 | 0.8159 | 23.876 | 0.6158 | 26.755 | 0.5306 |
| LightGBM *(Optuna-tuned)* | 13.747 | 0.8415 | 22.417 | 0.6325 | 25.510 | 0.5476 |
| XGBoost *(`hist`)* | 13.918 | 0.8388 | 22.508 | 0.6363 | 25.717 | 0.5481 |
| CatBoost *(oblivious trees)* | 13.794 | 0.8400 | 22.391 | 0.6342 | 25.200 | 0.5548 |
| **VayuNet *(PyTorch Conv1D+GRU+Attn)*** | 14.952 | 0.8204 | 22.779 | 0.6166 | **25.448** | 0.5376 |
| **AQI Forecaster Convex Ensemble** | **13.659** | **0.8430** | **22.224** | **0.6375** | **25.026** | **0.5588** |
| **Skill vs Persistence** | **+27.1%** | — | **+15.4%** | — | **+18.4%** | — |

### Progressive Feature-Group Ablation (`t+1d`, 2026 Test MAE ↓)

```mermaid
xychart-beta
    title "t+1d Test MAE by Feature Stage (2026, Lower Is Better)"
    x-axis ["0. Persist", "1. Lags", "2. +Chem/SI", "3. +Meteo", "4. +Diwali", "5. +Spatial", "6. +Clim/IDs"]
    y-axis "Test MAE (AQI Points)" 12.5 --> 19.5
    bar [18.74, 17.50, 14.03, 13.92, 13.82, 13.76, 14.00]
    line [18.74, 17.50, 14.03, 13.92, 13.82, 13.76, 14.00]
```

> **Key Scientific Insight:** Adding **pollutant chemistry & statutory sub-indices** delivered the single biggest drop (`17.50 → 14.03`, `-3.48` MAE). Adding **meteorology**, **Diwali/monsoon calendar**, and **upwind spatial neighbors** lowered error steadily to **`13.76`**. Notably, adding 2017–2024 historical `clim_city_mean` slightly *hurt* on the 150K ablation slice (`14.00`) because India's sustained downward pollution trend shifted the 2026 baseline lower.

<details>
<summary><b>Expand Full Statistical Significance, Classification, Conformal & Hourly Tables</b></summary>

#### Convex Blend Weights (Learned Strictly on Val 2025)
| Horizon | LightGBM | CatBoost | XGBoost | VayuNet (PyTorch) |
| :--- | :---: | :---: | :---: | :---: |
| **`t+1d`** | `62.8%` | `24.0%` | `7.9%` | `5.4%` |
| **`t+3d`** | `44.9%` | `25.1%` | `2.6%` | **`27.4%`** |
| **`t+7d`** | `24.0%` | `34.3%` | `0.0%` | **`41.7%`** |

#### Diebold-Mariano Significance & 500× Paired Bootstrap (2026 Test)
- **`t+1d` vs Persistence:** **`+5.081 AQI`** gain (95% CI `[4.949, 5.213]`, `DM = 80.27`, `p < 1e-16`)
- **`t+1d` vs Best Single (LightGBM):** **`+0.088 AQI`** gain (`DM = 15.80`, `p < 1e-16`)
- **`t+1d` Rapid-Ramp Shocks (`|ΔAQI| ≥ 50`, `N = 6,797`):** `MAE 44.505` (**`+44.8%` skill vs persistence**)
- **`t+3d` vs Persistence:** `+4.048 AQI` (`DM = 51.61`) • vs CatBoost: `+0.167` (`DM = 10.48`)
- **`t+7d` vs Persistence:** `+5.637 AQI` (`DM = 59.53`) • vs CatBoost: `+0.175` (`DM = 8.95`)

#### Mondrian Conformal 80% Intervals (by Air-Shed)
| Horizon | Raw Quantile Cov. | Calibrated 2026 Cov. | Mean Interval Width |
| :--- | :---: | :---: | :---: |
| `t+1d` | `80.7%` | **`81.0%`** | `44.4 AQI` (`±22.2`) |
| `t+3d` | `80.5%` | **`81.2%`** | `72.8 AQI` (`±36.4`) |
| `t+7d` | `79.7%` | **`80.8%`** | `81.7 AQI` (`±40.9`) |

#### 6-Class Category & Exceedance Alerts (`t+1d`, 2026 Test)
- **6-Class LightGBM:** **`80.1%` exact**, **`99.7%` within ±1 category**, Macro-F1 `0.646`, Weighted-F1 `0.800`
- **Poor+ (`≥201`, `4,806` events):** `ROC-AUC = 0.9770`, `PR-AUC = 0.7914`, `Brier = 0.0248`
- **Very Poor+ (`≥301`, `665` events):** `ROC-AUC = 0.9826`, `PR-AUC = 0.5498`, `Brier = 0.0054`
- **Severe (`≥401`, `18` events):** `ROC-AUC = 0.9831`, `PR-AUC = 0.3325`, `Brier = 0.0002`

#### 40-City Short-Horizon Hourly Forecaster (2026 Test)
| Horizon | LightGBM MAE | Persistence MAE | Skill vs Pers | R² |
| :--- | :---: | :---: | :---: | :---: |
| `+1h` | **`1.37`** | `1.52` | **`+10.0%`** | `0.9962` |
| `+6h` | **`5.77`** | `6.86` | **`+15.9%`** | `0.9715` |
| `+12h` | **`9.89`** | `11.26` | **`+12.2%`** | `0.9284` |
| `+24h` | **`15.35`** | `16.81` | **`+8.7%`** | `0.8366` |

#### Zero-Shot Spatial Generalization (`5-Fold GroupKFold` on Unseen Cities)
- **Overall (`N = 180,000`):** **`MAE = 15.035`**, **`R² = 0.8635`**, **`+27.06%` vs persistence**, **`99.64%` within ±1 category**.
- All 5 unseen-city folds beat persistence by **`+25.6%` to `+28.4%`** (fold MAE range `14.09–16.04`).

</details>

<img src="docs/assets/section-wave.svg" width="100%" alt="" />

## Real-World Dataset & Forensic QC

- **Primary Source:** Official CPCB Data & AQI Repositories via [`Vonter/india-cpcb-aqi`](https://github.com/Vonter/india-cpcb-aqi) (updated **2026-12-18**, ODbL 1.0).
- **Geocoding:** [`saketlab/vayuayanR`](https://github.com/saketlab/vayuayanR) (`cpcb_station_directory.json`: `317/327` cities exact, `615/658` stations) + OpenStreetMap Nominatim fallback for 10 smaller towns.
- **Scale:** `535,619` clean city-days (`2017-01-01 → 2026-11-30`), `1,700,925` station-day pollutant + weather records (`2016–2026`), `12,510,879` valid hourly AQI readings (`2018–2026`), plus `4,710` Dec 1–16, 2026 pollutant-extension rows.
- **Statutory NAQI Formula Reconciliation (`N = 528,806` city-days):** Pearson **`r = 0.9509`**, MAE `14.14`, median AE `7.0`, bias `+1.04`, **`99.48%` within ±1 category**.

<details>
<summary><b>Expand Sensor QC Glitches Caught & 2026 CPCB Portal-Revamp Drift Audit</b></summary>

- **Impossible Values Dropped / Nulled:** `3` city-days with `AQI > 500` (Ludhiana Sep 2017: 733, 802, 900); `1,827` `TOT-RF` glitches (raw max `393,216 mm`!); `1,052` VWS; `940` wind speed; `895` temperature; `280` pressure; `233` solar rad; `79` RH; `46` benzene; `6` SO₂; `5` PM₁₀.
- **Stuck Flatline Sensors Nulled (≥7 identical consecutive station-days):** `1,605` PM₂.₅ and `1,117` PM₁₀ station-days.
- **Matched-Cohort Trend (`194` constant cities 2022–2026):** Mean AQI fell from **`122.1` (2022) → `98.2` (2026)** and Poor+ days plummeted **`16.86% → 6.67%`**, proving real improvement beyond monitoring-network expansion!
- **2026 CPCB Portal-Revamp Drift Audit (Jan–Nov matched months):**
  - `CO`: `0.8 → 0.5 mg/m³` (**`PSI = 0.4354 HIGH DRIFT`**)
  - `wind_speed`: `1.3 → 1.0 m/s` (**`PSI = 0.2247 MODERATE DRIFT`**)
  - `rain_daily_mm`: `0.0 → 3.9 mm` (reporting unit shift)
  - `aqi`, `pm25`, `pm10`, `no2`, `so2`, `o3`, `temp_c`, `rh`: **`PSI < 0.04 LOW DRIFT`**
- **Honest Extreme-Tail Limitation:** Under MAE loss, rare extreme smog tails under-predict (`Poor+ ≥201` `t+1d` bias `-30.2`, `Very Poor+ ≥301` `-53.1`). Coupling future NWP weather forecasts + tail-weighted loss is the #1 planned upgrade.

</details>

---

## Visual Showcase

<p align="center">
  <img src="reports/figures/01_india_aqi_map_and_hotspots.png" width="49%" alt="India CPCB Monitoring Network and Top 15 Hotspots"/>
  <img src="reports/figures/06_predictions_and_delhi_2026_fan.png" width="49%" alt="2026 Out-of-Sample Parity Plot and Delhi Autumn-Diwali Forecast Fan"/>
</p>
<p align="center">
  <sub><b>Left:</b> 325-city geocoded CPCB network & Top 15 hotspots (2024–2026) &nbsp;•&nbsp; <b>Right:</b> 2026 untouched parity plot (R²=0.843) & Delhi Autumn–Stubble–Diwali spike tracked inside conformal 80% band</sub>
</p>

<p align="center">
  <img src="reports/figures/02_seasonality_diwali_diurnal.png" width="49%" alt="Monthly Seasonality, Astronomical Diwali Impulse, and Diurnal Cycle"/>
  <img src="reports/figures/07_shap_and_bucket_confusion.png" width="49%" alt="Global TreeSHAP Top 20 Drivers and 6-Class Confusion Matrix"/>
</p>
<p align="center">
  <sub><b>Left:</b> Seasonality, Diwali +86 AQI overnight jump & smoothed CPCB 24h rolling hourly curve &nbsp;•&nbsp; <b>Right:</b> Exact TreeSHAP global importance & 6-class category confusion matrix (99.7% ±1 accuracy)</sub>
</p>

<p align="center">
  <img src="reports/figures/03_cohort_and_drift_audit.png" width="49%" alt="194-City Matched Cohort Trend and 2024 vs 2026 PSI Drift"/>
  <img src="reports/figures/05_model_benchmark_and_ablation.png" width="49%" alt="8-Model Benchmark Comparison and Progressive Ablation"/>
</p>
<p align="center">
  <sub><b>Left:</b> Expansion-bias check (194 constant cities) & 2026 CPCB revamp PSI drift &nbsp;•&nbsp; <b>Right:</b> Full 8-model × 3-horizon leaderboard & progressive feature-group ablation</sub>
</p>

<img src="docs/assets/section-wave.svg" width="100%" alt="" />

## Production Request Lifecycle

```mermaid
sequenceDiagram
    autonumber
    actor User as User Browser
    participant UI as ECharts Glass UI
    participant API as FastAPI (Vercel Fluid)
    participant Eng as VayuCastEngine (34.5 MB)
    participant XAI as TreeSHAP + Conformal

    User->>UI: Select Delhi + Backtest Diwali 2026
    UI->>API: GET /api/city/Delhi,%20Delhi/forecast?date=2026-11-08
    API->>Eng: Lookup 14-day causal window + ZSTD Parquet snapshot
    Eng->>Eng: Run LightGBM + XGBoost + CatBoost + VayuNet (PyTorch)
    Eng->>XAI: Apply Mondrian 80% offsets + exact local SHAP
    XAI-->>API: Forecast + [P10, P90] + Alerts + 12 SHAP Drivers
    API-->>UI: JSON response (~0.66s prod)
    UI-->>User: Animate count-ups, fan band & waterfall chart
```

---

## API Reference

Live base URL: `https://aqi-predictor-ten.vercel.app` (interactive Swagger docs at `/docs`)

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Service readiness, latest CPCB date (`2026-11-30`), loaded city count (`327`) |
| `GET` | `/api/overview` | Audit summary, EDA highlights, headline 2026 ensemble & hourly metrics |
| `GET` | `/api/cities` | All 327 Indian cities with coordinates, latest AQI, air-shed & model flags |
| `GET` | `/api/map?date=YYYY-MM-DD` | National snapshot of geocoded cities, mean/peak AQI & bucket counts |
| `GET` | `/api/city/{city_key}/forecast?date=YYYY-MM-DD` | `t+1/3/7d` ensemble + 4-model votes + conformal 80% + local TreeSHAP + alerts |
| `GET` | `/api/city/{city_key}/history?days=365` | Historical daily series, monthly seasonality & multi-year trend |
| `GET` | `/api/city/{city_key}/hourly` | Seasonal IST diurnal profile, last 72h readings & `+1/6/12/24h` forecasts |
| `POST` | `/api/simulate` | Causal counterfactual simulation (pollutant %, wind, rain, temp, upwind %) |
| `POST` | `/api/naqi` | Official statutory CPCB NAQI sub-index calculator & rule compliance check |
| `GET` | `/api/benchmarks` | Full 8-model metrics, DM significance, ablation, spatial CV & global SHAP |

---

## Android App (Downloadable APK)

Download the signed **AQI Forecaster** Android APK directly from **[GitHub Releases](https://github.com/hrdk6/AQI-Predictor/releases/latest)** (`Android 8.0+`, ~2.7 MB):

- **Direct download:** [`AQI-Forecaster-v1.0.0.apk`](https://github.com/hrdk6/AQI-Predictor/releases/download/v1.0.0/AQI-Forecaster-v1.0.0.apk)
- **Built for mobile:** Bottom navigation (`Map`, `Forecast`, `Lab`, `NAQI`, `Bench`), Daylight Atlas light and Station Night dark themes synced with Android system bars, haptic feedback, native Android share sheet, pinned favorite cities, and instant 327-city search.
- **Offline-first snapshot:** Bundles local `Schibsted Grotesk` fonts, ECharts, India GeoJSON, all 4 national map snapshots, Delhi latest + Diwali backtest forecasts, all 7 diagnostic figures, and the exact statutory CPCB (2014) NAQI calculator — then transparently syncs live forecasts, What-If simulations, and hourly data from `https://aqi-predictor-ten.vercel.app`.
- **Build from source:** `cd android && ./gradlew assembleRelease` (CI workflow in [`.github/workflows/android-release.yml`](.github/workflows/android-release.yml)).

---

## Quick Start

```bash
# 1. Clone & run locally (trained models & ZSTD runtime data are included!)
git clone https://github.com/hrdk6/AQI-Predictor.git
cd AQI-Predictor
make setup   # Creates Python 3.12 .venv & installs full stack
make serve   # Starts FastAPI + dashboard at http://localhost:8000

# 2. Verify unit, statutory NAQI, zero-leakage invariance & API tests
make test    # 5 / 5 passing

# 3. Full reproduction from scratch (after downloading raw CPCB parquets)
make prep    # Sensor QC, CPCB NAQI reconciliation & ZSTD panel build
make eda     # Matched-cohort analysis, PSI drift audit & figs 01–04
make train   # Optuna + 4-model daily ensemble + 40-city hourly + figs 05–07
```

<details>
<summary><b>Repository Layout</b></summary>

```text
├── android/                 # Native Android shell (Gradle 9.4, Kotlin) + mobile-first UI & offline seed snapshot
├── api/index.py             # Vercel Python Function entrypoint (FastAPI + Fluid Compute)
├── app/static/              # Dual-theme atmospheric glass UI, vendored ECharts & India GeoJSON
├── data/
│   ├── raw/                 # Official CPCB Parquets (gitignored; Vonter/india-cpcb-aqi)
│   └── processed/           # Runtime ZSTD Parquet panels, features_2026 & diurnal profiles
├── docs/
│   ├── MODEL_CARD.md        # Full scientific methodology, benchmarks, drift & limitations
│   └── assets/              # Custom animated SVGs (hero banner, NAQI spectrum, wave divider)
├── models/                  # daily_ensemble.joblib (25 MB), vayunet.pt (472 KB), hourly (9 MB)
├── reports/
│   ├── *.json               # Audit, EDA, benchmarks, ablation, spatial CV, SHAP, hourly stats
│   └── figures/             # 7 publication-grade dark-theme diagnostic PNGs
├── src/vayucast/            # Modular package (config, cpcb_naqi, data_prep, features, vayunet, train_daily, train_hourly, predict, api)
├── tests/                   # pytest suite (NAQI accuracy, zero-leakage invariance, API contracts)
├── pyproject.toml           # Runtime deps (CPU PyTorch index) for Vercel uv builder
├── requirements.txt         # Lean runtime deps for container/serverless deploys
├── requirements-train.txt   # Full training, EDA, Optuna & testing deps
├── vercel.json              # Vercel Large Functions & exclusion configuration
└── Makefile                 # One-command setup, prep, eda, train, test & serve
```

</details>

---

## Attribution, License & Documentation

- **Data:** Official **Central Pollution Control Board (CPCB)** India data harvested by [`Vonter/india-cpcb-aqi`](https://github.com/Vonter/india-cpcb-aqi) under the **Open Database License (ODbL 1.0)**.
- **Station Coordinates:** Official CPCB station directory via [`saketlab/vayuayanR`](https://github.com/saketlab/vayuayanR); 10 small-town fallbacks via OpenStreetMap Nominatim.
- **Model Card & Full Limitations:** See [docs/MODEL_CARD.md](docs/MODEL_CARD.md) for complete methodology, drift audit, extreme-tail bias disclosure, and future work (NWP weather fusion + tail-weighted loss).

<img src="docs/assets/section-wave.svg" width="100%" alt="" />

<div align="center">
  <sub>Built with real Indian atmospheric data &nbsp;•&nbsp; Zero synthetic data &nbsp;•&nbsp; Deployed live on Vercel</sub>
</div>
