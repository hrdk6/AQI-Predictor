"""Exploratory Data Analysis, Drift Audit (incl. 2026 CPCB Portal Revamp), and Publication Figures."""

from __future__ import annotations

import json
from typing import Dict, List

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import matplotlib.dates as mdates
import numpy as np
import pandas as pd
from scipy import stats

from .config import (
    AQI_BUCKETS,
    DATA_PROCESSED,
    DIWALI_DATES,
    FIGURES_DIR,
    REPORTS_DIR,
    TEST_START,
    TRAIN_END,
    VAL_END,
    VAL_START,
)

# Dark atmospheric publication aesthetic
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
        "grid.linewidth": 0.7,
        "savefig.facecolor": "#0b1120",
        "font.size": 10,
    }
)


def compute_psi(ref: np.ndarray, cur: np.ndarray, bins: int = 10) -> float:
    """Population Stability Index (PSI) between reference and current distributions."""
    ref = ref[np.isfinite(ref)]
    cur = cur[np.isfinite(cur)]
    if len(ref) < 50 or len(cur) < 50:
        return float("nan")
    quantiles = np.linspace(0, 1, bins + 1)
    edges = np.unique(np.quantile(ref, quantiles))
    if len(edges) < 3:
        return 0.0
    edges[0] = -np.inf
    edges[-1] = np.inf
    ref_pct = np.histogram(ref, bins=edges)[0] / len(ref)
    cur_pct = np.histogram(cur, bins=edges)[0] / len(cur)
    eps = 1e-4
    ref_pct = np.clip(ref_pct, eps, 1.0)
    cur_pct = np.clip(cur_pct, eps, 1.0)
    return float(np.sum((cur_pct - ref_pct) * np.log(cur_pct / ref_pct)))


def run_eda_and_drift() -> Dict:
    panel = pd.read_parquet(DATA_PROCESSED / "city_daily.parquet")
    diurnal = pd.read_parquet(DATA_PROCESSED / "diurnal_profiles.parquet")
    cities_df = pd.read_parquet(DATA_PROCESSED / "city_coords.parquet")

    panel["year"] = panel["date"].dt.year
    panel["month"] = panel["date"].dt.month

    report: Dict = {}

    # 1. Yearly overview + Matched-Cohort analysis (same cities present in 2022..2026!)
    city_yrs = panel.groupby("city_key")["year"].nunique()
    cohort_cities = set(
        panel[panel["year"].isin([2022, 2023, 2024, 2025, 2026])]
        .groupby("city_key")["year"]
        .nunique()
        .loc[lambda s: s == 5]
        .index
    )
    yearly_all = (
        panel.groupby("year")
        .agg(
            rows=("aqi", "size"),
            cities=("city_key", "nunique"),
            mean_aqi=("aqi", "mean"),
            median_aqi=("aqi", "median"),
            p95_aqi=("aqi", lambda s: s.quantile(0.95)),
            pct_severe=("aqi", lambda s: (s >= 401).mean() * 100),
            pct_poor_plus=("aqi", lambda s: (s >= 201).mean() * 100),
            mean_pm25=("pm25", "mean"),
        )
        .round(2)
        .reset_index()
    )
    cohort_df = panel[panel["city_key"].isin(cohort_cities) & (panel["year"] >= 2022)]
    yearly_cohort = (
        cohort_df.groupby("year")
        .agg(
            cohort_cities=("city_key", "nunique"),
            cohort_mean_aqi=("aqi", "mean"),
            cohort_median_aqi=("aqi", "median"),
            cohort_mean_pm25=("pm25", "mean"),
            cohort_pct_poor_plus=("aqi", lambda s: (s >= 201).mean() * 100),
        )
        .round(2)
        .reset_index()
    )
    report["yearly_all"] = yearly_all.to_dict(orient="records")
    report["matched_cohort_n_cities"] = len(cohort_cities)
    report["yearly_matched_cohort_2022_2026"] = yearly_cohort.to_dict(orient="records")

    # 2. Drift audit: 2024 (last train yr) vs 2025 (val) vs 2026 (test, post CPCB portal revamp)
    drift_cols = ["aqi", "pm25", "pm10", "no2", "so2", "co", "o3", "nh3", "temp_c", "rh", "wind_speed", "rain_daily_mm"]
    drift_records = []
    p24 = panel[(panel["year"] == 2024) & (panel["month"] <= 11)]
    p25 = panel[(panel["year"] == 2025) & (panel["month"] <= 11)]
    p26 = panel[(panel["year"] == 2026) & (panel["month"] <= 11)]
    # Matched cohort for apples-to-apples physics drift vs network expansion
    m_cities = set(p24["city_key"]) & set(p25["city_key"]) & set(p26["city_key"])
    m24 = p24[p24["city_key"].isin(m_cities)]
    m26 = p26[p26["city_key"].isin(m_cities)]

    for col in drift_cols:
        r24 = p24[col].dropna().to_numpy()
        r25 = p25[col].dropna().to_numpy()
        r26 = p26[col].dropna().to_numpy()
        if len(r24) < 50 or len(r26) < 50:
            continue
        psi_24_25 = compute_psi(r24, r25)
        psi_24_26 = compute_psi(r24, r26)
        psi_25_26 = compute_psi(r25, r26)
        ks_stat, ks_p = stats.ks_2samp(r24, r26)
        mc24 = m24[col].dropna().to_numpy()
        mc26 = m26[col].dropna().to_numpy()
        drift_records.append(
            {
                "feature": col,
                "mean_2024_jan_nov": round(float(np.mean(r24)), 2),
                "mean_2025_jan_nov": round(float(np.mean(r25)), 2),
                "mean_2026_jan_nov": round(float(np.mean(r26)), 2),
                "matched_cohort_mean_2024": round(float(np.mean(mc24)), 2) if len(mc24) else None,
                "matched_cohort_mean_2026": round(float(np.mean(mc26)), 2) if len(mc26) else None,
                "psi_2024_vs_2025": round(psi_24_25, 4),
                "psi_2024_vs_2026": round(psi_24_26, 4),
                "psi_2025_vs_2026": round(psi_25_26, 4),
                "ks_stat_2024_vs_2026": round(float(ks_stat), 4),
                "ks_p_value": float(f"{ks_p:.3e}"),
                "drift_level": "HIGH" if psi_24_26 >= 0.25 else ("MODERATE" if psi_24_26 >= 0.10 else "LOW"),
            }
        )
    report["drift_jan_nov_matched_months"] = drift_records
    report["drift_matched_cities_count"] = len(m_cities)

    # 3. Air-shed & top/bottom polluted cities (2024-2026)
    recent = panel[panel["year"] >= 2024]
    airshed_stats = (
        recent.groupby("airshed")
        .agg(
            cities=("city_key", "nunique"),
            days=("aqi", "size"),
            mean_aqi=("aqi", "mean"),
            median_aqi=("aqi", "median"),
            p95_aqi=("aqi", lambda s: s.quantile(0.95)),
            pct_poor_plus=("aqi", lambda s: (s >= 201).mean() * 100),
            mean_pm25=("pm25", "mean"),
            mean_pm10=("pm10", "mean"),
        )
        .round(2)
        .sort_values("mean_aqi", ascending=False)
        .reset_index()
    )
    report["airshed_stats_2024_2026"] = airshed_stats.to_dict(orient="records")

    city_stats = (
        recent.groupby(["city_key", "display_name", "state", "airshed"])
        .agg(
            days=("aqi", "size"),
            mean_aqi=("aqi", "mean"),
            p95_aqi=("aqi", lambda s: s.quantile(0.95)),
            pct_severe=("aqi", lambda s: (s >= 401).mean() * 100),
            mean_pm25=("pm25", "mean"),
        )
        .reset_index()
    )
    city_stats = city_stats[city_stats["days"] >= 365].sort_values("mean_aqi", ascending=False)
    report["top_15_polluted_cities"] = city_stats.head(15).round(2).to_dict(orient="records")
    report["top_15_cleanest_cities"] = city_stats.tail(15).sort_values("mean_aqi").round(2).to_dict(orient="records")

    # 4. Dominant pollutant breakdown across India (2021-2026 where CPCB reports it)
    prom = panel[panel["prominent_primary"].notna()]
    report["dominant_pollutant_counts"] = prom["prominent_primary"].value_counts().head(10).to_dict()

    # 5. Diwali impulse quantification (Delhi / IGP_West vs Rest of India)
    diw_ord = np.array([pd.Timestamp(d).toordinal() for d in DIWALI_DATES])
    d_ord = panel["date"].map(pd.Timestamp.toordinal).to_numpy()
    diffs = d_ord[:, None] - diw_ord[None, :]
    rel_day = diffs[np.arange(len(d_ord)), np.abs(diffs).argmin(axis=1)]
    diw_df = panel.assign(rel_day=rel_day)
    diw_df = diw_df[(diw_df["rel_day"] >= -10) & (diw_df["rel_day"] <= 10)]
    diw_igp = diw_df[diw_df["airshed"] == "IGP_West"].groupby("rel_day")["aqi"].mean().round(1).to_dict()
    diw_rest = diw_df[diw_df["airshed"] != "IGP_West"].groupby("rel_day")["aqi"].mean().round(1).to_dict()
    report["diwali_impulse"] = {"IGP_West": diw_igp, "Rest_of_India": diw_rest}

    # --- PUBLICATION FIGURES ---
    # Fig 1: National Spatial Map (mean AQI 2024-2026) + Top Polluted Cities
    fig, axes = plt.subplots(1, 2, figsize=(15, 6.5), gridspec_kw={"width_ratios": [1.15, 1]})
    cmap_df = recent.groupby(["city_key", "lat", "lon"], as_index=False)["aqi"].mean().dropna()
    sc = axes[0].scatter(
        cmap_df["lon"],
        cmap_df["lat"],
        c=cmap_df["aqi"],
        cmap="turbo",
        vmin=40,
        vmax=260,
        s=np.clip(cmap_df["aqi"] * 0.45, 14, 130),
        alpha=0.88,
        edgecolors="#0f172a",
        linewidths=0.4,
    )
    cbar = fig.colorbar(sc, ax=axes[0], shrink=0.75, pad=0.02)
    cbar.set_label("Mean Daily CPCB AQI (2024–2026)")
    axes[0].set_title(f"India Real-World CPCB Monitoring Network ({len(cmap_df)} Cities)", fontsize=12, fontweight="bold")
    axes[0].set_xlabel("Longitude (°E)")
    axes[0].set_ylabel("Latitude (°N)")
    axes[0].grid(True, alpha=0.4)

    top15 = city_stats.head(15).iloc[::-1]
    colors = ["#ef4444" if v >= 200 else "#f59e0b" for v in top15["mean_aqi"]]
    axes[1].barh(top15["display_name"], top15["mean_aqi"], color=colors, edgecolor="none", alpha=0.92)
    axes[1].set_title("Top 15 Most Polluted Indian Cities (2024–2026, ≥365 days)", fontsize=12, fontweight="bold")
    axes[1].set_xlabel("Mean Daily 4 p.m. AQI")
    for idx, val in enumerate(top15["mean_aqi"]):
        axes[1].text(val + 3, idx, f"{val:.0f}", va="center", fontsize=9, color="#e2e8f0")
    axes[1].grid(True, axis="x", alpha=0.4)
    plt.tight_layout()
    fig.savefig(FIGURES_DIR / "01_india_aqi_map_and_hotspots.png", dpi=160)
    plt.close(fig)

    # Fig 2: Seasonality, Diwali Spike & Diurnal Profiles (Delhi, Mumbai, Bengaluru, Kolkata)
    fig, axes = plt.subplots(1, 3, figsize=(16.5, 5.2))
    focus = [
        ("Delhi, Delhi", "#ef4444"),
        ("Kolkata, West Bengal", "#f59e0b"),
        ("Mumbai, Maharashtra", "#38bdf8"),
        ("Bengaluru, Karnataka", "#10b981"),
    ]
    for ck, col in focus:
        sub = panel[panel["city_key"] == ck]
        if len(sub) == 0:
            continue
        mo = sub.groupby("month")["aqi"].mean()
        axes[0].plot(mo.index, mo.values, marker="o", linewidth=2.2, color=col, label=ck.split(",")[0])
    axes[0].set_title("Monthly AQI Seasonality (2017–2026)", fontweight="bold")
    axes[0].set_xticks(range(1, 13))
    axes[0].set_xticklabels(["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"])
    axes[0].set_ylabel("Mean CPCB AQI")
    axes[0].legend(frameon=False)
    axes[0].grid(True, alpha=0.4)

    # Diwali spike
    days_x = sorted(diw_igp.keys())
    axes[1].plot(days_x, [diw_igp[d] for d in days_x], marker="o", linewidth=2.4, color="#ef4444", label="IGP West (Delhi/NCR/PB/HR)")
    axes[1].plot(days_x, [diw_rest[d] for d in days_x], marker="s", linewidth=2.0, color="#38bdf8", label="Rest of India")
    axes[1].axvline(0, color="#fbbf24", linestyle="--", alpha=0.9, label="Diwali Night")
    axes[1].set_title("Astronomical Diwali Impulse (2017–2026)", fontweight="bold")
    axes[1].set_xlabel("Days Relative to Diwali")
    axes[1].set_ylabel("Mean CPCB AQI")
    axes[1].legend(frameon=False, fontsize=8.5)
    axes[1].grid(True, alpha=0.4)

    # Diurnal profile
    hcols = [f"h{h:02d}" for h in range(24)]
    for ck, col in focus:
        row = diurnal[(diurnal["city_key"] == ck) & (diurnal["season"] == "Annual")]
        if len(row) == 0:
            continue
        vals = row[hcols].iloc[0].to_numpy(dtype=np.float64)
        axes[2].plot(range(24), vals, linewidth=2.2, color=col, label=ck.split(",")[0])
    axes[2].set_title("Diurnal Hourly AQI Cycle (IST, 2018–2026)", fontweight="bold")
    axes[2].set_xlabel("Hour of Day (IST)")
    axes[2].set_xticks([0, 4, 8, 12, 16, 20, 23])
    axes[2].set_ylabel("Mean Hourly AQI")
    axes[2].legend(frameon=False)
    axes[2].grid(True, alpha=0.4)
    plt.tight_layout()
    fig.savefig(FIGURES_DIR / "02_seasonality_diwali_diurnal.png", dpi=160)
    plt.close(fig)

    # Fig 3: Matched Cohort vs All-Network Trend + 2024 vs 2026 Distribution Shift
    fig, axes = plt.subplots(1, 2, figsize=(14, 5.2))
    m_yr = yearly_all[yearly_all["year"] >= 2022]
    axes[0].plot(m_yr["year"], m_yr["mean_aqi"], marker="o", linewidth=2.2, color="#94a3b8", label="All Reporting Cities (expanding network)")
    axes[0].plot(yearly_cohort["year"], yearly_cohort["cohort_mean_aqi"], marker="s", linewidth=2.6, color="#38bdf8", label=f"Matched Cohort ({len(cohort_cities)} constant cities)")
    axes[0].set_title("Expansion Bias Check: Network vs Matched Cohort", fontweight="bold")
    axes[0].set_ylabel("Mean Daily CPCB AQI")
    axes[0].set_xticks([2022, 2023, 2024, 2025, 2026])
    axes[0].legend(frameon=False)
    axes[0].grid(True, alpha=0.4)

    psi_df = pd.DataFrame(drift_records).sort_values("psi_2024_vs_2026")
    bar_cols = ["#ef4444" if v >= 0.25 else "#f59e0b" if v >= 0.10 else "#10b981" for v in psi_df["psi_2024_vs_2026"]]
    axes[1].barh(psi_df["feature"], psi_df["psi_2024_vs_2026"], color=bar_cols, alpha=0.92)
    axes[1].axvline(0.10, color="#f59e0b", linestyle="--", linewidth=1, label="Moderate Drift (0.10)")
    axes[1].axvline(0.25, color="#ef4444", linestyle="--", linewidth=1, label="High Drift (0.25)")
    axes[1].set_title("Distribution Shift (PSI): 2024 vs 2026 (Jan–Nov)", fontweight="bold")
    axes[1].set_xlabel("Population Stability Index (PSI)")
    axes[1].legend(frameon=False, fontsize=8.5)
    axes[1].grid(True, axis="x", alpha=0.4)
    plt.tight_layout()
    fig.savefig(FIGURES_DIR / "03_cohort_and_drift_audit.png", dpi=160)
    plt.close(fig)

    # Fig 4: Official CPCB NAQI Formula Reconciliation
    rec = panel.dropna(subset=["aqi", "calc_aqi"]).sample(min(25000, len(panel.dropna(subset=["aqi", "calc_aqi"]))), random_state=42)
    fig, ax = plt.subplots(figsize=(7.2, 6.2))
    ax.hexbin(rec["aqi"], rec["calc_aqi"], gridsize=55, cmap="magma", bins="log", mincnt=1)
    ax.plot([0, 500], [0, 500], color="#38bdf8", linestyle="--", linewidth=1.6, label="Perfect Agreement (y = x)")
    corr = np.corrcoef(rec["aqi"], rec["calc_aqi"])[0, 1]
    mae = np.abs(rec["aqi"] - rec["calc_aqi"]).mean()
    ax.set_title(f"CPCB Official 4 p.m. AQI vs Formula NAQI (r={corr:.3f}, MAE={mae:.1f})", fontweight="bold")
    ax.set_xlabel("Official Reported CPCB City AQI (4 p.m. IST)")
    ax.set_ylabel("Recomputed Statutory NAQI (City Median 24h)")
    ax.set_xlim(0, 500)
    ax.set_ylim(0, 500)
    ax.legend(frameon=False)
    ax.grid(True, alpha=0.35)
    plt.tight_layout()
    fig.savefig(FIGURES_DIR / "04_cpcb_naqi_reconciliation.png", dpi=160)
    plt.close(fig)

    (REPORTS_DIR / "eda_summary.json").write_text(json.dumps(report, indent=2))
    print(f"EDA & Drift Audit complete. Matched cohort: {len(cohort_cities)} cities. Figures saved to {FIGURES_DIR}")
    return report


if __name__ == "__main__":
    run_eda_and_drift()
