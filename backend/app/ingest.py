"""Download every raw series into SQLite.  Usage:  python -m app.ingest [--source fred|yahoo|coinmetrics|misc]"""
from __future__ import annotations

import argparse
import sys
import time
from collections import defaultdict
from datetime import datetime, timedelta, timezone

from . import catalog, db, settings
from .catalog import YAHOO, Raw, raw_catalog
from .sources import coinmetrics, fred, live, misc, yahoo, youtube

BGEO_MIN_AGE = timedelta(hours=20)  # free tier allows 15 requests/day: fetch each metric at most daily
COT_MIN_AGE = timedelta(hours=12)  # CFTC publishes weekly (Friday); a twice-daily check is plenty


def _write(con, r: Raw, s) -> int:
    return db.write_series(
        con, r.id, s, name=r.name, category=r.category, subcategory=r.subcategory, unit=r.unit,
        freq=r.freq, source=r.source, description=r.description, extra=r.extra,
    )


def _fresh(con, sid: str, age: timedelta) -> bool:
    row = con.execute("SELECT updated_at FROM series_meta WHERE series_id = ?", (sid,)).fetchone()
    return bool(row and row[0] and datetime.now(timezone.utc) - datetime.fromisoformat(row[0]) < age)


def _meta(r: Raw) -> dict:
    return dict(name=r.name, category=r.category, subcategory=r.subcategory, unit=r.unit, freq=r.freq,
                source=r.source, description=r.description, extra=r.extra)


def ingest(sources: set[str] | None = None, ids: set[str] | None = None) -> dict[str, list[str]]:
    cat = raw_catalog()
    if sources:
        cat = [r for r in cat if r.source in sources]
    if ids:
        cat = [r for r in cat if r.id in ids]
    report: dict[str, list[str]] = {"ok": [], "failed": []}

    with db.connect() as con:
        # CoinMetrics: one request batch per asset.
        by_asset: dict[str, list[Raw]] = defaultdict(list)
        for r in cat:
            if r.source == "coinmetrics":
                by_asset[r.key[0]].append(r)
        for asset, rows in by_asset.items():
            try:
                got = coinmetrics.fetch_asset(asset, [r.key[1] for r in rows])
            except Exception as e:  # noqa: BLE001
                got = {}
                db.log_ingest(con, f"coinmetrics:{asset}", False, str(e))
            for r in rows:
                s = got.get(r.key[1])
                if s is not None and len(s):
                    n = _write(con, r, s)
                    report["ok"].append(f"{r.id} ({n})")
                else:
                    report["failed"].append(r.id)
            con.commit()

        bgeo_blocked = False
        for r in cat:
            if r.source == "coinmetrics":
                continue
            try:
                if r.source == "bgeo":
                    # Rolling-window free tier: merge so stored history keeps growing; at most daily.
                    if bgeo_blocked or _fresh(con, r.id, BGEO_MIN_AGE):
                        continue
                    try:
                        s = misc.bgeometrics(*r.key)
                    except ValueError:
                        bgeo_blocked = True  # rate-limited: keep stored data, retry next run
                        raise
                    n = db.merge_series(con, r.id, s, **_meta(r))
                    report["ok"].append(f"{r.id} ({n})")
                    db.log_ingest(con, r.id, True, f"{n} rows")
                    con.commit()
                    continue
                if r.source == "trends":
                    if _fresh(con, r.id, BGEO_MIN_AGE):  # monthly data; Google throttles bursts
                        continue
                    s = misc.google_trends(r.key[0])
                    time.sleep(2)
                elif r.source == "fred":
                    s = fred.fetch(r.key[0])
                    if r.id == "fred.DCOILWTICO":
                        s = s[s > 0]  # 20 Apr 2020 expiry squeeze (-$37) breaks log scales and ratios
                elif r.source == "worldbank":
                    s = misc.pink_sheet(*r.key)
                elif r.source == "cftc":
                    if _fresh(con, r.id, COT_MIN_AGE):  # weekly report; skip until there could be a new one
                        continue
                    s = misc.cot_series(*r.key)
                elif r.source == "yahoo":
                    s = yahoo.fetch(r.key[0], total_return=bool(r.extra.get("total_return")))
                    if r.subcategory in catalog.DESPIKE:
                        s = misc.drop_spikes(s)
                    if r.id == "gold.price":
                        s = misc.splice(misc.gold_monthly_long(), s)
                    elif r.id in catalog.WB_SPLICE:
                        slug, k = catalog.WB_SPLICE[r.id]
                        s = misc.splice(misc.pink_sheet(next(c for sl, c, *_ in catalog.WORLD_BANK if sl == slug)) * k, s)
                    time.sleep(0.5)
                elif r.key[0] == "fear_greed":
                    s = misc.fear_greed()
                elif r.key[0] == "stablecoins":
                    s = misc.stablecoin_mcap()
                elif r.key[0] == "wiki":
                    s = misc.wikipedia_views(r.key[1])
                    time.sleep(0.4)  # Wikimedia rate-limits bursts
                else:
                    continue
                n = _write(con, r, s)
                report["ok"].append(f"{r.id} ({n})")
                db.log_ingest(con, r.id, True, f"{n} rows")
            except Exception as e:  # noqa: BLE001
                report["failed"].append(f"{r.id}: {e}")
                db.log_ingest(con, r.id, False, str(e))
            con.commit()
        if not sources or "cmc" in sources:
            ingest_cmc_global(con, report, force=bool(sources))
        if not sources or "youtube" in sources:
            ingest_youtube(con, report)
    return report


BGEO_RETRY = timedelta(minutes=65)  # after a rate-limit hit, wait for the hourly window to reset


def bgeo_due() -> bool:
    """True when a bitcoin-data.com series is missing or older than a day and the last failure (if any) was over
    an hour ago. Lets the 15-minute live refresh retry promptly instead of waiting for the next full refresh."""
    from .catalog import BGEO
    with db.connect() as con:
        stale = [sid for sid, *_ in BGEO if not _fresh(con, sid, BGEO_MIN_AGE)]
        if not stale:
            return False
        row = con.execute("SELECT run_at FROM ingest_log WHERE source IN (%s) AND ok = 0 ORDER BY run_at DESC LIMIT 1"
                          % ",".join("?" * len(stale)), stale).fetchone()
    return not row or datetime.now(timezone.utc) - datetime.fromisoformat(row[0]) > BGEO_RETRY


GLOBAL_DESC = ("Whole crypto market (thousands of coins), comparable to TradingView TOTAL / BTC.D. Daily history from "
               "CoinMarketCap since Apr 2013 (refreshed daily); today's point is a live CoinGecko /global snapshot, "
               "which agrees with CoinMarketCap to within ~0.1 points.")
EXSTABLE_DESC = ("BTC market cap / (whole crypto market - stablecoins), the dominance view Cowen uses. Stablecoin supply "
                 "is DefiLlama's (from Nov 2017); before that stablecoins were under ~0.5% of the market and are "
                 "taken as zero.")
CMC_MIN_AGE = timedelta(hours=20)


def _exstable(total, btc_pct, stable):
    """BTC dominance ex-stablecoins from total cap (USD), BTC dominance (%) and stablecoin supply (USD)."""
    st = stable.reindex(total.index.union(stable.index)).ffill().reindex(total.index).fillna(0.0)
    return (btc_pct / 100 * total / (total - st) * 100).dropna()


def ingest_cmc_global(con, report: dict, force: bool = False) -> None:
    """Backfill/refresh whole-market cap and dominance history from CoinMarketCap (at most once a day)."""
    row = con.execute("SELECT run_at FROM ingest_log WHERE source = 'cmc:global' AND ok = 1 "
                      "ORDER BY run_at DESC LIMIT 1").fetchone()
    if not force and row and datetime.now(timezone.utc) - datetime.fromisoformat(row[0]) < CMC_MIN_AGE:
        return
    try:
        df = misc.cmc_global_history()
    except Exception as e:  # noqa: BLE001
        report["failed"].append(f"cmc:global: {e}")
        db.log_ingest(con, "cmc:global", False, str(e))
        return
    meta = dict(category="Crypto", subcategory="Market Cap", freq="D", source="cmc", description=GLOBAL_DESC)
    db.merge_series(con, "crypto.total_mcap", df["total_mcap"], name="Total Crypto Market Cap", unit="USD", **meta)
    db.merge_series(con, "btc.dominance_total", df["btc_pct"], name="BTC Dominance (whole market)", unit="%", **meta)
    db.merge_series(con, "eth.dominance_total", df["eth_pct"], name="ETH Dominance (whole market)", unit="%", **meta)
    ex = _exstable(df["total_mcap"], df["btc_pct"], db.read_series(con, "crypto.stablecoin_mcap"))
    db.merge_series(con, "btc.dominance_total_exstable", ex, name="BTC Dominance ex-stablecoins (whole market)",
                    unit="%", **{**meta, "description": EXSTABLE_DESC})
    report["ok"].append(f"cmc:global ({len(df)})")
    db.log_ingest(con, "cmc:global", True, f"{len(df)} days {df.index[0].date()}..{df.index[-1].date()}")
    con.commit()


def _record_global(con, day: str) -> list[str]:
    """Snapshot whole-market cap and BTC/ETH dominance (latest value of the day kept)."""
    g = live.crypto_global()
    meta = dict(category="Crypto", subcategory="Market Cap", freq="D", source="cmc", description=GLOBAL_DESC)  # history is CMC; today is CoinGecko (see description)
    rows = [("crypto.total_mcap", g["total_mcap"], "Total Crypto Market Cap", "USD"),
            ("btc.dominance_total", g["btc_pct"], "BTC Dominance (whole market)", "%"),
            ("eth.dominance_total", g["eth_pct"], "ETH Dominance (whole market)", "%")]
    stable = db.read_series(con, "crypto.stablecoin_mcap")
    if len(stable):
        ex = g["total_mcap"] - float(stable.iloc[-1])
        rows.append(("btc.dominance_total_exstable", g["btc_pct"] / 100 * g["total_mcap"] / ex * 100,
                     "BTC Dominance ex-stablecoins (whole market)", "%"))
    import pandas as pd
    for sid, v, name, unit in rows:
        desc = EXSTABLE_DESC if sid.endswith("exstable") else GLOBAL_DESC
        db.merge_series(con, sid, pd.Series([v], index=pd.DatetimeIndex([day])), name=name, unit=unit,
                        **{**meta, "description": desc})
    db.log_ingest(con, "live:coingecko_global", True, f"BTC dominance {g['btc_pct']:.2f}%")
    return [r[0] for r in rows]


def _slug(handle: str) -> str:
    return "".join(c for c in handle.lower().lstrip("@") if c.isalnum() or c == "_")


def ingest_youtube(con, report: dict) -> None:
    """Daily snapshot of each channel's subscribers and total views (only when a YouTube key is set).
    The API has no history, so each run upserts today's point and the series grow from the first run."""
    key = settings.get("youtube_api_key")
    if not key:
        return
    handles = settings.get("youtube_channels") or []
    try:
        stats = youtube.channel_stats(key, handles)
    except Exception as e:  # noqa: BLE001
        report["failed"].append(f"youtube: {e}")
        db.log_ingest(con, "youtube", False, str(e))
        return
    day = live.today_utc()
    desc = ("YouTube Data API snapshot, taken once per refresh (latest value of the day kept). History starts "
            "the day a YouTube API key was added on the Data page.")
    tot_subs = tot_views = 0.0
    for h, st in stats.items():
        slug = _slug(h)
        for field, unit, label in (("subs", "subscribers", "Subscribers"), ("views", "views", "Total Views")):
            v = st.get(field)
            if v is None:
                continue
            sid = f"social.youtube.{slug}.{field}"
            db.merge_series(con, sid, _pt(day, v), name=f"YouTube {label}: {st['title']}", category="Social",
                            subcategory="YouTube", unit=unit, freq="D", source="youtube", description=desc,
                            extra={"handle": h})
        tot_subs += st.get("subs") or 0
        tot_views += st.get("views") or 0
    for field, total, label in (("subs", tot_subs, "Subscribers"), ("views", tot_views, "Total Views")):
        db.merge_series(con, f"social.youtube.total_{field}", _pt(day, total),
                        name=f"YouTube {label}: {len(stats)} crypto channels", category="Social",
                        subcategory="YouTube", unit=field, freq="D", source="youtube",
                        description=desc + " Sum over the tracked channels; changes when the channel list changes.",
                        extra={"channels": sorted(stats)})
    report["ok"].append(f"youtube ({len(stats)} channels)")
    db.log_ingest(con, "youtube", True, f"{len(stats)} channels")
    con.commit()


def _pt(day: str, v: float):
    import pandas as pd
    return pd.Series([float(v)], index=pd.DatetimeIndex([day]))


def apply_live() -> list[str]:
    """Overlay intraday quotes as a provisional point for today (crypto: CoinGecko, 24/7; TradFi: Yahoo, only
    during the US session so weekends never get fake points). Returns the series ids touched."""
    touched: list[str] = []
    with db.connect() as con:
        have = {m["series_id"]: m for m in db.list_meta(con)}
        try:
            day = live.today_utc()
            for asset, q in live.crypto_quotes().items():
                # CoinGecko's cap is circulating supply x price: the same basis as CoinMetrics' mcap_est.
                for key, sid in (("price", f"{asset}.price"), ("mcap", f"{asset}.mcap"), ("mcap", f"{asset}.mcap_est")):
                    meta = have.get(sid)
                    # only extend series that are current (don't revive ones the free tier stopped serving)
                    if meta and q.get(key) and meta["last_date"] >= (datetime.now(timezone.utc) - timedelta(days=4)).strftime("%Y-%m-%d"):
                        db.upsert_points(con, sid, {day: q[key]})
                        touched.append(sid)
            db.log_ingest(con, "live:coingecko", True, f"{len(touched)} points for {day}")
        except Exception as e:  # noqa: BLE001
            db.log_ingest(con, "live:coingecko", False, str(e))
        try:
            touched += _record_global(con, live.today_utc())
        except Exception as e:  # noqa: BLE001
            db.log_ingest(con, "live:coingecko_global", False, str(e))
        ny = datetime.now(timezone.utc) + timedelta(hours=-5)  # ET (ignores DST; only gates the session window)
        if ny.weekday() < 5 and (ny.hour, ny.minute) >= (9, 35):
            try:
                quotes = live.yahoo_quotes({f"{i}.price": tk for i, tk, *_ in YAHOO})
                day = ny.strftime("%Y-%m-%d")
                for sid, px in quotes.items():
                    if sid in have:
                        db.upsert_points(con, sid, {day: px})
                        touched.append(sid)
                db.log_ingest(con, "live:yahoo", True, f"{len(quotes)} quotes for {day}")
            except Exception as e:  # noqa: BLE001
                db.log_ingest(con, "live:yahoo", False, str(e))
    return touched


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--source", action="append", help="limit to source(s)")
    args = p.parse_args()
    t0 = time.time()
    rep = ingest(set(args.source) if args.source else None)
    print(f"Ingested {len(rep['ok'])} series in {time.time() - t0:.0f}s")
    if rep["failed"]:
        print("FAILED:", *rep["failed"], sep="\n  ")
    sys.exit(0)


if __name__ == "__main__":
    main()
