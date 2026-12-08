"""Tests for app.mstr.model and app.mstr.inputs.  Run from backend/:  python -m pytest tests -q

The SNAPSHOT below is an approximate Dec 2026 balance sheet used ONLY to check the formulas.  It is never used as
live data: the app reads data/mstr_inputs.json.
"""
from __future__ import annotations

import json
import math
from datetime import date

import pytest

from app.mstr import inputs, model
from app.mstr.model import BalanceSheet, LadderRung

SNAPSHOT = BalanceSheet(btc_held=853_000, diluted_shares=438.2e6, debt=6_714e6, preferred=11_940e6,
                        usd_reserve=3_697e6, usd_cash=811e6)
SNAP_BTC, SNAP_MSTR = 52_150.0, 64.4


# ----- snapshot reproduction -----------------------------------------------------------------------------
def test_snapshot_reproduces_known_mnav():
    m = model.equity_mnav(SNAPSHOT, SNAP_BTC, SNAP_MSTR)
    assert 0.9 <= m <= 1.0
    assert m == pytest.approx(0.930, abs=0.005)
    assert model.nav_per_share(SNAPSHOT, SNAP_BTC) == pytest.approx(69.23, abs=0.05)
    assert model.enterprise_mnav(SNAPSHOT, SNAP_BTC, SNAP_MSTR) == pytest.approx(0.952, abs=0.005)


# ----- each formula, by hand --------------------------------------------------------------------------------
def test_formulas_by_hand():
    bs = BalanceSheet(btc_held=100, diluted_shares=10, debt=1000, preferred=500, usd_reserve=200, usd_cash=300)
    p, s = 50.0, 40.0
    assert model.btc_reserve(bs, p) == 5000
    assert model.net_reserve(bs, p) == 5000 + 200 + 300 - 1000 - 500  # 4000
    assert model.nav_per_share(bs, p) == 400
    assert model.market_cap(bs, s) == 400
    assert model.equity_mnav(bs, p, s) == pytest.approx(400 / 4000)
    assert model.enterprise_value(bs, s) == 400 + 1000 + 500 - 300 - 200  # 1400
    assert model.enterprise_mnav(bs, p, s) == pytest.approx(1400 / 5000)
    assert model.premium_pct(bs, p, s) == pytest.approx(-90.0)
    assert model.fair_price(bs, p, 1.5) == pytest.approx(600)
    assert model.leverage(bs, p) == pytest.approx(5000 / 4000)
    assert model.breakeven_btc(bs) == pytest.approx(10.0)


def test_fair_price_scales_linearly_with_mnav():
    a = model.fair_price(SNAPSHOT, 80_000, 1.0)
    assert model.fair_price(SNAPSHOT, 80_000, 0.8) == pytest.approx(0.8 * a)


def test_fair_price_at_current_mnav_returns_current_price():
    m = model.equity_mnav(SNAPSHOT, SNAP_BTC, SNAP_MSTR)
    assert model.fair_price(SNAPSHOT, SNAP_BTC, m) == pytest.approx(SNAP_MSTR)


# ----- reverse solver round trips ---------------------------------------------------------------------------
@pytest.mark.parametrize("btc", [20_000, 52_150, 80_000, 250_000])
@pytest.mark.parametrize("mnav", [0.6, 1.0, 1.2, 2.5])
def test_reverse_round_trip_btc_to_price_to_btc(btc, mnav):
    price = model.fair_price(SNAPSHOT, btc, mnav)
    assert price is not None
    assert model.implied_btc(SNAPSHOT, price, mnav) == pytest.approx(btc, rel=1e-9)


@pytest.mark.parametrize("price", [10.0, 64.4, 300.0])
def test_reverse_round_trip_price_to_btc_to_price(price):
    btc = model.implied_btc(SNAPSHOT, price, 1.0)
    assert model.fair_price(SNAPSHOT, btc, 1.0) == pytest.approx(price, rel=1e-9)


def test_snapshot_implied_btc_is_below_spot_when_at_discount():
    # At mNAV < 1 the stock prices in a BTC price below spot.
    assert model.implied_btc(SNAPSHOT, SNAP_MSTR, 1.0) < SNAP_BTC


# ----- edge cases -------------------------------------------------------------------------------------------
def test_zero_or_negative_net_reserve():
    be = model.breakeven_btc(SNAPSHOT)
    assert model.net_reserve(SNAPSHOT, be) == pytest.approx(0, abs=1e-3)
    low = be * 0.5
    assert model.net_reserve(SNAPSHOT, low) < 0
    assert model.equity_mnav(SNAPSHOT, low, 10) is None
    assert model.fair_price(SNAPSHOT, low, 1.0) is None
    assert model.leverage(SNAPSHOT, low) is None
    assert model.nav_per_share(SNAPSHOT, low) < 0          # shown, not hidden
    assert model.enterprise_mnav(SNAPSHOT, low, 10) is not None  # still defined


def test_reverse_below_breakeven_is_none():
    # A tiny price at a high mNAV would need a BTC price below zero.
    bs = BalanceSheet(btc_held=10, diluted_shares=10, debt=0, preferred=0, usd_reserve=1000, usd_cash=0)
    assert model.implied_btc(bs, 1.0, 1.0) is None


@pytest.mark.parametrize("field", ["btc_held", "diluted_shares", "debt", "preferred", "usd_reserve", "usd_cash"])
def test_missing_input_gives_none_not_error(field):
    bs = BalanceSheet(**{**SNAPSHOT.__dict__, field: None})
    assert field in bs.missing()
    snap = model.snapshot(bs, SNAP_BTC, SNAP_MSTR)
    assert snap["equity_mnav"] is None
    assert model.fair_price(bs, SNAP_BTC, 1.0) is None
    assert model.implied_btc(bs, SNAP_MSTR, 1.0) is None


def test_missing_prices_and_bad_values():
    assert model.equity_mnav(SNAPSHOT, None, SNAP_MSTR) is None
    assert model.equity_mnav(SNAPSHOT, SNAP_BTC, None) is None
    assert model.fair_price(SNAPSHOT, float("nan"), 1.0) is None
    assert model.fair_price(SNAPSHOT, SNAP_BTC, 0) is None
    assert model.implied_btc(SNAPSHOT, 0, 1.0) is None
    assert model.nav_per_share(BalanceSheet(1, 0, 0, 0), 1.0) is None


# ----- grid and ladder --------------------------------------------------------------------------------------
def test_btc_range_and_grid():
    assert model.btc_range(30_000, 50_000, 10_000) == [30_000, 40_000, 50_000]
    assert model.btc_range(1, 0, 1) == [] and model.btc_range(0, 1, 0) == []
    g = model.sensitivity_grid(SNAPSHOT, [40_000, 60_000], [1.2, 1.0])
    assert g[1]["prices"][1] == pytest.approx(model.fair_price(SNAPSHOT, 60_000, 1.0))
    assert g[0]["prices"][0] > g[0]["prices"][1]


def test_ladder_costs_and_fx():
    fx, fee = 1.25, 0.0015
    [r] = model.ladder(SNAPSHOT, [LadderRung(60_000, 1_000)], 1.0, fx, fee, whole_shares=True)
    lim = model.fair_price(SNAPSHOT, 60_000, 1.0)
    assert r.limit_usd == pytest.approx(lim)
    usd = 1_000 * (1 - fee) * fx
    assert r.shares == math.floor(usd / lim)
    assert r.cost_gbp <= 1_000 + 1e-9                # never spends more than the allocation
    assert r.cost_gbp == pytest.approx(r.shares * lim / fx / (1 - fee))
    assert r.fx_fee_gbp == pytest.approx(r.cost_gbp * fee)
    [f] = model.ladder(SNAPSHOT, [LadderRung(60_000, 1_000)], 1.0, fx, fee, whole_shares=False)
    assert f.cost_gbp == pytest.approx(1_000)


def test_ladder_without_fx_or_price():
    [r] = model.ladder(SNAPSHOT, [LadderRung(60_000, 1_000)], 1.0, None, 0.0015)
    assert r.shares is None and "GBP/USD unavailable" in r.notes
    [r] = model.ladder(SNAPSHOT, [LadderRung(1_000, 1_000)], 1.0, 1.25, 0.0015)
    assert r.limit_usd is None


# ----- inputs file: overrides, staleness, never-older updates ----------------------------------------------
def test_inputs_override_and_health(tmp_path):
    p = tmp_path / "mstr_inputs.json"
    doc = inputs.load(p)                               # created from the default file
    assert p.exists()
    inputs.set_override("diluted_shares", 438.2e6, "test", "2026-12-07", path=p)
    doc = inputs.load(p)
    v, src, as_of, ov = inputs.effective(doc["inputs"]["diluted_shares"])
    assert (v, src, as_of, ov) == (438.2e6, "test", "2026-12-07", True)
    rows = {r["key"]: r for r in inputs.health(doc, today=date(2026, 12, 8))}
    assert rows["diluted_shares"]["status"] == "ok"
    assert rows["btc_held"]["status"] == "stale"       # default is a quarter-end figure
    inputs.set_override("diluted_shares", None, path=p)
    assert inputs.effective(inputs.load(p)["inputs"]["diluted_shares"])[3] is False


def test_set_fetched_never_goes_backwards(tmp_path):
    doc = inputs.load(tmp_path / "x.json")
    assert inputs.set_fetched(doc, "btc_held", 900_000, "new", "2027-01-05")
    assert not inputs.set_fetched(doc, "btc_held", 800_000, "old", "2026-01-01")
    assert doc["inputs"]["btc_held"]["value"] == 900_000


def test_default_inputs_file_is_valid():
    d = json.loads(inputs.DEFAULT_PATH.read_text(encoding="utf-8"))
    assert set(inputs.KEYS) <= set(d["inputs"])
    for k in inputs.KEYS:
        it = d["inputs"][k]
        assert {"value", "source", "as_of", "override"} <= set(it)
        assert it["value"] is None or it["source"], f"{k} has a value without a source"


def test_settings_have_required_keys():
    s = inputs.settings()
    assert s["mnav_scenarios"] == [1.2, 1.0, 0.9, 0.8, 0.6]
    assert 0 <= s["fx_fee"] < 0.05
    assert set(inputs.KEYS) <= set(s["staleness"]["max_age_days"])


# ----- empirical trendline -----------------------------------------------------------------------------------
def test_loglog_fit_recovers_power_law():
    import random
    rnd = random.Random(3)
    btc = [10_000 * 1.01 ** i for i in range(300)]
    mstr = [2e-5 * p ** 1.6 * math.exp(rnd.gauss(0, 0.1)) for p in btc]
    f = model.loglog_fit(btc, mstr)
    assert f["b"] == pytest.approx(1.6, abs=0.03)
    assert f["sd"] == pytest.approx(0.1, abs=0.02)
    assert f["r2"] > 0.95 and f["n"] == 300
    t = model.loglog_predict(f, 50_000)
    assert t == pytest.approx(2e-5 * 50_000 ** 1.6, rel=0.05)
    assert model.loglog_predict(f, 50_000, 1) == pytest.approx(t * math.exp(f["sd"]))
    assert model.loglog_zscore(f, 50_000, t * math.exp(2 * f["sd"])) == pytest.approx(2.0)


def test_loglog_fit_edge_cases():
    assert model.loglog_fit([1, 2], [1, 2]) is None                       # too few points
    assert model.loglog_fit([5] * 50, list(range(1, 51))) is None         # no BTC variation
    assert model.loglog_fit([-1, 0, None] * 20, [1, 2, 3] * 20) is None   # nothing valid
    assert model.loglog_predict(None, 50_000) is None
    f = {"a": 0.0, "b": 1.0, "sd": 0.1, "r2": 1, "n": 99}
    assert model.loglog_predict(f, 0) is None and model.loglog_zscore(f, 100, -5) is None
