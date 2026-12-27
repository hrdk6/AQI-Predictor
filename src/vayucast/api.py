"""FastAPI Backend serving AQI Forecaster ML Platform & Interactive Dashboard."""

from __future__ import annotations

from contextlib import asynccontextmanager
from typing import Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .config import FIGURES_DIR, STATIC_DIR
from .cpcb_naqi import compute_naqi_single
from .predict import engine


@asynccontextmanager
async def lifespan(_app: FastAPI):
    engine.load()
    yield


app = FastAPI(
    title="AQI Forecaster API",
    description="Real-World Spatio-Temporal Multi-Horizon Air Quality Forecasting Platform for India (CPCB 2017–2026)",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class NAQIRequest(BaseModel):
    pm25: Optional[float] = Field(None, ge=0, le=2000)
    pm10: Optional[float] = Field(None, ge=0, le=3000)
    no2: Optional[float] = Field(None, ge=0, le=1500)
    so2: Optional[float] = Field(None, ge=0, le=3000)
    co: Optional[float] = Field(None, ge=0, le=100)
    o3: Optional[float] = Field(None, ge=0, le=1200)
    nh3: Optional[float] = Field(None, ge=0, le=3000)


class SimulateRequest(BaseModel):
    city_key: str
    anchor_date: Optional[str] = None
    pm25_delta_pct: float = Field(0.0, ge=-90.0, le=200.0)
    pm10_delta_pct: float = Field(0.0, ge=-90.0, le=200.0)
    no2_delta_pct: float = Field(0.0, ge=-90.0, le=200.0)
    wind_speed_override: Optional[float] = Field(None, ge=0.1, le=25.0)
    rain_mm_override: Optional[float] = Field(None, ge=0.0, le=200.0)
    temp_delta_c: float = Field(0.0, ge=-15.0, le=15.0)
    rh_delta_pct: float = Field(0.0, ge=-50.0, le=50.0)
    upwind_aqi_delta_pct: float = Field(0.0, ge=-80.0, le=150.0)


@app.get("/api/health")
def health():
    return {
        "status": "ok",
        "ready": engine.ready,
        "latest_cpcb_date": str(engine.latest_date.date()) if engine.latest_date is not None else None,
        "cities_loaded": int(len(engine.cities_df)),
    }


@app.get("/api/overview")
def overview():
    return {
        "latest_date": str(engine.latest_date.date()) if engine.latest_date is not None else None,
        "audit": engine.reports.get("audit", {}),
        "eda": engine.reports.get("eda", {}),
        "daily_benchmarks_headline": {
            "h1": engine.reports.get("daily_benchmarks", {}).get("h1", {}).get("models", {}).get("ensemble"),
            "h1_pers": engine.reports.get("daily_benchmarks", {}).get("h1", {}).get("models", {}).get("persistence"),
            "h3": engine.reports.get("daily_benchmarks", {}).get("h3", {}).get("models", {}).get("ensemble"),
            "h7": engine.reports.get("daily_benchmarks", {}).get("h7", {}).get("models", {}).get("ensemble"),
            "classification_h1": engine.reports.get("daily_benchmarks", {}).get("classification_h1", {}),
            "spatial_zero_shot_h1": engine.reports.get("daily_benchmarks", {}).get("spatial_zero_shot_h1", {}).get("overall"),
            "conformal_h1": engine.reports.get("daily_benchmarks", {}).get("h1", {}).get("conformal_80"),
        },
        "hourly_metrics": engine.reports.get("hourly_metrics", {}),
    }


@app.get("/api/cities")
def cities():
    return {"cities": engine.list_cities()}


@app.get("/api/map")
def map_snapshot(date: Optional[str] = Query(None, description="YYYY-MM-DD")):
    return engine.get_map_snapshot(date)


@app.get("/api/city/{city_key:path}/history")
def city_history(city_key: str, days: int = Query(365, ge=7, le=4000)):
    try:
        return engine.get_city_history(city_key, days=days)
    except KeyError as e:
        raise HTTPException(status_code=404, detail=str(e))


@app.get("/api/city/{city_key:path}/forecast")
def city_forecast(city_key: str, date: Optional[str] = Query(None)):
    try:
        return engine.forecast_city(city_key, anchor_date=date)
    except KeyError as e:
        raise HTTPException(status_code=404, detail=str(e))


@app.get("/api/city/{city_key:path}/hourly")
def city_hourly(city_key: str):
    try:
        return engine.get_city_diurnal_and_hourly(city_key)
    except KeyError as e:
        raise HTTPException(status_code=404, detail=str(e))


@app.post("/api/simulate")
def simulate(req: SimulateRequest):
    try:
        return engine.simulate_what_if(req.city_key, req.anchor_date, req.model_dump())
    except KeyError as e:
        raise HTTPException(status_code=404, detail=str(e))


@app.post("/api/naqi")
def calculate_naqi(req: NAQIRequest):
    return compute_naqi_single(req.model_dump())


@app.get("/api/benchmarks")
def benchmarks():
    return {
        "daily": engine.reports.get("daily_benchmarks", {}),
        "hourly": engine.reports.get("hourly_metrics", {}),
        "shap_global_h1": engine.reports.get("shap_global", []),
    }


# Serve publication figures & frontend SPA
if FIGURES_DIR.exists():
    app.mount("/figures", StaticFiles(directory=str(FIGURES_DIR)), name="figures")
if STATIC_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


@app.get("/")
def serve_index():
    idx = STATIC_DIR / "index.html"
    if not idx.exists():
        return {"message": "AQI Forecaster API is live. Frontend build pending."}
    return FileResponse(str(idx))
