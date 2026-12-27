/* AQI Forecaster — Interactive Atmospheric Frontend
   Dual Twilight/Morning themes • Sliding tab indicator • Count-up metrics • Animated ECharts */

const state = {
  overview: null,
  benchmarks: null,
  cities: [],
  charts: {},
  currentHz: "h1",
  selectedCity: "Delhi, Delhi",
  mapGeoLoaded: false,
  lastMapDate: "2026-11-09",
  lastForecast: null,
  lastHistory: null,
  lastHourly: null,
  lastSim: null,
  lastNaqi: null,
};

// Eye-pleasing, slightly softened CPCB-faithful severity palette
const AQI_COLORS = {
  Good: "#10b981",
  Satisfactory: "#84cc16",
  Moderate: "#eab308",
  Poor: "#f97316",
  "Very Poor": "#ef4444",
  Severe: "#be123c",
};

function isLight() {
  return document.documentElement.getAttribute("data-theme") === "light";
}

function chartTheme() {
  const light = isLight();
  return {
    text: light ? "#0f1c2e" : "#eef3f9",
    muted: light ? "#4b607a" : "#9fb0c7",
    dim: light ? "#7388a1" : "#6e829e",
    grid: light ? "rgba(15, 23, 42, 0.08)" : "rgba(148, 163, 184, 0.11)",
    tooltipBg: light ? "rgba(255, 255, 255, 0.96)" : "rgba(13, 21, 37, 0.94)",
    tooltipBorder: light ? "rgba(15, 23, 42, 0.12)" : "rgba(148, 163, 184, 0.22)",
    mapFill: light ? "#dbeafe" : "#15233b",
    mapBorder: light ? "#94a3b8" : "#2f4466",
    mapHover: light ? "#bfdbfe" : "#1e3252",
    accent: light ? "#0284c7" : "#63c5f7",
    iris: light ? "#6366f1" : "#a5b4fc",
    mint: light ? "#059669" : "#34d399",
    coral: light ? "#e11d48" : "#fb7185",
    amber: light ? "#d97706" : "#fbbf24",
    obsLine: light ? "#1e293b" : "#e2e8f0",
    confBand: light ? "rgba(2, 132, 199, 0.20)" : "rgba(99, 197, 247, 0.24)",
  };
}

function tooltipStyle() {
  const t = chartTheme();
  return {
    backgroundColor: t.tooltipBg,
    borderColor: t.tooltipBorder,
    borderWidth: 1,
    padding: [10, 12],
    textStyle: { color: t.text, fontSize: 12, fontFamily: "Plus Jakarta Sans, system-ui, sans-serif" },
    extraCssText: "backdrop-filter:blur(12px);border-radius:12px;box-shadow:0 12px 28px rgba(0,0,0,0.22);",
  };
}

function fmt(v, d = 1) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "—";
  return Number(v).toFixed(d);
}

function fmtInt(v) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "—";
  return Math.round(Number(v)).toLocaleString("en-IN");
}

function animateNumber(el, target, opts = {}) {
  const { decimals = 0, prefix = "", suffix = "", duration = 700, indian = false } = opts;
  if (!el || !Number.isFinite(Number(target))) return;
  const end = Number(target);
  const start = 0;
  const t0 = performance.now();
  const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduced) {
    el.textContent = prefix + (indian ? Math.round(end).toLocaleString("en-IN") : end.toFixed(decimals)) + suffix;
    return;
  }
  function tick(now) {
    const p = Math.min(1, (now - t0) / duration);
    const eased = 1 - Math.pow(1 - p, 3);
    const val = start + (end - start) * eased;
    el.textContent = prefix + (indian ? Math.round(val).toLocaleString("en-IN") : val.toFixed(decimals)) + suffix;
    if (p < 1) requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}

function bucketBadge(name, color) {
  const c = AQI_COLORS[name] || color || "#64748b";
  return `<span class="badge" style="background:${c}20;color:${c};border:1px solid ${c}4d;"><span class="badge-dot" style="background:${c};"></span>${name || "N/A"}</span>`;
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

window.addEventListener("resize", () => {
  resizeAllCharts();
  moveNavIndicator();
});

function moveNavIndicator() {
  const active = document.querySelector(".nav-btn.active");
  const ind = document.getElementById("nav-indicator");
  if (!active || !ind) return;
  ind.style.width = `${active.offsetWidth}px`;
  ind.style.transform = `translate3d(${active.offsetLeft - 4}px, 0, 0)`;
  ind.style.opacity = "1";
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem("aqi_forecaster_theme", theme);
  document.getElementById("theme-icon-sun").style.display = theme === "dark" ? "block" : "none";
  document.getElementById("theme-icon-moon").style.display = theme === "light" ? "block" : "none";
  // Re-render live charts cleanly to match new theme
  if (state.overview) {
    renderOverviewSideTables();
    if (state.lastMapData) renderMapAndDonut(state.lastMapData);
    if (state.lastForecast && state.lastHistory) renderForecastViews(state.lastForecast, state.lastHistory);
    if (state.lastHourly) renderHourlyViews(state.lastHourly);
    if (state.lastSim) renderSimViews(state.lastSim);
    if (state.lastNaqi) renderNaqiViews(state.lastNaqi);
    if (state.mlLabLoaded) renderMLLabCharts();
  }
}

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
  moveNavIndicator();
  setTimeout(resizeAllCharts, 70);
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

function setAtmosphereTint(categoryName) {
  const root = document.documentElement;
  const palettes = {
    Good: ["rgba(16,185,129,0.16)", "rgba(56,189,248,0.12)", "rgba(45,212,191,0.10)"],
    Satisfactory: ["rgba(132,204,22,0.14)", "rgba(56,189,248,0.11)", "rgba(45,212,191,0.09)"],
    Moderate: ["rgba(234,179,8,0.13)", "rgba(99,197,247,0.10)", "rgba(165,180,252,0.09)"],
    Poor: ["rgba(249,115,22,0.14)", "rgba(251,191,36,0.09)", "rgba(165,180,252,0.08)"],
    "Very Poor": ["rgba(239,68,68,0.14)", "rgba(249,115,22,0.09)", "rgba(165,180,252,0.07)"],
    Severe: ["rgba(190,18,60,0.16)", "rgba(239,68,68,0.10)", "rgba(129,140,248,0.07)"],
  };
  const p = palettes[categoryName];
  if (!p) return;
  root.style.setProperty("--aura-1", p[0]);
  root.style.setProperty("--aura-2", p[1]);
  root.style.setProperty("--aura-3", p[2]);
}

/* ---------------- INIT ---------------- */
async function init() {
  const savedTheme = localStorage.getItem("aqi_forecaster_theme") || "dark";
  document.documentElement.setAttribute("data-theme", savedTheme);
  document.getElementById("theme-icon-sun").style.display = savedTheme === "dark" ? "block" : "none";
  document.getElementById("theme-icon-moon").style.display = savedTheme === "light" ? "block" : "none";

  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });
  document.getElementById("brand-home").addEventListener("click", () => switchTab("overview"));
  document.getElementById("theme-toggle").addEventListener("click", () => applyTheme(isLight() ? "dark" : "light"));
  document.querySelectorAll(".city-pill").forEach((btn) => {
    btn.addEventListener("click", () => jumpToCity(btn.dataset.jump));
  });
  requestAnimationFrame(moveNavIndicator);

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
  requestAnimationFrame(moveNavIndicator);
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
    { label: "Verified CPCB City-Days", val: ps.rows, anim: { indian: true }, sub: `${ps.date_min || ""} → ${ps.date_max || ""}` },
    { label: "Network Coverage", val: geo.total_aqi_cities, anim: { suffix: " cities" }, sub: `${geo.total_stations_raw || 0} stations • ${geo.total_states || 0} states` },
    { label: "Hourly Readings", val: (hs.total_valid_hourly_readings || 0) / 1e6, anim: { decimals: 1, suffix: "M" }, sub: `${hs.date_min || ""} – ${hs.date_max || ""}` },
    { label: "2026 Test MAE (t+1d)", val: h1.mae, anim: { decimals: 2 }, sub: `vs Pers ${fmt(h1p.mae, 2)} • <span class="up">+${fmt(h1.mae_skill_vs_pers_pct, 1)}%</span>` },
    { label: "Conformal 80% Cov.", val: conf.calibrated_coverage_pct, anim: { decimals: 1, suffix: "%" }, sub: `Width ±${fmt((conf.mean_interval_width || 0) / 2, 1)} AQI` },
    { label: "Statutory NAQI Audit", val: rec.pearson_r, anim: { decimals: 3, prefix: "r = " }, sub: `${fmt((rec.within_1_bucket_acc || 0) * 100, 1)}% within ±1 bucket` },
  ];
  document.getElementById("overview-kpis").innerHTML = kpis
    .map(
      (k, i) => `<div class="card kpi-card">
        <div class="kpi-label">${k.label}</div>
        <div class="kpi-value" id="ov-kpi-${i}">—</div>
        <div class="kpi-sub">${k.sub}</div>
      </div>`
    )
    .join("");
  kpis.forEach((k, i) => animateNumber(document.getElementById(`ov-kpi-${i}`), k.val, { ...k.anim, duration: 760 + i * 70 }));
}

async function loadMapSnapshot(dateStr) {
  state.lastMapDate = dateStr;
  document.getElementById("map-status").textContent = "Loading snapshot...";
  const snap = await apiGet(`/api/map${dateStr ? `?date=${dateStr}` : ""}`);
  state.lastMapData = snap;
  renderMapAndDonut(snap);
}

function renderMapAndDonut(snap) {
  const t = chartTheme();
  document.getElementById("map-status").textContent = `${snap.n_cities} active cities • Mean AQI ${fmt(snap.national_mean_aqi, 1)} • Peak: ${snap.national_max ? `${snap.national_max.name} (${snap.national_max.aqi})` : "—"}`;
  const pill = document.getElementById("map-summary-pill");
  const m = snap.national_mean_aqi || 0;
  const cat = m <= 50 ? "Good" : m <= 100 ? "Satisfactory" : m <= 200 ? "Moderate" : m <= 300 ? "Poor" : "Very Poor";
  const col = AQI_COLORS[cat];
  pill.style.cssText = `background:${col}20;color:${col};border:1px solid ${col}4d;`;
  pill.textContent = `National Mean ${fmt(m, 0)}`;
  document.getElementById("bucket-donut-sub").textContent = `Snapshot: ${snap.date} (${snap.n_cities} cities)`;

  const mapCh = getChart("chart-india-map");
  const dataPts = snap.points.map((p) => {
    const c = AQI_COLORS[p.category] || p.color;
    return {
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
      itemStyle: { color: c, borderColor: isLight() ? "#ffffff" : "#0b1220", borderWidth: 0.7 },
    };
  });
  // Gently ripple top 8 highest-AQI hotspot cities
  const topHotspots = [...dataPts].sort((a, b) => b.value[2] - a.value[2]).slice(0, 8);

  mapCh.setOption(
    {
      animationDuration: 650,
      animationEasing: "cubicOut",
      tooltip: {
        ...tooltipStyle(),
        trigger: "item",
        formatter: (params) => {
          const d = params.data;
          if (!d) return params.name;
          return `<div style="font-weight:700;font-size:13px;margin-bottom:4px;">${d.name} <span style="color:${t.muted};font-weight:500;">${d.state}</span></div>
            AQI: <b style="color:${d.itemStyle.color};font-size:14px;">${d.value[2]}</b> (${d.category})<br/>
            Dominant: <b>${d.dominant || "—"}</b> • ${d.airshed}<br/>
            PM2.5: ${fmt(d.pm25, 1)} • PM10: ${fmt(d.pm10, 1)} µg/m³<br/>
            Wind: ${fmt(d.wind_speed, 1)} m/s
            <div style="color:${t.accent};margin-top:5px;font-weight:600;">Click to open Forecast Studio →</div>`;
        },
      },
      geo: state.mapGeoLoaded
        ? {
            map: "india",
            roam: true,
            zoom: 1.18,
            center: [81.0, 22.2],
            itemStyle: { areaColor: t.mapFill, borderColor: t.mapBorder, borderWidth: 0.9 },
            emphasis: { itemStyle: { areaColor: t.mapHover }, label: { show: false } },
          }
        : undefined,
      series: [
        {
          name: "CPCB Cities",
          type: "scatter",
          coordinateSystem: state.mapGeoLoaded ? "geo" : undefined,
          data: dataPts,
          symbolSize: (val) => Math.max(6.5, Math.min(18, 4.5 + (val[2] || 0) / 30)),
          encode: { value: 2 },
          emphasis: { scale: 1.55 },
        },
        {
          name: "Peak Hotspots",
          type: "effectScatter",
          coordinateSystem: state.mapGeoLoaded ? "geo" : undefined,
          data: topHotspots,
          symbolSize: (val) => Math.max(10, Math.min(20, 6 + (val[2] || 0) / 30)),
          showEffectOn: "render",
          rippleEffect: { brushType: "stroke", scale: 3.1, period: 5.5 },
          zlevel: 2,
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
    .map(([k, v]) => ({ name: k, value: v, itemStyle: { color: AQI_COLORS[k], borderRadius: 6, borderColor: isLight() ? "#fff" : "#121c2e", borderWidth: 2 } }));
  donutCh.setOption({
    animationDuration: 700,
    tooltip: { ...tooltipStyle(), trigger: "item" },
    legend: { right: 4, top: "center", orient: "vertical", textStyle: { color: t.muted, fontSize: 11.5 } },
    series: [
      {
        type: "pie",
        radius: ["50%", "78%"],
        center: ["36%", "50%"],
        label: { show: false },
        emphasis: { scale: true, scaleSize: 6 },
        data: dData,
      },
    ],
  }, true);
}

function renderOverviewSideTables() {
  const t = chartTheme();
  const eda = state.overview.eda || {};
  const air = (eda.airshed_stats_2024_2026 || []).slice().reverse();
  const airCh = getChart("chart-airshed-bar");
  airCh.setOption({
    animationDuration: 700,
    tooltip: { ...tooltipStyle(), trigger: "axis", axisPointer: { type: "shadow" } },
    grid: { left: 102, right: 20, top: 10, bottom: 26 },
    xAxis: { type: "value", axisLabel: { color: t.muted }, splitLine: { lineStyle: { color: t.grid } } },
    yAxis: { type: "category", data: air.map((a) => a.airshed), axisLabel: { color: t.text, fontSize: 10.5 } },
    series: [
      {
        type: "bar",
        barWidth: "62%",
        data: air.map((a) => ({
          value: a.mean_aqi,
          itemStyle: {
            color: a.mean_aqi >= 150 ? AQI_COLORS["Very Poor"] : a.mean_aqi >= 100 ? AQI_COLORS.Poor : t.accent,
            borderRadius: [0, 7, 7, 0],
          },
        })),
      },
    ],
  }, true);

  const makeTable = (elId, rows) => {
    const html = `<thead><tr><th>#</th><th>City</th><th>Air-Shed</th><th>Mean AQI</th><th>P95</th><th>PM2.5</th></tr></thead><tbody>` +
      rows
        .map(
          (r, i) => `<tr class="clickable" data-ck="${r.city_key}">
            <td style="color:${t.dim}">${i + 1}</td>
            <td><b>${r.display_name}</b> <span style="color:${t.dim};font-size:11px;">${r.state}</span></td>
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
  document.getElementById("fc-hero-strip").innerHTML = `<div class="card skeleton" style="height:155px;"></div>`.repeat(4);

  const [fc, hist] = await Promise.all([
    apiGet(`/api/city/${encodeURIComponent(ck)}/forecast${dateVal ? `?date=${dateVal}` : ""}`),
    apiGet(`/api/city/${encodeURIComponent(ck)}/history?days=365`),
  ]);
  state.forecastLoaded = true;
  state.lastForecast = fc;
  state.lastHistory = hist;
  if (!dateVal) document.getElementById("fc-date").value = fc.anchor_date;
  setAtmosphereTint(fc.anchor_category);
  renderForecastViews(fc, hist);
}

function renderForecastViews(fc, hist) {
  const t = chartTheme();
  const aCol = AQI_COLORS[fc.anchor_category] || fc.anchor_color;
  const anchorCard = `<div class="card hz-card" style="--hz-color:${aCol}">
      <div class="kpi-label">Observed Anchor • ${fc.anchor_date}</div>
      <div class="hz-big" id="fc-anc-num" style="color:${aCol}">—</div>
      <div>${bucketBadge(fc.anchor_category, aCol)} <span class="card-subtitle">Dom: <b>${fc.dominant_pollutant || "—"}</b></span></div>
      <div class="advisory-box">${fc.display_name}, ${fc.state} • <b>${fc.airshed}</b><br/>CPCB 4 p.m. IST verified reading</div>
    </div>`;

  const hzCards = fc.forecasts
    .map((f, idx) => {
      const col = AQI_COLORS[f.category] || f.color;
      const actualBadge =
        f.actual_aqi !== null && f.actual_aqi !== undefined
          ? `<div style="font-size:11px;margin-top:4px;color:${t.muted};">Actual: <b style="color:${t.text}">${fmt(f.actual_aqi, 0)}</b> • Err: <b style="color:${t.text}">${fmt(f.abs_error, 1)}</b></div>`
          : `<div style="font-size:11px;margin-top:4px;color:${t.dim};">Forward forecast</div>`;
      return `<div class="card hz-card" style="--hz-color:${col}">
        <div class="kpi-label">t+${f.horizon_days}d Forecast • ${f.target_date}</div>
        <div class="hz-big" id="fc-hz-num-${idx}" style="color:${col}">—</div>
        <div>${bucketBadge(f.category, col)}</div>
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
  animateNumber(document.getElementById("fc-anc-num"), fc.anchor_aqi, { decimals: 0, duration: 550 });
  fc.forecasts.forEach((f, idx) => animateNumber(document.getElementById(`fc-hz-num-${idx}`), f.ensemble_aqi, { decimals: 0, duration: 650 + idx * 100 }));

  // Fan Chart
  const anchorMs = new Date(fc.anchor_date).getTime();
  const h60 = hist.recent_history.filter((r) => {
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

  getChart("chart-fc-fan").setOption({
    animationDuration: 750,
    tooltip: { ...tooltipStyle(), trigger: "axis" },
    legend: { top: 2, textStyle: { color: t.muted, fontSize: 11 } },
    grid: { left: 56, right: 20, top: 48, bottom: 32 },
    xAxis: { type: "category", data: xDates, axisLabel: { color: t.muted, fontSize: 10.5 } },
    yAxis: { type: "value", name: "AQI", nameLocation: "middle", nameGap: 38, nameTextStyle: { color: t.muted }, splitLine: { lineStyle: { color: t.grid } }, axisLabel: { color: t.muted } },
    series: [
      { name: "Observed AQI", type: "line", data: obsLine, smooth: 0.25, lineStyle: { color: t.obsLine, width: 2.2 }, itemStyle: { color: t.obsLine }, symbolSize: 4 },
      { name: "Conformal Low", type: "line", stack: "conf", data: loBand, connectNulls: true, lineStyle: { opacity: 0 }, symbol: "none", silent: true, tooltip: { show: false } },
      { name: "Conformal 80% Band", type: "line", stack: "conf", data: bandSpan, connectNulls: true, lineStyle: { opacity: 0 }, areaStyle: { color: t.confBand }, symbol: "none" },
      { name: "AQI Forecaster Ensemble", type: "line", data: ensLine, connectNulls: true, lineStyle: { color: t.accent, width: 2.8, type: "dashed" }, itemStyle: { color: t.accent }, symbolSize: 8 },
      { name: "Actual Future", type: "scatter", data: actualFuture, itemStyle: { color: t.mint, borderColor: "#fff", borderWidth: 1.6 }, symbolSize: 11 },
    ],
  }, true);

  // Local TreeSHAP
  document.getElementById("fc-shap-sub").textContent = `Base ${fmt(fc.shap_base_value, 1)} → LightGBM h=1 prediction ${fmt(fc.forecasts[0].models.lightgbm, 1)} AQI`;
  const sh = [...fc.shap_drivers_h1].reverse();
  getChart("chart-fc-shap").setOption({
    animationDuration: 680,
    tooltip: {
      ...tooltipStyle(),
      trigger: "axis",
      axisPointer: { type: "shadow" },
      formatter: (ps) => {
        const d = sh[ps[0].dataIndex];
        return `<b>${d.feature}</b> = ${d.value}<br/>SHAP impact: <b style="color:${d.shap_impact >= 0 ? t.coral : t.mint}">${d.shap_impact >= 0 ? "+" : ""}${d.shap_impact} AQI</b>`;
      },
    },
    grid: { left: 155, right: 26, top: 14, bottom: 44 },
    xAxis: { type: "value", name: "ΔAQI impact", nameLocation: "middle", nameGap: 25, nameTextStyle: { color: t.muted }, splitLine: { lineStyle: { color: t.grid } }, axisLabel: { color: t.muted } },
    yAxis: { type: "category", data: sh.map((d) => d.feature), axisLabel: { color: t.text, fontSize: 10.5 } },
    series: [
      {
        type: "bar",
        barWidth: "62%",
        data: sh.map((d) => ({ value: d.shap_impact, itemStyle: { color: d.shap_impact >= 0 ? t.coral : t.mint, borderRadius: 4 } })),
      },
    ],
  }, true);

  // Alerts & Probabilities
  const al = fc.exceedance_alerts_h1;
  document.getElementById("fc-alerts").innerHTML = [
    ["Poor or Worse (≥201)", al.poor_plus_ge_201_pct, AQI_COLORS.Poor],
    ["Very Poor or Worse (≥301)", al.very_poor_plus_ge_301_pct, AQI_COLORS["Very Poor"]],
    ["Severe Episode (≥401)", al.severe_ge_401_pct, AQI_COLORS.Severe],
  ]
    .map(
      ([lbl, val, col]) => `<div class="meter-row">
        <div class="meter-head"><span>${lbl}</span><b style="color:${col}">${fmt(val, 1)}%</b></div>
        <div class="meter-track"><div class="meter-fill" style="width:${Math.min(100, val || 0)}%;background:${col}"></div></div>
      </div>`
    )
    .join("");

  getChart("chart-fc-probs").setOption({
    animationDuration: 650,
    tooltip: { ...tooltipStyle(), trigger: "axis" },
    grid: { left: 42, right: 12, top: 14, bottom: 26 },
    xAxis: { type: "category", data: fc.bucket_probabilities_h1.map((b) => b.bucket), axisLabel: { color: t.muted, fontSize: 10 } },
    yAxis: { type: "value", max: 100, axisLabel: { color: t.muted, formatter: "{value}%" }, splitLine: { lineStyle: { color: t.grid } } },
    series: [
      {
        type: "bar",
        barWidth: "56%",
        data: fc.bucket_probabilities_h1.map((b) => ({ value: b.prob_pct, itemStyle: { color: AQI_COLORS[b.bucket] || b.color, borderRadius: [6, 6, 0, 0] } })),
      },
    ],
  }, true);

  // Snapshot Chips
  const s = fc.snapshot;
  const chips = [
    ["PM2.5", s.pm25, "µg/m³"], ["PM10", s.pm10, "µg/m³"], ["NO₂", s.no2, "µg/m³"], ["SO₂", s.so2, "µg/m³"],
    ["CO", s.co, "mg/m³"], ["Ozone", s.o3, "µg/m³"], ["NH₃", s.nh3, "µg/m³"], ["Temp", s.temp_c, "°C"],
    ["Humidity", s.rh, "%"], ["Wind", s.wind_speed, "m/s"], ["Rain", s.rain_mm, "mm"], ["Nbr AQI", s.nbr_aqi_idw, "IDW"],
    ["Upwind", s.upwind_aqi, "AQI"], ["Stagnation", s.stagnation_index, "idx"],
  ];
  document.getElementById("fc-snapshot").innerHTML = chips
    .map(([l, v, u]) => `<div class="poll-chip"><div class="pl">${l}</div><div class="pv">${fmt(v, 1)} <span style="font-size:10px;color:${t.dim}">${u}</span></div></div>`)
    .join("");

  // Seasonality & Yearly
  const moNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  getChart("chart-city-season").setOption({
    animationDuration: 700,
    tooltip: { ...tooltipStyle(), trigger: "axis" },
    legend: { top: 0, textStyle: { color: t.muted, fontSize: 11 } },
    grid: { left: 42, right: 16, top: 30, bottom: 26 },
    xAxis: { type: "category", data: hist.monthly_seasonality.map((m) => moNames[m.month - 1]), axisLabel: { color: t.muted } },
    yAxis: { type: "value", splitLine: { lineStyle: { color: t.grid } }, axisLabel: { color: t.muted } },
    series: [
      { name: "Mean AQI", type: "line", smooth: 0.4, data: hist.monthly_seasonality.map((m) => m.mean_aqi), lineStyle: { color: t.accent, width: 2.6 }, areaStyle: { color: t.confBand } },
      { name: "P90 AQI", type: "line", smooth: 0.4, data: hist.monthly_seasonality.map((m) => m.p90_aqi), lineStyle: { color: t.coral, width: 1.9, type: "dashed" } },
    ],
  }, true);

  getChart("chart-city-yearly").setOption({
    animationDuration: 700,
    tooltip: { ...tooltipStyle(), trigger: "axis" },
    legend: { top: 0, textStyle: { color: t.muted, fontSize: 11 } },
    grid: { left: 42, right: 16, top: 30, bottom: 26 },
    xAxis: { type: "category", data: hist.yearly_trend.map((y) => y.year), axisLabel: { color: t.muted } },
    yAxis: { type: "value", splitLine: { lineStyle: { color: t.grid } }, axisLabel: { color: t.muted } },
    series: [
      { name: "Mean AQI", type: "bar", barWidth: "56%", data: hist.yearly_trend.map((y) => y.mean_aqi), itemStyle: { color: t.iris, borderRadius: [6, 6, 0, 0] } },
      { name: "P95 AQI", type: "line", smooth: 0.3, data: hist.yearly_trend.map((y) => y.p95_aqi), lineStyle: { color: t.amber, width: 2.4 }, itemStyle: { color: t.amber } },
    ],
  }, true);
}

/* ---------------- TAB 3: HOURLY & DIURNAL ---------------- */
async function loadHourlyTab() {
  const ck = document.getElementById("hr-city").value || "Delhi, Delhi";
  const data = await apiGet(`/api/city/${encodeURIComponent(ck)}/hourly`);
  state.hourlyLoaded = true;
  state.lastHourly = data;
  renderHourlyViews(data);
}

function renderHourlyViews(data) {
  const t = chartTheme();
  const hrs = Array.from({ length: 24 }, (_, i) => `${String(i).padStart(2, "0")}:00`);
  const sColors = { Winter: t.coral, "Post-Monsoon": t.amber, "Pre-Monsoon": t.iris, Monsoon: t.mint, Annual: t.accent };
  getChart("chart-diurnal").setOption({
    animationDuration: 700,
    tooltip: { ...tooltipStyle(), trigger: "axis" },
    legend: { top: 0, textStyle: { color: t.muted, fontSize: 11 } },
    grid: { left: 46, right: 16, top: 36, bottom: 28 },
    xAxis: { type: "category", data: hrs, axisLabel: { color: t.muted, fontSize: 10 } },
    yAxis: { type: "value", name: "AQI", nameLocation: "middle", nameGap: 32, splitLine: { lineStyle: { color: t.grid } }, axisLabel: { color: t.muted } },
    series: Object.entries(data.diurnal_profiles_ist || {}).map(([sea, vals]) => ({
      name: sea,
      type: "line",
      smooth: true,
      data: vals,
      lineStyle: { color: sColors[sea] || t.muted, width: sea === "Annual" ? 3 : 2 },
      showSymbol: false,
    })),
  }, true);

  const recent = data.recent_hourly_72h || [];
  const fcs = data.hourly_forecasts || [];
  const allTs = [...recent.map((r) => r.ts.slice(5, 16)), ...fcs.map((f) => f.target_ts.slice(5, 16))];
  const obsArr = [...recent.map((r) => r.aqi), ...fcs.map(() => null)];
  const fcArr = recent.map((r, i) => (i === recent.length - 1 ? r.aqi : null)).concat(fcs.map((f) => f.predicted_aqi));

  document.getElementById("hr-fc-sub").textContent = fcs.length
    ? `+1h: ${fcs[0].predicted_aqi} • +6h: ${fcs[1].predicted_aqi} • +12h: ${fcs[2].predicted_aqi} • +24h: ${fcs[3].predicted_aqi}`
    : "Hourly diurnal history shown (select one of top 40 cities for live ML forecasts)";

  getChart("chart-hourly-fc").setOption({
    animationDuration: 700,
    tooltip: { ...tooltipStyle(), trigger: "axis" },
    legend: { top: 0, textStyle: { color: t.muted, fontSize: 11 } },
    grid: { left: 46, right: 16, top: 36, bottom: 42 },
    xAxis: { type: "category", data: allTs, axisLabel: { color: t.muted, fontSize: 9.5, rotate: 24 } },
    yAxis: { type: "value", splitLine: { lineStyle: { color: t.grid } }, axisLabel: { color: t.muted } },
    series: [
      { name: "Observed Hourly AQI", type: "line", data: obsArr, smooth: 0.25, lineStyle: { color: t.obsLine, width: 2 }, showSymbol: false },
      { name: "LightGBM Forecast", type: "line", data: fcArr, connectNulls: true, lineStyle: { color: t.accent, width: 2.8, type: "dashed" }, itemStyle: { color: t.accent }, symbolSize: 9 },
    ],
  }, true);

  const hm = state.benchmarks.hourly || {};
  document.getElementById("tbl-hourly-bench").innerHTML =
    `<thead><tr><th>Horizon</th><th>Test Samples</th><th>LightGBM MAE</th><th>Persistence MAE</th><th>Skill vs Pers</th><th>RMSE</th><th>R²</th></tr></thead><tbody>` +
    Object.entries(hm.horizons || {})
      .map(
        ([hz, r]) => `<tr>
          <td><b>+${hz}</b></td>
          <td>${fmtInt(r.test_n)}</td>
          <td><b>${fmt(r.lgbm_mae, 2)}</b></td>
          <td>${fmt(r.persistence_mae, 2)}</td>
          <td style="color:${t.mint};font-weight:700">+${fmt(r.mae_skill_vs_persistence_pct, 1)}%</td>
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
  state.lastSim = res;
  renderSimViews(res);
}

function renderSimViews(res) {
  const t = chartTheme();
  document.getElementById("sim-sub").textContent = `${res.city_key} • ${res.anchor_date} | Anchor: ${fmt(res.baseline_naqi_t0, 0)} → Simulated NAQI: ${fmt(res.simulated_naqi_t0, 0)} (Dom: ${res.simulated_dominant_pollutant || "—"})`;

  getChart("chart-sim").setOption({
    animationDuration: 620,
    tooltip: { ...tooltipStyle(), trigger: "axis", axisPointer: { type: "shadow" } },
    legend: { top: 0, textStyle: { color: t.muted } },
    grid: { left: 54, right: 20, top: 42, bottom: 28 },
    xAxis: { type: "category", data: res.horizon_deltas.map((d) => `t+${d.horizon_days}d`), axisLabel: { color: t.text, fontSize: 12 } },
    yAxis: { type: "value", name: "AQI", nameLocation: "middle", nameGap: 36, splitLine: { lineStyle: { color: t.grid } }, axisLabel: { color: t.muted } },
    series: [
      { name: "Baseline Ensemble", type: "bar", barWidth: "30%", data: res.horizon_deltas.map((d) => d.baseline_aqi), itemStyle: { color: isLight() ? "#94a3b8" : "#475569", borderRadius: [8, 8, 0, 0] } },
      { name: "Counterfactual Scenario", type: "bar", barWidth: "30%", itemStyle: { color: t.accent, borderRadius: [8, 8, 0, 0] }, data: res.horizon_deltas.map((d) => ({ value: d.simulated_aqi, itemStyle: { color: AQI_COLORS[d.simulated_category] || t.accent, borderRadius: [8, 8, 0, 0] } })) },
    ],
  }, true);

  document.getElementById("sim-cards").innerHTML = res.horizon_deltas
    .map((d) => {
      const col = d.delta_aqi <= 0 ? t.mint : t.coral;
      return `<div class="card" style="padding:13px;">
        <div class="kpi-label">t+${d.horizon_days}d Impact</div>
        <div style="font-size:25px;font-weight:800;color:${col}">${d.delta_aqi >= 0 ? "+" : ""}${fmt(d.delta_aqi, 1)}</div>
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
  state.lastNaqi = res;
  renderNaqiViews(res);
}

function renderNaqiViews(res) {
  const t = chartTheme();
  const col = AQI_COLORS[res.category] || res.color;
  const ruleBadge = res.meets_cpcb_rule
    ? `<span class="badge badge-low">Passes CPCB Rule (${res.valid_pollutant_count} pollutants incl. PM)</span>`
    : `<span class="badge badge-high">Indicative Only — Fails ≥3 incl. PM rule</span>`;

  document.getElementById("naqi-result-box").innerHTML = `
    <div class="card" style="border-color:${col}55;background:${col}12;">
      <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;">
        <div>
          <div class="kpi-label">Official CPCB NAQI</div>
          <div id="naqi-big-val" style="font-size:50px;font-weight:900;color:${col};line-height:1.05;">—</div>
        </div>
        <div style="text-align:right;">
          ${bucketBadge(res.category, col)}<br/>
          <div class="card-subtitle" style="margin-top:6px;">Dominant: <b>${res.dominant_pollutant || "—"}</b></div>
          <div style="margin-top:6px;">${ruleBadge}</div>
        </div>
      </div>
      <div class="advisory-box" style="margin-top:10px;color:${t.text};">${res.advisory}</div>
    </div>`;
  animateNumber(document.getElementById("naqi-big-val"), res.aqi, { decimals: 0, duration: 520 });

  const entries = Object.entries(res.sub_indices || {}).sort((a, b) => a[1] - b[1]);
  getChart("chart-naqi-sub").setOption({
    animationDuration: 650,
    tooltip: { ...tooltipStyle(), trigger: "axis", axisPointer: { type: "shadow" } },
    grid: { left: 68, right: 32, top: 20, bottom: 28 },
    xAxis: { type: "value", max: Math.max(200, ...entries.map((e) => e[1])) * 1.12, splitLine: { lineStyle: { color: t.grid } }, axisLabel: { color: t.muted } },
    yAxis: { type: "category", data: entries.map((e) => e[0]), axisLabel: { color: t.text, fontSize: 12 } },
    series: [
      {
        type: "bar",
        barWidth: "56%",
        data: entries.map(([k, v]) => ({
          value: v,
          itemStyle: { color: k === res.dominant_pollutant ? col : (isLight() ? "#cbd5e1" : "#334155"), borderRadius: [0, 7, 7, 0] },
        })),
        label: { show: true, position: "right", color: t.text, fontWeight: 700 },
      },
    ],
  }, true);
}

/* ---------------- TAB 6: ML LAB & DRIFT ---------------- */
function loadMLLab() {
  state.mlLabLoaded = true;
  const d = state.benchmarks.daily || {};
  const clf = d.classification_h1 || {};
  const zs = (d.spatial_zero_shot_h1 || {}).overall || {};
  const ex = clf.exceedance_alerts || {};

  const kpis = [
    { label: "6-Class Bucket Acc.", val: clf.multiclass_accuracy_pct, anim: { decimals: 1, suffix: "%" }, sub: `±1 bucket: <b>${fmt(clf.within_1_bucket_acc_pct, 1)}%</b> • F1 ${fmt(clf.macro_f1, 3)}` },
    { label: "Poor+ Alert AUC", val: ex.poor_plus_ge_201?.roc_auc, anim: { decimals: 3 }, sub: `PR-AUC ${fmt(ex.poor_plus_ge_201?.pr_auc, 3)} • ${fmtInt(ex.poor_plus_ge_201?.positive_events)} events` },
    { label: "Severe Alert AUC", val: ex.severe_ge_401?.roc_auc, anim: { decimals: 3 }, sub: `Brier ${fmt(ex.severe_ge_401?.brier_score, 4)} • ${fmtInt(ex.severe_ge_401?.positive_events)} events` },
    { label: "Zero-Shot Cities", val: zs.mae, anim: { decimals: 2, suffix: " MAE" }, sub: `R²=${fmt(zs.r2, 3)} • +${fmt(zs.mae_skill_vs_pers_pct, 1)}% vs Pers` },
  ];
  document.getElementById("ml-kpis").innerHTML = kpis
    .map((k, i) => `<div class="card kpi-card"><div class="kpi-label">${k.label}</div><div class="kpi-value" id="ml-kpi-${i}">—</div><div class="kpi-sub">${k.sub}</div></div>`)
    .join("");
  kpis.forEach((k, i) => animateNumber(document.getElementById(`ml-kpi-${i}`), k.val, { ...k.anim, duration: 680 + i * 80 }));

  renderLeaderboard(state.currentHz);
  renderMLLabCharts();

  const cohort = (state.overview.eda || {}).yearly_matched_cohort_2022_2026 || [];
  document.getElementById("tbl-cohort").innerHTML =
    `<thead><tr><th>Year</th><th>Constant Cities</th><th>Mean AQI</th><th>Median AQI</th><th>Mean PM2.5</th><th>% Poor+ Days (≥201)</th></tr></thead><tbody>` +
    cohort.map((r) => `<tr><td><b>${r.year}</b></td><td>${r.cohort_cities}</td><td><b>${r.cohort_mean_aqi}</b></td><td>${r.cohort_median_aqi}</td><td>${r.cohort_mean_pm25}</td><td>${r.cohort_pct_poor_plus}%</td></tr>`).join("") +
    `</tbody>`;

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

function renderMLLabCharts() {
  const t = chartTheme();
  const d = state.benchmarks.daily || {};

  const ab = d.ablation_h1 || [];
  const abLabels = ["0. Persist.", "1. Lags", "2. +Chem/SI", "3. +Meteo", "4. +Diwali/Cal", "5. +Spatial", "6. +Clim/IDs"];
  getChart("chart-ablation").setOption({
    animationDuration: 750,
    tooltip: {
      ...tooltipStyle(),
      trigger: "axis",
      formatter: (ps) => {
        const r = ab[ps[0].dataIndex];
        return `<b>${r.stage}</b><br/>Features: ${r.n_features}<br/>Test MAE: <b>${r.test_mae}</b> • R²: ${r.test_r2}`;
      },
    },
    grid: { left: 56, right: 22, top: 30, bottom: 64 },
    xAxis: { type: "category", data: ab.map((a, i) => abLabels[i] || a.stage.slice(0, 14)), axisLabel: { color: t.text, rotate: 18, fontSize: 10.5 } },
    yAxis: { type: "value", name: "Test MAE", nameLocation: "middle", nameGap: 38, scale: true, nameTextStyle: { color: t.muted }, splitLine: { lineStyle: { color: t.grid } }, axisLabel: { color: t.muted } },
    series: [{ type: "line", smooth: 0.25, data: ab.map((a) => a.test_mae), lineStyle: { color: t.mint, width: 3 }, itemStyle: { color: t.mint }, symbolSize: 9, label: { show: true, position: "top", color: t.text, fontSize: 10.5 } }],
  }, true);

  const gs = (state.benchmarks.shap_global_h1 || []).slice(0, 18).reverse();
  getChart("chart-global-shap").setOption({
    animationDuration: 700,
    tooltip: { ...tooltipStyle(), trigger: "axis", axisPointer: { type: "shadow" } },
    grid: { left: 150, right: 24, top: 14, bottom: 44 },
    xAxis: { type: "value", name: "Mean |SHAP| (AQI points)", nameLocation: "middle", nameGap: 25, nameTextStyle: { color: t.muted }, splitLine: { lineStyle: { color: t.grid } }, axisLabel: { color: t.muted } },
    yAxis: { type: "category", data: gs.map((r) => r.feature), axisLabel: { color: t.text, fontSize: 10 } },
    series: [{ type: "bar", barWidth: "62%", data: gs.map((r) => r.mean_abs_shap), itemStyle: { color: t.iris, borderRadius: [0, 5, 5, 0] } }],
  }, true);

  const ashSlices = ((d.h1 || {}).slices || {}).by_airshed || [];
  getChart("chart-conformal").setOption({
    animationDuration: 700,
    tooltip: { ...tooltipStyle(), trigger: "axis", axisPointer: { type: "shadow" } },
    grid: { left: 100, right: 24, top: 26, bottom: 28 },
    xAxis: { type: "value", min: 55, max: 100, axisLabel: { color: t.muted, formatter: "{value}%" }, splitLine: { lineStyle: { color: t.grid } } },
    yAxis: { type: "category", data: ashSlices.map((a) => a.airshed), axisLabel: { color: t.text, fontSize: 10.5 } },
    series: [
      {
        type: "bar",
        barWidth: "62%",
        name: "Empirical 80% Coverage",
        data: ashSlices.map((a) => ({ value: a.cov80_pct, itemStyle: { color: Math.abs(a.cov80_pct - 80) <= 5 ? t.mint : t.amber, borderRadius: [0, 6, 6, 0] } })),
        markLine: { data: [{ xAxis: 80 }], lineStyle: { color: t.accent, type: "dashed", width: 2 }, label: { formatter: "Target 80%", color: t.accent } },
      },
    ],
  }, true);

  const drift = ((state.overview.eda || {}).drift_jan_nov_matched_months || []).slice().sort((a, b) => a.psi_2024_vs_2026 - b.psi_2024_vs_2026);
  getChart("chart-drift").setOption({
    animationDuration: 700,
    tooltip: {
      ...tooltipStyle(),
      trigger: "axis",
      axisPointer: { type: "shadow" },
      formatter: (ps) => {
        const r = drift[ps[0].dataIndex];
        return `<b>${r.feature}</b> [${r.drift_level}]<br/>2024: ${r.mean_2024_jan_nov} → 2026: ${r.mean_2026_jan_nov}<br/>PSI: <b>${r.psi_2024_vs_2026}</b> (KS=${r.ks_stat_2024_vs_2026})`;
      },
    },
    grid: { left: 96, right: 24, top: 20, bottom: 32 },
    xAxis: { type: "value", name: "PSI", nameLocation: "middle", nameGap: 20, nameTextStyle: { color: t.muted }, splitLine: { lineStyle: { color: t.grid } }, axisLabel: { color: t.muted } },
    yAxis: { type: "category", data: drift.map((r) => r.feature), axisLabel: { color: t.text, fontSize: 10.5 } },
    series: [
      {
        type: "bar",
        barWidth: "62%",
        data: drift.map((r) => ({
          value: r.psi_2024_vs_2026,
          itemStyle: { color: r.drift_level === "HIGH" ? t.coral : r.drift_level === "MODERATE" ? t.amber : t.mint, borderRadius: [0, 6, 6, 0] },
        })),
        markLine: { data: [{ xAxis: 0.1 }, { xAxis: 0.25 }], lineStyle: { color: t.dim, type: "dashed" } },
      },
    ],
  }, true);
}

function renderLeaderboard(hz) {
  const t = chartTheme();
  state.currentHz = hz;
  ["h1", "h3", "h7"].forEach((k) => document.getElementById(`btn-hz-${k}`).classList.toggle("active", k === hz));
  const block = (state.benchmarks.daily || {})[hz] || {};
  const models = block.models || {};
  const w = block.ensemble_weights || {};
  const names = [
    ["ensemble", "AQI Forecaster Ensemble (Optimal Blend)"],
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
          <td style="color:${(m.mae_skill_vs_pers_pct || 0) >= 0 ? t.mint : t.coral}">${m.mae_skill_vs_pers_pct !== undefined ? `${m.mae_skill_vs_pers_pct >= 0 ? "+" : ""}${fmt(m.mae_skill_vs_pers_pct, 1)}%` : "0.0%"}</td>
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
