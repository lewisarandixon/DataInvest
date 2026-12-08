from datetime import date

from app.mstr import datahealth as dh

T = date(2026, 12, 8)


def test_age_days():
    assert dh.age_days("2026-12-01", T) == 7
    assert dh.age_days("2026-12-08T13:00:00+00:00", T) == 0
    assert dh.age_days(None, T) is None
    assert dh.age_days("not a date", T) is None


def test_series_status():
    assert dh.series_status(None, 3, T) == "missing"
    assert dh.series_status("2026-12-07", 3, T) == "ok"
    assert dh.series_status("2026-12-01", 3, T) == "stale"
    assert dh.series_status("2020-01-01", None, T) == "ok"  # no limit configured


def test_flags_order_and_levels():
    inputs = [
        {"label": "BTC held", "status": "ok", "as_of": "2026-12-06", "age_days": 2},
        {"label": "USD cash", "status": "stale", "as_of": "2026-09-30", "age_days": 69},
        {"label": "Debt", "status": "missing", "as_of": None, "age_days": None},
    ]
    quotes = {"btc": {"value": 50_000, "status": "live"}, "mstr": {"value": None, "status": "unavailable"}}
    sources = [{"item": "8-K", "status": "off"}, {"item": "SEC facts", "status": "stale", "as_of": "2026-11-01", "critical": False}]
    fails = [{"source": "mstr:mstr_yahoo", "at": "x", "message": "boom"}]
    fl = dh.flags(inputs, quotes, sources, fails)
    levels = [f["level"] for f in fl]
    assert levels == sorted(levels, key=lambda x: x != "red")  # reds first
    text = " ".join(f["text"] for f in fl)
    assert "USD cash is out of date" in text and "Debt is missing" in text and "MSTR price is unavailable" in text
    assert "BTC held" not in text and "8-K" not in text  # ok / optional-off sources do not flag
    assert sum(f["level"] == "red" for f in fl) == 3
    assert any("SEC facts" in f["text"] and f["level"] == "amber" for f in fl)


def test_flags_clean():
    assert dh.flags([{"label": "x", "status": "ok"}], {"btc": {"value": 1, "status": "live"}}, [{"item": "y", "status": "ok"}], []) == []
