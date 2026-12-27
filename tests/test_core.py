"""Automated unit, causality/leakage, CPCB NAQI accuracy, and API contract tests."""

import numpy as np
import pandas as pd
import pytest

from vayucast.cpcb_naqi import (
    aqi_to_bucket,
    compute_naqi_dataframe,
    compute_naqi_single,
    compute_subindex_array,
    compute_subindex_scalar,
)
from vayucast.features import build_feature_table


class TestCPCBNAQI:
    def test_exact_official_breakpoints(self):
        # Official CPCB (2014) table anchors
        assert compute_subindex_scalar(30.0, "PM2.5") == pytest.approx(50.0, abs=0.5)
        assert compute_subindex_scalar(60.0, "PM2.5") == pytest.approx(100.0, abs=0.5)
        assert compute_subindex_scalar(90.0, "PM2.5") == pytest.approx(200.0, abs=0.5)
        assert compute_subindex_scalar(120.0, "PM2.5") == pytest.approx(300.0, abs=0.5)
        assert compute_subindex_scalar(250.0, "PM2.5") == pytest.approx(400.0, abs=0.5)
        assert compute_subindex_scalar(380.0, "PM2.5") == pytest.approx(500.0, abs=0.5)
        # Above final breakpoint capped at 500
        assert compute_subindex_scalar(700.0, "PM2.5") == 500.0
        # Vectorized matches scalar
        vals = np.array([15.0, 45.0, 75.0, 200.0, 500.0])
        arr = compute_subindex_array(vals, "PM2.5")
        for v, a in zip(vals, arr):
            assert a == pytest.approx(compute_subindex_scalar(v, "PM2.5"), abs=1e-6)

    def test_statutory_min_three_rule(self):
        # Only 2 pollutants -> fails statutory rule
        r2 = compute_naqi_single({"pm25": 90.0, "no2": 40.0})
        assert r2["meets_cpcb_rule"] is False
        # 3 pollutants without PM -> fails statutory rule
        r_no_pm = compute_naqi_single({"no2": 40.0, "so2": 20.0, "co": 1.0})
        assert r_no_pm["meets_cpcb_rule"] is False
        # 3 pollutants including PM2.5 -> passes statutory rule
        r3 = compute_naqi_single({"pm25": 120.0, "pm10": 150.0, "no2": 40.0})
        assert r3["meets_cpcb_rule"] is True
        assert r3["dominant_pollutant"] == "PM2.5"
        assert r3["aqi"] == 300
        assert aqi_to_bucket(300)["name"] == "Poor"
        assert aqi_to_bucket(301)["name"] == "Very Poor"

    def test_dataframe_vectorized_naqi(self):
        df = pd.DataFrame(
            {
                "pm25": [25.0, 180.0, np.nan],
                "pm10": [40.0, 200.0, np.nan],
                "no2": [20.0, 50.0, 30.0],
                "so2": [10.0, 12.0, 10.0],
                "co": [0.5, 1.2, 0.8],
            }
        )
        res = compute_naqi_dataframe(df, enforce_min_three=True)
        assert res.loc[0, "calc_aqi"] <= 50
        assert res.loc[1, "calc_dominant_pollutant"] == "PM2.5"
        assert np.isnan(res.loc[2, "calc_aqi"])  # no PM -> NaN


class TestCausalZeroLeakage:
    def test_future_perturbation_never_changes_past_features(self):
        """Strict causal invariance test: mutating future AQI/PM2.5 MUST leave day-t features bit-identical!"""
        dates = pd.date_range("2024-01-01", periods=60, freq="D")
        rng = np.random.default_rng(7)
        rows = []
        for ck, st, lat, lon in [("CityA, S1", "S1", 28.6, 77.2), ("CityB, S1", "S1", 28.4, 77.0)]:
            for d in dates:
                rows.append(
                    {
                        "city_key": ck,
                        "display_name": ck.split(",")[0],
                        "state": st,
                        "city": ck.split(",")[0],
                        "airshed": "IGP_West",
                        "lat": lat,
                        "lon": lon,
                        "coord_source": "test",
                        "date": d,
                        "aqi": float(rng.uniform(80, 320)),
                        "pm25": float(rng.uniform(40, 220)),
                        "pm10": float(rng.uniform(80, 350)),
                        "no": float(rng.uniform(5, 40)),
                        "no2": float(rng.uniform(15, 80)),
                        "nox": float(rng.uniform(20, 120)),
                        "nh3": float(rng.uniform(10, 50)),
                        "so2": float(rng.uniform(5, 30)),
                        "co": float(rng.uniform(0.4, 2.5)),
                        "o3": float(rng.uniform(15, 80)),
                        "temp_c": float(rng.uniform(10, 35)),
                        "rh": float(rng.uniform(25, 85)),
                        "wind_speed": float(rng.uniform(0.5, 5.0)),
                        "wind_dir_deg": float(rng.uniform(0, 360)),
                        "wind_u": float(rng.uniform(-3, 3)),
                        "wind_v": float(rng.uniform(-3, 3)),
                        "rain_daily_mm": 0.0,
                        "solar_rad": 200.0,
                        "pressure_mmhg": 755.0,
                        "vws": 0.0,
                        "pm25_station_std": 5.0,
                        "pm25_station_max": 150.0,
                        "aqi_station_std": 10.0,
                        "aqi_station_max": 250.0,
                        "aqi_station_min": 180.0,
                        "n_stations_active": 3,
                        "n_stations_aqi": 3,
                    }
                )
        df_orig = pd.DataFrame(rows)
        df_mut = df_orig.copy()
        cutoff = pd.Timestamp("2024-02-10")
        # Wildly corrupt ALL future values strictly after cutoff!
        future_m = df_mut["date"] > cutoff
        df_mut.loc[future_m, "aqi"] = 499.0
        df_mut.loc[future_m, "pm25"] = 999.0
        df_mut.loc[future_m, "wind_speed"] = 25.0

        f_orig, groups = build_feature_table(df_orig, horizons=[1, 3, 7], train_end="2024-02-01")
        f_mut, _ = build_feature_table(df_mut, horizons=[1, 3, 7], train_end="2024-02-01")

        # All non-target feature columns on dates <= cutoff MUST be 100% identical!
        all_feats = sum(groups.values(), [])
        a = f_orig[f_orig["date"] <= cutoff][all_feats].reset_index(drop=True)
        b = f_mut[f_mut["date"] <= cutoff][all_feats].reset_index(drop=True)
        pd.testing.assert_frame_equal(a, b, check_exact=False, rtol=1e-6, atol=1e-6)
        # Whereas future targets after cutoff MUST differ (sanity check that mutation occurred)
        t_a = f_orig[f_orig["date"] == cutoff]["target_h1"].to_numpy()
        t_b = f_mut[f_mut["date"] == cutoff]["target_h1"].to_numpy()
        assert not np.allclose(t_a, t_b)
