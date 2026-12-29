/* Exact offline CPCB National Air Quality Index (2014) statutory calculator.
   Matches src/vayucast/config.py and src/vayucast/cpcb_naqi.py verbatim. */

(function (global) {
  "use strict";

  const CPCB_BREAKPOINTS = {
    "PM2.5": [
      [0.0, 30.0, 0.0, 50.0],
      [30.0, 60.0, 51.0, 100.0],
      [60.0, 90.0, 101.0, 200.0],
      [90.0, 120.0, 201.0, 300.0],
      [120.0, 250.0, 301.0, 400.0],
      [250.0, 380.0, 401.0, 500.0],
    ],
    PM10: [
      [0.0, 50.0, 0.0, 50.0],
      [50.0, 100.0, 51.0, 100.0],
      [100.0, 250.0, 101.0, 200.0],
      [250.0, 350.0, 201.0, 300.0],
      [350.0, 430.0, 301.0, 400.0],
      [430.0, 510.0, 401.0, 500.0],
    ],
    NO2: [
      [0.0, 40.0, 0.0, 50.0],
      [40.0, 80.0, 51.0, 100.0],
      [80.0, 180.0, 101.0, 200.0],
      [180.0, 280.0, 201.0, 300.0],
      [280.0, 400.0, 301.0, 400.0],
      [400.0, 520.0, 401.0, 500.0],
    ],
    SO2: [
      [0.0, 40.0, 0.0, 50.0],
      [40.0, 80.0, 51.0, 100.0],
      [80.0, 380.0, 101.0, 200.0],
      [380.0, 800.0, 201.0, 300.0],
      [800.0, 1600.0, 301.0, 400.0],
      [1600.0, 2400.0, 401.0, 500.0],
    ],
    CO: [
      [0.0, 1.0, 0.0, 50.0],
      [1.0, 2.0, 51.0, 100.0],
      [2.0, 10.0, 101.0, 200.0],
      [10.0, 17.0, 201.0, 300.0],
      [17.0, 34.0, 301.0, 400.0],
      [34.0, 51.0, 401.0, 500.0],
    ],
    Ozone: [
      [0.0, 50.0, 0.0, 50.0],
      [50.0, 100.0, 51.0, 100.0],
      [100.0, 168.0, 101.0, 200.0],
      [168.0, 208.0, 201.0, 300.0],
      [208.0, 748.0, 301.0, 400.0],
      [748.0, 939.0, 401.0, 500.0],
    ],
    NH3: [
      [0.0, 200.0, 0.0, 50.0],
      [200.0, 400.0, 51.0, 100.0],
      [400.0, 800.0, 101.0, 200.0],
      [800.0, 1200.0, 201.0, 300.0],
      [1200.0, 1800.0, 301.0, 400.0],
      [1800.0, 2400.0, 401.0, 500.0],
    ],
  };

  const ALIAS = {
    pm25: "PM2.5",
    pm2_5: "PM2.5",
    "pm2.5": "PM2.5",
    pm10: "PM10",
    no2: "NO2",
    so2: "SO2",
    co: "CO",
    o3: "Ozone",
    ozone: "Ozone",
    nh3: "NH3",
  };

  const AQI_BUCKETS = [
    {
      id: 0,
      name: "Good",
      min: 0,
      max: 50,
      color: "#1f8a5b",
      advisory: "Minimal impact. Ideal conditions for all outdoor activities.",
    },
    {
      id: 1,
      name: "Satisfactory",
      min: 51,
      max: 100,
      color: "#6fa332",
      advisory: "Minor breathing discomfort to sensitive people.",
    },
    {
      id: 2,
      name: "Moderate",
      min: 101,
      max: 200,
      color: "#c99313",
      advisory: "Breathing discomfort to people with lungs, asthma, and heart diseases.",
    },
    {
      id: 3,
      name: "Poor",
      min: 201,
      max: 300,
      color: "#d46522",
      advisory: "Breathing discomfort to most people on prolonged exposure.",
    },
    {
      id: 4,
      name: "Very Poor",
      min: 301,
      max: 400,
      color: "#c43737",
      advisory: "Respiratory illness on prolonged exposure; avoid outdoor exertion.",
    },
    {
      id: 5,
      name: "Severe",
      min: 401,
      max: 500,
      color: "#7e1f3a",
      advisory: "Affects healthy people and seriously impacts those with existing diseases. Stay indoors; use HEPA filtration.",
    },
  ];

  function aqiToBucket(aqi) {
    if (aqi <= 50) return AQI_BUCKETS[0];
    if (aqi <= 100) return AQI_BUCKETS[1];
    if (aqi <= 200) return AQI_BUCKETS[2];
    if (aqi <= 300) return AQI_BUCKETS[3];
    if (aqi <= 400) return AQI_BUCKETS[4];
    return AQI_BUCKETS[5];
  }

  function computeSubindex(value, pollutantKey) {
    if (value === null || value === undefined || value === "" || Number.isNaN(Number(value))) {
      return null;
    }
    const v = Number(value);
    if (!Number.isFinite(v) || v < 0) return null;
    const bps = CPCB_BREAKPOINTS[pollutantKey];
    if (!bps) return null;
    for (let i = 0; i < bps.length; i++) {
      const [cLo, cHi, iLo, iHi] = bps[i];
      if (v <= cHi) {
        const si = iLo + ((v - cLo) * (iHi - iLo)) / (cHi - cLo);
        return Math.max(0, Math.min(500, si));
      }
    }
    return 500.0;
  }

  function computeNAQI(readings) {
    const subIndices = {};
    Object.keys(readings || {}).forEach((rawKey) => {
      const val = readings[rawKey];
      const key = ALIAS[rawKey.trim().toLowerCase()];
      if (!key) return;
      const si = computeSubindex(val, key);
      if (si !== null) {
        subIndices[key] = Math.round(si * 10) / 10;
      }
    });

    const keys = Object.keys(subIndices);
    const hasPm = Boolean("PM2.5" in subIndices || "PM10" in subIndices);
    const validCount = keys.length;
    const meetsRule = validCount >= 3 && hasPm;

    if (validCount === 0) {
      return {
        aqi: null,
        category: null,
        bucket_id: null,
        color: "#667774",
        advisory: "Enter at least one pollutant reading to compute sub-indices.",
        dominant_pollutant: null,
        sub_indices: {},
        valid_pollutant_count: 0,
        meets_cpcb_rule: false,
        note: "CPCB requires at least 3 pollutants including PM2.5 or PM10.",
      };
    }

    let domKey = keys[0];
    let maxSi = subIndices[domKey];
    for (let i = 1; i < keys.length; i++) {
      const k = keys[i];
      if (subIndices[k] > maxSi) {
        maxSi = subIndices[k];
        domKey = k;
      }
    }
    const aqiVal = Math.round(Math.min(maxSi, 500));
    const bucket = aqiToBucket(aqiVal);
    return {
      aqi: aqiVal,
      category: bucket.name,
      bucket_id: bucket.id,
      color: bucket.color,
      advisory: bucket.advisory,
      dominant_pollutant: domKey,
      sub_indices: subIndices,
      valid_pollutant_count: validCount,
      meets_cpcb_rule: meetsRule,
      note: meetsRule
        ? null
        : "Indicative only: statutory CPCB AQI requires at least 3 pollutants including PM2.5 or PM10.",
    };
  }

  global.CPCB_NAQI = {
    AQI_BUCKETS,
    aqiToBucket,
    computeSubindex,
    computeNAQI,
  };
})(window);
