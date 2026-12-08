"""Data health for the MSTR page (Phase 4): every input, price feed, cached file and derived series, with its
source, as-of date and a status, plus red flags and recent fetch failures from the ingest log.

The assessment functions are pure (no I/O) so they are unit-tested; `report()` gathers the facts and never raises.
Thresholds live in settings.json under `health` (series ages) and `staleness` (balance-sheet inputs).
"""
from __future__ import annotations

import time
from datetime import date, datetime, timezone
from typing import Optional

SERIES_LABELS = {
    "btc.price": "BTC daily close",
    "mstr.price": "MSTR daily close",
    "gbpusd.price": "GBP/USD daily close",
    "mstr.mnav.equity": "MSTR history series (mNAV, beta, z-score…)",
    "btc.realized_price": "On-chain: realized price",
    "btc.balanced_price": "On-chain: balanced price",
    "btc.cvdd": "On-chain: CVDD",
}


def age_days(as_of: Optional[str], today: date) -> Optional[int]:
    """Whole days from an ISO date (or datetime) to today; None if missing or unparseable."""
    if not as_of:
        return None
    try:
        return (today - date.fromisoformat(as_of[:10])).days
    except ValueError:
        return None


def series_status(last: Optional[str], max_age: Optional[float], today: date) -> str:
    """'missing' if no data, 'stale' if older than max_age days, else 'ok'."""
    a = age_days(last, today)
    if a is None:
        return "missing"
    if max_age is not None and a > max_age:
        return "stale"
    return "ok"


def flags(inputs: list[dict], quotes: dict[str, dict], sources: list[dict], failures: list[dict]) -> list[dict]:
    """Red / amber flags, most serious first.  Red = a number on the page is wrong or unavailable until fixed;
    amber = worth checking (a fallback was used, a source is optional or off)."""
    out: list[dict] = []
    for r in inputs:
        if r["status"] == "missing":
            out.append({"level": "red", "text": f"{r['label']} is missing: every valuation using it shows n/a."})
        elif r["status"] == "stale":
            out.append({"level": "red", "text": f"{r['label']} is out of date (as of {r['as_of']}, {r['age_days']:.0f} days old). "
                                                 "Check strategy.com and enter an override."})
    for name, q in quotes.items():
        if q.get("value") is None:
            out.append({"level": "red", "text": f"{name.upper()} price is unavailable from every source."})
        elif q.get("status") == "stale":
            out.append({"level": "amber", "text": f"{name.upper()} price is stale ({q.get('source')}, {q.get('ts')})."})
    for s in sources:
        if s["status"] in ("missing", "stale"):
            out.append({"level": "red" if s.get("critical") else "amber",
                        "text": f"{s['item']}: {s['status']}{' (last ' + s['as_of'] + ')' if s.get('as_of') else ''}. {s.get('fix', '')}".strip()})
    if failures:
        names = sorted({f["source"] for f in failures})
        out.append({"level": "amber", "text": f"{len(failures)} fetch failure(s) recently ({', '.join(names)}). "
                                              "A fallback source was used where one exists: see the log below."})
    out.sort(key=lambda f: f["level"] != "red")
    return out


def report(cfg: dict, inputs_rows: list[dict], quotes: dict[str, dict], today: Optional[date] = None) -> dict:
    """Gather the health facts.  Never raises: a check that fails becomes a 'missing' row with the error."""
    from .. import db
    from . import edgar, history

    today = today or date.today()
    h = cfg.get("health", {})
    ages = h.get("series_max_age_days", {})
    sources: list[dict] = []

    # Daily series in the database.
    try:
        with db.connect() as con:
            for sid, label in SERIES_LABELS.items():
                row = con.execute("SELECT MAX(date) FROM series WHERE series_id=?", (sid,)).fetchone()
                last = row[0] if row else None
                src = con.execute("SELECT source FROM series_meta WHERE series_id=?", (sid,)).fetchone()
                st = series_status(last, ages.get(sid), today)
                sources.append({"item": label, "detail": sid, "source": (src[0] if src else None), "as_of": last,
                                "age_days": age_days(last, today), "status": st, "critical": sid in ("btc.price", "mstr.price", "mstr.mnav.equity"),
                                "fix": "Run a refresh (update.bat), then check the ingest log." if st != "ok" else ""})
            since = datetime.fromtimestamp(time.time() - h.get("failure_log_days", 14) * 86400, timezone.utc).isoformat()
            fails = [{"at": r[0], "source": r[1], "message": r[2]} for r in con.execute(
                "SELECT run_at, source, message FROM ingest_log WHERE ok=0 AND run_at>=? AND "
                "(source LIKE 'mstr:%' OR source='compute:mstr' OR source LIKE 'btc%' OR source LIKE 'mstr%') "
                "ORDER BY run_at DESC LIMIT ?", (since, h.get("failure_log_limit", 25)))]
            last_sec = con.execute("SELECT run_at, ok, message FROM ingest_log WHERE source='mstr:sec' ORDER BY run_at DESC LIMIT 1").fetchone()
    except Exception as e:  # noqa: BLE001
        sources.append({"item": "Database", "detail": "data/investing.db", "status": "missing", "critical": True, "fix": repr(e)})
        fails, last_sec = [], None

    # SEC filings: company-facts cache, last update run, weekly 8-K holdings.
    try:
        fc = edgar.FACTS_CACHE
        mt = datetime.fromtimestamp(fc.stat().st_mtime).date().isoformat() if fc.exists() else None
        st = series_status(mt, cfg["history"]["facts_max_age_days"], today)
        sources.append({"item": "SEC XBRL company facts (quarterly filings)", "detail": "data/mstr_sec_facts.json", "source": "data.sec.gov",
                        "as_of": mt, "age_days": age_days(mt, today), "status": st, "critical": False,
                        "fix": "Run update_mstr.bat or press 'Update from SEC'." if st != "ok" else ""})
    except Exception as e:  # noqa: BLE001
        sources.append({"item": "SEC XBRL company facts", "status": "missing", "fix": repr(e)})
    if last_sec:
        sources.append({"item": "Last 'Update from SEC' run", "detail": (last_sec[2] or "")[:200], "source": "ingest log",
                        "as_of": last_sec[0][:10], "age_days": age_days(last_sec[0], today), "status": "ok" if last_sec[1] else "stale",
                        "fix": "The last run had errors: see the log." if not last_sec[1] else ""})
    try:
        _, contact = edgar._user_agent()
        k8 = history.load_8k()
        last8 = max(d for d, _v, _s in k8).date().isoformat() if k8 else None
        sources.append({"item": "Weekly 8-K BTC holdings", "detail": f"data/mstr_8k_holdings.json · {len(k8)} filings",
                        "source": "sec.gov archive" if contact else "off: needs an SEC contact (Data page)",
                        "as_of": last8, "age_days": age_days(last8, today),
                        "status": "ok" if contact else "off", "critical": False,
                        "fix": "" if contact else "Optional. Without it, BTC held between filings is interpolated."})
    except Exception as e:  # noqa: BLE001
        sources.append({"item": "Weekly 8-K BTC holdings", "status": "missing", "fix": repr(e)})
    try:
        pts = history.load_recorded()
        last = max(p["date"] for p in pts) if pts else None
        sources.append({"item": "Recorded input history", "detail": f"data/mstr_history.csv · {len(pts)} points", "source": "your inputs and overrides",
                        "as_of": str(last)[:10] if last else None, "age_days": age_days(str(last), today) if last else None, "status": "ok", "critical": False})
    except Exception as e:  # noqa: BLE001
        sources.append({"item": "Recorded input history", "status": "missing", "fix": repr(e)})

    fl = flags(inputs_rows, quotes, sources, fails)
    return {"flags": fl, "red": sum(f["level"] == "red" for f in fl), "amber": sum(f["level"] == "amber" for f in fl),
            "sources": sources, "failures": fails}
