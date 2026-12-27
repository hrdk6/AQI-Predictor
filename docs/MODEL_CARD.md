# Model Card — AQI Forecaster v1.0

## 1. Overview & Intended Use
**AQI Forecaster** is a real-world, strictly causal, spatio-temporal multi-horizon Air Quality Index (AQI) forecasting and intelligence system built exclusively on official **Central Pollution Control Board (CPCB)** continuous ambient air quality monitoring data (India, 2017–2026). No synthetic or mathematically estimated pollutant concentrations are used.

- **Forecast Targets:** Official CPCB daily 4 p.m. IST city AQI at horizons `t+1d`, `t+3d`, and `t+7d` (regression + 80% Mondrian conformal prediction intervals), 6-class CPCB AQI category probabilities, exceedance alert probabilities (`≥201 Poor+`, `≥301 Very Poor+`, `≥401 Severe`), and short-horizon hourly city AQI (`+1h, +6h, +12h, +24h` for 40 major cities).
- **Primary Use Cases:** Public health early warnings, city-level air-quality research, policy/meteorological counterfactual exploration, and statutory CPCB NAQI compliance verification.
- **Not Intended For:** Legal enforcement citations, individual medical diagnosis, or safety-critical industrial shutdown triggers without human verification against live CPCB/SPCB bulletins.

---

## 2. Dataset Provenance & Quality Control
- **Source:** Official CPCB Data & AQI Repositories via [`Vonter/india-cpcb-aqi`](https://github.com/Vonter/india-cpcb-aqi) (release updated **2026-12-18**, ODbL 1.0 license).
- **Geocoding:** [`saketlab/vayuayanR`](https://github.com/saketlab/vayuayanR) official CPCB station directory (`317/327` cities exact; `615/658` historical stations exact) + OSM Nominatim fallback for 10 smaller towns (`327/327` = 100% geocoded).
- **Scale:**
  - `535,619` clean daily city-AQI rows (`2017-01-01` → `2026-11-30`), `327` cities, `32` states/UTs.
  - `1,700,925` raw station-day pollutant + meteorology rows (2016–2026) aggregated via outlier-robust medians + circular vector wind direction means.
  - `12,510,879` valid hourly city AQI readings (`2018-01-01` → `2026-11-30`).
- **Sensor Quality Control (documented in `reports/data_prep_audit.json`):**
  - Dropped `3` impossible `AQI > 500` rows (Ludhiana, Sep 2017: 733, 802, 900).
  - Nulled physically impossible readings: `1,827` `TOT-RF` glitches (raw max 393,216 mm), `1,052` VWS, `940` wind speed, `895` temperature, `280` pressure, `233` solar radiation, `79` RH, `46` benzene, `6` SO₂, `5` PM₁₀.
  - Nulled stuck flatline sensors (≥7 consecutive identical station-days): `1,605` PM₂.₅ and `1,117` PM₁₀ station-days.
- **Statutory CPCB NAQI Formula Reconciliation (`N = 528,806` city-days):**
  - Pearson `r = 0.9509`, MAE `14.14`, Median AE `7.0`, Bias `+1.04`, Exact Bucket `80.86%`, **Within-1 Bucket `99.48%`**.

---

## 3. Validation Design (Zero Temporal Leakage)
Strict chronological splits (verified via bit-identical future-perturbation invariance test in `tests/test_core.py`):
- **Train:** `2017-01-01` → `2024-12-31`
- **Validation & Calibration:** `2025-01-01` → `2025-12-31` (early stopping, convex ensemble weights, Mondrian conformal offsets)
- **Untouched Final Test:** `2026-01-01` → `2026-11-30`

Additional generalization check: **5-Fold GroupKFold by `city_key`** (strictly excluding city ID, state, exact coordinates, and city climatology) testing zero-shot transfer to **completely unseen Indian cities**.

---

## 4. Model Zoo & Untouched 2026 Test Performance

### Daily Multi-Horizon Ensemble (MAE ↓ / RMSE ↓ / R² ↑ / Exact Bucket %)

| Model | t+1d MAE | t+1d R² | t+3d MAE | t+3d R² | t+7d MAE | t+7d R² |
|---|---:|---:|---:|---:|---:|---:|
| Persistence Baseline (`y(t)`) | 18.740 | 0.7016 | 26.272 | 0.4676 | 30.663 | 0.2976 |
| Seasonal Naive (City × Month) | 36.897 | 0.1217 | 36.803 | 0.1220 | 36.570 | 0.1298 |
| Ridge Regression | 15.627 | 0.8159 | 23.876 | 0.6158 | 26.755 | 0.5306 |
| LightGBM (Optuna-tuned) | 13.747 | 0.8415 | 22.417 | 0.6325 | 25.510 | 0.5476 |
| XGBoost (`hist`) | 13.918 | 0.8388 | 22.508 | 0.6363 | 25.717 | 0.5481 |
| CatBoost (oblivious trees) | 13.794 | 0.8400 | 22.391 | 0.6342 | 25.200 | 0.5548 |
| **VayuNet (PyTorch Conv1D+GRU+Attn)** | 14.952 | 0.8204 | 22.779 | 0.6166 | 25.448 | 0.5376 |
| **AQI Forecaster Convex Ensemble** | **13.659** | **0.8430** | **22.224** | **0.6375** | **25.026** | **0.5588** |
| *Skill vs Persistence* | **+27.1%** | — | **+15.4%** | — | **+18.4%** | — |

- **Ensemble Blend Weights (fit strictly on Val 2025):**
  - `t+1d`: LightGBM `62.8%`, CatBoost `24.0%`, XGBoost `7.9%`, **VayuNet DL `5.4%`**
  - `t+3d`: LightGBM `44.9%`, **VayuNet DL `27.4%`**, CatBoost `25.1%`, XGBoost `2.6%`
  - `t+7d`: **VayuNet DL `41.7%`**, CatBoost `34.3%`, LightGBM `24.0%`, XGBoost `0.0%`
  *(Notice how the 14-day deep sequence model earns the highest blend weight at `t+7d`, validating genuine architectural diversity!)*
- **Diebold-Mariano Significance (500× paired bootstrap):**
  - `t+1d`: Ensemble beats Persistence by `+5.081 AQI` (95% CI `[4.949, 5.213]`, `DM = 80.27`, `p < 1e-16`) and beats best single model LightGBM by `+0.088` (`DM = 15.80`, `p < 1e-16`).
  - `t+3d`: Beats Persistence by `+4.048` (`DM = 51.61`) and best single CatBoost by `+0.167` (`DM = 10.48`).
  - `t+7d`: Beats Persistence by `+5.637` (`DM = 59.53`) and best single CatBoost by `+0.175` (`DM = 8.95`).
- **Rapid-Ramp Shock Skill (`|ΔAQI| ≥ 50`, `N = 6,797` at `t+1d`):** MAE `44.505` (**`+44.8%` skill vs persistence!**).
- **Exact Bucket Accuracy (`t+1d` Ensemble):** **`80.4%`** exact, **`99.8%`** within ±1 CPCB category.

### Uncertainty Quantification — Mondrian Conformal 80% Intervals (by Air-Shed)
- `t+1d`: Raw `80.7%` → Calibrated **`81.0%`** (mean width `44.4` AQI).
- `t+3d`: Raw `80.5%` → Calibrated **`81.2%`** (mean width `72.8` AQI).
- `t+7d`: Raw `79.7%` → Calibrated **`80.8%`** (mean width `81.7` AQI).

### 6-Class Category & Exceedance Alerts (`t+1d`, 2026 Untouched Test)
- **6-Class LightGBM:** `80.1%` exact accuracy, `99.7%` within ±1 bucket, Macro-F1 `0.646`, Weighted-F1 `0.800`.
- **Poor+ (≥201):** `ROC-AUC = 0.9770`, `PR-AUC = 0.7914`, `Brier = 0.0248` (`4,806` events).
- **Very Poor+ (≥301):** `ROC-AUC = 0.9826`, `PR-AUC = 0.5498`, `Brier = 0.0054` (`665` events).
- **Severe (≥401):** `ROC-AUC = 0.9831`, `PR-AUC = 0.3325`, `Brier = 0.0002` (`18` events).

### Zero-Shot Spatial Generalization (5-Fold GroupKFold on Unseen Cities)
- Overall (`N = 180,000`): **`MAE = 15.035`**, **`R² = 0.8635`**, **`+27.06%` vs persistence**, **`99.64%`** within ±1 bucket (fold range: MAE `14.09–16.04`, skill `+25.6%` to `+28.4%`).

### Short-Horizon Hourly Forecaster (40 Major Cities, 2026 Untouched Test)
- `+1h`: MAE `1.37` (vs Pers `1.52`, `+10.0%`, `R² = 0.9962`)
- `+6h`: MAE `5.77` (vs Pers `6.86`, `+15.9%`, `R² = 0.9715`)
- `+12h`: MAE `9.89` (vs Pers `11.26`, `+12.2%`, `R² = 0.9284`)
- `+24h`: MAE `15.35` (vs Pers `16.81`, `+8.7%`, `R² = 0.8366`)

---

## 5. Key Scientific Findings & Known Limitations
1. **Ablation Discovery (Historical Climatology Drift Penalty):** Adding pollutant chemistry & sub-indices produced the largest gain (`17.502 → 14.025`, `-3.48` MAE), followed by meteorology (`13.924`), calendar/Diwali/monsoon (`13.823`), and causal spatial/upwind neighbors (`13.763`). Notably, adding 2017–2024 historical `clim_city_mean` slightly *hurt* on the 150K ablation subsample (`14.002`) because sustained air-quality improvements shifted the 2026 baseline downward.
2. **2026 CPCB Portal Revamp Distribution Shift:** Matched-month (`Jan–Nov`) PSI drift audit detected **HIGH drift on `CO` (`0.8 → 0.5 mg/m³`, `PSI = 0.4354`)** and **MODERATE drift on `wind_speed` (`1.3 → 1.0 m/s`, `PSI = 0.2247`)**, alongside a rainfall reporting jump (`rain_daily_mm: 0.0 → 3.9 mm`). Meanwhile, `aqi`, `pm25`, `pm10`, `no2`, `so2`, `o3`, `temp_c`, and `rh` remained **LOW drift (`PSI < 0.04`)**.
3. **Matched-Cohort Pollution Trend:** Controlling for network expansion via the **194 constant cities** present every year 2022–2026, mean AQI dropped from `122.1` (2022) to `98.2` (2026, Jan–Nov), and Poor+ days fell from `16.86%` to `6.67%`.
4. **Extreme-Tail Regression Bias:** Under L1/MAE loss, rare extreme smog events are under-predicted (`Poor+ ≥201` `t+1d` bias `-30.2`, `Very Poor+ ≥301` bias `-53.1`). Rare-class sample weighting, asymmetric loss, or coupling with **numerical weather prediction (NWP) forecasts** (future wind/boundary-layer height) is the highest-leverage next step.
5. **CPCB "Hourly AQI" Smoothing:** Official CPCB hourly AQI reports a **24-hour rolling average updated hourly**, explaining why diurnal curves are smooth and `+1h` persistence MAE is `1.52`.
6. **Counterfactual Simulator Caveat:** The What-If simulator performs causal feature perturbation + exact NAQI recomputation + trained ensemble inference; it reflects observational associations learned from historical data, not a full 3D chemical-transport PDE simulation (WRF-Chem).
