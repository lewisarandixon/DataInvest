"""FastAPI service.  Run:  uvicorn app.api:app --port 8000   (from backend/)"""
from __future__ import annotations

import math
import os
import re
import threading
import time
from datetime import datetime, timedelta, timezone

import pandas as pd
from fastapi import FastAPI, HTTPException, Query, Request
import json

import numpy as np
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import alerts, db, ingest, settings, update
from .sources import youtube
from .config import FRONTEND_DIST

# Auto-refresh while the server runs. Override with env vars; set CYCLESCOPE_AUTO_REFRESH=0 to disable.
AUTO_REFRESH = os.environ.get("CYCLESCOPE_AUTO_REFRESH", "1") != "0"
LIVE_MINUTES = float(os.environ.get("CYCLESCOPE_LIVE_MINUTES", "15"))   # live quotes + recompute
FULL_HOURS = float(os.environ.get("CYCLESCOPE_FULL_HOURS", "6"))         # full history download

app = FastAPI(title="Investing Tool API", version="0.1")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

_refresh_lock = threading.Lock()
_refresh_state: dict = {"running": False, "kind": None, "last": None, "message": "",
                        "auto": AUTO_REFRESH, "live_minutes": LIVE_MINUTES, "full_hours": FULL_HOURS,
                        "next_live": None, "next_full": None}


def _round(v: float) -> float:
    return float(f"{v:.6g}") if math.isfinite(v) else None  # type: ignore[return-value]


def _pack(s: pd.Series) -> list:
    """[[date, value]] with values rounded to 6 significant figures (vectorised)."""
    v = s.to_numpy(dtype=float)
    finite = np.isfinite(v)
    mag = np.floor(np.log10(np.abs(np.where(finite & (v != 0), v, 1.0))))
    scale = 10.0 ** (5 - mag)
    r = np.where(finite, np.round(v * scale) / scale, np.nan)
    vals = [x if x == x else None for x in r.tolist()]
    return [list(t) for t in zip(s.index.strftime("%Y-%m-%d").tolist(), vals)]


def _json(obj) -> Response:
    # Bypass FastAPI's generic encoder: it is very slow on hundreds of thousands of points.
    return Response(json.dumps(obj, separators=(",", ":")), media_type="application/json")


@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/catalog")
def catalog():
    with db.connect() as con:
        return db.list_meta(con)


@app.get("/api/series")
def series(ids: str = Query(..., description="comma-separated series ids"), start: str | None = None):
    wanted = [i.strip() for i in ids.split(",") if i.strip()]
    if len(wanted) > 250:
        raise HTTPException(400, "too many ids")
    with db.connect() as con:
        meta = {m["series_id"]: m for m in db.list_meta(con)}
        out = {}
        for sid in wanted:
            s = db.read_series(con, sid)
            if start:
                s = s[s.index >= pd.Timestamp(start)]
            out[sid] = {"meta": meta.get(sid), "data": _pack(s)}
    return _json(out)


@app.get("/api/ratio")
def ratio(num: str, den: str):
    """num / den on num's dates, forward-filling den (handles crypto 7-day vs stocks 5-day calendars)."""
    with db.connect() as con:
        a, b = db.read_series(con, num), db.read_series(con, den)
    if a.empty or b.empty:
        raise HTTPException(404, "series not found")
    start = max(a.index[0], b.index[0])
    a = a[a.index >= start]
    r = (a / b.reindex(a.index.union(b.index)).ffill().reindex(a.index)).dropna()
    return _json({"id": f"{num}/{den}", "data": _pack(r)})


def _last_log(con, source: str) -> str | None:
    row = con.execute("SELECT MAX(run_at) FROM ingest_log WHERE source = ? AND ok = 1", (source,)).fetchone()
    return row[0] if row else None


@app.get("/api/status")
def status():
    with db.connect() as con:
        rows = con.execute(
            "SELECT run_at, source, ok, message FROM ingest_log ORDER BY run_at DESC LIMIT 600"
        ).fetchall()
        n = con.execute("SELECT COUNT(*) FROM series_meta").fetchone()[0]
        last = con.execute("SELECT MAX(updated_at) FROM series_meta").fetchone()[0]
        last_full, last_live = _last_log(con, "full_refresh"), _last_log(con, "live_refresh")
        sources = [dict(zip(("source", "series", "latest_date", "updated_at"), r)) for r in con.execute(
            "SELECT source, COUNT(*), MAX(last_date), MAX(updated_at) FROM series_meta GROUP BY source ORDER BY source")]
    latest = {}
    for run_at, src, ok, msg in rows:
        if src not in latest:
            latest[src] = (ok, msg, run_at)
    failures = [{"source": s, "message": m, "at": t} for s, (ok, m, t) in latest.items() if not ok]
    return {"series": n, "updated_at": last, "last_full": last_full, "last_live": last_live, "sources": sources,
            "failures": failures, "refresh": _refresh_state}


def _run(kind: str) -> None:
    """Runs a refresh; caller must hold _refresh_lock."""
    _refresh_state.update(running=True, kind=kind)
    try:
        rep = update.full_refresh() if kind == "full" else update.live_refresh()
        msg = (f"{len(rep['ok'])} series downloaded, {len(rep['failed'])} failed, {rep['live']} live quotes"
               if kind == "full" else f"{rep['live']} live quotes, {rep['derived']} derived series")
        if rep["alerts"]:
            msg += f", {len(rep['alerts'])} alert(s) triggered"
        _refresh_state["message"] = msg
    except Exception as e:  # noqa: BLE001
        _refresh_state["message"] = f"{kind} refresh failed: {e!r}"
    finally:
        _refresh_state.update(running=False, kind=None, last=datetime.now(timezone.utc).isoformat(timespec="seconds"))
        _refresh_lock.release()


@app.post("/api/refresh")
def refresh(kind: str = "full"):
    if kind not in ("full", "live"):
        raise HTTPException(400, "kind must be full or live")
    if not _refresh_lock.acquire(blocking=False):
        return {"started": False, "state": _refresh_state}
    threading.Thread(target=_run, args=(kind,), daemon=True).start()
    return {"started": True, "state": _refresh_state}


def _scheduler() -> None:
    """Full refresh when the last one is older than FULL_HOURS, otherwise live quotes every LIVE_MINUTES."""
    time.sleep(5)
    while True:
        now = datetime.now(timezone.utc)
        with db.connect() as con:
            lf, ll = _last_log(con, "full_refresh"), _last_log(con, "live_refresh")
        next_full = (datetime.fromisoformat(lf) + timedelta(hours=FULL_HOURS)) if lf else now
        next_live = max((datetime.fromisoformat(ll) + timedelta(minutes=LIVE_MINUTES)) if ll else now,
                        datetime.fromisoformat(lf) if lf else now)
        _refresh_state["next_full"] = next_full.isoformat(timespec="seconds")
        _refresh_state["next_live"] = next_live.isoformat(timespec="seconds")
        kind = "full" if now >= next_full else "live" if now >= next_live else None
        if kind and _refresh_lock.acquire(blocking=False):
            _run(kind)
        time.sleep(30)


@app.on_event("startup")
def _start_scheduler() -> None:
    if AUTO_REFRESH:
        threading.Thread(target=_scheduler, daemon=True, name="cyclescope-scheduler").start()


# ----- alerts --------------------------------------------------------------------------------------------
class AlertIn(BaseModel):
    series_id: str
    op: str
    threshold: float
    label: str = ""


@app.get("/api/alerts")
def get_alerts():
    with db.connect() as con:
        return alerts.list_alerts(con)


@app.post("/api/alerts")
def post_alert(a: AlertIn):
    with db.connect() as con:
        if not con.execute("SELECT 1 FROM series_meta WHERE series_id = ?", (a.series_id,)).fetchone():
            raise HTTPException(404, "unknown series")
        try:
            aid = alerts.add_alert(con, a.series_id, a.op, a.threshold, a.label)
        except ValueError as e:
            raise HTTPException(400, str(e)) from e
        return {"id": aid}


@app.delete("/api/alerts/{aid}")
def delete_alert(aid: int):
    with db.connect() as con:
        con.execute("DELETE FROM alerts WHERE id = ?", (aid,))
    return {"ok": True}


@app.post("/api/alerts/seen")
def alerts_seen():
    with db.connect() as con:
        con.execute("UPDATE alerts SET seen = 1")
    return {"ok": True}


# ----- workspace (pinned charts with drawings) ------------------------------------------------------------
_WS_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_WS_MAX_BYTES = 20_000_000


@app.get("/api/workspace")
def list_workspace():
    with db.connect() as con:
        rows = con.execute("SELECT id, title, created_at, updated_at FROM workspace_charts ORDER BY created_at").fetchall()
    return [{"id": r[0], "title": r[1], "created_at": r[2], "updated_at": r[3]} for r in rows]


@app.get("/api/workspace/{cid}")
def get_workspace_chart(cid: str):
    with db.connect() as con:
        r = con.execute("SELECT body FROM workspace_charts WHERE id = ?", (cid,)).fetchone()
    if not r:
        raise HTTPException(404, "not found")
    return Response(r[0], media_type="application/json")


@app.put("/api/workspace/{cid}")
async def put_workspace_chart(cid: str, request: Request):
    if not _WS_ID.match(cid):
        raise HTTPException(400, "bad id")
    raw = await request.body()
    if len(raw) > _WS_MAX_BYTES:
        raise HTTPException(413, "chart too large")
    try:
        body = json.loads(raw)
    except ValueError as e:
        raise HTTPException(400, "body must be JSON") from e
    if not isinstance(body, dict) or not isinstance(body.get("lines"), list):
        raise HTTPException(400, "body must be a workspace chart")
    title = str(body.get("title") or "Untitled")[:200]
    now = datetime.now(timezone.utc).isoformat(timespec="seconds")
    with db.connect() as con:
        con.execute(
            "INSERT INTO workspace_charts (id, title, created_at, updated_at, body) VALUES (?, ?, ?, ?, ?) "
            "ON CONFLICT(id) DO UPDATE SET title = excluded.title, updated_at = excluded.updated_at, body = excluded.body",
            (cid, title, now, now, raw.decode("utf-8")))
    return {"ok": True, "id": cid, "updated_at": now}


@app.delete("/api/workspace/{cid}")
def delete_workspace_chart(cid: str):
    with db.connect() as con:
        con.execute("DELETE FROM workspace_charts WHERE id = ?", (cid,))
    return {"ok": True}


# ----- settings (API keys, YouTube channels) -------------------------------------------------------------
class SettingsIn(BaseModel):
    youtube_api_key: str | None = None
    fred_api_key: str | None = None
    sec_user_agent: str | None = None
    youtube_channels: list[str] | None = None


@app.get("/api/settings")
def get_settings():
    return settings.public()


@app.post("/api/settings")
def post_settings(s: SettingsIn):
    changes = {k: (v.strip() if isinstance(v, str) else [c.strip() for c in v if c.strip()])
               for k, v in s.model_dump().items() if v is not None}
    if changes.get("youtube_api_key"):
        try:  # validate before saving
            youtube.channel_stats(changes["youtube_api_key"], ["@CoinBureau"])
        except Exception as e:  # noqa: BLE001
            raise HTTPException(400, f"YouTube key rejected: {e}") from e
    settings.save(changes)
    if settings.get("youtube_api_key") and ("youtube_api_key" in changes or "youtube_channels" in changes):
        def snap():
            with db.connect() as con:
                ingest.ingest_youtube(con, {"ok": [], "failed": []})
        threading.Thread(target=snap, daemon=True).start()
    return settings.public()


# ----- Strategy (MSTR) vs Bitcoin ------------------------------------------------------------------------
from .mstr import edgar as mstr_edgar, inputs as mstr_inputs, service as mstr_service  # noqa: E402


class MstrCalcIn(BaseModel):
    btc_prices: list[float] | None = None
    mnavs: list[float] | None = None
    limit_usd: float | None = None
    rungs: list[dict] | None = None
    ladder_mnav: float | None = None
    fx_fee: float | None = None
    gbpusd: float | None = None
    whole_shares: bool | None = None


class MstrOverrideIn(BaseModel):
    value: float | None = None   # None clears the override
    source: str | None = None
    as_of: str | None = None


@app.get("/api/mstr/snapshot")
def mstr_snapshot():
    return _json(mstr_service.snapshot())


@app.post("/api/mstr/calc")
def mstr_calc(c: MstrCalcIn):
    if c.btc_prices is not None and len(c.btc_prices) > 400:
        raise HTTPException(400, "too many BTC prices (max 400)")
    return _json(mstr_service.calc(**c.model_dump()))


@app.post("/api/mstr/inputs/{key}")
def mstr_set_input(key: str, o: MstrOverrideIn):
    if key not in mstr_inputs.ALL_KEYS:
        raise HTTPException(404, f"unknown input {key}")
    if o.value is not None and (o.value < 0 or o.value != o.value):
        raise HTTPException(400, "value must be a non-negative number")
    mstr_inputs.set_override(key, o.value, o.source, o.as_of)
    return _json(mstr_service.snapshot())


@app.get("/api/mstr/signals")
def mstr_signals():
    return _json(mstr_service.signals())


@app.get("/api/mstr/trend")
def mstr_trend(start: str = "2020-08-11", levels: str = ""):
    try:
        lv = [float(x) for x in levels.split(",") if x.strip()][:20]
        datetime.fromisoformat(start)
    except ValueError as e:
        raise HTTPException(400, f"bad parameter: {e}") from e
    return _json(mstr_service.trend(start, lv))


@app.post("/api/mstr/update-inputs")
def mstr_update_inputs():
    rep = mstr_edgar.update(log=lambda *_: None)
    return _json({"report": rep, "snapshot": mstr_service.snapshot()})


# Serve the built frontend (npm run build) from the same origin when present.
if FRONTEND_DIST.exists():
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        f = FRONTEND_DIST / path
        return FileResponse(f if path and f.is_file() else FRONTEND_DIST / "index.html")
