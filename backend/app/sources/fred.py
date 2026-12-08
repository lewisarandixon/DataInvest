"""FRED (St. Louis Fed). Uses the official API when FRED_API_KEY is set, else the public CSV export."""
from __future__ import annotations

import io

import pandas as pd

from .. import settings
from .http import get


def fetch(series_id: str) -> pd.Series:
    FRED_API_KEY = settings.get("fred_api_key")
    if FRED_API_KEY:
        r = get(
            "https://api.stlouisfed.org/fred/series/observations",
            params={"series_id": series_id, "api_key": FRED_API_KEY, "file_type": "json"},
        )
        r.raise_for_status()
        obs = r.json()["observations"]
        s = pd.Series(
            pd.to_numeric([o["value"] for o in obs], errors="coerce"),
            index=pd.to_datetime([o["date"] for o in obs]),
        )
    else:
        r = get("https://fred.stlouisfed.org/graph/fredgraph.csv", params={"id": series_id})
        r.raise_for_status()
        if not r.text.lstrip().lower().startswith(("observation_date", "date")):
            raise ValueError(f"FRED {series_id}: unexpected response (series removed?)")
        df = pd.read_csv(io.StringIO(r.text))
        s = pd.Series(pd.to_numeric(df.iloc[:, 1], errors="coerce").values, index=pd.to_datetime(df.iloc[:, 0]))
    return s.dropna().rename(series_id)
