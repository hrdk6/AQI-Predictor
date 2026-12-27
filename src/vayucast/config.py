"""Configuration, domain constants, CPCB NAQI standards, and temporal split definitions."""

from pathlib import Path
from typing import Dict, List, Tuple

ROOT_DIR = Path(__file__).resolve().parents[2]
DATA_RAW = ROOT_DIR / "data" / "raw"
DATA_PROCESSED = ROOT_DIR / "data" / "processed"
MODELS_DIR = ROOT_DIR / "models"
REPORTS_DIR = ROOT_DIR / "reports"
FIGURES_DIR = REPORTS_DIR / "figures"
STATIC_DIR = ROOT_DIR / "app" / "static"

def ensure_project_dirs() -> None:
    """Create project directories when running write-enabled local scripts (never on import)."""
    for _d in (DATA_RAW, DATA_PROCESSED, MODELS_DIR, REPORTS_DIR, FIGURES_DIR, STATIC_DIR):
        _d.mkdir(parents=True, exist_ok=True)


# Guard against read-only serverless filesystems (e.g., Vercel Functions)
if __name__ != "__main__":
    for _d in (DATA_RAW, DATA_PROCESSED, MODELS_DIR, REPORTS_DIR, FIGURES_DIR, STATIC_DIR):
        try:
            _d.mkdir(parents=True, exist_ok=True)
        except OSError:
            pass

RANDOM_SEED = 42

# Raw official CPCB Parquet datasets (Vonter/india-cpcb-aqi release, updated 2026-12-18)
RAW_FILES = {
    "daily_air_quality": DATA_RAW / "cpcb-daily-air-quality.parquet",
    "daily_station_aqi": DATA_RAW / "cpcb-daily-station-aqi.parquet",
    "daily_city_aqi": DATA_RAW / "cpcb-daily-city-aqi.parquet",
    "hourly_city_aqi": DATA_RAW / "cpcb-hourly-city-aqi.parquet",
    "hourly_station_aqi": DATA_RAW / "cpcb-aqi.parquet",
    "station_directory": DATA_RAW / "cpcb_station_directory.json",
}

# Strict chronological splits (NO temporal leakage!)
# Train: 2017-01-01 to 2024-12-31
# Val / Conformal Calibration: 2025-01-01 to 2025-12-31
# Untouched Final Test: 2026-01-01 to latest available (2026-11-30 for official AQI)
TRAIN_END = "2024-12-31"
VAL_START = "2025-01-01"
VAL_END = "2025-12-31"
TEST_START = "2026-01-01"

HORIZONS: List[int] = [1, 3, 7]
HOURLY_HORIZONS: List[int] = [1, 6, 12, 24]
QUANTILES: List[float] = [0.10, 0.50, 0.90]

# Official CPCB National Air Quality Index (2014) breakpoints:
# Each tuple is (C_low, C_high, I_low, I_high)
# Units: PM2.5, PM10, NO2, SO2, O3, NH3 in ug/m3; CO in mg/m3
CPCB_BREAKPOINTS: Dict[str, List[Tuple[float, float, float, float]]] = {
    "PM2.5": [
        (0.0, 30.0, 0.0, 50.0),
        (30.0, 60.0, 51.0, 100.0),
        (60.0, 90.0, 101.0, 200.0),
        (90.0, 120.0, 201.0, 300.0),
        (120.0, 250.0, 301.0, 400.0),
        (250.0, 380.0, 401.0, 500.0),
    ],
    "PM10": [
        (0.0, 50.0, 0.0, 50.0),
        (50.0, 100.0, 51.0, 100.0),
        (100.0, 250.0, 101.0, 200.0),
        (250.0, 350.0, 201.0, 300.0),
        (350.0, 430.0, 301.0, 400.0),
        (430.0, 510.0, 401.0, 500.0),
    ],
    "NO2": [
        (0.0, 40.0, 0.0, 50.0),
        (40.0, 80.0, 51.0, 100.0),
        (80.0, 180.0, 101.0, 200.0),
        (180.0, 280.0, 201.0, 300.0),
        (280.0, 400.0, 301.0, 400.0),
        (400.0, 520.0, 401.0, 500.0),
    ],
    "SO2": [
        (0.0, 40.0, 0.0, 50.0),
        (40.0, 80.0, 51.0, 100.0),
        (80.0, 380.0, 101.0, 200.0),
        (380.0, 800.0, 201.0, 300.0),
        (800.0, 1600.0, 301.0, 400.0),
        (1600.0, 2400.0, 401.0, 500.0),
    ],
    "CO": [
        (0.0, 1.0, 0.0, 50.0),
        (1.0, 2.0, 51.0, 100.0),
        (2.0, 10.0, 101.0, 200.0),
        (10.0, 17.0, 201.0, 300.0),
        (17.0, 34.0, 301.0, 400.0),
        (34.0, 51.0, 401.0, 500.0),
    ],
    "Ozone": [
        (0.0, 50.0, 0.0, 50.0),
        (50.0, 100.0, 51.0, 100.0),
        (100.0, 168.0, 101.0, 200.0),
        (168.0, 208.0, 201.0, 300.0),
        (208.0, 748.0, 301.0, 400.0),
        (748.0, 939.0, 401.0, 500.0),
    ],
    "NH3": [
        (0.0, 200.0, 0.0, 50.0),
        (200.0, 400.0, 51.0, 100.0),
        (400.0, 800.0, 101.0, 200.0),
        (800.0, 1200.0, 201.0, 300.0),
        (1200.0, 1800.0, 301.0, 400.0),
        (1800.0, 2400.0, 401.0, 500.0),
    ],
}

AQI_BUCKETS: List[Dict] = [
    {
        "id": 0,
        "name": "Good",
        "min": 0,
        "max": 50,
        "color": "#00B050",
        "advisory": "Minimal impact. Ideal conditions for all outdoor activities.",
    },
    {
        "id": 1,
        "name": "Satisfactory",
        "min": 51,
        "max": 100,
        "color": "#92D050",
        "advisory": "Minor breathing discomfort to sensitive people.",
    },
    {
        "id": 2,
        "name": "Moderate",
        "min": 101,
        "max": 200,
        "color": "#FFC000",
        "advisory": "Breathing discomfort to people with lungs, asthma, and heart diseases.",
    },
    {
        "id": 3,
        "name": "Poor",
        "min": 201,
        "max": 300,
        "color": "#FF9900",
        "advisory": "Breathing discomfort to most people on prolonged exposure.",
    },
    {
        "id": 4,
        "name": "Very Poor",
        "min": 301,
        "max": 400,
        "color": "#FF0000",
        "advisory": "Respiratory illness on prolonged exposure; avoid outdoor exertion.",
    },
    {
        "id": 5,
        "name": "Severe",
        "min": 401,
        "max": 500,
        "color": "#C00000",
        "advisory": "Affects healthy people and seriously impacts those with existing diseases. Stay indoors; use HEPA filtration.",
    },
]

# Exact astronomical Diwali (Lakshmi Puja / Kartik Amavasya) dates in India (2015-2027)
DIWALI_DATES: List[str] = [
    "2015-11-11",
    "2016-10-30",
    "2017-10-19",
    "2018-11-07",
    "2019-10-27",
    "2020-11-14",
    "2021-11-04",
    "2022-10-24",
    "2023-11-12",
    "2024-10-31",
    "2025-10-20",
    "2026-11-08",
    "2027-10-29",
]

# Column mapping from raw CPCB Parquet headers to clean identifiers
POLLUTANT_COL_MAP: Dict[str, str] = {
    "PM2.5 (µg/m³)": "pm25",
    "PM10 (µg/m³)": "pm10",
    "NO (µg/m³)": "no",
    "NO2 (µg/m³)": "no2",
    "NOx (ppb)": "nox",
    "NH3 (µg/m³)": "nh3",
    "SO2 (µg/m³)": "so2",
    "CO (mg/m³)": "co",
    "Ozone (µg/m³)": "o3",
    "Benzene (µg/m³)": "benzene",
    "Toluene (µg/m³)": "toluene",
    "Xylene (µg/m³)": "xylene",
}

MET_COL_MAP: Dict[str, str] = {
    "AT (°C)": "temp_c",
    "RH (%)": "rh",
    "WS (m/s)": "wind_speed",
    "WD (deg)": "wind_dir",
    "RF (mm)": "rain_mm",
    "SR (W/mt2)": "solar_rad",
    "BP (mmHg)": "pressure_mmhg",
    "VWS (m/s)": "vws",
}

# Physical validity bounds for sensor QC (rejecting impossible analyzer glitches)
PHYSICAL_BOUNDS: Dict[str, Tuple[float, float]] = {
    "pm25": (0.0, 1200.0),
    "pm10": (0.0, 2000.0),
    "no": (0.0, 1000.0),
    "no2": (0.0, 1000.0),
    "nox": (0.0, 1500.0),
    "nh3": (0.0, 1000.0),
    "so2": (0.0, 1000.0),
    "co": (0.0, 80.0),
    "o3": (0.0, 600.0),
    "benzene": (0.0, 300.0),
    "toluene": (0.0, 500.0),
    "xylene": (0.0, 500.0),
    "temp_c": (-15.0, 55.0),
    "rh": (0.0, 100.0),
    "wind_speed": (0.0, 40.0),
    "wind_dir": (0.0, 360.0),
    "rain_mm": (0.0, 500.0),
    "solar_rad": (0.0, 1500.0),
    "pressure_mmhg": (500.0, 1100.0),
    "vws": (-10.0, 10.0),
}

# Atmospheric Air-Shed classification for Indian States / UTs
STATE_TO_AIRSHED: Dict[str, str] = {
    "Delhi": "IGP_West",
    "Haryana": "IGP_West",
    "Punjab": "IGP_West",
    "Chandigarh": "IGP_West",
    "Uttar Pradesh": "IGP_Central",
    "Bihar": "IGP_East",
    "West Bengal": "IGP_East",
    "Jharkhand": "IGP_East",
    "Rajasthan": "Arid_NW",
    "Gujarat": "West_Coastal",
    "Maharashtra": "West_Coastal",
    "Goa": "West_Coastal",
    "Dadra and Nagar Haveli and Daman and Diu": "West_Coastal",
    "Madhya Pradesh": "Central",
    "Chhattisgarh": "Central",
    "Odisha": "East_Coastal",
    "Andhra Pradesh": "East_Coastal",
    "Telangana": "Deccan_South",
    "Karnataka": "Deccan_South",
    "Tamil Nadu": "South_Coastal",
    "Puducherry": "South_Coastal",
    "Kerala": "South_Coastal",
    "Lakshadweep": "Island",
    "Andaman and Nicobar": "Island",
    "Andaman And Nicobar": "Island",
    "Assam": "Northeast",
    "Meghalaya": "Northeast",
    "Manipur": "Northeast",
    "Mizoram": "Northeast",
    "Nagaland": "Northeast",
    "Tripura": "Northeast",
    "Arunachal Pradesh": "Northeast",
    "Sikkim": "Himalayan",
    "Himachal Pradesh": "Himalayan",
    "Uttarakhand": "Himalayan",
    "Jammu and Kashmir": "Himalayan",
    "Jammu And Kashmir": "Himalayan",
    "Ladakh": "Himalayan",
}

STATE_CANONICAL_MAP: Dict[str, str] = {
    "Andaman And Nicobar": "Andaman and Nicobar",
    "Jammu And Kashmir": "Jammu and Kashmir",
    "Dadra and Nagar Haveli and Daman & Diu": "Dadra and Nagar Haveli and Daman and Diu",
}

# Stubble burning core states (for seasonal transport diagnostics)
STUBBLE_SOURCE_STATES = {"Punjab", "Haryana"}
