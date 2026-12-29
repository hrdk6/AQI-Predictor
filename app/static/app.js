/* AQI Forecaster — Flat Cartographic Observatory Client
   Strictly solid colors (zero gradients), Daylight Atlas default + Station Night theme. */

const state = {
  overview: null,
  benchmarks: null,
  cities: [],
  charts: {},
  currentHz: "h1",
  selectedCity: "Delhi, Delhi",
  mapGeoLoaded: false,
  lastMapDate: "2026-11-09",
  lastMapData: null,
  lastForecast: null,
  lastHistory: null,
  lastHourly: null,
  lastSim: null,
  lastNaqi: null,
  forecastLoaded: false,
  hourlyLoaded: false,
  simLoaded: false,
  naqiLoaded: false,
  mlLabLoaded: false,
  showMissingCities: true,
  showCityLabels: true,
};

// Well-spaced regional hub cities labeled when "Show major city labels" is enabled
const HUB_LABEL_POS = {
  Delhi: "left",
  Srinagar: "right",
  Jaipur: "left",
  Lucknow: "top",
  Patna: "top",
  Guwahati: "top",
  Ahmedabad: "left",
  Bhopal: "bottom",
  Kolkata: "right",
  Mumbai: "left",
  Nagpur: "right",
  Bhubaneswar: "right",
  Hyderabad: "right",
  Bengaluru: "left",
  Chennai: "right",
  Thiruvananthapuram: "right",
};

// Statutory CPCB solid fill colors (charts, map markers, scale bands, borders)
const AQI_FILL = {
  Good: "#1f8a5b",
  Satisfactory: "#6fa332",
  Moderate: "#c99313",
  Poor: "#d46522",
  "Very Poor": "#c43737",
  Severe: "#7e1f3a",
};

// High-contrast text colors matching each CPCB band on light and dark surfaces
const AQI_TEXT = {
  light: {
    Good: "#166843",
    Satisfactory: "#426815",
    Moderate: "#7c5903",
    Poor: "#9e430d",
    "Very Poor": "#9b2323",
    Severe: "#6d1831",
  },
  dark: {
    Good: "#5cd199",
    Satisfactory: "#a7da65",
    Moderate: "#f0c24b",
    Poor: "#f59254",
    "Very Poor": "#f47777",
    Severe: "#ec7f9c",
  },
};

const AQI_BADGE_BG = {
  light: {
    Good: "#e6f4ed",
    Satisfactory: "#eef5e2",
    Moderate: "#fbf3da",
    Poor: "#fbeae0",
    "Very Poor": "#fae6e6",
    Severe: "#f6e4ea",
  },
  dark: {
    Good: "#142d22",
    Satisfactory: "#223015",
    Moderate: "#332810",
    Poor: "#352013",
    "Very Poor": "#351a1a",
    Severe: "#311620",
  },
};

const FONT_STACK = 'Schibsted Grotesk, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';

function isDark() {
  return document.documentElement.getAttribute("data-theme") === "dark";
}

function reducedMotion() {
  return Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
}

function aqiTextColor(category, fallback) {
  const mode = isDark() ? "dark" : "light";
  return AQI_TEXT[mode][category] || fallback || chartTheme().ink;
}

function aqiFillColor(category, fallback) {
  return AQI_FILL[category] || fallback || chartTheme().accent;
}

function chartTheme() {
  const dark = isDark();
  return {
    ink: dark ? "#e4eae8" : "#142322",
    muted: dark ? "#9eb0ad" : "#4b5c59",
    dim: dark ? "#7b8e8b" : "#667774",
    surface: dark ? "#182124" : "#ffffff",
    surfaceSubtle: dark ? "#1e282c" : "#e9ede8",
    grid: dark ? "#2b383c" : "#dde3de",
    axisLine: dark ? "#3e4f54" : "#bfc8c2",
    tooltipBg: dark ? "#1e282c" : "#ffffff",
    tooltipBorder: dark ? "#465a60" : "#9fb0a9",
    mapFill: dark ? "#223035" : "#e3e9e4",
    mapBorder: dark ? "#40545a" : "#99aba3",
    mapHover: dark ? "#2c3f46" : "#d0dcd6",
    accent: dark ? "#42b3ae" : "#0f6b6e",
    secondary: dark ? "#88a4c9" : "#3a5a78",
    good: dark ? "#4ec28c" : "#1f7a4f",
    warn: dark ? "#e6b44c" : "#b8820b",
    danger: dark ? "#f07575" : "#b83232",
    obsLine: dark ? "#dce4e2" : "#1e2f2e",
    bandFill: dark ? "rgba(66, 179, 174, 0.22)" : "rgba(15, 107, 110, 0.14)",
    baselineBar: dark ? "#4a5e64" : "#9aa8a2",
    mutedBar: dark ? "#3c4e54" : "#c5cec9",
  };
}

function tooltipStyle() {
  const t = chartTheme();
  return {
    backgroundColor: t.tooltipBg,
    borderColor: t.tooltipBorder,
    borderWidth: 1,
    padding: [9, 12],
    textStyle: { color: t.ink, fontSize: 12, fontFamily: FONT_STACK },
    extraCssText: "border-radius:4px;box-shadow:none;",
  };
}

function animCfg() {
  return reducedMotion()
    ? { animation: false }
    : { animationDuration: 360, animationEasing: "cubicOut" };
}

function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function fmtAirshed(name) {
  return String(name ?? "").replaceAll("_", " ");
}

function fmt(v, d = 1) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "—";
  return Number(v).toFixed(d);
}

function fmtInt(v) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "—";
  return Math.round(Number(v)).toLocaleString("en-IN");
}

function showError(message) {
  const box = document.getElementById("global-error");
  if (!box) return;
  box.textContent = message;
  box.hidden = false;
}

function clearError() {
  const box = document.getElementById("global-error");
  if (!box) return;
  box.hidden = true;
  box.textContent = "";
}

function bucketBadge(name) {
  const mode = isDark() ? "dark" : "light";
  const dot = AQI_FILL[name] || chartTheme().dim;
  const fg = AQI_TEXT[mode][name] || chartTheme().ink;
  const bg = AQI_BADGE_BG[mode][name] || chartTheme().surfaceSubtle;
  const label = name || "Unavailable";
  return `<span class="badge" style="background:${bg};color:${fg};border:1px solid ${dot};"><span class="badge-dot" style="background:${dot};"></span>${esc(label)}</span>`;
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

function syncThemeToggleUI(theme) {
  const dark = theme === "dark";
  document.getElementById("theme-icon-moon").style.display = dark ? "none" : "block";
  document.getElementById("theme-icon-sun").style.display = dark ? "block" : "none";
  document.getElementById("theme-label").textContent = dark ? "Light" : "Dark";
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  try { localStorage.setItem("aqi_forecaster_theme", theme); } catch (_) {}
  syncThemeToggleUI(theme);

  if (state.overview) {
    renderOverviewSideTables();
    if (state.lastMapData) renderMapAndDonut(state.lastMapData);
    if (state.lastForecast && state.lastHistory) renderForecastViews(state.lastForecast, state.lastHistory);
    if (state.lastHourly) renderHourlyViews(state.lastHourly);
    if (state.lastSim) renderSimViews(state.lastSim);
    if (state.lastNaqi) renderNaqiViews(state.lastNaqi);
    if (state.mlLabLoaded) {
      renderLeaderboard(state.currentHz);
      renderMLLabCharts();
    }
  }
}

async function apiGet(url) {
  const r = await fetch(url);
  if (!r.ok) {
    const body = await r.text();
    throw new Error(`Request failed (${r.status}) for ${url}. ${body.slice(0, 160)}`);
  }
  return r.json();
}

async function apiPost(url, body) {
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) {
    const text = await r.text();
    throw new Error(`Request failed (${r.status}) for ${url}. ${text.slice(0, 160)}`);
  }
  return r.json();
}

function switchTab(tab) {
  clearError();
  document.querySelectorAll(".nav-btn").forEach((b) => {
    const active = b.dataset.tab === tab;
    b.classList.toggle("active", active);
    b.setAttribute("aria-current", active ? "page" : "false");
  });
  document.querySelectorAll(".tab-panel").forEach((p) => {
    p.classList.toggle("active", p.id === `tab-${tab}`);
  });
  setTimeout(resizeAllCharts, 40);

  if (tab === "forecast" && !state.forecastLoaded) loadForecastStudio();
  if (tab === "hourly" && !state.hourlyLoaded) loadHourlyTab();
  if (tab === "simulate" && !state.simLoaded) runSimulation();
  if (tab === "naqi" && !state.naqiLoaded) runNAQICalc();
  if (tab === "mllab" && !state.mlLabLoaded) loadMLLab();
}

function jumpToCity(cityKey) {
  const meta = state.cities.find((c) => c.city_key === cityKey);
  if (meta && !meta.has_2026_features) {
    const lastSeen = meta.last_recorded_date ? ` (last reading ${meta.last_recorded_date})` : "";
    showError(`${meta.display_name}, ${meta.state} has historical data only${lastSeen} and is not in the 2026 forecast set. Select any of the 311 forecastable cities on the map or in the directory below.`);
    return;
  }
  state.selectedCity = cityKey;
  ["fc-city", "sim-city", "hr-city"].forEach((id) => {
    const sel = document.getElementById(id);
    if (sel && [...sel.options].some((o) => o.value === cityKey)) sel.value = cityKey;
  });
  state.forecastLoaded = false;
  switchTab("forecast");
}

function bindRowActivation(container) {
  container.querySelectorAll("tr.clickable").forEach((tr) => {
    const open = () => jumpToCity(tr.dataset.ck);
    tr.addEventListener("click", open);
    tr.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        open();
      }
    });
  });
}

/* ---------------- INIT ---------------- */
async function init() {
  const initialTheme = document.documentElement.getAttribute("data-theme") || "light";
  syncThemeToggleUI(initialTheme);

  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });
  document.getElementById("brand-home").addEventListener("click", () => switchTab("overview"));
  document.getElementById("theme-toggle").addEventListener("click", () => applyTheme(isDark() ? "light" : "dark"));
  document.querySelectorAll(".city-link").forEach((btn) => {
    btn.addEventListener("click", () => jumpToCity(btn.dataset.jump));
  });

  try {
    const [overview, citiesRes, benchmarks] = await Promise.all([
      apiGet("/api/overview"),
      apiGet("/api/cities"),
      apiGet("/api/benchmarks"),
    ]);
    state.overview = overview;
    state.cities = citiesRes.cities || [];
    state.benchmarks = benchmarks;

    if (overview.latest_date) {
      const statusEl = document.getElementById("header-data-status");
      if (statusEl) statusEl.textContent = `CPCB data through ${overview.latest_date}`;
      ["map-date", "fc-date", "sim-date"].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.max = overview.latest_date;
      });
    }

    populateCitySelectors();
    populateCityDirectoryFilters();
    renderOverviewKPIs();
    renderOverviewSideTables();
    await ensureIndiaGeo();
    await loadMapSnapshot(document.getElementById("map-date").value);
    bindEvents();
  } catch (err) {
    showError(`Unable to load initial data from the API. Check that the backend server is running and reload the page. Details: ${err.message}`);
  }
}

function populateCitySelectors() {
  const sorted = [...state.cities].sort((a, b) => a.display_name.localeCompare(b.display_name));
  const optsAll = sorted
    .filter((c) => c.has_2026_features)
    .map((c) => `<option value="${esc(c.city_key)}">${esc(c.display_name)}, ${esc(c.state)} (${esc(c.latest_aqi ?? "—")})</option>`)
    .join("");
  document.getElementById("fc-city").innerHTML = optsAll;
  document.getElementById("sim-city").innerHTML = optsAll;
  if (sorted.some((c) => c.city_key === "Delhi, Delhi")) {
    document.getElementById("fc-city").value = "Delhi, Delhi";
    document.getElementById("sim-city").value = "Delhi, Delhi";
  }

  const hrOpts = sorted
    .filter((c) => c.has_hourly_model)
    .map((c) => `<option value="${esc(c.city_key)}">${esc(c.display_name)}, ${esc(c.state)}</option>`)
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
    showError("India map boundaries failed to load. City points will still appear once reloaded.");
  }
}

/* ---------------- TAB 1: NATIONAL MAP ---------------- */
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
    { label: "Verified city-days", val: fmtInt(ps.rows), sub: `${ps.date_min || ""} to ${ps.date_max || ""}` },
    { label: "Monitoring coverage", val: `${fmtInt(geo.total_aqi_cities)} cities`, sub: `${fmtInt(geo.total_stations_raw)} stations in ${fmtInt(geo.total_states)} states` },
    { label: "Hourly observations", val: `${fmt((hs.total_valid_hourly_readings || 0) / 1e6, 1)}M`, sub: `${hs.date_min || ""} to ${hs.date_max || ""}` },
    { label: "2026 test MAE (t+1d)", val: fmt(h1.mae, 2), sub: `Persistence ${fmt(h1p.mae, 2)} (<span class="up">+${fmt(h1.mae_skill_vs_pers_pct, 1)}%</span>)` },
    { label: "Conformal 80% coverage", val: `${fmt(conf.calibrated_coverage_pct, 1)}%`, sub: `Mean half-width ±${fmt((conf.mean_interval_width || 0) / 2, 1)} AQI` },
    { label: "CPCB NAQI correlation", val: `r = ${fmt(rec.pearson_r, 3)}`, sub: `${fmt((rec.within_1_bucket_acc || 0) * 100, 1)}% within ±1 band` },
  ];

  document.getElementById("overview-kpis").innerHTML = kpis
    .map(
      (k) => `<div class="metric-cell">
        <div class="metric-label">${esc(k.label)}</div>
        <div class="metric-value">${esc(k.val)}</div>
        <div class="metric-sub">${k.sub}</div>
      </div>`
    )
    .join("");
}

async function loadMapSnapshot(dateStr) {
  clearError();
  state.lastMapDate = dateStr;
  document.getElementById("map-status").textContent = "Loading station snapshot…";
  try {
    const snap = await apiGet(`/api/map${dateStr ? `?date=${encodeURIComponent(dateStr)}` : ""}`);
    state.lastMapData = snap;
    renderMapAndDonut(snap);
  } catch (err) {
    document.getElementById("map-status").textContent = "Snapshot unavailable for selected date.";
    showError(`Could not load map snapshot for ${dateStr || "latest date"}. Choose another date between 2017-01-01 and ${state.overview?.latest_date || "2026-11-30"}.`);
  }
}

function renderMapAndDonut(snap) {
  const t = chartTheme();
  const missingList = snap.missing_forecast_cities || [];
  const totalForecast = snap.n_forecast_cities || state.cities.filter((c) => c.has_2026_features).length;
  const peakText = snap.national_max ? `Peak: ${snap.national_max.name} (${snap.national_max.aqi})` : "No peak recorded";
  document.getElementById("map-status").textContent =
    `${snap.date}: ${snap.n_cities} reporting, ${missingList.length} forecastable not reporting (${totalForecast} forecast cities). Mean AQI ${fmt(snap.national_mean_aqi, 1)}. ${peakText}`;

  const missingLbl = document.getElementById("label-missing-cities");
  if (missingLbl) {
    missingLbl.textContent = `Show ${missingList.length} non-reporting forecast cities`;
  }

  const m = snap.national_mean_aqi || 0;
  const cat = m <= 50 ? "Good" : m <= 100 ? "Satisfactory" : m <= 200 ? "Moderate" : m <= 300 ? "Poor" : m <= 400 ? "Very Poor" : "Severe";
  const pill = document.getElementById("map-summary-pill");
  const mode = isDark() ? "dark" : "light";
  pill.className = "badge";
  pill.style.cssText = `background:${AQI_BADGE_BG[mode][cat]};color:${AQI_TEXT[mode][cat]};border:1px solid ${AQI_FILL[cat]};`;
  pill.textContent = `National mean ${fmt(m, 0)} (${cat})`;

  document.getElementById("bucket-donut-sub").textContent = `${snap.date} across ${snap.n_cities} reporting cities`;

  const mapCh = getChart("chart-india-map");
  const markerEdge = isDark() ? "#111719" : "#ffffff";
  const dataPts = snap.points.map((p) => {
    const c = aqiFillColor(p.category, p.color);
    const hubPos = HUB_LABEL_POS[p.name];
    const showLbl = state.showCityLabels && Boolean(hubPos);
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
      has_2026_features: p.has_2026_features !== false,
      is_missing: false,
      itemStyle: { color: c, borderColor: markerEdge, borderWidth: 0.9, opacity: 0.92 },
      label: showLbl
        ? {
            show: true,
            position: hubPos,
            distance: 5,
            formatter: p.name,
            color: t.ink,
            fontSize: 10.5,
            fontWeight: 600,
            fontFamily: FONT_STACK,
            textBorderColor: t.surface,
            textBorderWidth: 2.5,
          }
        : { show: false },
    };
  });

  // Forecastable cities that did not report within 3 days of the snapshot date
  const missingPts = state.showMissingCities
    ? missingList.map((p) => ({
        name: p.name,
        value: [p.lon, p.lat, 0],
        city_key: p.city_key,
        state: p.state,
        airshed: p.airshed,
        last_date: p.last_date,
        last_aqi: p.last_aqi,
        has_2026_features: true,
        is_missing: true,
        itemStyle: {
          color: "transparent",
          borderColor: t.muted,
          borderWidth: 1.5,
          borderType: "dashed",
        },
        label: state.showCityLabels && HUB_LABEL_POS[p.name]
          ? {
              show: true,
              position: HUB_LABEL_POS[p.name],
              distance: 5,
              formatter: p.name,
              color: t.muted,
              fontSize: 10,
              fontWeight: 500,
              fontFamily: FONT_STACK,
              textBorderColor: t.surface,
              textBorderWidth: 2.5,
            }
          : { show: false },
      }))
    : [];

  // Single crisp ring around the #1 peak city (avoids messy overlapping rings in Delhi NCR)
  const peakPoint = [...dataPts].sort((a, b) => b.value[2] - a.value[2]).slice(0, 1).map((p) => ({
    name: p.name,
    value: p.value,
    itemStyle: { color: "transparent", borderColor: t.ink, borderWidth: 2 },
    label: { show: false },
  }));

  mapCh.setOption(
    {
      ...animCfg(),
      tooltip: {
        ...tooltipStyle(),
        trigger: "item",
        formatter: (params) => {
          const d = params.data;
          if (!d || !d.city_key) return esc(params.name);
          if (d.is_missing) {
            return `<div style="font-weight:700;font-size:13px;margin-bottom:3px;">${esc(d.name)} <span style="color:${t.muted};font-weight:400;">${esc(d.state)}</span></div>
              <div style="color:${t.muted};">No reading within 3 days of ${esc(snap.date)}</div>
              <div style="color:${t.muted};">Last recorded: <strong style="color:${t.ink};">${esc(d.last_date || "—")}</strong>${d.last_aqi !== null && d.last_aqi !== undefined ? ` (AQI ${fmt(d.last_aqi, 0)})` : ""}</div>
              <div style="color:${t.muted};">${esc(fmtAirshed(d.airshed))}</div>
              <div style="color:${t.accent};margin-top:5px;font-weight:600;">Select to open 2026 forecast</div>`;
          }
          const textCol = aqiTextColor(d.category);
          const fcHint = d.has_2026_features
            ? `<div style="color:${t.accent};margin-top:5px;font-weight:600;">Select to open forecast</div>`
            : `<div style="color:${t.dim};margin-top:5px;">Historical record only (no 2026 forecast)</div>`;
          return `<div style="font-weight:700;font-size:13px;margin-bottom:3px;">${esc(d.name)} <span style="color:${t.muted};font-weight:400;">${esc(d.state)}</span></div>
            <div>AQI <strong style="color:${textCol};font-size:14px;">${esc(d.value[2])}</strong> (${esc(d.category)})</div>
            <div style="color:${t.muted};margin-top:2px;">Dominant: <strong style="color:${t.ink};">${esc(d.dominant || "—")}</strong>, ${esc(fmtAirshed(d.airshed))}</div>
            <div style="color:${t.muted};">PM2.5 ${fmt(d.pm25, 1)} µg/m³, PM10 ${fmt(d.pm10, 1)} µg/m³</div>
            <div style="color:${t.muted};">Wind ${fmt(d.wind_speed, 1)} m/s</div>
            ${fcHint}`;
        },
      },
      geo: state.mapGeoLoaded
        ? {
            map: "india",
            roam: true,
            layoutCenter: ["50%", "50%"],
            layoutSize: "96%",
            itemStyle: { areaColor: t.mapFill, borderColor: t.mapBorder, borderWidth: 0.9 },
            emphasis: { itemStyle: { areaColor: t.mapHover }, label: { show: false } },
          }
        : undefined,
      series: [
        {
          name: "Non-reporting forecast cities",
          type: "scatter",
          coordinateSystem: state.mapGeoLoaded ? "geo" : undefined,
          data: missingPts,
          symbolSize: 7.5,
          emphasis: { scale: 1.45 },
          labelLayout: { hideOverlap: true },
          zlevel: 1,
        },
        {
          name: "CPCB cities",
          type: "scatter",
          coordinateSystem: state.mapGeoLoaded ? "geo" : undefined,
          data: dataPts,
          symbolSize: (val) => Math.max(6.5, Math.min(18, 4.5 + (val[2] || 0) / 30)),
          encode: { value: 2 },
          emphasis: { scale: 1.4 },
          labelLayout: { hideOverlap: true },
          zlevel: 2,
        },
        {
          name: "National peak",
          type: "scatter",
          coordinateSystem: state.mapGeoLoaded ? "geo" : undefined,
          data: peakPoint,
          symbolSize: (val) => Math.max(15, Math.min(26, 12 + (val[2] || 0) / 30)),
          silent: true,
          zlevel: 3,
        },
      ],
    },
    true
  );
  mapCh.off("click");
  mapCh.on("click", (params) => {
    if (params.data && params.data.city_key) jumpToCity(params.data.city_key);
  });

  renderCityDirectory();

  // Category Donut
  const donutCh = getChart("chart-bucket-donut");
  const dData = Object.entries(snap.bucket_counts || {})
    .filter(([, v]) => v > 0)
    .map(([k, v]) => ({
      name: k,
      value: v,
      itemStyle: { color: aqiFillColor(k), borderColor: t.surface, borderWidth: 2 },
    }));

  donutCh.setOption(
    {
      ...animCfg(),
      tooltip: {
        ...tooltipStyle(),
        trigger: "item",
        formatter: (p) => `<strong>${esc(p.name)}</strong>: ${fmtInt(p.value)} cities (${fmt(p.percent, 1)}%)`,
      },
      legend: {
        right: 8,
        top: "center",
        orient: "vertical",
        itemWidth: 10,
        itemHeight: 10,
        itemGap: 9,
        textStyle: { color: t.muted, fontSize: 12, fontFamily: FONT_STACK },
      },
      series: [
        {
          type: "pie",
          radius: ["54%", "80%"],
          center: ["36%", "50%"],
          avoidLabelOverlap: false,
          label: { show: false },
          emphasis: { scale: true, scaleSize: 4 },
          data: dData,
        },
      ],
    },
    true
  );
}

function renderOverviewSideTables() {
  const t = chartTheme();
  const eda = state.overview.eda || {};
  const air = (eda.airshed_stats_2024_2026 || []).slice().reverse();

  getChart("chart-airshed-bar").setOption(
    {
      ...animCfg(),
      tooltip: { ...tooltipStyle(), trigger: "axis", axisPointer: { type: "shadow" } },
      grid: { left: 10, right: 20, top: 8, bottom: 24, containLabel: true },
      xAxis: {
        type: "value",
        axisLabel: { color: t.muted, fontSize: 11, fontFamily: FONT_STACK },
        splitLine: { lineStyle: { color: t.grid } },
      },
      yAxis: {
        type: "category",
        data: air.map((a) => fmtAirshed(a.airshed)),
        axisLine: { lineStyle: { color: t.axisLine } },
        axisTick: { show: false },
        axisLabel: { color: t.ink, fontSize: 11.5, fontFamily: FONT_STACK },
      },
      series: [
        {
          type: "bar",
          barWidth: "60%",
          data: air.map((a) => ({
            value: a.mean_aqi,
            itemStyle: {
              color: a.mean_aqi >= 150 ? AQI_FILL["Very Poor"] : a.mean_aqi >= 100 ? AQI_FILL.Poor : t.accent,
              borderRadius: [0, 3, 3, 0],
            },
          })),
        },
      ],
    },
    true
  );

  const makeTable = (elId, rows) => {
    const html =
      `<thead><tr>
        <th>#</th>
        <th>City</th>
        <th>Air-shed</th>
        <th class="num">Mean AQI</th>
        <th class="num">P95</th>
        <th class="num">PM2.5</th>
      </tr></thead><tbody>` +
      rows
        .map(
          (r, i) => `<tr class="clickable" tabindex="0" data-ck="${esc(r.city_key)}">
            <td style="color:${t.dim}">${i + 1}</td>
            <td><strong>${esc(r.display_name)}</strong><span class="city-state">${esc(r.state)}</span></td>
            <td>${esc(fmtAirshed(r.airshed))}</td>
            <td class="num"><strong>${fmt(r.mean_aqi, 1)}</strong></td>
            <td class="num">${fmt(r.p95_aqi, 0)}</td>
            <td class="num">${fmt(r.mean_pm25, 1)}</td>
          </tr>`
        )
        .join("") +
      `</tbody>`;
    const tbl = document.getElementById(elId);
    tbl.innerHTML = html;
    bindRowActivation(tbl);
  };

  makeTable("tbl-hotspots", (eda.top_15_polluted_cities || []).slice(0, 12));
  makeTable("tbl-cleanest", (eda.top_15_cleanest_cities || []).slice(0, 12));
}

function populateCityDirectoryFilters() {
  const airsheds = [...new Set(state.cities.map((c) => c.airshed).filter(Boolean))].sort();
  const sel = document.getElementById("dir-airshed");
  if (!sel) return;
  sel.innerHTML =
    `<option value="">All air-sheds</option>` +
    airsheds.map((a) => `<option value="${esc(a)}">${esc(fmtAirshed(a))}</option>`).join("");
}

function renderCityDirectory() {
  const tbl = document.getElementById("tbl-city-directory");
  const titleEl = document.getElementById("dir-title");
  const countEl = document.getElementById("dir-count");
  const statusSel = document.getElementById("dir-status");
  if (!tbl || !statusSel) return;

  const snap = state.lastMapData;
  const reportingMap = new Map((snap?.points || []).map((p) => [p.city_key, p]));
  const missingMap = new Map((snap?.missing_forecast_cities || []).map((p) => [p.city_key, p]));

  const nForecast = state.cities.filter((c) => c.has_2026_features).length;
  const nReportingFc = state.cities.filter((c) => c.has_2026_features && reportingMap.has(c.city_key)).length;
  const nMissingFc = state.cities.filter((c) => c.has_2026_features && !reportingMap.has(c.city_key)).length;
  const nHistOnly = state.cities.filter((c) => !c.has_2026_features).length;

  if (titleEl) titleEl.textContent = `All forecast cities (${nForecast})`;

  const currentStatus = statusSel.value || "forecast";
  const optMap = {
    forecast: `Forecast cities (${nForecast})`,
    reporting: `Reporting on ${snap?.date || "date"} (${nReportingFc})`,
    missing: `Not reporting on ${snap?.date || "date"} (${nMissingFc})`,
    historical: `Historical only, no 2026 forecast (${nHistOnly})`,
    all: `All CPCB cities (${state.cities.length})`,
  };
  [...statusSel.options].forEach((o) => {
    if (optMap[o.value]) o.textContent = optMap[o.value];
  });
  statusSel.value = currentStatus;

  const query = (document.getElementById("dir-search")?.value || "").trim().toLowerCase();
  const airshedFilter = document.getElementById("dir-airshed")?.value || "";

  let rows = [...state.cities];
  if (currentStatus === "forecast") rows = rows.filter((c) => c.has_2026_features);
  if (currentStatus === "reporting") rows = rows.filter((c) => c.has_2026_features && reportingMap.has(c.city_key));
  if (currentStatus === "missing") rows = rows.filter((c) => c.has_2026_features && !reportingMap.has(c.city_key));
  if (currentStatus === "historical") rows = rows.filter((c) => !c.has_2026_features);
  if (airshedFilter) rows = rows.filter((c) => c.airshed === airshedFilter);
  if (query) {
    rows = rows.filter((c) =>
      `${c.display_name} ${c.state} ${fmtAirshed(c.airshed)}`.toLowerCase().includes(query)
    );
  }

  rows.sort((a, b) => a.display_name.localeCompare(b.display_name) || a.state.localeCompare(b.state));
  if (countEl) countEl.textContent = `Showing ${rows.length} of ${state.cities.length} cities`;

  const snapLabel = snap?.date || "snapshot";
  const bodyHtml = rows.length
    ? rows
        .map((c) => {
          const rep = reportingMap.get(c.city_key);
          const miss = missingMap.get(c.city_key);
          let statusHtml = "";
          let aqiVal = null;
          let lastDate = c.last_recorded_date || c.latest_date || "—";

          if (!c.has_2026_features) {
            statusHtml = `<span class="badge badge-neutral">Historical only</span>`;
            aqiVal = c.last_recorded_aqi ?? c.latest_aqi;
          } else if (rep) {
            statusHtml = bucketBadge(rep.category);
            aqiVal = rep.aqi;
            lastDate = rep.date;
          } else {
            statusHtml = `<span class="badge badge-neutral">Not reporting</span>`;
            aqiVal = miss?.last_aqi ?? c.last_recorded_aqi ?? c.latest_aqi;
            lastDate = miss?.last_date ?? lastDate;
          }

          const rowCls = c.has_2026_features ? "clickable" : "row-muted";
          const attrs = c.has_2026_features ? ` tabindex="0" data-ck="${esc(c.city_key)}"` : "";
          return `<tr class="${rowCls}"${attrs}>
            <td><strong>${esc(c.display_name)}</strong></td>
            <td>${esc(c.state)}</td>
            <td>${esc(fmtAirshed(c.airshed))}</td>
            <td>${statusHtml}</td>
            <td class="num">${aqiVal !== null && aqiVal !== undefined ? `<strong>${fmt(aqiVal, 0)}</strong>` : "—"}</td>
            <td class="num">${esc(lastDate)}</td>
            <td class="num">${fmtInt(c.total_stations)}</td>
          </tr>`;
        })
        .join("")
    : `<tr><td colspan="7" style="color:${chartTheme().muted};padding:14px 10px;">No cities match this search and filter. Clear the search box or switch status filter to see all cities.</td></tr>`;

  tbl.innerHTML =
    `<thead><tr>
      <th>City</th>
      <th>State</th>
      <th>Air-shed</th>
      <th>Status (${esc(snapLabel)})</th>
      <th class="num">AQI</th>
      <th class="num">Last recorded</th>
      <th class="num">Stations</th>
    </tr></thead><tbody>${bodyHtml}</tbody>`;
  bindRowActivation(tbl);
}

/* ---------------- TAB 2: FORECAST STUDIO ---------------- */
async function loadForecastStudio() {
  clearError();
  const ck = document.getElementById("fc-city").value || state.selectedCity;
  state.selectedCity = ck;
  const dateVal = document.getElementById("fc-date").value;
  document.getElementById("fc-hero-strip").innerHTML = `<div class="skeleton"></div>`.repeat(4);

  try {
    const [fc, hist] = await Promise.all([
      apiGet(`/api/city/${encodeURIComponent(ck)}/forecast${dateVal ? `?date=${encodeURIComponent(dateVal)}` : ""}`),
      apiGet(`/api/city/${encodeURIComponent(ck)}/history?days=365`),
    ]);
    state.forecastLoaded = true;
    state.lastForecast = fc;
    state.lastHistory = hist;
    if (!dateVal) document.getElementById("fc-date").value = fc.anchor_date;
    renderForecastViews(fc, hist);
  } catch (err) {
    document.getElementById("fc-hero-strip").innerHTML = "";
    showError(`Could not load forecast for ${ck}. Verify the city has 2026 observations and try a different anchor date.`);
  }
}

function renderForecastViews(fc, hist) {
  const t = chartTheme();
  const aFill = aqiFillColor(fc.anchor_category, fc.anchor_color);
  const aText = aqiTextColor(fc.anchor_category, fc.anchor_color);

  const anchorCard = `<article class="hz-card" style="--hz-color:${aFill}">
      <div class="hz-label">Observed anchor, ${esc(fc.anchor_date)}</div>
      <div class="hz-value" style="color:${aText}">${fmt(fc.anchor_aqi, 0)}</div>
      <div>${bucketBadge(fc.anchor_category)}</div>
      <div class="hz-meta">Dominant pollutant: <strong>${esc(fc.dominant_pollutant || "—")}</strong></div>
      <div class="hz-meta">${esc(fc.display_name)}, ${esc(fc.state)} (${esc(fmtAirshed(fc.airshed))})</div>
    </article>`;

  const hzCards = fc.forecasts
    .map((f) => {
      const fill = aqiFillColor(f.category, f.color);
      const txt = aqiTextColor(f.category, f.color);
      const actualLine =
        f.actual_aqi !== null && f.actual_aqi !== undefined
          ? `<div class="hz-meta">Actual <strong>${fmt(f.actual_aqi, 0)}</strong>, error <strong>${fmt(f.abs_error, 1)}</strong></div>`
          : `<div class="hz-meta">Out-of-sample forward forecast</div>`;
      return `<article class="hz-card" style="--hz-color:${fill}">
        <div class="hz-label">t+${f.horizon_days}d forecast, ${esc(f.target_date)}</div>
        <div class="hz-value" style="color:${txt}">${fmt(f.ensemble_aqi, 0)}</div>
        <div>${bucketBadge(f.category)}</div>
        <div class="hz-meta">80% band: <strong>${fmt(f.conformal_lo80, 0)} to ${fmt(f.conformal_hi80, 0)}</strong></div>
        ${actualLine}
        <div class="hz-votes">
          <span>LightGBM <strong>${fmt(f.models.lightgbm, 0)}</strong></span>
          <span>XGBoost <strong>${fmt(f.models.xgboost, 0)}</strong></span>
          <span>CatBoost <strong>${fmt(f.models.catboost, 0)}</strong></span>
          <span>VayuNet <strong>${fmt(f.models.vayunet_dl, 0)}</strong></span>
        </div>
      </article>`;
    })
    .join("");

  document.getElementById("fc-hero-strip").innerHTML = anchorCard + hzCards;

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

  getChart("chart-fc-fan").setOption(
    {
      ...animCfg(),
      tooltip: { ...tooltipStyle(), trigger: "axis" },
      legend: { top: 0, textStyle: { color: t.muted, fontSize: 11.5, fontFamily: FONT_STACK }, itemWidth: 14, itemHeight: 8 },
      grid: { left: 52, right: 18, top: 44, bottom: 30 },
      xAxis: {
        type: "category",
        data: xDates,
        axisLine: { lineStyle: { color: t.axisLine } },
        axisLabel: { color: t.muted, fontSize: 11, fontFamily: FONT_STACK },
      },
      yAxis: {
        type: "value",
        name: "AQI",
        nameLocation: "middle",
        nameGap: 36,
        nameTextStyle: { color: t.muted, fontSize: 11.5, fontFamily: FONT_STACK },
        splitLine: { lineStyle: { color: t.grid } },
        axisLabel: { color: t.muted, fontSize: 11, fontFamily: FONT_STACK },
      },
      series: [
        { name: "Observed AQI", type: "line", data: obsLine, smooth: 0.18, lineStyle: { color: t.obsLine, width: 2 }, itemStyle: { color: t.obsLine }, symbolSize: 4 },
        { name: "Conformal low", type: "line", stack: "conf", data: loBand, connectNulls: true, lineStyle: { opacity: 0 }, symbol: "none", silent: true, tooltip: { show: false } },
        { name: "80% conformal band", type: "line", stack: "conf", data: bandSpan, connectNulls: true, lineStyle: { opacity: 0 }, areaStyle: { color: t.bandFill }, symbol: "none" },
        { name: "Ensemble forecast", type: "line", data: ensLine, connectNulls: true, lineStyle: { color: t.accent, width: 2.5, type: "dashed" }, itemStyle: { color: t.accent }, symbolSize: 8 },
        { name: "Actual future", type: "scatter", data: actualFuture, itemStyle: { color: t.good, borderColor: t.surface, borderWidth: 1.5 }, symbolSize: 10 },
      ],
    },
    true
  );

  // Local TreeSHAP
  document.getElementById("fc-shap-sub").textContent = `Base ${fmt(fc.shap_base_value, 1)} to LightGBM t+1d prediction ${fmt(fc.forecasts[0].models.lightgbm, 1)} AQI`;
  const sh = [...fc.shap_drivers_h1].reverse();
  getChart("chart-fc-shap").setOption(
    {
      ...animCfg(),
      tooltip: {
        ...tooltipStyle(),
        trigger: "axis",
        axisPointer: { type: "shadow" },
        formatter: (ps) => {
          const d = sh[ps[0].dataIndex];
          const col = d.shap_impact >= 0 ? t.danger : t.good;
          return `<strong>${esc(d.feature)}</strong> = ${esc(d.value)}<br/>SHAP impact: <strong style="color:${col}">${d.shap_impact >= 0 ? "+" : ""}${d.shap_impact} AQI</strong>`;
        },
      },
      grid: { left: 10, right: 20, top: 10, bottom: 42, containLabel: true },
      xAxis: {
        type: "value",
        name: "AQI change",
        nameLocation: "middle",
        nameGap: 25,
        nameTextStyle: { color: t.muted, fontSize: 11.5, fontFamily: FONT_STACK },
        splitLine: { lineStyle: { color: t.grid } },
        axisLabel: { color: t.muted, fontSize: 11, fontFamily: FONT_STACK },
      },
      yAxis: {
        type: "category",
        data: sh.map((d) => d.feature),
        axisLine: { lineStyle: { color: t.axisLine } },
        axisTick: { show: false },
        axisLabel: { color: t.ink, fontSize: 11, fontFamily: FONT_STACK },
      },
      series: [
        {
          type: "bar",
          barWidth: "60%",
          data: sh.map((d) => ({
            value: d.shap_impact,
            itemStyle: { color: d.shap_impact >= 0 ? t.danger : t.good, borderRadius: 2 },
          })),
        },
      ],
    },
    true
  );

  // Alerts & category probability bars
  const al = fc.exceedance_alerts_h1;
  document.getElementById("fc-alerts").innerHTML = [
    ["Poor or worse (≥201)", al.poor_plus_ge_201_pct, "Poor"],
    ["Very poor or worse (≥301)", al.very_poor_plus_ge_301_pct, "Very Poor"],
    ["Severe episode (≥401)", al.severe_ge_401_pct, "Severe"],
  ]
    .map(
      ([lbl, val, cat]) => `<div class="meter-row">
        <div class="meter-head"><span>${esc(lbl)}</span><strong style="color:${aqiTextColor(cat)}">${fmt(val, 1)}%</strong></div>
        <div class="meter-track"><div class="meter-fill" style="width:${Math.min(100, val || 0)}%;background:${AQI_FILL[cat]}"></div></div>
      </div>`
    )
    .join("");

  getChart("chart-fc-probs").setOption(
    {
      ...animCfg(),
      tooltip: {
        ...tooltipStyle(),
        trigger: "axis",
        formatter: (ps) => `<strong>${esc(ps[0].name)}</strong>: ${fmt(ps[0].value, 1)}%`,
      },
      grid: { left: 42, right: 12, top: 14, bottom: 26 },
      xAxis: {
        type: "category",
        data: fc.bucket_probabilities_h1.map((b) => b.bucket),
        axisLine: { lineStyle: { color: t.axisLine } },
        axisTick: { show: false },
        axisLabel: { color: t.muted, fontSize: 11, fontFamily: FONT_STACK },
      },
      yAxis: {
        type: "value",
        max: 100,
        axisLabel: { color: t.muted, fontSize: 11, formatter: "{value}%", fontFamily: FONT_STACK },
        splitLine: { lineStyle: { color: t.grid } },
      },
      series: [
        {
          type: "bar",
          barWidth: "56%",
          data: fc.bucket_probabilities_h1.map((b) => ({
            value: b.prob_pct,
            itemStyle: { color: aqiFillColor(b.bucket, b.color), borderRadius: [3, 3, 0, 0] },
          })),
        },
      ],
    },
    true
  );

  // Anchor-day readings
  const s = fc.snapshot;
  const chips = [
    ["PM2.5", s.pm25, "µg/m³"], ["PM10", s.pm10, "µg/m³"], ["NO₂", s.no2, "µg/m³"], ["SO₂", s.so2, "µg/m³"],
    ["CO", s.co, "mg/m³"], ["Ozone", s.o3, "µg/m³"], ["NH₃", s.nh3, "µg/m³"], ["Temperature", s.temp_c, "°C"],
    ["Humidity", s.rh, "%"], ["Wind speed", s.wind_speed, "m/s"], ["Rainfall", s.rain_mm, "mm"], ["Neighbor AQI", s.nbr_aqi_idw, "IDW"],
    ["Upwind AQI", s.upwind_aqi, "AQI"], ["Stagnation", s.stagnation_index, "idx"],
  ];
  document.getElementById("fc-snapshot").innerHTML = chips
    .map(([l, v, u]) => `<div class="poll-cell"><div class="poll-name">${esc(l)}</div><div class="poll-val">${fmt(v, 1)}<span class="poll-unit">${esc(u)}</span></div></div>`)
    .join("");

  // Seasonality & Multi-year trajectory
  const moNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  getChart("chart-city-season").setOption(
    {
      ...animCfg(),
      tooltip: { ...tooltipStyle(), trigger: "axis" },
      legend: { top: 0, textStyle: { color: t.muted, fontSize: 11.5, fontFamily: FONT_STACK } },
      grid: { left: 42, right: 16, top: 32, bottom: 24 },
      xAxis: {
        type: "category",
        data: hist.monthly_seasonality.map((m) => moNames[m.month - 1]),
        axisLine: { lineStyle: { color: t.axisLine } },
        axisLabel: { color: t.muted, fontSize: 11, fontFamily: FONT_STACK },
      },
      yAxis: {
        type: "value",
        splitLine: { lineStyle: { color: t.grid } },
        axisLabel: { color: t.muted, fontSize: 11, fontFamily: FONT_STACK },
      },
      series: [
        { name: "Mean AQI", type: "line", smooth: 0.25, data: hist.monthly_seasonality.map((m) => m.mean_aqi), lineStyle: { color: t.accent, width: 2.3 }, itemStyle: { color: t.accent }, areaStyle: { color: t.bandFill } },
        { name: "P90 AQI", type: "line", smooth: 0.25, data: hist.monthly_seasonality.map((m) => m.p90_aqi), lineStyle: { color: t.danger, width: 1.8, type: "dashed" }, itemStyle: { color: t.danger } },
      ],
    },
    true
  );

  getChart("chart-city-yearly").setOption(
    {
      ...animCfg(),
      tooltip: { ...tooltipStyle(), trigger: "axis" },
      legend: { top: 0, textStyle: { color: t.muted, fontSize: 11.5, fontFamily: FONT_STACK } },
      grid: { left: 42, right: 16, top: 32, bottom: 24 },
      xAxis: {
        type: "category",
        data: hist.yearly_trend.map((y) => y.year),
        axisLine: { lineStyle: { color: t.axisLine } },
        axisLabel: { color: t.muted, fontSize: 11, fontFamily: FONT_STACK },
      },
      yAxis: {
        type: "value",
        splitLine: { lineStyle: { color: t.grid } },
        axisLabel: { color: t.muted, fontSize: 11, fontFamily: FONT_STACK },
      },
      series: [
        { name: "Mean AQI", type: "bar", barWidth: "56%", data: hist.yearly_trend.map((y) => y.mean_aqi), itemStyle: { color: t.secondary, borderRadius: [3, 3, 0, 0] } },
        { name: "P95 AQI", type: "line", smooth: 0.2, data: hist.yearly_trend.map((y) => y.p95_aqi), lineStyle: { color: t.warn, width: 2.2 }, itemStyle: { color: t.warn } },
      ],
    },
    true
  );
}

/* ---------------- TAB 3: HOURLY & DIURNAL ---------------- */
async function loadHourlyTab() {
  clearError();
  const ck = document.getElementById("hr-city").value || "Delhi, Delhi";
  try {
    const data = await apiGet(`/api/city/${encodeURIComponent(ck)}/hourly`);
    state.hourlyLoaded = true;
    state.lastHourly = data;
    renderHourlyViews(data);
  } catch (err) {
    showError(`Could not load hourly readings for ${ck}. Select another city from the 40-city hourly panel.`);
  }
}

function renderHourlyViews(data) {
  const t = chartTheme();
  const hrs = Array.from({ length: 24 }, (_, i) => `${String(i).padStart(2, "0")}:00`);
  const sColors = { Winter: t.danger, "Post-Monsoon": t.warn, "Pre-Monsoon": t.secondary, Monsoon: t.good, Annual: t.accent };

  getChart("chart-diurnal").setOption(
    {
      ...animCfg(),
      tooltip: { ...tooltipStyle(), trigger: "axis" },
      legend: { top: 0, textStyle: { color: t.muted, fontSize: 11.5, fontFamily: FONT_STACK } },
      grid: { left: 46, right: 16, top: 36, bottom: 26 },
      xAxis: {
        type: "category",
        data: hrs,
        axisLine: { lineStyle: { color: t.axisLine } },
        axisLabel: { color: t.muted, fontSize: 10.5, fontFamily: FONT_STACK },
      },
      yAxis: {
        type: "value",
        name: "AQI",
        nameLocation: "middle",
        nameGap: 32,
        nameTextStyle: { color: t.muted, fontSize: 11.5, fontFamily: FONT_STACK },
        splitLine: { lineStyle: { color: t.grid } },
        axisLabel: { color: t.muted, fontSize: 11, fontFamily: FONT_STACK },
      },
      series: Object.entries(data.diurnal_profiles_ist || {}).map(([sea, vals]) => ({
        name: sea,
        type: "line",
        smooth: 0.28,
        data: vals,
        lineStyle: { color: sColors[sea] || t.muted, width: sea === "Annual" ? 2.8 : 2 },
        itemStyle: { color: sColors[sea] || t.muted },
        showSymbol: false,
      })),
    },
    true
  );

  const recent = data.recent_hourly_72h || [];
  const fcs = data.hourly_forecasts || [];
  const allTs = [...recent.map((r) => r.ts.slice(5, 16)), ...fcs.map((f) => f.target_ts.slice(5, 16))];
  const obsArr = [...recent.map((r) => r.aqi), ...fcs.map(() => null)];
  const fcArr = recent.map((r, i) => (i === recent.length - 1 ? r.aqi : null)).concat(fcs.map((f) => f.predicted_aqi));

  document.getElementById("hr-fc-sub").textContent = fcs.length
    ? `Predicted AQI: +1h ${fcs[0].predicted_aqi}, +6h ${fcs[1].predicted_aqi}, +12h ${fcs[2].predicted_aqi}, +24h ${fcs[3].predicted_aqi}`
    : "Hourly diurnal history shown. Choose one of the top 40 cities for live ML forecasts.";

  getChart("chart-hourly-fc").setOption(
    {
      ...animCfg(),
      tooltip: { ...tooltipStyle(), trigger: "axis" },
      legend: { top: 0, textStyle: { color: t.muted, fontSize: 11.5, fontFamily: FONT_STACK } },
      grid: { left: 46, right: 16, top: 36, bottom: 44 },
      xAxis: {
        type: "category",
        data: allTs,
        axisLine: { lineStyle: { color: t.axisLine } },
        axisLabel: { color: t.muted, fontSize: 10, rotate: 24, fontFamily: FONT_STACK },
      },
      yAxis: {
        type: "value",
        splitLine: { lineStyle: { color: t.grid } },
        axisLabel: { color: t.muted, fontSize: 11, fontFamily: FONT_STACK },
      },
      series: [
        { name: "Observed hourly AQI", type: "line", data: obsArr, smooth: 0.18, lineStyle: { color: t.obsLine, width: 2 }, itemStyle: { color: t.obsLine }, showSymbol: false },
        { name: "LightGBM forecast", type: "line", data: fcArr, connectNulls: true, lineStyle: { color: t.accent, width: 2.5, type: "dashed" }, itemStyle: { color: t.accent }, symbolSize: 8 },
      ],
    },
    true
  );

  const hm = state.benchmarks.hourly || {};
  document.getElementById("tbl-hourly-bench").innerHTML =
    `<thead><tr>
      <th>Horizon</th>
      <th class="num">Test samples</th>
      <th class="num">LightGBM MAE</th>
      <th class="num">Persistence MAE</th>
      <th class="num">Skill vs persistence</th>
      <th class="num">RMSE</th>
      <th class="num">R²</th>
    </tr></thead><tbody>` +
    Object.entries(hm.horizons || {})
      .map(
        ([hz, r]) => `<tr>
          <td><strong>+${esc(hz)}</strong></td>
          <td class="num">${fmtInt(r.test_n)}</td>
          <td class="num"><strong>${fmt(r.lgbm_mae, 2)}</strong></td>
          <td class="num">${fmt(r.persistence_mae, 2)}</td>
          <td class="num" style="color:${t.good};font-weight:700">+${fmt(r.mae_skill_vs_persistence_pct, 1)}%</td>
          <td class="num">${fmt(r.lgbm_rmse, 2)}</td>
          <td class="num">${fmt(r.lgbm_r2, 4)}</td>
        </tr>`
      )
      .join("") +
    `</tbody>`;
}

/* ---------------- TAB 4: WHAT-IF LAB ---------------- */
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
  clearError();
  const payload = readSimControls();
  try {
    const res = await apiPost("/api/simulate", payload);
    state.simLoaded = true;
    state.lastSim = res;
    renderSimViews(res);
  } catch (err) {
    showError(`Simulation failed for ${payload.city_key}. Check the selected anchor date and try again.`);
  }
}

function renderSimViews(res) {
  const t = chartTheme();
  document.getElementById("sim-sub").textContent =
    `${res.city_key} on ${res.anchor_date}: anchor NAQI ${fmt(res.baseline_naqi_t0, 0)} becomes ${fmt(res.simulated_naqi_t0, 0)} (dominant: ${res.simulated_dominant_pollutant || "—"}). Gray bars show baseline; colored bars show scenario by CPCB category.`;

  getChart("chart-sim").setOption(
    {
      ...animCfg(),
      tooltip: { ...tooltipStyle(), trigger: "axis", axisPointer: { type: "shadow" } },
      legend: { show: false },
      grid: { left: 52, right: 20, top: 22, bottom: 28 },
      xAxis: {
        type: "category",
        data: res.horizon_deltas.map((d) => `t+${d.horizon_days}d`),
        axisLine: { lineStyle: { color: t.axisLine } },
        axisLabel: { color: t.ink, fontSize: 12, fontFamily: FONT_STACK },
      },
      yAxis: {
        type: "value",
        name: "AQI",
        nameLocation: "middle",
        nameGap: 36,
        nameTextStyle: { color: t.muted, fontSize: 11.5, fontFamily: FONT_STACK },
        splitLine: { lineStyle: { color: t.grid } },
        axisLabel: { color: t.muted, fontSize: 11, fontFamily: FONT_STACK },
      },
      series: [
        {
          name: "Baseline ensemble",
          type: "bar",
          barWidth: "30%",
          data: res.horizon_deltas.map((d) => d.baseline_aqi),
          itemStyle: { color: t.baselineBar, borderRadius: [3, 3, 0, 0] },
        },
        {
          name: "Counterfactual scenario",
          type: "bar",
          barWidth: "30%",
          data: res.horizon_deltas.map((d) => ({
            value: d.simulated_aqi,
            itemStyle: { color: aqiFillColor(d.simulated_category), borderRadius: [3, 3, 0, 0] },
          })),
        },
      ],
    },
    true
  );

  document.getElementById("sim-cards").innerHTML = res.horizon_deltas
    .map((d) => {
      const col = d.delta_aqi <= 0 ? t.good : t.danger;
      return `<div class="sim-delta-cell">
        <div class="metric-label">t+${d.horizon_days}d change</div>
        <div class="sim-delta-val" style="color:${col}">${d.delta_aqi >= 0 ? "+" : ""}${fmt(d.delta_aqi, 1)}</div>
        <div class="metric-sub" style="margin-bottom:6px;">${fmt(d.baseline_aqi, 0)} to <strong>${fmt(d.simulated_aqi, 0)}</strong> (${d.delta_pct >= 0 ? "+" : ""}${fmt(d.delta_pct, 1)}%)</div>
        <div>${bucketBadge(d.simulated_category)}</div>
      </div>`;
    })
    .join("");
}

/* ---------------- TAB 5: CPCB NAQI CALCULATOR ---------------- */
async function runNAQICalc() {
  clearError();
  const getNum = (id) => {
    const v = document.getElementById(id).value;
    return v === "" ? null : Number(v);
  };
  try {
    const res = await apiPost("/api/naqi", {
      pm25: getNum("nq-pm25"),
      pm10: getNum("nq-pm10"),
      no2: getNum("nq-no2"),
      so2: getNum("nq-so2"),
      co: getNum("nq-co"),
      o3: getNum("nq-o3"),
      nh3: getNum("nq-nh3"),
    });
    state.naqiLoaded = true;
    state.lastNaqi = res;
    renderNaqiViews(res);
  } catch (err) {
    showError("Could not compute NAQI. Check that all concentration values are non-negative numbers within valid sensor ranges.");
  }
}

function renderNaqiViews(res) {
  const t = chartTheme();
  const fillCol = aqiFillColor(res.category, res.color);
  const textCol = aqiTextColor(res.category, res.color);
  const ruleBadge = res.meets_cpcb_rule
    ? `<span class="badge badge-good">Passes CPCB rule (${res.valid_pollutant_count} pollutants including PM)</span>`
    : `<span class="badge badge-error">Indicative only (needs ≥3 pollutants including PM2.5 or PM10)</span>`;

  document.getElementById("naqi-result-box").innerHTML = `
    <div class="naqi-result" style="--naqi-col:${fillCol}">
      <div class="naqi-result-top">
        <div>
          <div class="metric-label">Statutory CPCB NAQI</div>
          <div class="naqi-number" style="color:${textCol}">${res.aqi === null || res.aqi === undefined ? "—" : fmt(res.aqi, 0)}</div>
        </div>
        <div>
          <div style="margin-bottom:6px;">${bucketBadge(res.category)}</div>
          <div class="metric-sub" style="margin-bottom:6px;">Dominant pollutant: <strong>${esc(res.dominant_pollutant || "—")}</strong></div>
          <div>${ruleBadge}</div>
        </div>
      </div>
      <p class="naqi-advisory">${esc(res.advisory || "")}</p>
    </div>`;

  const entries = Object.entries(res.sub_indices || {}).sort((a, b) => a[1] - b[1]);
  const maxVal = Math.max(200, ...entries.map((e) => e[1]));
  const xMax = Math.ceil((maxVal * 1.14) / 50) * 50;
  getChart("chart-naqi-sub").setOption(
    {
      ...animCfg(),
      tooltip: { ...tooltipStyle(), trigger: "axis", axisPointer: { type: "shadow" } },
      grid: { left: 14, right: 48, top: 18, bottom: 26, containLabel: true },
      xAxis: {
        type: "value",
        max: xMax,
        splitLine: { lineStyle: { color: t.grid } },
        axisLabel: { color: t.muted, fontSize: 11, fontFamily: FONT_STACK, formatter: (v) => Math.round(v) },
      },
      yAxis: {
        type: "category",
        data: entries.map((e) => e[0]),
        axisLine: { lineStyle: { color: t.axisLine } },
        axisTick: { show: false },
        axisLabel: { color: t.ink, fontSize: 12, fontFamily: FONT_STACK },
      },
      series: [
        {
          type: "bar",
          barWidth: "56%",
          data: entries.map(([k, v]) => ({
            value: v,
            itemStyle: { color: k === res.dominant_pollutant ? fillCol : t.mutedBar, borderRadius: [0, 3, 3, 0] },
          })),
          label: { show: true, position: "right", color: t.ink, fontWeight: 700, fontSize: 11.5, fontFamily: FONT_STACK },
        },
      ],
    },
    true
  );
}

/* ---------------- TAB 6: MODEL LAB & DRIFT ---------------- */
function loadMLLab() {
  state.mlLabLoaded = true;
  const d = state.benchmarks.daily || {};
  const clf = d.classification_h1 || {};
  const zs = (d.spatial_zero_shot_h1 || {}).overall || {};
  const ex = clf.exceedance_alerts || {};

  const kpis = [
    { label: "6-class bucket accuracy", val: `${fmt(clf.multiclass_accuracy_pct, 1)}%`, sub: `Within ±1 band: ${fmt(clf.within_1_bucket_acc_pct, 1)}%, macro F1 ${fmt(clf.macro_f1, 3)}` },
    { label: "Poor+ alert ROC-AUC", val: fmt(ex.poor_plus_ge_201?.roc_auc, 3), sub: `PR-AUC ${fmt(ex.poor_plus_ge_201?.pr_auc, 3)} over ${fmtInt(ex.poor_plus_ge_201?.positive_events)} events` },
    { label: "Severe alert ROC-AUC", val: fmt(ex.severe_ge_401?.roc_auc, 3), sub: `Brier ${fmt(ex.severe_ge_401?.brier_score, 4)} over ${fmtInt(ex.severe_ge_401?.positive_events)} events` },
    { label: "Zero-shot unseen cities", val: `${fmt(zs.mae, 2)} MAE`, sub: `R² ${fmt(zs.r2, 3)} (+${fmt(zs.mae_skill_vs_pers_pct, 1)}% vs persistence)` },
  ];

  document.getElementById("ml-kpis").innerHTML = kpis
    .map(
      (k) => `<div class="metric-cell">
        <div class="metric-label">${esc(k.label)}</div>
        <div class="metric-value">${esc(k.val)}</div>
        <div class="metric-sub">${esc(k.sub)}</div>
      </div>`
    )
    .join("");

  renderLeaderboard(state.currentHz);
  renderMLLabCharts();

  const cohort = (state.overview.eda || {}).yearly_matched_cohort_2022_2026 || [];
  document.getElementById("tbl-cohort").innerHTML =
    `<thead><tr>
      <th>Year</th>
      <th class="num">Constant cities</th>
      <th class="num">Mean AQI</th>
      <th class="num">Median AQI</th>
      <th class="num">Mean PM2.5</th>
      <th class="num">Days ≥201 AQI</th>
    </tr></thead><tbody>` +
    cohort
      .map(
        (r) => `<tr>
          <td><strong>${esc(r.year)}</strong></td>
          <td class="num">${fmtInt(r.cohort_cities)}</td>
          <td class="num"><strong>${esc(r.cohort_mean_aqi)}</strong></td>
          <td class="num">${esc(r.cohort_median_aqi)}</td>
          <td class="num">${esc(r.cohort_mean_pm25)}</td>
          <td class="num">${esc(r.cohort_pct_poor_plus)}%</td>
        </tr>`
      )
      .join("") +
    `</tbody>`;

  const figs = [
    ["01_india_aqi_map_and_hotspots.png", "India CPCB network and top 15 hotspots (2024–2026)"],
    ["02_seasonality_diwali_diurnal.png", "Monthly seasonality, Diwali impulse, and diurnal cycle"],
    ["03_cohort_and_drift_audit.png", "Network expansion bias check and 2024 vs 2026 drift audit"],
    ["04_cpcb_naqi_reconciliation.png", "Official CPCB 4 p.m. AQI vs statutory formula NAQI"],
    ["05_model_benchmark_and_ablation.png", "2026 untouched test benchmark and ablation curve"],
    ["06_predictions_and_delhi_2026_fan.png", "Ensemble parity plot and Delhi autumn–Diwali 2026 forecast"],
    ["07_shap_and_bucket_confusion.png", "Global TreeSHAP importance and 6-class confusion matrix"],
  ];
  document.getElementById("fig-gallery").innerHTML = figs
    .map(
      ([file, cap]) => `<figure class="fig-card">
        <figcaption>${esc(cap)}</figcaption>
        <img src="/figures/${esc(file)}" alt="${esc(cap)}" loading="lazy" />
      </figure>`
    )
    .join("");
}

function renderMLLabCharts() {
  const t = chartTheme();
  const d = state.benchmarks.daily || {};

  const ab = d.ablation_h1 || [];
  const abLabels = ["0. Persist.", "1. Lags", "2. +Chem/SI", "3. +Meteo", "4. +Diwali/Cal", "5. +Spatial", "6. +Clim/IDs"];
  getChart("chart-ablation").setOption(
    {
      ...animCfg(),
      tooltip: {
        ...tooltipStyle(),
        trigger: "axis",
        formatter: (ps) => {
          const r = ab[ps[0].dataIndex];
          return `<strong>${esc(r.stage)}</strong><br/>Features: ${r.n_features}<br/>Test MAE: <strong>${r.test_mae}</strong>, R²: ${r.test_r2}`;
        },
      },
      grid: { left: 54, right: 20, top: 28, bottom: 56 },
      xAxis: {
        type: "category",
        data: ab.map((a, i) => abLabels[i] || a.stage.slice(0, 14)),
        axisLine: { lineStyle: { color: t.axisLine } },
        axisLabel: { color: t.ink, rotate: 18, fontSize: 10.5, fontFamily: FONT_STACK },
      },
      yAxis: {
        type: "value",
        name: "Test MAE",
        nameLocation: "middle",
        nameGap: 36,
        scale: true,
        nameTextStyle: { color: t.muted, fontSize: 11.5, fontFamily: FONT_STACK },
        splitLine: { lineStyle: { color: t.grid } },
        axisLabel: { color: t.muted, fontSize: 11, fontFamily: FONT_STACK },
      },
      series: [
        {
          type: "line",
          smooth: 0.18,
          data: ab.map((a) => a.test_mae),
          lineStyle: { color: t.accent, width: 2.5 },
          itemStyle: { color: t.accent },
          symbolSize: 8,
          label: { show: true, position: "top", color: t.ink, fontSize: 10.5, fontFamily: FONT_STACK },
        },
      ],
    },
    true
  );

  const gs = (state.benchmarks.shap_global_h1 || []).slice(0, 18).reverse();
  getChart("chart-global-shap").setOption(
    {
      ...animCfg(),
      tooltip: { ...tooltipStyle(), trigger: "axis", axisPointer: { type: "shadow" } },
      grid: { left: 10, right: 22, top: 12, bottom: 42, containLabel: true },
      xAxis: {
        type: "value",
        name: "Mean |SHAP| (AQI points)",
        nameLocation: "middle",
        nameGap: 25,
        nameTextStyle: { color: t.muted, fontSize: 11.5, fontFamily: FONT_STACK },
        splitLine: { lineStyle: { color: t.grid } },
        axisLabel: { color: t.muted, fontSize: 11, fontFamily: FONT_STACK },
      },
      yAxis: {
        type: "category",
        data: gs.map((r) => r.feature),
        axisLine: { lineStyle: { color: t.axisLine } },
        axisTick: { show: false },
        axisLabel: { color: t.ink, fontSize: 10.5, fontFamily: FONT_STACK },
      },
      series: [
        {
          type: "bar",
          barWidth: "60%",
          data: gs.map((r) => r.mean_abs_shap),
          itemStyle: { color: t.secondary, borderRadius: [0, 3, 3, 0] },
        },
      ],
    },
    true
  );

  const ashSlices = ((d.h1 || {}).slices || {}).by_airshed || [];
  getChart("chart-conformal").setOption(
    {
      ...animCfg(),
      tooltip: { ...tooltipStyle(), trigger: "axis", axisPointer: { type: "shadow" } },
      grid: { left: 10, right: 24, top: 24, bottom: 26, containLabel: true },
      xAxis: {
        type: "value",
        min: 55,
        max: 100,
        axisLabel: { color: t.muted, fontSize: 11, formatter: "{value}%", fontFamily: FONT_STACK },
        splitLine: { lineStyle: { color: t.grid } },
      },
      yAxis: {
        type: "category",
        data: ashSlices.map((a) => fmtAirshed(a.airshed)),
        axisLine: { lineStyle: { color: t.axisLine } },
        axisTick: { show: false },
        axisLabel: { color: t.ink, fontSize: 11, fontFamily: FONT_STACK },
      },
      series: [
        {
          type: "bar",
          barWidth: "60%",
          name: "Empirical 80% coverage",
          data: ashSlices.map((a) => ({
            value: a.cov80_pct,
            itemStyle: { color: Math.abs(a.cov80_pct - 80) <= 5 ? t.good : t.warn, borderRadius: [0, 3, 3, 0] },
          })),
          markLine: {
            data: [{ xAxis: 80 }],
            lineStyle: { color: t.accent, type: "dashed", width: 1.8 },
            label: { formatter: "80% target", color: t.accent, fontFamily: FONT_STACK },
          },
        },
      ],
    },
    true
  );

  const drift = ((state.overview.eda || {}).drift_jan_nov_matched_months || []).slice().sort((a, b) => a.psi_2024_vs_2026 - b.psi_2024_vs_2026);
  getChart("chart-drift").setOption(
    {
      ...animCfg(),
      tooltip: {
        ...tooltipStyle(),
        trigger: "axis",
        axisPointer: { type: "shadow" },
        formatter: (ps) => {
          const r = drift[ps[0].dataIndex];
          return `<strong>${esc(r.feature)}</strong> (${esc(r.drift_level)})<br/>2024: ${r.mean_2024_jan_nov} to 2026: ${r.mean_2026_jan_nov}<br/>PSI: <strong>${r.psi_2024_vs_2026}</strong> (KS=${r.ks_stat_2024_vs_2026})`;
        },
      },
      grid: { left: 10, right: 24, top: 20, bottom: 36, containLabel: true },
      xAxis: {
        type: "value",
        name: "PSI",
        nameLocation: "middle",
        nameGap: 22,
        nameTextStyle: { color: t.muted, fontSize: 11.5, fontFamily: FONT_STACK },
        splitLine: { lineStyle: { color: t.grid } },
        axisLabel: { color: t.muted, fontSize: 11, fontFamily: FONT_STACK },
      },
      yAxis: {
        type: "category",
        data: drift.map((r) => r.feature),
        axisLine: { lineStyle: { color: t.axisLine } },
        axisTick: { show: false },
        axisLabel: { color: t.ink, fontSize: 11, fontFamily: FONT_STACK },
      },
      series: [
        {
          type: "bar",
          barWidth: "60%",
          data: drift.map((r) => ({
            value: r.psi_2024_vs_2026,
            itemStyle: {
              color: r.drift_level === "HIGH" ? t.danger : r.drift_level === "MODERATE" ? t.warn : t.good,
              borderRadius: [0, 3, 3, 0],
            },
          })),
          markLine: { data: [{ xAxis: 0.1 }, { xAxis: 0.25 }], lineStyle: { color: t.dim, type: "dashed" } },
        },
      ],
    },
    true
  );
}

function renderLeaderboard(hz) {
  const t = chartTheme();
  state.currentHz = hz;
  ["h1", "h3", "h7"].forEach((k) => document.getElementById(`btn-hz-${k}`).classList.toggle("active", k === hz));
  const block = (state.benchmarks.daily || {})[hz] || {};
  const models = block.models || {};
  const w = block.ensemble_weights || {};
  const names = [
    ["ensemble", "AQI Forecaster ensemble (optimal blend)"],
    ["lightgbm", "LightGBM (Optuna-tuned)"],
    ["catboost", "CatBoost (oblivious trees)"],
    ["xgboost", "XGBoost (hist tree)"],
    ["vayunet", "VayuNet (PyTorch Conv1D + GRU + Attention)"],
    ["ridge", "Ridge regression (linear)"],
    ["persistence", "Persistence baseline y(t)"],
    ["seasonal_naive", "Seasonal naive (city by month)"],
  ];

  document.getElementById("tbl-leaderboard").innerHTML =
    `<thead><tr>
      <th>Model</th>
      <th class="num">Blend weight</th>
      <th class="num">MAE ↓</th>
      <th class="num">RMSE ↓</th>
      <th class="num">MedAE ↓</th>
      <th class="num">R² ↑</th>
      <th class="num">Skill vs pers.</th>
      <th class="num">±25 AQI</th>
      <th class="num">Band acc.</th>
      <th class="num">±1 band</th>
    </tr></thead><tbody>` +
    names
      .filter(([k]) => models[k])
      .map(([k, label]) => {
        const m = models[k];
        const cls = k === "ensemble" ? "highlight-row" : "";
        const skillCol = (m.mae_skill_vs_pers_pct || 0) >= 0 ? t.good : t.danger;
        return `<tr class="${cls}">
          <td><strong>${esc(label)}</strong></td>
          <td class="num">${w[k] !== undefined ? `${(w[k] * 100).toFixed(1)}%` : "—"}</td>
          <td class="num"><strong>${fmt(m.mae, 3)}</strong></td>
          <td class="num">${fmt(m.rmse, 3)}</td>
          <td class="num">${fmt(m.medae, 2)}</td>
          <td class="num">${fmt(m.r2, 4)}</td>
          <td class="num" style="color:${skillCol};font-weight:600">${m.mae_skill_vs_pers_pct !== undefined ? `${m.mae_skill_vs_pers_pct >= 0 ? "+" : ""}${fmt(m.mae_skill_vs_pers_pct, 1)}%` : "0.0%"}</td>
          <td class="num">${fmt(m.within_25_pct, 1)}%</td>
          <td class="num">${fmt(m.bucket_exact_acc_pct, 1)}%</td>
          <td class="num">${fmt(m.bucket_within1_acc_pct, 1)}%</td>
        </tr>`;
      })
      .join("") +
    `</tbody>`;

  const sig = block.significance || {};
  const sp = sig.ensemble_vs_persistence || {};
  const sbKey = Object.keys(sig).find((k) => k !== "ensemble_vs_persistence");
  const sb = sbKey ? sig[sbKey] : {};
  document.getElementById("sig-note").textContent =
    `Diebold-Mariano test with 500 paired bootstraps: ensemble beats persistence by +${fmt(sp.mae_gain_a_over_b, 3)} AQI (95% CI ${fmt(sp.ci95_low, 3)} to ${fmt(sp.ci95_high, 3)}, p = ${sp.p_value})` +
    (sbKey ? ` and beats the best single model (${block.best_single_model}) by +${fmt(sb.mae_gain_a_over_b, 3)} AQI (95% CI ${fmt(sb.ci95_low, 3)} to ${fmt(sb.ci95_high, 3)}, p = ${sb.p_value}).` : ".");
}

/* ---------------- EVENTS ---------------- */
function bindEvents() {
  document.getElementById("map-date").addEventListener("change", (e) => loadMapSnapshot(e.target.value));
  const setMapDate = (d) => {
    document.getElementById("map-date").value = d;
    loadMapSnapshot(d);
  };
  document.getElementById("btn-map-latest").addEventListener("click", () => setMapDate(state.overview?.latest_date || "2026-11-30"));
  document.getElementById("btn-map-diwali").addEventListener("click", () => setMapDate("2026-11-09"));
  document.getElementById("btn-map-monsoon").addEventListener("click", () => setMapDate("2026-08-15"));
  document.getElementById("btn-map-winter").addEventListener("click", () => setMapDate("2026-01-10"));

  document.getElementById("toggle-missing-cities").addEventListener("change", (e) => {
    state.showMissingCities = e.target.checked;
    if (state.lastMapData) renderMapAndDonut(state.lastMapData);
  });
  document.getElementById("toggle-city-labels").addEventListener("change", (e) => {
    state.showCityLabels = e.target.checked;
    if (state.lastMapData) renderMapAndDonut(state.lastMapData);
  });
  document.getElementById("dir-search").addEventListener("input", renderCityDirectory);
  document.getElementById("dir-airshed").addEventListener("change", renderCityDirectory);
  document.getElementById("dir-status").addEventListener("change", renderCityDirectory);

  document.getElementById("btn-fc-run").addEventListener("click", loadForecastStudio);
  document.getElementById("fc-city").addEventListener("change", loadForecastStudio);
  document.getElementById("btn-fc-latest").addEventListener("click", () => {
    document.getElementById("fc-date").value = "";
    loadForecastStudio();
  });
  document.getElementById("btn-fc-diwali").addEventListener("click", () => {
    document.getElementById("fc-date").value = "2026-11-08";
    loadForecastStudio();
  });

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
