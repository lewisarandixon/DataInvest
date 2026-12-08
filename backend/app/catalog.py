"""Raw series the pipeline downloads. Derived series are registered in metrics/compute.py."""
from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class Raw:
    id: str
    name: str
    category: str
    subcategory: str
    unit: str
    freq: str
    source: str  # "coinmetrics" | "fred" | "yahoo" | "misc"
    key: tuple  # source-specific lookup
    description: str = ""
    extra: dict = field(default_factory=dict)


CM_ASSETS: dict[str, tuple[str, list[str]]] = {
    # asset: (display name, metrics)
    "btc": ("Bitcoin", ["PriceUSD", "CapMrktCurUSD", "CapMVRVCur", "SplyCur", "IssTotUSD",
                         "FeeTotNtv", "AdrActCnt", "HashRate", "TxCnt",
                         # exchange flows (CoinMetrics-tagged exchange wallets): the free whale-activity inputs
                         "FlowInExNtv", "FlowOutExNtv", "FlowInExUSD", "FlowOutExUSD", "SplyExNtv",
                         "TxTfrCnt", "AdrBalCnt"]),
    "eth": ("Ethereum", ["PriceUSD", "CapMrktCurUSD", "CapMVRVCur", "SplyCur", "FeeTotNtv", "AdrActCnt"]),
    "sol": ("Solana", ["PriceUSD", "CapMrktCurUSD", "CapMrktEstUSD"]),
    "xrp": ("XRP", ["PriceUSD", "CapMrktCurUSD", "CapMrktEstUSD"]),
    "bnb": ("BNB", ["PriceUSD", "CapMrktCurUSD", "CapMrktEstUSD"]),
    "ada": ("Cardano", ["PriceUSD", "CapMrktCurUSD", "CapMrktEstUSD"]),
    "doge": ("Dogecoin", ["PriceUSD", "CapMrktCurUSD", "CapMrktEstUSD"]),
    "trx": ("TRON", ["PriceUSD", "CapMrktCurUSD", "CapMrktEstUSD"]),
    "link": ("Chainlink", ["PriceUSD", "CapMrktCurUSD", "CapMrktEstUSD"]),
    "avax": ("Avalanche", ["PriceUSD", "CapMrktCurUSD", "CapMrktEstUSD"]),
    "ltc": ("Litecoin", ["PriceUSD", "CapMrktCurUSD", "CapMrktEstUSD"]),
    "dot": ("Polkadot", ["PriceUSD", "CapMrktCurUSD", "CapMrktEstUSD"]),
    "xlm": ("Stellar", ["PriceUSD", "CapMrktCurUSD", "CapMrktEstUSD"]),
    "bch": ("Bitcoin Cash", ["PriceUSD", "CapMrktCurUSD", "CapMrktEstUSD"]),
    "xmr": ("Monero", ["PriceUSD", "CapMrktCurUSD", "CapMrktEstUSD"]),
}

CM_METRIC_INFO = {
    "PriceUSD": ("price", "Price", "Price", "USD"),
    "CapMrktCurUSD": ("mcap", "Market Cap", "Market Cap", "USD"),
    "CapMrktEstUSD": ("mcap_est", "Market Cap (CoinMetrics estimate)", "Market Cap", "USD"),
    "CapMVRVCur": ("mvrv", "MVRV Ratio", "Valuation", "ratio"),
    "SplyCur": ("supply", "Circulating Supply", "Supply", "coins"),
    "IssTotUSD": ("issuance_usd", "Daily Issuance (USD)", "Mining", "USD"),
    "FeeTotNtv": ("fees_native", "Total Fees (native)", "Transactions", "coins"),
    "AdrActCnt": ("active_addresses", "Active Addresses", "Addresses", "count"),
    "HashRate": ("hashrate", "Hash Rate", "Mining", "TH/s"),
    "TxCnt": ("tx_count", "Transaction Count", "Transactions", "count"),
    "FlowInExNtv": ("exchange_inflow", "Exchange Inflow (BTC)", "Exchange Flows", "coins"),
    "FlowOutExNtv": ("exchange_outflow", "Exchange Outflow (BTC)", "Exchange Flows", "coins"),
    "FlowInExUSD": ("exchange_inflow_usd", "Exchange Inflow (USD)", "Exchange Flows", "USD"),
    "FlowOutExUSD": ("exchange_outflow_usd", "Exchange Outflow (USD)", "Exchange Flows", "USD"),
    "SplyExNtv": ("exchange_balance", "Exchange Balance (BTC)", "Exchange Flows", "coins"),
    "TxTfrCnt": ("transfer_count", "Transfer Count", "Transactions", "count"),
    "AdrBalCnt": ("funded_addresses", "Addresses with Balance", "Addresses", "count"),
}


def _cm() -> list[Raw]:
    out = []
    for asset, (label, metrics) in CM_ASSETS.items():
        for m in metrics:
            suffix, mname, sub, unit = CM_METRIC_INFO[m]
            cat = "Crypto" if suffix in ("price", "mcap", "mcap_est") else "On-Chain"
            out.append(Raw(f"{asset}.{suffix}", f"{label} {mname}", cat, sub, unit, "D",
                           "coinmetrics", (asset, m)))
    return out


FRED: list[tuple[str, str, str, str, str]] = [
    # id, name, subcategory, unit, freq
    ("WALCL", "Fed Total Assets", "Liquidity", "USD mn", "W"),
    ("WTREGEN", "Treasury General Account (TGA)", "Liquidity", "USD mn", "W"),
    ("RRPONTSYD", "Overnight Reverse Repo (ON RRP)", "Liquidity", "USD bn", "D"),
    ("WRESBAL", "Bank Reserves", "Liquidity", "USD mn", "W"),
    ("M2SL", "M2 Money Supply", "Liquidity", "USD bn", "M"),
    ("DFF", "Effective Fed Funds Rate", "Rates", "%", "D"),
    ("FEDFUNDS", "Fed Funds Rate (monthly)", "Rates", "%", "M"),
    ("DTB3", "3-Month T-Bill", "Rates", "%", "D"),
    ("DGS2", "2-Year Treasury Yield", "Rates", "%", "D"),
    ("DGS10", "10-Year Treasury Yield", "Rates", "%", "D"),
    ("DFII10", "10-Year Real Yield (TIPS)", "Rates", "%", "D"),
    ("T10Y2Y", "10Y-2Y Treasury Spread", "Rates", "%", "D"),
    ("T10Y3M", "10Y-3M Treasury Spread", "Rates", "%", "D"),
    ("MORTGAGE30US", "30-Year Mortgage Rate", "Rates", "%", "W"),
    ("BAA10Y", "Moody's Baa - 10Y Spread", "Credit", "%", "D"),
    ("BAMLH0A0HYM2", "High Yield OAS (ICE BofA)", "Credit", "%", "D"),
    ("BAMLH0A3HYC", "CCC & Lower OAS (ICE BofA)", "Credit", "%", "D"),
    ("NFCI", "Chicago Fed Financial Conditions (NFCI)", "Credit", "index", "W"),
    ("STLFSI4", "St. Louis Fed Financial Stress", "Credit", "index", "W"),
    ("UNRATE", "Unemployment Rate", "Labor", "%", "M"),
    ("UNEMPLOY", "Unemployed Persons", "Labor", "thousands", "M"),
    ("ICSA", "Initial Jobless Claims", "Labor", "count", "W"),
    ("CCSA", "Continued Jobless Claims", "Labor", "count", "W"),
    ("PAYEMS", "Nonfarm Payrolls", "Labor", "thousands", "M"),
    ("JTSJOL", "JOLTS Job Openings", "Labor", "thousands", "M"),
    ("TEMPHELPS", "Temporary Help Employment", "Labor", "thousands", "M"),
    ("SAHMREALTIME", "Sahm Rule (real-time)", "Labor", "pp", "M"),
    ("IURSA", "Insured Unemployment Rate", "Labor", "%", "W"),
    ("LNS13026638", "Permanent Job Losers", "Labor", "thousands", "M"),
    ("CPIAUCSL", "CPI (headline index)", "Inflation", "index", "M"),
    ("CPILFESL", "Core CPI (index)", "Inflation", "index", "M"),
    ("PCEPI", "PCE Price Index", "Inflation", "index", "M"),
    ("PCEPILFE", "Core PCE Price Index", "Inflation", "index", "M"),
    ("GDPC1", "Real GDP", "Growth", "USD bn (2017)", "Q"),
    ("INDPRO", "Industrial Production", "Growth", "index", "M"),
    ("UMCSENT", "Michigan Consumer Sentiment", "Growth", "index", "M"),
    ("USREC", "NBER Recession Indicator", "Growth", "0/1", "M"),
    ("DTWEXBGS", "Broad Dollar Index (Fed)", "Dollar", "index", "D"),
    ("BAMLC0A0CM", "Investment Grade OAS (ICE BofA)", "Credit", "%", "D"),
    # Extra inputs for the ITC-style Bayesian recession-risk model
    ("JTSQUL", "JOLTS Quits", "Labor", "thousands", "M"),
    ("A261RX1Q020SBEA", "Real Gross Domestic Income", "Growth", "USD bn (2017)", "Q"),
    ("IMPGSC1", "Real Imports of Goods & Services", "Growth", "USD bn (2017)", "Q"),
    ("GPDIC1", "Real Gross Private Domestic Investment", "Growth", "USD bn (2017)", "Q"),
    ("W006RC1Q027SBEA", "Federal Government Tax Receipts", "Growth", "USD bn", "Q"),
    ("BUSINV", "Total Business Inventories", "Growth", "USD mn", "M"),
    ("CMRMTSPL", "Real Manufacturing & Trade Sales", "Growth", "USD mn (2017)", "M"),
    ("DCOILWTICO", "WTI Crude Oil", "Commodities", "USD/bbl", "D"),
    # Cowen memo checklist extras (Feb/May/Aug/Sep 2026): layoffs, producer prices, housing, policy uncertainty
    ("JTSLDL", "JOLTS Layoffs & Discharges", "Labor", "thousands", "M"),
    ("PPIFIS", "PPI: Final Demand", "Inflation", "index", "M"),
    ("PPIACO", "PPI: All Commodities", "Inflation", "index", "M"),
    ("CSUSHPINSA", "Case-Shiller US National Home Price Index", "Housing", "index", "M"),
    ("HOUST", "Housing Starts", "Housing", "thousands (SAAR)", "M"),
    ("UNDCONTSA", "Housing Units Under Construction", "Housing", "thousands (SAAR)", "M"),
    ("USEPUINDXD", "Economic Policy Uncertainty Index (US, daily)", "Uncertainty", "index", "D"),
    # --- Full-investor expansion (Dec 2026): global liquidity, rates, labour detail, growth, CPI parts, energy ---
    ("ECBASSETSW", "ECB Total Assets", "Liquidity", "EUR mn", "W"),
    ("JPNASSETS", "Bank of Japan Total Assets", "Liquidity", "100 mn JPY", "M"),
    ("DEXUSEU", "USD per Euro", "Dollar", "USD", "D"),
    ("DEXJPUS", "Japanese Yen per USD", "Dollar", "JPY", "D"),
    ("DGS3MO", "3-Month Treasury Yield", "Rates", "%", "D"),
    ("DGS5", "5-Year Treasury Yield", "Rates", "%", "D"),
    ("DGS30", "30-Year Treasury Yield", "Rates", "%", "D"),
    ("T10YIE", "10-Year Breakeven Inflation", "Rates", "%", "D"),
    ("THREEFYTP10", "10-Year Term Premium (Kim-Wright)", "Rates", "%", "D"),
    ("JTSHIL", "JOLTS Hires", "Labor", "thousands", "M"),
    ("CIVPART", "Labor Force Participation Rate", "Labor", "%", "M"),
    ("LNS12300060", "Prime-Age (25-54) Employment-Population Ratio", "Labor", "%", "M"),
    ("U6RATE", "U-6 Underemployment Rate", "Labor", "%", "M"),
    ("LNS14000012", "Unemployment Rate: 16-19 Years", "Labor", "%", "M"),
    ("UEMPMEAN", "Average Weeks Unemployed", "Labor", "weeks", "M"),
    ("AWHMAN", "Average Weekly Hours: Manufacturing", "Labor", "hours", "M"),
    ("RSAFS", "Retail Sales", "Growth", "USD mn", "M"),
    ("CFNAI", "Chicago Fed National Activity Index", "Growth", "index", "M"),
    ("CFNAIMA3", "Chicago Fed National Activity Index (3-mo avg)", "Growth", "index", "M"),
    ("BOPGSTB", "Trade Balance: Goods & Services", "Growth", "USD mn", "M"),
    ("CP", "Corporate Profits After Tax", "Growth", "USD bn", "Q"),
    ("DRCCLACBS", "Credit Card Delinquency Rate", "Credit", "%", "Q"),
    ("PERMIT", "Building Permits", "Housing", "thousands (SAAR)", "M"),
    ("MSACSR", "Months' Supply of New Houses", "Housing", "months", "M"),
    ("CUSR0000SAH1", "CPI: Shelter", "Inflation", "index", "M"),
    ("CUSR0000SASLE", "CPI: Services less Energy", "Inflation", "index", "M"),
    ("CUSR0000SACL1E", "CPI: Core Goods", "Inflation", "index", "M"),
    ("CPIENGSL", "CPI: Energy", "Inflation", "index", "M"),
    ("CPIUFDSL", "CPI: Food", "Inflation", "index", "M"),
    ("DCOILBRENTEU", "Brent Crude Oil", "Commodities", "USD/bbl", "D"),
    ("DHHNGSP", "Henry Hub Natural Gas", "Commodities", "USD/MMBtu", "D"),
    ("GASREGW", "US Regular Gasoline Price", "Commodities", "USD/gal", "W"),
    # Metals & commodities expansion
    ("WTISPLC", "WTI Crude Oil (monthly average, from 1946)", "Commodities", "USD/bbl", "M"),
    ("GVZCLS", "Gold Volatility Index (GVZ)", "Commodities", "index", "D"),
    ("OVXCLS", "Crude Oil Volatility Index (OVX)", "Commodities", "index", "D"),
    ("DEXUSUK", "US Dollars per British Pound", "FX", "USD", "D"),
    ("DEXCHUS", "Chinese Yuan per US Dollar", "FX", "CNY", "D"),
    ("DEXINUS", "Indian Rupees per US Dollar", "FX", "INR", "D"),
    ("CPITRNSL", "CPI: Transportation", "Inflation", "index", "M"),
]

# State labour data (FRED): unemployment rate and initial claims for every state + DC, for labour breadth.
STATES = ["AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY",
          "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH",
          "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY"]

# Yahoo instruments fetched as total return (dividends / coupons reinvested): bonds pay most of their return as income.
TOTAL_RETURN = {"tlt", "ief", "shy", "hyg", "lqd", "tip"}

YAHOO: list[tuple[str, str, str, str, str]] = [
    # id, ticker, name, subcategory, unit
    ("spx", "^GSPC", "S&P 500", "Indexes", "pts"),
    ("ndx", "^NDX", "Nasdaq-100", "Indexes", "pts"),
    ("nasdaq", "^IXIC", "Nasdaq Composite", "Indexes", "pts"),
    ("dji", "^DJI", "Dow Jones", "Indexes", "pts"),
    ("rut", "^RUT", "Russell 2000", "Indexes", "pts"),
    ("vix", "^VIX", "VIX", "Indexes", "pts"),
    ("rsp", "RSP", "S&P 500 Equal Weight ETF", "ETFs", "USD"),
    ("qqq", "QQQ", "Invesco QQQ", "ETFs", "USD"),
    ("xle", "XLE", "Energy Select Sector SPDR (XLE)", "ETFs", "USD"),
    ("dxy", "DX-Y.NYB", "US Dollar Index (DXY)", "Currencies", "pts"),
    ("gold", "GC=F", "Gold", "Metals", "USD/oz"),
    ("silver", "SI=F", "Silver (front-month futures)", "Metals", "USD/oz"),
    ("copper", "HG=F", "Copper (front-month futures)", "Metals", "USD/lb"),
    ("platinum", "PL=F", "Platinum (front-month futures)", "Metals", "USD/oz"),
    ("mstr", "MSTR", "MicroStrategy", "Stocks", "USD"),
    ("aapl", "AAPL", "Apple", "Stocks", "USD"),
    ("msft", "MSFT", "Microsoft", "Stocks", "USD"),
    ("nvda", "NVDA", "NVIDIA", "Stocks", "USD"),
    ("tsla", "TSLA", "Tesla", "Stocks", "USD"),
    # --- Full-investor expansion (Dec 2026) ---
    ("xlk", "XLK", "Technology (XLK)", "Sectors", "USD"),
    ("xlf", "XLF", "Financials (XLF)", "Sectors", "USD"),
    ("xlv", "XLV", "Health Care (XLV)", "Sectors", "USD"),
    ("xly", "XLY", "Consumer Discretionary (XLY)", "Sectors", "USD"),
    ("xlp", "XLP", "Consumer Staples (XLP)", "Sectors", "USD"),
    ("xli", "XLI", "Industrials (XLI)", "Sectors", "USD"),
    ("xlu", "XLU", "Utilities (XLU)", "Sectors", "USD"),
    ("xlb", "XLB", "Materials (XLB)", "Sectors", "USD"),
    ("xlre", "XLRE", "Real Estate (XLRE)", "Sectors", "USD"),
    ("xlc", "XLC", "Communication Services (XLC)", "Sectors", "USD"),
    ("smh", "SMH", "Semiconductors (SMH)", "Sectors", "USD"),
    ("kre", "KRE", "Regional Banks (KRE)", "Sectors", "USD"),
    ("itb", "ITB", "Home Construction (ITB)", "Sectors", "USD"),
    ("ijr", "IJR", "S&P SmallCap 600 ETF (IJR)", "ETFs", "USD"),
    ("mdy", "MDY", "S&P MidCap 400 ETF (MDY)", "ETFs", "USD"),
    ("ftse", "^FTSE", "FTSE 100 (UK)", "Global Indexes", "pts"),
    ("dax", "^GDAXI", "DAX (Germany)", "Global Indexes", "pts"),
    ("stoxx50", "^STOXX50E", "Euro Stoxx 50", "Global Indexes", "pts"),
    ("nikkei", "^N225", "Nikkei 225 (Japan)", "Global Indexes", "pts"),
    ("hsi", "^HSI", "Hang Seng (Hong Kong)", "Global Indexes", "pts"),
    ("shanghai", "000001.SS", "Shanghai Composite (China)", "Global Indexes", "pts"),
    ("eem", "EEM", "Emerging Markets ETF (EEM)", "Global Indexes", "USD"),
    ("tlt", "TLT", "20+ Year Treasuries (TLT, total return)", "Bonds", "USD"),
    ("ief", "IEF", "7-10 Year Treasuries (IEF, total return)", "Bonds", "USD"),
    ("shy", "SHY", "1-3 Year Treasuries (SHY, total return)", "Bonds", "USD"),
    ("hyg", "HYG", "High Yield Corporate Bonds (HYG, total return)", "Bonds", "USD"),
    ("lqd", "LQD", "Investment Grade Corporate Bonds (LQD, total return)", "Bonds", "USD"),
    ("tip", "TIP", "TIPS (TIP, total return)", "Bonds", "USD"),
    ("palladium", "PA=F", "Palladium (front-month futures)", "Metals", "USD/oz"),
    ("gdx", "GDX", "Gold Miners (GDX)", "Metals", "USD"),
    ("dbc", "DBC", "Commodity Index ETF (DBC)", "Commodities", "USD"),
    ("ura", "URA", "Uranium Miners (URA)", "Commodities", "USD"),
    # Commodity futures (front month, daily from about 2000)
    ("wti", "CL=F", "WTI Crude Oil (front-month futures)", "Commodities", "USD/bbl"),
    ("brent", "BZ=F", "Brent Crude Oil (front-month futures)", "Commodities", "USD/bbl"),
    ("natgas", "NG=F", "Natural Gas (front-month futures)", "Commodities", "USD/MMBtu"),
    ("heatoil", "HO=F", "Heating Oil / Diesel (front-month futures)", "Commodities", "USD/gal"),
    ("rbob", "RB=F", "RBOB Gasoline (front-month futures)", "Commodities", "USD/gal"),
    ("corn", "ZC=F", "Corn (front-month futures)", "Commodities", "USc/bu"),
    ("wheat", "ZW=F", "Wheat (front-month futures)", "Commodities", "USc/bu"),
    ("soybeans", "ZS=F", "Soybeans (front-month futures)", "Commodities", "USc/bu"),
    ("coffee", "KC=F", "Coffee (front-month futures)", "Commodities", "USc/lb"),
    ("sugar", "SB=F", "Sugar (front-month futures)", "Commodities", "USc/lb"),
    ("cocoa", "CC=F", "Cocoa (front-month futures)", "Commodities", "USD/t"),
    ("cotton", "CT=F", "Cotton (front-month futures)", "Commodities", "USc/lb"),
    ("cattle", "LE=F", "Live Cattle (front-month futures)", "Commodities", "USc/lb"),
    ("gsci", "^SPGSCI", "S&P GSCI Commodity Index", "Commodities", "index"),
    ("sil", "SIL", "Silver Miners (SIL)", "Metals", "USD"),
    ("copx", "COPX", "Copper Miners (COPX)", "Metals", "USD"),
    ("eurusd", "EURUSD=X", "EUR/USD", "Currencies", "USD"),
    ("usdjpy", "JPY=X", "USD/JPY", "Currencies", "JPY"),
    ("gbpusd", "GBPUSD=X", "GBP/USD", "Currencies", "USD"),
]


def raw_catalog() -> list[Raw]:
    out = _cm()
    out += [Raw(f"fred.{sid}", name, "Macro", sub, unit, freq, "fred", (sid,)) for sid, name, sub, unit, freq in FRED]
    out += [Raw(f"fred.{st}UR", f"Unemployment Rate: {st}", "Macro", "States", "%", "M", "fred", (f"{st}UR",))
            for st in STATES]
    out += [Raw(f"fred.{st}ICLAIMS", f"Initial Claims: {st}", "Macro", "States", "count", "W", "fred", (f"{st}ICLAIMS",))
            for st in STATES]
    out += [Raw(f"{i}.price", name, "TradFi", sub, unit, "D", "yahoo", (tk,), extra={"ticker": tk, **({"total_return": True} if i in TOTAL_RETURN else {})},
                description=GOLD_NOTE if i == "gold" else LONG_METAL_NOTE.format(tk) if f"{i}.price" in WB_SPLICE else "")
            for i, tk, name, sub, unit in YAHOO]
    out += [
        Raw("crypto.fear_greed", "Crypto Fear & Greed Index", "Crypto", "Sentiment", "0-100", "D", "misc", ("fear_greed",),
            "alternative.me Crypto Fear & Greed Index (from Feb 2018)."),
        Raw("crypto.stablecoin_mcap", "Stablecoin Market Cap", "Crypto", "Market Cap", "USD", "D", "misc", ("stablecoins",),
            "Total USD-pegged stablecoin supply (DefiLlama)."),
    ]
    out += [Raw(f"social.wiki.{slug}", f"Wikipedia Views: {article.replace('_', ' ')}", "Social", "Wikipedia", "views/day",
                "D", "misc", ("wiki", article), "Daily English-Wikipedia page views by humans (Wikimedia API, from Jul 2015).")
            for slug, article in WIKI_ARTICLES.items()]
    out += [Raw(f"social.trends.{slug}", f"Google Trends: {term}", "Social", "Google Trends", "0-100", "M", "trends", (term,),
                "Worldwide monthly Google search interest (100 = peak month), via pytrends; complete months only.")
            for slug, term in TRENDS_TERMS.items()]
    for key, code, name, sector, asset in COT_MARKETS:
        metrics = COT_METRICS + (COT_DISAGG if sector not in COT_FINANCIAL else ())
        out += [Raw(f"cot.{key}.{m}", f"COT {name}: {label}", "Positioning", sector, unit, "W", "cftc", (code, m),
                    COT_NOTE, extra={"market": key, "asset": asset}) for m, label, unit in metrics]
    out += [Raw(f"wb.{slug}", f"{name} (World Bank, monthly)", "Commodities", sub, unit, "M", "worldbank", (col, sheet),
                WB_NOTE) for slug, col, sheet, name, sub, unit in WORLD_BANK]
    out += [Raw(sid, name, "On-Chain", sub, unit, "D", "bgeo", (path, field), desc + BGEO_NOTE)
            for sid, path, field, name, sub, unit, desc in BGEO]
    return out


COT_NOTE = ("CFTC Commitments of Traders, futures only, positions as of Tuesday and published the following Friday. "
            "Net = long minus short contracts, as a % of all open interest.")
COT_FINANCIAL = {"Stock Indices", "Rates", "Currencies", "Crypto", "Volatility"}
COT_MARKETS = [
    # key, CFTC contract market code, name, sector, price series for charts
    ("wti", "067651", "WTI Crude Oil", "Energy", "wti.price"), ("brent", "06765T", "Brent Crude Oil", "Energy", "brent.price"),
    ("natgas", "023651", "Natural Gas", "Energy", "natgas.price"), ("rbob", "111659", "RBOB Gasoline", "Energy", "rbob.price"),
    ("heatoil", "022651", "Heating Oil / Diesel", "Energy", "heatoil.price"),
    ("gold", "088691", "Gold", "Metals", "gold.price"), ("silver", "084691", "Silver", "Metals", "silver.price"),
    ("platinum", "076651", "Platinum", "Metals", "platinum.price"), ("palladium", "075651", "Palladium", "Metals", "palladium.price"),
    ("copper", "085692", "Copper", "Metals", "copper.price"),
    ("corn", "002602", "Corn", "Agriculture", "corn.price"), ("wheat", "001602", "Wheat (SRW)", "Agriculture", "wheat.price"),
    ("soybeans", "005602", "Soybeans", "Agriculture", "soybeans.price"), ("coffee", "083731", "Coffee", "Agriculture", "coffee.price"),
    ("cocoa", "073732", "Cocoa", "Agriculture", "cocoa.price"), ("sugar", "080732", "Sugar", "Agriculture", "sugar.price"),
    ("cotton", "033661", "Cotton", "Agriculture", "cotton.price"), ("cattle", "057642", "Live Cattle", "Agriculture", "cattle.price"),
    ("spx", "13874A", "S&P 500 E-mini", "Stock Indices", "spx.price"), ("ndx", "209742", "Nasdaq-100 E-mini", "Stock Indices", "ndx.price"),
    ("vix", "1170E1", "VIX Futures", "Volatility", "vix.price"),
    ("ust10", "043602", "10-Year Treasury Note", "Rates", "ief.price"), ("ust2", "042601", "2-Year Treasury Note", "Rates", "shy.price"),
    ("dxy", "098662", "US Dollar Index", "Currencies", "dxy.price"), ("eur", "099741", "Euro", "Currencies", "eurusd.price"),
    ("jpy", "097741", "Japanese Yen", "Currencies", "fred.DEXJPUS"), ("gbp", "096742", "British Pound", "Currencies", "gbpusd.price"),
    ("btc", "133741", "Bitcoin (CME)", "Crypto", "btc.price"), ("eth", "146021", "Ether (CME)", "Crypto", "eth.price"),
]
COT_METRICS = (("spec_net_pct", "Speculators net % of OI", "% of OI"), ("comm_net_pct", "Hedgers (commercials) net % of OI", "% of OI"),
               ("oi", "Open interest", "contracts"))
COT_DISAGG = (("mm_net_pct", "Managed money net % of OI", "% of OI"), ("pm_net_pct", "Producers & merchants net % of OI", "% of OI"))

WB_NOTE = ("World Bank Commodity Price Data (the Pink Sheet): monthly average prices in nominal US dollars from 1960, "
           "updated early each month. Licence CC BY 4.0.")
P, I = "Monthly Prices", "Monthly Indices"
WORLD_BANK = [
    # slug, Pink Sheet column header, sheet, name, subcategory, unit
    ("gold", "Gold", P, "Gold", "Metals", "USD/oz"), ("silver", "Silver", P, "Silver", "Metals", "USD/oz"),
    ("platinum", "Platinum", P, "Platinum", "Metals", "USD/oz"), ("copper", "Copper", P, "Copper", "Metals", "USD/t"),
    ("aluminum", "Aluminum", P, "Aluminium", "Metals", "USD/t"), ("nickel", "Nickel", P, "Nickel", "Metals", "USD/t"),
    ("zinc", "Zinc", P, "Zinc", "Metals", "USD/t"), ("iron_ore", "Iron ore, cfr spot", P, "Iron Ore", "Metals", "USD/dmtu"),
    ("brent", "Crude oil, Brent", P, "Brent Crude Oil", "Energy", "USD/bbl"),
    ("natgas_us", "Natural gas, US", P, "US Natural Gas", "Energy", "USD/MMBtu"),
    ("natgas_eu", "Natural gas, Europe", P, "European Natural Gas", "Energy", "USD/MMBtu"),
    ("lng_japan", "Liquefied natural gas, Japan", P, "LNG (Japan)", "Energy", "USD/MMBtu"),
    ("coal", "Coal, Australian", P, "Coal (Australia)", "Energy", "USD/t"),
    ("wheat", "Wheat, US HRW", P, "Wheat (US HRW)", "Agriculture", "USD/t"), ("maize", "Maize", P, "Maize (Corn)", "Agriculture", "USD/t"),
    ("soybeans", "Soybeans", P, "Soybeans", "Agriculture", "USD/t"), ("rice", "Rice, Thai 5%", P, "Rice (Thai 5%)", "Agriculture", "USD/t"),
    ("coffee", "Coffee, Arabica", P, "Coffee (Arabica)", "Agriculture", "USD/kg"), ("cocoa", "Cocoa", P, "Cocoa", "Agriculture", "USD/kg"),
    ("sugar", "Sugar, world", P, "Sugar (world)", "Agriculture", "USD/kg"), ("cotton", "Cotton, A Index", P, "Cotton", "Agriculture", "USD/kg"),
    ("beef", "Beef **", P, "Beef", "Agriculture", "USD/kg"), ("urea", "Urea", P, "Urea (fertiliser)", "Agriculture", "USD/t"),
    ("index.total", "Total Index", I, "Commodity Price Index: All", "Indices", "2010=100"),
    ("index.energy", "Energy", I, "Commodity Price Index: Energy", "Indices", "2010=100"),
    ("index.non_energy", "Non-energy **", I, "Commodity Price Index: Non-Energy", "Indices", "2010=100"),
    ("index.agriculture", "Agriculture **", I, "Commodity Price Index: Agriculture", "Indices", "2010=100"),
    ("index.food", "Food **", I, "Commodity Price Index: Food", "Indices", "2010=100"),
    ("index.fertilizers", "Fertilizers **", I, "Commodity Price Index: Fertilisers", "Indices", "2010=100"),
    ("index.metals", "Metals  & Minerals", I, "Commodity Price Index: Metals & Minerals", "Indices", "2010=100"),
    ("index.base_metals", "Base Metals (ex. iron ore)", I, "Commodity Price Index: Base Metals", "Indices", "2010=100"),
    ("index.precious", "Precious Metals", I, "Commodity Price Index: Precious Metals", "Indices", "2010=100"),
]
# Daily futures spliced onto World Bank monthly history before the futures start: id -> (wb slug, unit factor)
WB_SPLICE = {"silver.price": ("silver", 1.0), "platinum.price": ("platinum", 1.0), "copper.price": ("copper", 1 / 2204.62)}
LONG_METAL_NOTE = ("Daily front-month futures ({}) spliced onto the World Bank monthly average price from 1960 "
                   "(copper converted from $/tonne to $/lb), so long-run ratios and risk have decades of history.")
# Isolated bad prints in futures data are dropped (e.g. platinum 25 Apr 2000 at +55% for one day).
DESPIKE = {"Metals", "Commodities"}

GOLD_NOTE = ("Daily front-month COMEX futures (GC=F) from Aug 2000, spliced onto the monthly average London price "
             "back to 1833 (datasets/gold-prices) so long-run ratios such as S&P/Gold work.")

WIKI_ARTICLES = {
    "bitcoin": "Bitcoin", "ethereum": "Ethereum", "crypto": "Cryptocurrency", "blockchain": "Blockchain",
    "gold": "Gold_as_an_investment", "recession": "Recession", "stock_market_crash": "Stock_market_crash",
    # Influencer attention: the best-known crypto figures (history from 2015 where the article existed)
    "saylor": "Michael_J._Saylor", "vitalik": "Vitalik_Buterin", "satoshi": "Satoshi_Nakamoto",
    "cz": "Changpeng_Zhao", "armstrong": "Brian_Armstrong_(businessman)", "cathie_wood": "Cathie_Wood",
    # Altcoin / speculation attention
    "dogecoin": "Dogecoin", "solana": "Solana_(blockchain_platform)", "xrp": "XRP_Ledger",
    "cardano": "Cardano_(blockchain_platform)", "nft": "Non-fungible_token",
}
INFLUENCER_WIKI = ["saylor", "vitalik", "satoshi", "cz", "armstrong", "cathie_wood"]
ALTCOIN_WIKI = ["dogecoin", "solana", "xrp", "cardano", "nft"]

TRENDS_TERMS = {"bitcoin": "bitcoin", "ethereum": "ethereum", "crypto": "crypto"}

BGEO_NOTE = " Source: bitcoin-data.com free tier (rolling ~4-year window; stored history grows with each daily refresh)."
BGEO = [
    # id, path, json field, name, subcategory, unit, description
    ("btc.bgeo.balanced_price", "balanced-price", "balancedPrice", "Balanced Price (bitcoin-data.com raw)", "Valuation", "USD",
     "As published. Uses a different transferred price from its own terminal price; the app derives btc.balanced_price instead."),
    ("btc.bgeo.terminal_price", "terminal-price", "terminalPrice", "Terminal Price (bitcoin-data.com raw)", "Valuation", "USD",
     "As published: about supply/6M (~3.3x) too low. The app rescales it into btc.terminal_price."),
    ("btc.bgeo.cvdd", "cvdd", "cvdd", "CVDD (bitcoin-data.com raw)", "Valuation", "USD",
     "As published: about supply/6M (~3.3x) too low. The app rescales it into btc.cvdd."),
    ("btc.supply_profit_btc", "supply-profit", "supplyProfitBtc", "Supply in Profit (BTC)", "Supply", "coins",
     "Coins whose price when last moved is below today's price."),
]
