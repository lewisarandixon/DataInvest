"""Tests for app.mstr.signals (synthetic data, no I/O)."""
from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from app.mstr import signals as sg

D = pd.bdate_range("2025-01-01", periods=300)


def test_change_direction_and_run_length():
    s = pd.Series(np.r_[np.linspace(100, 50, 200), np.linspace(50, 80, 100)], index=D)
    assert sg.change(s, 20) == pytest.approx((s.iloc[-1] / s.iloc[-21] - 1) * 100)
    assert sg.change(s, 20, pct=False) == pytest.approx(s.iloc[-1] - s.iloc[-21])
    assert sg.change(s, 1000) is None
    assert sg.direction(5, 3) == "rising" and sg.direction(-5, 3) == "falling" and sg.direction(1, 3) == "flat"
    assert sg.direction(None, 3) == "n/a"
    k, since = sg.run_length(s, 20, 3)
    assert 70 <= k <= 100                          # the rise started at obs 200; 20-day change turns up after it
    assert since >= D[200]


def test_indicator_shape():
    s = pd.Series(np.linspace(1, 2, 300), index=D)
    ind = sg.indicator("x", s, [5, 20, 60], 3.0, True, "x", "", 20)
    assert ind["direction"] == "rising" and set(ind["changes"]) == {"5", "20", "60"}
    assert ind["value"] == pytest.approx(2.0)


def test_zscore_trailing():
    s = pd.Series(np.r_[np.ones(250) + np.random.default_rng(0).normal(0, 0.01, 250), [2.0]],
                  index=pd.date_range("2025-01-01", periods=251))
    z = sg.zscore_trailing(s, 365)
    assert z.iloc[-1] > 5


def test_divergence_flags():
    btc = pd.Series(np.r_[np.full(50, 100.0), np.linspace(100, 120, 21)[1:]], index=D[:70])
    falling = pd.Series(np.r_[np.full(50, 2.0), np.linspace(2.0, 1.7, 21)[1:]], index=D[:70])
    assert "lagging" in sg.divergence(btc, falling, 20, 5, 5)
    assert sg.divergence(btc, btc / 50, 20, 5, 5) is None
    btc_down = pd.Series(np.r_[np.full(50, 100.0), np.linspace(100, 80, 21)[1:]], index=D[:70])
    rising = pd.Series(np.r_[np.full(50, 1.2), np.linspace(1.2, 1.4, 21)[1:]], index=D[:70])
    assert "expanding while BTC falls" in sg.divergence(btc_down, rising, 20, 5, 5)


def test_band_state_regime():
    bands = [{"max": 1.0, "label": "discount"}, {"max": 1.5, "label": "normal"}, {"max": None, "label": "high"}]
    assert [sg.band_of(v, bands) for v in (0.8, 1.2, 3)] == ["discount", "normal", "high"]
    assert sg.band_of(None, bands) is None
    m = pd.Series(np.r_[np.full(30, 1.2), np.linspace(1.2, 1.5, 30)], index=D[:60])
    assert sg.state_series(m, 20, 3).iloc[-1] == "expanding"
    btc = pd.Series(np.r_[np.linspace(100, 200, 150), np.linspace(200, 100, 150)], index=D)
    up = sg.uptrend_series(btc, 50)
    assert up.iloc[:49].isna().all() and bool(up.iloc[140]) and not bool(up.iloc[-1])
    mn = pd.Series(np.where(up.fillna(False), 2.0, 1.1), index=D)
    st = sg.regime_stats(mn, up, [0.1, 0.5, 0.9], 20)
    assert st["uptrend"]["median"] == 2.0 and st["downtrend"]["median"] == 1.1


def test_runway_and_dilution():
    assert sg.runway_years(3e9, 1.5e9) == 2.0
    assert sg.runway_years(3e9, 0) is None and sg.runway_years(None, 1) is None
    idx = pd.date_range("2026-01-01", periods=200)
    shares = pd.Series(np.linspace(400e6, 440e6, 200), index=idx)
    btc = pd.Series(np.linspace(800e3, 820e3, 200), index=idx)
    [r] = sg.dilution(shares, btc, [13])
    assert r["shares_pct"] > r["btc_pct"] > 0 and r["btc_per_share_pct"] < 0
    assert r["btc_per_share_pct"] == pytest.approx(((1 + r["btc_pct"] / 100) / (1 + r["shares_pct"] / 100) - 1) * 100)


def test_forward_returns_and_backtest():
    idx = pd.date_range("2025-01-01", periods=400)
    p = pd.Series(np.linspace(100, 500, 400), index=idx)
    f = sg.forward_returns(p, 30)
    assert f.iloc[0] == pytest.approx((p.iloc[30] / p.iloc[0] - 1) * 100)
    assert np.isnan(f.iloc[-1])
    mask = pd.Series(idx < pd.Timestamp("2025-03-01"), index=idx)
    [row] = sg.backtest(p, mask, [30], 10)
    assert row["n"] == 59 and row["episodes"] == 1 and row["pct_up"] == 100
    [few] = sg.backtest(p, mask, [30], 1000)
    assert "median" not in few and few["n"] == 59
    assert sg.episodes(pd.DatetimeIndex(["2025-01-01", "2025-01-02", "2025-03-01"])) == 2


def test_quarterly_flow():
    facts = {"facts": {"us-gaap": {"A": {"units": {"USD": [
        {"start": "2026-07-01", "end": "2026-09-30", "val": 10}, {"start": "2026-01-01", "end": "2026-09-30", "val": 30}]}},
        "B": {"units": {"USD": [{"start": "2026-04-01", "end": "2026-06-30", "val": 7}, {"start": "2026-07-01", "end": "2026-09-30", "val": 99}]}}}}}
    q = sg.quarterly_flow(facts, ["A", "B"])
    assert q == {pd.Timestamp("2026-09-30"): 10, pd.Timestamp("2026-06-30"): 7}
