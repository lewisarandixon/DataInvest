"""Daily history of Strategy's balance sheet and the mNAV family of metrics.

Known points per input come from, in rising priority (a later source wins on the same date):
  1. SEC XBRL quarterly/annual figures (cached company facts, see edgar.ensure_facts)
  2. weekly holdings 8-Ks (data/mstr_8k_holdings.json; only when an SEC contact is set)
  3. snapshots recorded from data/mstr_inputs.json each time it is updated (data/mstr_history.csv)

Between known points each input is interpolated linearly in time and held flat after the last point.
`gap_days` on each day is the distance to the nearest real BTC-holdings figure: large gaps mean the mNAV for that
day is an estimate (Strategy buys in bursts, so straight-line holdings can be well off between filings).

Every metric is computed with the same functions as the live calculator (app.mstr.model), row by row.
"""
from __future__ import annotations

import csv
import json
import math
from pathlib import Path

import numpy as np
import pandas as pd

from ..config import DATA_DIR
from . import model
from .inputs import KEYS

HISTORY_CSV = DATA_DIR / "mstr_history.csv"
HOLDINGS_8K = DATA_DIR / "mstr_8k_holdings.json"


def _pts(facts: dict, concept: str, unit: str) -> list[dict]:
    return facts.get("facts", {}).get("us-gaap", {}).get(concept, {}).get("units", {}).get(unit, [])


def _instants(facts: dict, concept: str, unit: str) -> dict[pd.Timestamp, float]:
    """Point-in-time values by period end, from the most recently filed report (restated comparatives win)."""
    best: dict[str, tuple[str, float]] = {}
    for p in _pts(facts, concept, unit):
        if "start" in p or p.get("form") not in ("10-Q", "10-K", "10-Q/A", "10-K/A"):
            continue
        if p["end"] not in best or p.get("filed", "") > best[p["end"]][0]:
            best[p["end"]] = (p.get("filed", ""), float(p["val"]))
    return {pd.Timestamp(k): v for k, (_, v) in best.items()}


def points_from_facts(facts: dict, cfg: dict) -> dict[str, list[tuple[pd.Timestamp, float, str, bool]]]:
    """Known points per input from SEC XBRL: {key: [(date, value, source, estimated)]}."""
    h = cfg["history"]
    out: dict[str, list] = {k: [] for k in KEYS}
    for d, v in _instants(facts, "CryptoAssetNumberOfUnits", "Bitcoin").items():
        out["btc_held"].append((d, v, "SEC XBRL CryptoAssetNumberOfUnits", False))
    for d, v in _instants(facts, "LongTermDebt", "USD").items():
        out["debt"].append((d, v, "SEC XBRL LongTermDebt (carrying)", False))
    for d, v in _instants(facts, "CashAndCashEquivalentsAtCarryingValue", "USD").items():
        out["usd_cash"].append((d, v, "SEC XBRL CashAndCashEquivalents (incl. USD reserve)", False))
    # Preferred: liquidation preference where tagged; before that, carrying amount scaled by the first overlap ratio.
    lp = _instants(facts, "TemporaryEquityLiquidationPreference", "USD")
    carry = _instants(facts, "TemporaryEquityCarryingAmountAttributableToParent", "USD")
    overlap = sorted(set(lp) & set(carry))
    ratio = lp[overlap[0]] / carry[overlap[0]] if overlap and carry[overlap[0]] else 1.0
    for d, v in lp.items():
        out["preferred"].append((d, v, "SEC XBRL TemporaryEquityLiquidationPreference", False))
    for d, v in carry.items():
        if d not in lp:
            out["preferred"].append((d, v * ratio, f"SEC XBRL preferred carrying amount × {ratio:.3f} (estimated)", True))
    for d in {h["start"], h["no_preferred_before"]}:
        out["preferred"].append((pd.Timestamp(d), 0.0, "no preferred stock outstanding yet", False))
    # Shares: quarterly weighted-average basic shares, placed mid-quarter, adjusted for the 10-for-1 split.
    split_date, split_ratio = h["split"]["filed_before"], h["split"]["ratio"]
    by_frame: dict[str, dict] = {}  # quarterly frame -> most recently filed fact
    for p in _pts(facts, "WeightedAverageNumberOfSharesOutstandingBasic", "shares"):
        fr = p.get("frame", "")
        if "Q" in fr and "start" in p and (fr not in by_frame or p.get("filed", "") > by_frame[fr].get("filed", "")):
            by_frame[fr] = p
    for p in by_frame.values():
        v = float(p["val"]) * (split_ratio if p.get("filed", "") < split_date else 1)
        a, b = pd.Timestamp(p["start"]), pd.Timestamp(p["end"])
        out["diluted_shares"].append((a + (b - a) / 2, v, "SEC XBRL weighted-average basic shares (mid-quarter, approx.)", True))
    out["usd_reserve"].append((pd.Timestamp(h["start"]), 0.0, "included in usd_cash", False))
    return out


def load_recorded(path: Path = HISTORY_CSV) -> list[dict]:
    if not path.exists():
        return []
    with path.open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def record(doc: dict, effective, path: Path = HISTORY_CSV) -> int:
    """Append each input's current effective value (dated by its as_of) unless already recorded.  Returns rows added."""
    rows = load_recorded(path)
    have = {(r["date"], r["key"]) for r in rows}
    new = []
    for k in KEYS:
        v, src, as_of, _ov = effective(doc["inputs"][k])
        if v is None or not as_of or (as_of[:10], k) in have:
            continue
        new.append({"date": as_of[:10], "key": k, "value": repr(float(v)), "source": src or ""})
    if new:
        path.parent.mkdir(parents=True, exist_ok=True)
        exists = path.exists()
        with path.open("a", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, fieldnames=["date", "key", "value", "source"])
            if not exists:
                w.writeheader()
            w.writerows(new)
    return len(new)


def add_point(key: str, date: str, value: float, source: str, path: Path = HISTORY_CSV) -> bool:
    """Add (or replace) one dated history point for an input, e.g. a quarter-end figure from strategy.com."""
    if key not in KEYS:
        raise KeyError(f"unknown input {key!r}")
    pd.Timestamp(date)  # validates
    rows = [r for r in load_recorded(path) if not (r["date"] == date and r["key"] == key)]
    replaced = len(rows) != len(load_recorded(path))
    rows.append({"date": date, "key": key, "value": repr(float(value)), "source": source})
    rows.sort(key=lambda r: (r["date"], r["key"]))
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["date", "key", "value", "source"])
        w.writeheader()
        w.writerows(rows)
    return replaced


def load_8k(path: Path = HOLDINGS_8K) -> list[tuple[pd.Timestamp, float, str]]:
    if not path.exists():
        return []
    d = json.loads(path.read_text(encoding="utf-8"))
    return [(pd.Timestamp(v["filed"]), float(v["held"]), f"SEC 8-K {v['filed']}") for v in d.values() if v.get("held")]


def merge_points(facts_pts: dict, holdings_8k: list, recorded: list[dict]) -> dict[str, pd.DataFrame]:
    """One frame per input (index date; columns value, source, estimated), later sources winning on a date."""
    out = {}
    for k in KEYS:
        rows = {d.normalize(): (v, s, e) for d, v, s, e in facts_pts.get(k, [])}
        if k == "btc_held":
            for d, v, s in holdings_8k:
                rows[d.normalize()] = (v, s, False)
        for r in recorded:
            if r["key"] == k:
                try:
                    rows[pd.Timestamp(r["date"]).normalize()] = (float(r["value"]), r["source"] or "recorded input", False)
                except (ValueError, TypeError):
                    continue
        df = pd.DataFrame([(d, *t) for d, t in rows.items()], columns=["date", "value", "source", "estimated"])
        out[k] = df.set_index("date").sort_index() if len(df) else df
    return out


def daily_inputs(points: dict[str, pd.DataFrame], index: pd.DatetimeIndex) -> pd.DataFrame:
    """Each input on `index`: time-linear interpolation between known points, flat after the last, NaN before the first.
    Adds gap_days: distance in days to the nearest real (non-estimated) BTC-holdings point."""
    out = pd.DataFrame(index=index)
    t = index.asi8.astype(float)
    for k, df in points.items():
        if df is None or not len(df):
            out[k] = np.nan
            continue
        xs = df.index.asi8.astype(float)
        v = np.interp(t, xs, df["value"].to_numpy(float), left=np.nan, right=df["value"].iloc[-1])
        out[k] = v
    real = points.get("btc_held")
    if real is not None and len(real):
        rx = real[~real["estimated"].astype(bool)].index.to_numpy(dtype="datetime64[ns]")
        if len(rx):
            pos = np.searchsorted(rx, index.to_numpy(dtype="datetime64[ns]"))
            lo = rx[np.clip(pos - 1, 0, len(rx) - 1)]
            hi = rx[np.clip(pos, 0, len(rx) - 1)]
            idx = index.to_numpy(dtype="datetime64[ns]")
            gap = np.minimum(np.abs(idx - lo), np.abs(hi - idx)).astype("timedelta64[D]").astype(float)
            # After the last real point the gap keeps growing (holdings held flat).
            out["gap_days"] = gap
    return out


def metrics_frame(inputs_df: pd.DataFrame, btc: pd.Series, mstr: pd.Series) -> pd.DataFrame:
    """Daily metrics on MSTR's trading days, from the model functions.  BTC is the same-day close (forward-filled)."""
    idx = inputs_df.index
    b = btc.reindex(idx.union(btc.index)).ffill().reindex(idx)
    m = mstr.reindex(idx)
    rows = []
    for d, row in inputs_df.iterrows():
        vals = {k: (None if not math.isfinite(row[k]) else float(row[k])) for k in KEYS}
        bs = model.BalanceSheet(**vals)
        bp, mp = b.get(d), m.get(d)
        bp = None if bp is None or not math.isfinite(bp) else float(bp)
        mp = None if mp is None or not math.isfinite(mp) else float(mp)
        s = model.snapshot(bs, bp, mp)
        sats = s["btc_per_share"] * 1e8 if s["btc_per_share"] is not None else None
        net_sats = (s["net_reserve"] / bp / bs.diluted_shares * 1e8
                    if s["net_reserve"] is not None and bp and bs.diluted_shares else None)
        rows.append({"equity_mnav": s["equity_mnav"], "enterprise_mnav": s["enterprise_mnav"], "premium_pct": s["premium_pct"],
                     "nav_per_share": s["nav_per_share"], "implied_btc": s["implied_btc"], "leverage": s["leverage"],
                     "sats_per_share": sats, "net_sats_per_share": net_sats})
    out = pd.DataFrame(rows, index=idx, dtype=float)
    if "gap_days" in inputs_df:
        out["gap_days"] = inputs_df["gap_days"]
    return out


def rolling_beta(mstr: pd.Series, btc: pd.Series, window_days: int, min_obs: int) -> tuple[pd.Series, pd.Series]:
    """Rolling beta and correlation of MSTR daily log returns on BTC log returns over the same intervals.
    Returns are taken between consecutive MSTR trading days, so a Monday MSTR return is matched with BTC's Friday-to-
    Monday move (weekend included).  beta = cov(MSTR, BTC) / var(BTC) over a trailing `window_days` calendar window."""
    m = mstr.dropna()
    m = m[m > 0]
    b = btc.dropna()
    b = b[b > 0].reindex(m.index.union(b.index)).ffill().reindex(m.index)
    rm, rb = np.log(m).diff(), np.log(b).diff()
    ok = rm.notna() & rb.notna()
    rm, rb = rm[ok], rb[ok]
    win = f"{window_days}D"
    cov = rm.rolling(win, min_periods=min_obs).cov(rb)
    var = rb.rolling(win, min_periods=min_obs).var()
    corr = rm.rolling(win, min_periods=min_obs).corr(rb)
    return (cov / var).replace([np.inf, -np.inf], np.nan), corr
