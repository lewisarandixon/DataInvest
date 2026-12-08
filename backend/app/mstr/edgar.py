"""Refresh MSTR balance-sheet inputs from SEC EDGAR (Strategy Inc, CIK 0001050446).

1. Quarterly figures from the XBRL company-facts API (data.sec.gov; works with a generic User-Agent):
     btc_held   us-gaap:CryptoAssetNumberOfUnits
     debt       us-gaap:LongTermDebt                       (carrying amount)
     preferred  us-gaap:TemporaryEquityLiquidationPreference
     usd_cash   us-gaap:CashAndCashEquivalentsAtCarryingValue (includes the USD reserve)
2. Weekly BTC holdings from the latest holdings 8-K (www.sec.gov/Archives).  The SEC only serves the archive to
   tools that declare a contact, so this step runs only when `sec_user_agent` is set on the Data page (or env
   SEC_USER_AGENT).  The 8-K text parser looks for Strategy's usual "aggregate ... bitcoin" wording and refuses
   anything implausible; check its result against strategy.com the first few weeks.

strategy.com itself blocks automated requests (HTTP 403), so it is not fetched; use it to cross-check by eye and
enter overrides for figures the SEC data does not carry (diluted shares, current preferred notional, USD reserve).
"""
from __future__ import annotations

import html
import json
import re
import time
from datetime import datetime, timezone

import requests

from .. import db
from .. import settings as app_settings
from ..config import DATA_DIR
from . import history, inputs

FACTS_CACHE = DATA_DIR / "mstr_sec_facts.json"

XBRL_MAP = {
    "btc_held": ("CryptoAssetNumberOfUnits", "Bitcoin"),
    "debt": ("LongTermDebt", "USD"),
    "preferred": ("TemporaryEquityLiquidationPreference", "USD"),
    "usd_cash": ("CashAndCashEquivalentsAtCarryingValue", "USD"),
}


OBLIGATION_MAP = {
    "annual_pref_dividends": ["PreferredStockDividendsIncomeStatementImpact", "DividendsPreferredStockCash", "DividendsPreferredStock"],
    "annual_interest": ["InterestExpenseNonoperating", "InterestExpenseDebt", "InterestExpense"],
}


def _user_agent() -> tuple[str, bool]:
    """(user agent, has_contact).  A contact is assumed when the configured string contains an '@'."""
    ua = (app_settings.get("sec_user_agent") or "").strip()
    if ua:
        return ua, "@" in ua
    return inputs.settings()["sec"]["default_user_agent"], False


def _get(url: str, ua: str) -> requests.Response:
    r = requests.get(url, headers={"User-Agent": ua, "Accept-Encoding": "gzip, deflate"}, timeout=60)
    time.sleep(0.25)  # stay far below the SEC's 10 requests/second limit
    r.raise_for_status()
    return r


def latest_instant(facts: dict, concept: str, unit: str) -> tuple[float, str, str] | None:
    """(value, period end, form) of the most recent point-in-time value of a us-gaap concept."""
    pts = facts.get("facts", {}).get("us-gaap", {}).get(concept, {}).get("units", {}).get(unit, [])
    pts = [p for p in pts if "start" not in p and p.get("form") in ("10-Q", "10-K", "10-Q/A", "10-K/A")]
    if not pts:
        return None
    p = max(pts, key=lambda p: (p["end"], p.get("filed", "")))
    return float(p["val"]), p["end"], p["form"]


_NUM = r"([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{5,})"
_PATTERNS = [
    re.compile(r"aggregate of (?:approximately )?" + _NUM + r"\s+bitcoins?", re.I),
    re.compile(r"held (?:approximately )?" + _NUM + r"\s+bitcoins?", re.I),
    re.compile(r"aggregate (?:BTC|bitcoin) holdings[^0-9]{0,80}" + _NUM, re.I),
]


def parse_8k_holdings(text: str) -> float | None:
    """BTC holdings from 8-K text, or None.  Takes the largest plausible match (holdings, not the week's purchase)."""
    t = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", text)))
    found = []
    for pat in _PATTERNS:
        for m in pat.finditer(t):
            v = float(m.group(1).replace(",", ""))
            if 100_000 <= v <= 21_000_000:
                found.append(v)
    return max(found) if found else None


def update(log=print) -> dict:
    """Fetch and record the latest figures.  Returns {"changed": [...], "skipped": [...], "errors": [...]}."""
    cfg = inputs.settings()["sec"]
    cik = cfg["cik"]
    ua, contact = _user_agent()
    doc = inputs.load()
    rep: dict = {"changed": [], "skipped": [], "errors": []}

    try:
        facts = fetch_facts(ua)
        for key, (concept, unit) in XBRL_MAP.items():
            got = latest_instant(facts, concept, unit)
            if not got:
                rep["errors"].append(f"{key}: no XBRL value for {concept}")
                continue
            val, end, form = got
            if inputs.set_fetched(doc, key, val, f"SEC {form} XBRL us-gaap:{concept}", end):
                rep["changed"].append(f"{key} = {val:,.0f} (as of {end})")
        # Funding runway inputs: latest quarter x 4.
        from .signals import quarterly_flow
        for key, concepts in OBLIGATION_MAP.items():
            q = quarterly_flow(facts, concepts)
            if q:
                end = max(q)
                if inputs.set_fetched(doc, key, q[end] * 4, f"SEC XBRL {concepts[0]} (latest quarter × 4)", end.date().isoformat()):
                    rep["changed"].append(f"{key} = {q[end] * 4:,.0f} (quarter to {end.date()} × 4)")
    except Exception as e:  # noqa: BLE001
        rep["errors"].append(f"XBRL company facts: {e!r}")

    if not contact:
        rep["skipped"].append("weekly 8-K holdings: set an SEC contact (name + email) on the Data page to enable")
    else:
        try:
            n = backfill_8k(ua)
            if n:
                rep["changed"].append(f"{n} weekly 8-K holdings figures added to the history")
        except Exception as e:  # noqa: BLE001
            rep["errors"].append(f"8-K history backfill: {e!r}")
        try:
            subs = _get(f"https://data.sec.gov/submissions/CIK{cik}.json", ua).json()["filings"]["recent"]
            for i, form in enumerate(subs["form"]):
                if form != "8-K" or "8.01" not in (subs["items"][i] or ""):
                    continue
                acc = subs["accessionNumber"][i].replace("-", "")
                url = f"https://www.sec.gov/Archives/edgar/data/{int(cik)}/{acc}/{subs['primaryDocument'][i]}"
                held = parse_8k_holdings(_get(url, ua).text)
                if held:
                    filed = subs["filingDate"][i]
                    if inputs.set_fetched(doc, "btc_held", held, f"SEC 8-K filed {filed} ({url})", filed):
                        rep["changed"].append(f"btc_held = {held:,.0f} (8-K {filed})")
                    break
                rep["skipped"].append(f"8-K {subs['filingDate'][i]}: no holdings figure found in the text")
                if len(rep["skipped"]) > 3:
                    break
        except Exception as e:  # noqa: BLE001
            rep["errors"].append(f"8-K holdings: {e!r}")

    inputs.save(doc)
    history.record(doc, inputs.effective)
    try:
        with db.connect() as con:
            db.log_ingest(con, "mstr:sec", not rep["errors"],
                          "; ".join(rep["changed"] + rep["errors"]) or "no change")
    except Exception:  # noqa: BLE001
        pass
    for line in rep["changed"]:
        log(f"  updated {line}")
    for line in rep["skipped"]:
        log(f"  skipped {line}")
    for line in rep["errors"]:
        log(f"  ERROR   {line}")
    return rep


def fetch_facts(ua: str | None = None) -> dict:
    """Download Strategy's XBRL company facts and cache them in data/mstr_sec_facts.json."""
    ua = ua or _user_agent()[0]
    facts = _get(f"https://data.sec.gov/api/xbrl/companyfacts/CIK{inputs.settings()['sec']['cik']}.json", ua).json()
    FACTS_CACHE.parent.mkdir(parents=True, exist_ok=True)
    FACTS_CACHE.write_text(json.dumps(facts), encoding="utf-8")
    return facts


def ensure_facts(max_age_days: float) -> dict | None:
    """Cached company facts, refreshed when older than `max_age_days`.  None if unavailable (never raises)."""
    try:
        if FACTS_CACHE.exists():
            age = (time.time() - FACTS_CACHE.stat().st_mtime) / 86400
            if age <= max_age_days:
                return json.loads(FACTS_CACHE.read_text(encoding="utf-8"))
        return fetch_facts()
    except Exception as e:  # noqa: BLE001
        try:
            with db.connect() as con:
                db.log_ingest(con, "mstr:sec_facts", False, repr(e))
        except Exception:  # noqa: BLE001
            pass
        return json.loads(FACTS_CACHE.read_text(encoding="utf-8")) if FACTS_CACHE.exists() else None


def backfill_8k(ua: str, max_new: int = 400) -> int:
    """Parse BTC holdings from every Item 8.01 8-K not yet cached (data/mstr_8k_holdings.json).  Needs a declared
    SEC contact.  Returns the number of new holdings figures."""
    cache = json.loads(history.HOLDINGS_8K.read_text(encoding="utf-8")) if history.HOLDINGS_8K.exists() else {}
    cik = inputs.settings()["sec"]["cik"]
    subs = _get(f"https://data.sec.gov/submissions/CIK{cik}.json", ua).json()
    batches = [subs["filings"]["recent"]]
    for f in subs["filings"].get("files", []):
        batches.append(_get(f"https://data.sec.gov/submissions/{f['name']}", ua).json())
    start = inputs.settings()["history"]["beta_start"]
    added = tried = 0
    for b in batches:
        for i, form in enumerate(b["form"]):
            acc = b["accessionNumber"][i]
            if form != "8-K" or "8.01" not in (b["items"][i] or "") or acc in cache or b["filingDate"][i] < start:
                continue
            if tried >= max_new:
                break
            tried += 1
            url = f"https://www.sec.gov/Archives/edgar/data/{int(cik)}/{acc.replace('-', '')}/{b['primaryDocument'][i]}"
            held = parse_8k_holdings(_get(url, ua).text)
            cache[acc] = {"filed": b["filingDate"][i], "held": held, "url": url,
                          "checked": datetime.now(timezone.utc).date().isoformat()}
            added += bool(held)
    history.HOLDINGS_8K.write_text(json.dumps(cache, indent=1), encoding="utf-8")
    return added
