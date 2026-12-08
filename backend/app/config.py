"""Paths and constants shared by the pipeline and the API."""
from __future__ import annotations

import os
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = Path(os.environ.get("INVESTING_DATA_DIR", ROOT / "data"))
DB_PATH = DATA_DIR / "investing.db"
FRONTEND_DIST = ROOT / "frontend" / "dist"

FRED_API_KEY = os.environ.get("FRED_API_KEY")  # optional; the public CSV endpoint is used without it

# Bitcoin cycle anchors (daily-close basis). Used to calibrate the risk envelopes:
# each indicator's extreme near a cycle top should score ~1 and near a cycle bottom ~0.
# Edit these, never the fitted curves, when a new cycle completes.
BTC_CYCLE_PEAKS = [
    pd.Timestamp("2011-06-08"),
    pd.Timestamp("2013-12-04"),
    pd.Timestamp("2017-12-17"),
    pd.Timestamp("2021-11-08"),
    pd.Timestamp("2025-10-06"),
]
BTC_CYCLE_BOTTOMS = [
    pd.Timestamp("2011-11-18"),
    pd.Timestamp("2015-01-14"),
    pd.Timestamp("2018-12-15"),
    pd.Timestamp("2022-11-21"),
]
BTC_HALVINGS = [
    pd.Timestamp("2012-11-28"),
    pd.Timestamp("2016-07-09"),
    pd.Timestamp("2020-05-11"),
    pd.Timestamp("2024-04-20"),
]

# First Fed hike of each tightening cycle (from 1994 the FOMC announced decisions).
FIRST_RATE_HIKES = [
    "1955-04-13", "1958-08-14", "1963-07-16", "1967-11-19", "1968-12-17", "1971-07-15",
    "1973-01-12", "1977-08-29", "1980-09-25", "1984-04-06", "1987-09-04", "1994-02-04",
    "1997-03-25", "1999-06-30", "2004-06-30", "2015-12-16", "2022-03-16", "2026-09-16",
]
