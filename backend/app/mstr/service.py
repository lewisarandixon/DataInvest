"""Glue between inputs, live prices and the pure model.  Used by the API and the CLI."""
from __future__ import annotations

import math
from dataclasses import asdict

from . import datahealth, model, prices
from .inputs import balance_sheet, health, load, settings

DEFINITIONS = {
    "btc_reserve": "BTC held × BTC price.",
    "net_reserve": "BTC reserve + USD reserve + USD cash − debt − preferred notional.",
    "nav_per_share": "Net reserve ÷ diluted shares: what each share would be worth if the company sold everything and paid off all debt and preferred.",
    "equity_mnav": "Market cap ÷ net reserve. 1.0 = the share price equals NAV per share; above 1 is a premium, below 1 a discount.",
    "enterprise_mnav": "Enterprise value ÷ BTC reserve (Strategy's headline mNAV). EV = market cap + debt + preferred − USD cash − USD reserve.",
    "premium_pct": "(Equity mNAV − 1) × 100: premium (+) or discount (−) to NAV.",
    "implied_btc": "The BTC price at which today's MSTR price would equal NAV per share (equity mNAV = 1.0).",
    "leverage": "BTC reserve ÷ net reserve. At a fixed mNAV a 1% BTC move moves NAV per share by this many percent.",
    "breakeven_btc": "BTC price at which net reserve is zero: (debt + preferred − USD reserve − USD cash) ÷ BTC held.",
    "runway_years": "(USD reserve + USD cash) ÷ (yearly interest + yearly preferred dividends): years the cash covers the obligations with no new share or preferred sales.",
    "fair_price": "mNAV × (BTC held × BTC price + USD reserve + USD cash − debt − preferred) ÷ diluted shares.",
}


def _clean(x):
    if isinstance(x, float) and not math.isfinite(x):
        return None
    if isinstance(x, dict):
        return {k: _clean(v) for k, v in x.items()}
    if isinstance(x, list):
        return [_clean(v) for v in x]
    return x


def default_grid(btc_spot: float | None, cfg: dict) -> list[float]:
    g = cfg["grid"]
    step = g["step"]
    if not btc_spot:
        return model.btc_range(step * 4, step * 30, step)
    lo = max(step, math.floor(btc_spot * (1 - g["below_pct"] / 100) / step) * step)
    hi = math.ceil(btc_spot * (1 + g["above_pct"] / 100) / step) * step
    while (hi - lo) / step + 1 > g["max_rows"]:
        step *= 2
    return model.btc_range(lo, hi, step)


def snapshot() -> dict:
    cfg = settings()
    doc = load()
    bs = balance_sheet(doc)
    b, m, fx = prices.btc(), prices.mstr(), prices.gbpusd()
    metrics = model.snapshot(bs, b["value"], m["value"])
    from .inputs import obligations
    from .signals import runway_years
    ob = obligations(doc)
    cash = (bs.usd_reserve or 0) + (bs.usd_cash or 0) if bs.usd_reserve is not None or bs.usd_cash is not None else None
    annual = None if any(v is None for v in ob.values()) else sum(ob.values())
    metrics["runway_years"] = runway_years(cash, annual)
    warnings = []
    mixed = prices.mixed_timestamps(b, m)
    if mixed:
        warnings.append(mixed)
    rows = health(doc, cfg)
    for r in rows:
        if r["status"] == "missing":
            warnings.append(f"{r['label']} is missing: {r['note']}")
    if metrics["net_reserve"] is not None and metrics["net_reserve"] <= 0:
        warnings.append("Net reserve is zero or negative: equity mNAV and fair prices are undefined. Use enterprise mNAV.")
    return _clean({
        "prices": {"btc": b, "mstr": m, "gbpusd": fx},
        "metrics": metrics,
        "inputs": rows,
        "missing": bs.missing(),
        "warnings": warnings,
        "fetch_errors": prices.errors(),
        "health": datahealth.report(cfg, rows, {"btc": b, "mstr": m, "gbpusd": fx}),
        "settings": {k: v for k, v in cfg.items() if not k.startswith("_")},
        "definitions": DEFINITIONS,
        "grid_default": default_grid(b["value"], cfg),
    })


def calc(btc_prices: list[float] | None = None, mnavs: list[float] | None = None, limit_usd: float | None = None,
         rungs: list[dict] | None = None, ladder_mnav: float | None = None, fx_fee: float | None = None,
         gbpusd: float | None = None, whole_shares: bool | None = None) -> dict:
    """Sensitivity grid, reverse solver and ladder in one call (all optional)."""
    cfg = settings()
    bs = balance_sheet(load())
    ms = mnavs or cfg["mnav_scenarios"]
    out: dict = {"mnavs": ms}
    if btc_prices is None:
        btc_prices = default_grid(prices.btc()["value"], cfg)
    out["grid"] = model.sensitivity_grid(bs, btc_prices, ms)
    if limit_usd:
        out["reverse"] = model.reverse_table(bs, limit_usd, ms)
    if rungs:
        fx = gbpusd if gbpusd else prices.gbpusd()["value"]
        res = model.ladder(bs, [model.LadderRung(float(r["btc"]), float(r["alloc_gbp"])) for r in rungs],
                           ladder_mnav if ladder_mnav is not None else cfg["ladder"]["default_mnav"], fx,
                           cfg["fx_fee"] if fx_fee is None else fx_fee,
                           cfg["ladder"]["whole_shares"] if whole_shares is None else whole_shares)
        out["ladder"] = [asdict(r) for r in res]
        out["gbpusd"] = fx
    return _clean(out)


def trend(start: str, levels: list[float] | None = None, sds: tuple[float, ...] = (-2, -1, 0, 1, 2)) -> dict:
    """Empirical MSTR-vs-BTC trendline fitted on daily closes from `start` (MSTR trading days; BTC same-day close).
    Returns the fit, a daily history of MSTR vs its trend and bands, weekly scatter points, and trend prices at
    `levels`.  Descriptive only: it says where MSTR has typically traded for a BTC price, not where it will."""
    import pandas as pd

    from .. import db

    with db.connect() as con:
        btc = db.read_series(con, "btc.price").dropna()
        mstr = db.read_series(con, "mstr.price").dropna()
    if btc.empty or mstr.empty:
        return {"fit": None, "error": "no price history"}
    b = btc.reindex(mstr.index.union(btc.index)).ffill().reindex(mstr.index)
    df = pd.DataFrame({"m": mstr, "b": b}).dropna()
    df = df[df.index >= pd.Timestamp(start)]
    fit = model.loglog_fit(df["b"].tolist(), df["m"].tolist())
    ms = lambda d: int(pd.Timestamp(d).value // 1_000_000)  # noqa: E731
    out: dict = {"start": start, "fit": fit, "sds": list(sds)}
    if not fit:
        out["error"] = "not enough data in this window"
        return _clean(out)
    out["history"] = [[ms(d), float(r.m), float(r.b)] + [model.loglog_predict(fit, float(r.b), k) for k in sds]
                      for d, r in df.iterrows()]
    wk = df.resample("W-FRI").last().dropna()
    out["scatter"] = [[float(r.b), float(r.m), ms(d)] for d, r in wk.iterrows()]
    last_d = df.index[-1]
    out["latest"] = {"date": ms(last_d), "btc": float(df["b"].iloc[-1]), "mstr": float(df["m"].iloc[-1]),
                     "z": model.loglog_zscore(fit, float(df["b"].iloc[-1]), float(df["m"].iloc[-1]))}
    live_b, live_m = prices.btc()["value"], prices.mstr()["value"]
    out["live"] = {"btc": live_b, "mstr": live_m, "z": model.loglog_zscore(fit, live_b, live_m),
                   "trend": model.loglog_predict(fit, live_b)}
    out["levels"] = [{"btc": p, "prices": [model.loglog_predict(fit, p, k) for k in sds]} for p in (levels or [])]
    return _clean(out)


def _series(ids: list[str]) -> dict:
    from .. import db
    with db.connect() as con:
        return {i: db.read_series(con, i).dropna() for i in ids}


def signals() -> dict:
    """Phase 3: trend readings, regime, regime-based mNAV ranges, runway, dilution pace and the descriptive backtest."""
    import pandas as pd

    from . import edgar, history
    from . import signals as sg
    from .inputs import KEYS, effective, obligations

    cfg = settings()
    c = cfg["signals"]
    S = _series(["mstr.mnav.equity", "mstr.mnav.enterprise", "mstr.premium_pct", "mstr.beta.90d", "mstr.beta.180d",
                 "mstr.corr.90d", "mstr.sats_per_share", "mstr.gap_days", "mstr.leverage", "btc.price", "mstr.price"])
    eq, en, btc, px = S["mstr.mnav.equity"], S["mstr.mnav.enterprise"], S["btc.price"], S["mstr.price"]
    out: dict = {"settings": {k: v for k, v in c.items() if not k.startswith("_")}}
    if eq.empty or btc.empty:
        out["error"] = "no mNAV history yet: run a refresh"
        return _clean(out)
    W, mw, fl = c["windows"], c["main_window"], c["flat"]
    z = sg.zscore_trailing(eq, c["zscore_window_days"])
    b90 = S["mstr.beta.90d"]
    beta_drift = b90.rolling(f"{c['beta_drift_days']}D", min_periods=60).mean() if len(b90) else b90
    btc_on = btc.reindex(eq.index.union(btc.index)).ffill().reindex(eq.index)
    out["indicators"] = [
        sg.indicator("Equity mNAV", eq, W, fl["mnav_pct"], True, "x", "market cap ÷ net reserve", mw),
        sg.indicator("Enterprise mNAV", en, W, fl["mnav_pct"], True, "x", "EV ÷ BTC reserve", mw),
        sg.indicator("mNAV z-score (1y)", z, W, fl["z_abs"], False, "σ", "equity mNAV vs its own trailing year", mw),
        sg.indicator("BTC price", btc_on, W, fl["price_pct"], True, "USD", "daily close", mw),
        sg.indicator("MSTR price", px[px.index >= eq.index[0]], W, fl["price_pct"], True, "USD", "daily close", mw),
        sg.indicator("Beta to BTC (90d)", b90, W, fl["beta_abs"], False, "x", "how much MSTR moves per 1% BTC move", mw),
        sg.indicator(f"Beta drift ({c['beta_drift_days']}d average of 90d beta)", beta_drift.dropna(), W, fl["beta_abs"], False, "x",
                     "is MSTR becoming more or less sensitive to BTC?", 60),
        sg.indicator("Correlation with BTC (90d)", S["mstr.corr.90d"], W, fl["corr_abs"], False, "", "", mw),
        sg.indicator("BTC per share (sats)", S["mstr.sats_per_share"], W, fl["sats_pct"], True, "sats", "accretion (+) or dilution (−)", 60),
    ]
    div = c["divergence"]
    out["divergence"] = sg.divergence(btc, eq, div["window"], div["btc_move_pct"], div["mnav_move_pct"])

    # Regime: BTC trend + mNAV band and state; mNAV ranges by BTC regime for the key-levels table.
    up = sg.uptrend_series(btc, c["btc_trend_ma_days"])
    ma = btc.rolling(c["btc_trend_ma_days"]).mean()
    up_now = bool(up.dropna().iloc[-1]) if len(up.dropna()) else None
    u = up.dropna()
    run_start = None
    if len(u):
        flips = u.ne(u.shift()).cumsum()
        run_start = u[flips == flips.iloc[-1]].index[0].isoformat()[:10]
    # Equity mNAV is unstable when net reserve is small (early 2023): leave those days out of the regime ranges.
    lev = S["mstr.leverage"].reindex(eq.index)
    eq_stable = eq[lev <= c["regime_max_leverage"]]
    st = sg.state_series(eq, mw, fl["mnav_pct"])
    m_now = float(eq.iloc[-1])
    band = sg.band_of(m_now, c["mnav_bands"])
    state = st.dropna().iloc[-1] if len(st.dropna()) else None
    out["regime"] = {
        "btc_uptrend": up_now, "btc_trend_since": run_start, "btc_vs_ma_pct": (float(btc.iloc[-1] / ma.iloc[-1] - 1) * 100) if ma.notna().iloc[-1] else None,
        "ma_days": c["btc_trend_ma_days"], "mnav": m_now, "band": band, "state": state,
        "label": f"{band}, {state}" if band and state else None,
        "stats": sg.regime_stats(eq_stable, up, c["regime_quantiles"], c["regime_min_days"]),
        "stats_enterprise": sg.regime_stats(en, up, c["regime_quantiles"], c["regime_min_days"]),
        "excluded_days": int(len(eq) - len(eq_stable)), "max_leverage": c["regime_max_leverage"],
        "history_from": eq.index[0].isoformat()[:10],
    }

    # Funding pressure: cash ÷ (interest + preferred dividends), now and by quarter.
    doc = load()
    ob = obligations(doc)
    bs = balance_sheet(doc)
    cash = (bs.usd_cash or 0) + (bs.usd_reserve or 0)
    annual = (ob["annual_interest"] or 0) + (ob["annual_pref_dividends"] or 0) if ob["annual_pref_dividends"] is not None else None
    hist = []
    facts = edgar.ensure_facts(cfg["history"]["facts_max_age_days"])
    if facts:
        dv = sg.quarterly_flow(facts, edgar.OBLIGATION_MAP["annual_pref_dividends"])
        it = sg.quarterly_flow(facts, edgar.OBLIGATION_MAP["annual_interest"])
        cash_q = history._instants(facts, "CashAndCashEquivalentsAtCarryingValue", "USD")
        last_int = None
        for q in sorted(set(dv) | set(it)):
            if q in it:
                last_int = it[q]
            a = 4 * (dv.get(q, 0.0) + (it.get(q, last_int) or 0.0))
            if q in cash_q and a > 0:
                if q < pd.Timestamp(cfg["history"]["no_preferred_before"]):
                    continue  # before preferred dividends the runway is not meaningful
                hist.append({"quarter_end": q.isoformat()[:10], "cash": cash_q[q], "annual_obligations": a,
                             "runway_years": sg.runway_years(cash_q[q], a)})
    out["runway"] = {"years": sg.runway_years(cash, annual), "cash": cash, "annual_obligations": annual,
                     "interest": ob["annual_interest"], "dividends": ob["annual_pref_dividends"], "history": hist[-12:],
                     "direction": (sg.direction(hist[-1]["runway_years"] - hist[-2]["runway_years"], 0.1) if len(hist) >= 2 else "n/a")}

    # Dilution pace from the daily inputs history (interpolated between known points).
    if facts:
        pts = history.merge_points(history.points_from_facts(facts, cfg), history.load_8k(), history.load_recorded())
        idx = pd.date_range(pd.Timestamp(cfg["history"]["start"]), pd.Timestamp.now().normalize(), freq="D")
        di = history.daily_inputs(pts, idx)
        out["dilution"] = sg.dilution(di["diluted_shares"], di["btc_held"], c["dilution_weeks"])
        known = pts["btc_held"].index
        out["dilution_known_points"] = [d.isoformat()[:10] for d in known[known >= idx[-1] - pd.Timedelta(weeks=max(c["dilution_weeks"]))]]

    # Descriptive backtest: MSTR forward returns after days in the same mNAV band and state as today.
    bands = eq.map(lambda v: sg.band_of(v, c["mnav_bands"]))
    cond, label = (bands == band) & (st == state), f"equity mNAV in the '{band}' band and {state}"
    px = px[px.index >= eq.index[0]]  # baseline = the same period as the mNAV history
    rows = sg.backtest(px, cond, c["backtest_horizons_days"], c["backtest_min_samples"])
    if all(r.get("median") is None for r in rows):
        cond, label = bands == band, f"equity mNAV in the '{band}' band (any trend: too few days in band and {state})"
        rows = sg.backtest(px, cond, c["backtest_horizons_days"], c["backtest_min_samples"])
    out["backtest"] = {"condition": label, "rows": rows, "from": eq.index[0].isoformat()[:10]}
    return _clean(out)
