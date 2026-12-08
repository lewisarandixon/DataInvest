"""ITC-style Bayesian recession-risk model (method documented in research/itc-platform.md).

For each input series (a monthly *change* transform):
  1. split history into NBER recession and expansion months and fit a normal distribution to each;
  2. run a two-state filter month by month:
        prior_t = P(rec->rec) * p_{t-1} + (1 - P(exp->exp)) * (1 - p_{t-1})
        p_t     = prior_t * N_rec(x_t) / (prior_t * N_rec(x_t) + (1 - prior_t) * N_exp(x_t))
  3. readings > 2 sd beyond one regime's mean, towards the other regime, are forced to exactly 1 / 0;
  4. each series score is min-max rescaled over its own history.
Category = mean of its series (rescaled again); summary = weighted mean of categories (interest rates weight 0.2).

Caveat: the regime distributions are fitted on all history (as ITC does), so the backtest is in-sample.
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd


@dataclass(frozen=True)
class Input:
    key: str            # FRED id
    category: str
    transform: str      # 'diff3' | 'pct3' | 'pct13w' | 'pctq' | 'spread_fall'
    label: str


INPUTS: list[Input] = [
    Input("UNRATE", "Employment", "diff3", "Unemployment rate, 3-month change"),
    Input("JTSJOL", "Employment", "pct3", "Job openings, 3-month % change"),
    Input("JTSQUL", "Employment", "pct3", "Quits, 3-month % change"),
    Input("ICSA", "Employment", "pct13w", "Initial claims, 13-week % change"),
    Input("CCSA", "Employment", "pct13w", "Continued claims, 13-week % change"),
    Input("GDPC1", "National Income", "pctq", "Real GDP, quarterly % change"),
    Input("A261RX1Q020SBEA", "National Income", "pctq", "Real GDI, quarterly % change"),
    Input("IMPGSC1", "National Income", "pctq", "Real imports, quarterly % change"),
    Input("GPDIC1", "National Income", "pctq", "Real private investment, quarterly % change"),
    Input("W006RC1Q027SBEA", "National Income", "pctq", "Federal tax receipts, quarterly % change"),
    Input("INDPRO", "Production & Business", "pct3", "Industrial production, 3-month % change"),
    Input("BUSINV", "Production & Business", "pct3", "Business inventories, 3-month % change"),
    Input("CMRMTSPL", "Production & Business", "pct3", "Real manufacturing & trade sales, 3-month % change"),
    Input("T10Y3M", "Interest Rates", "spread_fall", "10Y-3M spread, 12-month fall"),
    Input("T10Y2Y", "Interest Rates", "spread_fall", "10Y-2Y spread, 12-month fall"),
]
CATEGORY_WEIGHTS = {"Employment": 1.0, "National Income": 1.0, "Production & Business": 1.0, "Interest Rates": 0.2}


def _monthly(s: pd.Series) -> pd.Series:
    # Calendar months (a lone missing month interpolated) so diff(3)/shift(12) count months, not rows.
    return s.resample("MS").mean().interpolate(limit=1, limit_area="inside").dropna()


def transform(raw: pd.Series, kind: str) -> pd.Series:
    if kind == "diff3":
        return _monthly(raw).diff(3)
    if kind == "pct3":
        return _monthly(raw).pct_change(3, fill_method=None) * 100
    if kind == "pct13w":
        return _monthly(raw.pct_change(13, fill_method=None) * 100)
    if kind == "pctq":
        q = raw.pct_change(fill_method=None) * 100           # quarterly series, dated at quarter start
        return q.resample("MS").ffill(limit=2)                # spread over the quarter's three months
    if kind == "spread_fall":
        m = _monthly(raw)
        fall = -(m - m.shift(12))
        return fall.clip(upper=fall.quantile(0.95))
    raise ValueError(kind)


def _pdf(x: np.ndarray, mu: float, sd: float) -> np.ndarray:
    return np.exp(-0.5 * ((x - mu) / sd) ** 2) / (sd * np.sqrt(2 * np.pi))


def bayes_score(x: pd.Series, regime: pd.Series) -> pd.Series:
    """Filtered P(recession regime | readings so far) for one input series."""
    df = pd.concat({"x": x, "r": regime}, axis=1).dropna()
    if len(df) < 60 or df["r"].sum() < 6:
        return pd.Series(dtype=float)
    rec, exp_ = df.loc[df.r == 1, "x"], df.loc[df.r == 0, "x"]
    mu_r, sd_r, mu_e, sd_e = rec.mean(), rec.std(), exp_.mean(), exp_.std()
    r = regime.dropna().astype(int)
    prev, cur = r.shift(1).dropna().astype(int), r.iloc[1:]
    p_rr = ((prev == 1) & (cur == 1)).sum() / max((prev == 1).sum(), 1)
    p_ee = ((prev == 0) & (cur == 0)).sum() / max((prev == 0).sum(), 1)
    xs = x.dropna()
    lr, le = _pdf(xs.values, mu_r, sd_r), _pdf(xs.values, mu_e, sd_e)
    direction = np.sign(mu_r - mu_e) or 1.0
    out = np.empty(len(xs))
    p = float(r.mean())
    for i, v in enumerate(xs.values):
        prior = p_rr * p + (1 - p_ee) * (1 - p)
        num = prior * lr[i]
        den = num + (1 - prior) * le[i]
        p = num / den if den > 0 else prior
        if direction * (v - mu_e) / sd_e > 2:      # far beyond expansion norms, towards recession
            p = 1.0
        elif direction * (mu_r - v) / sd_r > 2:    # far beyond recession norms, towards expansion
            p = 0.0
        out[i] = p
    return pd.Series(out, index=xs.index)


def _minmax(s: pd.Series) -> pd.Series:
    lo, hi = s.min(), s.max()
    return (s - lo) / (hi - lo) if hi > lo else s * 0


def pre_recession_regime(usrec: pd.Series, months: int = 12) -> pd.Series:
    """1 for the `months` months before each recession start (the window the yield-curve inputs are fitted on)."""
    r = usrec.astype(int)
    starts = r.index[(r == 1) & (r.shift(1) == 0)]
    lab = pd.Series(0, index=r.index)
    for s in starts:
        lab[(lab.index >= s - pd.DateOffset(months=months)) & (lab.index < s)] = 1
    return lab


def recession_risk(raw: dict[str, pd.Series], usrec: pd.Series):
    """Returns (summary, categories: dict[name, Series], series_scores: dict[key, Series])."""
    usrec = usrec.resample("MS").max().dropna()
    pre = pre_recession_regime(usrec)
    scores: dict[str, pd.Series] = {}
    for inp in INPUTS:
        s = raw.get(inp.key)
        if s is None or s.empty:
            continue
        x = transform(s, inp.transform).dropna()
        regime = pre if inp.category == "Interest Rates" else usrec
        sc = bayes_score(x, regime)
        if len(sc):
            # carry slow (quarterly / lagging) inputs forward a few months so the latest reading isn't
            # decided only by the fastest series
            sc = _minmax(sc)
            this_month = pd.Timestamp.now().normalize().replace(day=1)
            end = min(sc.index[-1] + pd.DateOffset(months=3), this_month)
            scores[inp.key] = sc.reindex(pd.date_range(sc.index[0], max(end, sc.index[-1]), freq="MS")).ffill(limit=3)
    cats: dict[str, pd.Series] = {}
    for cat in CATEGORY_WEIGHTS:
        members = [scores[i.key] for i in INPUTS if i.category == cat and i.key in scores]
        if members:
            cats[cat] = _minmax(pd.concat(members, axis=1).mean(axis=1, skipna=True).dropna())
    df = pd.DataFrame(cats)
    w = pd.Series({c: CATEGORY_WEIGHTS[c] for c in df.columns})
    avail = df.notna()
    summary = (df.fillna(0) * w).sum(axis=1) / (avail * w).sum(axis=1)
    summary = summary[avail.sum(axis=1) >= 2]
    return summary.dropna(), cats, scores
