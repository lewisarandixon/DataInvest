"""Yahoo Finance via yfinance (unofficial; personal use only). Daily closes, unadjusted index levels."""
from __future__ import annotations

import time

import pandas as pd


def fetch(ticker: str, total_return: bool = False) -> pd.Series:
    """Daily closes. total_return=True uses dividend-adjusted closes (for bond ETFs, where income is most of the return)."""
    import yfinance as yf

    last_err: Exception | None = None
    for attempt in range(4):
        try:
            df = yf.Ticker(ticker).history(period="max", interval="1d", auto_adjust=total_return)
            if df is not None and not df.empty:
                s = df["Close"].copy()
                s.index = pd.DatetimeIndex(s.index).tz_localize(None).normalize()
                return s[s > 0].dropna().rename(ticker)
            last_err = ValueError(f"Yahoo {ticker}: empty response")
        except Exception as e:  # yfinance raises assorted errors on rate limits
            last_err = e
        time.sleep(3 * (attempt + 1))
    raise last_err or ValueError(f"Yahoo {ticker}: failed")
