"""Macro / liquidity / business-cycle models."""
from __future__ import annotations

import numpy as np
import pandas as pd


def monthly_mean(s: pd.Series) -> pd.Series:
    return s.resample("MS").mean().dropna()


def calendar_monthly(s: pd.Series) -> pd.Series:
    """One value per calendar month, so shifts count months, not rows. A single unpublished month (e.g. Oct 2025,
    lost to the government shutdown) is interpolated; otherwise a 12-row change would reach back 13 months."""
    return s.resample("MS").last().interpolate(limit=1, limit_area="inside")


def yoy(s: pd.Series, periods: int = 12) -> pd.Series:
    return (calendar_monthly(s).pct_change(periods, fill_method=None) * 100).dropna()


def liquidity_risk(dff: pd.Series, dgs2: pd.Series, dxy: pd.Series, walcl: pd.Series, m2: pd.Series):
    """ITC-style Liquidity Risk.

    Monthly inputs from 2003: effective fed funds, 2Y yield, DXY, and the month-on-month change in
    Fed assets and M2 (sign-flipped so shrinking liquidity reads as tighter). Each is z-scored, the
    first principal component is taken (oriented so higher = tighter), smoothed over 6 months and
    expressed as a percentile of all months since 2003 (0 = loosest, 1 = tightest).
    """
    df = pd.DataFrame({
        "Fed funds rate": monthly_mean(dff),
        "2Y Treasury yield": monthly_mean(dgs2),
        "Dollar (DXY)": monthly_mean(dxy),
        "Fed balance sheet change (inverted)": -monthly_mean(walcl).pct_change(fill_method=None) * 100,
        "M2 change (inverted)": -m2.resample("MS").last().pct_change(fill_method=None) * 100,
    }).loc["2003-01-01":]
    # Monthly money data lags ~1 month: carry the latest change forward so the score is current.
    df = df.ffill(limit=2).dropna()
    z = (df - df.mean()) / df.std(ddof=0)
    _, _, vt = np.linalg.svd(z.values, full_matrices=False)
    load = vt[0]
    if load[0] < 0:  # higher policy rate must mean tighter
        load = -load
    pc1 = pd.Series(z.values @ load, index=df.index)
    smooth = pc1.rolling(6, min_periods=1).mean()
    risk = smooth.rank(pct=True)
    contrib = z.mul(load, axis=1)
    loadings = dict(zip(df.columns, load.round(4).tolist()))
    return risk, contrib, loadings


def business_cycle_model(spx: pd.Series, unrate: pd.Series, fedfunds: pd.Series, cpi: pd.Series, m2: pd.Series) -> pd.Series:
    """Cowen's ITC Business Cycles model (March 2026 memo): (SPX / UNRATE^2) * policy rate * CPI YoY / M2."""
    df = pd.DataFrame({
        "spx": monthly_mean(spx),
        "u": unrate.resample("MS").last(),
        "ff": fedfunds.resample("MS").last(),
        "cpi": yoy(cpi.resample("MS").last()),
        "m2": m2.resample("MS").last(),
    }).ffill(limit=2).dropna()
    return (df.spx / df.u**2) * df.ff * df.cpi / df.m2 * 1000


def net_liquidity(walcl: pd.Series, tga: pd.Series, rrp_bn: pd.Series) -> pd.Series:
    """Fed balance sheet - TGA - ON RRP, in USD trillions (weekly, Wednesday)."""
    rrp = (rrp_bn * 1000).reindex(walcl.index, method="ffill").fillna(0)
    tga_a = tga.reindex(walcl.index, method="ffill")
    return ((walcl - tga_a - rrp) / 1e6).dropna()


def asof_sub(a: pd.Series, b: pd.Series) -> pd.Series:
    """a - b on a's dates, using the latest available b."""
    return (a - b.reindex(a.index, method="ffill")).dropna()
