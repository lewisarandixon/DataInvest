"""Tests for app.mstr.history (offline, synthetic data)."""
from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from app.mstr import history, inputs, model

CFG = inputs.settings()


def fact(end, val, filed, form="10-Q", start=None, frame=None):
    d = {"end": end, "val": val, "filed": filed, "form": form}
    if start:
        d["start"] = start
    if frame:
        d["frame"] = frame
    return d


FACTS = {"facts": {"us-gaap": {
    "CryptoAssetNumberOfUnits": {"units": {"Bitcoin": [fact("2024-12-31", 400_000, "2025-02-01", "10-K"),
                                                       fact("2025-12-31", 600_000, "2026-02-01", "10-K")]}},
    "LongTermDebt": {"units": {"USD": [fact("2024-12-31", 7e9, "2025-02-01"), fact("2025-12-31", 8e9, "2026-02-01")]}},
    "CashAndCashEquivalentsAtCarryingValue": {"units": {"USD": [fact("2024-12-31", 1e9, "2025-02-01")]}},
    "TemporaryEquityCarryingAmountAttributableToParent": {"units": {"USD": [fact("2025-06-30", 2e9, "2025-08-01"),
                                                                            fact("2025-12-31", 5e9, "2026-02-01")]}},
    "TemporaryEquityLiquidationPreference": {"units": {"USD": [fact("2025-12-31", 6e9, "2026-02-01")]}},
    "WeightedAverageNumberOfSharesOutstandingBasic": {"units": {"shares": [
        fact("2024-06-30", 20e6, "2024-08-01", start="2024-04-01", frame="CY2024Q2"),     # pre-split filing: x10
        fact("2025-06-30", 260e6, "2025-08-01", start="2025-04-01", frame="CY2025Q2"),
        fact("2025-06-30", 999, "2025-08-01", start="2025-01-01"),                        # 6-month duration: ignored
    ]}},
}}}


def test_points_from_facts_split_and_preferred_estimate():
    pts = history.points_from_facts(FACTS, CFG)
    sh = sorted(pts["diluted_shares"])
    assert sh[0][1] == 200e6 and sh[1][1] == 260e6               # split-adjusted
    assert sh[0][0] == pd.Timestamp("2024-05-16")                  # mid-quarter
    pref = {d: (v, est) for d, v, _s, est in pts["preferred"]}
    assert pref[pd.Timestamp("2025-12-31")] == (6e9, False)
    assert pref[pd.Timestamp("2025-06-30")] == (pytest.approx(2e9 * 1.2), True)   # carrying x (6/5)
    assert pref[pd.Timestamp(CFG["history"]["no_preferred_before"])][0] == 0


def test_merge_priority_and_daily_interpolation():
    pts = history.merge_points(history.points_from_facts(FACTS, CFG),
                               [(pd.Timestamp("2025-06-30"), 520_000.0, "8-K")],
                               [{"date": "2025-12-31", "key": "btc_held", "value": "610000", "source": "recorded"}])
    b = pts["btc_held"]
    assert b.loc["2025-12-31", "value"] == 610_000                # recorded input beats XBRL on the same date
    idx = pd.DatetimeIndex(["2024-12-01", "2024-12-31", "2025-03-31", "2025-06-30", "2026-03-01"])
    d = history.daily_inputs(pts, idx)
    assert np.isnan(d.loc["2024-12-01", "btc_held"])               # before the first point
    assert d.loc["2025-03-31", "btc_held"] == pytest.approx(400_000 + 120_000 * 90 / 181)
    assert d.loc["2026-03-01", "btc_held"] == 610_000              # flat after the last point
    assert d.loc["2025-06-30", "gap_days"] == 0
    assert d.loc["2025-03-31", "gap_days"] == 90


def test_metrics_frame_matches_model():
    idx = pd.DatetimeIndex(["2026-01-05", "2026-01-06"])
    inp = pd.DataFrame({"btc_held": [600_000, 600_000], "diluted_shares": [300e6, 300e6], "debt": [8e9, 8e9],
                        "preferred": [6e9, 6e9], "usd_reserve": [0, 0], "usd_cash": [2e9, 2e9]}, index=idx, dtype=float)
    btc = pd.Series([90_000.0, 95_000.0], index=pd.DatetimeIndex(["2026-01-04", "2026-01-06"]))  # forward-filled
    mstr = pd.Series([200.0, 210.0], index=idx)
    out = history.metrics_frame(inp, btc, mstr)
    bs = model.BalanceSheet(600_000, 300e6, 8e9, 6e9, 0, 2e9)
    assert out.loc["2026-01-05", "equity_mnav"] == pytest.approx(model.equity_mnav(bs, 90_000, 200))
    assert out.loc["2026-01-06", "enterprise_mnav"] == pytest.approx(model.enterprise_mnav(bs, 95_000, 210))
    assert out.loc["2026-01-06", "sats_per_share"] == pytest.approx(600_000 / 300e6 * 1e8)
    net = model.net_reserve(bs, 95_000)
    assert out.loc["2026-01-06", "net_sats_per_share"] == pytest.approx(net / 95_000 / 300e6 * 1e8)


def test_rolling_beta_recovers_known_beta():
    rng = np.random.default_rng(1)
    days = pd.bdate_range("2024-01-01", periods=400)
    rb = rng.normal(0, 0.03, len(days))
    rm = 2.0 * rb + rng.normal(0, 0.002, len(days))
    btc = pd.Series(50_000 * np.exp(np.cumsum(rb)), index=days)
    mstr = pd.Series(100 * np.exp(np.cumsum(rm)), index=days)
    beta, corr = history.rolling_beta(mstr, btc, 90, 45)
    assert beta.dropna().iloc[-1] == pytest.approx(2.0, abs=0.05)
    assert corr.dropna().iloc[-1] > 0.99


def test_record_appends_once(tmp_path):
    p = tmp_path / "h.csv"
    doc = inputs.load(tmp_path / "i.json")
    n1 = history.record(doc, inputs.effective, p)
    n2 = history.record(doc, inputs.effective, p)
    assert n1 >= 4 and n2 == 0
    assert {r["key"] for r in history.load_recorded(p)} >= {"btc_held", "debt"}


def test_add_point_adds_then_replaces(tmp_path):
    p = tmp_path / "h.csv"
    assert history.add_point("diluted_shares", "2026-09-30", 425_966_000, "strategy.com", p) is False
    assert history.add_point("diluted_shares", "2026-09-30", 426_000_000, "fix", p) is True
    rows = history.load_recorded(p)
    assert len(rows) == 1 and float(rows[0]["value"]) == 426_000_000
    with pytest.raises(KeyError):
        history.add_point("nope", "2026-09-30", 1, "x", p)
