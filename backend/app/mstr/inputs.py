"""Load, save and check the MSTR balance-sheet inputs (data/mstr_inputs.json) and the module settings."""
from __future__ import annotations

import json
import shutil
import threading
from datetime import date, datetime, timezone
from pathlib import Path

from ..config import DATA_DIR
from .model import BalanceSheet

HERE = Path(__file__).resolve().parent
DEFAULT_PATH = HERE / "inputs.default.json"
SETTINGS_PATH = HERE / "settings.json"
PATH = DATA_DIR / "mstr_inputs.json"
KEYS = ("btc_held", "diluted_shares", "debt", "preferred", "usd_reserve", "usd_cash")  # the balance sheet
OBLIGATION_KEYS = ("annual_interest", "annual_pref_dividends")  # funding runway only
ALL_KEYS = KEYS + OBLIGATION_KEYS
_lock = threading.Lock()


def settings() -> dict:
    return json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))


def load(path: Path | None = None) -> dict:
    """The inputs document; created from the default file on first use."""
    p = path or PATH
    with _lock:
        if not p.exists():
            p.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(DEFAULT_PATH, p)
        doc = json.loads(p.read_text(encoding="utf-8"))
    # Add any key introduced in a later version of the default file.
    default = json.loads(DEFAULT_PATH.read_text(encoding="utf-8"))
    for k, v in default["inputs"].items():
        doc["inputs"].setdefault(k, v)
    return doc


def save(doc: dict, path: Path | None = None) -> None:
    p = path or PATH
    with _lock:
        tmp = p.with_suffix(".tmp")
        tmp.write_text(json.dumps(doc, indent=2), encoding="utf-8")
        tmp.replace(p)


def effective(item: dict) -> tuple[float | None, str | None, str | None, bool]:
    """(value, source, as_of, is_override) — the override wins when set."""
    if item.get("override") is not None:
        return float(item["override"]), item.get("override_source") or "manual override", item.get("override_as_of"), True
    v = item.get("value")
    return (None if v is None else float(v)), item.get("source"), item.get("as_of"), False


def obligations(doc: dict) -> dict[str, float | None]:
    """Annual interest and preferred dividends (effective values) for the funding runway."""
    return {k: effective(doc["inputs"].get(k, {}))[0] for k in OBLIGATION_KEYS}


def balance_sheet(doc: dict) -> BalanceSheet:
    vals = {k: effective(doc["inputs"].get(k, {}))[0] for k in KEYS}
    return BalanceSheet(**vals)


def _age_days(as_of: str | None, today: date | None = None) -> float | None:
    if not as_of:
        return None
    try:
        d = datetime.fromisoformat(as_of[:10]).date()
    except ValueError:
        return None
    return ((today or datetime.now(timezone.utc).date()) - d).days


def health(doc: dict, cfg: dict | None = None, today: date | None = None) -> list[dict]:
    """One row per input: value, source, as_of, age, status ('ok' | 'stale' | 'missing') and the note."""
    cfg = cfg or settings()
    max_age = cfg["staleness"]["max_age_days"]
    rows = []
    for k in ALL_KEYS:
        it = doc["inputs"].get(k, {})
        v, src, as_of, ov = effective(it)
        age = _age_days(as_of, today)
        if v is None:
            status = "missing"
        elif age is None or age > max_age.get(k, 100):
            status = "stale"
        else:
            status = "ok"
        rows.append({"key": k, "label": it.get("label", k), "value": v, "source": src, "as_of": as_of,
                     "age_days": age, "override": ov, "status": status, "note": it.get("note"),
                     "fetched_value": it.get("value"), "fetched_source": it.get("source"), "fetched_as_of": it.get("as_of")})
    return rows


def set_override(key: str, value: float | None, source: str | None = None, as_of: str | None = None,
                 path: Path | None = None) -> dict:
    """Set (or clear, with value=None) a manual override."""
    if key not in ALL_KEYS:
        raise KeyError(f"unknown input {key!r}; expected one of {', '.join(ALL_KEYS)}")
    doc = load(path)
    it = doc["inputs"][key]
    it["override"] = value
    it["override_source"] = (source or "manual") if value is not None else None
    it["override_as_of"] = (as_of or datetime.now(timezone.utc).date().isoformat()) if value is not None else None
    save(doc, path)
    if path is None and value is not None:  # keep a dated record for the mNAV history
        from . import history
        history.record(doc, effective)
    return doc


def set_fetched(doc: dict, key: str, value: float, source: str, as_of: str) -> bool:
    """Record a fetched value; only replaces an older one.  Returns True if it changed."""
    it = doc["inputs"][key]
    if it.get("as_of") and as_of < it["as_of"]:
        return False
    changed = it.get("value") != value or it.get("as_of") != as_of
    it.update(value=value, source=source, as_of=as_of)
    return changed
