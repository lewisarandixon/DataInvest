"""Full refresh: download raw data, overlay live quotes, recompute, check alerts.  python -m app.update"""
from __future__ import annotations

from . import alerts, compute, db, ingest


def full_refresh() -> dict:
    rep = ingest.ingest()
    live = ingest.apply_live()
    n = compute.run()
    with db.connect() as con:
        fired = alerts.evaluate(con)
        db.log_ingest(con, "full_refresh", True, f"{len(rep['ok'])} ingested, {len(rep['failed'])} failed, {n} derived")
    return {"ok": rep["ok"], "failed": rep["failed"], "live": len(live), "derived": n, "alerts": fired}


def live_refresh() -> dict:
    """Quick refresh (a few seconds): live quotes + recompute + alerts. No history download, except a retry of the
    rate-limited bitcoin-data.com series when they are missing or stale."""
    if ingest.bgeo_due():
        ingest.ingest({"bgeo"})
    live = ingest.apply_live()
    n = compute.run()
    with db.connect() as con:
        fired = alerts.evaluate(con)
        db.log_ingest(con, "live_refresh", True, f"{len(live)} live points, {n} derived")
    return {"live": len(live), "derived": n, "alerts": fired}


def main() -> None:
    rep = full_refresh()
    print(f"Ingested {len(rep['ok'])} series; {len(rep['failed'])} failed; {rep['live']} live quotes")
    for f in rep["failed"]:
        print("  FAILED", f)
    for a in rep["alerts"]:
        print("  ALERT", a)


if __name__ == "__main__":
    main()
