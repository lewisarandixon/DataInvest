"""Live prices for the MSTR module, each with its own timestamp, source and live/stale flag.

BTC:     Coinbase spot -> CoinGecko simple price -> last daily close in the local database
MSTR:    Yahoo 1-minute bars (regular session) -> last daily close in the local database
GBP/USD: Yahoo 1-minute bars -> last Yahoo daily close in the database -> FRED DEXUSUK (daily noon buying rate)

Results are cached for settings.price_cache_seconds; failures are logged to the ingest log (shown on the Data page)
and in `errors()` for the MSTR data-health panel.  Nothing here raises: a quote that cannot be found comes back with
value None and status 'unavailable'.
"""
from __future__ import annotations

import threading
import time
from datetime import datetime, timezone

import pandas as pd

from .. import db
from ..sources.http import get
from .inputs import settings

_cache: dict[str, tuple[float, dict]] = {}
_errors: dict[str, tuple[str, str]] = {}  # name -> (utc iso, message)
_lock = threading.Lock()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(t: datetime) -> str:
    return t.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _quote(value, ts: datetime | None, source: str, live_minutes: float, kind: str) -> dict:
    if ts is not None:
        ts = min(ts, _now())  # a daily close stamped later today has not happened yet
    age_min = None if ts is None else (_now() - ts).total_seconds() / 60
    # Database values are daily closes: never live, however recent.
    live = kind != "db" and age_min is not None and age_min <= live_minutes
    return {"value": value, "ts": _iso(ts) if ts else None, "source": source, "age_minutes": age_min,
            "live": live, "status": "live" if live else ("last close" if kind in ("close", "db") else "stale")}


def _fail(name: str, msg: str) -> None:
    _errors[name] = (_iso(_now()), msg[:300])
    try:
        with db.connect() as con:
            db.log_ingest(con, f"mstr:{name}", False, msg)
    except Exception:  # noqa: BLE001 - logging must never break a quote
        pass


def errors() -> list[dict]:
    return [{"name": k, "at": t, "message": m} for k, (t, m) in sorted(_errors.items())]


def _db_last(series_id: str) -> tuple[float, datetime] | None:
    try:
        with db.connect() as con:
            s = db.read_series(con, series_id).dropna()
    except Exception:  # noqa: BLE001
        return None
    if s.empty:
        return None
    t = pd.Timestamp(s.index[-1])
    # A daily close: stamp it at 21:00 UTC (US close) for stocks/FX, end of day for crypto.
    return float(s.iloc[-1]), datetime(t.year, t.month, t.day, 21, 0, tzinfo=timezone.utc)


def _cached(name: str, fn) -> dict:
    ttl = settings().get("price_cache_seconds", 60)
    with _lock:
        hit = _cache.get(name)
        if hit and time.time() - hit[0] < ttl:
            return hit[1]
    q = fn()
    with _lock:
        _cache[name] = (time.time(), q)
    return q


def _yahoo_intraday(ticker: str) -> tuple[float, datetime] | None:
    import yfinance as yf

    h = yf.Ticker(ticker).history(period="5d", interval="1m", prepost=False, auto_adjust=False)
    if h is None or h.empty:
        return None
    h = h.dropna(subset=["Close"])
    if h.empty:
        return None
    # The 1-minute bar is stamped at its start; its close is a minute later.
    t = (pd.Timestamp(h.index[-1]).tz_convert("UTC") + pd.Timedelta(minutes=1)).to_pydatetime()
    return float(h["Close"].iloc[-1]), min(t, _now())


def btc() -> dict:
    lm = settings()["staleness"]["btc_live_minutes"]

    def fetch() -> dict:
        try:
            r = get("https://api.coinbase.com/v2/prices/BTC-USD/spot", retries=2, timeout=15)
            r.raise_for_status()
            return _quote(float(r.json()["data"]["amount"]), _now(), "Coinbase spot", lm, "live")
        except Exception as e:  # noqa: BLE001
            _fail("btc_coinbase", repr(e))
        try:
            r = get("https://api.coingecko.com/api/v3/simple/price", retries=2, timeout=15,
                    params={"ids": "bitcoin", "vs_currencies": "usd", "include_last_updated_at": "true"})
            r.raise_for_status()
            d = r.json()["bitcoin"]
            return _quote(float(d["usd"]), datetime.fromtimestamp(d["last_updated_at"], timezone.utc), "CoinGecko", lm, "live")
        except Exception as e:  # noqa: BLE001
            _fail("btc_coingecko", repr(e))
        last = _db_last("btc.price")
        if last:
            return _quote(last[0], last[1], "local database (daily close)", lm, "db")
        return {"value": None, "ts": None, "source": None, "live": False, "status": "unavailable", "age_minutes": None}
    return _cached("btc", fetch)


def mstr() -> dict:
    lm = settings()["staleness"]["mstr_live_minutes"]

    def fetch() -> dict:
        try:
            got = _yahoo_intraday("MSTR")
            if got:
                q = _quote(got[0], got[1], "Yahoo Finance (1-min, regular session)", lm, "close")
                return q
        except Exception as e:  # noqa: BLE001
            _fail("mstr_yahoo", repr(e))
        last = _db_last("mstr.price")
        if last:
            return _quote(last[0], last[1], "local database (daily close)", lm, "db")
        return {"value": None, "ts": None, "source": None, "live": False, "status": "unavailable", "age_minutes": None}
    return _cached("mstr", fetch)


def gbpusd() -> dict:
    lm = settings()["staleness"]["gbpusd_live_minutes"]

    def fetch() -> dict:
        try:
            got = _yahoo_intraday("GBPUSD=X")
            if got:
                return _quote(got[0], got[1], "Yahoo Finance GBPUSD=X", lm, "close")
        except Exception as e:  # noqa: BLE001
            _fail("gbpusd_yahoo", repr(e))
        for sid, src in (("gbpusd.price", "local database (Yahoo daily close)"), ("fred.DEXUSUK", "FRED DEXUSUK (daily)")):
            last = _db_last(sid)
            if last:
                return _quote(last[0], last[1], src, lm, "db")
        return {"value": None, "ts": None, "source": None, "live": False, "status": "unavailable", "age_minutes": None}
    return _cached("gbpusd", fetch)


def mixed_timestamps(b: dict, m: dict) -> str | None:
    """Warning text when BTC and MSTR prices are from different moments (weekends, out of hours)."""
    if not b.get("ts") or not m.get("ts"):
        return None
    hrs = settings()["staleness"]["mixed_timestamp_hours"]
    gap = abs((pd.Timestamp(b["ts"]) - pd.Timestamp(m["ts"])).total_seconds()) / 3600
    if gap <= hrs:
        return None
    return (f"BTC is {'live' if b.get('live') else 'from ' + b['ts']} but MSTR is the last close at {m['ts']} "
            f"({gap:.0f} hours apart). mNAV mixes two moments: weekend or overnight BTC moves are not yet in MSTR.")
