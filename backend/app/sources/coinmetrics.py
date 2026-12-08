"""CoinMetrics Community API (free, no key, CC BY-NC). Rate limit: 10 requests / 6 s / IP."""
from __future__ import annotations

import time

import pandas as pd

from .http import get

BASE = "https://community-api.coinmetrics.io/v4/timeseries/asset-metrics"
_MIN_INTERVAL = 0.7  # seconds between calls -> stays under 10 req / 6 s
_last_call = 0.0


def _throttle() -> None:
    global _last_call
    wait = _MIN_INTERVAL - (time.monotonic() - _last_call)
    if wait > 0:
        time.sleep(wait)
    _last_call = time.monotonic()


def _fetch_raw(asset: str, metrics: list[str]) -> pd.DataFrame:
    params = {
        "assets": asset,
        "metrics": ",".join(metrics),
        "frequency": "1d",
        "page_size": 10000,
        "start_time": "2009-01-01",
        "null_as_zero": "false",
    }
    url: str | None = BASE
    frames: list[pd.DataFrame] = []
    while url:
        _throttle()
        r = get(url, params=params if url == BASE else None)
        if r.status_code != 200:
            raise ValueError(f"CoinMetrics {asset} {metrics}: HTTP {r.status_code} {r.text[:300]}")
        payload = r.json()
        frames.append(pd.DataFrame(payload.get("data", [])))
        url = payload.get("next_page_url")
    df = pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()
    if df.empty:
        return df
    df["date"] = pd.to_datetime(df["time"].str[:10])
    df = df.set_index("date").drop(columns=["asset", "time"], errors="ignore")
    return df.apply(pd.to_numeric, errors="coerce")


def fetch_asset(asset: str, metrics: list[str]) -> dict[str, pd.Series]:
    """Fetch metrics for one asset. Falls back to one-by-one when a metric is unsupported."""
    try:
        df = _fetch_raw(asset, metrics)
        return {m: df[m].dropna() for m in metrics if m in df}
    except ValueError:
        out: dict[str, pd.Series] = {}
        for m in metrics:
            try:
                df = _fetch_raw(asset, [m])
                if m in df:
                    out[m] = df[m].dropna()
            except ValueError:
                continue
        return out
