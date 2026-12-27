/* VayuCast India Interactive Frontend — Zero External CDN Dependencies */

const state = {
  overview: null,
  benchmarks: null,
  cities: [],
  charts: {},
  currentHz: "h1",
  selectedCity: "Delhi, Delhi",
  mapGeoLoaded: false,
};

const AQI_COLORS = {
  Good: "#00B050",
  Satisfactory: "#92D050",
  Moderate: "#FFC000",
  Poor: "#FF9900",
  "Very Poor": "#FF0000",
  Severe: "#C00000",
};

function fmt(v, d = 1) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "—";
  return Number(v).toFixed(d);
}

function fmtInt(v) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "—";
  return Math.round(Number(v)).toLocaleString("en-IN");
}

function bucketBadge(name, color) {
  const c = color || AQI_COLORS[name] || "#64748b";
  return `<span class="badge" style="background:${c}22;color:${c};border:1px solid ${c}55;"><span class="badge-dot" style="background:${c};"></span>${name || "N/A"}</span>`;
}

function getChart(id) {
  const el = document.getElementById(id);
  if (!el) return null;
  if (!state.charts[id]) {
    state.charts[id] = echarts.init(el, null, { renderer: "canvas" });
  }
  return state.charts[id];
}

function resizeAllCharts() {
  Object.values(state.charts).forEach((ch) => {
    try { ch.resize(); } catch (_) {}
  });
}

window.addEventListener("resize", resizeAllCharts);

async function apiGet(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status}: ${await r.text()}`);
  return r.json();
}

async function apiPost(url, body) {
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`${r.status}: ${await r.text()}`);
  return r.json();
}

function switchTab(tab) {
  document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `tab-${tab}`));
  setTimeout(resizeAllCharts, 60);
  if (tab === "forecast" && !state.forecastLoaded) loadForecastStudio();
  if (tab === "hourly" && !state.hourlyLoaded) loadHourlyTab();
  if (tab === "simulate" && !state.simLoaded) runSimulation();
  if (tab === "naqi" && !state.naqiLoaded) runNAQICalc();
  if (tab === "mllab" && !state.mlLabLoaded) loadMLLab();
}

function jumpToCity(cityKey) {
  state.selectedCity = cityKey;
  ["fc-city", "sim-city", "hr-city"].forEach((id) => {
    const sel = document.getElementById(id);
    if (sel && [...sel.options].some((o) => o.value === cityKey)) sel.value = cityKey;
  });
  state.forecastLoaded = false;
  switchTab("forecast");
}

function setAuraColor(hex) {
  if (!hex || !hex.startsWith("#")) return;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  document.documentElement.style.setProperty("--aura-color", `rgba(${r},${g},${b},0.13)`);
}

/* ---------------- INIT ---------------- */
async function init() {
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  const [overview, citiesRes, benchmarks] = await Promise.all([
    apiGet("/api/overview"),
    apiGet("/api/cities"),
    apiGet("/api/benchmarks"),
  ]);
  state.overview = overview;
  state.cities = citiesRes.cities || [];
  state.benchmarks = benchmarks;

  populateCitySelectors();
  renderOverviewKPIs();
  renderOverviewSideTables();
  await ensureIndiaGeo();
  await loadMapSnapshot(document.getElementById("map-date").value);
  bindEvents();
}

function populateCitySelectors() {
  const sorted = [...state.cities].sort((a, b) => a.display_name.localeCompare(b.display_name));
  const optsAll = sorted
    .filter((c) => c.has_2026_features)
    .map((c) => `<option value="${c.city_key}">${c.display_name} — ${c.state} (${c.latest_aqi ?? "—"})</option>`)
    .join("");
  document.getElementById("fc-city").innerHTML = optsAll;
  document.getElementById("sim-city").innerHTML = optsAll;
  if (sorted.some((c) => c.city_key === "Delhi, Delhi")) {
    document.getElementById("fc-city").value = "Delhi, Delhi";
    document.getElementById("sim-city").value = "Delhi, Delhi";
  }

  const hrOpts = sorted
    .filter((c) => c.has_hourly_model)
    .map((c) => `<option value="${c.city_key}">${c.display_name} — ${c.state}</option>`)
    .join("");
  document.getElementById("hr-city").innerHTML = hrOpts || optsAll;
  if (sorted.some((c) => c.city_key === "Delhi, Delhi" && c.has_hourly_model)) {
    document.getElementById("hr-city").value = "Delhi, Delhi";
  }
}

async function ensureIndiaGeo() {
  if (state.mapGeoLoaded) return;
  try {
    const geo = await apiGet("/static/india_states.geojson");
    echarts.registerMap("india", geo);
    state.mapGeoLoaded = true;
  } catch (e) {
    console.error("Failed loading India GeoJSON", e);
  }
}

/* ---------------- TAB 1: OVERVIEW & MAP ---------------- */
function renderOverviewKPIs() {
  const audit = state.overview.audit || {};
  const ps = audit.panel_summary || {};
  const geo = audit.geography || {};
  const hs = audit.hourly_summary || {};
  const bh = state.overview.daily_benchmarks_headline || {};
  const h1 = bh.h1 || {};
  const h1p = bh.h1_pers || {};
  const conf = bh.conformal_h1 || {};
  const rec = audit.cpcb_naqi_reconciliation || {};

  const kpis = [
    {
      label: "Verified CPCB City-Days",
      value: fmtInt(ps.rows),
      sub: `${ps.date_min || ""} to ${ps.date_max || ""} • 0 synthetic`,
    },
    {
      label: "National Network Coverage",
      value: `${geo.total_aqi_cities || 0} cities`,
      sub: `${geo.total_stations_raw || 0} stations • ${geo.total_states || 0} states/UTs`,
    },
    {
      label: "Hourly Real Readings",
      value: `${((hs.total_valid_hourly_readings || 0) / 1e6).toFixed(1)}M`,
      sub: `${hs.date_min || ""} – ${hs.date_max || ""} (IST)`,
    },
    {
      label: "2026 Test MAE (t+1d Ensemble)",
      value: `${fmt(h1.mae, 2)}`,
      sub: `vs Pers ${fmt(h1p.mae, 2)} • <span class="up">+${fmt(h1.mae_skill_vs_pers_pct, 1)}% skill</span> • R²=${fmt(h1.r2, 3)}`,
    },
    {
      label: "Conformal 80% Coverage",
      value: `${fmt(conf.calibrated_coverage_pct, 1)}%`,
      sub: `Raw ${fmt(conf.raw_quantile_coverage_pct, 1)}% • Width ±${fmt((conf.mean_interval_width || 0) / 2, 1)} AQI`,
    },
    {
      label: "Statutory NAQI Audit",
      value: `r = ${fmt(rec.pearson_r, 3)}`,
      sub: `Median err ${fmt(rec.median_ae, 1)} • ${fmt((rec.within_1_bucket_acc || 0) * 100, 1)}% ±1 bucket`,
    },
  ];
  document.getElementById("overview-kpis").innerHTML = kpis
    .map(
      (k) => `<div class="card kpi-card">
        <div class="kpi-label">${k.label}</div>
        <div class="kpi-value">${k.value}</div>
        <div class="kpi-sub">${k.sub}</div>
      </div>`
    )
    .join("");
}

async function loadMapSnapshot(dateStr) {
  document.getElementById("map-status").textContent = "Querying snapshot...";
  const snap = await apiGet(`/api/map${dateStr ? `?date=${dateStr}` : ""}`);
  document.getElementById("map-status").textContent = `${snap.n_cities} active cities • Mean AQI ${fmt(snap.national_mean_aqi, 1)} • Peak: ${snap.national_max ? `${snap.national_max.name} (${snap.national_max.aqi})` : "—"}`;
  const pill = document.getElementById("map-summary-pill");
  const m = snap.national_mean_aqi || 0;
  const col = m <= 50 ? "#00B050" : m <= 100 ? "#92D050" : m <= 200 ? "#FFC000" : m <= 300 ? "#FF9900" : "#FF0000";
  pill.style.cssText = `background:${col}22;color:${col};border:1px solid ${col}55;`;
  pill.textContent = `National Mean ${fmt(m, 0)}`;
  document.getElementById("bucket-donut-sub").textContent = `Snapshot: ${snap.date} (${snap.n_cities} cities)`;

  const mapCh = getChart("chart-india-map");
  const dataPts = snap.points.map((p) => ({
    name: p.name,
    value: [p.lon, p.lat, p.aqi],
    city_key: p.city_key,
    state: p.state,
    airshed: p.airshed,
    category: p.category,
    dominant: p.dominant,
    pm25: p.pm25,
    pm10: p.pm10,
    wind_speed: p.wind_speed,
    itemStyle: { color: p.color, shadowBlur: p.aqi >= 300 ? 12 : 4, shadowColor: p.color },
  }));

  mapCh.setOption(
    {
      tooltip: {
        trigger: "item",
        backgroundColor: "#0f172a",
        borderColor: "#334155",
        textStyle: { color: "#f1f5f9", fontSize: 12 },
        formatter: (params) => {
          const d = params.data;
          if (!d) return params.name;
          return `<b>${d.name}</b> <span style="color:#94a3b8">(${d.state})</span><br/>
            AQI: <b style="color:${d.itemStyle.color}">${d.value[2]}</b> (${d.category})<br/>
            Dominant: <b>${d.dominant || "—"}</b> • Air-shed: ${d.airshed}<br/>
            PM2.5: ${fmt(d.pm25, 1)} • PM10: ${fmt(d.pm10, 1)} µg/m³<br/>
            Wind: ${fmt(d.wind_speed, 1)} m/s<br/>
            <span style="color:#38bdf8">Click to open Forecast Studio →</span>`;
        },
      },
      geo: state.mapGeoLoaded
        ? {
            map: "india",
            roam: true,
            zoom: 1.18,
            center: [81.0, 22.2],
            itemStyle: {
              areaColor: "#111c33",
              borderColor: "#334155",
              borderWidth: 0.9,
            },
            emphasis: {
              itemStyle: { areaColor: "#1e293b" },
              label: { show: false },
            },
          }
        : undefined,
      series: [
        {
          name: "CPCB Cities",
          type: "scatter",
          coordinateSystem: state.mapGeoLoaded ? "geo" : undefined,
          data: dataPts,
          symbolSize: (val) => Math.max(6, Math.min(20, 4 + (val[2] || 0) / 28)),
          encode: { value: 2 },
          emphasis: { scale: 1.6 },
        },
      ],
    },
    true
  );
  mapCh.off("click");
  mapCh.on("click", (params) => {
    if (params.data && params.data.city_key) jumpToCity(params.data.city_key);
  });

  // Bucket Donut
  const donutCh = getChart("chart-bucket-donut");
  const dData = Object.entries(snap.bucket_counts || {})
    .filter(([, v]) => v > 0)
    .map(([k, v]) => ({ name: k, value: v, itemStyle: { color: AQI_COLORS[k] } }));
  donutCh.setOption({
    tooltip: { trigger: "item", backgroundColor: "#0f172a", borderColor: "#334155", textStyle: { color: "#f1f5f9" } },
    legend: { right: 0, top: "center", orient: "vertical", textStyle: { color: "#cbd5e1", fontSize: 11 } },
    series: [
      {
        type: "pie",
        radius: ["48%", "76%"],
        center: ["36%", "50%"],
        label: { show: false },
        data: dData,
      },
    ],
  });
}

function renderOverviewSideTables() {
  const eda = state.overview.eda || {};
  const air = (eda.airshed_stats_2024_2026 || []).slice().reverse();
  const airCh = getChart("chart-airshed-bar");
  airCh.setOption({
    tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, backgroundColor: "#0f172a", borderColor: "#334155", textStyle: { color: "#f1f5f9" } },
    grid: { left: 100, right: 20, top: 10, bottom: 26 },
    xAxis: { type: "value", axisLabel: { color: "#94a3b8" }, splitLine: { lineStyle: { color: "#1e293b" } } },
    yAxis: { type: "category", data: air.map((a) => a.airshed), axisLabel: { color: "#cbd5e1", fontSize: 10.5 } },
    series: [
      {
        type: "bar",
        data: air.map((a) => ({
          value: a.mean_aqi,
          itemStyle: { color: a.mean_aqi >= 150 ? "#ef4444" : a.mean_aqi >= 100 ? "#f59e0b" : "#38bdf8", borderRadius: [0, 5, 5, 0] },
        })),
      },
    ],
  });

  const makeTable = (elId, rows) => {
    const html = `<thead><tr><th>#</th><th>City</th><th>Air-Shed</th><th>Mean AQI</th><th>P95</th><th>Mean PM2.5</th></tr></thead><tbody>` +
      rows
        .map(
          (r, i) => `<tr class="clickable" data-ck="${r.city_key}">
            <td>${i + 1}</td>
            <td><b>${r.display_name}</b> <span style="color:#64748b">${r.state}</span></td>
            <td>${r.airshed}</td>
            <td><b>${fmt(r.mean_aqi, 1)}</b></td>
            <td>${fmt(r.p95_aqi, 0)}</td>
            <td>${fmt(r.mean_pm25, 1)}</td>
          </tr>`
        )
        .join("") +
      `</tbody>`;
    const tbl = document.getElementById(elId);
    tbl.innerHTML = html;
    tbl.querySelectorAll("tr.clickable").forEach((tr) => tr.addEventListener("click", () => jumpToCity(tr.dataset.ck)));
  };
  makeTable("tbl-hotspots", (eda.top_15_polluted_cities || []).slice(0, 12));
  makeTable("tbl-cleanest", (eda.top_15_cleanest_cities || []).slice(0, 12));
}

/* ---------------- TAB 2: FORECAST STUDIO ---------------- */
async function loadForecastStudio() {
  const ck = document.getElementById("fc-city").value || state.selectedCity;
  state.selectedCity = ck;
  const dateVal = document.getElementById("fc-date").value;
  const [fc, hist] = await Promise.all([
    apiGet(`/api/city/${encodeURIComponent(ck)}/forecast${dateVal ? `?date=${dateVal}` : ""}`),
    apiGet(`/api/city/${encodeURIComponent(ck)}/history?days=365`),
  ]);
  state.forecastLoaded = true;
  if (!dateVal) document.getElementById("fc-date").value = fc.anchor_date;
  setAuraColor(fc.anchor_color);

  // Hero strip: Anchor + h=1, 3, 7
  const anchorCard = `<div class="card hz-card" style="--hz-color:${fc.anchor_color}">
      <div class="kpi-label">Observed Anchor • ${fc.anchor_date}</div>
      <div class="hz-big" style="color:${fc.anchor_color}">${fmt(fc.anchor_aqi, 0)}</div>
      <div>${bucketBadge(fc.anchor_category, fc.anchor_color)} <span class="card-subtitle">Dom: <b>${fc.dominant_pollutant || "—"}</b></span></div>
      <div class="advisory-box">${fc.display_name}, ${fc.state} • Air-shed: <b>${fc.airshed}</b><br/>CPCB 4 p.m. IST Verified Reading</div>
    </div>`;

  const hzCards = fc.forecasts
    .map((f) => {
      const actualBadge =
        f.actual_aqi !== null && f.actual_aqi !== undefined
          ? `<div style="font-size:11px;margin-top:4px;color:#cbd5e1;">Actual: <b>${fmt(f.actual_aqi, 0)}</b> • Err: <b>${fmt(f.abs_error, 1)}</b></div>`
          : `<div style="font-size:11px;margin-top:4px;color:#64748b;">Forward forecast</div>`;
      return `<div class="card hz-card" style="--hz-color:${f.color}">
        <div class="kpi-label">t+${f.horizon_days}d Forecast • ${f.target_date}</div>
        <div class="hz-big" style="color:${f.color}">${fmt(f.ensemble_aqi, 0)}</div>
        <div>${bucketBadge(f.category, f.color)}</div>
        <div class="card-subtitle">80% Conformal: <b>[${fmt(f.conformal_lo80, 0)}, ${fmt(f.conformal_hi80, 0)}]</b></div>
        ${actualBadge}
        <div class="hz-models">
          <span>LGBM: <b>${fmt(f.models.lightgbm, 0)}</b></span>
          <span>XGB: <b>${fmt(f.models.xgboost, 0)}</b></span>
          <span>CatB: <b>${fmt(f.models.catboost, 0)}</b></span>
          <span>VayuNet: <b>${fmt(f.models.vayunet_dl, 0)}</b></span>
        </div>
      </div>`;
    })
    .join("");
  document.getElementById("fc-hero-strip").innerHTML = anchorCard + hzCards;

  // Fan Chart (last 60 days up to anchor + forecast horizons!)
  const anchorMs = new Date(fc.anchor_date).getTime();
  const h60 = hist.recent_history
    .filter((r) => {
      const ms = new Date(r.date).getTime();
      return ms <= anchorMs && ms >= anchorMs - 60 * 86400 * 1000;
    });
  const datesSet = new Set(h60.map((r) => r.date));
  fc.forecasts.forEach((f) => datesSet.add(f.target_date));
  const xDates = [...datesSet].sort();
  const histMap = Object.fromEntries(hist.recent_history.map((r) => [r.date, r.aqi]));
  const fcMap = Object.fromEntries(fc.forecasts.map((f) => [f.target_date, f]));

  const obsLine = xDates.map((d) => (d <= fc.anchor_date ? histMap[d] ?? null : null));
  const actualFuture = xDates.map((d) => (d > fc.anchor_date && fcMap[d] ? fcMap[d].actual_aqi : null));
  const ensLine = xDates.map((d) => (d === fc.anchor_date ? fc.anchor_aqi : fcMap[d] ? fcMap[d].ensemble_aqi : null));
  const loBand = xDates.map((d) => (d === fc.anchor_date ? fc.anchor_aqi : fcMap[d] ? fcMap[d].conformal_lo80 : null));
  const bandSpan = xDates.map((d) => (d === fc.anchor_date ? 0 : fcMap[d] ? fcMap[d].conformal_hi80 - fcMap[d].conformal_lo80 : null));

  const fanCh = getChart("chart-fc-fan");
  fanCh.setOption({
    tooltip: { trigger: "axis", backgroundColor: "#0f172a", borderColor: "#334155", textStyle: { color: "#f1f5f9", fontSize: 12 } },
    legend: { top: 2, textStyle: { color: "#cbd5e1", fontSize: 11 } },
    grid: { left: 54, right: 20, top: 48, bottom: 32 },
    xAxis: { type: "category", data: xDates, axisLabel: { color: "#94a3b8", fontSize: 10.5 } },
    yAxis: { type: "value", name: "AQI", nameLocation: "middle", nameGap: 36, nameTextStyle: { color: "#94a3b8" }, splitLine: { lineStyle: { color: "#1e293b" } }, axisLabel: { color: "#94a3b8" } },
    series: [
      { name: "Observed AQI", type: "line", data: obsLine, smooth: 0.2, lineStyle: { color: "#e2e8f0", width: 2.2 }, itemStyle: { color: "#e2e8f0" }, symbolSize: 4 },
      { name: "Conformal Low", type: "line", stack: "conf", data: loBand, connectNulls: true, lineStyle: { opacity: 0 }, symbol: "none", silent: true, tooltip: { show: false } },
      { name: "Conformal 80% Band", type: "line", stack: "conf", data: bandSpan, connectNulls: true, lineStyle: { opacity: 0 }, areaStyle: { color: "rgba(56,189,248,0.25)" }, symbol: "none" },
      { name: "Ensemble Forecast", type: "line", data: ensLine, connectNulls: true, lineStyle: { color: "#38bdf8", width: 2.8, type: "dashed" }, itemStyle: { color: "#38bdf8" }, symbolSize: 8 },
      { name: "Actual Future", type: "scatter", data: actualFuture, itemStyle: { color: "#10b981", borderColor: "#fff", borderWidth: 1.5 }, symbolSize: 11 },
    ],
  });

  // Local TreeSHAP Waterfall-like bar chart
  document.getElementById("fc-shap-sub").textContent = `Base expectation ${fmt(fc.shap_base_value, 1)} → LGBM h=1 prediction ${fmt(fc.forecasts[0].models.lightgbm, 1)} AQI`;
  const sh = [...fc.shap_drivers_h1].reverse();
  const shapCh = getChart("chart-fc-shap");
  shapCh.setOption({
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "shadow" },
      backgroundColor: "#0f172a",
      borderColor: "#334155",
      textStyle: { color: "#f1f5f9", fontSize: 12 },
      formatter: (ps) => {
        const d = sh[ps[0].dataIndex];
        return `<b>${d.feature}</b> = ${d.value}<br/>SHAP impact: <b style="color:${d.shap_impact >= 0 ? "#f87171" : "#34d399"}">${d.shap_impact >= 0 ? "+" : ""}${d.shap_impact} AQI</b>`;
      },
    },
    grid: { left: 155, right: 26, top: 14, bottom: 42 },
    xAxis: { type: "value", name: "ΔAQI impact", nameLocation: "middle", nameGap: 24, nameTextStyle: { color: "#94a3b8" }, splitLine: { lineStyle: { color: "#1e293b" } }, axisLabel: { color: "#94a3b8" } },
    yAxis: { type: "category", data: sh.map((d) => d.feature), axisLabel: { color: "#cbd5e1", fontSize: 10.5 } },
    series: [
      {
        type: "bar",
        data: sh.map((d) => ({
          value: d.shap_impact,
          itemStyle: { color: d.shap_impact >= 0 ? "#ef4444" : "#10b981", borderRadius: 3 },
        })),
      },
    ],
  });

  // Alerts & Probabilities
  const al = fc.exceedance_alerts_h1;
  document.getElementById("fc-alerts").innerHTML = [
    ["Poor or Worse (≥201)", al.poor_plus_ge_201_pct, "#FF9900"],
    ["Very Poor or Worse (≥301)", al.very_poor_plus_ge_301_pct, "#FF3B30"],
    ["Severe Episode (≥401)", al.severe_ge_401_pct, "#C00000"],
  ]
    .map(
      ([lbl, val, col]) => `<div class="meter-row">
        <div class="meter-head"><span>${lbl}</span><b style="color:${col}">${fmt(val, 1)}%</b></div>
        <div class="meter-track"><div class="meter-fill" style="width:${Math.min(100, val || 0)}%;background:${col}"></div></div>
      </div>`
    )
    .join("");

  const prCh = getChart("chart-fc-probs");
  prCh.setOption({
    tooltip: { trigger: "axis", backgroundColor: "#0f172a", borderColor: "#334155", textStyle: { color: "#f1f5f9" } },
    grid: { left: 38, right: 12, top: 14, bottom: 26 },
    xAxis: { type: "category", data: fc.bucket_probabilities_h1.map((b) => b.bucket), axisLabel: { color: "#cbd5e1", fontSize: 10 } },
    yAxis: { type: "value", max: 100, axisLabel: { color: "#94a3b8", formatter: "{value}%" }, splitLine: { lineStyle: { color: "#1e293b" } } },
    series: [
      {
        type: "bar",
        data: fc.bucket_probabilities_h1.map((b) => ({ value: b.prob_pct, itemStyle: { color: b.color, borderRadius: [5, 5, 0, 0] } })),
      },
    ],
  });

  // Snapshot chips
  const s = fc.snapshot;
  const chips = [
    ["PM2.5", s.pm25, "µg/m³"], ["PM10", s.pm10, "µg/m³"], ["NO₂", s.no2, "µg/m³"], ["SO₂", s.so2, "µg/m³"],
    ["CO", s.co, "mg/m³"], ["Ozone", s.o3, "µg/m³"], ["NH₃", s.nh3, "µg/m³"], ["Temp", s.temp_c, "°C"],
    ["Humidity", s.rh, "%"], ["Wind", s.wind_speed, "m/s"], ["Rain", s.rain_mm, "mm"], ["Nbr AQI", s.nbr_aqi_idw, "IDW"],
    ["Upwind", s.upwind_aqi, "AQI"], ["Stagnation", s.stagnation_index, "idx"],
  ];
  document.getElementById("fc-snapshot").innerHTML = chips
    .map(([l, v, u]) => `<div class="poll-chip"><div class="pl">${l}</div><div class="pv">${fmt(v, 1)} <span style="font-size:10px;color:#64748b">${u}</span></div></div>`)
    .join("");

  // Seasonality & Yearly
  const seaCh = getChart("chart-city-season");
  const moNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  seaCh.setOption({
    tooltip: { trigger: "axis", backgroundColor: "#0f172a", borderColor: "#334155", textStyle: { color: "#f1f5f9" } },
    legend: { top: 0, textStyle: { color: "#cbd5e1", fontSize: 11 } },
    grid: { left: 42, right: 16, top: 30, bottom: 26 },
    xAxis: { type: "category", data: hist.monthly_seasonality.map((m) => moNames[m.month - 1]), axisLabel: { color: "#94a3b8" } },
    yAxis: { type: "value", splitLine: { lineStyle: { color: "#1e293b" } }, axisLabel: { color: "#94a3b8" } },
    series: [
      { name: "Mean AQI", type: "line", smooth: true, data: hist.monthly_seasonality.map((m) => m.mean_aqi), lineStyle: { color: "#38bdf8", width: 2.4 }, areaStyle: { color: "rgba(56,189,248,0.12)" } },
      { name: "P90 AQI", type: "line", smooth: true, data: hist.monthly_seasonality.map((m) => m.p90_aqi), lineStyle: { color: "#ef4444", width: 1.8, type: "dashed" } },
    ],
  });

  const yrCh = getChart("chart-city-yearly");
  yrCh.setOption({
    tooltip: { trigger: "axis", backgroundColor: "#0f172a", borderColor: "#334155", textStyle: { color: "#f1f5f9" } },
    legend: { top: 0, textStyle: { color: "#cbd5e1", fontSize: 11 } },
    grid: { left: 42, right: 16, top: 30, bottom: 26 },
    xAxis: { type: "category", data: hist.yearly_trend.map((y) => y.year), axisLabel: { color: "#94a3b8" } },
    yAxis: { type: "value", splitLine: { lineStyle: { color: "#1e293b" } }, axisLabel: { color: "#94a3b8" } },
    series: [
      { name: "Mean AQI", type: "bar", data: hist.yearly_trend.map((y) => y.mean_aqi), itemStyle: { color: "#818cf8", borderRadius: [4, 4, 0, 0] } },
      { name: "P95 AQI", type: "line", data: hist.yearly_trend.map((y) => y.p95_aqi), lineStyle: { color: "#f59e0b", width: 2.2 } },
    ],
  });
}

/* ---------------- TAB 3: HOURLY & DIURNAL ---------------- */
async function loadHourlyTab() {
  const ck = document.getElementById("hr-city").value || "Delhi, Delhi";
  const data = await apiGet(`/api/city/${encodeURIComponent(ck)}/hourly`);
  state.hourlyLoaded = true;

  const hrs = Array.from({ length: 24 }, (_, i) => `${String(i).padStart(2, "0")}:00`);
  const sColors = { Winter: "#ef4444", "Post-Monsoon": "#f59e0b", "Pre-Monsoon": "#818cf8", Monsoon: "#10b981", Annual: "#38bdf8" };
  const diCh = getChart("chart-diurnal");
  diCh.setOption({
    tooltip: { trigger: "axis", backgroundColor: "#0f172a", borderColor: "#334155", textStyle: { color: "#f1f5f9" } },
    legend: { top: 0, textStyle: { color: "#cbd5e1", fontSize: 11 } },
    grid: { left: 44, right: 16, top: 34, bottom: 28 },
    xAxis: { type: "category", data: hrs, axisLabel: { color: "#94a3b8", fontSize: 10 } },
    yAxis: { type: "value", name: "AQI", splitLine: { lineStyle: { color: "#1e293b" } }, axisLabel: { color: "#94a3b8" } },
    series: Object.entries(data.diurnal_profiles_ist || {}).map(([sea, vals]) => ({
      name: sea,
      type: "line",
      smooth: true,
      data: vals,
      lineStyle: { color: sColors[sea] || "#94a3b8", width: sea === "Annual" ? 3 : 2, type: sea === "Annual" ? "solid" : "solid" },
      showSymbol: false,
    })),
  });

  // 72h + forecasts
  const recent = data.recent_hourly_72h || [];
  const fcs = data.hourly_forecasts || [];
  const allTs = [...recent.map((r) => r.ts.slice(5, 16)), ...fcs.map((f) => f.target_ts.slice(5, 16))];
  const obsArr = [...recent.map((r) => r.aqi), ...fcs.map(() => null)];
  const fcArr = recent.map((r, i) => (i === recent.length - 1 ? r.aqi : null)).concat(fcs.map((f) => f.predicted_aqi));

  document.getElementById("hr-fc-sub").textContent = fcs.length
    ? `+1h: ${fcs[0].predicted_aqi} • +6h: ${fcs[1].predicted_aqi} • +12h: ${fcs[2].predicted_aqi} • +24h: ${fcs[3].predicted_aqi}`
    : "Hourly diurnal history shown (select one of top 40 cities for live ML forecasts)";

  const hfCh = getChart("chart-hourly-fc");
  hfCh.setOption({
    tooltip: { trigger: "axis", backgroundColor: "#0f172a", borderColor: "#334155", textStyle: { color: "#f1f5f9" } },
    legend: { top: 0, textStyle: { color: "#cbd5e1", fontSize: 11 } },
    grid: { left: 44, right: 16, top: 34, bottom: 38 },
    xAxis: { type: "category", data: allTs, axisLabel: { color: "#94a3b8", fontSize: 9.5, rotate: 24 } },
    yAxis: { type: "value", splitLine: { lineStyle: { color: "#1e293b" } }, axisLabel: { color: "#94a3b8" } },
    series: [
      { name: "Observed Hourly AQI", type: "line", data: obsArr, smooth: 0.2, lineStyle: { color: "#e2e8f0", width: 2 }, showSymbol: false },
      { name: "LightGBM Forecast", type: "line", data: fcArr, connectNulls: true, lineStyle: { color: "#38bdf8", width: 2.8, type: "dashed" }, itemStyle: { color: "#38bdf8" }, symbolSize: 9 },
    ],
  });

  // Hourly Benchmark table
  const hm = state.benchmarks.hourly || {};
  const hrows = Object.entries(hm.horizons || {});
  document.getElementById("tbl-hourly-bench").innerHTML =
    `<thead><tr><th>Horizon</th><th>Test Samples</th><th>LightGBM MAE</th><th>Persistence MAE</th><th>Skill vs Pers</th><th>RMSE</th><th>R²</th></tr></thead><tbody>` +
    hrows
      .map(
        ([hz, r]) => `<tr>
          <td><b>+${hz}</b></td>
          <td>${fmtInt(r.test_n)}</td>
          <td><b>${fmt(r.lgbm_mae, 2)}</b></td>
          <td>${fmt(r.persistence_mae, 2)}</td>
          <td style="color:#34d399;font-weight:700">+${fmt(r.mae_skill_vs_persistence_pct, 1)}%</td>
          <td>${fmt(r.lgbm_rmse, 2)}</td>
          <td>${fmt(r.lgbm_r2, 4)}</td>
        </tr>`
      )
      .join("") +
    `</tbody>`;
}

/* ---------------- TAB 4: WHAT-IF SIMULATOR ---------------- */
function readSimControls() {
  const wind = Number(document.getElementById("sl-wind").value);
  const rain = Number(document.getElementById("sl-rain").value);
  document.getElementById("sv-pm25").textContent = `${document.getElementById("sl-pm25").value}%`;
  document.getElementById("sv-pm10").textContent = `${document.getElementById("sl-pm10").value}%`;
  document.getElementById("sv-no2").textContent = `${document.getElementById("sl-no2").value}%`;
  document.getElementById("sv-upwind").textContent = `${document.getElementById("sl-upwind").value}%`;
  document.getElementById("sv-wind").textContent = wind > 0 ? `${wind.toFixed(1)} m/s` : "Actual";
  document.getElementById("sv-rain").textContent = rain >= 0 ? `${rain} mm` : "Actual";
  document.getElementById("sv-temp").textContent = `${document.getElementById("sl-temp").value}°C`;

  return {
    city_key: document.getElementById("sim-city").value || "Delhi, Delhi",
    anchor_date: document.getElementById("sim-date").value || null,
    pm25_delta_pct: Number(document.getElementById("sl-pm25").value),
    pm10_delta_pct: Number(document.getElementById("sl-pm10").value),
    no2_delta_pct: Number(document.getElementById("sl-no2").value),
    upwind_aqi_delta_pct: Number(document.getElementById("sl-upwind").value),
    wind_speed_override: wind > 0 ? wind : null,
    rain_mm_override: rain >= 0 ? rain : null,
    temp_delta_c: Number(document.getElementById("sl-temp").value),
  };
}

async function runSimulation() {
  const payload = readSimControls();
  const res = await apiPost("/api/simulate", payload);
  state.simLoaded = true;
  document.getElementById("sim-sub").textContent = `${res.city_key} • ${res.anchor_date} | Anchor AQI: ${fmt(res.baseline_naqi_t0, 0)} → Simulated NAQI: ${fmt(res.simulated_naqi_t0, 0)} (Dom: ${res.simulated_dominant_pollutant || "—"})`;

  const simCh = getChart("chart-sim");
  simCh.setOption({
    tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, backgroundColor: "#0f172a", borderColor: "#334155", textStyle: { color: "#f1f5f9" } },
    legend: { top: 0, textStyle: { color: "#cbd5e1" } },
    grid: { left: 48, right: 20, top: 38, bottom: 28 },
    xAxis: { type: "category", data: res.horizon_deltas.map((d) => `t+${d.horizon_days}d`), axisLabel: { color: "#e2e8f0", fontSize: 12 } },
    yAxis: { type: "value", name: "AQI", splitLine: { lineStyle: { color: "#1e293b" } }, axisLabel: { color: "#94a3b8" } },
    series: [
      { name: "Baseline Ensemble", type: "bar", data: res.horizon_deltas.map((d) => d.baseline_aqi), itemStyle: { color: "#64748b", borderRadius: [6, 6, 0, 0] } },
      { name: "Counterfactual Scenario", type: "bar", data: res.horizon_deltas.map((d) => ({ value: d.simulated_aqi, itemStyle: { color: d.simulated_color, borderRadius: [6, 6, 0, 0] } })) },
    ],
  });

  document.getElementById("sim-cards").innerHTML = res.horizon_deltas
    .map((d) => {
      const col = d.delta_aqi <= 0 ? "#34d399" : "#f87171";
      return `<div class="card" style="padding:12px;">
        <div class="kpi-label">t+${d.horizon_days}d Impact</div>
        <div style="font-size:24px;font-weight:800;color:${col}">${d.delta_aqi >= 0 ? "+" : ""}${fmt(d.delta_aqi, 1)}</div>
        <div class="kpi-sub">${fmt(d.baseline_aqi, 0)} → <b>${fmt(d.simulated_aqi, 0)}</b> (${d.delta_pct >= 0 ? "+" : ""}${fmt(d.delta_pct, 1)}%)</div>
      </div>`;
    })
    .join("");
}

/* ---------------- TAB 5: CPCB NAQI CALCULATOR ---------------- */
async function runNAQICalc() {
  const getNum = (id) => {
    const v = document.getElementById(id).value;
    return v === "" ? null : Number(v);
  };
  const res = await apiPost("/api/naqi", {
    pm25: getNum("nq-pm25"), pm10: getNum("nq-pm10"), no2: getNum("nq-no2"),
    so2: getNum("nq-so2"), co: getNum("nq-co"), o3: getNum("nq-o3"), nh3: getNum("nq-nh3"),
  });
  state.naqiLoaded = true;
  const ruleBadge = res.meets_cpcb_rule
    ? `<span class="badge badge-low">Passes CPCB Statutory Rule (${res.valid_pollutant_count} pollutants incl. PM)</span>`
    : `<span class="badge badge-high">Indicative Only — Fails ≥3 incl. PM rule</span>`;

  document.getElementById("naqi-result-box").innerHTML = `
    <div class="card" style="border-color:${res.color}66;background:${res.color}12;">
      <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;">
        <div>
          <div class="kpi-label">Official CPCB NAQI</div>
          <div style="font-size:48px;font-weight:900;color:${res.color};line-height:1.05;">${res.aqi ?? "—"}</div>
        </div>
        <div style="text-align:right;">
          ${bucketBadge(res.category, res.color)}<br/>
          <div class="card-subtitle" style="margin-top:6px;">Dominant Pollutant: <b>${res.dominant_pollutant || "—"}</b></div>
          <div style="margin-top:6px;">${ruleBadge}</div>
        </div>
      </div>
      <div class="advisory-box" style="margin-top:10px;color:#e2e8f0;">${res.advisory}</div>
    </div>`;

  const entries = Object.entries(res.sub_indices || {}).sort((a, b) => a[1] - b[1]);
  const ch = getChart("chart-naqi-sub");
  ch.setOption({
    tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, backgroundColor: "#0f172a", borderColor: "#334155", textStyle: { color: "#f1f5f9" } },
    grid: { left: 68, right: 24, top: 20, bottom: 28 },
    xAxis: { type: "value", max: Math.max(200, ...entries.map((e) => e[1])) * 1.1, splitLine: { lineStyle: { color: "#1e293b" } }, axisLabel: { color: "#94a3b8" } },
    yAxis: { type: "category", data: entries.map((e) => e[0]), axisLabel: { color: "#e2e8f0", fontSize: 12 } },
    series: [
      {
        type: "bar",
        data: entries.map(([k, v]) => ({
          value: v,
          itemStyle: {
            color: k === res.dominant_pollutant ? res.color : "#475569",
            borderRadius: [0, 6, 6, 0],
          },
        })),
        label: { show: true, position: "right", color: "#e2e8f0", fontWeight: 700 },
      },
    ],
  });
}

/* ---------------- TAB 6: ML LAB & DRIFT ---------------- */
function loadMLLab() {
  state.mlLabLoaded = true;
  const d = state.benchmarks.daily || {};
  const clf = d.classification_h1 || {};
  const zs = (d.spatial_zero_shot_h1 || {}).overall || {};
  const ex = clf.exceedance_alerts || {};

  const kpis = [
    { label: "6-Class Bucket Accuracy", value: `${fmt(clf.multiclass_accuracy_pct, 1)}%`, sub: `Within ±1 bucket: <b>${fmt(clf.within_1_bucket_acc_pct, 1)}%</b> • Macro-F1 ${fmt(clf.macro_f1, 3)}` },
    { label: "Poor+ Early Warning AUC", value: fmt(ex.poor_plus_ge_201?.roc_auc, 3), sub: `PR-AUC ${fmt(ex.poor_plus_ge_201?.pr_auc, 3)} • ${fmtInt(ex.poor_plus_ge_201?.positive_events)} events` },
    { label: "Severe Alert ROC-AUC", value: fmt(ex.severe_ge_401?.roc_auc, 3), sub: `Brier ${fmt(ex.severe_ge_401?.brier_score, 4)} • ${fmtInt(ex.severe_ge_401?.positive_events)} events` },
    { label: "Zero-Shot Unseen Cities", value: `${fmt(zs.mae, 2)} MAE`, sub: `5-Fold GroupKFold • R²=${fmt(zs.r2, 3)} • +${fmt(zs.mae_skill_vs_pers_pct, 1)}% vs Pers` },
  ];
  document.getElementById("ml-kpis").innerHTML = kpis
    .map((k) => `<div class="card kpi-card"><div class="kpi-label">${k.label}</div><div class="kpi-value">${k.value}</div><div class="kpi-sub">${k.sub}</div></div>`)
    .join("");

  renderLeaderboard(state.currentHz);

  // Ablation chart
  const ab = d.ablation_h1 || [];
  const abLabels = ["0. Persist.", "1. Lags", "2. +Chem/SI", "3. +Meteo", "4. +Diwali/Cal", "5. +Spatial", "6. +Clim/IDs"];
  const abCh = getChart("chart-ablation");
  abCh.setOption({
    tooltip: {
      trigger: "axis",
      backgroundColor: "#0f172a",
      borderColor: "#334155",
      textStyle: { color: "#f1f5f9", fontSize: 12 },
      formatter: (ps) => {
        const r = ab[ps[0].dataIndex];
        return `<b>${r.stage}</b><br/>Features: ${r.n_features}<br/>Test MAE: <b>${r.test_mae}</b> • R²: ${r.test_r2}`;
      },
    },
    grid: { left: 56, right: 22, top: 30, bottom: 64 },
    xAxis: { type: "category", data: ab.map((a, i) => abLabels[i] || a.stage.slice(0, 14)), axisLabel: { color: "#cbd5e1", rotate: 18, fontSize: 10.5 } },
    yAxis: { type: "value", name: "Test MAE", nameLocation: "middle", nameGap: 38, scale: true, splitLine: { lineStyle: { color: "#1e293b" } }, axisLabel: { color: "#94a3b8" } },
    series: [{ type: "line", data: ab.map((a) => a.test_mae), lineStyle: { color: "#10b981", width: 3 }, itemStyle: { color: "#10b981" }, symbolSize: 9, label: { show: true, position: "top", color: "#e2e8f0", fontSize: 10.5 } }],
  });

  // Global SHAP
  const gs = (state.benchmarks.shap_global_h1 || []).slice(0, 18).reverse();
  const gsCh = getChart("chart-global-shap");
  gsCh.setOption({
    tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, backgroundColor: "#0f172a", borderColor: "#334155", textStyle: { color: "#f1f5f9" } },
    grid: { left: 150, right: 24, top: 14, bottom: 42 },
    xAxis: { type: "value", name: "Mean |SHAP| (AQI points)", nameLocation: "middle", nameGap: 24, nameTextStyle: { color: "#94a3b8" }, splitLine: { lineStyle: { color: "#1e293b" } }, axisLabel: { color: "#94a3b8" } },
    yAxis: { type: "category", data: gs.map((r) => r.feature), axisLabel: { color: "#cbd5e1", fontSize: 10 } },
    series: [{ type: "bar", data: gs.map((r) => r.mean_abs_shap), itemStyle: { color: "#a78bfa", borderRadius: [0, 4, 4, 0] } }],
  });

  // Conformal Coverage by Air-Shed
  const ashSlices = ((d.h1 || {}).slices || {}).by_airshed || [];
  const cfCh = getChart("chart-conformal");
  cfCh.setOption({
    tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, backgroundColor: "#0f172a", borderColor: "#334155", textStyle: { color: "#f1f5f9" } },
    grid: { left: 96, right: 24, top: 24, bottom: 28 },
    xAxis: { type: "value", min: 55, max: 100, axisLabel: { color: "#94a3b8", formatter: "{value}%" }, splitLine: { lineStyle: { color: "#1e293b" } } },
    yAxis: { type: "category", data: ashSlices.map((a) => a.airshed), axisLabel: { color: "#cbd5e1", fontSize: 10.5 } },
    series: [
      {
        type: "bar",
        name: "Empirical 80% Coverage",
        data: ashSlices.map((a) => ({ value: a.cov80_pct, itemStyle: { color: Math.abs(a.cov80_pct - 80) <= 5 ? "#10b981" : "#f59e0b", borderRadius: [0, 5, 5, 0] } })),
        markLine: { data: [{ xAxis: 80 }], lineStyle: { color: "#38bdf8", type: "dashed", width: 2 }, label: { formatter: "Target 80%", color: "#38bdf8" } },
      },
    ],
  });

  // Drift PSI
  const drift = ((state.overview.eda || {}).drift_jan_nov_matched_months || []).slice().sort((a, b) => a.psi_2024_vs_2026 - b.psi_2024_vs_2026);
  const drCh = getChart("chart-drift");
  drCh.setOption({
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "shadow" },
      backgroundColor: "#0f172a",
      borderColor: "#334155",
      textStyle: { color: "#f1f5f9", fontSize: 12 },
      formatter: (ps) => {
        const r = drift[ps[0].dataIndex];
        return `<b>${r.feature}</b> [${r.drift_level}]<br/>2024 mean: ${r.mean_2024_jan_nov} → 2026 mean: ${r.mean_2026_jan_nov}<br/>PSI: <b>${r.psi_2024_vs_2026}</b> (KS=${r.ks_stat_2024_vs_2026})`;
      },
    },
    grid: { left: 96, right: 24, top: 20, bottom: 28 },
    xAxis: { type: "value", name: "PSI", splitLine: { lineStyle: { color: "#1e293b" } }, axisLabel: { color: "#94a3b8" } },
    yAxis: { type: "category", data: drift.map((r) => r.feature), axisLabel: { color: "#cbd5e1", fontSize: 10.5 } },
    series: [
      {
        type: "bar",
        data: drift.map((r) => ({
          value: r.psi_2024_vs_2026,
          itemStyle: { color: r.drift_level === "HIGH" ? "#ef4444" : r.drift_level === "MODERATE" ? "#f59e0b" : "#10b981", borderRadius: [0, 5, 5, 0] },
        })),
        markLine: { data: [{ xAxis: 0.1 }, { xAxis: 0.25 }], lineStyle: { color: "#94a3b8", type: "dashed" } },
      },
    ],
  });

  // Matched cohort table
  const cohort = (state.overview.eda || {}).yearly_matched_cohort_2022_2026 || [];
  document.getElementById("tbl-cohort").innerHTML =
    `<thead><tr><th>Year</th><th>Constant Cities</th><th>Mean AQI</th><th>Median AQI</th><th>Mean PM2.5</th><th>% Poor+ Days (≥201)</th></tr></thead><tbody>` +
    cohort.map((r) => `<tr><td><b>${r.year}</b></td><td>${r.cohort_cities}</td><td><b>${r.cohort_mean_aqi}</b></td><td>${r.cohort_median_aqi}</td><td>${r.cohort_mean_pm25}</td><td>${r.cohort_pct_poor_plus}%</td></tr>`).join("") +
    `</tbody>`;

  // Figure gallery
  const figs = [
    ["01_india_aqi_map_and_hotspots.png", "India CPCB Network & Top 15 Pollution Hotspots (2024–2026)"],
    ["02_seasonality_diwali_diurnal.png", "Monthly Seasonality, Astronomical Diwali Impulse & Diurnal Cycle"],
    ["03_cohort_and_drift_audit.png", "Network Expansion Bias Check & 2024 vs 2026 Portal-Revamp Drift Audit"],
    ["04_cpcb_naqi_reconciliation.png", "Official CPCB 4 p.m. AQI vs Statutory Formula NAQI (528K city-days)"],
    ["05_model_benchmark_and_ablation.png", "2026 Untouched Test Set Benchmark & Progressive Ablation Study"],
    ["06_predictions_and_delhi_2026_fan.png", "Ensemble Parity Plot & Delhi Autumn–Diwali 2026 Out-of-Sample Fan"],
    ["07_shap_and_bucket_confusion.png", "Exact TreeSHAP Global Importance & 6-Class Confusion Matrix"],
  ];
  document.getElementById("fig-gallery").innerHTML = figs
    .map(([file, cap]) => `<div class="fig-card"><div class="card-subtitle"><b>${cap}</b></div><img src="/figures/${file}" alt="${cap}" loading="lazy" /></div>`)
    .join("");
}

function renderLeaderboard(hz) {
  state.currentHz = hz;
  ["h1", "h3", "h7"].forEach((k) => document.getElementById(`btn-hz-${k}`).classList.toggle("active", k === hz));
  const block = (state.benchmarks.daily || {})[hz] || {};
  const models = block.models || {};
  const w = block.ensemble_weights || {};
  const names = [
    ["ensemble", "VayuCast Ensemble (Optimal Blend)"],
    ["lightgbm", "LightGBM (Optuna-Tuned)"],
    ["catboost", "CatBoost (Oblivious Trees)"],
    ["xgboost", "XGBoost (Hist Tree)"],
    ["vayunet", "VayuNet (PyTorch Conv1D+GRU+Attn)"],
    ["ridge", "Ridge Regression (Linear)"],
    ["persistence", "Persistence Baseline (y(t))"],
    ["seasonal_naive", "Seasonal Naive (City×Month)"],
  ];
  document.getElementById("tbl-leaderboard").innerHTML =
    `<thead><tr><th>Model</th><th>Blend Wt</th><th>MAE ↓</th><th>RMSE ↓</th><th>MedAE ↓</th><th>R² ↑</th><th>Skill vs Pers</th><th>±25 AQI</th><th>Bucket Acc</th><th>±1 Bucket</th></tr></thead><tbody>` +
    names
      .filter(([k]) => models[k])
      .map(([k, label]) => {
        const m = models[k];
        const cls = k === "ensemble" ? "highlight-row" : "";
        return `<tr class="${cls}">
          <td><b>${label}</b></td>
          <td>${w[k] !== undefined ? `${(w[k] * 100).toFixed(1)}%` : "—"}</td>
          <td><b>${fmt(m.mae, 3)}</b></td>
          <td>${fmt(m.rmse, 3)}</td>
          <td>${fmt(m.medae, 2)}</td>
          <td>${fmt(m.r2, 4)}</td>
          <td style="color:${(m.mae_skill_vs_pers_pct || 0) >= 0 ? "#34d399" : "#f87171"}">${m.mae_skill_vs_pers_pct !== undefined ? `${m.mae_skill_vs_pers_pct >= 0 ? "+" : ""}${fmt(m.mae_skill_vs_pers_pct, 1)}%` : "0.0%"}</td>
          <td>${fmt(m.within_25_pct, 1)}%</td>
          <td>${fmt(m.bucket_exact_acc_pct, 1)}%</td>
          <td>${fmt(m.bucket_within1_acc_pct, 1)}%</td>
        </tr>`;
      })
      .join("") +
    `</tbody>`;

  const sig = block.significance || {};
  const sp = sig.ensemble_vs_persistence || {};
  const sbKey = Object.keys(sig).find((k) => k !== "ensemble_vs_persistence");
  const sb = sbKey ? sig[sbKey] : {};
  document.getElementById("sig-note").innerHTML =
    `Statistical significance (Diebold-Mariano + 500× paired bootstrap): Ensemble beats Persistence by <b>+${fmt(sp.mae_gain_a_over_b, 3)} AQI</b> (95% CI [${fmt(sp.ci95_low, 3)}, ${fmt(sp.ci95_high, 3)}], p=${sp.p_value}) ` +
    (sbKey ? `and beats best single model (${block.best_single_model}) by <b>+${fmt(sb.mae_gain_a_over_b, 3)} AQI</b> (95% CI [${fmt(sb.ci95_low, 3)}, ${fmt(sb.ci95_high, 3)}], p=${sb.p_value}).` : "");
}

/* ---------------- EVENTS ---------------- */
function bindEvents() {
  document.getElementById("map-date").addEventListener("change", (e) => loadMapSnapshot(e.target.value));
  const setMapDate = (d) => { document.getElementById("map-date").value = d; loadMapSnapshot(d); };
  document.getElementById("btn-map-latest").addEventListener("click", () => setMapDate("2026-11-30"));
  document.getElementById("btn-map-diwali").addEventListener("click", () => setMapDate("2026-11-09"));
  document.getElementById("btn-map-monsoon").addEventListener("click", () => setMapDate("2026-08-15"));
  document.getElementById("btn-map-winter").addEventListener("click", () => setMapDate("2026-01-10"));

  document.getElementById("btn-fc-run").addEventListener("click", loadForecastStudio);
  document.getElementById("fc-city").addEventListener("change", loadForecastStudio);
  document.getElementById("btn-fc-latest").addEventListener("click", () => { document.getElementById("fc-date").value = ""; loadForecastStudio(); });
  document.getElementById("btn-fc-diwali").addEventListener("click", () => { document.getElementById("fc-date").value = "2026-11-08"; loadForecastStudio(); });

  document.getElementById("btn-hr-load").addEventListener("click", loadHourlyTab);
  document.getElementById("hr-city").addEventListener("change", loadHourlyTab);

  ["sl-pm25", "sl-pm10", "sl-no2", "sl-upwind", "sl-wind", "sl-rain", "sl-temp"].forEach((id) => {
    document.getElementById(id).addEventListener("input", readSimControls);
  });
  document.getElementById("btn-sim-run").addEventListener("click", runSimulation);
  document.querySelectorAll("[data-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const p = btn.dataset.preset;
      const set = (id, v) => { document.getElementById(id).value = v; };
      set("sl-pm25", 0); set("sl-pm10", 0); set("sl-no2", 0); set("sl-upwind", 0); set("sl-wind", 0); set("sl-rain", -1); set("sl-temp", 0);
      if (p === "grap") { set("sl-pm25", -40); set("sl-pm10", -30); set("sl-no2", -30); }
      if (p === "wind") { set("sl-wind", 5.0); }
      if (p === "rain") { set("sl-rain", 25); set("sl-wind", 3.5); }
      if (p === "stubble") { set("sl-upwind", 60); set("sl-pm25", 35); }
      runSimulation();
    });
  });

  document.getElementById("btn-naqi-calc").addEventListener("click", runNAQICalc);
  document.querySelectorAll("[data-naqi-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const presets = {
        clean: { pm25: 18, pm10: 36, no2: 14, so2: 6, co: 0.4, o3: 32, nh3: 10 },
        moderate: { pm25: 72, pm10: 145, no2: 38, so2: 12, co: 0.9, o3: 48, nh3: 18 },
        delhi: { pm25: 295, pm10: 410, no2: 88, so2: 24, co: 2.8, o3: 36, nh3: 44 },
        incomplete: { pm25: "", pm10: "", no2: 65, so2: 20, co: 1.5, o3: 45, nh3: "" },
      };
      const pr = presets[btn.dataset.naqiPreset];
      Object.entries(pr).forEach(([k, v]) => { document.getElementById(`nq-${k}`).value = v; });
      runNAQICalc();
    });
  });

  ["h1", "h3", "h7"].forEach((hz) => {
    document.getElementById(`btn-hz-${hz}`).addEventListener("click", () => renderLeaderboard(hz));
  });
}

document.addEventListener("DOMContentLoaded", init);
