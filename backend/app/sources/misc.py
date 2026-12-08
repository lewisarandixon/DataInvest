"""Small free sources: Crypto Fear & Greed (alternative.me), DefiLlama stablecoins."""
from __future__ import annotations

import pandas as pd

from .http import get


def fear_greed() -> pd.Series:
    r = get("https://api.alternative.me/fng/", params={"limit": 0, "format": "json"})
    r.raise_for_status()
    data = r.json()["data"]
    s = pd.Series(
        [float(d["value"]) for d in data],
        index=pd.to_datetime([int(d["timestamp"]) for d in data], unit="s").normalize(),
    )
    return s.sort_index()


def stablecoin_mcap() -> pd.Series:
    """Total stablecoin circulating supply in USD (DefiLlama, from late 2017)."""
    r = get("https://stablecoins.llama.fi/stablecoincharts/all")
    r.raise_for_status()
    rows = r.json()
    s = pd.Series(
        [float(x.get("totalCirculatingUSD", {}).get("peggedUSD", 0) or 0) for x in rows],
        index=pd.to_datetime([int(x["date"]) for x in rows], unit="s").normalize(),
    )
    return s[s > 0].sort_index()


# ---------------------------------------------------------------------------------------------
# Whole-market history: CoinMarketCap's website chart endpoint (undocumented, no key; personal use only,
# approved by the user Dec 2026). Daily total market cap and BTC/ETH dominance from 28 Apr 2013.
# ---------------------------------------------------------------------------------------------
CMC_URL = "https://api.coinmarketcap.com/data-api/v3/global-metrics/quotes/historical"


def cmc_global_history(start: str = "2013-04-28") -> pd.DataFrame:
    """Columns total_mcap (USD), btc_pct, eth_pct; one row per UTC day. Fetched in 2000-day chunks (limit 2200)."""
    t0 = int(pd.Timestamp(start, tz="UTC").timestamp())
    end = int(pd.Timestamp.now(tz="UTC").timestamp())
    rows = []
    while t0 < end:
        t1 = min(t0 + 2000 * 86400, end)
        r = get(CMC_URL, params={"format": "chart", "interval": "1d", "timeStart": t0, "timeEnd": t1})
        r.raise_for_status()
        body = r.json()
        if not body.get("data"):
            raise ValueError(f"CoinMarketCap: {body.get('status', {}).get('error_message', 'no data')}")
        for q in body["data"]["quotes"]:
            usd = q["quote"][0]
            rows.append((q["timestamp"][:10], float(usd["totalMarketCap"]), float(q["btcDominance"]),
                         float(q["ethDominance"])))
        t0 = t1
    df = pd.DataFrame(rows, columns=["date", "total_mcap", "btc_pct", "eth_pct"]).drop_duplicates("date", keep="last")
    df.index = pd.to_datetime(df.pop("date"))
    return df.sort_index()


# ---------------------------------------------------------------------------------------------
# Social: Wikipedia page views (Wikimedia REST API, free, no key; human traffic from Jul 2015)
# ---------------------------------------------------------------------------------------------
def wikipedia_views(article: str, start: str = "20150701") -> pd.Series:
    end = pd.Timestamp.now(tz="UTC").strftime("%Y%m%d")
    url = (f"https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user/"
           f"{article}/daily/{start}/{end}")
    r = get(url)
    r.raise_for_status()
    items = r.json().get("items", [])
    s = pd.Series([float(i["views"]) for i in items],
                  index=pd.to_datetime([i["timestamp"][:8] for i in items], format="%Y%m%d"))
    return s.sort_index()


# ---------------------------------------------------------------------------------------------
# Long-run gold: monthly average price since 1833 (datasets/gold-prices: World Bank / Bundesbank)
# ---------------------------------------------------------------------------------------------
def gold_monthly_long() -> pd.Series:
    r = get("https://raw.githubusercontent.com/datasets/gold-prices/main/data/monthly.csv")
    r.raise_for_status()
    rows = [ln.split(",") for ln in r.text.strip().splitlines()[1:]]
    s = pd.Series([float(v) for _, v in rows], index=pd.to_datetime([d for d, _ in rows], format="%Y-%m"))
    return s.sort_index()


def splice(long_monthly: pd.Series, daily: pd.Series) -> pd.Series:
    """Monthly history before the daily series starts, daily after (no overlap, no rescaling)."""
    if daily.empty:
        return long_monthly
    return pd.concat([long_monthly[long_monthly.index < daily.index[0]], daily]).sort_index()


# ---------------------------------------------------------------------------------------------
# bitcoin-data.com (BGeometrics) free tier: rolling ~4 years, 10 req/hour, 15 req/day.
# ---------------------------------------------------------------------------------------------
def bgeometrics(path: str, field: str) -> pd.Series:
    r = get(f"https://bitcoin-data.com/v1/{path}", retries=1)
    if r.status_code != 200:
        raise ValueError(f"bitcoin-data.com {path}: HTTP {r.status_code} {r.text[:200]}")
    rows = [x for x in r.json() if x.get(field) is not None]
    s = pd.Series([float(x[field]) for x in rows], index=pd.to_datetime([x["d"] for x in rows]))
    return s.sort_index()


# ---------------------------------------------------------------------------------------------
# Social: Google Trends (unofficial, via pytrends). Monthly interest since 2004, 0-100 (100 = peak month).
# ---------------------------------------------------------------------------------------------
def google_trends(term: str) -> pd.Series:
    from pytrends.request import TrendReq

    p = TrendReq(hl="en-US", tz=0, timeout=(10, 30))
    p.build_payload([term], timeframe="all")
    df = p.interest_over_time()
    if df is None or df.empty:
        raise ValueError(f"Google Trends '{term}': empty")
    if "isPartial" in df:  # the running month is scaled from a few days of data and swings wildly
        df = df[~df["isPartial"].astype(bool)]
    s = df[term].astype(float)
    s.index = pd.DatetimeIndex(s.index)
    return s.sort_index()


# ---------------------------------------------------------------------------------------------
# World Bank Commodity Price Data ("Pink Sheet"): monthly average prices and indices from 1960, CC BY 4.0.
# The workbook URL changes every month, so it is scraped from the commodity-markets page.
# ---------------------------------------------------------------------------------------------
_PINK: dict[str, pd.DataFrame] = {}


def _pink_sheet(sheet: str) -> pd.DataFrame:
    if "book" not in _PINK:
        import io
        import re
        page = get("https://www.worldbank.org/en/research/commodity-markets")
        page.raise_for_status()
        links = re.findall(r'https?://[^"\s]*CMO-Historical-Data-Monthly\.xlsx', page.text)
        if not links:
            raise ValueError("World Bank Pink Sheet link not found")
        r = get(links[0])
        r.raise_for_status()
        _PINK["book"] = pd.read_excel(io.BytesIO(r.content), sheet_name=None, header=None)
    return _PINK["book"][sheet]


def pink_sheet(column: str, sheet: str = "Monthly Prices") -> pd.Series:
    """One column of the Pink Sheet by its header text (prices: row 5; indices: header rows 6-9)."""
    df = _pink_sheet(sheet)
    dates = df[0].astype(str)
    body = dates.str.match(r"^\d{4}M\d{2}$")
    head = df[~body].iloc[4:]
    col = None
    for j in range(1, df.shape[1]):
        names = [str(v).strip() for v in head[j] if isinstance(v, str)]
        if column in names:
            col = j
            break
    if col is None:
        raise ValueError(f"Pink Sheet column not found: {column}")
    vals = pd.to_numeric(df.loc[body, col], errors="coerce")
    idx = pd.to_datetime(dates[body].str.replace("M", "-"), format="%Y-%m")
    return pd.Series(vals.values, index=idx).dropna().sort_index()


def drop_spikes(s: pd.Series, tol: float = 0.35) -> pd.Series:
    """Drop isolated bad prints: points more than `tol` away from the centred 11-point median."""
    if len(s) < 20:
        return s
    med = s.rolling(11, center=True, min_periods=5).median()
    ratio = s / med
    return s[~((ratio > 1 + tol) | (ratio < 1 - tol))]


# ---------------------------------------------------------------------------------------------
# CFTC Commitments of Traders (publicreporting.cftc.gov, Socrata, no key). Weekly, as of Tuesday, released Friday.
#   legacy futures-only (6dca-aqww): non-commercial (speculators) and commercial (hedgers), from 1986
#   disaggregated futures-only (72hh-3qpy): managed money and producer/merchant, commodities only, from 2006
# ---------------------------------------------------------------------------------------------
_COT: dict[tuple[str, str], pd.DataFrame] = {}
COT_DATASETS = {"legacy": "6dca-aqww", "disagg": "72hh-3qpy"}


def _cot_frame(code: str, kind: str) -> pd.DataFrame:
    if (code, kind) not in _COT:
        url = (f"https://publicreporting.cftc.gov/resource/{COT_DATASETS[kind]}.json"
               f"?$where=cftc_contract_market_code='{code}'&$order=report_date_as_yyyy_mm_dd&$limit=50000")
        r = get(url)
        r.raise_for_status()
        df = pd.DataFrame(r.json())
        if df.empty:
            raise ValueError(f"CFTC {kind} {code}: no rows")
        df.index = pd.to_datetime(df["report_date_as_yyyy_mm_dd"].str[:10])
        df = df[~df.index.duplicated(keep="last")].sort_index()
        _COT[(code, kind)] = df
    return _COT[(code, kind)]


def cot_series(code: str, metric: str) -> pd.Series:
    """Net positioning as % of open interest, or open interest itself."""
    kind = "disagg" if metric in ("mm_net_pct", "pm_net_pct") else "legacy"
    df = _cot_frame(code, kind)
    num = lambda c: pd.to_numeric(df[c], errors="coerce")  # noqa: E731
    oi = num("open_interest_all")
    if metric == "oi":
        return oi.dropna()
    pairs = {"spec_net_pct": ("noncomm_positions_long_all", "noncomm_positions_short_all"),
             "comm_net_pct": ("comm_positions_long_all", "comm_positions_short_all"),
             "mm_net_pct": ("m_money_positions_long_all", "m_money_positions_short_all"),
             "pm_net_pct": ("prod_merc_positions_long", "prod_merc_positions_short")}
    lo, sh = pairs[metric]
    return ((num(lo) - num(sh)) / oi * 100).replace([float("inf"), float("-inf")], pd.NA).dropna().astype(float)
