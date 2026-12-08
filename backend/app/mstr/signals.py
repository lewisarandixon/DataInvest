"""Trend and early-signal maths for MSTR vs BTC (Phase 3).  Pure functions on pandas Series; no I/O.

House rule: direction and rate of change first, absolute level second.  Every indicator reports its current
reading, direction (rising / falling / flat), change over several windows, and how long the current direction
has lasted.  Thresholds come from settings.json ("signals"), never from constants here.

Nothing here is a buy or sell signal: the regime statistics and backtest describe what happened in the past.
"""
from __future__ import annotations

import math
from typing import Optional

import numpy as np
import pandas as pd


def _clean(s: pd.Series) -> pd.Series:
    s = s.dropna()
    return s[np.isfinite(s.to_numpy(dtype=float))]


def change(s: pd.Series, n: int, pct: bool = True) -> Optional[float]:
    """Change of the last value vs the value n observations earlier: % if pct, else absolute."""
    s = _clean(s)
    if len(s) <= n or n <= 0:
        return None
    a, b = float(s.iloc[-1 - n]), float(s.iloc[-1])
    if pct:
        return None if a == 0 else (b / a - 1) * 100
    return b - a


def direction(chg: Optional[float], flat: float) -> str:
    """'rising' / 'falling' / 'flat' from a change and the flat threshold (same units)."""
    if chg is None:
        return "n/a"
    if chg > flat:
        return "rising"
    if chg < -flat:
        return "falling"
    return "flat"


def run_length(s: pd.Series, n: int, flat: float, pct: bool = True) -> tuple[int, Optional[pd.Timestamp]]:
    """How long the current direction of the n-observation change has lasted: (observations, start date)."""
    s = _clean(s)
    if len(s) <= n:
        return 0, None
    c = (s / s.shift(n) - 1) * 100 if pct else s - s.shift(n)
    sign = np.sign(np.where(c.abs() <= flat, 0, c)).astype(float)
    sign = pd.Series(sign, index=s.index)[c.notna()]
    if sign.empty:
        return 0, None
    cur = sign.iloc[-1]
    k = 0
    for v in reversed(sign.to_numpy()):
        if v != cur:
            break
        k += 1
    return k, sign.index[-k]


def indicator(name: str, s: pd.Series, windows: list[int], flat: float, pct: bool = True, unit: str = "",
              note: str = "", main_window: int | None = None) -> dict:
    """Current reading, changes over each window, direction (over `main_window`), and how long it has run."""
    s = _clean(s)
    mw = main_window or (windows[1] if len(windows) > 1 else windows[0])
    out: dict = {"name": name, "unit": unit, "note": note, "pct": pct, "window": mw,
                 "value": float(s.iloc[-1]) if len(s) else None, "date": s.index[-1].isoformat()[:10] if len(s) else None}
    out["changes"] = {str(n): change(s, n, pct) for n in windows}
    out["direction"] = direction(out["changes"][str(mw)], flat)
    k, since = run_length(s, mw, flat, pct)
    out["run_obs"], out["since"] = k, (since.isoformat()[:10] if since is not None else None)
    return out


def zscore_trailing(s: pd.Series, days: int, min_obs: int = 60) -> pd.Series:
    """(value − trailing mean) ÷ trailing std over a `days` calendar window (the current value included)."""
    s = _clean(s)
    r = s.rolling(f"{days}D", min_periods=min_obs)
    return ((s - r.mean()) / r.std()).replace([np.inf, -np.inf], np.nan)


def divergence(btc: pd.Series, mnav: pd.Series, n: int, btc_pct: float, mnav_pct: float) -> Optional[str]:
    """Flag when BTC and mNAV moved strongly in opposite directions over the last n observations (on mNAV's dates)."""
    m = _clean(mnav)
    b = _clean(btc).reindex(m.index.union(_clean(btc).index)).ffill().reindex(m.index)
    cb, cm = change(b, n), change(m, n)
    if cb is None or cm is None:
        return None
    if cb >= btc_pct and cm <= -mnav_pct:
        return f"BTC up {cb:.1f}% but mNAV down {abs(cm):.1f}% over {n} trading days: MSTR is lagging BTC (premium compressing into strength)."
    if cb <= -btc_pct and cm >= mnav_pct:
        return f"BTC down {abs(cb):.1f}% but mNAV up {cm:.1f}% over {n} trading days: the premium is expanding while BTC falls."
    return None


def band_of(m: Optional[float], bands: list[dict]) -> Optional[str]:
    """Label of the first band whose max is above m (a band with max null is open-ended)."""
    if m is None or not math.isfinite(m):
        return None
    for b in bands:
        if b["max"] is None or m < b["max"]:
            return b["label"]
    return bands[-1]["label"]


def state_series(mnav: pd.Series, n: int, flat_pct: float) -> pd.Series:
    """Per day: 'expanding' / 'compressing' / 'flat' from the n-observation % change in mNAV."""
    m = _clean(mnav)
    c = (m / m.shift(n) - 1) * 100
    return pd.Series(np.where(c > flat_pct, "expanding", np.where(c < -flat_pct, "compressing", "flat")),
                     index=m.index).where(c.notna())


def uptrend_series(btc: pd.Series, ma_days: int) -> pd.Series:
    """True where BTC closes above its `ma_days`-day simple moving average (350 = 50 weeks)."""
    b = _clean(btc)
    ma = b.rolling(ma_days, min_periods=ma_days).mean()
    return (b > ma).where(ma.notna())


def regime_stats(mnav: pd.Series, uptrend: pd.Series, quantiles: list[float], min_days: int) -> dict:
    """mNAV distribution in BTC uptrends and downtrends: {regime: {n, quantiles, median, since}}."""
    m = _clean(mnav)
    u = uptrend.reindex(m.index.union(uptrend.index)).ffill().reindex(m.index)
    out = {}
    for name, mask in (("uptrend", u == True), ("downtrend", u == False)):  # noqa: E712
        x = m[mask.fillna(False).astype(bool)]
        if len(x) < min_days:
            out[name] = {"n": int(len(x)), "q": None}
            continue
        out[name] = {"n": int(len(x)), "q": [float(x.quantile(q)) for q in quantiles], "quantiles": quantiles,
                     "median": float(x.median()), "first": x.index[0].isoformat()[:10]}
    return out


def runway_years(cash: Optional[float], annual_obligations: Optional[float]) -> Optional[float]:
    """Years the USD cash/reserve covers interest + preferred dividends: cash ÷ annual obligations."""
    if cash is None or annual_obligations is None or annual_obligations <= 0:
        return None
    return cash / annual_obligations


def dilution(shares: pd.Series, btc_held: pd.Series, weeks: list[int]) -> list[dict]:
    """For each trailing window: % change in shares, in BTC held, and in BTC per share ('BTC yield')."""
    sh, bt = _clean(shares), _clean(btc_held)
    out = []
    for w in weeks:
        row: dict = {"weeks": w}
        if sh.empty or bt.empty:
            out.append(row)
            continue
        t1 = min(sh.index[-1], bt.index[-1])
        t0 = t1 - pd.Timedelta(weeks=w)
        s0, s1 = sh.asof(t0), sh.asof(t1)
        b0, b1 = bt.asof(t0), bt.asof(t1)
        if any(v is None or (isinstance(v, float) and math.isnan(v)) for v in (s0, s1, b0, b1)) or not s0 or not b0:
            out.append(row)
            continue
        row.update(shares_pct=(s1 / s0 - 1) * 100, btc_pct=(b1 / b0 - 1) * 100, btc_added=b1 - b0,
                   btc_per_share_pct=((b1 / s1) / (b0 / s0) - 1) * 100, start=t0.isoformat()[:10], end=t1.isoformat()[:10])
        out.append(row)
    return out


def forward_returns(price: pd.Series, horizon_days: int) -> pd.Series:
    """Per day d: price at the first close on/after d + horizon ÷ price at d − 1, in %.  NaN where not yet known."""
    p = _clean(price)
    target = p.index + pd.Timedelta(days=horizon_days)
    pos = p.index.searchsorted(target)
    ok = pos < len(p)
    fwd = np.full(len(p), np.nan)
    fwd[ok] = p.to_numpy()[pos[ok]] / p.to_numpy()[ok] - 1
    return pd.Series(fwd * 100, index=p.index)


def episodes(idx: pd.DatetimeIndex, gap_days: int = 10) -> int:
    """Number of separate runs of dates (a gap over `gap_days` starts a new episode)."""
    if len(idx) == 0:
        return 0
    d = np.diff(idx.to_numpy(dtype="datetime64[D]").astype(np.int64))
    return int(1 + (d > gap_days).sum())


def backtest(price: pd.Series, mask: pd.Series, horizons: list[int], min_samples: int) -> list[dict]:
    """Forward MSTR returns after past days where `mask` is True, vs all days (the baseline).
    Overlapping windows: n counts days, `episodes` counts separate stretches, which is the honest sample size."""
    p = _clean(price)
    m = mask.reindex(p.index).fillna(False).astype(bool)
    rows = []
    for h in horizons:
        f = forward_returns(p, h)
        sel, base = f[m].dropna(), f.dropna()
        row: dict = {"horizon_days": h, "n": int(len(sel)), "episodes": episodes(sel.index),
                     "base_n": int(len(base)), "base_median": float(base.median()) if len(base) else None,
                     "base_pct_up": float((base > 0).mean() * 100) if len(base) else None}
        if len(sel) >= min_samples:
            row.update(median=float(sel.median()), p25=float(sel.quantile(0.25)), p75=float(sel.quantile(0.75)),
                       pct_up=float((sel > 0).mean() * 100), worst=float(sel.min()), best=float(sel.max()))
        rows.append(row)
    return rows


def quarterly_flow(facts: dict, concepts: list[str]) -> dict[pd.Timestamp, float]:
    """Quarterly (3-month) amounts by quarter end from XBRL duration facts, first matching concept per quarter."""
    out: dict[pd.Timestamp, float] = {}
    for c in concepts:
        for p in facts.get("facts", {}).get("us-gaap", {}).get(c, {}).get("units", {}).get("USD", []):
            if "start" not in p:
                continue
            days = (pd.Timestamp(p["end"]) - pd.Timestamp(p["start"])).days
            if 80 <= days <= 100:
                out.setdefault(pd.Timestamp(p["end"]), float(p["val"]))
    return out
