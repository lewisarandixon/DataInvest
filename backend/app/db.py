"""SQLite storage: one long table of (series_id, date, value) plus a metadata table."""
from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Iterable, Iterator

import pandas as pd

from .config import DATA_DIR, DB_PATH

SCHEMA = """
CREATE TABLE IF NOT EXISTS series (
    series_id TEXT NOT NULL,
    date      TEXT NOT NULL,
    value     REAL NOT NULL,
    PRIMARY KEY (series_id, date)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS series_meta (
    series_id   TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    category    TEXT,
    subcategory TEXT,
    unit        TEXT,
    freq        TEXT,
    source      TEXT,
    description TEXT,
    extra       TEXT,
    first_date  TEXT,
    last_date   TEXT,
    n_obs       INTEGER,
    updated_at  TEXT
);

CREATE TABLE IF NOT EXISTS ingest_log (
    run_at  TEXT NOT NULL,
    source  TEXT NOT NULL,
    ok      INTEGER NOT NULL,
    message TEXT
);

CREATE TABLE IF NOT EXISTS alerts (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    series_id      TEXT NOT NULL,
    op             TEXT NOT NULL,          -- 'above' | 'below'
    threshold      REAL NOT NULL,
    label          TEXT,
    created_at     TEXT NOT NULL,
    active         INTEGER NOT NULL DEFAULT 1,
    last_value     REAL,
    last_date      TEXT,
    triggered      INTEGER NOT NULL DEFAULT 0,   -- condition currently true
    triggered_at   TEXT,                          -- when it last crossed into the condition
    seen           INTEGER NOT NULL DEFAULT 1     -- 0 = new trigger the user has not dismissed
);

-- Workspace: charts the user has pinned for drawing (trend lines, measures, patterns...). body = JSON.
CREATE TABLE IF NOT EXISTS workspace_charts (
    id         TEXT PRIMARY KEY,
    title      TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    body       TEXT NOT NULL
);
"""


@contextmanager
def connect() -> Iterator[sqlite3.Connection]:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(DB_PATH, timeout=30)
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("PRAGMA synchronous=NORMAL")
    try:
        con.executescript(SCHEMA)
        yield con
        con.commit()
    finally:
        con.close()


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def write_series(
    con: sqlite3.Connection,
    series_id: str,
    s: pd.Series,
    *,
    name: str,
    category: str = "",
    subcategory: str = "",
    unit: str = "",
    freq: str = "D",
    source: str = "",
    description: str = "",
    extra: dict | None = None,
) -> int:
    """Replace a series wholesale (full refresh keeps revisions honest)."""
    s = pd.to_numeric(s, errors="coerce").replace([float("inf"), float("-inf")], pd.NA).dropna()
    s = s[~s.index.duplicated(keep="last")].sort_index()
    if s.empty:
        return 0
    idx = pd.DatetimeIndex(s.index)
    rows = list(zip([series_id] * len(s), idx.strftime("%Y-%m-%d"), s.astype(float).tolist()))
    con.execute("DELETE FROM series WHERE series_id = ?", (series_id,))
    con.executemany("INSERT OR REPLACE INTO series VALUES (?, ?, ?)", rows)
    con.execute(
        """INSERT OR REPLACE INTO series_meta
           (series_id, name, category, subcategory, unit, freq, source, description, extra,
            first_date, last_date, n_obs, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        (
            series_id, name, category, subcategory, unit, freq, source, description,
            json.dumps(extra or {}), rows[0][1], rows[-1][1], len(rows), _now(),
        ),
    )
    return len(rows)


def merge_series(con: sqlite3.Connection, series_id: str, s: pd.Series, **meta) -> int:
    """Union new points with what is stored (new values win). For sources whose free tier only
    serves a rolling window, so history accumulates across refreshes instead of being truncated."""
    old = read_series(con, series_id)
    if not old.empty:
        s = pd.concat([old, s])
        s = s[~s.index.duplicated(keep="last")]
    return write_series(con, series_id, s, **meta)


def upsert_points(con: sqlite3.Connection, series_id: str, points: dict[str, float]) -> None:
    """Insert/overwrite individual dated points (used for provisional live quotes) and refresh meta."""
    if not points:
        return
    con.executemany("INSERT OR REPLACE INTO series VALUES (?, ?, ?)", [(series_id, d, float(v)) for d, v in points.items()])
    con.execute(
        """UPDATE series_meta SET
             first_date = (SELECT MIN(date) FROM series WHERE series_id = ?),
             last_date  = (SELECT MAX(date) FROM series WHERE series_id = ?),
             n_obs      = (SELECT COUNT(*) FROM series WHERE series_id = ?),
             updated_at = ?
           WHERE series_id = ?""",
        (series_id, series_id, series_id, _now(), series_id),
    )


def read_series(con: sqlite3.Connection, series_id: str) -> pd.Series:
    rows = con.execute(
        "SELECT date, value FROM series WHERE series_id = ? ORDER BY date", (series_id,)
    ).fetchall()
    if not rows:
        return pd.Series(dtype=float, name=series_id, index=pd.DatetimeIndex([]))
    dates, values = zip(*rows)
    return pd.Series(values, index=pd.DatetimeIndex(dates), name=series_id, dtype=float)


def read_many(con: sqlite3.Connection, ids: Iterable[str]) -> dict[str, pd.Series]:
    return {i: read_series(con, i) for i in ids}


def list_meta(con: sqlite3.Connection) -> list[dict]:
    con.row_factory = sqlite3.Row
    rows = con.execute("SELECT * FROM series_meta ORDER BY category, subcategory, name").fetchall()
    con.row_factory = None
    out = []
    for r in rows:
        d = dict(r)
        d["extra"] = json.loads(d["extra"] or "{}")
        out.append(d)
    return out


def log_ingest(con: sqlite3.Connection, source: str, ok: bool, message: str = "") -> None:
    con.execute("INSERT INTO ingest_log VALUES (?,?,?,?)", (_now(), source, int(ok), message[:2000]))
