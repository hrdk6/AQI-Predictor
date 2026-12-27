.PHONY: help setup prep eda train test serve all

PYTHON ?= .venv/bin/python
PYTEST ?= .venv/bin/pytest
UVICORN ?= .venv/bin/uvicorn

help:
	@echo "VayuCast India — Available targets:"
	@echo "  make setup   - Create .venv (Python 3.12) & install dependencies"
	@echo "  make prep    - Build cleaned city-day & hourly panels from data/raw/"
	@echo "  make eda     - Run EDA, matched-cohort & 2026 PSI drift audit + figures"
	@echo "  make train   - Train daily ensemble (LGBM/XGB/CatBoost/VayuNet) & hourly forecaster"
	@echo "  make test    - Run pytest causality, CPCB NAQI & API tests"
	@echo "  make serve   - Launch VayuCast FastAPI + Interactive Dashboard on :8000"

setup:
	uv venv --python 3.12 .venv
	uv pip install --python .venv/bin/python -r requirements-train.txt

prep:
	PYTHONPATH=src $(PYTHON) -m vayucast.data_prep

eda:
	PYTHONPATH=src $(PYTHON) -m vayucast.eda

train:
	PYTHONPATH=src $(PYTHON) -u -m vayucast.train_daily
	PYTHONPATH=src $(PYTHON) -u -m vayucast.train_hourly

test:
	$(PYTEST) -v

serve:
	PYTHONPATH=src $(UVICORN) vayucast.api:app --host 0.0.0.0 --port 8000

all: prep eda train test
