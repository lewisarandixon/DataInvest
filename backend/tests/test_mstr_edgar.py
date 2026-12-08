"""Offline tests for the SEC parsers (no network)."""
from app.mstr.edgar import latest_instant, parse_8k_holdings


def test_latest_instant_picks_latest_point_in_time_value():
    facts = {"facts": {"us-gaap": {"LongTermDebt": {"units": {"USD": [
        {"end": "2026-06-30", "val": 1, "form": "10-Q", "filed": "2026-08-01"},
        {"end": "2026-09-30", "val": 2, "form": "10-Q", "filed": "2026-11-01"},
        {"start": "2026-01-01", "end": "2026-12-31", "val": 99, "form": "10-K"},   # a duration, ignored
        {"end": "2026-12-31", "val": 98, "form": "8-K"},                             # not a periodic report
    ]}}}}}
    assert latest_instant(facts, "LongTermDebt", "USD") == (2.0, "2026-09-30", "10-Q")
    assert latest_instant(facts, "Missing", "USD") is None


def test_parse_8k_holdings_variants():
    assert parse_8k_holdings("<p>As of December 6, 2026, the Company held an aggregate of approximately "
                             "853,000 bitcoins, acquired for ...</p>") == 853_000
    assert parse_8k_holdings("<td>Aggregate BTC Holdings</td><td>$</td><td>853,000</td>") == 853_000
    # the week's purchase (small) is ignored in favour of the holdings figure
    assert parse_8k_holdings("acquired 1,200 bitcoins ... held 853,000 bitcoins") == 853_000
    assert parse_8k_holdings("no numbers here") is None
