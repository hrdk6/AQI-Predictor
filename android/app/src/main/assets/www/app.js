/* AQI Forecaster — Mobile Field-Instrument Client
   Instant offline seed snapshot + live sync with https://aqi-predictor-ten.vercel.app */

(() => {
  "use strict";

  const API_BASE = "https://aqi-predictor-ten.vercel.app";
  const REPO_URL = "https://github.com/hrdk6/AQI-Predictor";
  const DEFAULT_PINNED = [
    "Delhi, Delhi",
    "Mumbai, Maharashtra",
    "Bengaluru, Karnataka",
    "Kolkata, West Bengal",
  ];

  const AIRSHED_LABEL = {
    IGP_West: "IGP West",
    IGP_Central: "IGP Central",
    IGP_East: "IGP East",
    Arid_NW: "Arid NW",
    West_Coastal: "West Coastal",
    East_Coastal: "East Coastal",
    South_Coastal: "South Coastal",
    Deccan_South: "Deccan South",
    Central: "Central",
    Northeast: "Northeast",
    Himalayan: "Himalayan",
    Island: "Island",
  };

  const HUB_LABELS = {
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

  const AQI_FILL = {
    Good: "#1f8a5b",
    Satisfactory: "#6fa332",
    Moderate: "#c99313",
    Poor: "#d46522",
    "Very Poor": "#c43737",
    Severe: "#7e1f3a",
  };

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
      Good: "#e5f3ec",
      Satisfactory: "#edf5e0",
      Moderate: "#fbf2d9",
      Poor: "#fbe9df",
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

  const FIGURES = [
    { file: "01_india_aqi_map_and_hotspots.png", title: "India AQI map and hotspots" },
    { file: "02_seasonality_diwali_diurnal.png", title: "Seasonality, Diwali, and diurnal" },
    { file: "03_cohort_and_drift_audit.png", title: "Matched cohort and drift audit" },
    { file: "04_cpcb_naqi_reconciliation.png", title: "CPCB NAQI reconciliation" },
    { file: "05_model_benchmark_and_ablation.png", title: "Model benchmark and ablation" },
    { file: "06_predictions_and_delhi_2026_fan.png", title: "Delhi 2026 conformal fan" },
    { file: "07_shap_and_bucket_confusion.png", title: "TreeSHAP and bucket confusion" },
  ];

  const NAQI_PRESETS = {
    clean: { pm25: 16, pm10: 34, no2: 14, so2: 6, co: 0.4, o3: 24, nh3: 10 },
    moderate: { pm25: 68, pm10: 122, no2: 34, so2: 12, co: 0.9, o3: 38, nh3: 18 },
    delhi: { pm25: 145, pm10: 240, no2: 58, so2: 18, co: 1.6, o3: 42, nh3: 32 },
    incomplete: { pm25: "", pm10: "", no2: 62, so2: 20, co: 1.4, o3: "", nh3: "" },
  };

  const SIM_PRESETS = {
    reset: { pm25: 0, pm10: 0, no2: 0, upwind: 0, wind: 0, rain: -1, temp: 0 },
    grap: { pm25: -35, pm10: -40, no2: -30, upwind: -15, wind: 0, rain: -1, temp: 0 },
    wind: { pm25: -20, pm10: -15, no2: -10, upwind: -25, wind: 5.5, rain: -1, temp: -2 },
    rain: { pm25: -55, pm10: -60, no2: -25, upwind: -30, wind: 3.5, rain: 18, temp: -3 },
    stubble: { pm25: 60, pm10: 45, no2: 20, upwind: 70, wind: 1.0, rain: -1, temp: -1 },
  };

  const FONT_STACK = '"Schibsted Grotesk", ui-sans-serif, system-ui, sans-serif';
  const bridge = window.AndroidBridge || null;

  const state = {
    theme: "light",
    activeTab: "map",
    labView: "hourly",
    rankView: "hotspots",
    benchHz: "h1",
    syncStatus: "offline", // offline | syncing | live
    latestDate: "2026-11-30",
    selectedCity: "Delhi, Delhi",
    forecastDate: "2026-11-30",
    hourlyCity: "Delhi, Delhi",
    simCity: "Delhi, Delhi",
    simDate: "2026-11-09",
    mapDate: "2026-11-30",
    showMissing: true,
    showLabels: true,
    mapRoam: false,
    pinned: [...DEFAULT_PINNED],
    overview: null,
    cities: [],
    citiesByKey: {},
    benchmarks: null,
    mapsCache: {},
    forecastCache: {},
    historyCache: {},
    hourlyCache: {},
    currentForecast: null,
    currentHistory: null,
    currentHourly: null,
    currentSim: null,
    peekCityKey: null,
    pickerTarget: "forecast", // forecast | hourly | sim | browse
    cityFilter: "all",
    geoLoaded: false,
    charts: {},
    seed: null,
  };

  // --- Helpers ---
  const $ = (id) => document.getElementById(id);

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function fmt(n, digits = 0) {
    if (n === null || n === undefined || Number.isNaN(Number(n))) return "—";
    return Number(n).toFixed(digits);
  }

  function humanAirshed(code) {
    return AIRSHED_LABEL[code] || String(code || "").replace(/_/g, " ");
  }

  function citySubline(displayName, stateName, airshed) {
    const basin = humanAirshed(airshed);
    if (!stateName || stateName === displayName) return basin;
    return `${stateName}, ${basin}`;
  }

  function humanFeature(name) {
    const map = {
      si_max: "Max sub-index",
      aqi_t0: "Anchor AQI",
      si_pm25: "PM2.5 sub-index",
      si_pm10: "PM10 sub-index",
      si_no2: "NO₂ sub-index",
      si_so2: "SO₂ sub-index",
      si_co: "CO sub-index",
      si_o3: "O₃ sub-index",
      si_nh3: "NH₃ sub-index",
      aqi_lag1: "Yesterday AQI",
      aqi_lag2: "2 days ago AQI",
      aqi_ewma_3d: "3-day EWMA",
      aqi_ewma_7d: "7-day EWMA",
      aqi_ewm_3d: "3-day EWMA",
      aqi_ewm_7d: "7-day EWMA",
      aqi_ewm_14d: "14-day EWMA",
      aqi_roll_mean_7d: "7-day mean",
      aqi_roll_mean_14d: "14-day mean",
      aqi_ratio_to_7d: "AQI vs 7-day",
      aqi_anom_vs_clim: "Seasonal anomaly",
      clim_city_month: "Monthly norm",
      nbr_aqi_idw: "Neighbor AQI",
      upwind_aqi: "Upwind AQI",
      stubble_belt_aqi_signal: "Stubble signal",
      wind_speed: "Wind speed",
      stagnation_index: "Air stagnation",
      cold_calm_inversion: "Cold inversion",
      rain_daily_mm: "Rainfall (mm)",
      rain_sum_3d: "3-day rainfall",
      temp_c: "Temperature",
      rh: "Humidity",
      pm25: "PM2.5",
      pm10: "PM10",
      no2: "NO₂",
      so2: "SO₂",
      co: "CO",
      o3: "Ozone",
      nh3: "NH₃",
      ratio_pm25_pm10: "PM2.5/PM10 ratio",
      aqi_minus_nbr: "Local vs neighbor",
      aqi_diff_1d: "1-day change",
      doy_sin: "Season (sin)",
      doy_cos: "Season (cos)",
      city_key_cat: "City baseline",
      airshed_cat: "Air-shed",
    };
    if (map[name]) return map[name];
    return String(name || "")
      .replace(/^aqi_/, "AQI ")
      .replace(/^si_/, "SI ")
      .replace(/_/g, " ")
      .replace(/\b(ewm|ewma|idw|pm|no2|so2|co|o3|nh3|rh)\b/gi, (m) => m.toUpperCase());
  }

  function isDark() {
    return state.theme === "dark";
  }

  function aqiText(cat) {
    return (AQI_TEXT[state.theme] && AQI_TEXT[state.theme][cat]) || chartColors().ink;
  }

  function aqiBg(cat) {
    return (AQI_BADGE_BG[state.theme] && AQI_BADGE_BG[state.theme][cat]) || chartColors().inset;
  }

  function aqiFill(cat) {
    return AQI_FILL[cat] || chartColors().accent;
  }

  function chartColors() {
    const dark = isDark();
    return {
      ink: dark ? "#e4eae8" : "#142322",
      muted: dark ? "#9eb0ad" : "#475855",
      dim: dark ? "#7b8e8b" : "#627370",
      surface: dark ? "#182124" : "#ffffff",
      inset: dark ? "#1f2a2e" : "#e7ece7",
      grid: dark ? "#2a373b" : "#dce2dd",
      axis: dark ? "#405257" : "#bcc6c0",
      tooltipBg: dark ? "#1f2a2e" : "#ffffff",
      tooltipBorder: dark ? "#465a60" : "#9fb0a9",
      mapFill: dark ? "#223035" : "#e1e8e2",
      mapBorder: dark ? "#44585f" : "#95a8a0",
      mapHover: dark ? "#2c3f46" : "#cedad3",
      accent: dark ? "#42b3ae" : "#0f6b6e",
      obs: dark ? "#d9e2e0" : "#1e2f2e",
      band: dark ? "rgba(66, 179, 174, 0.24)" : "rgba(15, 107, 110, 0.16)",
      baseline: dark ? "#4b5f66" : "#9aa9a2",
      good: dark ? "#5cd199" : "#1f8a5b",
      warn: dark ? "#f0c24b" : "#c99313",
      bad: dark ? "#f47777" : "#c43737",
    };
  }

  function tooltipCfg() {
    const c = chartColors();
    return {
      backgroundColor: c.tooltipBg,
      borderColor: c.tooltipBorder,
      borderWidth: 1,
      padding: [8, 10],
      confine: true,
      textStyle: { color: c.ink, fontSize: 12, fontFamily: FONT_STACK },
      extraCssText: "border-radius:6px;box-shadow:none;z-index:20;",
    };
  }

  function animCfg() {
    const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    return reduce ? { animation: false } : { animationDuration: 280, animationEasing: "cubicOut" };
  }

  function haptic(kind = "click") {
    try {
      if (bridge && typeof bridge.haptic === "function") bridge.haptic(kind);
    } catch (_) {}
  }

  function savePref(k, v) {
    try {
      localStorage.setItem(k, v);
      if (bridge && typeof bridge.savePref === "function") bridge.savePref(k, v);
    } catch (_) {}
  }

  function loadPref(k) {
    try {
      if (bridge && typeof bridge.loadPref === "function") {
        const bv = bridge.loadPref(k);
        if (bv) return bv;
      }
      return localStorage.getItem(k);
    } catch (_) {
      return null;
    }
  }

  let toastTimer = null;
  function showToast(msg, ms = 2400) {
    const el = $("toast");
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, ms);
  }

  function getChart(id) {
    const el = $(id);
    if (!el) return null;
    if (!state.charts[id]) {
      state.charts[id] = echarts.init(el, null, { renderer: "canvas" });
    }
    return state.charts[id];
  }

  function resizeVisibleCharts() {
    requestAnimationFrame(() => {
      Object.values(state.charts).forEach((ch) => {
        try {
          if (ch && !ch.isDisposed()) ch.resize();
        } catch (_) {}
      });
    });
  }

  function setRulerPin(pinId, aqi) {
    const el = $(pinId);
    if (!el) return;
    const pct = aqi === null || aqi === undefined || Number.isNaN(Number(aqi))
      ? 0
      : Math.max(1, Math.min(99, (Math.min(500, Math.max(0, Number(aqi))) / 500) * 100));
    el.style.left = `${pct}%`;
  }

  // --- Theme & Insets ---
  function applyTheme(theme) {
    state.theme = theme === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", state.theme);
    const moon = $("icon-moon");
    const sun = $("icon-sun");
    if (state.theme === "dark") {
      moon.setAttribute("hidden", "");
      sun.removeAttribute("hidden");
    } else {
      moon.removeAttribute("hidden");
      sun.setAttribute("hidden", "");
    }
    savePref("aqi_theme", state.theme);
    try {
      if (bridge && typeof bridge.setTheme === "function") bridge.setTheme(state.theme);
    } catch (_) {}
    redrawAllRenderedCharts();
  }

  function setSyncUI(status, labelText) {
    state.syncStatus = status;
    const dot = $("sync-dot");
    dot.className = `sync-dot ${status}`;
    $("sync-label").textContent = labelText;
  }

  window.__setSafeInsets = (topPx, bottomPx) => {
    document.documentElement.style.setProperty("--sat", `${Math.max(0, topPx || 0)}px`);
    document.documentElement.style.setProperty("--sab", `${Math.max(0, bottomPx || 0)}px`);
    resizeVisibleCharts();
  };

  window.__handleBackPressed = () => {
    if (!$("fig-lightbox").hidden) {
      $("fig-lightbox").hidden = true;
      return true;
    }
    if (!$("search-backdrop").hidden) {
      $("search-backdrop").hidden = true;
      return true;
    }
    if (!$("peek-backdrop").hidden) {
      $("peek-backdrop").hidden = true;
      return true;
    }
    if (!$("info-backdrop").hidden) {
      $("info-backdrop").hidden = true;
      return true;
    }
    if (state.activeTab !== "map") {
      switchTab("map");
      return true;
    }
    return false;
  };

  // --- Network helpers ---
  async function fetchJsonWithTimeout(url, opts = {}, timeoutMs = 22000) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...opts, signal: ctrl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } finally {
      clearTimeout(t);
    }
  }

  async function apiGet(path, timeoutMs = 25000) {
    return fetchJsonWithTimeout(`${API_BASE}${path}`, {}, timeoutMs);
  }

  async function apiPost(path, body, timeoutMs = 30000) {
    return fetchJsonWithTimeout(
      `${API_BASE}${path}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      timeoutMs
    );
  }

  // --- Pinned Cities ---
  function loadPinned() {
    const raw = loadPref("aqi_pinned_cities");
    if (!raw) return;
    try {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr) && arr.length > 0) state.pinned = arr.slice(0, 12);
    } catch (_) {}
  }

  function togglePin(cityKey) {
    haptic("click");
    const idx = state.pinned.indexOf(cityKey);
    const meta = state.citiesByKey[cityKey];
    const name = meta ? meta.display_name : cityKey.split(",")[0];
    if (idx >= 0) {
      state.pinned.splice(idx, 1);
      showToast(`Removed ${name} from pinned cities`);
    } else {
      state.pinned.unshift(cityKey);
      if (state.pinned.length > 10) state.pinned.pop();
      showToast(`Pinned ${name}`);
    }
    savePref("aqi_pinned_cities", JSON.stringify(state.pinned));
    renderPinnedBar();
    updateForecastPinBtn();
    if (state.peekCityKey === cityKey) {
      $("btn-peek-pin").textContent = state.pinned.includes(cityKey) ? "Unpin" : "Pin city";
    }
  }

  function renderPinnedBar() {
    const bar = $("pinned-cities-bar");
    if (!bar) return;
    if (state.pinned.length === 0) {
      bar.innerHTML = `<span class="panel-note" style="padding:4px 0;">Tap the star button to pin favorite cities here.</span>`;
      return;
    }
    bar.innerHTML = state.pinned
      .map((ck) => {
        const meta = state.citiesByKey[ck];
        const label = meta ? meta.display_name : ck.split(",")[0];
        const dotColor = meta && meta.latest_category ? aqiFill(meta.latest_category) : chartColors().dim;
        const active = ck === state.selectedCity ? "active" : "";
        return `<button type="button" class="chip ${active}" data-pin-city="${esc(ck)}">
          <span class="chip-dot" style="background:${active ? "#ffffff" : dotColor}"></span>
          <span>${esc(label)}</span>
        </button>`;
      })
      .join("");
    bar.querySelectorAll("[data-pin-city]").forEach((btn) => {
      btn.addEventListener("click", () => {
        haptic("click");
        openCityForecast(btn.getAttribute("data-pin-city"), state.forecastDate, false);
      });
    });
  }

  function updateForecastPinBtn() {
    const btn = $("btn-fc-pin");
    if (!btn) return;
    const pinned = state.pinned.includes(state.selectedCity);
    btn.classList.toggle("pinned", pinned);
    const poly = btn.querySelector("polygon");
    if (poly) poly.setAttribute("fill", pinned ? "currentColor" : "none");
  }

  // --- Navigation ---
  function switchTab(tab) {
    if (state.activeTab === tab) return;
    hideAllTips();
    haptic("click");
    state.activeTab = tab;
    document.querySelectorAll(".tab-panel").forEach((p) => {
      p.classList.toggle("active", p.id === `tab-${tab}`);
    });
    document.querySelectorAll(".nav-item").forEach((btn) => {
      const isAct = btn.getAttribute("data-tab") === tab;
      btn.classList.toggle("active", isAct);
      if (isAct) btn.setAttribute("aria-current", "page");
      else btn.removeAttribute("aria-current");
    });
    $("viewport").scrollTop = 0;

    if (tab === "map") {
      renderMapSection();
    } else if (tab === "forecast") {
      renderPinnedBar();
      if (state.currentForecast && state.currentForecast.city_key === state.selectedCity) {
        renderForecastView(state.currentForecast, state.currentHistory);
      } else {
        openCityForecast(state.selectedCity, state.forecastDate, false);
      }
    } else if (tab === "lab") {
      if (state.labView === "hourly") {
        loadHourly(state.hourlyCity);
      } else {
        syncSimHeader();
        if (state.currentSim) renderSimResult(state.currentSim);
      }
    } else if (tab === "naqi") {
      computeAndRenderNAQI();
    } else if (tab === "bench") {
      renderBenchTab();
    }
    resizeVisibleCharts();
  }

  // --- Data Indexing ---
  function indexCities(list) {
    state.cities = Array.isArray(list) ? list : [];
    state.citiesByKey = {};
    state.cities.forEach((c) => {
      state.citiesByKey[c.city_key] = c;
    });
  }

  // --- Tab 1: Map ---
  function renderMapSection() {
    const snap = state.mapsCache[state.mapDate];
    if (snap) renderMapSnapshot(snap);
    renderAirShedChart();
    renderRankings();
  }

  async function selectMapDate(dateStr) {
    state.mapDate = dateStr;
    $("map-date-input").value = dateStr;
    $("map-active-date").textContent = dateStr;
    document.querySelectorAll("[data-map-date]").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-map-date") === dateStr);
    });
    const isPreset = ["2026-11-30", "2026-11-09", "2026-08-15", "2026-01-10"].includes(dateStr);
    $("map-date-chip-label").textContent = isPreset ? "Pick date" : dateStr.slice(5);
    document.querySelector(".chip-date").classList.toggle("active", !isPreset);

    if (state.mapsCache[dateStr]) {
      renderMapSnapshot(state.mapsCache[dateStr]);
      return;
    }
    $("map-subtitle").textContent = `Fetching snapshot for ${dateStr}…`;
    setSyncUI("syncing", "Syncing");
    try {
      const snap = await apiGet(`/api/map?date=${encodeURIComponent(dateStr)}`);
      state.mapsCache[dateStr] = snap;
      setSyncUI("live", "Live");
      renderMapSnapshot(snap);
    } catch (_) {
      setSyncUI("offline", "Snapshot");
      $("map-subtitle").textContent = "Could not fetch that date while offline. Showing cached presets.";
      showToast("Connect to load custom historical dates");
    }
  }

  function renderMapSnapshot(snap) {
    if (!snap) return;
    const meanVal = snap.national_mean_aqi;
    const meanBucket = meanVal !== null && meanVal !== undefined ? window.CPCB_NAQI.aqiToBucket(meanVal) : null;
    $("sum-mean").textContent = fmt(meanVal, 0);
    $("sum-mean").style.color = meanBucket ? aqiText(meanBucket.name) : "";
    $("sum-mean-cat").textContent = meanBucket ? meanBucket.name : "No data";
    $("sum-reporting").textContent = `${snap.n_cities}`;
    $("sum-total").textContent = `of ${snap.n_total_cities || state.cities.length} cities`;
    if (snap.national_max) {
      $("sum-peak").textContent = fmt(snap.national_max.aqi, 0);
      $("sum-peak").style.color = aqiText(snap.national_max.category);
      $("sum-peak-city").textContent = snap.national_max.name;
    } else {
      $("sum-peak").textContent = "—";
      $("sum-peak-city").textContent = "—";
    }
    const nMissing = (snap.missing_forecast_cities || []).length;
    $("map-subtitle").textContent = `${snap.n_cities} reporting, ${nMissing} non-reporting forecastable`;
    $("donut-note").textContent = `Share across ${snap.n_cities} cities on ${snap.date}`;

    renderIndiaMap(snap);
    renderBucketDonut(snap);
  }

  function renderIndiaMap(snap) {
    const ch = getChart("chart-india-map");
    if (!ch || !state.geoLoaded) return;
    ch.resize();
    const c = chartColors();

    const activePts = (snap.points || []).map((p) => {
      const isHub = Boolean(HUB_LABELS[p.name]);
      return {
        name: p.name,
        value: [p.lon, p.lat, p.aqi],
        city_key: p.city_key,
        raw: p,
        itemStyle: {
          color: aqiFill(p.category),
          borderColor: isDark() ? "#0f1618" : "#ffffff",
          borderWidth: 0.85,
          opacity: 0.94,
        },
        symbolSize: Math.max(5.5, Math.min(14.5, 4.2 + Math.sqrt(Math.max(p.aqi, 10)) * 0.48)),
        label: state.showLabels && isHub
          ? {
              show: true,
              formatter: p.name,
              position: HUB_LABELS[p.name] || "right",
              fontSize: 8.8,
              fontWeight: 600,
              fontFamily: FONT_STACK,
              color: c.ink,
              backgroundColor: isDark() ? "rgba(17,23,25,0.82)" : "rgba(255,255,255,0.86)",
              padding: [1, 2.5],
              borderRadius: 2,
              distance: 3.5,
            }
          : { show: false },
      };
    });

    const missingPts = state.showMissing
      ? (snap.missing_forecast_cities || []).map((m) => ({
          name: m.name,
          value: [m.lon, m.lat, m.last_aqi || 0],
          city_key: m.city_key,
          raw: { ...m, isMissing: true },
          symbolSize: 5.5,
          itemStyle: {
            color: "transparent",
            borderColor: c.muted,
            borderWidth: 1.2,
          },
        }))
      : [];

    const option = {
      animation: false,
      backgroundColor: "transparent",
      tooltip: {
        ...tooltipCfg(),
        trigger: "item",
        formatter: (params) => {
          const d = params.data && params.data.raw;
          if (!d) return "";
          if (d.isMissing) {
            return `<strong>${esc(d.name)}</strong><br/>No recent reading on this date<br/>Last: ${d.last_aqi ? fmt(d.last_aqi, 0) : "—"}`;
          }
          return `<strong>${esc(d.name)}</strong><br/>AQI ${fmt(d.aqi, 0)} (${esc(d.category)})<br/>Tap for details`;
        },
      },
      geo: {
        map: "india",
        roam: state.mapRoam,
        scaleLimit: { min: 1, max: 6 },
        zoom: 1.18,
        center: [82.6, 22.8],
        itemStyle: {
          areaColor: c.mapFill,
          borderColor: c.mapBorder,
          borderWidth: 0.75,
        },
        emphasis: {
          label: { show: false },
          itemStyle: { areaColor: c.mapHover },
        },
      },
      series: [
        {
          name: "Non-reporting",
          type: "scatter",
          coordinateSystem: "geo",
          data: missingPts,
          z: 2,
        },
        {
          name: "Reporting",
          type: "scatter",
          coordinateSystem: "geo",
          data: activePts,
          z: 4,
          emphasis: { scale: 1.35 },
        },
      ],
    };
    ch.setOption(option, true);
    ch.off("click");
    ch.on("click", (params) => {
      if (params.data && params.data.city_key) {
        haptic("click");
        openPeekSheet(params.data.raw);
      }
    });
  }

  function renderBucketDonut(snap) {
    const ch = getChart("chart-bucket-donut");
    if (!ch || !snap) return;
    const c = chartColors();
    const order = ["Good", "Satisfactory", "Moderate", "Poor", "Very Poor", "Severe"];
    const data = order
      .map((name) => ({
        name,
        value: (snap.bucket_counts && snap.bucket_counts[name]) || 0,
        itemStyle: { color: aqiFill(name), borderColor: c.surface, borderWidth: 2 },
      }))
      .filter((d) => d.value > 0);

    ch.setOption({
      ...animCfg(),
      tooltip: {
        ...tooltipCfg(),
        trigger: "item",
        formatter: (p) => `<strong>${esc(p.name)}</strong><br/>${p.value} cities (${p.percent}%)`,
      },
      legend: {
        orient: "vertical",
        right: 6,
        top: "middle",
        itemWidth: 10,
        itemHeight: 10,
        textStyle: { color: c.muted, fontSize: 12, fontFamily: FONT_STACK },
        formatter: (name) => {
          const val = (snap.bucket_counts && snap.bucket_counts[name]) || 0;
          return `${name}  ${val}`;
        },
      },
      series: [
        {
          type: "pie",
          radius: ["48%", "76%"],
          center: ["33%", "50%"],
          avoidLabelOverlap: false,
          label: {
            show: true,
            position: "center",
            formatter: `${snap.n_cities}\ncities`,
            fontSize: 13,
            fontWeight: 700,
            lineHeight: 17,
            fontFamily: FONT_STACK,
            color: c.ink,
          },
          labelLine: { show: false },
          data,
        },
      ],
    }, true);
  }

  function renderAirShedChart() {
    const ch = getChart("chart-airshed");
    const rows = state.overview && state.overview.eda && state.overview.eda.airshed_stats_2024_2026;
    if (!ch || !rows || !rows.length) return;
    const c = chartColors();
    const sorted = [...rows].sort((a, b) => a.mean_aqi - b.mean_aqi);
    ch.setOption({
      ...animCfg(),
      tooltip: {
        ...tooltipCfg(),
        trigger: "axis",
        axisPointer: { type: "shadow" },
        formatter: (arr) => {
          const r = sorted[arr[0].dataIndex];
          return `<strong>${esc(humanAirshed(r.airshed))}</strong><br/>Mean AQI: ${fmt(r.mean_aqi, 1)}<br/>Poor+ days: ${fmt(r.pct_poor_plus, 1)}%<br/>Cities: ${r.cities}`;
        },
      },
      grid: { left: 92, right: 34, top: 8, bottom: 20 },
      xAxis: {
        type: "value",
        splitLine: { lineStyle: { color: c.grid } },
        axisLabel: { color: c.dim, fontSize: 11, fontFamily: FONT_STACK },
      },
      yAxis: {
        type: "category",
        data: sorted.map((r) => humanAirshed(r.airshed)),
        axisLine: { lineStyle: { color: c.axis } },
        axisTick: { show: false },
        axisLabel: { color: c.ink, fontSize: 11.5, fontFamily: FONT_STACK },
      },
      series: [
        {
          type: "bar",
          barMaxWidth: 14,
          data: sorted.map((r) => {
            const b = window.CPCB_NAQI.aqiToBucket(r.mean_aqi);
            return { value: Math.round(r.mean_aqi * 10) / 10, itemStyle: { color: aqiFill(b.name), borderRadius: [0, 3, 3, 0] } };
          }),
          label: {
            show: true,
            position: "right",
            color: c.muted,
            fontSize: 11,
            fontWeight: 600,
            fontFamily: FONT_STACK,
            formatter: (p) => fmt(p.value, 0),
          },
        },
      ],
    }, true);
  }

  function renderRankings() {
    const eda = state.overview && state.overview.eda;
    if (!eda) return;
    const rows = state.rankView === "hotspots" ? eda.top_15_polluted_cities : eda.top_15_cleanest_cities;
    const wrap = $("rank-list");
    wrap.innerHTML = (rows || [])
      .slice(0, 10)
      .map((r, i) => {
        const b = window.CPCB_NAQI.aqiToBucket(r.mean_aqi);
        return `<button type="button" class="rank-row" data-rank-city="${esc(r.city_key)}">
          <span class="rank-idx">${i + 1}</span>
          <span class="rank-main">
            <span class="rank-city">${esc(r.display_name)}</span>
            <span class="rank-state">${esc(citySubline(r.display_name, r.state, r.airshed))}</span>
          </span>
          <span class="rank-score">
            <span class="rank-aqi" style="color:${aqiText(b.name)}">${fmt(r.mean_aqi, 0)}</span>
            <span class="rank-cat" style="color:${aqiText(b.name)}">${esc(b.name)}</span>
          </span>
        </button>`;
      })
      .join("");
    wrap.querySelectorAll("[data-rank-city]").forEach((btn) => {
      btn.addEventListener("click", () => {
        haptic("click");
        openCityForecast(btn.getAttribute("data-rank-city"), state.forecastDate, true);
      });
    });
  }

  // --- City Peek Sheet (on Map tap) ---
  function openPeekSheet(d) {
    hideAllTips();
    state.peekCityKey = d.city_key;
    $("peek-title").textContent = d.name || d.display_name || d.city_key;
    $("peek-sub").textContent = citySubline(d.name || d.display_name, d.state, d.airshed);
    const isPinned = state.pinned.includes(d.city_key);
    $("btn-peek-pin").textContent = isPinned ? "Unpin" : "Pin city";

    if (d.isMissing) {
      $("peek-body").innerHTML = `
        <div class="peek-hero">
          <div>
            <span class="summary-label">No reading in 3-day window</span>
            <div class="peek-aqi" style="color:${chartColors().muted}">—</div>
          </div>
          <span class="summary-sub">Last: ${d.last_aqi ? fmt(d.last_aqi, 0) : "—"}<br/>${esc(d.last_date || "")}</span>
        </div>
        <p class="panel-note">2026 forecast model is available for this city using its trailing causal features.</p>`;
    } else {
      const col = aqiText(d.category);
      const bg = aqiBg(d.category);
      $("peek-body").innerHTML = `
        <div class="peek-hero">
          <div>
            <span class="summary-label">Official 4 p.m. AQI (${esc(d.date)})</span>
            <div class="peek-aqi" style="color:${col}">${fmt(d.aqi, 0)}</div>
          </div>
          <span class="band-pill" style="background:${bg};color:${col}">${esc(d.category)}</span>
        </div>
        <div class="reading-grid">
          <div class="reading-cell"><span class="reading-name">Dominant</span><span class="reading-val">${esc(d.dominant || "—")}</span></div>
          <div class="reading-cell"><span class="reading-name">PM2.5</span><span class="reading-val">${d.pm25 !== null && d.pm25 !== undefined ? `${fmt(d.pm25, 0)} µg/m³` : "—"}</span></div>
          <div class="reading-cell"><span class="reading-name">PM10</span><span class="reading-val">${d.pm10 !== null && d.pm10 !== undefined ? `${fmt(d.pm10, 0)} µg/m³` : "—"}</span></div>
          <div class="reading-cell"><span class="reading-name">Wind</span><span class="reading-val">${d.wind_speed !== null && d.wind_speed !== undefined ? `${fmt(d.wind_speed, 1)} m/s` : "—"}</span></div>
        </div>`;
    }
    $("btn-peek-open").disabled = d.has_2026_features === false;
    $("btn-peek-open").textContent = d.has_2026_features === false ? "Historical only" : "Open forecast";
    $("peek-backdrop").hidden = false;
  }

  // --- City Picker Sheet (327 cities) ---
  function hideAllTips() {
    Object.values(state.charts).forEach((ch) => {
      try {
        if (ch && !ch.isDisposed()) ch.dispatchAction({ type: "hideTip" });
      } catch (_) {}
    });
  }

  function openCityPicker(target) {
    hideAllTips();
    state.pickerTarget = target;
    $("search-sheet-title").textContent =
      target === "hourly"
        ? "Hourly forecast city"
        : target === "sim"
        ? "Simulator city"
        : "Choose a city";
    $("city-search-input").value = "";
    if (target === "hourly") {
      state.cityFilter = "hourly";
    } else if (target === "sim") {
      state.cityFilter = "forecast";
    } else {
      state.cityFilter = "all";
    }
    document.querySelectorAll("#search-filter-chips .chip").forEach((c) => {
      c.classList.toggle("active", c.getAttribute("data-city-filter") === state.cityFilter);
    });
    renderCityPickerList();
    $("search-backdrop").hidden = false;
    setTimeout(() => {
      try {
        $("city-search-input").focus();
      } catch (_) {}
    }, 120);
  }

  function renderCityPickerList() {
    const q = ($("city-search-input").value || "").trim().toLowerCase();
    const filt = state.cityFilter;
    const rows = state.cities.filter((c) => {
      if (filt === "pinned" && !state.pinned.includes(c.city_key)) return false;
      if (filt === "forecast" && !c.has_2026_features) return false;
      if (filt === "hourly" && !c.has_hourly_model) return false;
      if (filt === "IGP" && !String(c.airshed || "").startsWith("IGP")) return false;
      if (!q) return true;
      return (
        String(c.display_name || "").toLowerCase().includes(q) ||
        String(c.state || "").toLowerCase().includes(q) ||
        String(c.airshed || "").toLowerCase().includes(q)
      );
    });
    $("search-sheet-count").textContent = `${rows.length} of ${state.cities.length} cities`;
    const listEl = $("city-search-list");
    if (!rows.length) {
      listEl.innerHTML = `<p class="panel-note" style="padding:20px 0;">No cities match that search. Try clearing the filter chips.</p>`;
      return;
    }
    listEl.innerHTML = rows
      .map((c) => {
        const aqi = c.latest_aqi ?? c.last_recorded_aqi;
        const cat = c.latest_category || (aqi != null ? window.CPCB_NAQI.aqiToBucket(aqi).name : null);
        const dot = cat ? aqiFill(cat) : chartColors().dim;
        const numCol = cat ? aqiText(cat) : chartColors().dim;
        const tag = c.has_hourly_model ? "Hourly + Daily" : c.has_2026_features ? "2026 forecast" : "Historical";
        return `<button type="button" class="city-item" data-pick-city="${esc(c.city_key)}">
          <span class="city-item-left">
            <span class="city-badge-dot" style="background:${dot}"></span>
            <span style="min-width:0;display:flex;flex-direction:column;">
              <span class="city-item-name">${esc(c.display_name)}</span>
              <span class="city-item-meta">${esc(citySubline(c.display_name, c.state, c.airshed))}</span>
            </span>
          </span>
          <span class="city-item-right">
            <span class="city-item-aqi" style="color:${numCol}">${aqi != null ? fmt(aqi, 0) : "—"}</span>
            <span class="city-item-tag">${esc(tag)}</span>
          </span>
        </button>`;
      })
      .join("");
    listEl.querySelectorAll("[data-pick-city]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const ck = btn.getAttribute("data-pick-city");
        haptic("click");
        $("search-backdrop").hidden = true;
        if (state.pickerTarget === "hourly") {
          state.hourlyCity = ck;
          loadHourly(ck);
        } else if (state.pickerTarget === "sim") {
          state.simCity = ck;
          syncSimHeader();
          showToast(`Selected ${state.citiesByKey[ck]?.display_name || ck} for simulation`);
        } else {
          openCityForecast(ck, state.forecastDate, true);
        }
      });
    });
  }

  // --- Tab 2: Forecast Studio ---
  async function openCityForecast(cityKey, anchorDate, navigate = false) {
    state.selectedCity = cityKey;
    state.forecastDate = anchorDate || state.latestDate;
    $("fc-date-input").value = state.forecastDate;
    const isLatest = state.forecastDate === state.latestDate;
    const isDiwali = state.forecastDate === "2026-11-08";
    $("btn-fc-latest").classList.toggle("active", isLatest);
    $("btn-fc-diwali").classList.toggle("active", isDiwali);
    $("fc-date-chip-label").textContent = !isLatest && !isDiwali ? state.forecastDate.slice(5) : "Pick 2026 date";
    $("fc-date-input").closest(".chip-date").classList.toggle("active", !isLatest && !isDiwali);

    const meta = state.citiesByKey[cityKey];
    $("fc-picker-name").textContent = meta ? meta.display_name : cityKey.split(",")[0];
    $("fc-picker-state").textContent = meta ? citySubline(meta.display_name, meta.state, meta.airshed) : "";
    updateForecastPinBtn();
    renderPinnedBar();

    if (navigate && state.activeTab !== "forecast") {
      switchTab("forecast");
      return;
    }

    const fKey = `${cityKey}|${state.forecastDate}`;
    const notice = $("fc-notice");
    notice.hidden = true;

    if (state.forecastCache[fKey] && state.historyCache[cityKey]) {
      state.currentForecast = state.forecastCache[fKey];
      state.currentHistory = state.historyCache[cityKey];
      renderForecastView(state.currentForecast, state.currentHistory);
      return;
    }

    $("fc-anchor-date").textContent = `Loading ${state.forecastDate}…`;
    setSyncUI("syncing", "Syncing");
    try {
      const [fc, hist] = await Promise.all([
        state.forecastCache[fKey]
          ? Promise.resolve(state.forecastCache[fKey])
          : apiGet(`/api/city/${encodeURIComponent(cityKey)}/forecast?date=${encodeURIComponent(state.forecastDate)}`),
        state.historyCache[cityKey]
          ? Promise.resolve(state.historyCache[cityKey])
          : apiGet(`/api/city/${encodeURIComponent(cityKey)}/history?days=120`),
      ]);
      state.forecastCache[fKey] = fc;
      state.historyCache[cityKey] = hist;
      state.currentForecast = fc;
      state.currentHistory = hist;
      setSyncUI("live", "Live");
      renderForecastView(fc, hist);
    } catch (_) {
      setSyncUI("offline", "Snapshot");
      notice.textContent = "Showing offline snapshot — connect to load live forecasts for any of the 311 cities and dates.";
      notice.hidden = false;
      if (state.forecastCache[fKey]) {
        state.currentForecast = state.forecastCache[fKey];
        renderForecastView(state.currentForecast, state.historyCache[cityKey] || state.currentHistory);
      } else {
        showToast("Live server unreachable for this city");
      }
    }
  }

  function renderForecastView(fc, hist) {
    if (!fc) return;
    $("fc-picker-name").textContent = fc.display_name || fc.city_key;
    $("fc-picker-state").textContent = citySubline(fc.display_name, fc.state, fc.airshed);
    $("fc-anchor-date").textContent = `Anchor ${fc.anchor_date}`;
    $("fc-hero-aqi").textContent = fmt(fc.anchor_aqi, 0);
    $("fc-hero-aqi").style.color = aqiText(fc.anchor_category);

    const badge = $("fc-hero-badge");
    badge.textContent = fc.anchor_category;
    badge.style.background = aqiBg(fc.anchor_category);
    badge.style.color = aqiText(fc.anchor_category);
    $("fc-hero-dom").textContent = `Dominant: ${fc.dominant_pollutant || "—"}`;
    setRulerPin("fc-ruler-pin", fc.anchor_aqi);

    const h1 = (fc.forecasts || [])[0];
    if (h1) {
      $("fc-t1-val").textContent = fmt(h1.ensemble_aqi, 0);
      $("fc-t1-val").style.color = aqiText(h1.category);
      $("fc-t1-band").textContent = `80%: ${fmt(h1.conformal_lo80, 0)}–${fmt(h1.conformal_hi80, 0)}`;
      $("fc-advisory").textContent = h1.advisory || "";
    }

    // 3 Horizon cards
    $("fc-horizon-grid").innerHTML = (fc.forecasts || [])
      .map((f) => {
        const col = aqiText(f.category);
        const bt =
          f.actual_aqi !== null && f.actual_aqi !== undefined
            ? `<div class="hz-backtest">Actual ${fmt(f.actual_aqi, 0)} (err ${fmt(f.abs_error, 1)})</div>`
            : "";
        return `<div class="hz-card" style="border-top-color:${aqiFill(f.category)}">
          <span class="hz-label">t+${f.horizon_days}d</span>
          <span class="hz-date">${esc(f.target_date.slice(5))}</span>
          <strong class="hz-val" style="color:${col}">${fmt(f.ensemble_aqi, 0)}</strong>
          <span class="hz-cat" style="color:${col}">${esc(f.category)}</span>
          <span class="hz-range">${fmt(f.conformal_lo80, 0)}–${fmt(f.conformal_hi80, 0)}</span>
          <div class="hz-votes">
            <span>LGBM</span><span>${fmt(f.models.lightgbm, 0)}</span>
            <span>XGB</span><span>${fmt(f.models.xgboost, 0)}</span>
            <span>CatB</span><span>${fmt(f.models.catboost, 0)}</span>
            <span>VayuNet</span><span>${fmt(f.models.vayunet_dl, 0)}</span>
          </div>
          ${bt}
        </div>`;
      })
      .join("");

    // Alerts strip
    const al = fc.exceedance_alerts_h1 || {};
    $("fc-alert-strip").innerHTML = [
      { label: "Poor+ (≥201)", val: al.poor_plus_ge_201_pct, cat: "Poor" },
      { label: "V. Poor+ (≥301)", val: al.very_poor_plus_ge_301_pct, cat: "Very Poor" },
      { label: "Severe (≥401)", val: al.severe_ge_401_pct, cat: "Severe" },
    ]
      .map(
        (x) => `<div class="alert-tile">
          <span class="alert-tile-label">${x.label}</span>
          <strong class="alert-tile-val" style="color:${x.val >= 25 ? aqiText(x.cat) : chartColors().ink}">${fmt(x.val, 1)}%</strong>
        </div>`
      )
      .join("");

    // Anchor readings grid
    const s = fc.snapshot || {};
    const fields = [
      ["PM2.5", s.pm25, "µg/m³", 0],
      ["PM10", s.pm10, "µg/m³", 0],
      ["NO₂", s.no2, "µg/m³", 0],
      ["SO₂", s.so2, "µg/m³", 0],
      ["CO", s.co, "mg/m³", 2],
      ["Ozone", s.o3, "µg/m³", 0],
      ["Temp", s.temp_c, "°C", 1],
      ["Humidity", s.rh, "%", 0],
      ["Wind", s.wind_speed, "m/s", 1],
      ["Rain", s.rain_mm, "mm", 1],
      ["Upwind AQI", s.upwind_aqi, "", 0],
      ["Neighbor AQI", s.nbr_aqi_idw, "", 0],
    ];
    $("fc-readings-grid").innerHTML = fields
      .map(
        ([k, v, u, d]) =>
          `<div class="reading-cell"><span class="reading-name">${k}</span><span class="reading-val">${v !== null && v !== undefined ? `${fmt(v, d)}${u ? " " + u : ""}` : "—"}</span></div>`
      )
      .join("");

    renderFanChart(fc, hist);
    renderLocalShap(fc);
    renderBucketProbs(fc);
    if (hist) {
      renderSeasonalityChart(hist);
      renderYearlyChart(hist);
    }
  }

  function renderFanChart(fc, hist) {
    const ch = getChart("chart-fc-fan");
    if (!ch) return;
    const c = chartColors();
    const recent = ((hist && hist.recent_history) || []).filter((r) => r.date <= fc.anchor_date).slice(-45);
    const dates = recent.map((r) => r.date);
    const obs = recent.map((r) => r.aqi);
    const fcs = fc.forecasts || [];

    const allDates = [...dates, ...fcs.map((f) => f.target_date)];
    const obsSeries = [...obs, ...fcs.map(() => null)];
    const lastObs = obs.length ? obs[obs.length - 1] : fc.anchor_aqi;
    const fcLine = new Array(Math.max(0, dates.length - 1)).fill(null).concat([lastObs], fcs.map((f) => f.ensemble_aqi));
    const bandBase = new Array(Math.max(0, dates.length - 1)).fill(null).concat([lastObs], fcs.map((f) => f.conformal_lo80));
    const bandWidth = new Array(Math.max(0, dates.length - 1)).fill(null).concat([0], fcs.map((f) => Math.max(0, f.conformal_hi80 - f.conformal_lo80)));
    const actuals = new Array(dates.length).fill(null).concat(fcs.map((f) => f.actual_aqi));
    const hasActuals = actuals.some((v) => v !== null && v !== undefined);

    const series = [
      {
        name: "Conformal low",
        type: "line",
        stack: "conf",
        data: bandBase,
        lineStyle: { opacity: 0 },
        symbol: "none",
        silent: true,
        tooltip: { show: false },
      },
      {
        name: "80% band",
        type: "line",
        stack: "conf",
        data: bandWidth,
        lineStyle: { opacity: 0 },
        areaStyle: { color: c.band },
        symbol: "none",
        silent: true,
        tooltip: { show: false },
      },
      {
        name: "Observed",
        type: "line",
        data: obsSeries,
        smooth: 0.2,
        symbol: "none",
        itemStyle: { color: c.obs },
        lineStyle: { color: c.obs, width: 2 },
      },
      {
        name: "Forecast",
        type: "line",
        data: fcLine,
        symbol: "circle",
        symbolSize: 6,
        itemStyle: { color: c.accent },
        lineStyle: { color: c.accent, width: 2.2, type: "dashed" },
      },
    ];
    if (hasActuals) {
      series.push({
        name: "Actual backtest",
        type: "scatter",
        data: actuals,
        symbolSize: 7,
        itemStyle: { color: c.bad },
      });
    }

    ch.setOption({
      ...animCfg(),
      tooltip: {
        ...tooltipCfg(),
        trigger: "axis",
      },
      legend: {
        bottom: 0,
        itemWidth: 12,
        itemHeight: 8,
        textStyle: { color: c.muted, fontSize: 11, fontFamily: FONT_STACK },
        data: hasActuals ? ["Observed", "Forecast", "Actual backtest"] : ["Observed", "Forecast"],
      },
      grid: { left: 36, right: 12, top: 14, bottom: 48 },
      xAxis: {
        type: "category",
        data: allDates.map((d) => d.slice(5)),
        axisLine: { lineStyle: { color: c.axis } },
        axisLabel: { color: c.dim, fontSize: 10.5, fontFamily: FONT_STACK },
      },
      yAxis: {
        type: "value",
        splitLine: { lineStyle: { color: c.grid } },
        axisLabel: { color: c.dim, fontSize: 10.5, fontFamily: FONT_STACK },
      },
      series,
    }, true);
  }

  function renderLocalShap(fc) {
    const ch = getChart("chart-fc-shap");
    const drivers = (fc.shap_drivers_h1 || []).slice(0, 10).reverse();
    if (!ch || !drivers.length) return;
    const c = chartColors();
    $("fc-shap-note").textContent = `Base ${fmt(fc.shap_base_value, 1)} AQI. Impacts pushing t+1d higher or lower.`;
    ch.setOption({
      ...animCfg(),
      tooltip: {
        ...tooltipCfg(),
        trigger: "axis",
        axisPointer: { type: "shadow" },
        formatter: (arr) => {
          const d = drivers[arr[0].dataIndex];
          return `<strong>${esc(humanFeature(d.feature))}</strong><br/>Value: ${d.value ?? "—"}<br/>Impact: ${d.shap_impact >= 0 ? "+" : ""}${fmt(d.shap_impact, 1)} AQI`;
        },
      },
      grid: { left: 118, right: 28, top: 8, bottom: 22 },
      xAxis: {
        type: "value",
        splitLine: { lineStyle: { color: c.grid } },
        axisLabel: { color: c.dim, fontSize: 10.5, fontFamily: FONT_STACK },
      },
      yAxis: {
        type: "category",
        data: drivers.map((d) => humanFeature(d.feature)),
        axisLine: { lineStyle: { color: c.axis } },
        axisTick: { show: false },
        axisLabel: { color: c.ink, fontSize: 11, fontFamily: FONT_STACK },
      },
      series: [
        {
          type: "bar",
          barMaxWidth: 14,
          data: drivers.map((d) => ({
            value: d.shap_impact,
            itemStyle: {
              color: d.shap_impact >= 0 ? aqiFill("Very Poor") : c.accent,
              borderRadius: d.shap_impact >= 0 ? [0, 3, 3, 0] : [3, 0, 0, 3],
            },
          })),
        },
      ],
    }, true);
  }

  function renderBucketProbs(fc) {
    const ch = getChart("chart-fc-probs");
    const probs = fc.bucket_probabilities_h1 || [];
    if (!ch || !probs.length) return;
    const c = chartColors();
    ch.setOption({
      ...animCfg(),
      tooltip: {
        ...tooltipCfg(),
        trigger: "axis",
        axisPointer: { type: "shadow" },
        formatter: (arr) => `${esc(arr[0].name)}: <strong>${fmt(arr[0].value, 1)}%</strong>`,
      },
      grid: { left: 74, right: 38, top: 8, bottom: 18 },
      xAxis: {
        type: "value",
        max: 100,
        splitLine: { lineStyle: { color: c.grid } },
        axisLabel: { color: c.dim, fontSize: 10.5, formatter: "{value}%" },
      },
      yAxis: {
        type: "category",
        data: probs.map((p) => p.bucket),
        axisLine: { lineStyle: { color: c.axis } },
        axisTick: { show: false },
        axisLabel: { color: c.ink, fontSize: 11.5, fontFamily: FONT_STACK },
      },
      series: [
        {
          type: "bar",
          barMaxWidth: 16,
          data: probs.map((p) => ({
            value: p.prob_pct,
            itemStyle: { color: aqiFill(p.bucket), borderRadius: [0, 3, 3, 0] },
          })),
          label: {
            show: true,
            position: "right",
            color: c.muted,
            fontSize: 11,
            fontWeight: 600,
            formatter: (p) => `${fmt(p.value, 1)}%`,
          },
        },
      ],
    }, true);
  }

  function renderSeasonalityChart(hist) {
    const ch = getChart("chart-fc-season");
    const rows = hist.monthly_seasonality || [];
    if (!ch || !rows.length) return;
    const c = chartColors();
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    ch.setOption({
      ...animCfg(),
      tooltip: { ...tooltipCfg(), trigger: "axis" },
      legend: {
        bottom: 0,
        textStyle: { color: c.muted, fontSize: 11, fontFamily: FONT_STACK },
      },
      grid: { left: 36, right: 12, top: 12, bottom: 44 },
      xAxis: {
        type: "category",
        data: rows.map((r) => months[(r.month || 1) - 1]),
        axisLine: { lineStyle: { color: c.axis } },
        axisLabel: { color: c.dim, fontSize: 10.5 },
      },
      yAxis: {
        type: "value",
        splitLine: { lineStyle: { color: c.grid } },
        axisLabel: { color: c.dim, fontSize: 10.5 },
      },
      series: [
        {
          name: "Mean",
          type: "bar",
          barMaxWidth: 14,
          data: rows.map((r) => r.mean_aqi),
          itemStyle: { color: c.accent, borderRadius: [3, 3, 0, 0] },
        },
        {
          name: "90th pct",
          type: "line",
          data: rows.map((r) => r.p90_aqi),
          smooth: 0.25,
          symbol: "circle",
          symbolSize: 4,
          lineStyle: { color: c.bad, width: 2 },
          itemStyle: { color: c.bad },
        },
      ],
    }, true);
  }

  function renderYearlyChart(hist) {
    const ch = getChart("chart-fc-yearly");
    const rows = hist.yearly_trend || [];
    if (!ch || !rows.length) return;
    const c = chartColors();
    ch.setOption({
      ...animCfg(),
      tooltip: { ...tooltipCfg(), trigger: "axis" },
      legend: {
        bottom: 0,
        textStyle: { color: c.muted, fontSize: 11, fontFamily: FONT_STACK },
      },
      grid: { left: 36, right: 12, top: 12, bottom: 44 },
      xAxis: {
        type: "category",
        data: rows.map((r) => String(r.year)),
        axisLine: { lineStyle: { color: c.axis } },
        axisLabel: { color: c.dim, fontSize: 10.5 },
      },
      yAxis: {
        type: "value",
        splitLine: { lineStyle: { color: c.grid } },
        axisLabel: { color: c.dim, fontSize: 10.5 },
      },
      series: [
        {
          name: "Mean AQI",
          type: "line",
          data: rows.map((r) => r.mean_aqi),
          symbol: "circle",
          symbolSize: 5,
          lineStyle: { color: c.accent, width: 2.2 },
          itemStyle: { color: c.accent },
        },
        {
          name: "95th pct",
          type: "line",
          data: rows.map((r) => r.p95_aqi),
          symbol: "circle",
          symbolSize: 4,
          lineStyle: { color: c.warn, width: 1.8, type: "dashed" },
          itemStyle: { color: c.warn },
        },
      ],
    }, true);
  }

  // --- Tab 3: Lab (Hourly & What-If) ---
  async function loadHourly(cityKey) {
    state.hourlyCity = cityKey;
    const meta = state.citiesByKey[cityKey];
    $("hr-picker-name").textContent = meta ? meta.display_name : cityKey.split(",")[0];
    $("hr-picker-state").textContent =
      meta && meta.has_hourly_model
        ? "40-city LightGBM hourly forecast available"
        : "Diurnal profile available (no hourly model)";

    renderHourlyBenchTable();

    if (state.hourlyCache[cityKey]) {
      state.currentHourly = state.hourlyCache[cityKey];
      renderHourlyView(state.currentHourly);
      return;
    }
    setSyncUI("syncing", "Syncing");
    try {
      const data = await apiGet(`/api/city/${encodeURIComponent(cityKey)}/hourly`);
      state.hourlyCache[cityKey] = data;
      state.currentHourly = data;
      setSyncUI("live", "Live");
      renderHourlyView(data);
    } catch (_) {
      setSyncUI("offline", "Snapshot");
      showToast("Connect to load hourly readings for this city");
    }
  }

  function renderHourlyView(data) {
    if (!data) return;
    const strip = $("hr-forecast-strip");
    const fcs = data.hourly_forecasts || [];
    if (fcs.length) {
      strip.innerHTML = fcs
        .map(
          (f) => `<div class="summary-cell">
            <span class="summary-label">+${f.horizon_hours} ${f.horizon_hours === 1 ? "hour" : "hours"}</span>
            <strong class="summary-val" style="color:${aqiText(f.category)}">${fmt(f.predicted_aqi, 0)}</strong>
            <span class="summary-sub">${esc(f.category)}</span>
          </div>`
        )
        .join("");
      strip.hidden = false;
    } else {
      strip.innerHTML = `<div class="summary-cell" style="grid-column:span 2;border-right:0;"><span class="summary-label">Short-horizon hourly forecast</span><span class="summary-sub">Trained on 40 major Indian cities — pick Delhi, Mumbai, or Bengaluru.</span></div>`;
    }

    // 72h + forecast chart
    const chFc = getChart("chart-hourly-fc");
    const obs = data.recent_hourly_72h || [];
    if (chFc && obs.length) {
      const c = chartColors();
      const labels = obs.map((p) => p.ts.slice(5, 16)).concat(fcs.map((f) => f.target_ts.slice(5, 16)));
      const obsVals = obs.map((p) => p.aqi).concat(fcs.map(() => null));
      const fcVals = new Array(Math.max(0, obs.length - 1))
        .fill(null)
        .concat([obs[obs.length - 1].aqi], fcs.map((f) => f.predicted_aqi));

      chFc.setOption({
        ...animCfg(),
        tooltip: { ...tooltipCfg(), trigger: "axis" },
        legend: {
          bottom: 0,
          textStyle: { color: c.muted, fontSize: 11, fontFamily: FONT_STACK },
        },
        grid: { left: 36, right: 12, top: 12, bottom: 44 },
        xAxis: {
          type: "category",
          data: labels.map((s) => s.slice(6)),
          axisLine: { lineStyle: { color: c.axis } },
          axisLabel: { color: c.dim, fontSize: 10 },
        },
        yAxis: {
          type: "value",
          splitLine: { lineStyle: { color: c.grid } },
          axisLabel: { color: c.dim, fontSize: 10.5 },
        },
        series: [
          { name: "Observed", type: "line", data: obsVals, symbol: "none", itemStyle: { color: c.obs }, lineStyle: { color: c.obs, width: 2 } },
          { name: "Forecast", type: "line", data: fcVals, symbol: "circle", symbolSize: 6, lineStyle: { color: c.accent, width: 2.2, type: "dashed" }, itemStyle: { color: c.accent } },
        ],
      }, true);
    }

    // Diurnal profiles by season
    const chD = getChart("chart-diurnal");
    const prof = data.diurnal_profiles_ist || {};
    if (chD && Object.keys(prof).length) {
      const c = chartColors();
      const palette = {
        Winter: aqiFill("Very Poor"),
        "Post-Monsoon": aqiFill("Poor"),
        "Pre-Monsoon": aqiFill("Moderate"),
        Monsoon: c.accent,
        Annual: c.obs,
      };
      const series = Object.keys(prof).map((season) => ({
        name: season,
        type: "line",
        smooth: 0.25,
        symbol: "none",
        data: prof[season],
        lineStyle: { color: palette[season] || c.accent, width: season === "Annual" ? 2.4 : 1.8 },
        itemStyle: { color: palette[season] || c.accent },
      }));
      chD.setOption({
        ...animCfg(),
        tooltip: { ...tooltipCfg(), trigger: "axis" },
        legend: {
          bottom: 0,
          textStyle: { color: c.muted, fontSize: 10.5, fontFamily: FONT_STACK },
        },
        grid: { left: 36, right: 12, top: 12, bottom: 52 },
        xAxis: {
          type: "category",
          data: Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, "0")}:00`),
          axisLine: { lineStyle: { color: c.axis } },
          axisLabel: { color: c.dim, fontSize: 10, interval: 3 },
        },
        yAxis: {
          type: "value",
          splitLine: { lineStyle: { color: c.grid } },
          axisLabel: { color: c.dim, fontSize: 10.5 },
        },
        series,
      }, true);
    }
  }

  function renderHourlyBenchTable() {
    const hm = state.benchmarks && state.benchmarks.hourly && state.benchmarks.hourly.horizons;
    const tbl = $("tbl-hourly-bench");
    if (!tbl || !hm) return;
    const rows = ["1h", "6h", "12h", "24h"].filter((k) => hm[k]);
    tbl.innerHTML = `
      <thead><tr><th>Horizon</th><th class="num">LGBM MAE</th><th class="num">Persist</th><th class="num">Skill</th><th class="num">R²</th></tr></thead>
      <tbody>${rows
        .map((k) => {
          const r = hm[k];
          return `<tr><td>+${k}</td><td class="num">${fmt(r.lgbm_mae, 2)}</td><td class="num">${fmt(r.persistence_mae, 2)}</td><td class="num" style="color:${chartColors().good}">+${fmt(r.mae_skill_vs_persistence_pct, 1)}%</td><td class="num">${fmt(r.lgbm_r2, 3)}</td></tr>`;
        })
        .join("")}</tbody>`;
  }

  function syncSimHeader() {
    const meta = state.citiesByKey[state.simCity];
    $("sim-picker-name").textContent = meta ? meta.display_name : state.simCity.split(",")[0];
    $("sim-picker-state").textContent = `Anchor: ${state.simDate}`;
    $("sim-date-input").value = state.simDate;
  }

  function updateSimSliderLabels() {
    const pct = (v) => `${Number(v) > 0 ? "+" : ""}${v}%`;
    $("sv-pm25").textContent = pct($("sl-pm25").value);
    $("sv-pm10").textContent = pct($("sl-pm10").value);
    $("sv-no2").textContent = pct($("sl-no2").value);
    $("sv-upwind").textContent = pct($("sl-upwind").value);
    const w = Number($("sl-wind").value);
    $("sv-wind").textContent = w <= 0 ? "Actual" : `${fmt(w, 1)} m/s`;
    const r = Number($("sl-rain").value);
    $("sv-rain").textContent = r < 0 ? "Actual" : `${r} mm`;
    const t = Number($("sl-temp").value);
    $("sv-temp").textContent = `${t > 0 ? "+" : ""}${t}°C`;
  }

  async function runSimulation() {
    haptic("click");
    const btn = $("btn-sim-run");
    btn.disabled = true;
    btn.textContent = "Running 4-model ensemble…";
    setSyncUI("syncing", "Syncing");
    const payload = {
      city_key: state.simCity,
      anchor_date: state.simDate,
      pm25_delta_pct: Number($("sl-pm25").value),
      pm10_delta_pct: Number($("sl-pm10").value),
      no2_delta_pct: Number($("sl-no2").value),
      upwind_aqi_delta_pct: Number($("sl-upwind").value),
      wind_speed_override: Number($("sl-wind").value) > 0 ? Number($("sl-wind").value) : null,
      rain_mm_override: Number($("sl-rain").value) >= 0 ? Number($("sl-rain").value) : null,
      temp_delta_c: Number($("sl-temp").value),
      rh_delta_pct: 0,
    };
    try {
      const res = await apiPost("/api/simulate", payload);
      state.currentSim = res;
      setSyncUI("live", "Live");
      renderSimResult(res);
      showToast("Scenario updated");
    } catch (_) {
      setSyncUI("offline", "Snapshot");
      showToast("What-if simulation requires live connection");
    } finally {
      btn.disabled = false;
      btn.textContent = "Run scenario";
    }
  }

  function renderSimResult(res) {
    if (!res) return;
    $("sim-res-note").textContent = `Anchor NAQI: ${fmt(res.baseline_naqi_t0, 0)} → ${res.simulated_naqi_t0 != null ? fmt(res.simulated_naqi_t0, 0) : "—"} (${res.simulated_dominant_pollutant || "—"})`;
    const deltas = res.horizon_deltas || [];
    $("sim-delta-grid").innerHTML = deltas
      .map((d) => {
        const sign = d.delta_aqi > 0 ? "+" : "";
        const col = aqiText(d.simulated_category);
        const dCol = d.delta_aqi <= 0 ? chartColors().good : chartColors().bad;
        return `<div class="hz-card" style="border-top-color:${aqiFill(d.simulated_category)}">
          <span class="hz-label">t+${d.horizon_days}d</span>
          <strong class="hz-val" style="color:${col}">${fmt(d.simulated_aqi, 0)}</strong>
          <span class="hz-range">Base ${fmt(d.baseline_aqi, 0)}</span>
          <span class="hz-cat" style="color:${dCol}">${sign}${fmt(d.delta_aqi, 1)} (${sign}${fmt(d.delta_pct, 1)}%)</span>
        </div>`;
      })
      .join("");

    const ch = getChart("chart-sim");
    if (!ch || !deltas.length) return;
    const c = chartColors();
    ch.setOption({
      ...animCfg(),
      tooltip: { ...tooltipCfg(), trigger: "axis", axisPointer: { type: "shadow" } },
      legend: {
        bottom: 0,
        textStyle: { color: c.muted, fontSize: 11, fontFamily: FONT_STACK },
      },
      grid: { left: 36, right: 12, top: 16, bottom: 44 },
      xAxis: {
        type: "category",
        data: deltas.map((d) => `t+${d.horizon_days}d`),
        axisLine: { lineStyle: { color: c.axis } },
        axisLabel: { color: c.ink, fontSize: 12 },
      },
      yAxis: {
        type: "value",
        splitLine: { lineStyle: { color: c.grid } },
        axisLabel: { color: c.dim, fontSize: 10.5 },
      },
      series: [
        {
          name: "Baseline",
          type: "bar",
          barMaxWidth: 28,
          data: deltas.map((d) => d.baseline_aqi),
          itemStyle: { color: c.baseline, borderRadius: [3, 3, 0, 0] },
        },
        {
          name: "Scenario",
          type: "bar",
          barMaxWidth: 28,
          data: deltas.map((d) => ({
            value: d.simulated_aqi,
            itemStyle: { color: aqiFill(d.simulated_category), borderRadius: [3, 3, 0, 0] },
          })),
        },
      ],
    }, true);
  }

  // --- Tab 4: Offline NAQI Calculator ---
  function readNaqiInputs() {
    const val = (id) => {
      const s = $(id).value.trim();
      return s === "" ? null : Number(s);
    };
    return {
      pm25: val("nq-pm25"),
      pm10: val("nq-pm10"),
      no2: val("nq-no2"),
      so2: val("nq-so2"),
      co: val("nq-co"),
      o3: val("nq-o3"),
      nh3: val("nq-nh3"),
    };
  }

  function computeAndRenderNAQI() {
    const res = window.CPCB_NAQI.computeNAQI(readNaqiInputs());
    state.lastNaqi = res;
    if (res.aqi === null) {
      $("naqi-val").textContent = "—";
      $("naqi-val").style.color = chartColors().dim;
      $("naqi-cat").textContent = "No input";
      $("naqi-cat").style.background = chartColors().inset;
      $("naqi-cat").style.color = chartColors().muted;
      $("naqi-dom").textContent = "Dominant: —";
      setRulerPin("naqi-ruler-pin", 0);
    } else {
      $("naqi-val").textContent = String(res.aqi);
      $("naqi-val").style.color = aqiText(res.category);
      $("naqi-cat").textContent = res.category;
      $("naqi-cat").style.background = aqiBg(res.category);
      $("naqi-cat").style.color = aqiText(res.category);
      $("naqi-dom").textContent = `Dominant: ${res.dominant_pollutant}`;
      setRulerPin("naqi-ruler-pin", res.aqi);
    }
    const ruleEl = $("naqi-rule-badge");
    if (res.meets_cpcb_rule) {
      ruleEl.className = "rule-status ok";
      ruleEl.textContent = `Meets CPCB statutory rule (${res.valid_pollutant_count} pollutants including PM).`;
    } else {
      ruleEl.className = "rule-status warn";
      ruleEl.textContent = res.note || "Requires at least 3 pollutants including PM2.5 or PM10.";
    }
    $("naqi-advisory").textContent = res.advisory || "";

    const ch = getChart("chart-naqi");
    if (!ch) return;
    const c = chartColors();
    const entries = Object.entries(res.sub_indices || {}).sort((a, b) => a[1] - b[1]);
    if (!entries.length) {
      ch.clear();
      return;
    }
    ch.setOption({
      ...animCfg(),
      tooltip: {
        ...tooltipCfg(),
        trigger: "axis",
        axisPointer: { type: "shadow" },
        formatter: (arr) => `${esc(arr[0].name)}: sub-index <strong>${fmt(arr[0].value, 1)}</strong>`,
      },
      grid: { left: 56, right: 36, top: 8, bottom: 20 },
      xAxis: {
        type: "value",
        max: 500,
        splitLine: { lineStyle: { color: c.grid } },
        axisLabel: { color: c.dim, fontSize: 10.5 },
      },
      yAxis: {
        type: "category",
        data: entries.map(([k]) => k),
        axisLine: { lineStyle: { color: c.axis } },
        axisTick: { show: false },
        axisLabel: { color: c.ink, fontSize: 11.5 },
      },
      series: [
        {
          type: "bar",
          barMaxWidth: 18,
          data: entries.map(([k, v]) => ({
            value: v,
            itemStyle: {
              color: aqiFill(window.CPCB_NAQI.aqiToBucket(v).name),
              borderRadius: [0, 3, 3, 0],
              borderColor: k === res.dominant_pollutant ? c.ink : "transparent",
              borderWidth: k === res.dominant_pollutant ? 1.5 : 0,
            },
          })),
          label: {
            show: true,
            position: "right",
            color: c.muted,
            fontSize: 11,
            fontWeight: 600,
            formatter: (p) => fmt(p.value, 0),
          },
        },
      ],
    }, true);
  }

  // --- Tab 5: Benchmarks & Drift ---
  function renderBenchTab() {
    const b = state.benchmarks && state.benchmarks.daily;
    if (!b) return;
    const h1e = b.h1 && b.h1.models && b.h1.models.ensemble;
    const h7e = b.h7 && b.h7.models && b.h7.models.ensemble;
    const conf = b.h1 && b.h1.conformal_80;
    const sp = b.spatial_zero_shot_h1 && b.spatial_zero_shot_h1.overall;

    $("bench-kpis").innerHTML = [
      { l: "t+1d MAE", v: h1e ? fmt(h1e.mae, 2) : "—", s: h1e ? `+${fmt(h1e.mae_skill_vs_pers_pct, 1)}% vs persist` : "" },
      { l: "t+1d R²", v: h1e ? fmt(h1e.r2, 3) : "—", s: h1e ? `Within 1 band: ${fmt(h1e.bucket_within1_acc_pct, 1)}%` : "" },
      { l: "80% coverage", v: conf ? `${fmt(conf.calibrated_coverage_pct, 1)}%` : "—", s: conf ? `Mean width ${fmt(conf.mean_interval_width, 1)}` : "" },
      { l: "t+7d MAE", v: h7e ? fmt(h7e.mae, 2) : "—", s: sp ? `Zero-shot ${fmt(sp.mae, 1)}` : "" },
    ]
      .map(
        (x) => `<div class="summary-cell"><span class="summary-label">${x.l}</span><strong class="summary-val">${x.v}</strong><span class="summary-sub">${x.s}</span></div>`
      )
      .join("");

    renderLeaderboard();
    renderWeightsChart();
    renderAblationChart();
    renderGlobalShapChart();
    renderConformalChart();
    renderDriftChart();
    renderCohortTable();
    renderFiguresGrid();
  }

  function renderLeaderboard() {
    const hz = state.benchmarks?.daily?.[state.benchHz];
    if (!hz || !hz.models) return;
    const labels = {
      ensemble: "Ensemble",
      lightgbm: "LightGBM",
      catboost: "CatBoost",
      xgboost: "XGBoost",
      vayunet: "VayuNet DL",
      ridge: "Ridge",
      persistence: "Persistence",
      seasonal_naive: "Seasonal Naive",
    };
    const keys = Object.keys(hz.models).sort((a, b) => hz.models[a].mae - hz.models[b].mae);
    $("tbl-leaderboard").innerHTML = `
      <thead><tr><th>Model</th><th class="num">MAE</th><th class="num">RMSE</th><th class="num">R²</th><th class="num">Skill</th></tr></thead>
      <tbody>${keys
        .map((k) => {
          const m = hz.models[k];
          return `<tr class="${k === "ensemble" ? "highlight" : ""}">
            <td>${esc(labels[k] || k)}</td>
            <td class="num">${fmt(m.mae, 2)}</td>
            <td class="num">${fmt(m.rmse, 2)}</td>
            <td class="num">${fmt(m.r2, 3)}</td>
            <td class="num">${m.mae_skill_vs_pers_pct >= 0 ? "+" : ""}${fmt(m.mae_skill_vs_pers_pct, 1)}%</td>
          </tr>`;
        })
        .join("")}</tbody>`;
    const sig = hz.significance && hz.significance.ensemble_vs_persistence;
    $("bench-sig-note").textContent = sig
      ? `Diebold-Mariano vs persistence: gain ${fmt(sig.mae_gain_a_over_b, 2)} AQI (95% CI ${fmt(sig.ci95_low, 2)}–${fmt(sig.ci95_high, 2)}, t=${fmt(sig.dm_stat, 1)}).`
      : "";
  }

  function renderWeightsChart() {
    const ch = getChart("chart-weights");
    const d = state.benchmarks?.daily;
    if (!ch || !d) return;
    const c = chartColors();
    const hzs = ["h1", "h3", "h7"];
    const lbls = ["t+1 day", "t+3 days", "t+7 days"];
    const models = [
      { key: "lightgbm", name: "LightGBM", color: c.accent },
      { key: "catboost", name: "CatBoost", color: "#5e7ea6" },
      { key: "xgboost", name: "XGBoost", color: aqiFill("Moderate") },
      { key: "vayunet", name: "VayuNet DL", color: aqiFill("Poor") },
    ];
    ch.setOption({
      ...animCfg(),
      tooltip: {
        ...tooltipCfg(),
        trigger: "axis",
        axisPointer: { type: "shadow" },
        valueFormatter: (v) => `${fmt(v, 1)}%`,
      },
      legend: { bottom: 0, textStyle: { color: c.muted, fontSize: 10.5, fontFamily: FONT_STACK } },
      grid: { left: 40, right: 12, top: 12, bottom: 48 },
      xAxis: { type: "category", data: lbls, axisLine: { lineStyle: { color: c.axis } }, axisLabel: { color: c.ink, fontSize: 11.5 } },
      yAxis: { type: "value", max: 100, splitLine: { lineStyle: { color: c.grid } }, axisLabel: { color: c.dim, fontSize: 10.5, formatter: "{value}%" } },
      series: models.map((m) => ({
        name: m.name,
        type: "bar",
        stack: "w",
        barMaxWidth: 44,
        itemStyle: { color: m.color },
        data: hzs.map((h) => Math.round(((d[h]?.ensemble_weights?.[m.key] || 0) * 100) * 10) / 10),
      })),
    }, true);
  }

  function renderAblationChart() {
    const ch = getChart("chart-ablation");
    const rows = state.benchmarks?.daily?.ablation_h1 || [];
    if (!ch || !rows.length) return;
    const c = chartColors();
    const shortLabels = rows.map((r) =>
      String(r.stage)
        .replace(/^\d+\.\s*/, "")
        .replace("Baseline (y(t))", "")
        .replace("Pollutant Chemistry & Sub-Indices", "+ Chemistry")
        .replace("Meteorological Physics", "+ Met physics")
        .replace("Calendar, Diwali & Monsoon", "+ Calendar")
        .replace("Spatial & Upwind Neighbors", "+ Spatial")
        .replace("Climatology & City/Air-shed IDs", "+ City IDs")
        .replace("Lags & Momentum Only", "Lags only")
        .trim()
    );
    ch.setOption({
      ...animCfg(),
      tooltip: {
        ...tooltipCfg(),
        trigger: "axis",
        formatter: (arr) => {
          const r = rows[arr[0].dataIndex];
          return `<strong>${esc(r.stage)}</strong><br/>Features: ${r.n_features}<br/>Test MAE: ${fmt(r.test_mae, 2)}<br/>Skill: +${fmt(r.skill_vs_pers_pct, 1)}%`;
        },
      },
      grid: { left: 40, right: 16, top: 14, bottom: 56 },
      xAxis: {
        type: "category",
        data: shortLabels,
        axisLine: { lineStyle: { color: c.axis } },
        axisLabel: { color: c.dim, fontSize: 10, rotate: 28 },
      },
      yAxis: {
        type: "value",
        min: 12.5,
        splitLine: { lineStyle: { color: c.grid } },
        axisLabel: { color: c.dim, fontSize: 10.5 },
      },
      series: [
        {
          type: "line",
          data: rows.map((r) => r.test_mae),
          symbol: "circle",
          symbolSize: 7,
          lineStyle: { color: c.accent, width: 2.3 },
          itemStyle: { color: c.accent },
        },
      ],
    }, true);
  }

  function renderGlobalShapChart() {
    const ch = getChart("chart-global-shap");
    const rows = (state.benchmarks?.shap_global_h1 || []).slice(0, 14).reverse();
    if (!ch || !rows.length) return;
    const c = chartColors();
    ch.setOption({
      ...animCfg(),
      tooltip: { ...tooltipCfg(), trigger: "axis", axisPointer: { type: "shadow" } },
      grid: { left: 118, right: 28, top: 8, bottom: 22 },
      xAxis: { type: "value", splitLine: { lineStyle: { color: c.grid } }, axisLabel: { color: c.dim, fontSize: 10.5 } },
      yAxis: {
        type: "category",
        data: rows.map((r) => humanFeature(r.feature)),
        axisLine: { lineStyle: { color: c.axis } },
        axisTick: { show: false },
        axisLabel: { color: c.ink, fontSize: 11 },
      },
      series: [
        {
          type: "bar",
          barMaxWidth: 14,
          data: rows.map((r) => r.mean_abs_shap),
          itemStyle: { color: c.accent, borderRadius: [0, 3, 3, 0] },
        },
      ],
    }, true);
  }

  function renderConformalChart() {
    const ch = getChart("chart-conformal");
    const rows = (state.benchmarks?.daily?.h1?.slices?.by_airshed || []).slice().sort((a, b) => a.cov80_pct - b.cov80_pct);
    if (!ch || !rows.length) return;
    const c = chartColors();
    ch.setOption({
      ...animCfg(),
      tooltip: {
        ...tooltipCfg(),
        trigger: "axis",
        axisPointer: { type: "shadow" },
        formatter: (arr) => {
          const r = rows[arr[0].dataIndex];
          return `<strong>${esc(humanAirshed(r.airshed))}</strong><br/>Coverage: ${fmt(r.cov80_pct, 1)}%<br/>Mean width: ${fmt(r.mean_width80, 1)}`;
        },
      },
      grid: { left: 92, right: 34, top: 10, bottom: 24 },
      xAxis: { type: "value", min: 65, max: 95, splitLine: { lineStyle: { color: c.grid } }, axisLabel: { color: c.dim, fontSize: 10.5, formatter: "{value}%" } },
      yAxis: {
        type: "category",
        data: rows.map((r) => humanAirshed(r.airshed)),
        axisLine: { lineStyle: { color: c.axis } },
        axisTick: { show: false },
        axisLabel: { color: c.ink, fontSize: 11 },
      },
      series: [
        {
          type: "bar",
          barMaxWidth: 13,
          data: rows.map((r) => ({
            value: r.cov80_pct,
            itemStyle: { color: Math.abs(r.cov80_pct - 80) <= 3 ? c.accent : aqiFill("Moderate"), borderRadius: [0, 3, 3, 0] },
          })),
          markLine: {
            silent: true,
            symbol: "none",
            lineStyle: { color: c.bad, type: "dashed", width: 1.5 },
            label: { formatter: "80% target", color: c.bad, fontSize: 10 },
            data: [{ xAxis: 80 }],
          },
        },
      ],
    }, true);
  }

  function renderDriftChart() {
    const ch = getChart("chart-drift");
    const rows = (state.overview?.eda?.drift_jan_nov_matched_months || []).slice().sort((a, b) => a.psi_2024_vs_2026 - b.psi_2024_vs_2026);
    if (!ch || !rows.length) return;
    const c = chartColors();
    ch.setOption({
      ...animCfg(),
      tooltip: {
        ...tooltipCfg(),
        trigger: "axis",
        axisPointer: { type: "shadow" },
        formatter: (arr) => {
          const r = rows[arr[0].dataIndex];
          return `<strong>${esc(humanFeature(r.feature))}</strong><br/>PSI (2024→2026): ${fmt(r.psi_2024_vs_2026, 3)}<br/>Level: ${esc(r.drift_level)}`;
        },
      },
      grid: { left: 92, right: 34, top: 8, bottom: 24 },
      xAxis: { type: "value", splitLine: { lineStyle: { color: c.grid } }, axisLabel: { color: c.dim, fontSize: 10.5 } },
      yAxis: {
        type: "category",
        data: rows.map((r) => humanFeature(r.feature).slice(0, 14)),
        axisLine: { lineStyle: { color: c.axis } },
        axisTick: { show: false },
        axisLabel: { color: c.ink, fontSize: 11 },
      },
      series: [
        {
          type: "bar",
          barMaxWidth: 14,
          data: rows.map((r) => ({
            value: r.psi_2024_vs_2026,
            itemStyle: {
              color:
                r.drift_level === "HIGH"
                  ? aqiFill("Very Poor")
                  : r.drift_level === "MODERATE"
                  ? aqiFill("Moderate")
                  : c.accent,
              borderRadius: [0, 3, 3, 0],
            },
          })),
        },
      ],
    }, true);
  }

  function renderCohortTable() {
    const rows = state.overview?.eda?.yearly_matched_cohort_2022_2026 || [];
    const tbl = $("tbl-cohort");
    if (!tbl || !rows.length) return;
    tbl.innerHTML = `
      <thead><tr><th>Year</th><th class="num">Mean AQI</th><th class="num">Median</th><th class="num">PM2.5</th><th class="num">Poor+ %</th></tr></thead>
      <tbody>${rows
        .map(
          (r) => `<tr><td>${r.year}</td><td class="num">${fmt(r.cohort_mean_aqi, 1)}</td><td class="num">${fmt(r.cohort_median_aqi, 0)}</td><td class="num">${fmt(r.cohort_mean_pm25, 1)}</td><td class="num">${fmt(r.cohort_pct_poor_plus, 1)}%</td></tr>`
        )
        .join("")}</tbody>`;
  }

  function renderFiguresGrid() {
    const grid = $("figure-grid");
    if (!grid || grid.childElementCount > 0) return;
    grid.innerHTML = FIGURES.map(
      (f) => `<button type="button" class="fig-card" data-fig-file="${esc(f.file)}" data-fig-title="${esc(f.title)}">
        <img src="figures/${esc(f.file)}" alt="${esc(f.title)}" loading="lazy" />
        <span class="fig-caption">${esc(f.title)}</span>
      </button>`
    ).join("");
    grid.querySelectorAll("[data-fig-file]").forEach((btn) => {
      btn.addEventListener("click", () => {
        haptic("click");
        $("lightbox-title").textContent = btn.getAttribute("data-fig-title");
        $("lightbox-img").src = `figures/${btn.getAttribute("data-fig-file")}`;
        $("fig-lightbox").hidden = false;
      });
    });
  }

  function redrawAllRenderedCharts() {
    if (state.activeTab === "map") {
      renderMapSection();
    } else if (state.activeTab === "forecast" && state.currentForecast) {
      renderForecastView(state.currentForecast, state.currentHistory);
    } else if (state.activeTab === "lab") {
      if (state.labView === "hourly" && state.currentHourly) {
        renderHourlyView(state.currentHourly);
        renderHourlyBenchTable();
      } else if (state.currentSim) {
        renderSimResult(state.currentSim);
      }
    } else if (state.activeTab === "naqi") {
      computeAndRenderNAQI();
    } else if (state.activeTab === "bench") {
      renderBenchTab();
    }
  }

  // --- Info Sheet & Share ---
  function openInfoSheet() {
    hideAllTips();
    let ver = "1.0.0";
    try {
      if (bridge && typeof bridge.getAppVersion === "function") ver = bridge.getAppVersion();
    } catch (_) {}
    $("info-version").textContent = `Version ${ver}`;
    const statusLabel =
      state.syncStatus === "live"
        ? "Connected (live API)"
        : state.syncStatus === "syncing"
        ? "Waking ML server…"
        : "Offline bundled snapshot";
    $("info-body").innerHTML = `
      <div class="info-row"><span>Sync status</span><strong>${esc(statusLabel)}</strong></div>
      <div class="info-row"><span>Latest CPCB date</span><strong>${esc(state.latestDate)}</strong></div>
      <div class="info-row"><span>Cities loaded</span><strong>${state.cities.length}</strong></div>
      <div class="info-row"><span>Ensemble</span><strong>LGBM, XGB, CatBoost, VayuNet</strong></div>
      <div class="info-row"><span>Forecast server</span><strong>aqi-predictor-ten.vercel.app</strong></div>
      <p class="info-attrib">Data sources: Central Pollution Control Board (CPCB) India via Vonter/india-cpcb-aqi (ODbL 1.0) and saketlab/vayuayanR station directory.</p>`;
    $("info-backdrop").hidden = false;
  }

  function shareText(title, text) {
    haptic("click");
    try {
      if (bridge && typeof bridge.shareText === "function") {
        bridge.shareText(title, text);
        return;
      }
    } catch (_) {}
    if (navigator.share) {
      navigator.share({ title, text }).catch(() => {});
    } else if (navigator.clipboard) {
      navigator.clipboard.writeText(text).then(() => showToast("Copied to clipboard")).catch(() => {});
    }
  }

  async function probeLiveServer(manual = false) {
    setSyncUI("syncing", "Syncing");
    try {
      const h = await apiGet("/api/health", 25000);
      if (h && h.ready) {
        if (h.latest_cpcb_date) state.latestDate = h.latest_cpcb_date;
        setSyncUI("live", "Live");
        if (manual) {
          const [ov, ci] = await Promise.all([apiGet("/api/overview"), apiGet("/api/cities")]);
          state.overview = ov;
          indexCities(ci.cities || []);
          renderMapSection();
          showToast("Synced with live forecast server");
        }
        return;
      }
    } catch (_) {}
    setSyncUI("offline", "Snapshot");
    if (manual) showToast("Server unreachable — continuing with offline snapshot");
  }

  // --- Wire Events ---
  function wireEvents() {
    $("btn-brand-home").addEventListener("click", () => switchTab("map"));
    $("btn-theme-toggle").addEventListener("click", () => {
      haptic("click");
      applyTheme(state.theme === "dark" ? "light" : "dark");
    });
    $("btn-open-search").addEventListener("click", () => {
      haptic("click");
      openCityPicker("forecast");
    });
    $("btn-browse-all-cities").addEventListener("click", () => {
      haptic("click");
      openCityPicker("browse");
    });
    $("btn-sync-info").addEventListener("click", () => {
      haptic("click");
      openInfoSheet();
    });

    // Bottom navigation
    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.getAttribute("data-tab")));
    });

    // Map controls
    document.querySelectorAll("[data-map-date]").forEach((btn) => {
      btn.addEventListener("click", () => {
        haptic("click");
        selectMapDate(btn.getAttribute("data-map-date"));
      });
    });
    $("map-date-input").addEventListener("change", (e) => {
      if (e.target.value) selectMapDate(e.target.value);
    });
    $("chk-missing").addEventListener("change", (e) => {
      state.showMissing = e.target.checked;
      if (state.mapsCache[state.mapDate]) renderIndiaMap(state.mapsCache[state.mapDate]);
    });
    $("chk-labels").addEventListener("change", (e) => {
      state.showLabels = e.target.checked;
      if (state.mapsCache[state.mapDate]) renderIndiaMap(state.mapsCache[state.mapDate]);
    });
    $("btn-map-roam").addEventListener("click", () => {
      haptic("click");
      state.mapRoam = !state.mapRoam;
      const btn = $("btn-map-roam");
      btn.classList.toggle("active", state.mapRoam);
      btn.setAttribute("aria-pressed", String(state.mapRoam));
      btn.textContent = state.mapRoam ? "Done" : "Zoom";
      $("chart-india-map").classList.toggle("roam-enabled", state.mapRoam);
      if (state.mapsCache[state.mapDate]) renderIndiaMap(state.mapsCache[state.mapDate]);
      showToast(state.mapRoam ? "Pinch or drag to explore India" : "Scroll mode restored");
    });
    $("btn-map-reset-zoom").addEventListener("click", () => {
      haptic("click");
      state.mapRoam = false;
      const btn = $("btn-map-roam");
      btn.classList.remove("active");
      btn.setAttribute("aria-pressed", "false");
      btn.textContent = "Zoom";
      $("chart-india-map").classList.remove("roam-enabled");
      if (state.mapsCache[state.mapDate]) renderIndiaMap(state.mapsCache[state.mapDate]);
    });
    document.querySelectorAll("[data-rank]").forEach((btn) => {
      btn.addEventListener("click", () => {
        haptic("click");
        state.rankView = btn.getAttribute("data-rank");
        document.querySelectorAll("[data-rank]").forEach((b) => {
          const act = b === btn;
          b.classList.toggle("active", act);
          b.setAttribute("aria-selected", String(act));
        });
        renderRankings();
      });
    });

    // Forecast controls
    $("btn-fc-city-picker").addEventListener("click", () => openCityPicker("forecast"));
    $("btn-fc-pin").addEventListener("click", () => togglePin(state.selectedCity));
    $("btn-fc-share").addEventListener("click", () => {
      const fc = state.currentForecast;
      if (!fc) return;
      const h1 = fc.forecasts && fc.forecasts[0];
      const msg = `${fc.display_name} (${fc.anchor_date}): AQI ${fmt(fc.anchor_aqi, 0)} (${fc.anchor_category})${
        h1 ? `. Tomorrow t+1d forecast: ${fmt(h1.ensemble_aqi, 0)} (${h1.category}, 80% range ${fmt(h1.conformal_lo80, 0)}–${fmt(h1.conformal_hi80, 0)}).` : "."
      } via AQI Forecaster`;
      shareText(`${fc.display_name} AQI Forecast`, msg);
    });
    $("btn-fc-latest").addEventListener("click", () => {
      haptic("click");
      openCityForecast(state.selectedCity, state.latestDate, false);
    });
    $("btn-fc-diwali").addEventListener("click", () => {
      haptic("click");
      openCityForecast(state.selectedCity, "2026-11-08", false);
    });
    $("fc-date-input").addEventListener("change", (e) => {
      if (e.target.value) openCityForecast(state.selectedCity, e.target.value, false);
    });

    // Lab sub-views
    document.querySelectorAll("[data-lab-view]").forEach((btn) => {
      btn.addEventListener("click", () => {
        haptic("click");
        state.labView = btn.getAttribute("data-lab-view");
        document.querySelectorAll("[data-lab-view]").forEach((b) => {
          const act = b === btn;
          b.classList.toggle("active", act);
          b.setAttribute("aria-selected", String(act));
        });
        $("lab-hourly-view").hidden = state.labView !== "hourly";
        $("lab-simulate-view").hidden = state.labView !== "simulate";
        if (state.labView === "hourly") loadHourly(state.hourlyCity);
        else {
          syncSimHeader();
          if (state.currentSim) renderSimResult(state.currentSim);
        }
        resizeVisibleCharts();
      });
    });
    $("btn-hr-city-picker").addEventListener("click", () => openCityPicker("hourly"));
    $("btn-sim-city-picker").addEventListener("click", () => openCityPicker("sim"));
    $("sim-date-input").addEventListener("change", (e) => {
      if (e.target.value) {
        state.simDate = e.target.value;
        syncSimHeader();
      }
    });
    document.querySelectorAll("[data-sim-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        haptic("click");
        const p = SIM_PRESETS[btn.getAttribute("data-sim-preset")];
        if (!p) return;
        document.querySelectorAll("[data-sim-preset]").forEach((b) => b.classList.toggle("active", b === btn));
        $("sl-pm25").value = p.pm25;
        $("sl-pm10").value = p.pm10;
        $("sl-no2").value = p.no2;
        $("sl-upwind").value = p.upwind;
        $("sl-wind").value = p.wind;
        $("sl-rain").value = p.rain;
        $("sl-temp").value = p.temp;
        updateSimSliderLabels();
      });
    });
    ["sl-pm25", "sl-pm10", "sl-no2", "sl-upwind", "sl-wind", "sl-rain", "sl-temp"].forEach((id) => {
      $(id).addEventListener("input", updateSimSliderLabels);
    });
    $("btn-sim-run").addEventListener("click", runSimulation);

    // NAQI controls
    document.querySelectorAll("[data-naqi-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        haptic("click");
        const p = NAQI_PRESETS[btn.getAttribute("data-naqi-preset")];
        if (!p) return;
        document.querySelectorAll("[data-naqi-preset]").forEach((b) => b.classList.toggle("active", b === btn));
        Object.entries(p).forEach(([k, v]) => {
          $(`nq-${k}`).value = v;
        });
        computeAndRenderNAQI();
      });
    });
    ["nq-pm25", "nq-pm10", "nq-no2", "nq-so2", "nq-co", "nq-o3", "nq-nh3"].forEach((id) => {
      $(id).addEventListener("input", computeAndRenderNAQI);
    });
    $("btn-naqi-clear").addEventListener("click", () => {
      haptic("click");
      ["nq-pm25", "nq-pm10", "nq-no2", "nq-so2", "nq-co", "nq-o3", "nq-nh3"].forEach((id) => ($(id).value = ""));
      computeAndRenderNAQI();
    });
    $("btn-naqi-share").addEventListener("click", () => {
      const r = state.lastNaqi;
      if (!r || r.aqi === null) return;
      shareText(
        "CPCB NAQI Calculation",
        `CPCB NAQI: ${r.aqi} (${r.category}), dominant pollutant ${r.dominant_pollutant}. ${r.meets_cpcb_rule ? "Meets statutory CPCB rule." : r.note} via AQI Forecaster`
      );
    });

    // Bench controls
    document.querySelectorAll("[data-bench-hz]").forEach((btn) => {
      btn.addEventListener("click", () => {
        haptic("click");
        state.benchHz = btn.getAttribute("data-bench-hz");
        document.querySelectorAll("[data-bench-hz]").forEach((b) => b.classList.toggle("active", b === btn));
        renderLeaderboard();
      });
    });

    // Modals
    $("btn-peek-close").addEventListener("click", () => ($("peek-backdrop").hidden = true));
    $("peek-backdrop").addEventListener("click", (e) => {
      if (e.target === $("peek-backdrop")) $("peek-backdrop").hidden = true;
    });
    $("btn-peek-pin").addEventListener("click", () => {
      if (state.peekCityKey) togglePin(state.peekCityKey);
    });
    $("btn-peek-open").addEventListener("click", () => {
      if (!state.peekCityKey) return;
      $("peek-backdrop").hidden = true;
      openCityForecast(state.peekCityKey, state.forecastDate, true);
    });

    $("btn-search-close").addEventListener("click", () => ($("search-backdrop").hidden = true));
    $("search-backdrop").addEventListener("click", (e) => {
      if (e.target === $("search-backdrop")) $("search-backdrop").hidden = true;
    });
    $("city-search-input").addEventListener("input", renderCityPickerList);
    document.querySelectorAll("#search-filter-chips .chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        haptic("click");
        state.cityFilter = chip.getAttribute("data-city-filter");
        document.querySelectorAll("#search-filter-chips .chip").forEach((c) => c.classList.toggle("active", c === chip));
        renderCityPickerList();
      });
    });

    $("btn-info-close").addEventListener("click", () => ($("info-backdrop").hidden = true));
    $("info-backdrop").addEventListener("click", (e) => {
      if (e.target === $("info-backdrop")) $("info-backdrop").hidden = true;
    });
    $("btn-info-sync").addEventListener("click", () => {
      $("info-backdrop").hidden = true;
      probeLiveServer(true);
    });
    $("btn-info-github").addEventListener("click", () => {
      try {
        if (bridge && typeof bridge.openExternalUrl === "function") {
          bridge.openExternalUrl(REPO_URL);
          return;
        }
      } catch (_) {}
      window.open(REPO_URL, "_blank", "noopener");
    });

    $("btn-lightbox-close").addEventListener("click", () => ($("fig-lightbox").hidden = true));
    $("fig-lightbox").addEventListener("click", (e) => {
      if (e.target === $("fig-lightbox")) $("fig-lightbox").hidden = true;
    });

    window.addEventListener("resize", resizeVisibleCharts);
  }

  // --- Boot ---
  async function init() {
    loadPinned();
    const savedTheme = loadPref("aqi_theme");
    if (savedTheme === "dark" || savedTheme === "light") {
      applyTheme(savedTheme);
    } else if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
      applyTheme("dark");
    } else {
      applyTheme("light");
    }
    wireEvents();
    updateSimSliderLabels();

    try {
      const [seedRes, geoRes] = await Promise.all([
        fetch("data/seed_bundle.json"),
        fetch("data/india_states.geojson"),
      ]);
      const seed = await seedRes.json();
      const geo = await geoRes.json();
      state.seed = seed;
      state.overview = seed.overview;
      state.benchmarks = seed.benchmarks;
      state.latestDate = seed.generated_for_date || "2026-11-30";
      state.forecastDate = state.latestDate;
      state.mapDate = state.latestDate;
      indexCities(seed.cities || []);
      Object.entries(seed.maps || {}).forEach(([d, snap]) => {
        state.mapsCache[d] = snap;
      });
      if (seed.default_forecast) {
        state.forecastCache[`${seed.default_city}|${seed.default_forecast.anchor_date}`] = seed.default_forecast;
        state.currentForecast = seed.default_forecast;
      }
      if (seed.default_forecast_diwali) {
        state.forecastCache[`${seed.default_city}|${seed.default_forecast_diwali.anchor_date}`] = seed.default_forecast_diwali;
      }
      if (seed.default_history) {
        state.historyCache[seed.default_city] = seed.default_history;
        state.currentHistory = seed.default_history;
      }
      if (seed.default_hourly) {
        state.hourlyCache[seed.default_city] = seed.default_hourly;
        state.currentHourly = seed.default_hourly;
      }

      echarts.registerMap("india", geo);
      state.geoLoaded = true;
      renderPinnedBar();
      renderMapSection();
      computeAndRenderNAQI();
    } catch (err) {
      $("map-subtitle").textContent = "Failed to load bundled snapshot.";
      showToast("Error loading local data");
    }

    // Quietly warm up the live Vercel forecast engine in the background
    probeLiveServer(false);
  }

  init();
})();
