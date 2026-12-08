"""Intraday 'live' quotes, written as a provisional point dated today (UTC) on top of the daily history.

The next full refresh replaces the history (CoinMetrics publishes yesterday's close each morning) and the live
point is re-applied for the new day, so charts and risk scores always include the current price.
"""
from __future__ import annotations

import pandas as pd

from .http import get

# Our asset id -> CoinGecko id
COINGECKO_IDS = {
    "btc": "bitcoin", "eth": "ethereum", "sol": "solana", "xrp": "ripple", "bnb": "binancecoin", "ada": "cardano",
    "doge": "dogecoin", "trx": "tron", "link": "chainlink", "avax": "avalanche-2", "ltc": "litecoin",
    "dot": "polkadot", "xlm": "stellar", "bch": "bitcoin-cash", "xmr": "monero",
}


def crypto_quotes() -> dict[str, dict[str, float]]:
    """{asset: {"price": usd, "mcap": usd}} from CoinGecko's free simple-price endpoint (one request)."""
    r = get("https://api.coingecko.com/api/v3/simple/price", params={
        "ids": ",".join(COINGECKO_IDS.values()), "vs_currencies": "usd", "include_market_cap": "true"}, retries=2)
    r.raise_for_status()
    data = r.json()
    out = {}
    for asset, cg in COINGECKO_IDS.items():
        d = data.get(cg) or {}
        if d.get("usd"):
            out[asset] = {"price": float(d["usd"]), "mcap": float(d.get("usd_market_cap") or 0)}
    return out


def crypto_global() -> dict[str, float]:
    """Whole-market totals from CoinGecko's free /global endpoint: total market cap (USD) and each large coin's
    share of it (%), the same basis as TradingView's TOTAL and BTC.D."""
    r = get("https://api.coingecko.com/api/v3/global", retries=2)
    r.raise_for_status()
    d = r.json()["data"]
    pct = d.get("market_cap_percentage") or {}
    return {"total_mcap": float(d["total_market_cap"]["usd"]), "btc_pct": float(pct.get("btc", 0)),
            "eth_pct": float(pct.get("eth", 0))}


def yahoo_quotes(tickers: dict[str, str]) -> dict[str, float]:
    """{our id: last price} for Yahoo tickers (intraday during market hours)."""
    import yfinance as yf

    out = {}
    for sid, tk in tickers.items():
        try:
            p = yf.Ticker(tk).fast_info.get("last_price")
            if p and p > 0:
                out[sid] = float(p)
        except Exception:  # noqa: BLE001 - one bad ticker must not stop the rest
            continue
    return out


def today_utc() -> str:
    return pd.Timestamp.now(tz="UTC").strftime("%Y-%m-%d")
