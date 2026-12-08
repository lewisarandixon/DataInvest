"""Bitcoin quantile / log regression models.

Cowen, "Asymmetric Tail Curvature in Bitcoin Price Quantiles" (May 2026):
    Q_tau(log10 P) = c + a*x + b*x^2,   x = ln(t) - 7.9914,   t = days since 2009-01-01
Published coefficients exist for the 1st / 50th / 99th percentiles; we also fit our own
quadratic quantile regression for 1/10/25/50/75/95/99 so the fan updates with new data.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

GENESIS = pd.Timestamp("2009-01-01")
X0 = 7.9914
FIT_START = pd.Timestamp("2010-07-17")
PAPER_COEFS: dict[float, tuple[float, float, float]] = {
    0.01: (2.837, 2.578, -0.024),
    0.50: (3.214, 2.482, -0.113),
    0.99: (4.028, 1.904, -0.326),
}
FIT_QUANTILES = (0.01, 0.10, 0.25, 0.50, 0.75, 0.95, 0.99)


def x_of(index: pd.DatetimeIndex) -> np.ndarray:
    t = (pd.DatetimeIndex(index) - GENESIS).days.astype(float)
    return np.log(t) - X0


def project(coefs: tuple[float, float, float], index: pd.DatetimeIndex) -> pd.Series:
    c, a, b = coefs
    x = x_of(index)
    return pd.Series(10 ** (c + a * x + b * x**2), index=index)


def future_index(last: pd.Timestamp, years: int = 4) -> pd.DatetimeIndex:
    return pd.date_range(FIT_START, last + pd.DateOffset(years=years), freq="D")


def fit_quantiles(price: pd.Series, quantiles=FIT_QUANTILES) -> dict[float, tuple[float, float, float]]:
    import statsmodels.api as sm

    p = price[price.index >= FIT_START].dropna()
    p = p[p > 0]
    x = x_of(p.index)
    X = np.column_stack([np.ones_like(x), x, x**2])
    y = np.log10(p.values)
    out = {}
    for q in quantiles:
        res = sm.QuantReg(y, X).fit(q=q, max_iter=5000)
        c, a, b = res.params
        out[q] = (float(c), float(a), float(b))
    return out


def power_law_bands(s: pd.Series, quantiles=(0.01, 0.99), start: str | None = None, years_ahead: int = 4,
                    genesis: pd.Timestamp | None = None):
    """ITC-style log regression bands  log10 y = c + a*ln(days since 2009-01-01)  (i.e. y = 10^(a ln x - b)).
    Fair value is the least-squares fit; the bands are linear quantile regressions in the same space, so each
    is a straight power law. Returns ({'fair': ..., q: ...} projected series, {name: (c, a)} coefficients)."""
    import statsmodels.api as sm

    v = s.dropna()
    v = v[v > 0]
    if start:
        v = v[v.index >= pd.Timestamp(start)]
    g = genesis if genesis is not None else GENESIS
    x = np.log((v.index - g).days.astype(float))
    y = np.log10(v.values)
    a, c = np.polyfit(x, y, 1)
    coefs = {"fair": (float(c), float(a))}
    X = np.column_stack([np.ones_like(x), x])
    for q in quantiles:
        cq, aq = sm.QuantReg(y, X).fit(q=q, max_iter=5000).params
        coefs[q] = (float(cq), float(aq))
    idx = pd.date_range(v.index[0], v.index[-1] + pd.DateOffset(years=years_ahead), freq="D")
    xi = np.log((idx - g).days.astype(float))
    out = {k: pd.Series(10 ** (ck + ak * xi), index=idx) for k, (ck, ak) in coefs.items()}
    return out, coefs


def log_regression_fair_value(price: pd.Series) -> tuple[pd.Series, tuple[float, float]]:
    """Classic log10(price) = a*ln(days) + b fit on all data (the 'legacy' fair-value line)."""
    p = price[price.index >= FIT_START].dropna()
    days = (p.index - GENESIS).days.astype(float)
    a, b = np.polyfit(np.log(days), np.log10(p.values), 1)
    idx = future_index(p.index[-1])
    fv = pd.Series(10 ** (a * np.log((idx - GENESIS).days.astype(float)) + b), index=idx)
    return fv, (float(a), float(b))
