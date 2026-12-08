// Indicators the Workspace can overlay, matched to the chart's asset class.
import type { Point } from '../api'
import { ASSETS } from './assets'
import { divide, sma, smaBars, weeklyMa } from './series'

export type Place = 'price' | 'overlay' | 'pane'
export type AssetClass = 'btc' | 'crypto' | 'equity' | 'metal' | 'dollar' | 'other'
export type Calc = 'sma20w' | 'ema21w' | 'sma50w' | 'sma200w' | 'sma200d' | 'sma50d' | 'rsi14d' | 'rsi14w'

/** One overlay on a workspace chart: a catalog series or something calculated from the chart's main line. */
export interface WsIndicator {
  key: string
  name: string
  color: string
  place: Place
  series?: string
  calc?: Calc
  log?: boolean
  hidden?: boolean
}

export interface IndicatorDef {
  name: string
  group: string
  /** catalog series id; `{a}` is replaced by the chart's asset id (e.g. {a}.risk.trend) */
  series?: string
  calc?: Calc
  place: Place
  color: string
  log?: boolean
  why: string
  /** who it's suggested for */
  for: AssetClass[]
  /** only when the chart's asset is one of these ids */
  only?: string[]
}

const ALL: AssetClass[] = ['btc', 'crypto', 'equity', 'metal', 'dollar', 'other']
const RISKY: AssetClass[] = ['btc', 'crypto', 'equity']

export const LIBRARY: IndicatorDef[] = [
  // ----- moving averages (any asset, calculated from the main line)
  { name: '20W SMA', group: 'Moving averages', calc: 'sma20w', place: 'price', color: '#3ddc84', why: 'Lower edge of the bull market support band.', for: ALL },
  { name: '21W EMA', group: 'Moving averages', calc: 'ema21w', place: 'price', color: '#9fd356', why: 'Upper edge of the bull market support band.', for: ALL },
  { name: '50W SMA', group: 'Moving averages', calc: 'sma50w', place: 'price', color: '#f5a524', why: 'Cowen wants two weekly closes back above it to call it reclaimed.', for: ALL },
  { name: '200W SMA', group: 'Moving averages', calc: 'sma200w', place: 'price', color: '#f0505a', why: 'Long-term trend; has marked Bitcoin cycle floors.', for: ALL },
  { name: '200D SMA', group: 'Moving averages', calc: 'sma200d', place: 'price', color: '#a77bf3', why: 'The classic long-term daily trend line.', for: ALL },
  { name: '50D SMA', group: 'Moving averages', calc: 'sma50d', place: 'price', color: '#36c5d6', why: 'Medium-term daily trend.', for: ALL },
  { name: 'RSI (14, daily)', group: 'Momentum', calc: 'rsi14d', place: 'pane', color: '#e6d74a', why: 'Momentum 0–100: above 70 overbought, below 30 oversold.', for: ALL },
  { name: 'RSI (14, weekly)', group: 'Momentum', calc: 'rsi14w', place: 'pane', color: '#ff7ab6', why: 'Weekly RSI: cycle tops above ~85, bear lows near 30.', for: ALL },

  // ----- Bitcoin valuation (same axis as price)
  { name: 'Realized Price', group: 'Bitcoin valuation', series: 'btc.realized_price', place: 'price', color: '#36c5d6', why: 'Average cost basis of all coins; bear markets bottom near or below it.', for: ['btc'] },
  { name: 'Balanced Price', group: 'Bitcoin valuation', series: 'btc.balanced_price', place: 'price', color: '#a77bf3', why: 'Realized minus transferred price; has marked cycle lows.', for: ['btc'] },
  { name: 'Terminal Price', group: 'Bitcoin valuation', series: 'btc.terminal_price', place: 'price', color: '#f0505a', why: 'Has capped cycle tops.', for: ['btc'] },
  { name: 'CVDD', group: 'Bitcoin valuation', series: 'btc.cvdd', place: 'price', color: '#3ddc84', why: 'Cumulative value-days destroyed floor; touched at major bottoms.', for: ['btc'] },
  { name: 'Log Regression Fair Value', group: 'Bitcoin valuation', series: 'btc.logreg.fair_value', place: 'price', color: '#e8e8ea', why: 'Long-run log trend.', for: ['btc'] },
  { name: 'Quantile 1% (floor)', group: 'Bitcoin valuation', series: 'btc.quantile.fit.q01', place: 'price', color: '#3b8eea', why: 'Bottom of the log quantile fan.', for: ['btc'] },
  { name: 'Quantile 50%', group: 'Bitcoin valuation', series: 'btc.quantile.fit.q50', place: 'price', color: '#8b8d93', why: 'Middle of the log quantile fan.', for: ['btc'] },
  { name: 'Quantile 99% (ceiling)', group: 'Bitcoin valuation', series: 'btc.quantile.fit.q99', place: 'price', color: '#f0505a', why: 'Top of the log quantile fan.', for: ['btc'] },
  { name: 'Cowen Corridor upper', group: 'Bitcoin valuation', series: 'btc.corridor.upper', place: 'price', color: '#ff7ab6', why: 'Upper edge of the Cowen corridor.', for: ['btc'] },
  { name: 'Cowen Corridor lower', group: 'Bitcoin valuation', series: 'btc.corridor.lower', place: 'price', color: '#9fd356', why: 'Lower edge of the Cowen corridor.', for: ['btc'] },

  // ----- Bitcoin on-chain & risk (panes)
  { name: 'MVRV Z-Score', group: 'On-chain', series: 'btc.mvrv_z', place: 'pane', color: '#f5a524', why: 'Above ~7 has been a top, below 0 a bottom.', for: ['btc'] },
  { name: 'MVRV Ratio', group: 'On-chain', series: 'btc.mvrv', place: 'pane', color: '#36c5d6', why: 'Market value / realized value; below 1 = holders underwater.', for: ['btc'] },
  { name: 'Puell Multiple', group: 'On-chain', series: 'btc.puell', place: 'pane', color: '#a77bf3', log: true, why: 'Miner revenue vs its yearly average.', for: ['btc'] },
  { name: 'Supply in Profit %', group: 'On-chain', series: 'btc.supply_profit_pct', place: 'pane', color: '#3ddc84', why: 'Share of coins above their cost basis.', for: ['btc'] },
  { name: 'Exchange Balance %', group: 'On-chain', series: 'btc.exchange_balance_pct', place: 'pane', color: '#e6d74a', why: 'Coins held on exchanges as % of supply.', for: ['btc'] },
  { name: 'Hash Rate', group: 'On-chain', series: 'btc.hashrate', place: 'overlay', color: '#8b8d93', log: true, why: 'Network security; miners capitulate in deep bears.', for: ['btc'] },
  { name: 'Bitcoin Risk (summary)', group: 'Risk', series: 'btc.risk.price', place: 'pane', color: '#f0505a', why: 'Price-based risk 0–1.', for: ['btc'] },
  { name: 'On-Chain Risk', group: 'Risk', series: 'btc.risk.onchain', place: 'pane', color: '#f5a524', why: 'On-chain risk 0–1.', for: ['btc'] },
  { name: 'Fear & Greed', group: 'Sentiment', series: 'crypto.fear_greed', place: 'pane', color: '#e6d74a', why: 'Crypto sentiment 0–100.', for: ['btc', 'crypto'] },
  { name: 'BTC Dominance', group: 'Crypto market', series: 'btc.dominance_total', place: 'pane', color: '#f5a524', why: 'Rising dominance = money hiding in Bitcoin; falling = alt season.', for: ['btc', 'crypto'] },
  { name: 'Total Crypto Market Cap', group: 'Crypto market', series: 'crypto.total_mcap', place: 'overlay', color: '#36c5d6', log: true, why: 'Whole-market size.', for: ['btc', 'crypto'] },
  { name: 'Stablecoin Dominance', group: 'Crypto market', series: 'crypto.stablecoin_dominance', place: 'pane', color: '#3ddc84', why: 'Rises when the market de-risks into stablecoins.', for: ['btc', 'crypto'] },
  { name: 'ETH MVRV', group: 'On-chain', series: 'eth.mvrv', place: 'pane', color: '#a77bf3', why: 'Ethereum market value / realized value.', for: ['crypto'], only: ['eth'] },

  // ----- this asset's risk (any asset with a trend-risk series)
  { name: 'Trend Risk (this asset)', group: 'Risk', series: '{a}.risk.trend', place: 'pane', color: '#f0505a', why: 'Distance from the long-term trend, 0–1.', for: ALL },

  // ----- liquidity & money
  { name: 'M2 Money Supply', group: 'Liquidity & money', series: 'fred.M2SL', place: 'overlay', color: '#3ddc84', log: true, why: 'Broad money; risk assets and gold tend to rise with it.', for: ALL },
  { name: 'M2 YoY %', group: 'Liquidity & money', series: 'macro.m2_yoy', place: 'pane', color: '#3ddc84', why: 'Money growth; contractions have preceded weakness.', for: ALL },
  { name: 'Fed Net Liquidity', group: 'Liquidity & money', series: 'macro.net_liquidity', place: 'overlay', color: '#36c5d6', why: 'Fed assets − TGA − reverse repo.', for: ALL },
  { name: 'Fed Balance Sheet', group: 'Liquidity & money', series: 'fred.WALCL', place: 'overlay', color: '#a77bf3', why: 'QE expands it, QT shrinks it.', for: ALL },
  { name: 'Liquidity Risk', group: 'Liquidity & money', series: 'macro.liquidity_risk', place: 'pane', color: '#e6d74a', why: 'Composite liquidity tightness, 0–1.', for: ALL },
  { name: 'Financial Conditions (NFCI)', group: 'Liquidity & money', series: 'fred.NFCI', place: 'pane', color: '#ff7ab6', why: 'Above 0 = tighter than average.', for: RISKY },

  // ----- rates & dollar
  { name: 'Fed Funds Rate', group: 'Rates & dollar', series: 'fred.DFF', place: 'overlay', color: '#f5a524', why: 'Policy rate.', for: ALL },
  { name: '10Y Treasury Yield', group: 'Rates & dollar', series: 'fred.DGS10', place: 'overlay', color: '#f0505a', why: 'Long-term borrowing cost.', for: ALL },
  { name: '2Y Treasury Yield', group: 'Rates & dollar', series: 'fred.DGS2', place: 'overlay', color: '#ff7ab6', why: 'Tracks expected Fed policy.', for: ALL },
  { name: '10Y Real Yield (TIPS)', group: 'Rates & dollar', series: 'fred.DFII10', place: 'overlay', color: '#36c5d6', why: 'Gold tends to move inversely to real yields.', for: ['metal', 'equity', 'btc', 'crypto'] },
  { name: '10Y–2Y Spread', group: 'Rates & dollar', series: 'fred.T10Y2Y', place: 'pane', color: '#e6d74a', why: 'Yield curve: inversions have preceded recessions.', for: ['equity', 'metal', 'dollar', 'btc'] },
  { name: '10Y–3M Spread', group: 'Rates & dollar', series: 'fred.T10Y3M', place: 'pane', color: '#9fd356', why: 'The Fed’s preferred curve measure.', for: ['equity', 'metal', 'dollar'] },
  { name: 'US Dollar (DXY)', group: 'Rates & dollar', series: 'dxy.price', place: 'overlay', color: '#8b8d93', why: 'A strong dollar is a headwind for risk assets and gold.', for: ['btc', 'crypto', 'equity', 'metal'] },

  // ----- inflation & economy
  { name: 'CPI YoY %', group: 'Inflation & economy', series: 'macro.cpiaucsl_yoy', place: 'pane', color: '#f0505a', why: 'Headline inflation.', for: ['equity', 'metal', 'dollar', 'btc'] },
  { name: 'Core PCE YoY %', group: 'Inflation & economy', series: 'macro.core_pce_yoy', place: 'pane', color: '#f5a524', why: 'The Fed’s inflation target measure.', for: ['equity', 'metal', 'dollar'] },
  { name: 'Unemployment Rate', group: 'Inflation & economy', series: 'fred.UNRATE', place: 'pane', color: '#36c5d6', why: 'Rising unemployment has marked recessions.', for: ['equity', 'metal', 'btc'] },
  { name: 'Initial Claims (4-wk)', group: 'Inflation & economy', series: 'macro.claims_4wk', place: 'pane', color: '#a77bf3', log: true, why: 'Earliest labour-market warning.', for: ['equity'] },
  { name: 'Recession Risk', group: 'Inflation & economy', series: 'macro.recession_risk', place: 'pane', color: '#f0505a', why: 'Composite recession risk, 0–1.', for: ['equity', 'metal', 'btc'] },
  { name: 'High Yield Spread', group: 'Inflation & economy', series: 'fred.BAMLH0A0HYM2', place: 'pane', color: '#ff7ab6', why: 'Credit stress: spikes in sell-offs.', for: ['equity', 'btc'] },
  { name: 'Consumer Sentiment', group: 'Inflation & economy', series: 'fred.UMCSENT', place: 'pane', color: '#9fd356', why: 'Michigan consumer sentiment.', for: ['equity'] },
  { name: 'WTI Crude Oil', group: 'Inflation & economy', series: 'fred.DCOILWTICO', place: 'overlay', color: '#8b8d93', why: 'Energy prices feed inflation.', for: ['equity', 'metal', 'dollar'] },

  // ----- cross-asset
  { name: 'Gold', group: 'Cross-asset', series: 'gold.price', place: 'overlay', color: '#e6d74a', log: true, why: 'The classic store of value.', for: ['btc', 'equity', 'dollar'] },
  { name: 'S&P 500', group: 'Cross-asset', series: 'spx.price', place: 'overlay', color: '#3b8eea', log: true, why: 'US equities.', for: ['btc', 'crypto', 'metal', 'dollar'] },
  { name: 'Bitcoin', group: 'Cross-asset', series: 'btc.price', place: 'overlay', color: '#f5a524', log: true, why: 'The crypto benchmark.', for: ['crypto', 'equity', 'metal'] },
]

/** Denominators for "Divide by": the chart's price lines are shown in these units. */
export const DENOMINATORS = [
  { value: '', label: 'Off (US dollars)' },
  { value: 'fred.M2SL', label: '÷ M2 money supply' },
  { value: 'fred.CPIAUCSL', label: '÷ CPI (inflation-adjusted)' },
  { value: 'macro.net_liquidity', label: '÷ Fed net liquidity' },
  { value: 'gold.price', label: '÷ Gold (priced in oz)' },
  { value: 'dxy.price', label: '÷ US dollar index' },
  { value: 'spx.price', label: '÷ S&P 500' },
  { value: 'btc.price', label: '÷ Bitcoin' },
]

/** The chart's asset id (from its main line's source, else its title) and class. */
export function chartAsset(src: string | undefined, title: string): { id: string | null; cls: AssetClass } {
  let id = src && /\.price$/.test(src) ? src.split('.')[0] : null
  if (!id) id = ASSETS.find((a) => title.toLowerCase().includes(a.label.toLowerCase()) || title.toLowerCase().startsWith(a.id + ' '))?.id ?? null
  const g = ASSETS.find((a) => a.id === id)?.group
  const cls: AssetClass = id === 'btc' ? 'btc' : g === 'Crypto' ? 'crypto' : g === 'Indexes' || g === 'Stocks' || g === 'ETFs' ? 'equity'
    : g === 'Metals' ? 'metal' : g === 'Currencies' ? 'dollar' : 'other'
  return { id, cls }
}

export const resolveSeries = (def: { series?: string }, asset: string | null) => (def.series?.includes('{a}') ? (asset ? def.series.replace('{a}', asset) : undefined) : def.series)

/* ----- calculations ----- */

/** Wilder's RSI over n observations. */
export function rsi(points: Point[], n = 14): Point[] {
  const out: Point[] = []
  let gain = 0, loss = 0
  for (let i = 1; i < points.length; i++) {
    const d = points[i][1] - points[i - 1][1]
    const g = Math.max(d, 0), l = Math.max(-d, 0)
    if (i <= n) { gain += g / n; loss += l / n; if (i < n) continue }
    else { gain = (gain * (n - 1) + g) / n; loss = (loss * (n - 1) + l) / n }
    out.push([points[i][0], loss === 0 ? 100 : 100 - 100 / (1 + gain / loss)])
  }
  return out
}

/** Last close of each week (Sunday-based weeks), stamped on that close's date. */
function weeklyCloses(points: Point[]): Point[] {
  const out: Point[] = []
  for (const p of points) {
    const wk = Math.floor((p[0] / 86_400_000 + 4) / 7) // weeks since a Sunday
    const prev = out[out.length - 1]
    if (prev && Math.floor((prev[0] / 86_400_000 + 4) / 7) === wk) out[out.length - 1] = p
    else out.push(p)
  }
  return out
}

export function calcIndicator(calc: Calc, main: Point[], dailyCalendar: boolean): Point[] {
  switch (calc) {
    case 'sma20w': return weeklyMa(main, 20)
    case 'ema21w': return weeklyMa(main, 21, 'ema')
    case 'sma50w': return weeklyMa(main, 50)
    case 'sma200w': return weeklyMa(main, 200)
    case 'sma200d': return dailyCalendar ? sma(main, 200) : smaBars(main, 200)
    case 'sma50d': return dailyCalendar ? sma(main, 50) : smaBars(main, 50)
    case 'rsi14d': return rsi(main, 14)
    case 'rsi14w': return rsi(weeklyCloses(main), 14)
  }
}

export { divide }
