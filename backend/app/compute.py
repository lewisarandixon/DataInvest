"""Compute every derived series from the raw data.  Usage:  python -m app.compute"""
from __future__ import annotations

import time

import numpy as np
import pandas as pd

from . import db
from .catalog import ALTCOIN_WIKI, CM_ASSETS, COT_MARKETS, INFLUENCER_WIKI, YAHOO
from .metrics import macro, recession, regression, risk


class Writer:
    def __init__(self, con):
        self.con = con
        self.raw: dict[str, pd.Series] = {}
        self.n = 0

    def get(self, sid: str) -> pd.Series:
        if sid not in self.raw:
            self.raw[sid] = db.read_series(self.con, sid)
        return self.raw[sid]

    def meta_name(self, sid: str) -> str:
        row = self.con.execute("SELECT name FROM series_meta WHERE series_id = ?", (sid,)).fetchone()
        return row[0] if row else sid

    def put(self, sid: str, s: pd.Series, name: str, category: str, subcategory: str, unit: str = "",
            freq: str = "D", description: str = "", **extra) -> pd.Series:
        db.write_series(self.con, sid, s, name=name, category=category, subcategory=subcategory, unit=unit,
                        freq=freq, source="derived", description=description, extra=extra)
        self.raw[sid] = s
        self.n += 1
        return s


def compute_btc_price_models(w: Writer) -> None:
    price = w.get("btc.price")
    if price.empty:
        return
    idx = regression.future_index(price.index[-1])
    for q, coefs in regression.PAPER_COEFS.items():
        w.put(f"btc.quantile.paper.q{int(q * 100):02d}", regression.project(coefs, idx),
              f"Quantile {int(q * 100)}% (Cowen paper)", "Crypto", "Regression", "USD",
              description="Cowen (May 2026) asymmetric quantile regression, published coefficients.",
              coefs=list(coefs))
    fitted = regression.fit_quantiles(price)
    for q, coefs in fitted.items():
        w.put(f"btc.quantile.fit.q{int(q * 100):02d}", regression.project(coefs, idx),
              f"Quantile {int(q * 100)}% (refit)", "Crypto", "Regression", "USD",
              description="Quadratic-in-ln(time) quantile regression refit on all daily closes.",
              coefs=[round(c, 4) for c in coefs])
    fv, (a, b) = regression.log_regression_fair_value(price)
    w.put("btc.logreg.fair_value", fv, "Log Regression Fair Value", "Crypto", "Regression", "USD",
          description="log10(price) = a*ln(days since 2009) + b, fitted on all data.", a=a, b=b)

    # Moving averages Cowen references.
    # Weekly-close averages, matching TradingView weekly charts (what Cowen reads).
    wk = "Average of weekly closes (Mon-Sun UTC weeks), current week at the latest price, as on a TradingView weekly chart."
    w.put("btc.sma.20w", risk.weekly_ma(price, 20), "BTC 20-Week SMA", "Crypto", "Moving Averages", "USD", description=wk)
    w.put("btc.ema.21w", risk.weekly_ma(price, 21, "ema"), "BTC 21-Week EMA", "Crypto", "Moving Averages", "USD", description=wk)
    w.put("btc.sma.50w", risk.weekly_ma(price, 50), "BTC 50-Week SMA", "Crypto", "Moving Averages", "USD", description=wk)
    w.put("btc.sma.200w", risk.weekly_ma(price, 200), "BTC 200-Week SMA", "Crypto", "Moving Averages", "USD", description=wk)

    # --- price risk components -------------------------------------------------------------
    q01 = regression.project(regression.PAPER_COEFS[0.01], price.index)
    q99 = regression.project(regression.PAPER_COEFS[0.99], price.index)
    comps: dict[str, pd.Series] = {}
    comps["btc.risk.price.quantile"] = w.put(
        "btc.risk.price.quantile", risk.position(price, q01, q99), "Quantile Band Position Risk", "Risk", "Price Risk",
        "0-1", description="Log position of price between Cowen's 1st and 99th percentile regression lines.")
    lo, up, cr = risk.cowen_corridor(price)
    w.put("btc.corridor.lower", lo, "Cowen Corridor Lower", "Crypto", "Moving Averages", "USD")
    w.put("btc.corridor.upper", up, "Cowen Corridor Upper", "Crypto", "Moving Averages", "USD")
    comps["btc.risk.price.corridor"] = w.put(
        "btc.risk.price.corridor", cr.dropna(), "Cowen Corridor Risk", "Risk", "Price Risk", "0-1",
        description="Log position between the Cowen Corridor bounds (20WMA * 16pi^2/sqrt(d) and 20WMA * sqrt(d)/100).")
    sma50w = w.get("btc.sma.50w")
    r50, env50 = risk.envelope_risk((price / sma50w).dropna())
    comps["btc.risk.price.sma50w"] = w.put(
        "btc.risk.price.sma50w", r50, "Price / 50W SMA Risk", "Risk", "Price Risk", "0-1",
        description="Extension above the 50-week SMA, scored within a decaying envelope fitted to cycle tops and bottoms.",
        peaks=env50.peak_points, bottoms=env50.bottom_points)
    sma20w = w.get("btc.sma.20w")
    r20, env20 = risk.envelope_risk((price / sma20w).dropna(), bottom_window=(-200, 200))
    comps["btc.risk.price.bubble"] = w.put(
        "btc.risk.price.bubble", r20, "Short-Term Bubble Risk", "Risk", "Price Risk", "0-1",
        description="Price / 20-week SMA scored within a decaying cycle envelope.",
        peaks=env20.peak_points, bottoms=env20.bottom_points)
    fng = w.get("crypto.fear_greed")
    if not fng.empty:
        comps["btc.risk.price.fear_greed"] = w.put(
            "btc.risk.price.fear_greed", fng.rolling(90, min_periods=30).mean() / 100, "Fear & Greed (90D SMA)",
            "Risk", "Price Risk", "0-1", description="alternative.me Fear & Greed, 90-day average, scaled to 0-1.")
    w.put("btc.risk.price", risk.weighted_mean(comps, min_count=2), "Bitcoin Price Risk", "Risk", "Summary", "0-1",
          description="Equal-weight average of the price-based risk indicators (ITC-style approximation, not ITC's proprietary metric).",
          components=list(comps))


def _transferred_price_models(w: Writer, rprice: pd.Series, sply: pd.Series) -> tuple[pd.Series, pd.Series]:
    """Terminal price, balanced price and CVDD from bitcoin-data.com, put back on the standard scale.

    Its terminal price and CVDD run low by circulating supply / 6M (~3.3x): its terminal price sat below the
    Oct 2025 peak, and its CVDD read $4.7K at the Nov 2022 low that CVDD famously marked (~$15.5K). Multiplying by
    supply / 6M reproduces Cowen's figures (Jul 2026: terminal $320K, balanced $37.7K; Oct: balanced $38K) and puts
    CVDD at the 2022 low. Its balanced price uses yet another transferred price, so it is rebuilt from the standard
    definitions: transferred = terminal / 21, balanced = realized - transferred."""
    raw_term, raw_cvdd = w.get("btc.bgeo.terminal_price"), w.get("btc.bgeo.cvdd")
    if raw_term.empty:
        return pd.Series(dtype=float), pd.Series(dtype=float)
    scale = (sply / 6e6).reindex(raw_term.index.union(raw_cvdd.index)).ffill()
    note = " Rescaled from bitcoin-data.com (x supply/6M) to the standard definition; free data starts Dec 2022."
    term = w.put("btc.terminal_price", (raw_term * scale).dropna(), "Terminal Price", "On-Chain", "Valuation", "USD",
                 description="Transferred price x 21: historically a ceiling for cycle tops." + note)
    tp = term / 21
    bal = w.put("btc.balanced_price", (rprice - tp).dropna(), "Balanced Price", "On-Chain", "Valuation", "USD",
                description="Realized price minus transferred price (terminal price / 21): has marked deep cycle bottoms."
                            + note)
    if not raw_cvdd.empty:
        w.put("btc.cvdd", (raw_cvdd * scale).dropna(), "CVDD (Cumulative Value Days Destroyed)", "On-Chain",
              "Valuation", "USD", description="Cumulative value-days destroyed / (market age x 6M): a historical floor."
                                              + note)
    return bal, term


def compute_btc_onchain(w: Writer) -> None:
    price, mcap, mvrv, sply = (w.get(k) for k in ("btc.price", "btc.mcap", "btc.mvrv", "btc.supply"))
    if mvrv.empty or mcap.empty:
        return
    rcap = (mcap / mvrv).dropna()
    w.put("btc.realized_cap", rcap, "Realized Cap", "On-Chain", "Valuation", "USD",
          description="Market cap / MVRV (CoinMetrics community exposes MVRV but not realized cap).")
    rprice = w.put("btc.realized_price", (rcap / sply).dropna(), "Realized Price", "On-Chain", "Valuation", "USD",
                   description="Realized cap / circulating supply: the average price at which each coin last moved.")
    mvrv_z = ((mcap - rcap) / mcap.expanding(min_periods=365).std()).dropna()
    w.put("btc.mvrv_z", mvrv_z, "MVRV Z-Score", "On-Chain", "Valuation", "z",
          description="(Market cap - realized cap) / expanding std of market cap.")
    iss = w.get("btc.issuance_usd")
    puell = (iss / iss.rolling(365, min_periods=300).mean()).dropna()
    w.put("btc.puell", puell, "Puell Multiple", "On-Chain", "Mining", "ratio",
          description="Daily issuance (USD) / its 365-day average.")
    fees_usd = (w.get("btc.fees_native") * price).dropna()
    w.put("btc.fees_usd", fees_usd, "Total Fees (USD)", "On-Chain", "Transactions", "USD")

    comps: dict[str, pd.Series] = {}
    weights: dict[str, float] = {}
    specs = [
        # key, series, envelope kwargs, name, default weight
        ("mvrv", mvrv, dict(log=True, fit_from="2011-01-01"), "MVRV Risk", 1.0),
        ("mvrv_z", mvrv_z, dict(log=False, fit_from="2012-01-01"), "MVRV Z-Score Risk", 1.0),
        ("puell", puell.rolling(7).mean().dropna(), dict(log=True), "Puell Multiple Risk", 1.0),
        # In ITC's on-chain composite (Cowen's Jul 2026 scorecard: 0.0 now, 0.106 a year earlier), so weight 1.
        ("fees", fees_usd.rolling(7).mean().dropna(), dict(log=True, fit_from="2012-01-01"), "Transaction Fees Risk", 1.0),
    ]
    for key, s, kw, name, wt in specs:
        r, env = risk.envelope_risk(s, **kw)
        r = r[r.index >= pd.Timestamp("2011-01-01")]  # 2010 on-chain values are warm-up artefacts
        sid = f"btc.risk.onchain.{key}"
        comps[sid] = w.put(
            sid, r, name, "Risk", "On-Chain Risk", "0-1",
            description="Scored within an envelope fitted through the indicator's values at past cycle tops/bottoms.",
            peaks=env.peak_points, bottoms=env.bottom_points)
        weights[sid] = wt
    bal, term = _transferred_price_models(w, rprice, sply)
    if not bal.empty and not term.empty:
        tr = risk.position(price[price.index >= bal.index[0]], bal.reindex(price.index).ffill(limit=3),
                           term.reindex(price.index).ffill(limit=3)).dropna()
        comps["btc.risk.onchain.terminal"] = w.put(
            "btc.risk.onchain.terminal", tr, "Terminal Price Risk", "Risk", "On-Chain Risk", "0-1",
            description="Log position of price between balanced price (0) and terminal price (1), as ITC scales it "
                        "(matches Cowen's 0.255 for 15 Jul 2026). Free data starts Dec 2022, so it joins the "
                        "on-chain average from then.")
        weights["btc.risk.onchain.terminal"] = 1.0
    sip = w.get("btc.supply_profit_btc")
    if not sip.empty:
        w.put("btc.supply_profit_pct", (sip / sply.reindex(sip.index).ffill() * 100).dropna(), "Supply in Profit (%)",
              "On-Chain", "Supply", "%", description="Share of circulating BTC last moved below today's price.")
    w.put("btc.risk.onchain", risk.weighted_mean(comps, weights, min_count=2), "Bitcoin On-Chain Risk", "Risk", "Summary",
          "0-1", description="Weighted average of the on-chain risk indicators.", components=list(comps), weights=weights)
    _ = rprice


def _surge_percentile(x: pd.Series, baseline: str | int, min_hist: int) -> pd.Series:
    """Look-ahead-free score of attention *relative to its own recent baseline*: expanding percentile of
    ln(level / rolling median). Robust to the secular decline in Wikipedia/Google traffic."""
    x = x[x > 0]
    z = np.log(x / x.rolling(baseline, min_periods=min_hist).median()).dropna()
    return z.expanding(min_periods=min_hist).rank(pct=True).dropna()


def _attention_group(w: Writer, slugs: list[str], prefix: str, kind: str) -> tuple[dict[str, pd.Series], pd.Series]:
    """Per-article surge scores plus a normalised level index (30-day views / own 2-year median, averaged)."""
    scores: dict[str, pd.Series] = {}
    ratios: dict[str, pd.Series] = {}
    for slug in slugs:
        views = w.get(f"social.wiki.{slug}")
        if len(views) < 500:
            continue
        v30 = views[views > 0].rolling(30, min_periods=20).mean().dropna()
        name = w.meta_name(f"social.wiki.{slug}").replace("Wikipedia Views: ", "")
        scores[slug] = w.put(f"{prefix}_{slug}", _surge_percentile(v30, "730D", 365),
                             f"{kind} attention: {name}", "Risk", "Social Risk", "0-1",
                             description="Expanding percentile of ln(30-day avg Wikipedia views / 2-year median).")
        ratios[slug] = (v30 / v30.rolling("730D", min_periods=180).median()).dropna()
    # Geometric mean, so one article's mania (Dogecoin 2021 was ~1000x normal) can't swamp the group.
    level = np.exp(np.log(pd.DataFrame(ratios)).mean(axis=1, skipna=True)).dropna() if ratios else pd.Series(dtype=float)
    return scores, level


def compute_social(w: Writer) -> None:
    comps: dict[str, pd.Series] = {}
    for slug, label in (("bitcoin", "Bitcoin"), ("ethereum", "Ethereum"), ("crypto", "Cryptocurrency")):
        views = w.get(f"social.wiki.{slug}")
        if len(views) > 800:
            sid = f"btc.risk.social.wiki_{slug}"
            comps[sid] = w.put(
                sid, _surge_percentile(views.rolling(30, min_periods=20).mean().dropna(), "730D", 365),
                f"Wikipedia '{label}' Attention Risk", "Risk", "Social Risk", "0-1",
                description="Expanding percentile of ln(30-day avg page views / 2-year median views).")
        tr = w.get(f"social.trends.{slug}")
        if len(tr) > 60:
            sid = f"btc.risk.social.trends_{slug}"
            r = _surge_percentile(tr[tr.index >= "2011-01-01"], 24, 24)
            daily = r.reindex(pd.date_range(r.index[0], pd.Timestamp.now().normalize(), freq="D")).ffill(limit=62)
            comps[sid] = w.put(
                sid, daily.dropna(), f"Google Trends '{slug}' Attention Risk", "Risk", "Social Risk", "0-1",
                description="Expanding percentile of ln(monthly search interest / 24-month median), held daily.")

    # Influencers: the best-known crypto figures, normalised against their own baselines and averaged.
    infl, infl_level = _attention_group(w, INFLUENCER_WIKI, "social.influencer.score", "Influencer")
    yt = _youtube_score(w)
    if yt is not None:
        infl["youtube"] = yt
    if len(infl) >= 2:
        comps["btc.risk.social.influencers"] = w.put(
            "btc.risk.social.influencers", risk.weighted_mean(infl, min_count=2), "Influencer Attention Index",
            "Risk", "Social Risk", "0-1", components=[f"social.influencer.score_{k}" for k in infl if k != "youtube"],
            description="Average surge score of attention on leading crypto figures (Saylor, Vitalik, Satoshi, CZ, "
                        "Armstrong, Cathie Wood: Wikipedia views vs each person's own 2-year baseline), plus YouTube "
                        "channel view growth once a YouTube key has collected 90+ days. 0 = ignored, 1 = mania.")
        w.put("social.influencer_level", infl_level, "Influencer Attention (x normal)", "Social", "Influencers", "x",
              description="Geometric mean over the tracked figures of 30-day Wikipedia views / own 2-year median. 1 = normal; "
                          "2 = twice the usual attention.")
    alts, alt_level = _attention_group(w, ALTCOIN_WIKI, "social.altcoin.score", "Altcoin")
    if len(alts) >= 2:
        comps["btc.risk.social.altcoins"] = w.put(
            "btc.risk.social.altcoins", risk.weighted_mean(alts, min_count=2), "Altcoin Speculation Attention",
            "Risk", "Social Risk", "0-1", components=[f"social.altcoin.score_{k}" for k in alts],
            description="Average surge score of Wikipedia attention on Dogecoin, Solana, XRP, Cardano and NFTs: "
                        "speculative retail interest that historically peaks late in bull markets.")
        w.put("social.altcoin_level", alt_level, "Altcoin Attention (x normal)", "Social", "Influencers", "x",
              description="Geometric mean of 30-day views / own 2-year median across the altcoin articles.")
    if len(comps) >= 2:
        w.put("btc.risk.social", risk.weighted_mean(comps, min_count=2), "Bitcoin Social Risk", "Risk", "Summary", "0-1",
              description="Average attention-surge score across Wikipedia page views (Bitcoin, Ethereum, "
                          "Cryptocurrency), Google search interest, the Influencer Attention Index and altcoin "
                          "speculation attention.",
              components=list(comps))


def _youtube_score(w: Writer) -> pd.Series | None:
    """Daily view growth across tracked crypto YouTube channels, as an expanding percentile (needs 90+ days)."""
    views = w.get("social.youtube.total_views")
    if len(views) < 90:
        return None
    daily = views.resample("D").last().interpolate(limit=3).diff().clip(lower=0).dropna()
    s = daily.rolling(7, min_periods=5).mean().dropna()
    return w.put("social.influencer.score_youtube", s.expanding(min_periods=60).rank(pct=True).dropna(),
                 "Influencer attention: YouTube view growth", "Risk", "Social Risk", "0-1",
                 description="Expanding percentile of 7-day average daily views across the tracked crypto channels.")


# ---------------------------------------------------------------------------------------------
# Whale activity: exchange flows (ITC "whale watching" method: multi-window percentiles, smoothed)
# ---------------------------------------------------------------------------------------------
WHALE_WINDOWS = (4, 6, 8)  # years


def _itc_score(x: pd.Series) -> pd.Series:
    """Percentile-rank x within trailing 4, 6 and 8-year windows, take the median of the three, then smooth
    with score = 0.1 * new + 0.9 * previous (ITC's whale-watching recipe). Look-ahead free."""
    x = x.dropna()
    ranks = [x.rolling(f"{365 * y}D", min_periods=730).rank(pct=True) for y in WHALE_WINDOWS]
    med = pd.concat(ranks, axis=1).median(axis=1, skipna=True).dropna()
    return med.ewm(alpha=0.1, adjust=False).mean()


def compute_whales(w: Writer) -> None:
    inflow, outflow, bal = w.get("btc.exchange_inflow"), w.get("btc.exchange_outflow"), w.get("btc.exchange_balance")
    in_usd, out_usd, mcap = w.get("btc.exchange_inflow_usd"), w.get("btc.exchange_outflow_usd"), w.get("btc.mcap")
    if min(len(inflow), len(outflow), len(bal)) < 1000:
        return
    df = pd.DataFrame({"in": inflow, "out": outflow, "bal": bal, "in_usd": in_usd, "out_usd": out_usd,
                       "mcap": mcap}).loc["2012-01-01":].dropna(subset=["in", "out", "bal"])
    net = df["in"] - df["out"]
    w.put("btc.exchange_netflow", net, "Exchange Net Flow (BTC)", "On-Chain", "Exchange Flows", "coins",
          description="Daily exchange inflow minus outflow. Positive = coins moving onto exchanges (potential selling).")
    net30 = net.rolling(30, min_periods=25).sum()
    w.put("btc.exchange_netflow_30d", net30.dropna(), "Exchange Net Flow, 30-day sum (BTC)", "On-Chain",
          "Exchange Flows", "coins")
    w.put("btc.exchange_balance_pct", (df["bal"] / w.get("btc.supply").reindex(df.index).ffill() * 100).dropna(),
          "Exchange Balance (% of supply)", "On-Chain", "Exchange Flows", "%",
          description="Share of circulating BTC held in CoinMetrics-tagged exchange wallets.")

    # Activity: how much is moving through exchanges relative to the market (buying AND selling).
    gross_turnover = ((df["in_usd"] + df["out_usd"]).rolling(7, min_periods=5).mean() / df["mcap"]).dropna()
    gross_btc = (df["in"] + df["out"]).rolling(7, min_periods=5).mean() / df["bal"]
    act_inputs = {
        "turnover": _itc_score(gross_turnover),     # USD through exchanges / market cap
        "flow_vs_balance": _itc_score(gross_btc),   # BTC through exchanges / exchange reserves
        "inflow": _itc_score(df["in"].rolling(7, min_periods=5).mean()),
        "outflow": _itc_score(df["out"].rolling(7, min_periods=5).mean()),
    }
    w.put("btc.whale.activity", risk.weighted_mean(act_inputs, min_count=2), "Whale Activity", "Risk", "Whales", "0-1",
          description="How busy exchange flows are versus the last 4-8 years: gross USD flow / market cap, gross BTC "
                      "flow / exchange reserves, 7-day inflow and outflow. Each is percentile-ranked over 4, 6 and "
                      "8-year windows, the median taken and smoothed (0.1 x new + 0.9 x previous). High = whales "
                      "active, in either direction.")
    # Direction: deposits (sell pressure) vs withdrawals (accumulation into cold storage).
    ratio = (df["in"].rolling(7, min_periods=5).sum() / df["out"].rolling(7, min_periods=5).sum())
    dir_inputs = {
        "net30_vs_bal": _itc_score(net30 / df["bal"]),
        "balance_change": _itc_score(df["bal"].pct_change(30, fill_method=None)),
        "in_out_ratio": _itc_score(np.log(ratio.replace(0, np.nan))),
    }
    sp = risk.weighted_mean(dir_inputs, min_count=2)
    w.put("btc.whale.selling_pressure", sp, "Whale Selling Pressure", "Risk", "Whales", "0-1",
          description="Direction of exchange flows versus the last 4-8 years: 30-day net flow / exchange reserves, "
                      "30-day change in exchange balance and the 7-day inflow/outflow ratio, scored with the same "
                      "percentile recipe. 1 = heavy deposits onto exchanges (distribution); 0 = heavy withdrawals "
                      "(accumulation).")
    for k, s in {**{f"activity_{k}": v for k, v in act_inputs.items()},
                 **{f"pressure_{k}": v for k, v in dir_inputs.items()}}.items():
        w.put(f"btc.whale.input.{k}", s.dropna(), f"Whale input: {k.replace('_', ' ')}", "Risk", "Whales", "0-1")


def compute_summary(w: Writer) -> None:
    parts = {k: w.get(k) for k in ("btc.risk.price", "btc.risk.onchain", "btc.risk.social")}
    parts = {k: v for k, v in parts.items() if not v.empty}
    if parts:
        w.put("btc.risk.summary", risk.weighted_mean(parts, min_count=2), "Bitcoin Summary Risk", "Risk", "Summary", "0-1",
              description="Average of price, on-chain and social risk (ITC's summary definition).", components=list(parts))


# Gold was fixed by law ($20.67, then $35/oz) until the London Gold Pool collapsed in March 1968; decades of a
# pegged, flat price would distort a percentile-based risk, so its risk history starts with the free market.
# Silver: the US Treasury sold silver at $1.29/oz until 1967, capping the price.
FREE_MARKET_START = {"gold": "1968-04-01", "silver": "1968-01-01"}


def compute_asset_risks(w: Writer) -> None:
    names = {a: label for a, (label, _) in CM_ASSETS.items()} | {i: name for i, _, name, *_ in YAHOO if i != "vix"}
    for base, label in names.items():
        p = w.get(f"{base}.price")
        if len(p) < 1200:
            continue
        start = FREE_MARKET_START.get(base)
        if start:
            p = p[p.index >= start]
        r = risk.trend_risk(p)
        if len(r):
            w.put(f"{base}.risk.trend", r, f"{label} Trend Risk", "Risk", "Asset Risk", "0-1",
                  description="Expanding (look-ahead-free) percentile of ln(price / 200-week SMA)."
                  + (f" History from {start} (free-market pricing)." if start else ""))


def compute_crypto_market(w: Writer) -> None:
    caps = {}
    for a in CM_ASSETS:
        s = w.get(f"{a}.mcap")
        # CoinMetrics' estimate uses circulating supply, like CoinGecko (the reported cap counts e.g. XRP escrow, and
        # stops years ago or is refused for BNB/DOT/SOL/TRX/AVAX on the free tier). Today's live point comes from
        # CoinGecko via {a}.mcap, which the estimate lacks, so combine_first fills it.
        est = w.get(f"{a}.mcap_est")
        caps[a] = est.combine_first(s) if not est.empty else s
    # Skip anything else the free tier stopped updating - a frozen cap would distort dominance.
    latest = max((s.index[-1] for s in caps.values() if not s.empty), default=None)
    caps = {a: s for a, s in caps.items() if not s.empty and (latest - s.index[-1]).days <= 14}
    if "btc" not in caps:
        return
    df = pd.DataFrame(caps).loc["2013-01-01":]
    total = df.sum(axis=1, min_count=1)
    w.put("crypto.basket_mcap", total, "Crypto Market Cap (tracked basket)", "Crypto", "Market Cap", "USD",
          description=f"Sum of market caps for the {len(caps)} tracked assets (excludes the long tail and stablecoins).")
    w.put("btc.dominance", (df["btc"] / total * 100).dropna(), "BTC Dominance (ex-stablecoins, basket)", "Crypto",
          "Market Cap", "%", description="BTC market cap / tracked-basket market cap. Cowen prefers the ex-stablecoin view.")
    if "eth" in df:
        w.put("eth.dominance", (df["eth"] / total * 100).dropna(), "ETH Dominance (basket)", "Crypto", "Market Cap", "%")
        w.put("crypto.flippening", (df["eth"] / df["btc"] * 100).dropna(), "Flippening Index", "Crypto", "Market Cap", "%",
              description="ETH market cap / BTC market cap x 100.")
    stable = w.get("crypto.stablecoin_mcap")
    if not stable.empty:
        st = stable.reindex(total.index).ffill()
        w.put("crypto.stablecoin_dominance", (st / (total + st) * 100).dropna(), "Stablecoin Dominance", "Crypto",
              "Market Cap", "%", description="Stablecoin supply / (tracked basket + stablecoins). Rising = capital to the sidelines.")
        w.put("crypto.ssr", (df["btc"] / st).dropna(), "Stablecoin Supply Ratio (SSR)", "Crypto", "Market Cap", "ratio",
              description="BTC market cap / stablecoin supply.")


def compute_total_mcap_models(w: Writer) -> None:
    """Total crypto market cap log regression (ITC 'Total Crypto Market Cap & Trendline') and two risk reads."""
    tm = w.get("crypto.total_mcap")
    tm = tm[tm > 0]
    if len(tm) < 1500:
        return
    bands, coefs = regression.power_law_bands(tm, (0.01, 0.99))
    desc = ("Power-law regression of the whole crypto market cap (CoinMarketCap, from Apr 2013): log10(cap) = c + "
            "a*ln(days since 2009), the form ITC uses. Fair value = least squares; lower/upper = 1%/99% quantile "
            "regressions. Extended four years ahead.")
    meta = dict(category="Crypto", subcategory="Market Cap", unit="USD", description=desc)
    w.put("crypto.total_mcap.fair_value", bands["fair"], "Total Market Cap Fair Value (log regression)", coefs=coefs["fair"], **meta)
    w.put("crypto.total_mcap.lower", bands[0.01], "Total Market Cap Lower Band (1% quantile)", coefs=coefs[0.01], **meta)
    w.put("crypto.total_mcap.upper", bands[0.99], "Total Market Cap Upper Band (99% quantile)", coefs=coefs[0.99], **meta)
    fv = bands["fair"].reindex(tm.index)
    w.put("crypto.total_mcap.vs_trend", (tm / fv * 100).dropna(), "Total Market Cap vs Trendline", "Crypto",
          "Market Cap", "% of trend", description="Total crypto market cap as a % of its log-regression fair value "
          "(100 = on trend), as ITC's 'Total Crypto Market Cap vs. Trendline'.")
    w.put("crypto.risk.total_mcap_regression",
          risk.position(tm, bands[0.01].reindex(tm.index), bands[0.99].reindex(tm.index)).dropna(),
          "Total Market Cap Regression Risk", "Risk", "Price Risk", "0-1",
          description="Log position of the total market cap between its lower (1%) and upper (99%) regression bands: "
                      "0 at or below the lower band, 1 at or above the upper band (ITC's definition for this chart). "
                      "ITC's own coefficients are unpublished; this reads 0.08 on 15 Jul 2026 vs Cowen's 0.054.")
    tr = risk.trend_risk(tm)
    if len(tr):
        w.put("crypto.risk.total_mcap_trend", tr, "Total Market Cap Trend Risk", "Risk", "Asset Risk", "0-1",
              description="Expanding (look-ahead-free) percentile of ln(total market cap / its 200-week SMA), the same "
                          "trend-risk model used for every asset. A stand-in for ITC's proprietary total market cap risk.")


# Labour-market early warning. Each signal is scored as progress towards the level that, historically, came
# before unemployment went non-linear (3-month average up 0.5pp from its 12-month low, i.e. the Sahm rule):
# 1.0 = that signal has fired. The score is the average of the available signals, each capped at 1.
# Back-tested 1968-2026 (see the chart's notes): >= 0.6 preceded every break by 1-16 months with no false alarms.
LABOR_SIGNALS = [
    # key, name, threshold text
    ("claims", "Initial claims", "+15% above 12-month low"),
    ("continuing", "Continuing claims", "+15% above 12-month low"),
    ("insured", "Insured unemployment rate", "+0.3pp above 12-month low"),
    ("unemployment", "Unemployment rate (3-mo avg)", "+0.3pp above 12-month low"),
    ("temp_help", "Temporary help jobs", "-3% below 12-month high"),
    ("perm_losers", "Permanent job losers", "+20% above 12-month low"),
]


def compute_labor_warning(w: Writer) -> None:
    m = lambda sid: w.get(sid).resample("MS").mean().dropna()  # noqa: E731
    ur = m("fred.UNRATE")
    if ur.empty:
        return
    ur3 = ur.rolling(3).mean()
    gap = (ur3 - ur3.rolling(13, min_periods=13).min()).dropna()
    w.put("macro.ur_gap", gap, "Unemployment Gap (3-mo avg vs 12-mo low)", "Macro", "Labor", "pp", freq="M",
          description="3-month average unemployment rate minus its low over the prior 12 months (revised data; the "
                      "Sahm rule's 0.5pp = unemployment going non-linear).")

    def above_low(s: pd.Series, pct: float | None = None, pp: float | None = None) -> pd.Series:
        lo = s.rolling(12, min_periods=12).min()
        return ((s / lo - 1) / pct if pct else (s - lo) / pp).dropna()

    icsa, ccsa, iur = m("fred.ICSA"), m("fred.CCSA"), m("fred.IURSA")
    temp, plos = m("fred.TEMPHELPS"), m("fred.LNS13026638").rolling(3).mean().dropna()
    prog = {
        "claims": above_low(icsa.rolling(2).mean(), pct=0.15) if len(icsa) else None,
        "continuing": above_low(ccsa.rolling(2).mean(), pct=0.15) if len(ccsa) else None,
        "insured": above_low(iur.rolling(2).mean(), pp=0.30) if len(iur) else None,
        "unemployment": gap / 0.30,
        "temp_help": (-(temp / temp.rolling(12, min_periods=12).max() - 1) / 0.03).dropna() if len(temp) else None,
        "perm_losers": above_low(plos, pct=0.20) if len(plos) else None,
    }
    comps = {}
    for key, name, rule in LABOR_SIGNALS:
        s = prog.get(key)
        if s is None or s.empty:
            continue
        s = s[s.index >= "1968-01-01"]
        comps[key] = w.put(f"macro.labor_warning.{key}", s, f"Labor Warning: {name}", "Macro", "Labor", "progress",
                           freq="M", description=f"Progress towards this signal's trigger ({rule}); 1 = fired.")
    df = pd.DataFrame(comps)
    score = df.clip(lower=0, upper=1).mean(axis=1, skipna=True).dropna()
    w.put("macro.labor_warning", score, "Labor Market Early Warning", "Macro", "Labor", "0-1", freq="M",
          description="Average progress of six labour signals towards the levels that preceded unemployment going "
                      "non-linear. >= 0.6 = warning (no false alarms 1968-2026).",
          components=[f"macro.labor_warning.{k}" for k in comps])


def compute_expansion(w: Writer) -> None:
    """Indicators added from the Dec 2026 research plan (research/cowen-build-plan.md)."""
    from .catalog import STATES

    # --- Crypto: whole-market alt/BTC ratios and stablecoin dominance (CoinMarketCap totals) ---
    total, btc_d, eth_d = w.get("crypto.total_mcap"), w.get("btc.dominance_total"), w.get("eth.dominance_total")
    if not total.empty and not btc_d.empty and not eth_d.empty:
        df = pd.DataFrame({"total": total, "btc": btc_d, "eth": eth_d}).dropna()
        stable = w.get("crypto.stablecoin_mcap").reindex(df.index).ffill().fillna(0.0)  # negligible before late 2017
        btc, eth = df.total * df.btc / 100, df.total * df.eth / 100
        t3 = (df.total - btc - eth - stable).clip(lower=0)
        meta = dict(category="Crypto", subcategory="Altcoins")
        w.put("crypto.total3_exstable", t3, "TOTAL3 ex-Stablecoins (Altcoin Market Cap)", unit="USD", **meta,
              description="Whole crypto market cap minus BTC, ETH and stablecoins (CoinMarketCap + DefiLlama).")
        w.put("crypto.alt_btc", (t3 / btc).dropna(), "Altcoins / BTC (TOTAL3 ex-stables / BTC)", unit="ratio", **meta,
              description="Altcoin market cap in BTC terms. Cowen: lower highs every cycle; ~0.25 is his alt-rally target, "
                          "~0.21 prior lows.")
        w.put("crypto.alt_eth_btc", ((t3 + eth) / btc).dropna(), "Altcoins incl. ETH / BTC (TOTAL2 ex-stables / BTC)",
              unit="ratio", **meta, description="Everything except BTC and stablecoins, in BTC terms.")
        w.put("crypto.stablecoin_dominance_total", (stable / df.total * 100)[stable > 0].dropna(),
              "Stablecoin Dominance (whole market)", unit="%", **meta,
              description="Stablecoin supply / whole crypto market cap. Rising = capital moving to the sidelines.")

    # --- Moving-average ladder: 100W and 300W SMA ---
    for base, label in (("btc", "BTC"), ("eth", "ETH")):
        p = w.get(f"{base}.price")
        if len(p) > 800:
            for n in (100, 300):
                ma = risk.weekly_ma(p, n)
                if len(ma):
                    w.put(f"{base}.sma.{n}w", ma, f"{label} {n}-Week SMA", "Crypto", "Moving Averages", "USD")
    eth = w.get("eth.price")
    if len(eth) > 1000:
        bands, coefs = regression.power_law_bands(eth, (0.05, 0.95), genesis=pd.Timestamp("2015-07-30"), start="2016-01-01")
        meta = dict(category="Crypto", subcategory="Valuation", unit="USD",
                    description="Log regression of ETH price vs ln(days since ETH genesis, 30 Jul 2015), the 'going home' "
                                "fair value Cowen draws; bands = 5%/95% quantile regressions.")
        w.put("eth.logreg.fair", bands["fair"], "ETH Log Regression Fair Value", coefs=coefs["fair"], **meta)
        w.put("eth.logreg.lower", bands[0.05], "ETH Log Regression Lower Band (5%)", **meta)
        w.put("eth.logreg.upper", bands[0.95], "ETH Log Regression Upper Band (95%)", **meta)

    # --- Metals: monthly bull-market support band and gold's long-run regression ---
    for base, label, start in (("gold", "Gold", "1971-01-01"), ("silver", "Silver", "1968-01-01"), ("platinum", "Platinum", None),
                               ("palladium", "Palladium", None), ("copper", "Copper", None)):
        p = w.get(f"{base}.price")
        if p.empty:
            continue
        mc = p.resample("ME").last().dropna()
        if start:
            mc = mc[mc.index >= start]
        mc.index = mc.index.to_period("M").to_timestamp()  # first of month
        meta = dict(category="TradFi", subcategory="Metals", unit="USD/lb" if base == "copper" else "USD/oz", freq="M")
        w.put(f"{base}.sma.20m", mc.rolling(20).mean().dropna(), f"{label} 20-Month SMA", **meta,
              description="Moving average of monthly closes. With the 21-month EMA this is the monthly bull-market support "
                          "band Cowen uses for metals (he calls weekly bands 'practically useless' for gold).")
        w.put(f"{base}.ema.21m", mc.ewm(span=21, adjust=False).mean().iloc[20:], f"{label} 21-Month EMA", **meta)
    gold = w.get("gold.price")
    if not gold.empty:
        gm = gold.resample("MS").mean().dropna()
        gm = gm[gm.index >= "1971-08-01"]  # free market after the gold window closed
        yrs = (gm.index - gm.index[0]).days.values / 365.25
        b, a = np.polyfit(yrs, np.log10(gm.values), 1)
        resid = np.log10(gm.values) - (a + b * yrs)
        sd = float(resid.std())
        idx = pd.date_range(gm.index[0], gm.index[-1] + pd.DateOffset(years=4), freq="MS")
        yi = (idx - gm.index[0]).days.values / 365.25
        fair = pd.Series(10 ** (a + b * yi), index=idx)
        meta = dict(category="TradFi", subcategory="Metals", unit="USD/oz", freq="M")
        desc = (f"Exponential trend of the monthly gold price since Aug 1971 (log-linear fit, {(10 ** b - 1) * 100:.1f}%/yr); "
                f"bands at ±1 and ±2 standard deviations of the residuals ({sd:.3f} in log10).")
        w.put("gold.logreg.fair", fair, "Gold Long-Run Trend (log regression)", description=desc, **meta)
        for k in (1, 2):
            w.put(f"gold.logreg.up{k}", fair * 10 ** (k * sd), f"Gold Trend +{k}σ", description=desc, **meta)
            w.put(f"gold.logreg.dn{k}", fair / 10 ** (k * sd), f"Gold Trend −{k}σ", description=desc, **meta)
        dev = pd.Series(resid / sd, index=gm.index)
        w.put("gold.logreg.z", dev, "Gold vs Long-Run Trend (σ)", "TradFi", "Metals", "σ", freq="M",
              description="How many standard deviations the monthly gold price sits above (+) or below (−) its 1971+ trend.")

    # --- Global central-bank liquidity: Fed + ECB + BoJ in USD ---
    walcl, ecb, boj = w.get("fred.WALCL"), w.get("fred.ECBASSETSW"), w.get("fred.JPNASSETS")
    eurusd, usdjpy = w.get("fred.DEXUSEU"), w.get("fred.DEXJPUS")
    if not walcl.empty and not ecb.empty and not boj.empty and not eurusd.empty and not usdjpy.empty:
        idx = pd.date_range(max(walcl.index[0], ecb.index[0], boj.index[0]), walcl.index[-1], freq="W-WED")
        f = lambda s: s.reindex(s.index.union(idx)).ffill().reindex(idx)  # noqa: E731
        fed = f(walcl) / 1e6                                   # USD mn -> tn
        ecb_usd = f(ecb) * f(eurusd) / 1e6                      # EUR mn -> USD tn
        boj_usd = f(boj) * 1e8 / f(usdjpy) / 1e12               # 100 mn JPY -> USD tn
        g = pd.DataFrame({"fed": fed, "ecb": ecb_usd, "boj": boj_usd}).dropna()
        tot = g.sum(axis=1)
        meta = dict(category="Macro", subcategory="Liquidity", unit="USD tn", freq="W")
        w.put("macro.global_cb_assets", tot, "Global Central Bank Assets (Fed + ECB + BoJ, USD)", **meta,
              description="Fed, ECB and Bank of Japan balance sheets converted to US dollars at market FX (FRED). "
                          "The PBoC is not freely available. Currency moves change the USD total too.")
        for k, name in (("fed", "Fed"), ("ecb", "ECB"), ("boj", "BoJ")):
            w.put(f"macro.cb_assets.{k}", g[k], f"{name} Balance Sheet (USD)", **meta)
        nl = w.get("macro.net_liquidity")
        if not nl.empty:
            gl = (f(nl) + g.ecb + g.boj).dropna()
            w.put("macro.global_net_liquidity", gl, "Global Net Liquidity (Fed net liquidity + ECB + BoJ, USD)", **meta,
                  description="Fed net liquidity (assets − TGA − reverse repo) plus the ECB and BoJ balance sheets in USD.")
            w.put("macro.global_net_liquidity_yoy", (gl / gl.shift(52) - 1).dropna() * 100,
                  "Global Net Liquidity YoY", "Macro", "Liquidity", "%", freq="W")

    # --- State labour breadth ---
    urs, sahm, rising, claims_up = {}, {}, {}, {}
    for st in STATES:
        u = w.get(f"fred.{st}UR")
        if len(u) > 24:
            u3 = u.rolling(3).mean()
            sahm[st] = (u3 - u3.rolling(13, min_periods=13).min()) >= 0.5
            rising[st] = u > u.shift(6)
            urs[st] = u
        c = w.get(f"fred.{st}ICLAIMS")
        if len(c) > 120:
            c4 = c.rolling(4).mean()
            cm = c4.resample("MS").last()
            claims_up[st] = cm > cm.shift(12) * 1.0
    if len(sahm) >= 40:
        S, R = pd.DataFrame(sahm), pd.DataFrame(rising)
        n = pd.DataFrame(urs).notna().sum(axis=1)
        meta = dict(category="Macro", subcategory="Labor", freq="M")
        w.put("macro.states.sahm_count", S.sum(axis=1)[n >= 40], "States with a Sahm-Rule Trigger", unit="states", **meta,
              description="Number of states (incl. DC) where the 3-month average unemployment rate is 0.5pp or more above "
                          "its 12-month low. Cowen: a full recession shows up in nearly every state (2001, 2008).")
        w.put("macro.states.ur_rising_pct", (R.sum(axis=1) / n * 100)[n >= 40], "States with Unemployment Rising (6-mo)",
              unit="%", **meta, description="Share of states whose unemployment rate is higher than six months earlier.")
    if len(claims_up) >= 40:
        C = pd.DataFrame(claims_up).dropna(how="all")
        nc = C.notna().sum(axis=1)
        w.put("macro.states.claims_rising_pct", (C.sum(axis=1) / nc * 100)[nc >= 40], "States with Claims Up Year on Year",
              "Macro", "Labor", "%", freq="M", description="Share of states whose 4-week average initial claims are above a year earlier.")


# Cowen's "correction or recession?" checklist: each signal is 0 (green), 1 (amber) or 2 (red) every month.
RECESSION_CHECKS = [
    # key, name, red rule, amber rule (text for the UI)
    ("credit", "Credit spreads widening", "Baa spread +0.5pp vs 6-month low", "+0.25pp"),
    ("claims", "Jobless claims rising", "4-wk avg 15% above 12-month low", "8% above"),
    ("payrolls", "Payrolls shrinking", "YoY growth ≤ 0%", "below 0.5%"),
    ("nfci", "Financial conditions tight", "NFCI above 0", "above −0.25"),
    ("labor", "Labour early warning", "score ≥ 0.6", "≥ 0.35"),
    ("states", "States with a Sahm trigger", "20 or more states", "10 or more"),
    ("curve", "Yield curve re-steepening", "10Y−3M back above 0 within 12 months of an inversion", "currently inverted"),
    ("model", "Recession model", "probability ≥ 0.5", "≥ 0.3"),
]


def _on(a: pd.Series, b: pd.Series) -> pd.Series:
    """b's latest value at or before each of a's dates."""
    return b.reindex(a.index.union(b.index)).ffill().reindex(a.index)


def _first_of_month(s: pd.Series) -> pd.Series:
    s = s.copy()
    s.index = s.index.to_period("M").to_timestamp()
    return s


def rsi_monthly(p: pd.Series, n: int = 14) -> pd.Series:
    """Wilder RSI on monthly closes (the current month uses the latest close)."""
    mc = p.resample("ME").last().dropna()
    d = mc.diff()
    up = d.clip(lower=0).ewm(alpha=1 / n, adjust=False).mean()
    dn = (-d.clip(upper=0)).ewm(alpha=1 / n, adjust=False).mean()
    r = (100 - 100 / (1 + up / dn)).iloc[n:]
    return _first_of_month(r.dropna())


def compute_metals(w: Writer) -> None:
    gold, silver, copper = w.get("gold.price"), w.get("silver.price"), w.get("copper.price")
    meta = dict(category="TradFi", subcategory="Metals")
    if not gold.empty and not silver.empty:
        sv = silver[silver.index >= "1968-01-01"]
        w.put("metals.gold_silver", (_on(sv, gold) / sv).dropna(), "Gold / Silver Ratio (long history)", unit="ratio", **meta,
              description="Gold price / silver price from 1968 (World Bank monthly averages to 2000, daily futures after). "
                          "Cowen's range: mostly 43-84; low 40s favour gold over silver, high 80s+ mean silver is cheap.")
    if not gold.empty and not copper.empty:
        gc = (_on(copper, gold) / copper).dropna()
        w.put("metals.gold_copper", gc, "Gold / Copper Ratio", unit="ratio (USD/oz per USD/lb)", **meta,
              description="Fear metal over growth metal. Cowen: peaks have come at or just before S&P 500 lows (2002, 2009); "
                          "a rising trend has warned of risk-off months ahead.")
        w.put("metals.copper_gold", 1000 / gc, "Copper / Gold Ratio (x1000)", unit="ratio x1000", **meta,
              description="Copper ($/lb) / gold ($/oz) x 1000. Tracks growth and inflation expectations, so it tends to move "
                          "with the 10-year Treasury yield.")
    for base, label, start in (("gold", "Gold", "1971-08-01"), ("silver", "Silver", "1968-01-01"),
                               ("platinum", "Platinum", "1960-01-01"), ("copper", "Copper", "1960-01-01"),
                               ("palladium", "Palladium", "1998-01-01")):
        p = w.get(f"{base}.price")
        if p.empty:
            continue
        r = rsi_monthly(p[p.index >= start])
        if len(r):
            w.put(f"{base}.rsi.monthly", r, f"{label} Monthly RSI (14)", unit="0-100", freq="M", **meta,
                  description="14-month Wilder RSI of monthly closes. Cowen uses it for metals: very high readings mark mature "
                              "bulls, and a lower RSI high with a higher price high (bearish divergence) has come near tops.")
    if not gold.empty and not silver.empty:
        g = gold[gold.index >= "2000-09-01"]
        sd = silver[silver.index >= "2000-09-01"]
        df = pd.concat([np.log(sd).diff(), np.log(_on(sd, g)).diff()], axis=1, keys=["s", "g"]).dropna()
        beta = (df["s"].rolling(252).cov(df["g"]) / df["g"].rolling(252).var()).dropna()
        w.put("silver.beta_gold", beta, "Silver Beta to Gold (1-year rolling)", unit="beta", **meta,
              description="Slope of silver's daily returns on gold's over the past 252 trading days. Cowen's rule of thumb: "
                          "a 10% move in gold has meant 20-30% in silver.")
        wk = sd.resample("W-FRI").last().dropna()
        sma = wk.rolling(20).mean().dropna()
        w.put("silver.ext_20w", (sd / _on(sd, sma) - 1).dropna() * 100, "Silver Extension above 20-Week SMA", unit="%",
              **meta, description="How far silver trades above (or below) its 20-week moving average. Extreme extension "
                                  "marks manias (1974, 1980, 2011, 2026), which have ended in 40-77% corrections.")
    fx = {"eur": ("fred.DEXUSEU", -1, "Euro"), "gbp": ("fred.DEXUSUK", -1, "British Pound"), "jpy": ("fred.DEXJPUS", 1, "Japanese Yen"),
          "cny": ("fred.DEXCHUS", 1, "Chinese Yuan"), "inr": ("fred.DEXINUS", 1, "Indian Rupee")}
    for code, (sid, sign, name) in fx.items():
        x = w.get(sid)
        if gold.empty or x.empty:
            continue
        g = gold[gold.index >= max(x.index[0], pd.Timestamp("1971-08-01"))]
        v = (g * _on(g, x) if sign > 0 else g / _on(g, x)).dropna()
        w.put(f"gold.in.{code}", v, f"Gold in {name}", unit=f"{code.upper()}/oz", **meta,
              description=f"Gold price converted at the FRED/Fed H.10 noon rate ({sid[5:]}). Strips the dollar out of gold.")
    spx, cmdty = w.get("spx.price"), w.get("wb.index.total")
    if not spx.empty and not cmdty.empty:
        sm = spx.resample("MS").mean()
        w.put("metals.cmdty_spx", (cmdty / _on(cmdty, sm)).dropna() * 100, "Commodities / S&P 500", category="TradFi",
              subcategory="Commodities", unit="ratio x100", freq="M",
              description="World Bank all-commodity price index divided by the S&P 500 (monthly averages). Long swings mark "
                          "commodity super-cycles (1970s, 2000s) against equity-led eras (1980s-90s, 2010s).")
    wti = w.get("wti.price")
    if wti.empty:
        wti = w.get("fred.DCOILWTICO")
    if not wti.empty:
        wk = wti.resample("W-FRI").last().dropna()
        wk.index = wk.index.where(wk.index <= wti.index[-1], wti.index[-1])  # the current week ends today, not Friday
        w.put("oil.wti_chg_1w", (wk.pct_change() * 100).dropna(), "WTI Weekly % Change", category="TradFi",
              subcategory="Commodities", unit="%", freq="W",
              description="Week-over-week change in WTI crude (Friday closes). Cowen: the speed of an oil move matters more "
                          "than the level; +35% in one week (Mar 2026) was the largest since 1983.")


def cot_index(x: pd.Series, weeks: int = 156) -> pd.Series:
    """Where this week's net position sits in its trailing 3-year range, 0-100 (the standard COT index)."""
    lo = x.rolling(weeks, min_periods=52).min()
    hi = x.rolling(weeks, min_periods=52).max()
    return ((x - lo) / (hi - lo) * 100).where(hi > lo).dropna()


def compute_cot(w: Writer) -> None:
    for key, _code, name, sector, _asset in COT_MARKETS:
        for src, out, who in (("spec_net_pct", "index", "speculators (non-commercials)"),
                              ("mm_net_pct", "mm_index", "managed money (hedge funds, CTAs)")):
            x = w.get(f"cot.{key}.{src}")
            if len(x) < 60:
                continue
            w.put(f"cot.{key}.{out}", cot_index(x), f"COT {name}: {'Managed Money' if out == 'mm_index' else 'Speculator'} COT Index",
                  "Positioning", sector, "0-100", "W", market=key,
                  description=f"Net position of {who} as a % of open interest, placed in its own trailing 3-year range: "
                              "0 = the most bearish in 3 years, 100 = the most bullish. Readings above 80 or below 20 mark crowded "
                              "positioning, which has tended to precede reversals.")


def compute_recession_check(w: Writer) -> None:
    m = lambda sid: w.get(sid).resample("MS").mean().dropna()  # noqa: E731
    lvl = lambda x, red, amber: (x >= red).astype(int) * 2 + ((x >= amber) & (x < red)).astype(int)  # noqa: E731
    sig: dict[str, pd.Series] = {}
    baa = m("fred.BAA10Y")
    if len(baa):
        sig["credit"] = lvl(baa - baa.rolling(7, min_periods=7).min(), 0.5, 0.25)
    cl = m("macro.claims_4wk")
    if len(cl):
        sig["claims"] = lvl(cl / cl.rolling(12, min_periods=12).min() - 1, 0.15, 0.08)
    pay = m("macro.payrolls_yoy")
    if len(pay):
        sig["payrolls"] = lvl(-pay, 0.0, -0.5)
    nf = m("fred.NFCI")
    if len(nf):
        sig["nfci"] = lvl(nf, 0.0, -0.25)
    lw = m("macro.labor_warning")
    if len(lw):
        sig["labor"] = lvl(lw, 0.6, 0.35)
    st = m("macro.states.sahm_count")
    if len(st):
        sig["states"] = lvl(st, 20, 10)
    t10, t3 = m("fred.DGS10"), m("fred.DTB3")
    curve = (t10 - t3).dropna()
    if len(curve):
        was_inv = curve.rolling(12, min_periods=1).min().shift(1) < 0
        sig["curve"] = ((curve > 0) & was_inv).astype(int) * 2 + (curve < 0).astype(int)
    rr = m("macro.recession_risk")
    if len(rr):
        sig["model"] = lvl(rr, 0.5, 0.3)
    df = pd.DataFrame(sig)
    df = df[df.index >= "1971-01-01"]
    for key, name, red, amber in RECESSION_CHECKS:
        if key in df:
            w.put(f"macro.recession_check.{key}", df[key].dropna().astype(float), f"Recession Check: {name}", "Macro",
                  "Business Cycle", "0-2", freq="M", description=f"0 = green, 1 = amber ({amber}), 2 = red ({red}).")
    n = df.notna().sum(axis=1)
    score = (df.fillna(0).sum(axis=1) / 2)[n >= 5]
    w.put("macro.recession_check", score, "Correction or Recession? (signals red)", "Macro", "Business Cycle", "signals",
          freq="M", description="Count of recession signals: each red signal counts 1, each amber 0.5 (out of 8).",
          components=[f"macro.recession_check.{k}" for k in df.columns])


def compute_macro(w: Writer) -> None:
    g = lambda k: w.get(f"fred.{k}")  # noqa: E731
    dff, dgs2, walcl, m2 = g("DFF"), g("DGS2"), g("WALCL"), g("M2SL")
    dxy = w.get("dxy.price")
    if not any(s.empty for s in (dff, dgs2, walcl, m2, dxy)):
        lr, contrib, load = macro.liquidity_risk(dff, dgs2, dxy, walcl, m2)
        w.put("macro.liquidity_risk", lr, "Liquidity Risk", "Macro", "Liquidity", "0-1", "M",
              description="PCA of fed funds, 2Y, DXY, and inverted MoM change in Fed assets and M2; 6M smoothed; "
                          "percentile vs 2003-present. >0.75 very tight, <0.25 very loose.", loadings=load)
        for col in contrib.columns:
            slug = col.lower().split(" (")[0].replace(" ", "_")
            w.put(f"macro.liquidity_contrib.{slug}", contrib[col], f"Liquidity contribution: {col}", "Macro",
                  "Liquidity", "z", "M")
    if not walcl.empty:
        w.put("macro.net_liquidity", macro.net_liquidity(walcl, g("WTREGEN"), g("RRPONTSYD")), "Fed Net Liquidity",
              "Macro", "Liquidity", "USD tn", "W", description="Fed total assets - TGA - ON RRP.")
    if not m2.empty:
        w.put("macro.m2_yoy", macro.yoy(m2), "M2 YoY", "Macro", "Liquidity", "%", "M")
    if not dff.empty and not dgs2.empty:
        w.put("macro.ff_minus_2y", macro.asof_sub(dff, dgs2), "Fed Funds minus 2Y Yield", "Macro", "Rates", "pp",
              description="Positive = policy restrictive vs market (the Fed tends to follow the 2-year).")
    core_pce = g("PCEPILFE")
    if not core_pce.empty:
        cp = macro.yoy(core_pce)
        w.put("macro.core_pce_yoy", cp, "Core PCE YoY", "Macro", "Inflation", "%", "M")
        w.put("macro.real_fed_funds", macro.asof_sub(macro.monthly_mean(dff), cp), "Real Fed Funds (vs core PCE)",
              "Macro", "Rates", "%", "M")
    for k, name in (("CPIAUCSL", "CPI YoY"), ("CPILFESL", "Core CPI YoY"), ("PCEPI", "PCE YoY"),
                    ("PPIFIS", "PPI Final Demand YoY"), ("PPIACO", "PPI All Commodities YoY")):
        if not g(k).empty:
            w.put(f"macro.{k.lower()}_yoy", macro.yoy(g(k)), name, "Macro", "Inflation", "%", "M")
    # Oil, housing and temp help growth rates (monthly YoY on calendar months).
    for k, sid, name, sub in (("DCOILWTICO", "macro.wti_yoy", "WTI Crude Oil YoY", "Commodities"),
                              ("CSUSHPINSA", "macro.case_shiller_yoy", "Case-Shiller Home Prices YoY", "Housing"),
                              ("TEMPHELPS", "macro.temp_help_yoy", "Temporary Help Employment YoY", "Labor")):
        if not g(k).empty:
            w.put(sid, macro.yoy(g(k)), name, "Macro", sub, "%", "M")
    pay = g("PAYEMS")
    if not pay.empty:
        w.put("macro.payrolls_yoy", macro.yoy(pay), "Nonfarm Payrolls YoY", "Macro", "Labor", "%", "M",
              description="Cowen's key timing series: recessions coincide with this turning negative.")
        w.put("macro.payrolls_mom", pay.diff().dropna(), "Nonfarm Payrolls MoM Change", "Macro", "Labor", "thousands", "M")
    icsa = g("ICSA")
    if not icsa.empty:
        w.put("macro.claims_4wk", icsa.rolling(4).mean().dropna(), "Initial Claims (4-wk avg)", "Macro", "Labor", "count", "W",
              description="Cowen: no recession until initial claims are printing above ~300K.")
    if not g("JTSJOL").empty and not g("UNEMPLOY").empty:
        w.put("macro.openings_per_unemployed", (g("JTSJOL") / g("UNEMPLOY")).dropna(), "Job Openings per Unemployed",
              "Macro", "Labor", "ratio", "M")
    spx = w.get("spx.price")
    if not any(s.empty for s in (spx, g("UNRATE"), g("FEDFUNDS"), g("CPIAUCSL"), m2)):
        w.put("macro.business_cycle", macro.business_cycle_model(spx, g("UNRATE"), g("FEDFUNDS"), g("CPIAUCSL"), m2),
              "ITC Business Cycles Model", "Macro", "Business Cycle", "index", "M",
              description="Cowen (Mar 2026): (SPX / UNRATE^2) x policy rate x CPI YoY, normalised by M2. "
                          "Sustained declines align with slowdowns and recessions.")
    gold = w.get("gold.price")
    if not spx.empty and not gold.empty:
        w.put("ratio.spx_gold", (spx / gold.reindex(spx.index, method="ffill")).dropna(), "S&P 500 / Gold", "Ratios",
              "Cross-Asset", "ratio", description="Cowen's primary risk-appetite gauge.")


def compute_recession(w: Writer) -> None:
    raw = {i.key: w.get(f"fred.{i.key}") for i in recession.INPUTS}
    usrec = w.get("fred.USREC")
    if usrec.empty:
        return
    summary, cats, scores = recession.recession_risk(raw, usrec)
    labels = {i.key: i.label for i in recession.INPUTS}
    for key, sc in scores.items():
        w.put(f"macro.recession.input.{key.lower()}", sc.dropna(), f"Recession score: {labels[key]}", "Macro",
              "Recession Risk", "0-1", "M")
    for cat, s in cats.items():
        slug = cat.lower().replace(" & ", "_").replace(" ", "_")
        w.put(f"macro.recession.{slug}", s, f"Recession Risk: {cat}", "Macro", "Recession Risk", "0-1", "M",
              inputs=[i.key for i in recession.INPUTS if i.category == cat])
    w.put("macro.recession_risk", summary, "Recession Risk", "Macro", "Recession Risk", "0-1", "M",
          description="Bayesian two-regime model over 15 FRED series (employment, national income, production, "
                      "yield curve at weight 0.2), fitted on NBER recessions since 1947. In-sample.",
          categories=list(cats), weights=recession.CATEGORY_WEIGHTS)


from .mstr.compute import compute_mstr  # noqa: E402


def run() -> int:
    t0 = time.time()
    with db.connect() as con:
        w = Writer(con)
        for step in (compute_btc_price_models, compute_btc_onchain, compute_whales, compute_social, compute_summary,
                     compute_asset_risks, compute_crypto_market, compute_total_mcap_models, compute_macro,
                     compute_labor_warning, compute_expansion, compute_metals, compute_cot, compute_recession,
                     compute_recession_check, compute_mstr):
            try:
                step(w)
                con.commit()
            except Exception as e:  # noqa: BLE001
                db.log_ingest(con, f"compute:{step.__name__}", False, repr(e))
                print(f"[compute] {step.__name__} failed: {e!r}")
                raise
    print(f"Computed {w.n} derived series in {time.time() - t0:.1f}s")
    return w.n


if __name__ == "__main__":
    run()
