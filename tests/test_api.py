"""FastAPI endpoint integration tests for VayuCast India."""

from fastapi.testclient import TestClient

from vayucast.api import app


def test_api_end_to_end():
    with TestClient(app) as client:
        assert client.get("/api/health").status_code == 200
        assert client.get("/").status_code == 200

        ov = client.get("/api/overview").json()
        assert ov["audit"]["panel_summary"]["rows"] > 500_000

        cities = client.get("/api/cities").json()["cities"]
        assert len(cities) >= 320

        mp = client.get("/api/map?date=2026-11-09").json()
        assert mp["n_cities"] >= 200

        fc = client.get("/api/city/Delhi%2C%20Delhi/forecast?date=2026-11-08").json()
        assert len(fc["forecasts"]) == 3
        for f in fc["forecasts"]:
            assert 0 <= f["conformal_lo80"] <= f["conformal_hi80"] <= 500
        assert len(fc["shap_drivers_h1"]) >= 6

        hr = client.get("/api/city/Delhi%2C%20Delhi/hourly").json()
        assert len(hr["hourly_forecasts"]) == 4

        sim = client.post(
            "/api/simulate",
            json={
                "city_key": "Delhi, Delhi",
                "anchor_date": "2026-11-09",
                "pm25_delta_pct": -40,
                "pm10_delta_pct": -30,
                "no2_delta_pct": -30,
            },
        )
        assert sim.status_code == 200
        deltas = sim.json()["horizon_deltas"]
        assert deltas[0]["delta_aqi"] < 0  # cutting PM2.5/PM10/NO2 reduces predicted AQI!

        nq = client.post("/api/naqi", json={"pm25": 120, "pm10": 150, "no2": 40})
        assert nq.status_code == 200
        assert nq.json()["meets_cpcb_rule"] is True
        assert nq.json()["dominant_pollutant"] == "PM2.5"
