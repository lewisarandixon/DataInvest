"""Pipeline step: write the daily MSTR-vs-BTC series to the database (called from app.compute.run).

Never raises: MSTR inputs depend on the SEC and a local file, and a failure here must not stop the rest of the
compute run.  Failures are logged to the ingest log as compute:mstr.
"""
from __future__ import annotations

import pandas as pd

from .. import db
from . import edgar, history
from .inputs import effective, load, settings

CAT, SUB = "Stocks", "Strategy (MSTR)"


def compute_mstr(w) -> None:
    try:
        _compute(w)
    except Exception as e:  # noqa: BLE001
        db.log_ingest(w.con, "compute:mstr", False, repr(e))
        print(f"[compute] mstr failed: {e!r}")


def _compute(w) -> None:
    cfg = settings()
    h = cfg["history"]
    btc, mstr = w.get("btc.price"), w.get("mstr.price")
    if btc.empty or mstr.empty:
        return

    # ----- rolling beta / correlation (price data only; long history)
    since = mstr[mstr.index >= pd.Timestamp(h["beta_start"])]
    for n in h["beta_windows_days"]:
        beta, corr = history.rolling_beta(since, btc, n, h["beta_min_obs"][str(n)])
        w.put(f"mstr.beta.{n}d", beta.dropna(), f"MSTR beta to BTC ({n}-day)", CAT, SUB, "x",
              description=f"Rolling {n}-calendar-day beta of MSTR daily log returns to BTC's over the same intervals "
                          "(weekend BTC moves land in Monday's MSTR return). 2 means MSTR has moved about twice as much as BTC.")
        w.put(f"mstr.corr.{n}d", corr.dropna(), f"MSTR correlation with BTC ({n}-day)", CAT, SUB, "-1..1",
              description=f"Rolling {n}-calendar-day correlation of MSTR and BTC daily log returns.")

    # ----- balance-sheet history and the mNAV family
    facts = edgar.ensure_facts(h["facts_max_age_days"])
    if not facts:
        db.log_ingest(w.con, "compute:mstr", False, "no SEC company facts available (offline and no cache)")
        return
    doc = load()
    history.record(doc, effective)
    pts = history.merge_points(history.points_from_facts(facts, cfg), history.load_8k(), history.load_recorded())
    idx = mstr.index[mstr.index >= pd.Timestamp(h["start"])]
    df = history.metrics_frame(history.daily_inputs(pts, idx), btc, mstr)
    note = (" History: SEC filings (quarterly; weekly 8-Ks when an SEC contact is set) plus your recorded inputs, "
            "interpolated between filings. See mstr.gap_days for how far each day is from a real holdings figure.")
    spec = [
        ("equity_mnav", "mstr.mnav.equity", "MSTR equity mNAV", "x", "Market cap ÷ net reserve (Strategy's definition)."),
        ("enterprise_mnav", "mstr.mnav.enterprise", "MSTR enterprise mNAV", "x", "Enterprise value ÷ BTC reserve."),
        ("premium_pct", "mstr.premium_pct", "MSTR premium to NAV", "%", "(Equity mNAV − 1) × 100."),
        ("nav_per_share", "mstr.nav_ps", "MSTR NAV per share", "USD", "Net reserve ÷ diluted shares."),
        ("implied_btc", "mstr.implied_btc", "MSTR-implied BTC price", "USD", "BTC price at which MSTR would trade at NAV (mNAV 1)."),
        ("leverage", "mstr.leverage", "MSTR NAV leverage to BTC", "x", "BTC reserve ÷ net reserve."),
        ("sats_per_share", "mstr.sats_per_share", "MSTR BTC per share (sats)", "sats", "BTC held ÷ diluted shares × 100,000,000."),
        ("net_sats_per_share", "mstr.net_sats_per_share", "MSTR net BTC per share (sats)", "sats",
         "Net reserve in BTC ÷ diluted shares × 100,000,000: BTC per share after debt and preferred."),
        ("gap_days", "mstr.gap_days", "MSTR history: days from a real holdings figure", "days",
         "Distance to the nearest filed BTC-holdings figure. Large values mean that day's mNAV is interpolated."),
    ]
    for col, sid, name, unit, desc in spec:
        if col in df:
            s = df[col].dropna()
            if len(s):
                w.put(sid, s, name, CAT, SUB, unit, description=desc + note)

    # ----- Phase 3 series: mNAV z-score vs its own trailing year
    from . import signals as sg
    sc = cfg["signals"]
    if "equity_mnav" in df:
        z = sg.zscore_trailing(df["equity_mnav"], sc["zscore_window_days"]).dropna()
        if len(z):
            w.put("mstr.mnav.z1y", z, "MSTR equity mNAV z-score (trailing 1y)", CAT, SUB, "σ",
                  description="(equity mNAV − its trailing 365-day mean) ÷ trailing 365-day standard deviation. "
                              "Above +1 = premium stretched vs its own recent history; below −1 = compressed." + note)
