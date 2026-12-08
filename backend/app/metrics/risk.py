"""0-1 risk scores.

The ITC indicator dashboard scores each indicator as its log-position between a lower and an
upper bound curve:  risk = clamp((ln x - ln lower(t)) / (ln upper(t) - ln lower(t)), 0, 1).
We do the same. Bounds come from one of:
  * fixed formulas (Cowen Corridor, quantile regression lines), or
  * an 'envelope' fitted through the indicator's extremes at known cycle tops / bottoms, so the
    upper bound decays over time (diminishing returns) and past tops score ~1, bottoms ~0.

Envelope fits use all completed cycles, so in-sample history is calibrated with hindsight;
live readings use the extrapolated curves. Keep that in mind when back-testing.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd

from ..config import BTC_CYCLE_BOTTOMS, BTC_CYCLE_PEAKS


def clamp01(s: pd.Series) -> pd.Series:
    return s.clip(lower=0.0, upper=1.0)


def position(x: pd.Series, lower: pd.Series, upper: pd.Series, log: bool = True) -> pd.Series:
    x, lower, upper = x.align(lower, join="left")[0], lower.reindex(x.index), upper.reindex(x.index)
    if log:
        x, lower, upper = np.log(x), np.log(lower), np.log(upper)
    width = (upper - lower).where(lambda w: w > 1e-9)
    return clamp01((x - lower) / width)


def _years(index: pd.DatetimeIndex) -> np.ndarray:
    return (pd.DatetimeIndex(index) - pd.Timestamp("2009-01-01")).days.values / 365.25


@dataclass
class Envelope:
    lower: pd.Series
    upper: pd.Series
    peak_points: list[tuple[str, float]]
    bottom_points: list[tuple[str, float]]


def _extremes(s: pd.Series, anchors, window: tuple[int, int], fn: str) -> list[tuple[pd.Timestamp, float]]:
    pts = []
    for a in anchors:
        seg = s[(s.index >= a + pd.Timedelta(days=window[0])) & (s.index <= a + pd.Timedelta(days=window[1]))].dropna()
        if len(seg) < 10:
            continue
        d = seg.idxmax() if fn == "max" else seg.idxmin()
        pts.append((d, float(seg.loc[d])))
    return pts


def fit_envelope(
    s: pd.Series,
    *,
    log: bool = True,
    peaks=BTC_CYCLE_PEAKS,
    bottoms=BTC_CYCLE_BOTTOMS,
    peak_window: tuple[int, int] = (-420, 120),
    bottom_window: tuple[int, int] = (-150, 150),
    flat_lower: bool = False,
    fit_from: str | None = None,
) -> Envelope:
    """Fit straight lines (in log or linear space, vs time) through cycle-top and cycle-bottom extremes.

    fit_from: ignore extremes before this date (warm-up artefacts, e.g. MVRV when realized cap was ~0 in 2010).
    """
    s = s.dropna()
    if log:
        s = s[s > 0]
    fit_s = s[s.index >= pd.Timestamp(fit_from)] if fit_from else s
    tops = _extremes(fit_s, peaks, peak_window, "max")
    bots = _extremes(fit_s, bottoms, bottom_window, "min")
    f = np.log if log else (lambda v: np.asarray(v, dtype=float))
    inv = np.exp if log else (lambda v: v)
    t_all = _years(s.index)

    def line(pts):
        if len(pts) >= 2:
            beta, alpha = np.polyfit(_years([p[0] for p in pts]), f([p[1] for p in pts]), 1)
            return alpha + beta * t_all
        return np.full(len(s), f([pts[0][1]])[0] if pts else np.nan)

    up = line(tops)
    lo = np.full(len(s), np.mean(f([p[1] for p in bots]))) if flat_lower and bots else line(bots)
    # Never let the bounds cross (an extrapolated decay could otherwise invert them).
    gap = np.maximum(up - lo, 0.15 if log else 0.05 * np.nanstd(f(s.values)))
    up = lo + gap
    return Envelope(
        lower=pd.Series(inv(lo), index=s.index),
        upper=pd.Series(inv(up), index=s.index),
        peak_points=[(d.strftime("%Y-%m-%d"), v) for d, v in tops],
        bottom_points=[(d.strftime("%Y-%m-%d"), v) for d, v in bots],
    )


def envelope_risk(s: pd.Series, **kw) -> tuple[pd.Series, Envelope]:
    env = fit_envelope(s, **kw)
    log = kw.get("log", True)
    return position(s.reindex(env.lower.index), env.lower, env.upper, log=log), env


def cowen_corridor(price: pd.Series) -> tuple[pd.Series, pd.Series, pd.Series]:
    """ITC 'Cowen Corridor': upper = 20WMA*16*pi^2/sqrt(days), lower = 20WMA*sqrt(days)/100 (days since 2010-07-18)."""
    wma20 = weekly_ma(price, 20)
    days = np.maximum((price.index - pd.Timestamp("2010-07-18")).days.values.astype(float), 1.0)
    root = pd.Series(np.sqrt(days), index=price.index)
    upper = wma20 * 16 * np.pi**2 / root
    lower = wma20 * root / 100
    return lower, upper, position(price, lower, upper, log=True)


def trend_risk(price: pd.Series, window: str = "1400D", min_hist: int = 750) -> pd.Series:
    """Generic, look-ahead-free risk for any asset: expanding percentile of ln(price / 200-week SMA).

    Series with sparse history spliced in front (e.g. monthly long-run gold before daily data) are put on a
    business-day grid first (last value carried forward), so the 200-week window and the percentile history
    count time rather than data points. Values are returned on the original dates only."""
    price = price.dropna().sort_index()
    gaps = price.index.to_series().diff().dt.days
    if len(price) > 10 and (gaps > 7).mean() > 0.02:
        grid = price.resample("B").last().ffill()
        return _trend_risk(grid, window, min_hist).reindex(price.index).dropna()
    return _trend_risk(price, window, min_hist)


def _trend_risk(price: pd.Series, window: str, min_hist: int) -> pd.Series:
    sma = price.rolling(window, min_periods=int(pd.Timedelta(window).days * 0.5)).mean()
    dev = np.log(price / sma).dropna()
    return dev.expanding(min_periods=min_hist).rank(pct=True).dropna()


def weighted_mean(components: dict[str, pd.Series], weights: dict[str, float] | None = None, min_count: int = 1,
                  carry_days: int = 3) -> pd.Series:
    """Weighted average of the components available each day. Each component is carried forward up to
    `carry_days` so a source publishing a day later (on-chain, Wikipedia) doesn't drop out of today's reading."""
    df = pd.DataFrame(components).sort_index()
    if carry_days:
        df = df.ffill(limit=carry_days)
    w = pd.Series({k: (weights or {}).get(k, 1.0) for k in df.columns})
    w = w[w > 0]
    df = df[w.index]
    mask = df.notna()
    num = (df.fillna(0) * w).sum(axis=1)
    den = (mask * w).sum(axis=1)
    out = num / den.where(den > 0)
    return out[mask.sum(axis=1) >= min_count].dropna()

def weekly_ma(price: pd.Series, n: int, kind: str = "sma") -> pd.Series:
    """Moving average of *weekly closes*, as TradingView draws it on a weekly chart (weeks Mon-Sun UTC, close =
    the week's last daily close). Each day shows the value with the in-progress week closing at that day's price,
    i.e. what the chart read live on that day. kind: "sma" or "ema" (span n)."""
    price = price.dropna()
    if price.empty:
        return price
    week = price.index.to_period("W-SUN")
    closes = price.groupby(week).last()                       # completed (or current) weekly closes
    prev = closes.shift(1)                                     # previous week's close, per week
    if kind == "sma":
        prev_sum = prev.rolling(n - 1, min_periods=n - 1).sum()  # sum of the n-1 completed weeks before
        out = (prev_sum.reindex(week).to_numpy() + price.to_numpy()) / n
    else:
        alpha = 2 / (n + 1)
        prev_ema = closes.ewm(span=n, adjust=False, min_periods=n).mean().shift(1)
        out = alpha * price.to_numpy() + (1 - alpha) * prev_ema.reindex(week).to_numpy()
    return pd.Series(out, index=price.index).dropna()
