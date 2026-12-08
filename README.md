# CycleScope: personal market-cycle analytics

A personal, data-driven dashboard inspired by Benjamin Cowen's methodology (Into The Cryptoverse). It covers:

- risk metrics for crypto, stocks and metals:
  - BTC price, on-chain, social and summary risk
  - trend risk for 30+ assets
- macro models: liquidity risk, a Bayesian recession-risk model, Cowen's business-cycle model
- quantile and log regression, on-chain valuation (realized, balanced and terminal price, MVRV, Puell)
- social attention: Wikipedia, Google Trends, an Influencer Attention Index (crypto figures, altcoins, optional YouTube)
- whale metrics: exchange inflows, outflows and reserves, scored with ITC's whale-watching method
- cross-asset ratios, including S&P 500/Gold back to 1928
- seasonality and event studies
- tools:
  - DCA simulator
  - exit-strategy planner
  - portfolio risk
  - MPT optimiser
  - formula workbench
  - alerts

Research notes live in [research/](research/README.md).

## Run it

```bat
start.bat        :: serves the app at http://127.0.0.1:8000 (downloads data on first run)
update.bat       :: optional manual full refresh (the server already refreshes itself)
```

**Keeping data live.** While the server runs, it refreshes on its own:

| What | How often | Notes |
|---|---|---|
| Live quotes + recompute + alerts | every 15 min | CoinGecko (crypto, 24/7) and Yahoo (stocks, indices and metals during US hours). Today's price is written as a provisional point, so every chart and risk score includes it. |
| Full history download | every 6 h | Also runs immediately if the last one is older than that |

You can change these with environment variables:
- `CYCLESCOPE_LIVE_MINUTES`
- `CYCLESCOPE_FULL_HOURS`
- `CYCLESCOPE_AUTO_REFRESH=0` turns auto-refresh off.

The Data page shows when each source last updated. It also has "Update live prices" and "Full refresh" buttons. If you want fresh data without the app open, schedule `update.bat` in Windows Task Scheduler.

**API keys: none are needed.** Every source is free and keyless. Optional upgrades:
- `FRED_API_KEY`: uses the official FRED API instead of the public CSV. Free from fred.stlouisfed.org; more robust, same data.
- **bitcoin-data.com paid plan:** the free tier only serves the last ~4 years of balanced price, terminal price, CVDD and supply in profit, at 15 calls a day. The app stores each day's download, so history grows over time; a paid key would backfill to 2010.
- **YouTube Data API key (free):** paste it on the Data page under "Optional API keys". The app then records daily subscriber and view totals for the crypto channels listed there. YouTube has no history API, so data builds up from that day; view growth joins the Influencer Attention Index after 90 days. Keys are stored in `data/settings.json`, or set `YOUTUBE_API_KEY` / `FRED_API_KEY` as environment variables.
- **Whale transaction counts (transfers over $1M):** these need a paid key (Glassnode, CryptoQuant or Blockchair). The free whale metrics use CoinMetrics exchange flows instead.

To develop the frontend with hot reload, run these in two terminals:

```bat
cd backend  && ..\.venv\Scripts\python -m uvicorn app.api:app --port 8000
cd frontend && npm run dev     :: http://localhost:5173 (proxies /api to :8000)
```

After changing frontend code, run `npm run build` in `frontend/` so `start.bat` serves the new build.

## Architecture

```
backend/app/
  sources/      coinmetrics, fred, yahoo, misc (Fear & Greed, DefiLlama, Wikipedia, gold-1833,
                bitcoin-data.com, Google Trends), live (CoinGecko + Yahoo intraday quotes)
  catalog.py    every raw series downloaded (ids, names, units)
  ingest.py     download -> SQLite (data/investing.db); apply_live() overlays today's quotes
  metrics/      regression.py (Cowen quantile model), risk.py (envelopes, corridor, trend risk),
                macro.py (liquidity, business cycle), recession.py (Bayesian recession model)
  compute.py    all derived series (risk scores, realized price, MVRV-Z, social risk, recession risk, ...)
  alerts.py     threshold alerts, evaluated after every refresh
  settings.py   optional API keys + YouTube channel list (data/settings.json)
  update.py     full_refresh() / live_refresh()
  api.py        FastAPI + background scheduler: /api/series, /api/ratio, /api/catalog, /api/status,
                /api/refresh?kind=full|live, /api/alerts, /api/settings
frontend/src/
  components/   EChart (zoom, settings, per-chart key), ChartCard (range presets, axis settings, CSV/PNG,
                full screen), ComparePicker (overlay any series), ExplainerPanel, ApiKeysPanel, LiveStatus
  charts/       SeriesChart, StackedChart, RiskColored, RiskHistory, QuantileFan, YtdRoi, EventRoi,
                RatioChart, AssetPrice; registry.tsx lists every chart page; explainers.tsx holds the
                what / how / formula / how-to-read text shown under each chart
  pages/        Dashboard, ChartsPage, DcaPage, ExitPage, PortfolioPage, MptPage, WorkbenchPage,
                AlertsPage, DataPage
  lib/          chartKit (ECharts builders), glossary (definitions in chart keys), formula (workbench engine)
```

**Adding a series:**
1. Add a row to `catalog.py`. For a derived series, add a `w.put(...)` call in `compute.py`.
2. Run `update.bat`.
3. Add a chart entry in `frontend/src/charts/registry.tsx`. Most charts are just a `SeriesChart` config.

Alternatively, build it without code in the Workbench.

## Data sources (all free)

| Data | Source | Notes |
|---|---|---|
| Crypto daily prices, market caps, on-chain | CoinMetrics Community API | Daily close published the next morning. Realized cap is derived as mcap / MVRV. The free tier no longer serves SOL/TRX/AVAX market-cap history. |
| Live crypto prices | CoinGecko simple-price | One call every 15 min |
| Macro, rates, liquidity, labour, credit, GDP | FRED | Public CSV. Set `FRED_API_KEY` to use the official API |
| Indexes, metals, DXY, stocks | Yahoo Finance via yfinance | Unofficial, personal use only |
| Gold before Aug 2000 | datasets/gold-prices (World Bank / Bundesbank) | Monthly average since 1833, spliced onto daily COMEX futures |
| Balanced/terminal price, CVDD, supply in profit | bitcoin-data.com | Free tier: rolling 4 years, 15 calls a day. History accumulates locally |
| Social attention | Wikimedia page views; Google Trends (pytrends) | Wikipedia from Jul 2015 (coins, crypto figures, altcoins, macro terms); Trends monthly from 2004 |
| Exchange flows (whales) | CoinMetrics Community API | BTC exchange inflow, outflow and balance since 2011 |
| YouTube channel stats | YouTube Data API v3 | Optional free key; history accumulates from the day it is added |
| Fear & Greed / stablecoins | alternative.me / DefiLlama | — |

## Methodology notes

- **Summary Risk** = mean of Price, On-Chain and Social Risk (ITC's definition).
  - Each component is carried forward up to 3 days, so a source publishing a day later doesn't drop out of today's reading.
  - Past tops score 0.70–1.00 and bottoms 0.03–0.09.
- **Price Risk:** the log-position within Cowen's 1–99% quantile band, the Cowen Corridor, the 50W and 20W SMA extension (scored inside decaying envelopes fitted to cycle tops and bottoms), and the 90-day Fear & Greed average.
- **On-Chain Risk:** envelope scores for MVRV, MVRV-Z and Puell. Fees and terminal-price risk have weight 0; terminal price only has ~4 years of free data.
- **Social Risk:**
  - Expanding (look-ahead-free) percentile of attention relative to its own baseline: ln(30-day views ÷ 2-year median) for Wikipedia, ln(month ÷ 24-month median) for Google Trends, each for Bitcoin, Ethereum and Cryptocurrency.
  - Raw levels aren't used because Wikipedia traffic has declined for years.
  - Retail attention barely returned at the 2025 top, so social risk peaked at only ~0.66 then.
- **Influencer Attention Index:** the same surge percentile applied to Wikipedia views of Michael Saylor, Vitalik Buterin, Satoshi Nakamoto, CZ, Brian Armstrong and Cathie Wood, averaged; plus YouTube view growth once there are 90 days of it. **Altcoin Speculation Attention** does the same for Dogecoin, Solana, XRP, Cardano and NFTs. Both are Social Risk components.
- **Whale Activity / Selling Pressure** (ITC whale-watching recipe):
  - Each input is percentile-ranked within trailing 4-, 6- and 8-year windows, the median of the three taken, and smoothed as 0.1 × new + 0.9 × previous.
  - Activity inputs: gross USD exchange flow ÷ market cap, gross BTC flow ÷ exchange reserves, 7-day inflow and 7-day outflow.
  - Selling Pressure inputs: 30-day net flow ÷ reserves, 30-day change in reserves, and the inflow/outflow ratio.
- **Recession Risk** follows ITC's documented Bayesian method on 15 FRED series:
  - Normal distributions are fitted to recession and expansion months, and a two-state filter uses regime persistence.
  - Category weights are 1, except interest rates at 0.2.
  - In-sample: it averages 0.46 during NBER recessions and 0.08 in expansions.
- **Liquidity Risk** follows ITC's method:
  1. Take the Fed funds rate, the 2Y yield, DXY, and the MoM change in the Fed balance sheet and M2.
  2. Combine them with PCA.
  3. Smooth over 6 months and convert to a percentile since 2003.
- **Trend Risk** (any asset) is a look-ahead-free expanding percentile of ln(price / 200-week SMA).
- **Look-ahead bias:** the envelopes and the recession distributions are fitted on completed history, so back-tests use hindsight. Cycle anchor dates are in `backend/app/config.py`.
- **Validation against Cowen's published figures:**
  - Quantile levels match his memo exactly ($72.1K / $127.1K / $213K on 30 Oct 2026).
  - Realized price is about $54K on 30 Oct.
  - Liquidity risk for Nov 2026 is 0.865, versus ITC's 0.892.

Not financial advice. Risk models are approximations, not ITC's proprietary metric.

## Strategy (MSTR) vs Bitcoin module

Page: **Tools → MSTR vs Bitcoin** (`/tools/mstr`). Code: `backend/app/mstr/`. Information only, not buy or sell signals.

### Definitions (Strategy's own, as on strategy.com)

| Metric | Formula |
|---|---|
| BTC reserve | BTC held × BTC price |
| Net reserve | BTC reserve + USD reserve + USD cash − debt − preferred notional |
| NAV per share | Net reserve ÷ diluted shares |
| Equity mNAV | Market cap ÷ net reserve (market cap = MSTR price × diluted shares) |
| Enterprise value | Market cap + debt + preferred − USD cash − USD reserve |
| Enterprise mNAV | EV ÷ BTC reserve |
| Fair MSTR price | mNAV × (BTC held × P + USD reserve + USD cash − debt − preferred) ÷ diluted shares |
| Implied BTC | BTC price at which today's MSTR price equals NAV per share (mNAV 1) |
| NAV leverage | BTC reserve ÷ net reserve: % move in NAV per share for a 1% BTC move |
| Breakeven BTC | (debt + preferred − USD reserve − USD cash) ÷ BTC held: net reserve is zero below it |

* Diluted shares = basic + options + RSUs. Convertible notes are counted once, as debt, so their conversion
  shares are excluded.
* The SEC cash figure already includes the USD reserve. The default inputs put it all in `usd_cash` with
  `usd_reserve` = 0. If you enter the reserve separately, set `usd_cash` to cash **excluding** the reserve.
* Equity mNAV and fair prices are shown as n/a when net reserve ≤ 0. Enterprise mNAV is still defined there.

### Inputs

* **Settings:** `backend/app/mstr/settings.json` holds the mNAV scenarios, grid range, ladder defaults, FX fee
  (0.15%), staleness limits and the SEC CIK.
* **Inputs:** `data/mstr_inputs.json` holds every balance-sheet input with its value, source and as_of date,
  plus a manual override. It is created from `backend/app/mstr/inputs.default.json` on first use, and the
  override wins while it is set.
* **Prices,** each with its own timestamp:
  * BTC: Coinbase spot, then CoinGecko, then the last daily close;
  * MSTR: Yahoo 1-minute bars, then the last daily close;
  * GBP/USD: Yahoo, then the last daily close, then FRED DEXUSUK.

  The page warns when BTC is live but MSTR is an older close.
* **Data sources:**
  * strategy.com blocks automated requests (HTTP 403), so it is not fetched. Use it to check figures by eye.
  * SEC XBRL (quarterly) gives BTC held, debt (carrying amount), preferred liquidation preference and cash.
  * Diluted shares are not in XBRL; enter them from strategy.com/shares.
  * The weekly holdings 8-K is read only once you set an SEC contact (name and email) on the Data page. The
    SEC requires one for its filing archive.

### Weekly routine (Monday evening, after Strategy's 8-K)

1. Double-click `update_mstr.bat`, or click **Update from SEC** on the page. This updates BTC held from the
   8-K (if a contact is set) and the quarterly figures.
2. On strategy.com, check BTC held, the share count, debt, preferred notional and the USD reserve. Enter an
   override for anything newer than the SEC figure, with its source and date.
3. Check that the page's data-health table shows no red rows.

### History and tracking series (Phase 2)

The pipeline step `app/mstr/compute.py` runs with every refresh. It writes these series, which also appear in
"Compare with" and the Workspace:

| Series | Meaning |
|---|---|
| `mstr.mnav.equity`, `mstr.mnav.enterprise` | Daily equity and enterprise mNAV |
| `mstr.premium_pct` | Premium (+) or discount (−) to NAV, % |
| `mstr.nav_ps`, `mstr.implied_btc`, `mstr.leverage` | NAV per share, BTC price implied at mNAV 1, NAV leverage |
| `mstr.sats_per_share`, `mstr.net_sats_per_share` | BTC per share, and BTC per share after debt and preferred (sats) |
| `mstr.beta.{30,90,180}d`, `mstr.corr.{30,90,180}d` | Rolling beta and correlation of daily log returns, since Aug 2020 |
| `mstr.gap_days` | Days from the nearest real BTC-holdings figure |

How the history is built:
* **Known points per input,** where a later source wins on the same date:
  1. SEC XBRL figures, cached in `data/mstr_sec_facts.json`;
  2. weekly 8-K holdings, in `data/mstr_8k_holdings.json` (needs the SEC contact);
  3. snapshots of your inputs, recorded in `data/mstr_history.csv` each time they are updated or overridden.
* **Between points,** values are interpolated in a straight line over time.
* **Shares** are quarterly weighted-average basic shares placed mid-quarter. Filings from before Aug 2024 are
  multiplied by 10 for the stock split.
* **Preferred before Dec 2025** is the carrying amount scaled to the liquidation preference, and is flagged as
  estimated.
* **Estimated stretches:** days more than `history.estimated_gap_days` (10) from a real holdings figure are
  shaded grey on the charts. Before 2026 the SEC data only has year-end holdings, so set the SEC contact to
  backfill weekly 8-K holdings.
* **Equity mNAV is unstable when net reserve is near zero,** as in early 2023, so its chart uses a log scale.

### Trend and early signals (Phase 3)

`app/mstr/signals.py` holds the maths, which is pure and tested in `tests/test_mstr_signals.py`.
`GET /api/mstr/signals` serves it, and the page shows it in the "Trend and early signals" section. Every
threshold is in `app/mstr/settings.json` under `signals`. All of it is descriptive: none of it is a buy or sell
signal.

| Reading | How it is calculated |
|---|---|
| Direction, rate of change, running since | % change (absolute change for beta, correlation and z-score) over 5/20/60 trading days. A move smaller than the `flat` threshold counts as flat. "Running since" is when the current direction began. |
| mNAV z-score (1y), series `mstr.mnav.z1y` | (equity mNAV − its 365-day mean) ÷ its 365-day standard deviation |
| Divergence | Flagged when BTC and mNAV move in opposite directions by ≥ 5% each over 20 days |
| Regime | BTC above or below its 350-day (50-week) average, combined with the mNAV band (`mnav_bands`) and its 20-day direction. Premium ranges (10th, 50th and 90th percentiles) are measured separately for uptrends and downtrends, leaving out days with leverage above `regime_max_leverage`. |
| Funding runway | USD cash plus reserve ÷ (yearly interest + preferred dividends). The obligations are inputs (`annual_interest`, `annual_pref_dividends`) taken from the latest quarter × 4 in the SEC filings. |
| Dilution pace | Change in shares, BTC held and BTC per share over 4/13/26 weeks |
| Beta drift | The 180-day average of the 90-day beta, and its direction |
| What happened next | MSTR's forward 30/90/180-day returns after past days in the current band and state, compared with all days in the same period. Shows the sample size and the number of separate episodes. |

The "What would MSTR be if Bitcoin hits…?" table uses the premium range for the current regime by default. You
can switch it to uptrend, downtrend, or the past year's low and high.

Limitations:
* The premium history covers about one cycle, since 2023.
* Daily inputs are interpolated between filings, so short dilution windows are approximate.
* The Q4 runway is missing from the history because the 10-K reports full-year figures, not the quarter.

### Dashboard and data health (Phase 4)

`/tools/mstr` is one page. A sticky bar at the top links to each section: Summary · Key levels · Calculator ·
Ladder · Trendline · Signals · History · Data health. The Data health link carries a badge: red with the number
of red flags, amber for warnings only, green when there are none.

* **Summary.** Seven main tiles: BTC, MSTR, equity mNAV, enterprise mNAV, NAV per share, implied BTC and reserve
  runway. A second row adds leverage, net reserve, breakeven BTC and GBP/USD.
  * Price tiles say whether each price is **live** or the **last close**.
  * Every tile has a ⓘ tooltip: a plain-English meaning (`frontend/src/lib/mstrTips.ts`) and the exact formula
    (`service.DEFINITIONS`).
  * The definitions used are listed under the tiles, because other sites define mNAV differently.
* **Data health** (`app/mstr/datahealth.py`; the flag logic is tested in `tests/test_mstr_datahealth.py`) shows:
  * **Red flags:** an input that is missing or stale, a price unavailable from every source, or a key daily
    series that is out of date.
  * **Amber flags:** recent fetch failures, or an optional source that is stale.
  * **Balance-sheet inputs:** each with its value, status, source and as-of date, plus a manual override.
  * **The three price feeds,** each with its source and time.
  * **Feeds, files and derived series:** daily closes, on-chain levels, the MSTR history series, the SEC
    company-facts cache, the last SEC update run, weekly 8-K holdings, and the recorded input history.
  * **Fetch failures** from the last `health.failure_log_days` days, read from the ingest log in
    `data/investing.db`.
* **Age limits** are set in `settings.json`: `staleness.max_age_days` for inputs, and
  `health.series_max_age_days` for daily series.
* **Reserve runway** on the summary row is `metrics.runway_years` = (USD reserve + USD cash) ÷
  (`annual_interest` + `annual_pref_dividends`).

### Debugging checklist: checking every number by hand

Do this after the weekly update, or whenever a number looks wrong. The commands run from `backend/` with
`..\.venv\Scripts\python -m app.mstr.cli …`.

**1. Prices.**
* Run `cli snapshot`. The first three lines show each price's value, status (live / last close / stale), time
  and source.
* **BTC:** compare with coinbase.com/price/bitcoin. It should be within about 0.2%. If the status is not
  `live`, Coinbase and CoinGecko both failed and a daily close is being used; the fetch-failures table says why.
* **MSTR:** compare with the Nasdaq quote. Outside 14:30–21:00 UK time (US market hours) it should say
  `last close` and match the previous close. A weekend BTC move is not reflected in MSTR until Monday's open.
* **GBP/USD:** compare with your broker's rate. Small differences are normal; the FX fee is applied separately.

**2. Inputs, against strategy.com.**
* Run `cli inputs`, or open Data health. Each figure should match:

  | Input | Where to find it on strategy.com | Notes |
  |---|---|---|
  | `btc_held` | Bitcoin holdings | Or "BTC Holdings" in the latest 8-K |
  | `diluted_shares` | /shares, "Assumed Diluted Shares Outstanding" (basic + options + RSUs) | Not "fully diluted", which also counts convert shares. Converts are already in debt. |
  | `debt` | Debt notional | Total of the convertible notes and any loans, at face value |
  | `preferred` | Preferred notional | Total liquidation preference of STRK, STRF, STRD, STRC and so on |
  | `usd_reserve` + `usd_cash` | USD reserve and cash | If strategy.com shows the reserve inside cash, put the total in `usd_cash` and 0 in `usd_reserve`, so it is not counted twice |

* Fix anything wrong with `cli set <key> <value> --source "strategy.com" --as-of YYYY-MM-DD`, or the
  Override button. Then `cli inputs` should show `[override]`.

**3. Recompute the valuation by hand.** Use the numbers `cli inputs` printed and the BTC (P) and MSTR prices.

| Step | Formula |
|---|---|
| a | BTC reserve = btc_held × P |
| b | Net reserve = a + usd_reserve + usd_cash − debt − preferred |
| c | NAV per share = b ÷ diluted_shares |
| d | Equity mNAV = MSTR ÷ c (the same as market cap ÷ net reserve) |
| e | Enterprise mNAV = (MSTR × diluted_shares + debt + preferred − usd_cash − usd_reserve) ÷ a |
| f | Implied BTC = (MSTR × diluted_shares − usd_reserve − usd_cash + debt + preferred) ÷ btc_held |
| g | Leverage = a ÷ b |
| h | Breakeven BTC = (debt + preferred − usd_reserve − usd_cash) ÷ btc_held |
| i | Runway = (usd_reserve + usd_cash) ÷ (annual_interest + annual_pref_dividends) |

* Each result should match its tile to the shown precision.
* **Worked example, using the unit-test snapshot rather than live figures.**
  * Inputs: BTC 853,000; shares 438.2M; debt $6,714M; preferred $11,940M; reserve $3,697M; cash $811M; BTC price
    $52,150; MSTR $64.40.
  * Results: (a) $44,483.95M; (b) $30,337.95M; (c) $69.23; (d) 0.930; (e) 0.952; (f) $49,667; (g) 1.47×;
    (h) $16,584.
* **Compare with strategy.com:**
  * Its headline mNAV should match **enterprise** mNAV (e).
  * If it doesn't, the difference is almost always one input: usually preferred, or cash plus reserve when the
    latest quarter has not been entered.
  * Strategy may also use a slightly different share count, so check /shares.

**4. Fair prices, the reverse solver and the ladder.**
* `cli price 60000 --mnav 1.0` should equal (60,000 × btc_held + usd_reserve + usd_cash − debt − preferred) ÷
  diluted_shares. In the test snapshot that is $84.51.
* `cli reverse 80 --mnav 1.0` gives the BTC price at which $80 is fair: $57,681 in the test snapshot.
  * Put that BTC price back into `cli price`: it must return $80. The round trip is unit-tested.
* **Ladder:** for each rung,
  * MSTR limit = the fair price at that BTC level;
  * shares = ⌊allocation × (1 − FX fee) × GBP/USD ÷ limit⌋;
  * cost in £ = shares × limit ÷ GBP/USD ÷ (1 − fee).

**5. History and signals.**
* Data health → "MSTR history series" should be dated today, or the last trading day. If it isn't, run
  `update.bat`, which recomputes every series.
* The last point of the equity mNAV history chart should be close to the live equity mNAV tile, but not
  identical: the history uses daily closes and interpolated inputs.
* A trailing grey stretch on the history charts means the inputs there are estimated: more than
  `history.estimated_gap_days` from a real holdings figure.
* To check a signal reading, take the series from Charts (CSV button) and recompute the 20-day % change.

**6. When something is still wrong.**
* Read the fetch-failures table, then run `cli update-inputs` to see the SEC update report line by line.
* Delete `data/mstr_sec_facts.json` to force a fresh SEC download, then restart the server.
* Run the tests: `..\.venv\Scripts\python -m pytest tests -q`. They should all pass.

### Command line (from `backend/`)

```
python -m app.mstr.cli snapshot
python -m app.mstr.cli price 80000 --mnav 1.2 1.0 0.8
python -m app.mstr.cli grid --lo 30000 --hi 120000 --step 10000
python -m app.mstr.cli reverse 60
python -m app.mstr.cli ladder 45000:1000 40000:1000 --mnav 0.9 --fx-fee 0.0015
python -m app.mstr.cli inputs
python -m app.mstr.cli set diluted_shares 438200000 --source "strategy.com/shares" --as-of 2026-12-07
python -m app.mstr.cli clear diluted_shares
python -m app.mstr.cli update-inputs
```

### Tests

```
cd backend
..\.venv\Scripts\python -m pytest tests -q
```

The tests cover:
* each formula;
* the reverse solver round trips;
* zero or negative net reserve, and missing inputs;
* the ladder's FX maths;
* overrides and staleness;
* a December 2026 snapshot (equity mNAV ≈ 0.93), used only as a test fixture.
