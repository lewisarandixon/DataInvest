"""Threshold alerts on any series (e.g. 'BTC summary risk below 0.2'), evaluated after every refresh."""
from __future__ import annotations

import sqlite3
from datetime import datetime, timezone

from . import db


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def list_alerts(con: sqlite3.Connection) -> list[dict]:
    con.row_factory = sqlite3.Row
    rows = [dict(r) for r in con.execute("SELECT * FROM alerts ORDER BY id")]
    con.row_factory = None
    names = dict(con.execute("SELECT series_id, name FROM series_meta"))
    for r in rows:
        r["series_name"] = names.get(r["series_id"], r["series_id"])
    return rows


def add_alert(con: sqlite3.Connection, series_id: str, op: str, threshold: float, label: str = "") -> int:
    if op not in ("above", "below"):
        raise ValueError("op must be 'above' or 'below'")
    cur = con.execute(
        "INSERT INTO alerts (series_id, op, threshold, label, created_at) VALUES (?,?,?,?,?)",
        (series_id, op, float(threshold), label, _now()),
    )
    evaluate(con, only_id=cur.lastrowid, initial=True)
    return int(cur.lastrowid)


def evaluate(con: sqlite3.Connection, only_id: int | None = None, initial: bool = False) -> list[dict]:
    """Update each alert's latest value; returns alerts that newly crossed into their condition.
    `initial`: when an alert is created already true, mark it triggered but not as a fresh crossing."""
    q = "SELECT id, series_id, op, threshold, triggered FROM alerts WHERE active = 1"
    rows = con.execute(q + (" AND id = ?" if only_id else ""), (only_id,) if only_id else ()).fetchall()
    fired = []
    for aid, sid, op, thr, was in rows:
        last = con.execute("SELECT date, value FROM series WHERE series_id = ? ORDER BY date DESC LIMIT 1", (sid,)).fetchone()
        if not last:
            continue
        d, v = last
        cond = v > thr if op == "above" else v < thr
        if cond and not was:
            con.execute("UPDATE alerts SET triggered=1, triggered_at=?, seen=? WHERE id=?", (_now(), 1 if initial else 0, aid))
            if not initial:
                fired.append({"id": aid, "series_id": sid, "op": op, "threshold": thr, "value": v, "date": d})
        elif not cond and was:
            con.execute("UPDATE alerts SET triggered=0 WHERE id=?", (aid,))
        con.execute("UPDATE alerts SET last_value=?, last_date=? WHERE id=?", (v, d, aid))
    if fired:
        db.log_ingest(con, "alerts", True, f"{len(fired)} alert(s) triggered")
    return fired
