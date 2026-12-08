import type { ReactNode } from 'react'
import type { Point } from '../api'
import { pctFmt, usdFmt } from '../lib/chartKit'
import { C } from '../lib/colors'
import { AssetPrice } from './AssetPrice'
import { CorrelationMatrix } from './CorrelationMatrix'
import { EventRoi } from './EventRoi'
import { LaborWarning } from './LaborWarning'
import { PerformanceBoard } from './PerformanceBoard'
import { Positioning } from './Positioning'
import { RecessionCheck } from './RecessionCheck'
import { PoliticalRegimes } from './PoliticalRegimes'
import { PresidentialCycle } from './PresidentialCycle'
import { RollingStats } from './RollingStats'
import { QuantileFan } from './QuantileFan'
import { RatioChart } from './RatioChart'
import { RiskColored } from './RiskColored'
import { RiskHistory } from './RiskHistory'
import { SeriesChart, type SeriesChartConfig } from './SeriesChart'
import { StackedChart, type StackedConfig } from './StackedChart'
import { YtdRoi } from './YtdRoi'
import { applyMa, drawdownPct, valueAt, weeklyMa } from '../lib/series'

export const GROUPS = ['Risk', 'Price Metrics', 'On-Chain', 'Social', 'Stocks', 'Metals & Commodities', 'Economy', 'Rates & Credit', 'Ratios'] as const

export interface ChartEntry {
  id: string
  title: string
  group: (typeof GROUPS)[number]
  sub: string
  blurb: string
  render: () => ReactNode
}

const S = (cfg: SeriesChartConfig) => () => <SeriesChart cfg={cfg} key={cfg.title} />
const K = (cfg: StackedConfig) => () => <StackedChart cfg={cfg} key={cfg.title} />

const ma = (days: number) => (p: Point[]): Point[] => applyMa(p, `sma${days}`)
/** Year-on-year % change (for monthly / weekly / daily series). */
const yoy = (p: Point[]): Point[] => {
  const out: Point[] = []
  for (const [t, v] of p) {
    if (t - 365 * 86_400_000 < p[0][0]) continue
    const v0 = valueAt(p, t - 365 * 86_400_000)
    if (v0) out.push([t, (v / v0 - 1) * 100])
  }
  return out
}
/** Rebase to 100 at the first point on or after 1 Jan 2000. */
const rebase2000 = (p: Point[]): Point[] => {
  const q = p.filter(([t]) => t >= Date.UTC(2000, 0, 1))
  return q.length ? q.map(([t, v]) => [t, (v / q[0][1]) * 100]) : q
}
/** Last value of each calendar month (stamped on the 1st), so daily and monthly history can share a YoY. */
const monthlyLast = (p: Point[]): Point[] => {
  const m = new Map<number, number>()
  for (const [t, v] of p) { const d = new Date(t); m.set(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1), v) }
  return [...m.entries()]
}
const scale = (k: number) => (p: Point[]): Point[] => p.map(([t, v]) => [t, v * k])

const LIQ_ZONES = [
  { from: 0.75, to: 1, label: 'Very Tight', color: 'rgba(240,80,90,0.13)', axis: 1 },
  { from: 0.5, to: 0.75, label: 'Tight', color: 'rgba(240,80,90,0.06)', axis: 1 },
  { from: 0.25, to: 0.5, label: 'Loose', color: 'rgba(61,220,132,0.05)', axis: 1 },
  { from: 0, to: 0.25, label: 'Very Loose', color: 'rgba(61,220,132,0.11)', axis: 1 },
]

const RISK_ZONES = (axis: number) => [
  { from: 0.8, to: 1, label: 'High risk', color: 'rgba(240,80,90,0.10)', axis },
  { from: 0, to: 0.2, label: 'Low risk', color: 'rgba(59,142,234,0.10)', axis },
]

export const CHARTS: ChartEntry[] = [
  // ---------------- Risk ----------------
  { id: 'risk', title: 'Bitcoin Risk (Color-Coded)', group: 'Risk', sub: 'Summary', blurb: 'Price colour-coded by the 0–1 summary / price / on-chain risk.',
    render: () => <RiskColored key="btc" defaultAsset="btc" /> },
  { id: 'price-risk', title: 'Price Metrics Historical Risk', group: 'Risk', sub: 'Summary', blurb: 'Price-based risk components with adjustable weights.',
    render: () => <RiskHistory key="p" composite="btc.risk.price" title="Price Risk" /> },
  { id: 'onchain-risk', title: 'On-Chain Metrics Historical Risk', group: 'Risk', sub: 'Summary', blurb: 'MVRV, MVRV-Z, Puell, fees — weighted on-chain risk.',
    render: () => <RiskHistory key="o" composite="btc.risk.onchain" title="On-Chain Risk" /> },
  { id: 'social-risk', title: 'Social Metrics Historical Risk', group: 'Risk', sub: 'Summary', blurb: 'Wikipedia, Google, influencer and altcoin attention surges, weighted.',
    render: () => <RiskHistory key="s" composite="btc.risk.social" title="Social Risk" /> },
  { id: 'asset-risk', title: 'Asset Risk (any asset)', group: 'Risk', sub: 'Assets', blurb: 'Trend risk for crypto, stocks, indices and metals.',
    render: () => <RiskColored key="spx" defaultAsset="spx" /> },
  { id: 'liquidity-risk', title: 'Liquidity Risk', group: 'Risk', sub: 'Macro', blurb: 'ITC-style composite of policy rate, 2Y, DXY, Fed balance sheet and M2.',
    render: S({
      title: 'Liquidity Risk (Monthly, Risk)',
      lines: [{ id: 'macro.liquidity_risk', name: 'Liquidity Risk', axis: 1, color: C.red, width: 1.5 }],
      axes: [{ name: 'Price', log: true }, { name: 'Risk', min: 0, max: 1 }],
      overlay: { default: 'spx', axis: 0 },
      zones: LIQ_ZONES,
      scaleToggles: [{ axis: 0, label: 'Price Scale' }],
      headline: 'macro.liquidity_risk',
      description: <><p>Tracks the historical liquidity regime from key US inputs: the effective fed funds rate, the 2-year Treasury yield, the dollar index, and the month-on-month change in the Fed balance sheet and M2 (inverted, so shrinking liquidity reads tighter). Each input is z-scored, combined via their first principal component, smoothed over six months and expressed as a percentile of every month since 2003.</p>
        <p>Lower values = looser regimes; higher = tighter regimes that tend to be less supportive for risk assets. Above 0.75 is "very tight" — the band it has been in since 2022.</p></>,
      usage: 'A regime indicator rather than a timing signal. Cowen: tight policy + loose financial conditions marks a mature cycle; crypto bull markets need liquidity to expand in response to stress, not just QT ending.',
    }) },

  { id: 'recession-risk', title: 'Recession Risk', group: 'Risk', sub: 'Macro', blurb: 'Bayesian model over 15 FRED series vs NBER recessions.',
    render: K({
      title: 'Recession Risk (Monthly)', start: '1960-01-01', recessions: true, height: 760, headline: 'macro.recession_risk',
      panels: [
        { lines: [{ id: 'spx.price', name: 'S&P 500', color: C.blue }], axis: { name: 'S&P 500 (log)', log: true }, weight: 1.1 },
        { lines: [{ id: 'macro.recession_risk', name: 'Recession risk', color: C.red, area: true, width: 1.5 }], axis: { name: 'Risk 0–1', min: 0, max: 1 }, hLines: [0.5], weight: 1 },
        { lines: [
          { id: 'macro.recession.employment', name: 'Employment', color: C.orange },
          { id: 'macro.recession.national_income', name: 'National income', color: C.green },
          { id: 'macro.recession.production_business', name: 'Production & business', color: C.purple },
          { id: 'macro.recession.interest_rates', name: 'Interest rates (weight 0.2)', color: '#8b8d93', dashed: true },
        ], axis: { name: 'Category 0–1', min: 0, max: 1 }, weight: 1 },
      ],
      description: <><p>ITC's documented recession model, rebuilt on FRED data. Fifteen inputs in four groups:</p>
        <ul>
          <li><b>Employment:</b> unemployment rate and job openings/quits (3-month change), initial and continued claims (13-week change).</li>
          <li><b>National income:</b> real GDP, real GDI, imports, private investment, federal tax receipts (quarterly change).</li>
          <li><b>Production &amp; business:</b> industrial production, business inventories, real manufacturing &amp; trade sales (3-month change).</li>
          <li><b>Interest rates:</b> how fast the 10Y−3M and 10Y−2Y spreads are falling, fitted on the 12 months before each recession (weight 0.2).</li>
        </ul>
        <p>For each input, readings in NBER recession months and expansion months are each fitted with a normal distribution. A two-state Bayesian filter then turns every new reading into a recession probability, carrying forward how persistent each regime is. Scores are rescaled, averaged by category, and the categories averaged into the headline.</p>
        <p>The backtest is in-sample (the distributions see all recessions), as ITC's is. Grey bands are NBER recessions.</p></>,
      usage: 'Readings above 0.5 have coincided with recessions; the model confirms rather than predicts. Pair it with the labor charts — Cowen\'s rule: no recession until claims break above ~300K.',
    }) },

  // ---------------- Price metrics ----------------
  { id: 'quantile-fan', title: 'Asymmetric Quantile Regression Fan', group: 'Price Metrics', sub: 'Logarithmic Regression', blurb: "Cowen's May 2026 quantile model, with forward projection.",
    render: () => <QuantileFan /> },
  { id: 'log-regression', title: '(Legacy) Logarithmic Regression', group: 'Price Metrics', sub: 'Logarithmic Regression', blurb: 'log10(price) vs ln(time) fair value.',
    render: S({
      title: 'Bitcoin Logarithmic Regression Fair Value',
      lines: [
        { id: 'btc.price', name: 'BTC Price', color: C.blue },
        { id: 'btc.logreg.fair_value', name: 'Fair value (log regression)', color: C.orange, width: 1.5 },
        { id: 'btc.quantile.fit.q01', name: '1% quantile (refit)', color: '#1f7bff', dashed: true },
        { id: 'btc.quantile.fit.q99', name: '99% quantile (refit)', color: '#e8243a', dashed: true },
      ],
      axes: [{ name: 'Price ($)', log: true, format: usdFmt }],
      scaleToggles: [{ axis: 0, label: 'Price Scale' }],
      description: 'The classic fit: log10(price) = a·ln(days since 2009) + b on all daily closes, extended four years forward.',
    }) },
  { id: 'btc-mas', title: 'Moving Averages & Bull Market Support Band', group: 'Price Metrics', sub: 'Moving Averages', blurb: '20W SMA / 21W EMA band, 50W and 200W SMA for any asset.',
    render: () => <AssetPrice key="btc" defaultAsset="btc" /> },
  { id: 'cowen-corridor', title: 'Cowen Corridor', group: 'Price Metrics', sub: 'Moving Averages', blurb: '20W SMA scaled by 16π²/√days and √days/100.',
    render: S({
      title: 'Cowen Corridor',
      lines: [
        { id: 'btc.price', name: 'BTC Price', color: C.blue },
        { id: 'btc.corridor.upper', name: 'Corridor upper', color: C.red, width: 1.2 },
        { id: 'btc.corridor.lower', name: 'Corridor lower', color: C.green, width: 1.2 },
        { id: 'btc.sma.20w', name: '20W SMA', color: '#8b8d93', dashed: true, hidden: true },
        { id: 'btc.risk.price.corridor', name: 'Corridor risk', axis: 1, color: C.orange, hidden: true },
      ],
      axes: [{ name: 'Price ($)', log: true, format: usdFmt }, { name: 'Risk', min: 0, max: 1 }],
      description: 'From the ITC chart definitions: upper = 20W SMA × 16π² / √days, lower = 20W SMA × √days / 100, with days counted from 2010-07-18. The corridor narrows over time — another way of encoding diminishing returns. Toggle "Corridor risk" in the legend to see the log-position within it.',
    }) },
  { id: 'ytd-roi', title: 'Year-To-Date ROI', group: 'Price Metrics', sub: 'Return On Investment', blurb: 'Overlay years, cycle averages and ±σ bands.',
    render: () => <YtdRoi key="ytd" /> },
  { id: 'roi-rate-hike', title: 'ROI After First Rate Hike', group: 'Price Metrics', sub: 'Return On Investment', blurb: 'Asset path after the first hike of each tightening cycle.',
    render: () => <EventRoi key="hike" defaultSet="hikes" defaultAsset="spx" /> },
  { id: 'roi-after-peak', title: 'ROI After Cycle Peak', group: 'Price Metrics', sub: 'Return On Investment', blurb: 'BTC drawdown paths from each cycle top.',
    render: () => <EventRoi key="peak" defaultSet="peaks" /> },
  { id: 'roi-after-bottom', title: 'ROI After Cycle Bottom', group: 'Price Metrics', sub: 'Return On Investment', blurb: 'BTC recovery paths from each cycle low.',
    render: () => <EventRoi key="bottom" defaultSet="bottoms" /> },
  { id: 'roi-after-halving', title: 'ROI After Halving', group: 'Price Metrics', sub: 'Return On Investment', blurb: 'BTC paths from each halving.',
    render: () => <EventRoi key="halving" defaultSet="halvings" /> },
  { id: 'running-roi', title: 'Running ROI, Drawdown & Volatility', group: 'Price Metrics', sub: 'Return On Investment', blurb: '1-year running ROI, drawdown from ATH and volatility for any asset.',
    render: () => <RollingStats key="rs" defaultAsset="btc" /> },
  { id: 'roi-after-inauguration', title: 'ROI After Presidential Inauguration', group: 'Stocks', sub: 'Presidential Cycle', blurb: 'S&P 500 / DXY / BTC paths through each presidential term.',
    render: () => <EventRoi key="inaug" defaultSet="inaugurations" defaultAsset="spx" /> },
  { id: 'roi-after-midterm', title: 'ROI After Midterm Election', group: 'Stocks', sub: 'Presidential Cycle', blurb: 'Asset paths after each US midterm election since 1930.',
    render: () => <EventRoi key="midterm" defaultSet="midterms" defaultAsset="spx" /> },
  { id: 'dominance', title: 'Dominance', group: 'Price Metrics', sub: 'Market Capitalization', blurb: 'BTC / ETH / stablecoin dominance.',
    render: S({
      title: 'Dominance',
      lines: [
        { id: 'btc.dominance_total_exstable', name: 'BTC dominance ex-stablecoins (whole market)', axis: 1, color: C.orange, width: 2.2 },
        { id: 'btc.dominance_total', name: 'BTC dominance (whole market, like TradingView BTC.D)', axis: 1, color: C.yellow, width: 2.2 },
        { id: 'eth.dominance_total', name: 'ETH dominance (whole market)', axis: 1, color: C.purple, width: 2 },
        { id: 'btc.dominance', name: 'BTC share of 15-coin basket (long history, reads high)', axis: 1, color: '#8a6d3b', width: 1, dashed: true },
        { id: 'eth.dominance', name: 'ETH share of 15-coin basket', axis: 1, color: '#6b5a8e', width: 1, dashed: true, hidden: true },
        { id: 'crypto.stablecoin_dominance', name: 'Stablecoin share (vs basket + stables)', axis: 1, color: C.green, hidden: true },
      ],
      axes: [{ name: 'Price', log: true }, { name: 'Dominance', format: pctFmt }],
      overlay: { default: 'btc', axis: 0 },
      maToggle: false,
      start: '2015-01-01',
      headline: 'btc.dominance_total_exstable',
      headlineFmt: (v) => `${v.toFixed(1)}% BTC dominance ex-stablecoins`,
      description: 'Solid lines are the whole crypto market (thousands of coins), comparable to TradingView BTC.D and the ex-stablecoin dominance Cowen uses: daily history from CoinMarketCap since 2013, plus a live CoinGecko snapshot for today. The dashed line is BTC’s share of a 15-coin basket, kept for comparison; it reads several points high because it leaves out the long tail of altcoins.',
    }) },
  { id: 'total-mcap', title: 'Total Crypto Market Cap & Trendline', group: 'Price Metrics', sub: 'Market Capitalization', blurb: 'Whole-market log regression bands and regression risk.',
    render: S({
      title: 'Total Crypto Market Cap — Log Regression',
      lines: [
        { id: 'crypto.total_mcap', name: 'Total crypto market cap', color: C.blue, width: 1.4 },
        { id: 'crypto.total_mcap.upper', name: 'Total market upper band (99%)', color: C.red, dashed: true },
        { id: 'crypto.total_mcap.fair_value', name: 'Total market fair value', color: C.orange, width: 1.3 },
        { id: 'crypto.total_mcap.lower', name: 'Total market lower band (1%)', color: C.green, dashed: true },
        { id: 'crypto.risk.total_mcap_regression', name: 'Total market regression risk', axis: 1, color: '#c9a227', width: 1.2 },
        { id: 'crypto.risk.total_mcap_trend', name: 'Total market trend risk (vs 200W SMA)', axis: 1, color: C.purple, hidden: true },
      ],
      axes: [{ name: 'Market cap ($, log)', log: true, format: usdFmt }, { name: 'Risk', min: 0, max: 1 }],
      noOverlay: true, start: '2013-04-01', headline: 'crypto.risk.total_mcap_regression',
      headlineFmt: (v) => `${v.toFixed(3)} regression risk`,
      scaleToggles: [{ axis: 0, label: 'Market Cap Scale' }],
      description: 'ITC\'s "Total Crypto Market Cap & Trendline": the whole crypto market cap (CoinMarketCap, daily since April 2013) with power-law regression bands, each of the form y = 10^(a·ln(days) − b). Fair value is the least-squares fit; the lower and upper bands are the 1% and 99% quantile regressions, extended four years ahead. Regression risk is the log position between the two bands (0 at or below the lower band, 1 at or above the upper).',
      usage: 'Cowen\'s July 2026 risk table put this indicator at 0.054; ours reads 0.079 for the same day (ITC\'s coefficients are unpublished, and ours reads higher in 2022 and 2025). The hidden trend-risk line is a stand-in for ITC\'s separate, proprietary "total market cap risk" and does not track it closely (0.11 vs his 0.383 in July 2026).',
    }) },
  { id: 'total-mcap-vs-trend', title: 'Total Market Cap vs Trendline', group: 'Price Metrics', sub: 'Market Capitalization', blurb: 'Whole crypto market as % of its regression fair value.',
    render: S({
      title: 'Total Crypto Market Cap vs Trendline',
      lines: [{ id: 'crypto.total_mcap.vs_trend', name: 'Total market cap, % of fair value', axis: 1, color: C.orange, width: 1.4, ma: true }],
      axes: [{ name: 'Price', log: true }, { name: '% of trendline (log)', log: true }],
      overlay: { default: 'btc', axis: 0 }, maToggle: true, start: '2013-04-01', headline: 'crypto.total_mcap.vs_trend',
      headlineFmt: (v) => `${v.toFixed(0)}% of trendline`,
      hLines: [{ y: 100, axis: 1, label: 'On trend (100%)', color: '#8b8d93' }],
      description: 'Total crypto market cap as a percentage of its log-regression fair value (the orange line on Total Crypto Market Cap & Trendline): 100 = on trend, 150 = 50% above, 50 = half the trend value. This is ITC\'s "Total Crypto Market Cap vs. Trendline".',
    }) },
  { id: 'ssr', title: 'Stablecoin Supply Ratio (SSR)', group: 'Price Metrics', sub: 'Market Capitalization', blurb: 'BTC market cap / stablecoin supply.',
    render: S({
      title: 'Stablecoin Supply Ratio',
      lines: [{ id: 'crypto.ssr', name: 'SSR', axis: 1, color: C.orange }, { id: 'crypto.stablecoin_mcap', name: 'Stablecoin supply', axis: 0, color: C.green, hidden: true }],
      axes: [{ name: 'Price', log: true }, { name: 'SSR', log: true }],
      overlay: { default: 'btc', axis: 0 }, maToggle: true, headline: 'crypto.ssr',
      description: 'SSR = Bitcoin market cap / total stablecoin supply (DefiLlama). Low SSR = lots of stablecoin "dry powder" relative to BTC.',
    }) },
  { id: 'flippening', title: 'Flippening Index', group: 'Price Metrics', sub: 'Market Capitalization', blurb: 'ETH market cap as % of BTC.',
    render: S({
      title: 'Flippening Index',
      lines: [{ id: 'crypto.flippening', name: 'ETH mcap / BTC mcap × 100', axis: 0, color: C.purple, ma: true }],
      axes: [{ name: '%', format: pctFmt }], maToggle: true, headline: 'crypto.flippening',
      description: '100 would mean Ethereum\'s market cap equals Bitcoin\'s (the "flippening").',
    }) },
  { id: 'fear-greed', title: 'Fear & Greed Index', group: 'Price Metrics', sub: 'Sentiment', blurb: 'alternative.me crypto sentiment.',
    render: S({
      title: 'Crypto Fear & Greed Index',
      lines: [{ id: 'crypto.fear_greed', name: 'Fear & Greed', axis: 1, color: C.orange, ma: true }],
      axes: [{ name: 'Price', log: true }, { name: 'Index', min: 0, max: 100 }],
      overlay: { default: 'btc', axis: 0 }, maToggle: true, headline: 'crypto.fear_greed',
      zones: [{ from: 75, to: 100, label: 'Extreme greed', color: 'rgba(240,80,90,0.08)', axis: 1 }, { from: 0, to: 25, label: 'Extreme fear', color: 'rgba(59,142,234,0.08)', axis: 1 }],
      description: 'alternative.me Crypto Fear & Greed Index (since Feb 2018). The 90-day average is one input to Price Risk.',
    }) },

  // ---------------- On-chain ----------------
  { id: 'realized-price', title: 'Realized Price', group: 'On-Chain', sub: 'Valuation', blurb: 'Average price at which each coin last moved.',
    render: S({
      title: 'Bitcoin Realized Price',
      lines: [
        { id: 'btc.price', name: 'BTC Price', color: C.blue },
        { id: 'btc.realized_price', name: 'Realized price', color: C.orange, width: 1.5 },
        { id: 'btc.sma.200w', name: '200W SMA', color: C.red, dashed: true },
      ],
      axes: [{ name: 'Price ($)', log: true, format: usdFmt }], headline: 'btc.realized_price', headlineFmt: (v) => usdFmt(v), start: '2011-01-01',
      scaleToggles: [{ axis: 0, label: 'Price Scale' }],
      description: 'Realized price = realized cap / supply, where realized cap is derived as market cap / MVRV (CoinMetrics community data). Cowen: every prior bear market traded down to realized price; the deepest reached balanced price (~$38K in late 2026).',
    }) },
  { id: 'mvrv', title: 'MVRV', group: 'On-Chain', sub: 'Valuation', blurb: 'Market value / realized value.',
    render: S({
      title: 'Market Value to Realized Value (MVRV)',
      lines: [{ id: 'btc.mvrv', name: 'MVRV', axis: 1, color: C.orange, ma: true }],
      axes: [{ name: 'Price', log: true }, { name: 'MVRV', log: true }],
      overlay: { default: 'btc', axis: 0 }, maToggle: true, headline: 'btc.mvrv',
      hLines: [{ y: 1, axis: 1, label: 'MVRV = 1 (price = realized price)', color: '#8b8d93' }],
      start: '2011-01-01',
      description: 'MVRV below 1 means the market trades below the aggregate cost basis — historically the capitulation zone.',
    }) },
  { id: 'mvrv-z', title: 'MVRV Z-Score', group: 'On-Chain', sub: 'Valuation', blurb: '(Market cap − realized cap) / σ(market cap).',
    render: S({
      title: 'MVRV Z-Score',
      lines: [{ id: 'btc.mvrv_z', name: 'MVRV Z-Score', axis: 1, color: C.orange, ma: true }],
      axes: [{ name: 'Price', log: true }, { name: 'Z' }],
      overlay: { default: 'btc', axis: 0 }, maToggle: true, headline: 'btc.mvrv_z', hLines: [{ y: 0, axis: 1, color: '#8b8d93' }],
      start: '2011-07-01',
      description: 'Cowen: true cycle bottoms reset MVRV-Z below zero, which cannot happen while price stays above realized price.',
    }) },
  { id: 'puell', title: 'Puell Multiple', group: 'On-Chain', sub: 'Mining', blurb: 'Miner issuance vs its 1-year average.',
    render: S({
      title: 'Puell Multiple',
      lines: [{ id: 'btc.puell', name: 'Puell Multiple', axis: 1, color: C.orange, ma: true }],
      axes: [{ name: 'Price', log: true }, { name: 'Puell', log: true }],
      overlay: { default: 'btc', axis: 0 }, maToggle: true, headline: 'btc.puell', start: '2011-07-01',
      description: 'Daily issuance value (USD) / its 365-day average. Low readings = miner stress (historically near bottoms).',
    }) },
  { id: 'hashrate', title: 'Hash Rate', group: 'On-Chain', sub: 'Mining', blurb: 'Network hash rate.',
    render: S({
      title: 'Bitcoin Hash Rate',
      lines: [{ id: 'btc.hashrate', name: 'Hash rate (TH/s)', axis: 1, color: C.green, ma: true }],
      axes: [{ name: 'Price', log: true }, { name: 'TH/s', log: true }],
      overlay: { default: 'btc', axis: 0 }, maToggle: true, start: '2011-01-01',
    }) },
  { id: 'active-addresses', title: 'Active Addresses', group: 'On-Chain', sub: 'Addresses', blurb: 'Daily active addresses (BTC, ETH).',
    render: S({
      title: 'Active Addresses',
      lines: [{ id: 'btc.active_addresses', name: 'BTC active addresses', axis: 1, color: C.orange, ma: true }, { id: 'eth.active_addresses', name: 'ETH active addresses', axis: 1, color: C.purple, ma: true, hidden: true }],
      axes: [{ name: 'Price', log: true }, { name: 'Addresses', log: true }],
      overlay: { default: 'btc', axis: 0 }, maToggle: true, start: '2011-01-01',
    }) },
  { id: 'fees', title: 'Transaction Fees', group: 'On-Chain', sub: 'Transactions', blurb: 'Total daily fees in USD.',
    render: S({
      title: 'Bitcoin Transaction Fees (USD)',
      lines: [{ id: 'btc.fees_usd', name: 'Fees (USD/day)', axis: 1, color: C.orange, ma: true }],
      axes: [{ name: 'Price', log: true }, { name: 'USD', log: true }],
      overlay: { default: 'btc', axis: 0 }, maToggle: true, start: '2011-01-01',
    }) },
  { id: 'eth-mvrv', title: 'Ethereum MVRV', group: 'On-Chain', sub: 'Valuation', blurb: 'ETH market value / realized value.',
    render: S({
      title: 'Ethereum MVRV',
      lines: [{ id: 'eth.mvrv', name: 'ETH MVRV', axis: 1, color: C.purple, ma: true }],
      axes: [{ name: 'Price', log: true }, { name: 'MVRV', log: true }],
      overlay: { default: 'eth', axis: 0 }, maToggle: true, headline: 'eth.mvrv', hLines: [{ y: 1, axis: 1, color: '#8b8d93' }],
    }) },

  { id: 'balanced-terminal', title: 'Balanced & Terminal Price', group: 'On-Chain', sub: 'Valuation', blurb: 'Cycle floor and ceiling models (bitcoin-data.com).',
    render: S({
      title: 'Bitcoin Balanced, Realized & Terminal Price',
      lines: [
        { id: 'btc.price', name: 'BTC Price', color: C.blue },
        { id: 'btc.terminal_price', name: 'Terminal price', color: C.red, width: 1.4 },
        { id: 'btc.realized_price', name: 'Realized price', color: C.orange, width: 1.4 },
        { id: 'btc.balanced_price', name: 'Balanced price', color: C.green, width: 1.4 },
        { id: 'btc.cvdd', name: 'CVDD', color: C.purple, dashed: true, hidden: true },
        { id: 'btc.risk.onchain.terminal', name: 'Terminal price risk', axis: 1, color: '#8b8d93', hidden: true },
      ],
      axes: [{ name: 'Price ($)', log: true, format: usdFmt }, { name: 'Risk', min: 0, max: 1 }],
      start: '2022-12-01', headline: 'btc.balanced_price', headlineFmt: (v) => `balanced ${usdFmt(v)}`,
      scaleToggles: [{ axis: 0, label: 'Price Scale' }],
      description: <><p><b>Balanced price</b> (realized price − transferred price) has marked the deepest points of past bear markets; <b>terminal price</b> (transferred price × 21) has capped cycle tops. Price usually lives between realized and terminal price.</p>
        <p>Data: bitcoin-data.com free tier, which only serves the last ~4 years; the app stores every daily download, so this history grows over time. Its terminal price and CVDD come out about 3.3× too low, so they are rescaled by supply ÷ 6M and balanced price is rebuilt as realized − terminal ÷ 21. That matches Cowen's figures (15 Jul 2026: terminal $320K, balanced $37.7K).</p></>,
    }) },
  { id: 'supply-profit', title: 'Supply in Profit', group: 'On-Chain', sub: 'Supply', blurb: 'Share of BTC last moved below today\'s price.',
    render: S({
      title: 'Bitcoin Supply in Profit',
      lines: [{ id: 'btc.supply_profit_pct', name: 'Supply in profit (%)', axis: 1, color: C.green, width: 1.4, ma: true }],
      axes: [{ name: 'BTC price', log: true }, { name: '% of supply', format: pctFmt }],
      overlay: { default: 'btc', axis: 0 }, maToggle: true, start: '2022-12-01', headline: 'btc.supply_profit_pct', headlineFmt: (v) => pctFmt(v),
      hLines: [{ y: 50, axis: 1, label: '50%' }],
      description: 'Share of circulating coins whose last on-chain move happened below today\'s price. Readings near 100% accompany euphoric tops; readings near or below 50% have marked capitulation. Free data covers the last ~4 years and grows with each daily refresh.',
    }) },

  // Whales: exchange flows (free CoinMetrics data)
  { id: 'whale-activity', title: 'Whale Activity & Selling Pressure', group: 'On-Chain', sub: 'Whales', blurb: 'ITC-style 0–1 scores from exchange inflows, outflows and reserves.',
    render: S({
      title: 'Whale Activity & Selling Pressure',
      lines: [
        { id: 'btc.whale.activity', name: 'Whale activity', axis: 1, color: C.orange, width: 1.6 },
        { id: 'btc.whale.selling_pressure', name: 'Whale selling pressure', axis: 1, color: C.red, width: 1.6 },
        { id: 'btc.whale.input.activity_turnover', name: 'Activity input: USD flow / market cap', axis: 1, color: '#c9a227', hidden: true },
        { id: 'btc.whale.input.activity_flow_vs_balance', name: 'Activity input: BTC flow / exchange reserves', axis: 1, color: '#d9822b', hidden: true },
        { id: 'btc.whale.input.pressure_net30_vs_bal', name: 'Pressure input: 30D net flow / reserves', axis: 1, color: '#e0607e', hidden: true },
        { id: 'btc.whale.input.pressure_balance_change', name: 'Pressure input: 30D reserve change', axis: 1, color: '#b05cc6', hidden: true },
        { id: 'btc.whale.input.pressure_in_out_ratio', name: 'Pressure input: inflow / outflow ratio', axis: 1, color: '#7f7fd5', hidden: true },
      ],
      axes: [{ name: 'BTC price', log: true }, { name: 'Score (0–1)', min: 0, max: 1 }],
      overlay: { default: 'btc', axis: 0 }, zones: RISK_ZONES(1), start: '2014-01-01', headline: 'btc.whale.selling_pressure',
      headlineFmt: (v) => `${v.toFixed(2)} selling pressure`,
    }) },
  { id: 'exchange-flows', title: 'Exchange Flows & Reserves', group: 'On-Chain', sub: 'Whales', blurb: 'BTC moving onto and off exchanges, net flow and exchange balance.',
    render: K({
      title: 'Bitcoin Exchange Flows',
      start: '2014-01-01',
      headline: 'btc.exchange_balance',
      height: 760,
      panels: [
        { lines: [{ id: 'btc.price', name: 'BTC price', color: C.blue }], axis: { name: 'BTC price', log: true }, weight: 1.2 },
        { lines: [{ id: 'btc.exchange_balance', name: 'Exchange balance (BTC)', color: C.orange, width: 1.5 }], axis: { name: 'On exchanges (BTC)' } },
        { lines: [{ id: 'btc.exchange_netflow_30d', name: 'Net flow, 30-day sum (BTC)', color: C.red, area: true }], axis: { name: '30D net flow (BTC)' }, hLines: [0] },
        { lines: [
            { id: 'btc.exchange_inflow', name: 'Inflow, 7D avg (BTC/day)', color: '#e0607e', transform: ma(7) },
            { id: 'btc.exchange_outflow', name: 'Outflow, 7D avg (BTC/day)', color: C.green, transform: ma(7) },
          ], axis: { name: 'BTC per day', log: true } },
      ],
    }) },
  { id: 'influencer-attention', title: 'Influencer & Altcoin Attention', group: 'Social', sub: 'Influencers', blurb: 'Normalised attention on crypto personalities and altcoins, in one index.',
    render: K({
      title: 'Influencer & Altcoin Attention',
      start: '2016-01-01',
      headline: 'btc.risk.social.influencers',
      height: 760,
      panels: [
        { lines: [{ id: 'btc.price', name: 'BTC price', color: C.blue }], axis: { name: 'BTC price', log: true } },
        { lines: [
            { id: 'btc.risk.social.influencers', name: 'Influencer Attention Index', color: C.purple, width: 1.6 },
            { id: 'btc.risk.social.altcoins', name: 'Altcoin Speculation Attention', color: C.yellow, width: 1.4 },
          ], axis: { name: 'Score (0–1)', min: 0, max: 1 }, weight: 1.2, hLines: [0.2, 0.8] },
        { lines: [
            { id: 'social.influencer_level', name: 'Influencers (× normal)', color: C.purple, transform: ma(7) },
            { id: 'social.altcoin_level', name: 'Altcoins (× normal)', color: C.yellow, transform: ma(7) },
          ], axis: { name: '× normal attention', log: true }, hLines: [1] },
        { lines: [
            { id: 'social.wiki.saylor', name: 'Michael Saylor', color: '#e58a2b', transform: ma(30) },
            { id: 'social.wiki.vitalik', name: 'Vitalik Buterin', color: '#8e7cf0', transform: ma(30) },
            { id: 'social.wiki.satoshi', name: 'Satoshi Nakamoto', color: '#f2c14e', transform: ma(30) },
            { id: 'social.wiki.cz', name: 'Changpeng Zhao', color: '#3ddc84', transform: ma(30) },
            { id: 'social.wiki.armstrong', name: 'Brian Armstrong', color: '#3b8eea', transform: ma(30) },
            { id: 'social.wiki.cathie_wood', name: 'Cathie Wood', color: '#f0505a', transform: ma(30) },
            { id: 'social.wiki.dogecoin', name: 'Dogecoin', color: '#c9a227', transform: ma(30), hidden: true },
            { id: 'social.wiki.solana', name: 'Solana', color: '#14f195', transform: ma(30), hidden: true },
            { id: 'social.wiki.xrp', name: 'XRP Ledger', color: '#9aa0a6', transform: ma(30), hidden: true },
            { id: 'social.wiki.cardano', name: 'Cardano', color: '#2a71d0', transform: ma(30), hidden: true },
            { id: 'social.wiki.nft', name: 'NFTs', color: '#d36bd8', transform: ma(30), hidden: true },
          ], axis: { name: 'Views/day, 30D avg', log: true }, weight: 1.2 },
      ],
    }) },

  // ---------------- Social ----------------
  { id: 'wikipedia-views', title: 'Wikipedia Page Views', group: 'Social', sub: 'Attention', blurb: 'Daily human views of the Bitcoin, Ethereum and Crypto articles.',
    render: S({
      title: 'Wikipedia Page Views',
      lines: [
        { id: 'social.wiki.bitcoin', name: 'Wikipedia: Bitcoin', axis: 1, color: C.orange, ma: true },
        { id: 'social.wiki.ethereum', name: 'Wikipedia: Ethereum', axis: 1, color: C.purple, ma: true },
        { id: 'social.wiki.crypto', name: 'Wikipedia: Cryptocurrency', axis: 1, color: C.green, ma: true },
      ],
      axes: [{ name: 'BTC price', log: true }, { name: 'Views per day (log)', log: true }],
      overlay: { default: 'btc', axis: 0 }, maToggle: true, headline: 'social.wiki.bitcoin', headlineFmt: (v) => `${v.toFixed(0)} views/day (Bitcoin)`,
      description: 'Daily English-Wikipedia page views by humans (bots excluded), from the Wikimedia API since July 2015. Retail attention spikes at cycle tops. Wikipedia traffic as a whole has fallen for years, so the social-risk score compares views with their own two-year baseline rather than using raw levels.',
      usage: 'Use the Moving Average selector (e.g. 30D) to smooth the daily noise.',
    }) },
  { id: 'google-trends', title: 'Google Trends', group: 'Social', sub: 'Attention', blurb: 'Search interest for bitcoin, ethereum and crypto since 2004.',
    render: S({
      title: 'Google Search Interest (Monthly)',
      lines: [
        { id: 'social.trends.bitcoin', name: 'Google Trends: bitcoin', axis: 1, color: C.orange, width: 1.5 },
        { id: 'social.trends.ethereum', name: 'Google Trends: ethereum', axis: 1, color: C.purple },
        { id: 'social.trends.crypto', name: 'Google Trends: crypto', axis: 1, color: C.green },
      ],
      axes: [{ name: 'BTC price', log: true }, { name: 'Search interest (0–100)', min: 0, max: 100 }],
      overlay: { default: 'btc', axis: 0 }, start: '2012-01-01', headline: 'social.trends.bitcoin',
      description: 'Worldwide monthly Google search interest, scaled so the peak month = 100 (December 2017 for "bitcoin"). Only complete months are used. Each term is fetched separately, so the lines are not on a common scale.',
    }) },
  { id: 'social-components', title: 'Social Risk Components', group: 'Social', sub: 'Risk', blurb: 'Each attention-surge score that feeds Social Risk.',
    render: S({
      title: 'Social Risk Components',
      lines: [
        { id: 'btc.risk.social', name: 'Social risk', axis: 1, color: C.red, width: 2 },
        { id: 'btc.risk.social.wiki_bitcoin', name: "Wikipedia 'Bitcoin' attention risk", axis: 1, color: C.orange, hidden: true },
        { id: 'btc.risk.social.trends_bitcoin', name: "Google 'bitcoin' attention risk", axis: 1, color: C.yellow, hidden: true },
        { id: 'btc.risk.social.wiki_crypto', name: "Wikipedia 'Cryptocurrency' attention risk", axis: 1, color: C.green, hidden: true },
        { id: 'btc.risk.social.influencers', name: 'Influencer Attention Index', axis: 1, color: C.purple, hidden: true },
        { id: 'btc.risk.social.altcoins', name: 'Altcoin Speculation Attention', axis: 1, color: '#c9a227', hidden: true },
      ],
      axes: [{ name: 'BTC price', log: true }, { name: 'Risk', min: 0, max: 1 }],
      overlay: { default: 'btc', axis: 0 }, zones: RISK_ZONES(1), headline: 'btc.risk.social', maToggle: false,
      description: 'Each component is the expanding (look-ahead-free) percentile of attention relative to its own recent baseline: ln(30-day average views ÷ 2-year median) for Wikipedia, ln(month ÷ 24-month median) for Google. Social risk averages eight components: Bitcoin, Ethereum and Cryptocurrency on each source, plus the Influencer Attention Index and Altcoin Speculation Attention. ITC also uses app-store rank and X followers, which have no free history; YouTube joins once a key has collected 90 days.',
    }) },
  { id: 'macro-attention', title: 'Recession & Crash Attention', group: 'Social', sub: 'Macro Sentiment', blurb: 'Wikipedia views of "Recession" and "Stock market crash" vs the S&P 500.',
    render: S({
      title: 'Public Attention: Recession & Stock Market Crash',
      lines: [
        { id: 'social.wiki.recession', name: 'Wikipedia: Recession', axis: 1, color: C.red, ma: true },
        { id: 'social.wiki.stock_market_crash', name: 'Wikipedia: Stock market crash', axis: 1, color: C.orange, ma: true },
        { id: 'social.wiki.gold', name: 'Wikipedia: Gold as an investment', axis: 1, color: C.yellow, ma: true, hidden: true },
      ],
      axes: [{ name: 'S&P 500', log: true }, { name: 'Views per day (log)', log: true }],
      overlay: { default: 'spx', axis: 0 }, maToggle: true,
      description: 'Spikes in public attention to "recession" and "stock market crash" tend to come near panic lows (2020, 2022), a contrarian sentiment gauge.',
    }) },

  // ---------------- Ratios ----------------
  { id: 'spx-gold', title: 'S&P 500 / Gold', group: 'Ratios', sub: 'Cross-Asset', blurb: "Cowen's primary risk-appetite gauge.", render: () => <RatioChart key="sg" num="spx" den="gold" /> },
  { id: 'btc-gold', title: 'Bitcoin / Gold', group: 'Ratios', sub: 'Cross-Asset', blurb: 'BTC valued in ounces of gold.', render: () => <RatioChart key="bg" num="btc" den="gold" /> },
  { id: 'btc-spx', title: 'Bitcoin / S&P 500', group: 'Ratios', sub: 'Cross-Asset', blurb: 'BTC vs equities.', render: () => <RatioChart key="bs" num="btc" den="spx" /> },
  { id: 'eth-btc', title: 'ETH / BTC', group: 'Ratios', sub: 'Crypto Pairs', blurb: 'Ethereum priced in Bitcoin.', render: () => <RatioChart key="eb" num="eth" den="btc" /> },
  { id: 'gold-silver', title: 'Gold / Silver', group: 'Ratios', sub: 'Metals', blurb: 'Gold/silver ratio.', render: () => <RatioChart key="gs" num="gold" den="silver" /> },
  { id: 'breadth', title: 'Equal Weight / Cap Weight', group: 'Ratios', sub: 'Breadth', blurb: 'RSP / S&P 500 market breadth.', render: () => <RatioChart key="rs" num="rsp" den="spx" /> },
  { id: 'spx-m2', title: 'S&P 500 / M2 Money Supply', group: 'Ratios', sub: 'Money Supply', blurb: 'Equities priced in money supply: real gains vs money printing.', render: () => <RatioChart key="sm2" num="spx" den="fred.M2SL" /> },
  { id: 'btc-m2', title: 'Bitcoin / M2 Money Supply', group: 'Ratios', sub: 'Money Supply', blurb: 'Bitcoin relative to M2.', render: () => <RatioChart key="bm2" num="btc" den="fred.M2SL" /> },
  { id: 'gold-m2', title: 'Gold / M2 Money Supply', group: 'Ratios', sub: 'Money Supply', blurb: 'Gold relative to M2.', render: () => <RatioChart key="gm2" num="gold" den="fred.M2SL" /> },
  { id: 'xle-spx', title: 'Energy / S&P 500', group: 'Ratios', sub: 'Sectors', blurb: 'XLE energy stocks relative to the S&P 500.', render: () => <RatioChart key="xs" num="xle" den="spx" /> },

  // ---------------- Economy / Rates & Credit ----------------
  { id: 'net-liquidity', title: 'Fed Net Liquidity', group: 'Economy', sub: 'Liquidity', blurb: 'Fed assets − TGA − reverse repo.',
    render: S({
      title: 'Fed Net Liquidity',
      lines: [
        { id: 'macro.net_liquidity', name: 'Net liquidity ($T)', axis: 1, color: C.green, width: 1.5 },
        { id: 'fred.WALCL', name: 'Fed total assets ($T)', axis: 1, color: '#8b8d93', dashed: true, hidden: true, transform: scale(1e-6) },
      ],
      axes: [{ name: 'Price', log: true }, { name: 'USD trillions' }],
      overlay: { default: 'btc', axis: 0 }, headline: 'macro.net_liquidity', start: '2008-01-01',
      description: 'Net liquidity = Fed balance sheet (WALCL) − Treasury General Account (WTREGEN) − overnight reverse repo (RRPONTSYD, converted from billions). A popular proxy for dollar liquidity reaching markets.',
    }) },
  { id: 'm2', title: 'M2 Money Supply YoY', group: 'Economy', sub: 'Liquidity', blurb: 'US M2 growth.',
    render: S({
      title: 'M2 Money Supply — Year-over-Year',
      lines: [{ id: 'macro.m2_yoy', name: 'M2 YoY %', axis: 1, color: C.green }],
      axes: [{ name: 'Price', log: true }, { name: 'YoY %', format: pctFmt }],
      overlay: { default: 'btc', axis: 0 }, recessions: true, hLines: [{ y: 0, axis: 1 }], start: '1990-01-01', headline: 'macro.m2_yoy',
      description: 'Cowen watches the slope and turning points of money growth: last cycle BTC peaked before M2 growth rolled over and bottomed shortly after it peaked.',
    }) },
  { id: 'fed-vs-2y', title: 'Fed Funds vs 2-Year Yield', group: 'Rates & Credit', sub: 'Interest Rates', blurb: 'Is policy restrictive vs the market?',
    render: K({
      title: 'Fed Funds Rate vs 2-Year Treasury', start: '1990-01-01', recessions: true, headline: 'macro.ff_minus_2y',
      panels: [
        { lines: [{ id: 'fred.DFF', name: 'Effective fed funds', color: C.orange }, { id: 'fred.DGS2', name: '2Y Treasury', color: C.blue }], axis: { name: '%' }, weight: 1.4 },
        { lines: [{ id: 'macro.ff_minus_2y', name: 'Fed funds − 2Y', color: C.red, area: true }], axis: { name: 'pp' }, hLines: [0] },
      ],
      description: 'Cowen: the Fed follows the 2-year. Fed funds above the 2Y (positive spread) = policy restrictive relative to the market; durable risk-on expansions need it clearly accommodative.',
    }) },
  { id: 'yield-curve', title: 'Yield Curve', group: 'Rates & Credit', sub: 'Interest Rates', blurb: '10Y−2Y and 10Y−3M spreads.',
    render: K({
      title: 'Treasury Yield Curve Spreads', start: '1978-01-01', recessions: true, headline: 'fred.T10Y3M',
      panels: [
        { lines: [{ id: 'fred.DGS10', name: '10Y', color: C.blue }, { id: 'fred.DGS2', name: '2Y', color: C.orange }, { id: 'fred.DFII10', name: '10Y real (TIPS)', color: C.green }], axis: { name: '%' } },
        { lines: [{ id: 'fred.T10Y2Y', name: '10Y − 2Y', color: C.red }, { id: 'fred.T10Y3M', name: '10Y − 3M', color: C.purple }], axis: { name: 'pp' }, hLines: [0] },
      ],
      description: 'Recessions (grey) tend to arrive as the curve re-steepens after an inversion, not at the deepest inversion.',
    }) },
  { id: 'real-yield', title: 'Real Yields vs Gold', group: 'Rates & Credit', sub: 'Interest Rates', blurb: '10Y TIPS yield (inverted) vs gold.',
    render: S({
      title: '10-Year Real Yield vs Gold',
      lines: [{ id: 'fred.DFII10', name: '10Y real yield (TIPS)', axis: 1, color: C.green }],
      axes: [{ name: 'Gold', log: true }, { name: 'Real yield % (inverted)', inverse: true }],
      overlay: { default: 'gold', axis: 0 }, headline: 'fred.DFII10',
      description: 'Real yields are gold\'s opportunity cost. Axis inverted: a rising green line = falling real yields. Cowen wants real yields to ease and gold to strengthen against equities before turning constructive.',
    }) },
  { id: 'labor', title: 'Labor Market', group: 'Economy', sub: 'Employment', blurb: 'Unemployment, claims, payrolls YoY.',
    render: K({
      title: 'Labor Market Dashboard', start: '1970-01-01', recessions: true, height: 720, headline: 'fred.UNRATE',
      panels: [
        { lines: [{ id: 'fred.UNRATE', name: 'Unemployment rate %', color: C.red }], axis: { name: '%' } },
        { lines: [{ id: 'macro.claims_4wk', name: 'Initial claims (4-wk avg)', color: C.orange, transform: scale(1e-3) }], axis: { name: 'thousands (log)', log: true }, hLines: [300] },
        { lines: [{ id: 'macro.payrolls_yoy', name: 'Nonfarm payrolls YoY %', color: C.blue }], axis: { name: '%' }, hLines: [0] },
      ],
      description: 'Cowen\'s labor checklist: no recession until initial claims are printing above ~300K (dashed line); recessions coincide with YoY payroll growth turning negative; watch for a non-linear rise in unemployment. The stock market tends to bottom before unemployment peaks.',
    }) },
  { id: 'labor-warning', title: 'Labor Market Early Warning Score', group: 'Economy', sub: 'Employment', blurb: 'Six labour signals that have flagged unemployment going non-linear ahead of time, with the S&P around each break.',
    render: () => <LaborWarning /> },
  { id: 'labor-leading', title: 'Labor Market — Early Warnings', group: 'Economy', sub: 'Employment', blurb: 'Continued claims, temp help and JOLTS layoffs.',
    render: K({
      title: 'Labor Market — Early Warning Signs', start: '1990-01-01', recessions: true, height: 720, headline: 'fred.CCSA',
      panels: [
        { lines: [{ id: 'fred.CCSA', name: 'Continued claims (thousands)', color: C.orange, transform: scale(1e-3) }], axis: { name: 'thousands (log)', log: true } },
        { lines: [{ id: 'macro.temp_help_yoy', name: 'Temporary help employment YoY %', color: C.purple }], axis: { name: 'YoY %' }, hLines: [0] },
        { lines: [{ id: 'fred.JTSLDL', name: 'JOLTS layoffs & discharges (thousands)', color: C.red }], axis: { name: 'thousands' } },
      ],
      description: 'The labour checks Cowen adds on top of the headline numbers: continued claims (people still on unemployment benefits, a sign of how hard re-hiring is), temporary-help employment (firms cut temps before permanent staff, so it has turned down ahead of recessions), and JOLTS layoffs & discharges (from Dec 2000). FRED data; grey = NBER recessions.',
      usage: 'Watch for all three turning together: continued claims rising, temp help shrinking year on year and layoffs climbing. Cowen\'s invalidation for a soft landing is rising layoffs alongside widening credit spreads (see Credit Spreads).',
    }) },
  { id: 'jolts', title: 'Job Openings per Unemployed', group: 'Economy', sub: 'Employment', blurb: 'JOLTS openings / unemployed persons.',
    render: S({
      title: 'Job Openings per Unemployed Person',
      lines: [{ id: 'macro.openings_per_unemployed', name: 'Openings per unemployed', color: C.green, width: 1.5 }],
      axes: [{ name: 'ratio' }], recessions: true, hLines: [{ y: 1 }], headline: 'macro.openings_per_unemployed',
    }) },
  { id: 'sahm', title: 'Sahm Rule', group: 'Economy', sub: 'Employment', blurb: 'Real-time Sahm recession indicator.',
    render: S({
      title: 'Sahm Rule Recession Indicator (real-time)',
      lines: [{ id: 'fred.SAHMREALTIME', name: 'Sahm rule', color: C.red, width: 1.4 }],
      axes: [{ name: 'pp' }], recessions: true, hLines: [{ y: 0.5, label: '0.5 trigger' }], headline: 'fred.SAHMREALTIME',
    }) },
  { id: 'inflation', title: 'Inflation', group: 'Economy', sub: 'Prices', blurb: 'CPI, core CPI, core PCE vs fed funds.',
    render: K({
      title: 'Inflation vs Policy Rate', start: '1990-01-01', recessions: true, headline: 'macro.core_pce_yoy',
      panels: [
        { lines: [{ id: 'macro.cpiaucsl_yoy', name: 'CPI YoY', color: C.red }, { id: 'macro.cpilfesl_yoy', name: 'Core CPI YoY', color: C.orange }, { id: 'macro.core_pce_yoy', name: 'Core PCE YoY', color: C.yellow },
          { id: 'macro.ppifis_yoy', name: 'PPI final demand YoY (from 2010)', color: C.purple, dashed: true },
          { id: 'macro.ppiaco_yoy', name: 'PPI all commodities YoY', color: '#8b8d93', dashed: true, hidden: true }], axis: { name: '%' }, hLines: [2], weight: 1.4 },
        { lines: [{ id: 'fred.FEDFUNDS', name: 'Fed funds', color: C.blue }, { id: 'macro.real_fed_funds', name: 'Real fed funds (vs core PCE)', color: C.green }], axis: { name: '%' }, hLines: [0] },
      ],
      description: 'Cowen separates supply-driven (oil) inflation from demand-driven inflation — the former puts the Fed in "checkmate". Producer prices (PPI, dashed) lead consumer prices because input costs pass through with a lag. A positive real fed funds rate = restrictive policy.',
    }) },
  { id: 'oil', title: 'Oil & the Business Cycle', group: 'Metals & Commodities', sub: 'Energy', blurb: 'WTI since 1946 with recessions, year-on-year and weekly moves, and the 10-year yield.',
    render: K({
      title: 'WTI Crude Oil and the Business Cycle', start: '1960-01-01', recessions: true, height: 860, headline: 'wti.price',
      panels: [
        { lines: [{ id: 'fred.WTISPLC', name: 'WTI monthly average ($/bbl, from 1946)', color: C.orange, width: 1.2 }, { id: 'wti.price', name: 'WTI futures (daily)', color: C.yellow, hidden: true }], axis: { name: '$/barrel (log)', log: true }, weight: 1.3 },
        { lines: [{ id: 'fred.WTISPLC', name: 'WTI YoY %', color: C.red, area: true, transform: yoy }, { id: 'macro.cpiaucsl_yoy', name: 'CPI YoY %', color: C.blue, hidden: true }], axis: { name: 'YoY %' }, hLines: [0, 50, 100] },
        { lines: [{ id: 'oil.wti_chg_1w', name: 'WTI weekly % change', color: C.orange, step: true }], axis: { name: '% week' }, hLines: [0, 20, -20] },
        { lines: [{ id: 'fred.DGS10', name: '10Y Treasury yield %', color: C.blue }], axis: { name: '%' } },
      ],
      description: 'West Texas Intermediate crude: FRED monthly average from 1946 (daily futures available as a hidden line), its year-over-year change, its week-over-week change and the 10-year Treasury yield. Oil roughly doubling within a year came before the 1973, 1979, 1990, 2000 and 2008 recessions (grey). The −$37 print of 20 April 2020 (a contract-expiry squeeze) is left out of the daily data so log scales and ratios work.',
      usage: 'Cowen treats a late-cycle oil spike as "the beginning of the end": supply-driven inflation the Fed cannot cut its way out of, hitting consumers as growth slows. The speed matters more than the level (the weekly panel; +35% in one week in March 2026 was the largest since 1983). Oil has also peaked before the 10-year yield: about 5 weeks earlier in 2018 and 4 months in 2022, so oil rolling over is an early sign yields will follow.',
    }) },
  { id: 'housing', title: 'Housing', group: 'Economy', sub: 'Housing', blurb: 'Case-Shiller home prices, starts, units under construction, mortgage rate.',
    render: K({
      title: 'Housing Market', start: '1975-01-01', recessions: true, height: 720, headline: 'macro.case_shiller_yoy',
      panels: [
        { lines: [{ id: 'macro.case_shiller_yoy', name: 'Case-Shiller national home prices YoY %', color: C.orange }], axis: { name: 'YoY %' }, hLines: [0] },
        { lines: [{ id: 'fred.HOUST', name: 'Housing starts (thousands, SAAR)', color: C.blue }, { id: 'fred.UNDCONTSA', name: 'Units under construction (thousands, SAAR)', color: C.green }], axis: { name: 'thousands' } },
        { lines: [{ id: 'fred.MORTGAGE30US', name: '30-year mortgage rate %', color: C.red }], axis: { name: '%' } },
      ],
      description: 'S&P CoreLogic Case-Shiller US national home price index (year over year, from 1988), new housing starts and units under construction (seasonally adjusted annual rates), and the Freddie Mac 30-year mortgage rate. All FRED.',
      usage: 'Housing is among the most rate-sensitive parts of the economy. Starts usually roll over first; units under construction follow and are what keep construction jobs going, so a falling under-construction count has preceded slowdowns in construction employment. Cowen also watches home prices for signs that high mortgage rates are finally biting.',
    }) },
  { id: 'policy-uncertainty', title: 'Economic Policy Uncertainty', group: 'Economy', sub: 'Uncertainty', blurb: 'Baker-Bloom-Davis newspaper index vs the S&P 500.',
    render: S({
      title: 'US Economic Policy Uncertainty (30-day average)',
      lines: [{ id: 'fred.USEPUINDXD', name: 'Policy uncertainty, 30D avg', axis: 1, color: C.purple, transform: ma(30) }],
      axes: [{ name: 'S&P 500', log: true }, { name: 'Index (log)', log: true }],
      overlay: { default: 'spx', axis: 0 }, recessions: true, start: '1985-01-01', headline: 'fred.USEPUINDXD',
      description: 'The Baker, Bloom & Davis daily Economic Policy Uncertainty index for the US (FRED), from the share of newspaper articles that mention the economy, policy and uncertainty together. Smoothed with a 30-day average because the daily series is very noisy.',
      usage: 'Spikes accompany shocks: 9/11, 2008, the 2020 lockdowns and the 2025 tariff announcements. Very high readings have tended to come near equity lows rather than highs.',
    }) },
  { id: 'business-cycle', title: 'ITC Business Cycles Model', group: 'Economy', sub: 'Business Cycle', blurb: '(SPX / UNRATE²) × policy rate × CPI YoY / M2.',
    render: S({
      title: 'ITC Business Cycles Model',
      lines: [{ id: 'macro.business_cycle', name: 'Business cycles model', axis: 1, color: C.orange, width: 1.4 }],
      axes: [{ name: 'Price', log: true }, { name: 'Index' }],
      overlay: { default: 'spx', axis: 0 }, recessions: true, start: '1965-01-01', headline: 'macro.business_cycle',
      description: 'Exact formula from Cowen\'s March 2026 memo: (S&P 500 / unemployment²) × policy rate × CPI YoY, normalised by M2. Sustained declines line up with slowdowns and recessions (grey). It collapses mechanically when rates are near zero (2009–15, 2020–21).',
    }) },
  { id: 'credit', title: 'Credit Spreads & Financial Conditions', group: 'Rates & Credit', sub: 'Credit', blurb: 'Baa spread, HY/CCC OAS, NFCI.',
    render: K({
      title: 'Credit Spreads & Financial Conditions', start: '1990-01-01', recessions: true, headline: 'fred.BAA10Y',
      panels: [
        { lines: [{ id: 'fred.BAA10Y', name: "Moody's Baa − 10Y", color: C.orange }, { id: 'fred.BAMLH0A0HYM2', name: 'High yield OAS (since 2023)', color: C.red }, { id: 'fred.BAMLC0A0CM', name: 'Investment grade OAS (since 2023)', color: C.blue },
          { id: 'fred.BAMLH0A3HYC', name: 'CCC & lower OAS (since 2023)', color: '#e0607e', dashed: true }], axis: { name: 'Spread (%)' }, weight: 1.3 },
        { lines: [{ id: 'fred.NFCI', name: 'Chicago Fed NFCI', color: C.blue }, { id: 'fred.STLFSI4', name: 'St. Louis stress index', color: C.purple }], axis: { name: 'index' }, hLines: [0] },
      ],
      description: 'Cowen\'s invalidation for his equity call: rising layoffs together with widening broad credit spreads. NFCI above zero = tighter-than-average financial conditions. (FRED now only carries ~3 years of the ICE BofA HY series; Baa−10Y provides the long history.)',
    }) },
  { id: 'dollar', title: 'US Dollar Index', group: 'Rates & Credit', sub: 'Dollar', blurb: 'DXY with gold overlay.',
    render: S({
      title: 'US Dollar Index (DXY)',
      lines: [{ id: 'dxy.price', name: 'DXY', axis: 1, color: C.green, width: 1.4, ma: true }],
      axes: [{ name: 'Overlay', log: true }, { name: 'DXY' }],
      overlay: { default: 'gold', axis: 0 }, maToggle: true, start: '2000-01-01', headline: 'dxy.price',
      description: 'A strong dollar tightens global financial conditions and is a headwind for gold and crypto. Cowen stayed long the dollar through 2026 while the US yield advantage held.',
    }) },

  // ---------------- Stocks / Metals ----------------
  { id: 'tradfi-mas', title: 'Indexes, Stocks & Metals', group: 'Stocks', sub: 'Prices', blurb: 'Any asset with long-term moving averages.',
    render: () => <AssetPrice key="spx" defaultAsset="spx" /> },
  { id: 'tradfi-ytd', title: 'S&P 500 Year-To-Date ROI', group: 'Stocks', sub: 'Seasonality', blurb: 'Midterm-year seasonality for equities.',
    render: () => <YtdRoi key="spxytd" defaultAsset="spx" /> },
  { id: 'gold-ytd', title: 'Gold Year-To-Date ROI', group: 'Metals & Commodities', sub: 'Seasonality', blurb: 'Gold seasonality by year.',
    render: () => <YtdRoi key="goldytd" defaultAsset="gold" /> },
  { id: 'presidential-cycle', title: 'Presidential Cycle Returns', group: 'Stocks', sub: 'Presidential Cycle', blurb: 'Average return by year of the term, and a monthly-return heatmap since 1928.',
    render: () => <PresidentialCycle key="pc" defaultAsset="spx" /> },
  { id: 'politics', title: 'Politics & Markets (Party & Congress)', group: 'Stocks', sub: 'Presidential Cycle', blurb: 'Returns by party, unified vs split government, and after midterms that change control.',
    render: () => <PoliticalRegimes key="pol" defaultAsset="spx" /> },
  { id: 'gold-long', title: 'Gold Since 1833', group: 'Metals & Commodities', sub: 'Gold', blurb: 'Long-run gold price (monthly before 2000, daily after).',
    render: S({
      title: 'Gold Price — Long-Run History',
      lines: [{ id: 'gold.price', name: 'Gold (USD/oz)', color: C.yellow, width: 1.4 }],
      axes: [{ name: 'USD per ounce (log)', log: true, format: usdFmt }], recessions: true,
      scaleToggles: [{ axis: 0, label: 'Price Scale' }], headline: 'gold.price', headlineFmt: (v) => usdFmt(v),
      description: 'Gold price history from 1833. Before 1960 each year shows that year\'s annual average repeated for every month (Timothy Green via datasets/gold-prices), so short-term moves before 1960 are not real. From 1960 to Aug 2000 it is the World Bank monthly average London price, then daily COMEX front-month futures. The long history powers the S&P 500 / Gold ratio back to 1928. Note the fixed-price eras: $20.67 until 1934 and $35 under Bretton Woods until 1971; seasonality and event charts only use gold from 1972.',
    }) },
  { id: 'vix', title: 'VIX', group: 'Stocks', sub: 'Volatility', blurb: 'Equity implied volatility.',
    render: S({
      title: 'CBOE Volatility Index (VIX)',
      lines: [{ id: 'vix.price', name: 'VIX', axis: 1, color: C.red, ma: true }],
      axes: [{ name: 'S&P 500', log: true }, { name: 'VIX' }],
      overlay: { default: 'spx', axis: 0 }, maToggle: true, start: '1990-01-01', headline: 'vix.price',
    }) },
  // ---------------- Expansion: Crypto ----------------
  { id: 'btc-ma-ladder', title: 'Bitcoin Moving-Average Ladder', group: 'Price Metrics', sub: 'Moving Averages', blurb: '20, 50, 100, 200 and 300-week averages: where each cycle found support.',
    render: S({
      title: 'Bitcoin Weekly Moving-Average Ladder',
      lines: [
        { id: 'btc.sma.20w', name: '20W SMA', color: C.green, width: 1.2 },
        { id: 'btc.sma.50w', name: '50W SMA', color: C.yellow, width: 1.2 },
        { id: 'btc.sma.100w', name: '100W SMA', color: C.orange, width: 1.2 },
        { id: 'btc.sma.200w', name: '200W SMA', color: C.red, width: 1.4 },
        { id: 'btc.sma.300w', name: '300W SMA', color: C.purple, width: 1.4 },
      ],
      axes: [{ name: 'Price', log: true, format: usdFmt }], overlay: { default: 'btc', axis: 0 }, start: '2012-01-01', headline: 'btc.sma.200w', headlineFmt: (v) => usdFmt(v),
      description: 'Cowen walks down this ladder in every bear market: losing the 20W/50W ends the bull phase, the 100W is the first real support, and cycle lows have come at or just under the 200W SMA (2015, 2018, 2022). The 300W SMA has acted as the floor below that.',
      usage: 'Look at where price sits on the ladder rather than at any one line. Each rung lost in a bear has historically meant the next one gets tested.',
    }) },
  { id: 'eth-logreg', title: 'Ethereum Logarithmic Regression', group: 'Price Metrics', sub: 'Logarithmic Regression', blurb: 'ETH fair-value trend with 5% / 95% bands, projected to 2030.',
    render: S({
      title: 'Ethereum Logarithmic Regression',
      lines: [
        { id: 'eth.logreg.fair', name: 'Fair value', color: C.yellow, width: 1.3 },
        { id: 'eth.logreg.upper', name: 'Upper band (95%)', color: C.red, dashed: true },
        { id: 'eth.logreg.lower', name: 'Lower band (5%)', color: C.green, dashed: true },
      ],
      axes: [{ name: 'Price', log: true, format: usdFmt }], overlay: { default: 'eth', axis: 0 }, start: '2016-01-01', headline: 'eth.price', headlineFmt: (v) => usdFmt(v),
      description: 'log10(ETH price) regressed on log(days since the July 2015 launch), with bands at the 5th and 95th percentiles of the residuals. The same diminishing-returns idea Cowen applies to Bitcoin.',
      usage: 'Treat the lower band as value and the upper band as euphoria. With only two full cycles, the bands are much less certain than Bitcoin\'s.',
    }) },
  { id: 'alt-btc', title: 'Altcoins / Bitcoin', group: 'Price Metrics', sub: 'Market Capitalization', blurb: 'Altcoin market cap (ex-stablecoins) priced in BTC: is it alt season?',
    render: K({
      title: 'Altcoins vs Bitcoin', start: '2017-01-01', headline: 'crypto.alt_btc',
      panels: [
        { lines: [{ id: 'crypto.alt_btc', name: 'TOTAL3 ex-stables / BTC', color: C.purple }, { id: 'crypto.alt_eth_btc', name: 'TOTAL2 ex-stables / BTC (incl. ETH)', color: C.cyan, hidden: true }], axis: { name: 'ratio (log)', log: true }, weight: 1.3 },
        { lines: [{ id: 'crypto.total3_exstable', name: 'Altcoin market cap ex-stablecoins ($bn)', color: C.orange, transform: scale(1e-9) }], axis: { name: '$bn (log)', log: true } },
      ],
      description: 'The market cap of every coin except BTC, ETH and stablecoins, divided by Bitcoin\'s market cap (built from the coins we track, so the level differs from TradingView\'s TOTAL3). Cowen\'s point: altcoins have bled against BTC for most of each cycle, with short bursts of out-performance late in a bull market.',
      usage: 'A rising ratio is an alt season. Cowen generally waits for it to turn rather than trying to call the bottom, because the down-trend has lasted years.',
    }) },
  { id: 'stablecoin-dominance', title: 'Stablecoin Dominance', group: 'Price Metrics', sub: 'Market Capitalization', blurb: 'Stablecoins as % of the whole crypto market, with a 20W/21W band.',
    render: S({
      title: 'Stablecoin Dominance (whole market)',
      lines: [
        { id: 'crypto.stablecoin_dominance_total', name: 'Stablecoin dominance %', axis: 1, color: C.green, width: 1.4 },
        { id: 'crypto.stablecoin_dominance_total', name: '20W SMA', axis: 1, color: C.orange, dashed: true, transform: (p) => weeklyMa(p, 20) },
        { id: 'crypto.stablecoin_dominance_total', name: '21W EMA', axis: 1, color: C.red, dashed: true, transform: (p) => weeklyMa(p, 21, 'ema') },
      ],
      axes: [{ name: 'BTC', log: true }, { name: '% of crypto market' }],
      overlay: { default: 'btc', axis: 0 }, start: '2018-01-01', headline: 'crypto.stablecoin_dominance_total',
      description: 'USDT + USDC + DAI and other stablecoins as a share of total crypto market cap. Money parked in stablecoins is money not in risk assets, so this moves inversely to prices.',
      usage: 'Cowen watches whether stablecoin dominance holds above or breaks below its 20W/21W band: above = risk-off, a break below = money rotating back into coins.',
    }) },

  // ---------------- Expansion: Metals & Commodities ----------------
  { id: 'gold-trend', title: 'Gold Long-Run Trend (since 1971)', group: 'Metals & Commodities', sub: 'Gold', blurb: 'Log regression of gold since the end of the gold peg, with ±1σ/±2σ bands and a z-score.',
    render: K({
      title: 'Gold Long-Run Trend & Z-Score', start: '1971-08-01', recessions: true, headline: 'gold.logreg.z', height: 640,
      panels: [
        { lines: [{ id: 'gold.price', name: 'Gold (USD/oz)', color: C.yellow, width: 1.3 }, { id: 'gold.logreg.fair', name: 'Trend', color: '#c0c0c0', dashed: true },
          { id: 'gold.logreg.up1', name: '+1σ', color: C.orange, dashed: true }, { id: 'gold.logreg.up2', name: '+2σ', color: C.red, dashed: true },
          { id: 'gold.logreg.dn1', name: '−1σ', color: C.cyan, dashed: true }, { id: 'gold.logreg.dn2', name: '−2σ', color: C.blue, dashed: true }], axis: { name: 'USD/oz (log)', log: true }, weight: 1.8 },
        { lines: [{ id: 'gold.logreg.z', name: 'Z-score vs trend', color: C.yellow, area: true }], axis: { name: 'σ' }, hLines: [-2, -1, 0, 1, 2] },
      ],
      description: 'Monthly gold price since August 1971 (when the dollar left gold), fitted with a log-linear trend. The bands are standard deviations of the residuals; the lower panel shows how many σ gold sits from trend. 1980 and 2011 tops came near +2σ; 1999–2001 and 2015 lows near −1σ to −2σ.',
      usage: 'A high z-score doesn\'t mean gold must fall, but it has meant forward returns were weaker and drawdowns deeper. Low readings have been the best long-run entries.',
    }) },
  { id: 'gold-band', title: 'Gold Monthly Bull-Market Band', group: 'Metals & Commodities', sub: 'Gold', blurb: '20-month SMA and 21-month EMA: the monthly trend line Cowen uses for metals.',
    render: S({
      title: 'Gold — 20M SMA / 21M EMA Band',
      lines: [{ id: 'gold.sma.20m', name: '20M SMA', color: C.orange, width: 1.3 }, { id: 'gold.ema.21m', name: '21M EMA', color: C.red, width: 1.3 }],
      axes: [{ name: 'USD/oz (log)', log: true, format: usdFmt }], overlay: { default: 'gold', axis: 0 }, start: '1975-01-01', recessions: true, headline: 'gold.sma.20m', headlineFmt: (v) => usdFmt(v),
      description: 'The monthly version of the bull-market support band. Gold\'s multi-year bull markets (1970s, 2001–11, 2019 on) held above it; the 1980–2001 and 2011–15 bears stayed below it.',
      usage: 'Monthly closes back above the band after a long bear have marked new secular uptrends. Pull-backs to the band are where bulls defend.',
    }) },
  { id: 'silver-band', title: 'Silver Monthly Bull-Market Band', group: 'Metals & Commodities', sub: 'Silver', blurb: '20-month SMA and 21-month EMA for silver.',
    render: S({
      title: 'Silver — 20M SMA / 21M EMA Band',
      lines: [{ id: 'silver.sma.20m', name: '20M SMA', color: C.orange, width: 1.3 }, { id: 'silver.ema.21m', name: '21M EMA', color: C.red, width: 1.3 }],
      axes: [{ name: 'USD/oz (log)', log: true }], overlay: { default: 'silver', axis: 0 }, start: '1970-01-01', recessions: true, headline: 'silver.sma.20m',
      description: 'Silver against its monthly trend band (World Bank monthly averages from 1960, futures from 2000). Silver usually lags gold early in a metals bull and then outruns it.',
      usage: 'Compare with the gold band and the Gold / Silver ratio: silver reclaiming its band while the ratio falls has been the late-stage metals signal.',
    }) },
  { id: 'gold-sequence', title: 'Gold, the Dollar & Yields', group: 'Metals & Commodities', sub: 'Gold', blurb: 'Gold alongside DXY, the 10-year yield and real yields: the sequence Cowen watches.',
    render: K({
      title: 'Gold vs the Dollar, Nominal and Real Yields', start: '2003-01-01', recessions: true, height: 760, headline: 'gold.price',
      panels: [
        { lines: [{ id: 'gold.price', name: 'Gold', color: C.yellow }], axis: { name: 'USD/oz (log)', log: true }, weight: 1.4 },
        { lines: [{ id: 'dxy.price', name: 'US Dollar Index', color: C.green }], axis: { name: 'DXY' } },
        { lines: [{ id: 'fred.DGS10', name: '10Y Treasury yield', color: C.blue }, { id: 'fred.DFII10', name: '10Y real yield (TIPS)', color: C.cyan }], axis: { name: '%' }, hLines: [0] },
      ],
      description: 'Gold\'s two main headwinds are a strong dollar and high real yields. Cowen\'s sequence for gold bull runs: the dollar tops, yields roll over, and gold breaks out (most clearly 2018–20). Since 2022 gold has risen despite high real yields, helped by central-bank buying.',
      usage: 'Use it to check whether a gold rally has macro support. A falling dollar and falling real yields together have been the strongest backdrop.',
    }) },
  { id: 'metals-board', title: 'Metals Performance Board', group: 'Metals & Commodities', sub: 'Performance', blurb: 'Gold, silver, platinum, palladium, copper and miners: returns, drawdown and risk.',
    render: () => <PerformanceBoard key="metals" title="Metals Performance" ids={['gold', 'silver', 'platinum', 'palladium', 'copper', 'gdx']}
      description={<p>Returns over each period (3Y and 5Y are annualised), distance from the 1-year high and trend risk for the main metals and gold miners (GDX). Prices are front-month futures.</p>}
      usage={<p>Cowen&apos;s metals order of play: gold leads, silver and miners follow, and copper reflects growth more than money. Miners out-running gold has been a sign of a healthy metals bull.</p>} /> },
  { id: 'commodities-board', title: 'Commodities Performance Board', group: 'Metals & Commodities', sub: 'Performance', blurb: 'Oil, gas, metals, uranium and the broad commodity index side by side.',
    render: () => <PerformanceBoard key="cmdty" title="Commodities Performance"
      ids={['wti', 'brent', 'natgas', 'heatoil', 'rbob', 'gold', 'silver', 'platinum', 'copper', 'corn', 'wheat', 'soybeans', 'coffee', 'sugar', 'cocoa', 'cattle', 'gsci', 'dbc', 'ura', 'xle']}
      
            description={<p>Front-month futures for energy, metals, grains, softs and cattle, plus the S&amp;P GSCI index, the DBC commodity ETF, uranium miners (URA) and energy stocks (XLE). Front-month prices jump at contract rolls, so short-term returns can be noisy.</p>}
      usage={<p>Broad commodity strength late in a cycle feeds inflation and keeps the Fed tight. Energy leading everything else has often been the late-cycle pattern.</p>} /> },
  { id: 'energy', title: 'Energy: Brent, Natural Gas & Gasoline', group: 'Metals & Commodities', sub: 'Energy', blurb: 'Brent and WTI, Henry Hub natural gas and US retail gasoline.',
    render: K({
      title: 'Energy Prices', start: '1997-01-01', recessions: true, height: 720, headline: 'fred.DCOILBRENTEU',
      panels: [
        { lines: [{ id: 'fred.DCOILBRENTEU', name: 'Brent ($/bbl)', color: C.orange }, { id: 'fred.DCOILWTICO', name: 'WTI ($/bbl)', color: C.yellow, hidden: true }], axis: { name: '$/bbl (log)', log: true }, weight: 1.3 },
        { lines: [{ id: 'fred.DHHNGSP', name: 'Henry Hub natural gas ($/MMBtu)', color: C.cyan }], axis: { name: '$/MMBtu (log)', log: true } },
        { lines: [{ id: 'fred.GASREGW', name: 'US regular gasoline ($/gal)', color: C.red }], axis: { name: '$/gal' } },
      ],
      description: 'Daily spot prices from the US Energy Information Administration (via FRED) and the weekly US average price of regular gasoline. Brent is the global benchmark; WTI the US one.',
      usage: 'Gasoline is the energy price consumers feel. Sharp rises squeeze spending and lift inflation expectations, the supply-driven inflation Cowen says the Fed can\'t fix.',
    }) },

  // ---------------- Expansion: Stocks ----------------
  { id: 'us-indexes-board', title: 'US Indexes Performance Board', group: 'Stocks', sub: 'Performance', blurb: 'S&P, Nasdaq, Dow, small- and mid-caps and equal weight compared.',
    render: () => <PerformanceBoard key="usidx" title="US Indexes Performance" ids={['spx', 'ndx', 'dji', 'rut', 'ijr', 'mdy', 'rsp']}
      description={<p>Large caps, tech, the Dow, small caps (Russell 2000, S&amp;P 600), mid caps (S&amp;P 400) and the equal-weight S&amp;P 500.</p>}
      usage={<p>Cowen watches breadth: when small caps and the equal-weight index lag the cap-weighted S&amp;P for a long time, the rally is narrow and depends on a few mega-caps.</p>} /> },
  { id: 'sectors-board', title: 'Sector Performance Board', group: 'Stocks', sub: 'Performance', blurb: 'All 11 S&P sectors plus semis, regional banks and homebuilders.',
    render: () => <PerformanceBoard key="sect" title="Sector Performance" ids={['spx', 'xlk', 'xlc', 'xly', 'xlf', 'xli', 'xlv', 'xlp', 'xlu', 'xle', 'xlb', 'xlre', 'smh', 'kre', 'itb']}
      description={<p>SPDR sector ETFs (price only), with semiconductors (SMH), regional banks (KRE) and homebuilders (ITB).</p>}
      usage={<p>Defensives (staples, utilities, health care) leading while cyclicals (discretionary, industrials, banks, homebuilders) lag has tended to come before economic slowdowns. Click the 3M or 6M heading to sort by recent leadership.</p>} /> },
  { id: 'global-board', title: 'Global Markets Performance Board', group: 'Stocks', sub: 'Performance', blurb: 'US, UK, Europe, Japan, Hong Kong, China and emerging markets.',
    render: () => <PerformanceBoard key="glob" title="Global Markets Performance" ids={['spx', 'ndx', 'ftse', 'dax', 'stoxx50', 'nikkei', 'hsi', 'shanghai', 'eem']}
      description={<p>Major world indexes in local currency (EEM is in US dollars). A strong dollar flatters US returns relative to the rest of the world.</p>}
      usage={<p>Global leadership rotates over multi-year cycles. Compare with the US Dollar Index: non-US markets have tended to outperform when the dollar is weakening.</p>} /> },
  { id: 'roi-recession', title: 'ROI After Recession Start', group: 'Stocks', sub: 'Business Cycle', blurb: 'Asset paths from the start of each NBER recession since 1929.',
    render: () => <EventRoi key="recs" defaultSet="recessions" defaultAsset="spx" /> },
  { id: 'roi-first-cut', title: 'ROI After First Rate Cut', group: 'Stocks', sub: 'Business Cycle', blurb: 'Asset paths after the first cut of each easing cycle.',
    render: () => <EventRoi key="cuts" defaultSet="cuts" defaultAsset="spx" /> },
  { id: 'correlations', title: 'Cross-Asset Correlations', group: 'Stocks', sub: 'Cross-Asset', blurb: 'Heat map of weekly-return correlations across crypto, stocks, metals, bonds and the dollar.',
    render: () => <CorrelationMatrix key="corr" /> },

  // ---------------- Expansion: Economy ----------------
  { id: 'recession-check', title: 'Correction or Recession? Checklist', group: 'Economy', sub: 'Business Cycle', blurb: 'Eight traffic-light signals that separate ordinary corrections from recessionary bear markets.',
    render: () => <RecessionCheck /> },
  { id: 'state-breadth', title: 'State Labour Market Breadth', group: 'Economy', sub: 'Employment', blurb: 'How many US states have triggered the Sahm rule, and how widespread rising unemployment and claims are.',
    render: K({
      title: 'Labour Market Breadth Across the 50 States', start: '1976-01-01', recessions: true, height: 720, headline: 'macro.states.sahm_count',
      panels: [
        { lines: [{ id: 'macro.states.sahm_count', name: 'States with Sahm rule triggered', color: C.red, area: true, step: true }], axis: { name: 'states (of 51)' }, hLines: [10, 20], weight: 1.3 },
        { lines: [{ id: 'macro.states.ur_rising_pct', name: '% of states with unemployment above a year ago', color: C.orange }], axis: { name: '%' }, hLines: [50] },
        { lines: [{ id: 'macro.states.claims_rising_pct', name: '% of states with claims above a year ago (3-mo avg)', color: C.purple }], axis: { name: '%' }, hLines: [50] },
      ],
      description: 'Built from state unemployment rates and initial claims for all 50 states plus DC (BLS / Department of Labor via FRED). The Sahm rule for each state: its 3-month average unemployment rate 0.5pp or more above its 12-month low.',
      usage: 'Cowen tracks the state count because national data can hide spreading weakness. Since 1976, 20 or more states triggering has only happened in or right before a recession; 10–20 is the warning zone.',
    }) },
  { id: 'global-liquidity', title: 'Global Liquidity (Fed + ECB + BoJ)', group: 'Economy', sub: 'Liquidity', blurb: 'Combined central-bank balance sheets in dollars, net of the TGA and reverse repo.',
    render: K({
      title: 'Global Central-Bank Liquidity', start: '2008-01-01', height: 720, headline: 'macro.global_net_liquidity',
      panels: [
        { lines: [{ id: 'btc.price', name: 'Bitcoin', color: C.orange }, { id: 'spx.price', name: 'S&P 500', color: '#c9ccd3', hidden: true }], axis: { name: 'Price (log)', log: true }, weight: 1.2 },
        { lines: [{ id: 'macro.global_net_liquidity', name: 'Global net liquidity ($tn)', color: C.green, width: 1.5 }, { id: 'macro.global_cb_assets', name: 'Global CB assets ($tn)', color: '#8b8d93', dashed: true },
          { id: 'macro.cb_assets.fed', name: 'Fed ($tn)', color: C.blue, hidden: true }, { id: 'macro.cb_assets.ecb', name: 'ECB ($tn)', color: C.purple, hidden: true }, { id: 'macro.cb_assets.boj', name: 'BoJ ($tn)', color: C.red, hidden: true }], axis: { name: 'USD tn' } },
        { lines: [{ id: 'macro.global_net_liquidity_yoy', name: 'Global net liquidity YoY %', color: C.cyan, area: true }], axis: { name: 'YoY %' }, hLines: [0] },
      ],
      description: 'Fed, ECB and Bank of Japan total assets converted to US dollars at market exchange rates, minus the US Treasury General Account and overnight reverse repo. The weekly Fed data sets the dates; ECB and BoJ figures are carried forward between releases.',
      usage: 'Liquidity drives risk assets with a lag. Cowen cautions it is not a timing tool on its own: Bitcoin topped in 2021 while liquidity was still rising. Watch the year-on-year change turning up or down.',
    }) },
  { id: 'labor-detail', title: 'Labour Market Detail', group: 'Economy', sub: 'Employment', blurb: 'Hires, quits and openings; participation; U-6 vs U-3; how long people stay unemployed.',
    render: K({
      title: 'Labour Market Detail', start: '2001-01-01', recessions: true, height: 860, headline: 'fred.U6RATE',
      panels: [
        { lines: [{ id: 'fred.JTSJOL', name: 'Job openings (k)', color: C.green }, { id: 'fred.JTSHIL', name: 'Hires (k)', color: C.blue }, { id: 'fred.JTSQUL', name: 'Quits (k)', color: C.orange }], axis: { name: 'thousands' } },
        { lines: [{ id: 'fred.LNS12300060', name: 'Prime-age (25–54) employment ratio %', color: C.cyan }, { id: 'fred.CIVPART', name: 'Participation rate %', color: C.purple, hidden: true }], axis: { name: '%' } },
        { lines: [{ id: 'fred.U6RATE', name: 'U-6 underemployment %', color: C.red }, { id: 'fred.UNRATE', name: 'U-3 unemployment %', color: C.orange }, { id: 'fred.LNS14000012', name: 'Youth (16–19) unemployment %', color: '#8b8d93', hidden: true }], axis: { name: '%' } },
        { lines: [{ id: 'fred.UEMPMEAN', name: 'Average weeks unemployed', color: C.yellow }], axis: { name: 'weeks' } },
      ],
      description: 'JOLTS openings, hires and quits (from Dec 2000), the prime-age employment-to-population ratio (immune to ageing and participation shifts), the broad U-6 rate (adds part-timers who want full-time work and discouraged workers) and average unemployment duration. All BLS via FRED.',
      usage: 'Quits and hires falling while openings hold up is the "low-hire, low-fire" economy. It turns into a recession when layoffs start (see Early Warning Score). U-6 rising faster than U-3 is an early sign of weakening demand for hours.',
    }) },
  { id: 'inflation-components', title: 'Inflation Components', group: 'Economy', sub: 'Prices', blurb: 'Shelter, core services, core goods, energy and food CPI year-on-year since 1970.',
    render: K({
      title: 'CPI Components (YoY %)', start: '1970-01-01', recessions: true, height: 560, headline: 'macro.cpiaucsl_yoy',
      panels: [
        { lines: [{ id: 'fred.CUSR0000SAH1', name: 'Shelter', color: C.orange, transform: yoy }, { id: 'fred.CUSR0000SASLE', name: 'Services less energy', color: C.red, transform: yoy },
          { id: 'fred.CUSR0000SACL1E', name: 'Core goods', color: C.blue, transform: yoy }, { id: 'fred.CPIUFDSL', name: 'Food', color: C.green, transform: yoy, hidden: true },
          { id: 'fred.CPIENGSL', name: 'Energy', color: C.yellow, transform: yoy, hidden: true }], axis: { name: 'YoY %' }, hLines: [0, 2], weight: 1.5 },
      ],
      description: 'Consumer price index components (BLS via FRED), year on year. Shelter is about a third of CPI and lags market rents by about a year. For the inflation rate the bond market is pricing, see the breakeven in Treasury Yields.',
      usage: 'Cowen separates sticky services inflation from goods and energy. Goods deflating while shelter cools is the soft-landing path; energy spiking is the supply shock that traps the Fed.',
    }) },
  { id: 'growth', title: 'Growth: Retail Sales, Activity & Production', group: 'Economy', sub: 'Growth', blurb: 'Retail sales YoY, Chicago Fed activity index, industrial production and factory hours.',
    render: K({
      title: 'Economic Growth Indicators', start: '1970-01-01', recessions: true, height: 860, headline: 'fred.CFNAIMA3',
      panels: [
        { lines: [{ id: 'fred.CFNAIMA3', name: 'Chicago Fed National Activity Index (3-mo avg)', color: C.cyan, area: true }], axis: { name: 'index' }, hLines: [0, -0.7] },
        { lines: [{ id: 'fred.RSAFS', name: 'Retail sales YoY % (nominal)', color: C.green, transform: yoy }], axis: { name: 'YoY %' }, hLines: [0] },
        { lines: [{ id: 'fred.INDPRO', name: 'Industrial production YoY %', color: C.orange, transform: yoy }], axis: { name: 'YoY %' }, hLines: [0] },
        { lines: [{ id: 'fred.AWHMAN', name: 'Average weekly hours, manufacturing', color: C.purple }], axis: { name: 'hours' } },
      ],
      description: 'The CFNAI combines 85 monthly indicators; its 3-month average below −0.7 after a period of expansion has marked the start of recessions. Retail sales (from 1992) are nominal, so compare with CPI. Factory hours get cut before headcount.',
      usage: 'Look for these turning down together. Hours and industrial production usually turn first; retail sales hold up longest because of the consumer.',
    }) },
  { id: 'housing-leading', title: 'Housing: Permits & Supply', group: 'Economy', sub: 'Housing', blurb: 'Building permits and months of new-home supply, the leading end of housing.',
    render: K({
      title: 'Housing Leading Indicators', start: '1963-01-01', recessions: true, headline: 'fred.PERMIT',
      panels: [
        { lines: [{ id: 'fred.PERMIT', name: 'Building permits (k, SAAR)', color: C.blue }], axis: { name: 'thousands' } },
        { lines: [{ id: 'fred.MSACSR', name: 'Months of new-home supply', color: C.orange }], axis: { name: 'months' }, hLines: [6, 9] },
      ],
      description: 'New private housing units authorised by building permits, and the months it would take to sell the current inventory of new homes at today\'s pace (Census via FRED).',
      usage: 'Permits peaking and supply climbing above ~9 months have come before most recessions since the 1960s. Housing is one of the first parts of the economy to feel higher rates.',
    }) },

  // ---------------- Expansion: Rates & Credit ----------------
  { id: 'treasury-yields', title: 'Treasury Yields, Breakevens & Term Premium', group: 'Rates & Credit', sub: 'Interest Rates', blurb: '3-month to 30-year yields, inflation breakeven, real yield and the term premium.',
    render: K({
      title: 'Treasury Yield Curve', start: '1990-01-01', recessions: true, height: 760, headline: 'fred.DGS10',
      panels: [
        { lines: [{ id: 'fred.DGS3MO', name: '3M', color: C.green }, { id: 'fred.DGS2', name: '2Y', color: C.orange }, { id: 'fred.DGS5', name: '5Y', color: C.yellow, hidden: true },
          { id: 'fred.DGS10', name: '10Y', color: C.blue }, { id: 'fred.DGS30', name: '30Y', color: C.purple }], axis: { name: '%' }, weight: 1.5 },
        { lines: [{ id: 'fred.T10YIE', name: '10Y breakeven inflation', color: C.red }, { id: 'fred.DFII10', name: '10Y real yield (TIPS)', color: C.cyan }], axis: { name: '%' }, hLines: [0, 2] },
        { lines: [{ id: 'fred.THREEFYTP10', name: '10Y term premium (Kim-Wright)', color: C.orange, area: true }], axis: { name: '%' }, hLines: [0] },
      ],
      description: 'Constant-maturity Treasury yields, the 10-year breakeven (nominal minus TIPS yield) and real yield, and the Fed Board\'s Kim-Wright estimate of the 10-year term premium: the extra yield investors demand for holding long bonds instead of rolling bills.',
      usage: 'Long yields rising because of the term premium (fiscal worries) is different from yields rising on growth. Cowen watches the 10Y–3M re-steepening after an inversion as the recession clock (see Yield Curve).',
    }) },
  { id: 'bonds-board', title: 'Bonds Performance Board', group: 'Rates & Credit', sub: 'Performance', blurb: 'Treasuries by maturity, TIPS, investment grade and high yield: total returns.',
    render: () => <PerformanceBoard key="bonds" title="Bond ETF Total Returns" ids={['shy', 'ief', 'tlt', 'tip', 'lqd', 'hyg']}
      description={<p>Bond ETFs with dividends reinvested (total return): short (SHY), intermediate (IEF) and long (TLT) Treasuries, TIPS, investment-grade (LQD) and high-yield (HYG) corporates.</p>}
      usage={<p>Long Treasuries rallying while high yield falls is a flight to safety. High yield outperforming Treasuries means credit markets are relaxed about defaults.</p>} /> },
  { id: 'fx-board', title: 'Currencies Performance Board', group: 'Rates & Credit', sub: 'Dollar', blurb: 'DXY, euro, pound and yen.',
    render: () => <PerformanceBoard key="fx" title="Currencies Performance" ids={['dxy', 'eurusd', 'gbpusd', 'usdjpy']}
      description={<p>The US Dollar Index and the main exchange rates. EUR/USD and GBP/USD rise when the dollar weakens; USD/JPY rises when the dollar strengthens against the yen.</p>}
      usage={<p>The dollar is the world&apos;s funding currency: a rising DXY tightens financial conditions everywhere and has been a headwind for gold, crypto and emerging markets.</p>} /> },
  { id: 'consumer-credit', title: 'Consumer Credit Stress & Profits', group: 'Rates & Credit', sub: 'Credit', blurb: 'Credit-card delinquency rate and corporate profits growth.',
    render: K({
      title: 'Consumer Credit Stress & Corporate Profits', start: '1991-01-01', recessions: true, headline: 'fred.DRCCLACBS',
      panels: [
        { lines: [{ id: 'fred.DRCCLACBS', name: 'Credit-card delinquency rate % (all banks)', color: C.red, step: true }], axis: { name: '%' } },
        { lines: [{ id: 'fred.CP', name: 'Corporate profits after tax YoY %', color: C.green, transform: yoy }], axis: { name: 'YoY %' }, hLines: [0] },
      ],
      description: 'Quarterly delinquency rate on credit-card loans at US commercial banks (Fed Board) and after-tax corporate profits (BEA), both via FRED.',
      usage: 'Delinquencies rising from a low base show stress building among lower-income households before it reaches the headline data. Falling profits lead to layoffs.',
    }) },

  // ---------------- Expansion: Ratios ----------------
  { id: 'xly-xlp', title: 'Discretionary / Staples', group: 'Ratios', sub: 'Sectors', blurb: 'Consumer discretionary vs staples: risk appetite in equities.', render: () => <RatioChart key="xlyxlp" num="xly" den="xlp" /> },
  { id: 'smh-spx', title: 'Semiconductors / S&P 500', group: 'Ratios', sub: 'Sectors', blurb: 'Chip stocks relative to the market.', render: () => <RatioChart key="smhspx" num="smh" den="spx" /> },
  { id: 'kre-spx', title: 'Regional Banks / S&P 500', group: 'Ratios', sub: 'Sectors', blurb: 'Regional banks relative to the market: a credit-stress gauge.', render: () => <RatioChart key="krespx" num="kre" den="spx" /> },
  { id: 'rut-spx', title: 'Russell 2000 / S&P 500', group: 'Ratios', sub: 'Breadth', blurb: 'Small caps vs large caps.', render: () => <RatioChart key="rutspx" num="rut" den="spx" /> },
  { id: 'eem-spx', title: 'Emerging Markets / S&P 500', group: 'Ratios', sub: 'Global', blurb: 'EM equities vs US equities.', render: () => <RatioChart key="eemspx" num="eem" den="spx" /> },
  { id: 'copper-gold', title: 'Copper / Gold', group: 'Ratios', sub: 'Commodities', blurb: 'Growth metal vs fear metal: tracks the 10-year yield.', render: () => <RatioChart key="cugold" num="copper" den="gold" /> },
  { id: 'oil-gold', title: 'Oil / Gold', group: 'Ratios', sub: 'Commodities', blurb: 'Oil priced in gold: how expensive energy is in real money.', render: () => <RatioChart key="oilgold" num="fred.DCOILWTICO" den="gold" /> },
  { id: 'gdx-gold', title: 'Gold Miners / Gold', group: 'Ratios', sub: 'Metals', blurb: 'Miners leading or lagging the metal.', render: () => <RatioChart key="gdxgold" num="gdx" den="gold" /> },
  { id: 'dji-gold', title: 'Dow / Gold', group: 'Ratios', sub: 'Cross-Asset', blurb: 'The classic secular stocks-vs-gold ratio.', render: () => <RatioChart key="djigold" num="dji" den="gold" /> },
  { id: 'spx-silver', title: 'S&P 500 / Silver', group: 'Ratios', sub: 'Metals', blurb: 'Equities priced in silver.', render: () => <RatioChart key="spxsilver" num="spx" den="silver" /> },
  { id: 'hyg-ief', title: 'High Yield / Treasuries', group: 'Ratios', sub: 'Credit', blurb: 'HYG vs IEF total return: credit risk appetite.', render: () => <RatioChart key="hygief" num="hyg" den="ief" /> },
  // ---------------- Metals completion ----------------
  { id: 'spx-gold-support', title: "S&P 500 / Gold: Cowen's Support Line", group: 'Metals & Commodities', sub: 'Gold', blurb: 'Stocks priced in gold since 1928, with the 1.45–1.47 support and recessions.',
    render: S({
      title: 'S&P 500 / Gold with the 1.45–1.47 Support',
      lines: [{ id: 'ratio.spx_gold', name: 'S&P 500 / Gold', color: C.yellow, width: 1.4 }],
      axes: [{ name: 'ratio (log)', log: true }], recessions: true, start: '1928-01-01', headline: 'ratio.spx_gold',
      zones: [{ from: 1.45, to: 1.47, label: '1.45–1.47 support', color: 'rgba(240,80,90,0.35)', axis: 0 }],
      description: "Cowen calls this his most important chart: how many ounces of gold the S&P 500 buys. The 1.45–1.47 area has been support since the 1970s. Breaks below it in 1973 and 2008 came with recessions and long stretches of gold beating stocks. It peaked near 5.5 in 2000.",
      usage: 'Watch whether the ratio holds the band. A clean monthly break below it has meant equities underperform gold for years; a bounce off it has marked the turn back to stocks.',
    }) },
  { id: 'gold-silver-bands', title: 'Gold / Silver Ratio with Bands (since 1968)', group: 'Metals & Commodities', sub: 'Silver', blurb: "Long-run gold/silver ratio with Cowen's 43 and 84 bands.",
    render: S({
      title: 'Gold / Silver Ratio (since 1968)',
      lines: [{ id: 'metals.gold_silver', name: 'Gold / silver', color: '#c0c0c0', width: 1.3 }],
      axes: [{ name: 'ounces of silver per ounce of gold (log)', log: true }], recessions: true, start: '1968-01-01', headline: 'metals.gold_silver',
      zones: [{ from: 84, to: 130, label: 'Silver cheap (84+)', color: 'rgba(59,142,234,0.10)', axis: 0 }, { from: 15, to: 43, label: 'Silver dear (below 43)', color: 'rgba(240,80,90,0.10)', axis: 0 }],
      hLines: [{ y: 43, label: '43' }, { y: 84, label: '84' }],
      description: 'Gold price divided by silver price, from the World Bank monthly averages (1968–2000) and daily futures after. Cowen: the ratio spends most of its time between about 43 and 84. Extremes: about 17–20 in 1980, about 128 in April 2020.',
      usage: 'In the low 40s silver has been expensive relative to gold (Cowen swaps silver into gold); in the mid-80s and above silver has been cheap. The ratio falls hardest in the late stage of a metals bull.',
    }) },
  { id: 'metals-rsi', title: 'Metals Monthly RSI', group: 'Metals & Commodities', sub: 'Momentum', blurb: '14-month RSI for gold, silver, platinum and copper, with overbought / oversold lines.',
    render: K({
      title: 'Monthly RSI (14): Gold, Silver, Platinum, Copper', start: '1972-01-01', recessions: true, height: 820, headline: 'gold.rsi.monthly',
      panels: [
        { lines: [{ id: 'gold.price', name: 'Gold (USD/oz)', color: C.yellow }], axis: { name: 'USD/oz (log)', log: true }, weight: 1.2 },
        { lines: [{ id: 'gold.rsi.monthly', name: 'Gold monthly RSI', color: C.yellow }, { id: 'silver.rsi.monthly', name: 'Silver monthly RSI', color: '#c0c0c0', hidden: true }], axis: { name: 'RSI', min: 0, max: 100 }, hLines: [30, 70, 90] },
        { lines: [{ id: 'platinum.rsi.monthly', name: 'Platinum monthly RSI', color: C.cyan }, { id: 'palladium.rsi.monthly', name: 'Palladium monthly RSI', color: C.purple, hidden: true }], axis: { name: 'RSI', min: 0, max: 100 }, hLines: [30, 70] },
        { lines: [{ id: 'copper.rsi.monthly', name: 'Copper monthly RSI', color: C.orange }], axis: { name: 'RSI', min: 0, max: 100 }, hLines: [30, 70] },
      ],
      description: "Wilder's 14-period RSI on monthly closes (before 2000, World Bank monthly averages, which are smoother than closes, so early readings run more extreme). Cowen uses the monthly RSI on gold: readings in the 90s (1973–74, 1979–80, early 2026) mark mature, overheated bulls, but overbought is not a top on its own.",
      usage: 'He watches for a bearish divergence: a lower RSI high made while price makes a higher high, which preceded the 1980 and 2011 tops. Oversold readings near 30 have marked multi-year lows.',
    }) },
  { id: 'gold-drawdown', title: 'Gold Drawdowns & Recessions', group: 'Metals & Commodities', sub: 'Gold', blurb: 'Gold\'s fall from its all-time high since 1971, against recessions.',
    render: K({
      title: 'Gold: Drawdown from All-Time High', start: '1971-08-01', recessions: true, headline: 'gold.price',
      panels: [
        { lines: [{ id: 'gold.price', name: 'Gold (USD/oz)', color: C.yellow }], axis: { name: 'USD/oz (log)', log: true }, weight: 1.3 },
        { lines: [{ id: 'gold.price', name: 'Drawdown from ATH %', color: C.red, area: true, transform: drawdownPct }], axis: { name: '%' }, hLines: [-25, -45] },
      ],
      description: 'How far gold sat below its previous all-time high (monthly averages before 2000, daily after). Mid-bull corrections, often during recessions: about −26% (1974), −47% (1974–76), −34% (2008), and about −38% by late November 2026.',
      usage: "Cowen's point: a 25–45% drop inside a secular bull is normal and has not ended it. Gold also regains its old high years before stocks do after a recession (1978 vs 1980, 2009 vs 2013).",
    }) },
  { id: 'gold-fx', title: 'Gold in Other Currencies', group: 'Metals & Commodities', sub: 'Gold', blurb: 'Gold in euros, pounds, yen, yuan and rupees, rebased to 2000.',
    render: S({
      title: 'Gold in Major Currencies (Jan 2000 = 100)',
      lines: [
        { id: 'gold.price', name: 'Gold in USD', color: C.yellow, width: 1.5, transform: rebase2000 },
        { id: 'gold.in.eur', name: 'Euro', color: C.blue, transform: rebase2000 },
        { id: 'gold.in.gbp', name: 'British pound', color: C.purple, transform: rebase2000 },
        { id: 'gold.in.jpy', name: 'Japanese yen', color: C.red, transform: rebase2000 },
        { id: 'gold.in.cny', name: 'Chinese yuan', color: C.orange, transform: rebase2000, hidden: true },
        { id: 'gold.in.inr', name: 'Indian rupee', color: C.green, transform: rebase2000 },
      ],
      axes: [{ name: 'Jan 2000 = 100 (log)', log: true }], start: '2000-01-01', headline: 'gold.price',
      description: 'Gold priced in other currencies using the Federal Reserve noon exchange rates (FRED), all rebased to 100 in January 2000. A strong dollar flatters gold abroad and holds it back at home.',
      usage: 'Gold hitting new highs in every currency at once is a broad monetary move. Gold rising only in a weak currency (the yen in 2022–24, the rupee) is about that currency, not gold.',
    }) },
  { id: 'metals-vs-btc', title: 'Metals Lead Bitcoin at Bottoms', group: 'Metals & Commodities', sub: 'Cross-Asset', blurb: 'Drawdowns of gold, silver, the S&P and Bitcoin side by side: who bottoms first.',
    render: K({
      title: 'Drawdowns: Gold, Silver, S&P 500, Bitcoin', start: '2017-01-01', recessions: true, headline: 'btc.price',
      panels: [
        { lines: [{ id: 'gold.price', name: 'Gold', color: C.yellow, transform: drawdownPct }, { id: 'silver.price', name: 'Silver', color: '#c0c0c0', transform: drawdownPct },
          { id: 'spx.price', name: 'S&P 500', color: C.blue, transform: drawdownPct }], axis: { name: '% from ATH' } },
        { lines: [{ id: 'btc.price', name: 'Bitcoin', color: C.orange, transform: drawdownPct }], axis: { name: '% from ATH' } },
      ],
      description: 'Each asset\'s distance from its all-time high. In 2018 and 2022 gold and silver bottomed weeks to months before Bitcoin; in 2008–09 gold bottomed about five months before the S&P 500.',
      usage: 'When metals have already turned up while Bitcoin and stocks are still making lows, the liquidity squeeze is usually ending. Cowen also warns there is no automatic rotation from metals into crypto.',
    }) },
  { id: 'silver-tools', title: 'Silver: Extension, Beta & Mania Gauge', group: 'Metals & Commodities', sub: 'Silver', blurb: 'Silver vs its 20-week average and its beta to gold.',
    render: K({
      title: 'Silver Extension & Beta to Gold', start: '2001-09-01', height: 760, headline: 'silver.ext_20w',
      panels: [
        { lines: [{ id: 'silver.price', name: 'Silver (USD/oz)', color: '#c0c0c0' }], axis: { name: 'USD/oz (log)', log: true }, weight: 1.2 },
        { lines: [{ id: 'silver.ext_20w', name: '% above 20-week SMA', color: C.orange, area: true }], axis: { name: '%' }, hLines: [0, 30, -20] },
        { lines: [{ id: 'silver.beta_gold', name: 'Beta to gold (1-year rolling)', color: C.cyan }], axis: { name: 'beta' }, hLines: [1, 2] },
      ],
      description: 'Silver\'s distance above its 20-week moving average (the mania gauge Cowen uses) and its rolling 1-year beta to gold: how many percent silver has moved for each 1% in gold.',
      usage: 'Extension above about 30% has marked silver manias (2006, 2011, early 2026) that ended in 40–77% drops. After the first knee-jerk drop of 20–40%, Cowen expects a counter-trend rally that fails. A beta near 2 means silver is behaving as leveraged gold.',
    }) },
  { id: 'gold-copper', title: 'Gold / Copper vs the S&P 500', group: 'Metals & Commodities', sub: 'Copper', blurb: 'The fear-to-growth metal ratio: peaks have marked S&P lows.',
    render: K({
      title: 'Gold / Copper Ratio vs S&P 500', start: '1990-01-01', recessions: true, headline: 'metals.gold_copper',
      panels: [
        { lines: [{ id: 'metals.gold_copper', name: 'Gold / copper', color: C.yellow }], axis: { name: 'ratio (log)', log: true } },
        { lines: [{ id: 'spx.price', name: 'S&P 500', color: '#c9ccd3' }], axis: { name: 'S&P 500 (log)', log: true } },
      ],
      description: 'Gold ($/oz) divided by copper ($/lb), from 1960 with World Bank monthly data. Gold is the fear metal, copper the growth metal.',
      usage: 'Cowen (2023): peaks in gold/copper came at or a month before S&P 500 lows (2002, Feb 2009, 2020), and a rising trend has warned of risk-off within 3–6 months.',
    }) },
  { id: 'copper-gold-10y', title: 'Copper / Gold vs the 10-Year Yield', group: 'Metals & Commodities', sub: 'Copper', blurb: 'Growth-to-fear metal ratio overlaid on Treasury yields.',
    render: S({
      title: 'Copper / Gold Ratio vs 10-Year Treasury Yield',
      lines: [{ id: 'fred.DGS10', name: '10Y Treasury yield %', axis: 0, color: C.blue, width: 1.2 }, { id: 'metals.copper_gold', name: 'Copper / gold (x1000)', axis: 1, color: C.orange, width: 1.3 }],
      axes: [{ name: '10Y yield %' }, { name: 'Copper / gold x1000', position: 'right' }], recessions: true, start: '1990-01-01', headline: 'metals.copper_gold',
      description: 'Copper ($/lb) over gold ($/oz), x1000, against the 10-year Treasury yield. Both reflect growth and inflation expectations, so they usually travel together.',
      usage: 'A gap between them is the signal: copper/gold falling while yields rise suggests yields are rising for the wrong reasons (term premium, supply) rather than growth. Not one of Cowen\'s own charts, but common among macro investors.',
    }) },
  { id: 'copper-cpi', title: 'Copper as an Inflation Lead', group: 'Metals & Commodities', sub: 'Copper', blurb: 'Copper year-on-year vs CPI year-on-year.',
    render: K({
      title: 'Copper YoY vs CPI YoY', start: '1970-01-01', recessions: true, headline: 'macro.cpiaucsl_yoy',
      panels: [
        { lines: [{ id: 'copper.price', name: 'Copper YoY %', color: C.orange, transform: (p) => yoy(monthlyLast(p)) }], axis: { name: 'YoY %' }, hLines: [0] },
        { lines: [{ id: 'macro.cpiaucsl_yoy', name: 'CPI YoY %', color: C.red }, { id: 'macro.ppiaco_yoy', name: 'PPI all commodities YoY %', color: C.purple, hidden: true }], axis: { name: 'YoY %' }, hLines: [2] },
      ],
      description: 'Year-on-year change in copper (monthly) against consumer price inflation.',
      usage: 'Cowen (2023): copper turned about 2 months before CPI at the 2020 low and about 13 months before it at the 2021–22 peak. Copper rolling over is an early hint that goods inflation will follow.',
    }) },
  { id: 'platinum-band', title: 'Platinum Monthly Bull-Market Band', group: 'Metals & Commodities', sub: 'Platinum & Palladium', blurb: '20-month SMA and 21-month EMA for platinum, since 1960.',
    render: S({
      title: 'Platinum — 20M SMA / 21M EMA Band',
      lines: [{ id: 'platinum.sma.20m', name: '20M SMA', color: C.orange, width: 1.3 }, { id: 'platinum.ema.21m', name: '21M EMA', color: C.red, width: 1.3 }],
      axes: [{ name: 'USD/oz (log)', log: true }], overlay: { default: 'platinum', axis: 0 }, start: '1970-01-01', recessions: true, headline: 'platinum.sma.20m',
      description: 'Platinum (World Bank monthly from 1960, futures from 1997) against its monthly bull-market support band. Platinum is far more cyclical than gold because most demand is industrial (autocatalysts).',
      usage: 'Deep corrections are normal for platinum. Reclaiming the band after a long bear has marked the start of its big runs (2002, 2025).',
    }) },
  { id: 'palladium-band', title: 'Palladium Monthly Bull-Market Band', group: 'Metals & Commodities', sub: 'Platinum & Palladium', blurb: '20-month SMA and 21-month EMA for palladium.',
    render: S({
      title: 'Palladium — 20M SMA / 21M EMA Band',
      lines: [{ id: 'palladium.sma.20m', name: '20M SMA', color: C.orange, width: 1.3 }, { id: 'palladium.ema.21m', name: '21M EMA', color: C.red, width: 1.3 }],
      axes: [{ name: 'USD/oz (log)', log: true }], overlay: { default: 'palladium', axis: 0 }, start: '2000-01-01', headline: 'palladium.sma.20m',
      description: 'Palladium futures (from 1998) against the monthly band. Palladium has had the sharpest spike-and-fade cycles of the precious metals (2001, 2022).',
      usage: 'Cowen (Jan 2026) treated palladium as riskier than gold and used Fibonacci retracements for targets. Treat breaks of the band with more caution than for gold.',
    }) },
  { id: 'copper-band', title: 'Copper Monthly Bull-Market Band', group: 'Metals & Commodities', sub: 'Copper', blurb: '20-month SMA and 21-month EMA for copper, since 1960.',
    render: S({
      title: 'Copper — 20M SMA / 21M EMA Band',
      lines: [{ id: 'copper.sma.20m', name: '20M SMA', color: C.orange, width: 1.3 }, { id: 'copper.ema.21m', name: '21M EMA', color: C.red, width: 1.3 }],
      axes: [{ name: 'USD/lb (log)', log: true }], overlay: { default: 'copper', axis: 0 }, start: '1970-01-01', recessions: true, headline: 'copper.sma.20m',
      description: 'Copper (World Bank monthly from 1960 converted to $/lb, COMEX futures from 2000) against its monthly band. Note: since 2025 US tariffs have pushed COMEX copper above the London (LME) price.',
      usage: 'Copper losing its monthly band has often come with global slowdowns (2008, 2011–15, 2018–19).',
    }) },
  { id: 'gold-seasonality', title: 'Gold Monthly Seasonality', group: 'Metals & Commodities', sub: 'Seasonality', blurb: 'Gold\'s average return by year of the presidential term and by month, since 1972.',
    render: () => <PresidentialCycle key="pcgold" defaultAsset="gold" /> },
  { id: 'metal-vols', title: 'Gold & Oil Volatility (GVZ, OVX)', group: 'Metals & Commodities', sub: 'Volatility', blurb: 'Implied volatility for gold and crude oil, with the VIX.',
    render: K({
      title: 'Implied Volatility: Gold, Oil, Stocks', start: '2008-06-01', recessions: true, headline: 'fred.GVZCLS',
      panels: [
        { lines: [{ id: 'fred.GVZCLS', name: 'Gold VIX (GVZ)', color: C.yellow }], axis: { name: 'index' } },
        { lines: [{ id: 'fred.OVXCLS', name: 'Oil VIX (OVX)', color: C.orange }], axis: { name: 'index (log)', log: true } },
        { lines: [{ id: 'vix.price', name: 'VIX (S&P 500)', color: C.red }], axis: { name: 'index' } },
      ],
      description: 'CBOE implied volatility indices for the gold ETF (GVZ) and the oil ETF (OVX), from FRED, with the VIX for comparison.',
      usage: 'Volatility spikes mark panics and often come near short-term lows. Rising gold volatility while gold rises is typical of a late, speculative phase.',
    }) },

  // ---------------- Commodities completion ----------------
  { id: 'commodity-supercycle', title: 'Commodities vs Stocks: the Super-Cycle', group: 'Metals & Commodities', sub: 'Commodities', blurb: 'World Bank commodity index relative to the S&P 500 since 1960, with sector indices.',
    render: K({
      title: 'Commodity Super-Cycles (since 1960)', start: '1960-01-01', recessions: true, height: 720, headline: 'metals.cmdty_spx',
      panels: [
        { lines: [{ id: 'metals.cmdty_spx', name: 'Commodity index / S&P 500 (x100)', color: C.orange, width: 1.4 }], axis: { name: 'ratio (log)', log: true }, weight: 1.2 },
        { lines: [{ id: 'wb.index.energy', name: 'Energy', color: C.red }, { id: 'wb.index.metals', name: 'Metals & minerals', color: C.cyan }, { id: 'wb.index.agriculture', name: 'Agriculture', color: C.green },
          { id: 'wb.index.precious', name: 'Precious metals', color: C.yellow }, { id: 'wb.index.fertilizers', name: 'Fertilisers', color: C.purple, hidden: true }], axis: { name: '2010 = 100 (log)', log: true } },
      ],
      description: 'The World Bank all-commodity price index (nominal, 2010 = 100) divided by the S&P 500, monthly from 1960, with the World Bank sector indices below.',
      usage: 'Commodities beat stocks in the 1970s and 2000s and lagged in the 1980s–90s and 2010s. A multi-year turn up in this ratio after a long decline has marked the start of a commodity super-cycle.',
    }) },
  { id: 'agriculture', title: 'Agriculture & Food (since 1960)', group: 'Metals & Commodities', sub: 'Commodities', blurb: 'Grains, softs and fertiliser from the World Bank, monthly since 1960.',
    render: K({
      title: 'Agricultural Commodity Prices', start: '1960-01-01', recessions: true, height: 760, headline: 'wb.index.food',
      panels: [
        { lines: [{ id: 'wb.wheat', name: 'Wheat ($/t)', color: C.yellow }, { id: 'wb.maize', name: 'Corn ($/t)', color: C.orange }, { id: 'wb.soybeans', name: 'Soybeans ($/t)', color: C.green }, { id: 'wb.rice', name: 'Rice ($/t)', color: '#c0c0c0', hidden: true }], axis: { name: '$/t (log)', log: true } },
        { lines: [{ id: 'wb.coffee', name: 'Coffee ($/kg)', color: '#a0522d' }, { id: 'wb.cocoa', name: 'Cocoa ($/kg)', color: C.red }, { id: 'wb.sugar', name: 'Sugar ($/kg)', color: C.cyan }, { id: 'wb.cotton', name: 'Cotton ($/kg)', color: C.purple, hidden: true }], axis: { name: '$/kg (log)', log: true } },
        { lines: [{ id: 'wb.urea', name: 'Urea fertiliser ($/t)', color: C.blue }], axis: { name: '$/t (log)', log: true } },
      ],
      description: 'Monthly average world prices from the World Bank Pink Sheet. Food costs feed straight into CPI and matter most in emerging markets.',
      usage: 'Fertiliser prices lead grain prices because they set farmers\' costs for the next harvest. Not one of Cowen\'s focus areas; included for a complete view of commodities.',
    }) },
  { id: 'base-metals', title: 'Base Metals & Iron Ore (since 1960)', group: 'Metals & Commodities', sub: 'Copper', blurb: 'Copper, aluminium, nickel, zinc and iron ore from the World Bank.',
    render: K({
      title: 'Base Metals', start: '1960-01-01', recessions: true, headline: 'wb.copper',
      panels: [
        { lines: [{ id: 'wb.copper', name: 'Copper', color: C.orange }, { id: 'wb.aluminum', name: 'Aluminium', color: '#c0c0c0' }, { id: 'wb.nickel', name: 'Nickel', color: C.green }, { id: 'wb.zinc', name: 'Zinc', color: C.blue }], axis: { name: '$/t (log)', log: true }, weight: 1.3 },
        { lines: [{ id: 'wb.iron_ore', name: 'Iron ore ($/dry metric tonne unit)', color: C.red }], axis: { name: '$/dmtu (log)', log: true } },
      ],
      description: 'London Metal Exchange-based monthly average prices from the World Bank. Iron ore is China\'s steel input, so it tracks Chinese construction.',
      usage: 'Base metals move with global industrial demand. Broad weakness across all of them has accompanied global slowdowns.',
    }) },
  { id: 'ag-board', title: 'Agriculture Performance Board', group: 'Metals & Commodities', sub: 'Performance', blurb: 'Grains, softs and cattle futures: returns and risk.',
    render: () => <PerformanceBoard key="ag" title="Agriculture Performance" ids={['corn', 'wheat', 'soybeans', 'coffee', 'sugar', 'cocoa', 'cotton', 'cattle']}
      description={<p>Front-month futures (prices in US cents per bushel or pound, except cocoa in $/tonne). Front-month prices jump at contract rolls, so very short-term returns can be noisy.</p>}
      usage={<p>Weather and supply shocks drive agriculture more than the business cycle. Big moves in grains feed into food inflation with a lag of a few months.</p>} /> },
  { id: 'positioning', title: 'Futures Positioning (CFTC COT)', group: 'Metals & Commodities', sub: 'Positioning', blurb: 'Who is crowded where: speculator positioning in 29 futures markets (commodities, stocks, bonds, FX, crypto).',
    render: () => <Positioning /> },
  { id: 'platinum-gold', title: 'Platinum / Gold', group: 'Ratios', sub: 'Metals', blurb: 'Platinum priced in gold since 1960.', render: () => <RatioChart key="ptgold" num="platinum" den="gold" /> },
  { id: 'palladium-gold', title: 'Palladium / Gold', group: 'Ratios', sub: 'Metals', blurb: 'Palladium priced in gold.', render: () => <RatioChart key="pdgold" num="palladium" den="gold" /> },
  { id: 'sil-silver', title: 'Silver Miners / Silver', group: 'Ratios', sub: 'Metals', blurb: 'SIL miners relative to silver.', render: () => <RatioChart key="silsilver" num="sil" den="silver" /> },
  { id: 'btc-silver', title: 'Bitcoin / Silver', group: 'Ratios', sub: 'Cross-Asset', blurb: 'Bitcoin priced in ounces of silver.', render: () => <RatioChart key="btcsilver" num="btc" den="silver" /> },
  { id: 'gsci-spx', title: 'Commodities (GSCI) / S&P 500', group: 'Ratios', sub: 'Commodities', blurb: 'Daily commodities vs stocks since 1984.', render: () => <RatioChart key="gscispx" num="gsci" den="spx" /> },
]

export const chartById = (id: string) => CHARTS.find((c) => c.id === id)
