// Structured on-page explanations shown under each chart: what it is, how it is built, the formula,
// how to read it ("when X → typically Y") and caveats. Keyed by chart id from registry.tsx.
// Keep formulas in sync with backend/app/compute.py and backend/app/metrics/*.
import type { ReactNode } from 'react'

export interface Explainer {
  what: ReactNode
  how: ReactNode
  formula?: string
  read: ReactNode[]
  caveats?: ReactNode[]
  related?: string[]
}

// ---------- shared text ----------

const ENVELOPE_HOW = (
  <>Each component is scored as its <b>log-position between a lower and an upper envelope</b>. The envelopes are straight
    lines (in log space, against time) fitted through the indicator's lowest values near past cycle bottoms and highest
    values near past cycle tops, so the ceiling decays over time — diminishing returns are built in.</>
)

const ENVELOPE_FORMULA = 'component risk = clamp( (ln x − ln lower(t)) ÷ (ln upper(t) − ln lower(t)), 0, 1 )'

const IN_SAMPLE = <>The envelopes are fitted on completed cycles, so past readings are calibrated with hindsight (tops read ≈1 by
  construction). Live readings use the extrapolated lines and can overshoot or undershoot in a cycle that behaves differently.</>

const RATIO_HOW = (
  <ol>
    <li>Take the daily close of the numerator asset.</li>
    <li>Divide by the denominator's close on the same day (forward-filled, so 7-day crypto and 5-day stock calendars line up).</li>
    <li>The moving-average selector overlays a long average of the ratio itself (200-week by default) as a trend reference.</li>
  </ol>
)

const ROI_EVENT_HOW = (
  <ol>
    <li>For each past event, set the asset's price on the event day to 1.0.</li>
    <li>Divide every later close by that price: 0.8 = down 20%, 1.5 = up 50%.</li>
    <li>Plot each event's path against days since the event; the most recent event is highlighted. In <b>Lines &amp; average</b>, the <b>Line</b> column picks which are drawn.</li>
    <li>The average covers the events ticked in the <b>Avg</b> column, independently of which are drawn (drawn but un-averaged events are dotted): <b>Log (geometric)</b> = exp(mean ln ROI), with an optional ± k·σ band of ln ROI.</li>
  </ol>
)

const YTD_EXPLAINER = (asset: string, extra: ReactNode[]): Explainer => ({
  what: <>Seasonality for {asset}: each calendar year's path drawn from 1 January, so the current year can be compared
    with every past year and with averages of chosen groups of years (e.g. midterm years).</>,
  how: (
    <ol>
      <li>For each year, divide every daily close by the price as of 1 January (the 1 January close for crypto; for markets shut that day, the prior year's last close).</li>
      <li>Plot all years on a common day-of-year axis; the current year is red.</li>
      <li><b>Lines &amp; average</b> has independent columns: <b>Line</b> picks which years are drawn (unticked years are removed entirely) and <b>Avg</b> picks which years feed the average and σ band. A year can be hidden but still averaged, or drawn (dotted) but left out of the average. Quick picks cover midterm, election, post- and pre-election years and the last N, applied to both columns or just one; the σ band can optionally use its own selection.</li>
      <li><b>Log (geometric)</b> averages ln(ROI) and converts back, so years are normalised: a ×4 year and a ×0.25 year average to ×1. The <b>σ band</b> is mean ± k standard deviations of ln(ROI).</li>
    </ol>
  ),
  formula: 'YTD ROI(day d, year y) = close(d, y) ÷ price as of 1 January of year y\nlog average(d) = exp( mean over years of ln ROI(d, y) )\nband(d) = exp( mean(ln ROI) ± k · sd(ln ROI) )',
  read: extra,
  caveats: [
    <>Few samples: grouping by election cycle or halving year leaves 3–5 years per group — treat them as analogues, not a signal.</>,
    <>Seasonality says nothing about this year's macro backdrop; use it alongside the risk and liquidity charts.</>,
  ],
  related: ['roi-after-halving', 'roi-rate-hike', 'liquidity-risk'],
})

// ---------- explainers ----------

export const EXPLAINERS: Record<string, Explainer> = {
  // ================= Risk =================
  risk: {
    what: <>Bitcoin's price coloured by a 0–1 risk score: blue/low means historically cheap relative to the cycle, red/high
      means historically overheated. Pick Summary, Price, On-Chain or Social risk.</>,
    how: (
      <ol>
        <li><b>Price risk</b>: average of five price-based scores (quantile band, Cowen Corridor, 50W and 20W SMA extension, Fear &amp; Greed).</li>
        <li><b>On-chain risk</b>: weighted average of MVRV, MVRV-Z and Puell Multiple scores.</li>
        <li><b>Social risk</b>: average of attention-surge percentiles (Wikipedia, Google Trends, influencers).</li>
        <li><b>Summary risk</b>: the mean of the three. Each part is carried forward up to 3 days so a source that publishes a day late doesn't drop out.</li>
      </ol>
    ),
    formula: 'Summary risk = mean( Price risk, On-chain risk, Social risk )   (needs ≥ 2 parts)\nEach part = weighted mean of its 0–1 components',
    read: [
      <><b>When summary risk is below ~0.1</b> → historically near cycle bottoms (past bottoms scored 0.03–0.09).</>,
      <><b>When it climbs above ~0.7</b> → historically cycle-top territory (past tops scored 0.70–1.00).</>,
      <><b>When price risk is high but social risk is low</b> → the rally has not yet drawn the public in; late-cycle tops have usually come with both elevated.</>,
      <><b>When the colour drifts from blue to green/yellow over months</b> → typical of the mid-cycle grind, not a top signal by itself.</>,
    ],
    caveats: [IN_SAMPLE, <>This is an approximation of ITC's method, not their proprietary metric.</>],
    related: ['price-risk', 'onchain-risk', 'social-risk', 'quantile-fan'],
  },

  'price-risk': {
    what: <>Back-test of Bitcoin's <b>price-based</b> risk: how stretched price is relative to its long-term regression bands
      and moving averages, plus the sentiment index. Sliders change each component's weight.</>,
    how: (
      <>
        <ol>
          <li><b>Quantile band</b>: log-position of price between Cowen's 1% and 99% quantile regression lines.</li>
          <li><b>Cowen Corridor</b>: log-position between the corridor's lower and upper bounds.</li>
          <li><b>Price ÷ 50W SMA</b> and <b>price ÷ 20W SMA</b> ("short-term bubble"): each scored inside a decaying envelope.</li>
          <li><b>Fear &amp; Greed</b>: 90-day average ÷ 100.</li>
          <li>Equal-weight average of whichever components exist that day (minimum two).</li>
        </ol>
        <p>{ENVELOPE_HOW}</p>
      </>
    ),
    formula: ENVELOPE_FORMULA + '\nPrice risk = mean( quantile, corridor, 50W ext., 20W ext., F&G90 ÷ 100 )',
    read: [
      <><b>When price risk is below 0.2</b> → price is near the bottom of its regression bands; historically good long-term accumulation zones.</>,
      <><b>When it exceeds 0.8</b> → price is far above its trend lines; blow-off tops (2013, 2017, 2021) peaked here.</>,
      <><b>When the 20W bubble component spikes alone</b> → a sharp short-term run that often cools within weeks, even mid-bull.</>,
      <><b>When components disagree</b> (quantile low, F&amp;G high) → sentiment is running ahead of valuation; expect chop.</>,
    ],
    caveats: [IN_SAMPLE],
    related: ['quantile-fan', 'cowen-corridor', 'btc-mas', 'fear-greed'],
  },

  'onchain-risk': {
    what: <>Back-test of Bitcoin's <b>on-chain</b> valuation risk: how far the market price sits above what holders actually
      paid (MVRV, MVRV-Z) and how stretched miner revenue is (Puell).</>,
    how: (
      <>
        <ol>
          <li><b>MVRV</b> scored in a log envelope fitted from 2011.</li>
          <li><b>MVRV Z-Score</b> scored in a linear envelope fitted from 2012.</li>
          <li><b>Puell Multiple</b> (7-day average) scored in a log envelope.</li>
          <li><b>Fees</b> and <b>terminal-price</b> risk are included as in ITC's composite; terminal price only has free data from Dec 2022, so it joins the average from then.</li>
          <li>Weighted average of the active components.</li>
        </ol>
        <p>{ENVELOPE_HOW}</p>
      </>
    ),
    formula: ENVELOPE_FORMULA + '\nOn-chain risk = Σ wᵢ·riskᵢ ÷ Σ wᵢ   (MVRV, MVRV-Z, Puell = 1; fees, terminal = 0)',
    read: [
      <><b>When on-chain risk falls below ~0.1</b> → price is near or below the aggregate cost basis; historically capitulation (2015, 2018, 2022).</>,
      <><b>When it rises above ~0.8</b> → holders sit on very large unrealised profits; historically where long-term holders distribute.</>,
      <><b>When price makes a new high but on-chain risk makes a lower high</b> → each cycle's peak MVRV has been lower than the last (diminishing returns), which the decaying envelope already accounts for.</>,
    ],
    caveats: [IN_SAMPLE, <>CoinMetrics' free data gives MVRV but not realized cap directly; realized cap is derived as market cap ÷ MVRV.</>],
    related: ['mvrv', 'mvrv-z', 'puell', 'realized-price'],
  },

  'social-risk': {
    what: <>How unusually much attention crypto is getting <b>compared with its own recent past</b>. Retail attention surges
      near tops and disappears near bottoms, so this measures the crowd rather than the price.</>,
    how: (
      <ol>
        <li><b>Wikipedia</b> (Bitcoin, Ethereum, Cryptocurrency): 30-day average of daily views ÷ its 2-year median.</li>
        <li><b>Google Trends</b> (bitcoin, ethereum, crypto): monthly interest ÷ its 24-month median, held daily for up to 62 days.</li>
        <li><b>Influencer Attention Index</b> and <b>Altcoin Speculation Attention</b>: page views of crypto figures and of altcoin articles, each scored the same way and averaged (see that chart).</li>
        <li>Take the natural log of each ratio and convert it to an <b>expanding percentile</b>: the share of all earlier days with a lower reading (no look-ahead).</li>
        <li>Average the components available that day (minimum two).</li>
      </ol>
    ),
    formula: 'surge = ln( level ÷ rolling median(level, 2 years) )\ncomponent = expanding percentile rank of surge   (0–1)\nSocial risk = mean(components)',
    read: [
      <><b>When social risk is above ~0.9</b> → mania-level attention; it was ≈0.99 at the Dec 2017 top and ≈0.96 in May 2021.</>,
      <><b>When it is below ~0.1</b> → nobody is looking; typical of bear-market bottoms (≈0.08 in late 2018, ≈0.03 in 2022).</>,
      <><b>When price rallies but social risk stays low</b> → the move is driven by institutions, not retail; the Nov 2021 top only reached ≈0.76 and the 2025 top ≈0.67.</>,
      <><b>When a sudden spike appears during a crash</b> → panic headlines also drive views; check the price direction before reading it as euphoria.</>,
    ],
    caveats: [
      <>Wikipedia and Google traffic have declined for years, which is why each source is compared with its own baseline rather than by raw level.</>,
      <>ITC also uses app-store ranks, X followers and YouTube views; X history isn't free, and YouTube counts only accumulate from when a key is added.</>,
    ],
    related: ['social-components', 'wikipedia-views', 'google-trends', 'influencer-attention'],
  },

  'asset-risk': {
    what: <>A generic 0–1 risk score for any asset — stocks, indices, metals or crypto — based on how far price is above or
      below its 200-week (≈4-year) trend, ranked against that asset's own history.</>,
    how: (
      <ol>
        <li>Compute the 200-week simple moving average (1,400 days).</li>
        <li>Measure the log distance of price from it.</li>
        <li>Rank today's distance against every earlier day (expanding percentile, at least ~2 years of history needed).</li>
      </ol>
    ),
    formula: 'Trend risk = expanding percentile rank of ln( price ÷ SMA₁₄₀₀d(price) )',
    read: [
      <><b>When trend risk is above 0.9</b> → the asset is as stretched above its long trend as it has rarely been; mean reversion has tended to follow, though not on a schedule.</>,
      <><b>When it is below 0.1</b> → the asset trades near or below its 4-year average; for indices this has coincided with bear-market lows (2009, 2020 briefly).</>,
      <><b>When it hovers 0.5–0.8 for years</b> → normal for a steady uptrend (e.g. the S&amp;P 500 in long bull markets).</>,
    ],
    caveats: [
      <>Look-ahead-free but slow to adapt: an asset in a structural uptrend will read high for long stretches.</>,
      <>It's a percentile, so an asset with a short history ranks against fewer regimes.</>,
    ],
    related: ['tradfi-mas', 'spx-gold', 'recession-risk'],
  },

  'liquidity-risk': {
    what: <>How tight US monetary liquidity is relative to its history since 2003: 0 = very loose, 1 = very tight. It measures
      <b> policy</b> tightness, not market financial conditions.</>,
    how: (
      <ol>
        <li>Monthly inputs: effective fed funds rate, 2-year Treasury yield, dollar index (DXY), month-on-month % change in the Fed balance sheet and in M2 (sign-flipped so shrinking = tighter).</li>
        <li>Z-score each input over 2003–today.</li>
        <li>Take the <b>first principal component</b> (the single direction that explains most of their joint movement), oriented so higher = tighter.</li>
        <li>Smooth over 6 months and convert to a percentile of all months since 2003.</li>
      </ol>
    ),
    formula: 'zᵢ = (xᵢ − mean) ÷ sd\nPC1 = Σ loadingᵢ · zᵢ   (first principal component)\nLiquidity risk = percentile rank of SMA₆( PC1 )',
    read: [
      <><b>When liquidity risk is above 0.75</b> ("very tight") → historically a headwind for speculative assets; it has been there since 2022.</>,
      <><b>When it falls below 0.25</b> → loose regimes (2009–2015, 2020–21) have coincided with the strongest crypto and growth-stock runs.</>,
      <><b>When it starts falling from very tight because of stress</b> (emergency cuts, balance-sheet growth) → Cowen's condition for a durable new risk-on phase.</>,
      <><b>When policy is tight but NFCI is loose</b> → a mature cycle where markets are still easy despite the Fed.</>,
    ],
    caveats: [
      <>A regime gauge, not a timing signal: assets can rally for long periods in tight regimes (2023–25).</>,
      <>Monthly money data lags about a month; the last change is carried forward up to 2 months.</>,
    ],
    related: ['net-liquidity', 'fed-vs-2y', 'm2', 'credit'],
  },

  'recession-risk': {
    what: <>A probability-style score (0–1) that the US economy is in, or entering, a recession, built from 15 economic series
      in four groups. Grey bands are official NBER recessions.</>,
    how: (
      <ol>
        <li>Transform each input into a change: e.g. unemployment 3-month change, claims 13-week % change, GDP quarterly % change, how fast yield-curve spreads are falling.</li>
        <li>Fit one normal distribution to the readings in <b>recession months</b> and another to <b>expansion months</b>.</li>
        <li>Run a two-state <b>Bayesian filter</b> month by month: start from last month's probability, adjust for how persistent each regime is, then update with how likely today's reading is under each regime.</li>
        <li>Readings more than 2 standard deviations into one regime are forced to exactly 0 or 1.</li>
        <li>Min-max rescale each series, average within each category, rescale again, and take a weighted mean of the categories (interest rates weight 0.2, others 1).</li>
      </ol>
    ),
    formula: 'prior_t = P(rec→rec)·p_{t−1} + (1 − P(exp→exp))·(1 − p_{t−1})\np_t = prior_t·N_rec(x_t) ÷ [ prior_t·N_rec(x_t) + (1 − prior_t)·N_exp(x_t) ]\nRecession risk = Σ w_c · category_c ÷ Σ w_c',
    read: [
      <><b>When the headline crosses 0.5</b> → it has historically coincided with NBER recessions; it averages ≈0.46 during recessions and ≈0.08 in expansions.</>,
      <><b>When only the interest-rate leg rises</b> → the curve is flattening/inverting; this leads but gives false alarms (late 1990s, 2022–26), so it gets a low weight.</>,
      <><b>When employment rises first</b> → layoffs feeding back into spending is the stage that historically turns a slowdown into a recession.</>,
      <><b>When readings stay below ~0.1</b> → expansion; the stock market's main risk then is valuation and liquidity, not the business cycle.</>,
    ],
    caveats: [
      <>In-sample: the distributions are fitted on all past recessions, so the back-test looks better than real time would have.</>,
      <>It confirms rather than predicts — GDP and GDI arrive quarterly and with a lag.</>,
    ],
    related: ['labor', 'yield-curve', 'sahm', 'credit'],
  },

  // ================= Price metrics =================
  'quantile-fan': {
    what: <>Bitcoin's long-run growth corridor from Cowen's May 2026 asymmetric quantile regression: lines that price has stayed
      above 1%, 50% and 99% of the time, projected four years forward.</>,
    how: (
      <ol>
        <li>Express time as x = ln(days since 1 Jan 2009) − 7.9914.</li>
        <li>For each quantile τ, fit log₁₀(price) as a quadratic in x so that a fraction τ of daily closes lies below the line (quantile regression).</li>
        <li>Cowen's published coefficients give the 1/50/99% lines; the refit lines (1–99%) are re-estimated on all data each refresh.</li>
        <li>The negative x² term makes the lines bend over time — diminishing returns, stronger on the upper side.</li>
      </ol>
    ),
    formula: 'log₁₀ P_τ = c + a·x + b·x²,   x = ln(days since 2009-01-01) − 7.9914\n 1%: c=2.837 a=2.578 b=−0.024\n50%: c=3.214 a=2.482 b=−0.113\n99%: c=4.028 a=1.904 b=−0.326',
    read: [
      <><b>When price breaks below the 1% line</b> → historically brief and close to generational lows (2010, 2015, COVID 2020, FTX 2022) — Cowen's "golden pocket".</>,
      <><b>When price is near the median</b> → fair value by this model; mid-cycle.</>,
      <><b>When price tags the 99% line</b> → historically blow-off territory; the band narrows each cycle, so tops come in lower relative to it.</>,
      <><b>When the fan narrows</b> → expected volatility is falling over time; each future cycle has a smaller upside multiple.</>,
    ],
    caveats: [<>A curve fit to one asset's 15-year history; it describes the past and could break if the adoption curve changes.</>],
    related: ['log-regression', 'price-risk', 'cowen-corridor'],
  },

  'log-regression': {
    what: <>The classic Bitcoin "fair value" line: a straight line through log price against log time, plus refit 1% and 99%
      quantile lines for context.</>,
    how: (
      <ol>
        <li>Take daily closes from July 2010.</li>
        <li>Fit log₁₀(price) = a·ln(days since 2009) + b by least squares.</li>
        <li>Extend the fitted line four years forward.</li>
      </ol>
    ),
    formula: 'log₁₀(fair value) = a · ln(days since 2009-01-01) + b',
    read: [
      <><b>When price is far above fair value</b> → past cycle tops sat several multiples above it.</>,
      <><b>When price dips below fair value</b> → has marked bear-market accumulation zones.</>,
      <><b>When the 99% line and fair value converge</b> → shows why the quantile model replaced this one: tops are compressing faster than a straight line allows.</>,
    ],
    caveats: [<>A single straight line can't bend, so it increasingly overstates future tops; the quantile fan is the current model.</>],
    related: ['quantile-fan', 'price-risk'],
  },

  'btc-mas': {
    what: <>Price with the moving averages Cowen uses to judge the trend: the <b>Bull Market Support Band</b> (20-week SMA +
      21-week EMA), the 50-week SMA and the 200-week SMA. Works for any asset.</>,
    how: (
      <ol>
        <li>20W SMA = average close of the last 140 days; 21W EMA = exponential average with span 147 days.</li>
        <li>50W SMA = 350-day average; 200W SMA = 1,400-day average.</li>
      </ol>
    ),
    formula: 'SMA_n = (1/n) Σ close over last n days\nEMA_t = α·close_t + (1 − α)·EMA_{t−1},   α = 2 ÷ (span + 1)',
    read: [
      <><b>When price holds above the Bull Market Support Band</b> → bull-market behaviour; losing it has often preceded deeper corrections.</>,
      <><b>When price reclaims the 50W SMA with two consecutive weekly closes</b> → Cowen's confirmation that a bear market is likely over.</>,
      <><b>When Bitcoin touches the 200W SMA</b> → it has marked cycle floors (2015, 2018–19, 2022 briefly below).</>,
      <><b>When the band rejects price from below</b> → it acts as bear-market resistance instead.</>,
    ],
    related: ['cowen-corridor', 'price-risk', 'realized-price'],
  },

  'cowen-corridor': {
    what: <>A corridor around the 20-week SMA that narrows over time: the upper bound shrinks and the lower bound grows with the
      square root of Bitcoin's age. Price has historically lived inside it.</>,
    how: (
      <ol>
        <li>Compute the 20-week SMA.</li>
        <li>Count days d since 18 July 2010.</li>
        <li>Upper = 20W SMA × 16π² ÷ √d; lower = 20W SMA × √d ÷ 100.</li>
        <li>Corridor risk = log-position of price between them (0 = lower edge, 1 = upper edge).</li>
      </ol>
    ),
    formula: 'upper = SMA₂₀w × 16π² ÷ √d\nlower = SMA₂₀w × √d ÷ 100,   d = days since 2010-07-18\nrisk = (ln P − ln lower) ÷ (ln upper − ln lower)',
    read: [
      <><b>When price presses the upper bound</b> → historically near cycle tops.</>,
      <><b>When price nears the lower bound</b> → capitulation zones.</>,
      <><b>When the bounds converge</b> → the model's way of encoding diminishing returns; eventually it will stop being useful.</>,
    ],
    caveats: [<>An empirical fit with hand-picked constants; it has no economic mechanism behind it.</>],
    related: ['btc-mas', 'price-risk', 'quantile-fan'],
  },

  'ytd-roi': YTD_EXPLAINER('Bitcoin', [
    <><b>When the current year tracks its midterm-year analogues</b> (2014, 2018, 2022) → all three ended deeply negative, four years apart.</>,
    <><b>When it runs above the ±σ band</b> → this year is unusually strong versus its peers; analogues are losing relevance.</>,
    <><b>When the post-halving year</b> (2013, 2017, 2021, 2025) is selected → historically the strongest year of the cycle.</>,
  ]),

  'roi-rate-hike': {
    what: <>How an asset behaved after the <b>first Fed rate hike</b> of each tightening cycle since the 1950s, with the latest
      cycle highlighted.</>,
    how: ROI_EVENT_HOW,
    formula: 'ROI(t days after event) = close(event + t) ÷ close(event)',
    read: [
      <><b>When the S&amp;P 500 is shown</b> → first hikes have usually come mid-cycle; stocks often kept rising for a while before tightening bit.</>,
      <><b>When the current path lags the historical spread</b> → markets are reacting worse than usual to this cycle's tightening.</>,
      <><b>For Bitcoin</b> → Cowen notes BTC weakened about 7 weeks after the September hikes of 2018 and 2022.</>,
    ],
    caveats: [<>Every cycle starts from different inflation, valuations and growth; the spread between lines is as informative as the average.</>],
    related: ['fed-vs-2y', 'liquidity-risk', 'inflation'],
  },

  'roi-after-peak': {
    what: <>Bitcoin's drawdown path after each cycle top, so today's bear market can be compared with previous ones.</>,
    how: ROI_EVENT_HOW,
    formula: 'ROI(t) = close(peak + t) ÷ close(peak)',
    read: [
      <><b>When the bear market reaches days ~360–410</b> → past lows came on days 406, 363 and 376 after the peak.</>,
      <><b>When drawdowns approach −77% to −84%</b> → the depth of past bear markets, though each cycle's drawdown has tended to be shallower.</>,
      <><b>When a sharp relief rally appears months after the peak</b> → common in every bear market and not the bottom.</>,
    ],
    caveats: [<>Only four completed cycles; time analogues are useful framing but not precise.</>],
    related: ['roi-after-bottom', 'roi-after-halving', 'risk'],
  },

  'roi-after-bottom': {
    what: <>Bitcoin's recovery path from each cycle low.</>,
    how: ROI_EVENT_HOW,
    formula: 'ROI(t) = close(bottom + t) ÷ close(bottom)',
    read: [
      <><b>When the first year after a low is choppy</b> → normal; recoveries have typically spent months basing before trending.</>,
      <><b>When the current path runs below prior cycles</b> → consistent with diminishing returns, each cycle's multiple has been smaller.</>,
      <><b>When the bottom is retested in the first months</b> → happened in several cycles before the trend turned.</>,
    ],
    caveats: [<>The current cycle's bottom is only known in hindsight — the highlighted line assumes the last anchor in the config.</>],
    related: ['roi-after-peak', 'roi-after-halving', 'mvrv-z'],
  },

  'roi-after-halving': {
    what: <>Bitcoin's path after each block-reward halving (2012, 2016, 2020, 2024), the anchor for the "four-year cycle".</>,
    how: ROI_EVENT_HOW,
    formula: 'ROI(t) = close(halving + t) ÷ close(halving)',
    read: [
      <><b>When ~12–18 months have passed since the halving</b> → past cycle tops arrived in this window; this cycle peaked about 535 days after.</>,
      <><b>When ~890–925 days have passed</b> → where past cycle lows came.</>,
      <><b>When the current line flattens versus earlier ones</b> → the halving's supply shock shrinks each time as issuance falls.</>,
    ],
    caveats: [<>Correlation with the halving may partly be coincidence with global liquidity cycles, which Cowen also stresses.</>],
    related: ['roi-after-peak', 'ytd-roi', 'liquidity-risk'],
  },

  dominance: {
    what: <>Bitcoin's and Ethereum's share of the crypto market. The headline is <b>BTC dominance excluding stablecoins</b>,
      the version Cowen uses, measured against the whole market like TradingView.</>,
    how: (
      <ol>
        <li><b>Whole market</b> (solid lines): daily total crypto market cap and BTC/ETH shares from CoinMarketCap since April 2013, refreshed daily; today's point is a live CoinGecko snapshot (the two agree to about 0.1 points).</li>
        <li>Ex-stablecoins = BTC market cap ÷ (total − stablecoin supply from DefiLlama). DefiLlama starts in Nov 2017; stablecoins were under ~0.5% of the market before then and count as zero.</li>
        <li><b>Basket</b> (dashed): BTC ÷ a 15-coin basket, kept for comparison. It leaves out the altcoin long tail, so it reads several points higher.</li>
      </ol>
    ),
    formula: 'BTC.D = BTC mcap ÷ total crypto mcap × 100\nBTC.D ex-stables = BTC mcap ÷ (total crypto mcap − stablecoin supply) × 100',
    read: [
      <><b>When BTC dominance rises</b> → capital moving up the quality ladder (alts → BTC); typical of tight liquidity and bear markets.</>,
      <><b>When BTC dominance falls sharply</b> → "altseason"; historically late in bull markets (early 2018, 2021).</>,
      <><b>When stablecoin share rises</b> → money moving to the sidelines; it spikes during crashes.</>,
      <><b>When dominance rises only because alts fall faster</b> → check altcoins in USD and in BTC terms before calling BTC strength.</>,
    ],
    caveats: [<>Compare levels with Cowen on the solid (whole-market) lines. Ours runs about 0.2–0.7 points above his ex-stablecoin figures (Jul–Oct 2026), most likely small differences in which stablecoins are counted.</>,
      <>Whole-market history comes from CoinMarketCap's website data endpoint, which is undocumented and may change without notice. It's used here for personal use only.</>],
    related: ['eth-btc', 'ssr', 'flippening'],
  },

  ssr: {
    what: <>Bitcoin's market cap divided by total stablecoin supply: how big Bitcoin is relative to the dollar "dry powder"
      sitting in crypto.</>,
    how: <ol><li>BTC market cap (CoinMetrics) ÷ total stablecoin supply (DefiLlama), daily.</li></ol>,
    formula: 'SSR = BTC market cap ÷ total stablecoin supply',
    read: [
      <><b>When SSR is low</b> → lots of stablecoin buying power relative to BTC; has accompanied bear-market lows and early recoveries.</>,
      <><b>When SSR is high</b> → BTC has outrun the stablecoin base; less fuel for further gains.</>,
      <><b>When SSR trends lower over years</b> → largely structural, as stablecoins have grown faster than BTC.</>,
    ],
    caveats: [<>Stablecoins are increasingly used for payments and DeFi, not just as sidelined cash.</>],
    related: ['dominance', 'risk'],
  },

  flippening: {
    what: <>Ethereum's market cap as a percentage of Bitcoin's. 100 would mean Ethereum had overtaken Bitcoin (the
      "flippening").</>,
    how: <ol><li>ETH market cap ÷ BTC market cap × 100, daily.</li></ol>,
    formula: 'Flippening index = ETH mcap ÷ BTC mcap × 100',
    read: [
      <><b>When it spikes</b> → speculative alt phases (mid-2017 near ~80%, late 2021 near ~55%).</>,
      <><b>When it trends down</b> → tight liquidity favours BTC; Cowen links ETH weakness vs BTC to restrictive policy.</>,
    ],
    related: ['eth-btc', 'dominance'],
  },

  'fear-greed': {
    what: <>alternative.me's daily crypto sentiment index, 0 (extreme fear) to 100 (extreme greed), since February 2018.</>,
    how: <>Built by alternative.me from volatility, momentum/volume, social media, dominance and search trends. CycleScope uses its
      90-day average ÷ 100 as one component of Price Risk.</>,
    formula: 'Price-risk component = SMA₉₀(F&G) ÷ 100',
    read: [
      <><b>When the index sits below 20 for weeks</b> → extreme fear has clustered near local and cycle lows (2018, mid-2022).</>,
      <><b>When it holds above 75</b> → greed; often near local highs, though it can stay high through strong trends.</>,
      <><b>When price makes new highs but greed fades</b> → weakening conviction behind the move.</>,
    ],
    caveats: [<>A contrarian gauge works best at extremes; mid-range readings carry little information.</>],
    related: ['price-risk', 'social-risk'],
  },

  // ================= On-chain =================
  'realized-price': {
    what: <>The average price at which every bitcoin last moved on-chain — the market's aggregate cost basis.</>,
    how: (
      <ol>
        <li>Realized cap values each coin at the price when it last moved; CoinMetrics' free tier provides MVRV, so realized cap = market cap ÷ MVRV.</li>
        <li>Realized price = realized cap ÷ circulating supply.</li>
      </ol>
    ),
    formula: 'Realized cap = Market cap ÷ MVRV\nRealized price = Realized cap ÷ Supply',
    read: [
      <><b>When price falls to realized price</b> → the average holder is at break-even; every prior bear market reached it.</>,
      <><b>When price stays well above it</b> → most holders are in profit; normal in bull markets.</>,
      <><b>When realized price and the 200W SMA cross</b> → both are slow cost-basis/trend measures; past bottoms formed near the lower of the two.</>,
    ],
    related: ['balanced-terminal', 'mvrv', 'btc-mas'],
  },

  mvrv: {
    what: <>Market value to realized value: how far price is above or below the aggregate cost basis.</>,
    how: <ol><li>CoinMetrics' CapMVRVCur = market cap ÷ realized cap.</li></ol>,
    formula: 'MVRV = Market cap ÷ Realized cap = Price ÷ Realized price',
    read: [
      <><b>When MVRV drops below 1</b> → price is under the average cost basis; historically the capitulation zone (2015, 2018, 2020 briefly, 2022).</>,
      <><b>When MVRV exceeds ~3–3.5</b> → holders sit on large paper gains; past tops (2013, 2017, 2021) peaked above it, each lower than the last.</>,
      <><b>When MVRV is 1.5–2.5</b> → typical mid-cycle range.</>,
    ],
    related: ['mvrv-z', 'realized-price', 'onchain-risk'],
  },

  'mvrv-z': {
    what: <>MVRV expressed as a z-score: the gap between market cap and realized cap, measured in standard deviations of market cap.
      It normalises the cost-basis gap for Bitcoin's growth.</>,
    how: (
      <ol>
        <li>Gap = market cap − realized cap.</li>
        <li>Divide by the standard deviation of market cap over all history up to that day (expanding window, minimum 1 year).</li>
      </ol>
    ),
    formula: 'MVRV-Z = (Market cap − Realized cap) ÷ σ_expanding(Market cap)',
    read: [
      <><b>When MVRV-Z drops below 0</b> → historically within weeks to months of a cycle bottom (2015, 2018, 2022).</>,
      <><b>When it rises above ~7</b> → historical top zone in earlier cycles; recent peaks have been lower.</>,
      <><b>When it can't go below zero</b> → Cowen: a true cycle bottom needs price below realized price.</>,
    ],
    caveats: [<>Other sites use different σ windows, so absolute levels differ between sources.</>],
    related: ['mvrv', 'realized-price', 'onchain-risk'],
  },

  puell: {
    what: <>The dollar value of newly mined bitcoin each day compared with its 1-year average: a gauge of miner revenue stress or
      windfall.</>,
    how: <ol><li>Daily issuance in USD (CoinMetrics) ÷ its 365-day average.</li></ol>,
    formula: 'Puell = Issuance_USD(today) ÷ SMA₃₆₅(Issuance_USD)',
    read: [
      <><b>When Puell falls below ~0.5</b> → miners earn far less than usual; historically near bottoms and after halvings.</>,
      <><b>When it rises above ~3–4</b> → miners earn a windfall and tend to sell; past tops.</>,
      <><b>When a halving happens</b> → issuance halves overnight, pushing Puell down mechanically for a year.</>,
    ],
    related: ['hashrate', 'onchain-risk'],
  },

  hashrate: {
    what: <>The total computing power securing Bitcoin, in terahashes per second.</>,
    how: <>CoinMetrics' daily mean hash-rate estimate, derived from block times and difficulty.</>,
    read: [
      <><b>When hash rate makes new highs</b> → miners are investing, confident in future prices; the long-run trend has been relentlessly up.</>,
      <><b>When it drops sharply</b> → miner capitulation (late 2018, late 2022) or forced relocation (mid-2021 China ban); past capitulations clustered near lows.</>,
      <><b>When the 30-day average crosses back above the 60-day</b> → the "hash ribbon" recovery signal some analysts watch.</>,
    ],
    caveats: [<>Hash rate follows price with a lag; it's a health check rather than a timing tool.</>],
    related: ['puell', 'fees'],
  },

  'active-addresses': {
    what: <>Unique addresses that sent or received coins each day — a rough proxy for network usage.</>,
    how: <>CoinMetrics' AdrActCnt, daily. Use the moving-average selector to smooth weekly patterns.</>,
    read: [
      <><b>When active addresses rise with price</b> → organic usage is growing with the rally.</>,
      <><b>When price rises but addresses stall</b> → the move is driven by fewer, larger players (exchange/ETF custody).</>,
      <><b>When addresses spike suddenly</b> → can be speculative waves or spam/inscription activity rather than new users.</>,
    ],
    caveats: [<>One person can use many addresses, and batching by exchanges hides users, so it's not a user count.</>],
    related: ['fees', 'social-risk'],
  },

  fees: {
    what: <>Total transaction fees paid to Bitcoin miners each day, in US dollars.</>,
    how: <>Fees in BTC (CoinMetrics) × daily price.</>,
    formula: 'Fees_USD = Fees_BTC × Price',
    read: [
      <><b>When fees spike</b> → block space is in demand: speculative frenzies (Dec 2017, Apr 2021) or inscription/ordinal waves (2023–24).</>,
      <><b>When fees stay quiet into a price top</b> → happened in 2024–25, which is why fee risk is weighted 0 in on-chain risk.</>,
    ],
    related: ['active-addresses', 'onchain-risk'],
  },

  'eth-mvrv': {
    what: <>Ethereum's market value divided by its realized value: how far ETH trades above or below its holders' average cost.</>,
    how: <>CoinMetrics' CapMVRVCur for ETH.</>,
    formula: 'ETH MVRV = ETH market cap ÷ ETH realized cap',
    read: [
      <><b>When ETH MVRV drops below 1</b> → price under the average cost basis; past bear-market lows (late 2018, March 2020, mid-2022).</>,
      <><b>When it climbs well above 2–3</b> → large unrealised profits; past tops.</>,
    ],
    related: ['mvrv', 'eth-btc', 'flippening'],
  },

  'balanced-terminal': {
    what: <>A floor and a ceiling for Bitcoin's cycle built from coin age: <b>balanced price</b> (deep-bottom floor), <b>realized
      price</b> (cost basis) and <b>terminal price</b> (cycle ceiling).</>,
    how: (
      <ol>
        <li><b>Transferred price</b> = cumulative coin-days destroyed (in USD) ÷ (supply × market age in days): the average value of coin age spent.</li>
        <li><b>Balanced price</b> = realized price − transferred price.</li>
        <li><b>Terminal price</b> = transferred price × 21.</li>
        <li><b>CVDD</b> = cumulative value-days destroyed ÷ (market age in days × 6,000,000).</li>
        <li>Terminal price risk = log-position of price between balanced (0) and terminal (1) price.</li>
      </ol>
    ),
    formula: 'Balanced = Realized price − Transferred price\nTerminal = Transferred price × 21\nCVDD = Σ value-days destroyed ÷ (age_days × 6,000,000)',
    read: [
      <><b>When price reaches balanced price</b> → the deepest points of past bear markets (2015, 2018, 2022).</>,
      <><b>When price approaches terminal price</b> → has capped cycle tops.</>,
      <><b>When price sits between realized and terminal price</b> → normal bull-market range.</>,
    ],
    caveats: [<>Free data from bitcoin-data.com covers only the last ~4 years; the stored history grows daily.</>,
      <>bitcoin-data.com publishes terminal price and CVDD about 3.3× too low (it divides by circulating supply where the formula uses 6M), so the app multiplies them by supply ÷ 6M and rebuilds balanced price from realized price − terminal ÷ 21. This reproduces Cowen's figures (15 Jul 2026: terminal $320K, balanced $37.7K) and puts CVDD at the Nov 2022 low.</>],
    related: ['realized-price', 'supply-profit', 'onchain-risk'],
  },

  'supply-profit': {
    what: <>The share of circulating bitcoin whose last on-chain move happened at a lower price than today — i.e. coins currently
      in profit.</>,
    how: <>Supply in profit (BTC, from bitcoin-data.com) ÷ circulating supply × 100.</>,
    formula: 'Supply in profit % = BTC last moved below today’s price ÷ Supply × 100',
    read: [
      <><b>When it nears 100%</b> → almost everyone is in profit; accompanies euphoric tops and all-time highs.</>,
      <><b>When it falls toward or below 50%</b> → half the supply is underwater; capitulation lows (e.g. late 2022).</>,
      <><b>When it dips sharply mid-bull</b> → recent buyers are underwater; corrections often end as weak hands sell.</>,
    ],
    caveats: [<>Free data covers ~4 years and accumulates daily.</>],
    related: ['balanced-terminal', 'mvrv'],
  },

  // ================= New: whales & influencers =================
  'whale-activity': {
    what: <>Two ITC-style 0–1 scores built from free exchange-flow data. <b>Whale Activity</b> measures how busy large holders are
      moving coins to and from exchanges; <b>Whale Selling Pressure</b> measures the direction — coins flowing onto exchanges
      (distribution) or leaving them (accumulation into self-custody).</>,
    how: (
      <ol>
        <li><b>Activity inputs</b> (BTC, CoinMetrics): gross exchange flow in USD (7-day avg) ÷ market cap; gross flow in BTC ÷ coins held on exchanges; 7-day average inflow; 7-day average outflow.</li>
        <li><b>Selling Pressure inputs</b>: 30-day net flow (inflow − outflow) ÷ coins held on exchanges; 30-day % change in the exchange balance; log of the 7-day inflow ÷ outflow ratio.</li>
        <li>Rank each input against its trailing <b>4, 6 and 8 years</b> (percentile 0–1, look-ahead free) and take the median of the three: ITC's method for staying robust to regime changes.</li>
        <li>Smooth each input: 10% of today's reading plus 90% of yesterday's score.</li>
        <li>Activity = average of its four inputs; Selling Pressure = average of its three.</li>
      </ol>
    ),
    formula: 'pctₖ(x) = percentile of x within the trailing k years,  k ∈ {4, 6, 8}\ninput score = median( pct₄, pct₆, pct₈ )\nscore_t = 0.1 · raw_t + 0.9 · score_{t−1}\nActivity = mean(4 volume inputs)   Selling Pressure = mean(3 direction inputs)',
    read: [
      <><b>When Selling Pressure is high</b> → net coins are moving onto exchanges, usually to be sold; has clustered near tops and during capitulation dumps.</>,
      <><b>When Selling Pressure is low</b> → coins are leaving exchanges into cold storage; typical of accumulation phases.</>,
      <><b>When Activity spikes with price falling</b> → forced or panic selling by large holders; often near the end of sharp drops.</>,
      <><b>When Activity spikes with price rising</b> → large holders distributing into strength.</>,
    ],
    caveats: [
      <>Free data has no per-transaction sizes, so "transactions over $1M" counts aren't available; that needs a paid key (Blockchair, Glassnode, CryptoQuant).</>,
      <>Which addresses belong to exchanges is CoinMetrics' heuristic; ETF and custodian flows can blur the picture.</>,
      <>Back-test: Selling Pressure read 0.72 at the Dec 2018 capitulation and 0.11 near the Oct 2025 top (coins were leaving exchanges for ETFs and treasuries), so it is a flow gauge, not a top signal on its own.</>,
    ],
    related: ['exchange-flows', 'onchain-risk', 'supply-profit'],
  },

  'exchange-flows': {
    what: <>Raw Bitcoin exchange flows: coins moving onto exchanges (inflow), off exchanges (outflow), the net of the two, and the
      total BTC held on exchanges, with price for reference.</>,
    how: (
      <ol>
        <li>CoinMetrics community metrics FlowInExNtv, FlowOutExNtv (BTC per day) and SplyExNtv (BTC held on exchanges).</li>
        <li>Net flow = inflow − outflow; positive means coins arriving on exchanges.</li>
      </ol>
    ),
    formula: 'Net flow = Exchange inflow − Exchange outflow',
    read: [
      <><b>When large inflows spike</b> → holders sending coins to sell; often seen at panic lows and blow-off tops.</>,
      <><b>When exchange balances trend down for months</b> → coins moving into self-custody or ETFs; a supply squeeze that has accompanied bull phases since 2020.</>,
      <><b>When net flow turns persistently positive</b> → distribution; watch alongside on-chain risk.</>,
    ],
    caveats: [<>Exchange address labelling is a heuristic and changes as exchanges reorganise wallets; level shifts can be artefacts.</>],
    related: ['whale-activity', 'supply-profit'],
  },

  'influencer-attention': {
    what: <>Two 0–1 indices of how much attention crypto <b>personalities</b> and <b>altcoins</b> are drawing compared with their
      own recent baselines, normalised so that big and small names count equally. Both feed Social Risk as components.</>,
    how: (
      <ol>
        <li><b>Influencer Attention Index</b>: daily Wikipedia page views for Michael Saylor, Vitalik Buterin, Satoshi Nakamoto, Changpeng Zhao, Brian Armstrong and Cathie Wood.</li>
        <li><b>Altcoin Speculation Attention</b>: Dogecoin, Solana, XRP Ledger, Cardano and Non-fungible token articles.</li>
        <li>For each article: 30-day average views ÷ its own 2-year median, logged, then converted to an expanding percentile (look-ahead free). This is the normalisation: a person with 500 views a day and one with 50,000 both score 1 when they are at their own record surge.</li>
        <li>Average the available articles (minimum two) into each index.</li>
        <li>The third panel shows the same ratio unlogged ("× normal", geometric mean across the group): 1 = usual attention, 2 = double.</li>
        <li>Optional: with a free YouTube Data API key (Data page), daily subscriber and view totals of major crypto channels are recorded. YouTube view growth joins the influencer index after 90 days of history.</li>
      </ol>
    ),
    formula: 'surgeᵢ = ln( SMA₃₀(viewsᵢ) ÷ median₂y(viewsᵢ) )\nscoreᵢ = expanding percentile rank of surgeᵢ\nIndex = mean(scoreᵢ over available articles)',
    read: [
      <><b>When both indices are above ~0.85</b> → personalities and memecoins are drawing unusual attention; historically late-cycle (0.99 in Dec 2017, 0.86–0.95 in Apr 2021).</>,
      <><b>When they are below ~0.3</b> → speculative interest has faded; typical of bear markets (altcoins 0.07 in Nov 2022).</>,
      <><b>When one name spikes alone</b> → usually news (a lawsuit, an arrest, a corporate move), not market-wide euphoria; open the components in the legend to see how many are rising.</>,
    ],
    caveats: [
      <>X/Twitter follower history isn't free, and Reddit and CoinGecko community data are blocked or empty, so they're not included.</>,
      <>Person pages are news-sensitive (Cathie Wood also moves with the stock market), which makes this noisier than the coin-level attention series.</>,
      <>Some articles start later (Cathie Wood 2021, Solana 2021), so the indices have fewer inputs in earlier years; the altcoin index starts in 2020.</>,
    ],
    related: ['social-risk', 'social-components', 'wikipedia-views'],
  },

  // ================= Social =================
  'wikipedia-views': {
    what: <>Daily human page views of the English Wikipedia articles for Bitcoin, Ethereum and Cryptocurrency — a clean, free
      proxy for retail curiosity since July 2015.</>,
    how: <>Wikimedia REST API, per-article daily views with agent = user (bots excluded). Use the moving-average selector (e.g. 30D)
      to smooth daily noise.</>,
    read: [
      <><b>When views spike several-fold above their baseline</b> → newcomers flooding in; the biggest spikes were Dec 2017 and early 2021.</>,
      <><b>When views sit near multi-year lows</b> → disinterest typical of bear markets.</>,
      <><b>When views rise during a crash</b> → panic also draws readers; read it alongside price direction.</>,
    ],
    caveats: [<>Wikipedia traffic overall has declined for years (search snippets, AI answers), so compare peaks within a cycle rather than across cycles.</>],
    related: ['social-risk', 'google-trends', 'influencer-attention'],
  },

  'google-trends': {
    what: <>Worldwide monthly Google search interest for "bitcoin", "ethereum" and "crypto" since 2004, each scaled so its peak
      month = 100.</>,
    how: <>Fetched via pytrends with the full time range; incomplete (current) months are dropped. Each term is fetched separately,
      so lines are not on a common scale.</>,
    read: [
      <><b>When interest hits 80–100</b> → retail mania; "bitcoin" peaked in December 2017, near that cycle's top.</>,
      <><b>When each cycle's peak is lower than the last</b> → retail participation per cycle has shrunk as institutions became the marginal buyer.</>,
      <><b>When interest bottoms out for a year</b> → consistent with bear-market lows.</>,
    ],
    caveats: [<>Google rescales the whole series each fetch, and values are sampled, so small monthly changes are noise.</>],
    related: ['social-risk', 'wikipedia-views'],
  },

  'social-components': {
    what: <>The individual attention-surge scores that make up Social Risk, so you can see which source is driving the composite.</>,
    how: <>Each line is the expanding percentile of ln(attention ÷ its own baseline): 30-day average views ÷ 2-year median for
      Wikipedia; monthly interest ÷ 24-month median for Google. Social risk averages all available components.</>,
    formula: 'componentᵢ = expanding percentile rank of ln( levelᵢ ÷ rolling medianᵢ )\nSocial risk = mean(componentᵢ)',
    read: [
      <><b>When all components rise together</b> → broad-based attention; historically the signature of retail-driven tops.</>,
      <><b>When only Ethereum or altcoin components rise</b> → a rotation into speculation, typical late in bull markets.</>,
      <><b>When components diverge between Wikipedia and Google</b> → one source may be distorted (e.g. a news story); trust the consensus.</>,
    ],
    related: ['social-risk', 'influencer-attention', 'google-trends'],
  },

  'macro-attention': {
    what: <>Public attention to "Recession" and "Stock market crash" on Wikipedia (and optionally "Gold as an investment") against
      the S&amp;P 500 — a contrarian fear gauge.</>,
    how: <>Daily human page views from the Wikimedia API since July 2015.</>,
    read: [
      <><b>When "stock market crash" views spike</b> → historically near panic lows (March 2020, 2022 lows), not at tops.</>,
      <><b>When "recession" views rise for months</b> → widespread worry; recessions that everyone expects have often been delayed or mild.</>,
      <><b>When gold-investment views surge</b> → retail chasing gold, often late in a gold rally.</>,
    ],
    related: ['vix', 'recession-risk', 'fear-greed'],
  },

  // ================= Ratios =================
  'spx-gold': {
    what: <>The S&amp;P 500 priced in ounces of gold — Cowen's primary gauge of risk appetite, back to 1928.</>,
    how: RATIO_HOW,
    formula: 'Ratio = S&P 500 ÷ Gold (USD/oz)',
    read: [
      <><b>When the ratio rises</b> → equities lead gold; risk-on growth regimes (1950s–60s, 1980s–90s, 2010s).</>,
      <><b>When it breaks down from a long uptrend</b> → late-cycle rotation into defensives; secular peaks came in 1929, the late 1960s and 1999.</>,
      <><b>When it falls toward multi-decade lows</b> → gold dominance; secular lows came in 1932, 1980 and 2011.</>,
      <><b>Cowen's 2026 read</b> → he called a breakdown in Feb 2026, citing 1973 and 2008 as analogues where the ratio made no new highs afterwards.</>,
    ],
    related: ['btc-gold', 'gold-long', 'breadth'],
  },

  'btc-gold': {
    what: <>Bitcoin priced in ounces of gold — Bitcoin's performance against the oldest store of value.</>,
    how: RATIO_HOW,
    formula: 'Ratio = BTC ÷ Gold',
    read: [
      <><b>When BTC/gold peaks</b> → it has topped with BTC's USD cycle, sometimes earlier.</>,
      <><b>When roughly a year has passed since the peak</b> → past BTC/gold bottoms came about a year after the cycle top (2014, 2018, 2021–22).</>,
      <><b>When a March relief rally appears in a midterm year</b> → Cowen notes it has not been the bottom.</>,
    ],
    related: ['spx-gold', 'btc-spx', 'roi-after-peak'],
  },

  'btc-spx': {
    what: <>Bitcoin priced in units of the S&amp;P 500 — whether crypto is outperforming equities.</>,
    how: RATIO_HOW,
    formula: 'Ratio = BTC ÷ S&P 500',
    read: [
      <><b>When the ratio rises</b> → liquidity is reaching the riskiest assets; strong in loose regimes.</>,
      <><b>When BTC weakens against stocks while stocks still rise</b> → Cowen's late-cycle signal (2019 analogue): capital moves up the quality ladder.</>,
    ],
    related: ['btc-gold', 'liquidity-risk'],
  },

  'eth-btc': {
    what: <>Ethereum priced in bitcoin — the main gauge of altcoin strength versus BTC.</>,
    how: RATIO_HOW,
    formula: 'Ratio = ETH ÷ BTC',
    read: [
      <><b>When ETH/BTC rises fast</b> → speculative alt phases; peaks in mid-2017 and late 2021.</>,
      <><b>When it bleeds lower for years</b> → tight monetary policy; Cowen links ETH weakness vs BTC to restrictive conditions.</>,
      <><b>When it bounces briefly</b> → alt strength only counts when it's broad and sustained against BTC.</>,
    ],
    related: ['dominance', 'flippening', 'liquidity-risk'],
  },

  'gold-silver': {
    what: <>How many ounces of silver buy one ounce of gold.</>,
    how: RATIO_HOW,
    formula: 'Ratio = Gold ÷ Silver',
    read: [
      <><b>When the ratio spikes</b> → risk-off stress; silver (more industrial) falls harder (2008, March 2020 above 100).</>,
      <><b>When it falls sharply</b> → silver outperforms in late-cycle inflationary booms (1980, 2011).</>,
      <><b>When silver peaks before gold</b> → Cowen: a recurring late-cycle pattern (1973–74, 2011).</>,
    ],
    related: ['gold-long', 'real-yield', 'dollar'],
  },

  breadth: {
    what: <>Equal-weight S&amp;P 500 (RSP) relative to the cap-weighted index: are most stocks participating, or only the giants?</>,
    how: RATIO_HOW,
    formula: 'Ratio = RSP ÷ S&P 500',
    read: [
      <><b>When the ratio falls while the index rises</b> → narrow leadership; seen in 1998–2000 and 2023–26.</>,
      <><b>When it rises</b> → broad participation; typical of early-cycle recoveries.</>,
      <><b>When narrow leadership persists for years</b> → Cowen's "flight to quality" in tight liquidity; the index can keep rising but becomes fragile.</>,
    ],
    related: ['spx-gold', 'credit'],
  },

  // ================= Macro =================
  'net-liquidity': {
    what: <>A popular proxy for dollars actually available to markets: the Fed's balance sheet minus money parked at the Treasury
      and in the reverse repo facility.</>,
    how: (
      <ol>
        <li>Fed total assets (WALCL, weekly).</li>
        <li>Minus the Treasury General Account (WTREGEN).</li>
        <li>Minus the overnight reverse repo balance (RRPONTSYD).</li>
      </ol>
    ),
    formula: 'Net liquidity = Fed assets − TGA − Reverse repo',
    read: [
      <><b>When net liquidity rises</b> → more reserves in the system; has tracked risk-asset rallies (2020–21, 2023).</>,
      <><b>When it falls</b> → QT, TGA rebuilds or RRP inflows drain reserves; a headwind.</>,
      <><b>When QT ends</b> → removes a drag but isn't easing; Cowen notes BTC peaked before QT ended in 2019 and 2025.</>,
    ],
    caveats: [<>Correlation with markets varies; it's one input to liquidity, not the whole picture.</>],
    related: ['liquidity-risk', 'm2', 'fed-vs-2y'],
  },

  m2: {
    what: <>Year-over-year growth of the US M2 money supply (cash, deposits, money-market funds).</>,
    how: <>FRED M2SL, monthly, % change vs 12 months earlier.</>,
    formula: 'M2 YoY = (M2_t ÷ M2_{t−12} − 1) × 100',
    read: [
      <><b>When M2 growth turns up from a trough</b> → historically supportive for risk assets after a lag.</>,
      <><b>When it rolls over from a peak</b> → Cowen: BTC peaked before M2 growth rolled over and bottomed shortly after it peaked.</>,
      <><b>When M2 YoY goes negative</b> → rare; 2023 was the first time in FRED's history (since 1960).</>,
    ],
    related: ['net-liquidity', 'liquidity-risk', 'inflation'],
  },

  'fed-vs-2y': {
    what: <>The Fed's policy rate against the 2-year Treasury yield (the market's expectation for policy), and the spread
      between them.</>,
    how: <>Effective fed funds (DFF) minus the 2-year yield (DGS2), daily.</>,
    formula: 'Spread = Fed funds − 2Y yield',
    read: [
      <><b>When the spread is positive</b> → the Fed is tighter than the market expects; the market is pricing cuts.</>,
      <><b>When the 2Y falls well below fed funds</b> → "the Fed follows the 2-year": cuts have usually followed.</>,
      <><b>When the spread is clearly negative</b> → policy accommodative relative to expectations; needed for durable risk-on phases.</>,
    ],
    related: ['yield-curve', 'liquidity-risk', 'inflation'],
  },

  'yield-curve': {
    what: <>Treasury yields (10Y, 2Y, 10Y real) and the two classic recession spreads: 10Y − 2Y and 10Y − 3M.</>,
    how: <>FRED daily series T10Y2Y and T10Y3M.</>,
    formula: '10Y−2Y = DGS10 − DGS2\n10Y−3M = DGS10 − 3-month bill',
    read: [
      <><b>When the curve inverts</b> (spreads below 0) → every US recession since the late 1960s was preceded by an inversion, with long and variable lags.</>,
      <><b>When it re-steepens after an inversion</b> → recessions have tended to begin during the re-steepening, not at the deepest inversion.</>,
      <><b>When the curve inverts but nothing breaks for years</b> → 2022–26 showed lags can be very long; confirm with labour data.</>,
    ],
    related: ['recession-risk', 'fed-vs-2y', 'labor'],
  },

  'real-yield': {
    what: <>The 10-year inflation-adjusted Treasury yield (TIPS) against gold, with the yield axis inverted.</>,
    how: <>FRED DFII10, daily. The axis is inverted so the line moves with gold when the usual relationship holds.</>,
    read: [
      <><b>When real yields fall</b> (line rising) → gold's opportunity cost drops; gold has tended to rally (2019–20).</>,
      <><b>When real yields rise sharply</b> → headwind for gold and long-duration assets (2013, 2022).</>,
      <><b>When gold rises despite high real yields</b> → other buyers (central banks) dominate; seen since 2022.</>,
    ],
    related: ['gold-long', 'dollar', 'gold-silver'],
  },

  labor: {
    what: <>Cowen's main recession timing tools: the unemployment rate, initial jobless claims (4-week average) and payroll growth.</>,
    how: <>FRED UNRATE (monthly), ICSA (weekly, 4-week average), PAYEMS year-over-year %.</>,
    read: [
      <><b>When initial claims break above ~300K</b> → Cowen: no recession until claims print above this level.</>,
      <><b>When payroll growth YoY turns negative</b> → has coincided with every recession.</>,
      <><b>When unemployment rises non-linearly</b> → once it accelerates it has rarely stopped short of a recession.</>,
      <><b>When unemployment peaks</b> → stocks have usually bottomed before it.</>,
    ],
    related: ['sahm', 'jolts', 'recession-risk'],
  },

  jolts: {
    what: <>Job openings per unemployed person (JOLTS openings ÷ unemployed): how tight the labour market is.</>,
    how: <>FRED JTSJOL ÷ UNEMPLOY, monthly (data from December 2000).</>,
    formula: 'Ratio = Job openings ÷ Unemployed persons',
    read: [
      <><b>When the ratio is above 1</b> → more jobs than job seekers; tight market, wage pressure (peaked near 2 in 2022).</>,
      <><b>When it falls below 1</b> → slack; has preceded or accompanied recessions (2001, 2008, 2020).</>,
      <><b>When it declines steadily from a peak</b> → cooling labour demand, often before unemployment rises.</>,
    ],
    related: ['labor', 'sahm', 'recession-risk'],
  },

  sahm: {
    what: <>The Sahm Rule: how far the 3-month average unemployment rate has risen above its lowest level in the past year.</>,
    how: <>FRED SAHMREALTIME (computed with real-time data, monthly).</>,
    formula: 'Sahm = SMA₃(UNRATE) − min( SMA₃(UNRATE) over prior 12 months )',
    read: [
      <><b>When it reaches 0.5 percentage points</b> → has triggered near the start of every US recession since 1970.</>,
      <><b>When it triggers without a recession</b> → happened in 2024, when labour supply growth (immigration) lifted unemployment.</>,
      <><b>When it rises from near 0</b> → the labour market is softening; watch claims and payrolls.</>,
    ],
    related: ['labor', 'recession-risk', 'jolts'],
  },

  inflation: {
    what: <>Headline CPI, core CPI and core PCE inflation against the Fed funds rate and the real (inflation-adjusted) policy rate.</>,
    how: <>FRED price indices converted to year-over-year %; real fed funds = monthly average fed funds − core PCE YoY.</>,
    formula: 'Inflation YoY = (Index_t ÷ Index_{t−12} − 1) × 100\nReal fed funds = Fed funds − Core PCE YoY',
    read: [
      <><b>When real fed funds is clearly positive</b> → policy is restrictive; historically it eventually slows growth.</>,
      <><b>When inflation is supply-driven</b> (oil) → Cowen: the Fed is in "checkmate" — hiking hurts growth, cutting risks more inflation.</>,
      <><b>When core inflation falls toward 2% with policy still tight</b> → room for cuts; markets usually price them early.</>,
    ],
    related: ['fed-vs-2y', 'liquidity-risk', 'business-cycle'],
  },

  'business-cycle': {
    what: <>Cowen's ITC Business Cycles Model: one index combining stocks, unemployment, the policy rate, inflation and money
      supply. Sustained declines have lined up with slowdowns and recessions.</>,
    how: (
      <ol>
        <li>Monthly S&amp;P 500 average ÷ unemployment rate squared: strong markets with low unemployment = high readings.</li>
        <li>× the policy rate (FEDFUNDS) and × CPI year-over-year: rates and inflation rise late in expansions.</li>
        <li>÷ M2 to normalise for the growth of the money supply (× 1000 for readability).</li>
      </ol>
    ),
    formula: 'BCM = ( SPX ÷ UNRATE² ) × FEDFUNDS × CPI_YoY ÷ M2 × 1000',
    read: [
      <><b>When the model rises steeply</b> → a late, hot expansion: strong stocks, low unemployment, rising rates and inflation.</>,
      <><b>When it rolls over and declines for months</b> → historically lines up with slowdowns and recessions (grey bands).</>,
      <><b>When it collapses toward zero</b> → happens mechanically when rates or inflation are near zero (2009–15, 2020–21), so read those eras with caution.</>,
    ],
    caveats: [<>The multiplication makes it very sensitive to the policy rate; a cutting cycle drags it down even without a recession.</>],
    related: ['recession-risk', 'inflation', 'labor'],
  },

  credit: {
    what: <>Corporate credit spreads (extra yield investors demand over Treasuries) and broad financial-conditions indices.</>,
    how: <>FRED: Moody's Baa − 10Y (long history), ICE BofA high-yield and investment-grade OAS, Chicago Fed NFCI and St. Louis Fed
      stress index.</>,
    read: [
      <><b>When spreads widen quickly</b> → credit stress; every recession has seen a sharp widening (2001, 2008, 2020).</>,
      <><b>When NFCI crosses above 0</b> → financial conditions tighter than average; Cowen's warning sign.</>,
      <><b>When spreads are very tight while policy is restrictive</b> → markets easy despite the Fed; a mature cycle.</>,
      <><b>When widening spreads coincide with rising layoffs</b> → Cowen's invalidation of a soft-landing view.</>,
    ],
    caveats: [<>FRED now only serves ~3 years of the ICE BofA spreads; Baa − 10Y carries the long history.</>],
    related: ['recession-risk', 'liquidity-risk', 'labor'],
  },

  dollar: {
    what: <>The US Dollar Index (DXY): the dollar against a basket of major currencies, with an overlay asset (gold by default).</>,
    how: <>Yahoo Finance DX-Y.NYB, daily.</>,
    read: [
      <><b>When the dollar rises strongly</b> → tightens global financial conditions; a headwind for gold, crypto and emerging markets (2014–15, 2022).</>,
      <><b>When it falls</b> → easier global conditions; tailwind for risk assets and commodities.</>,
      <><b>When oil and yields are rising too</b> → Cowen's "triple squeeze" sequence: oil → yields → dollar → assets de-rate.</>,
    ],
    related: ['real-yield', 'liquidity-risk', 'gold-long'],
  },

  // ================= TradFi =================
  'tradfi-mas': {
    what: <>Any stock, index or metal with its long-term moving averages (20W/21W band, 50W, 200W) and a trend-risk colour option.</>,
    how: <>Same moving-average definitions as the Bitcoin chart: 140-, 147- (EMA), 350- and 1,400-day averages of daily closes.</>,
    formula: 'SMA_n = (1/n) Σ close over last n days',
    read: [
      <><b>When an index holds above its 50W SMA</b> → intact uptrend; corrections often find support there.</>,
      <><b>When it loses the 200W SMA</b> → deep bear markets (2002, 2008–09) traded below it for long stretches.</>,
      <><b>When price is far above the 200W</b> → stretched; see the asset's trend risk.</>,
    ],
    related: ['asset-risk', 'spx-gold'],
  },

  'tradfi-ytd': YTD_EXPLAINER('the S&P 500', [
    <><b>When it's a midterm year</b> → historically the weakest year of the presidential cycle; September weakest, with the low often in October.</>,
    <><b>When October–November of a midterm year arrives</b> → historically among the strongest months; Cowen's midterm DCA rule buys the Nov/Dec closes.</>,
    <><b>When the current year runs outside the band</b> → macro is overriding seasonality.</>,
  ]),

  'gold-ytd': YTD_EXPLAINER('gold', [
    <><b>When gold starts the year strongly</b> → January–February has often been seasonally firm.</>,
    <><b>When real yields and the dollar are rising</b> → gold years have tended to underperform regardless of season.</>,
  ]),

  'gold-long': {
    what: <>The gold price since 1833: monthly averages before August 2000, daily COMEX futures after.</>,
    how: <>World Bank/Bundesbank monthly series (datasets/gold-prices) used up to July 2000, then daily COMEX front-month futures (GC=F); no rescaling at the join.</>,
    read: [
      <><b>When gold breaks out of a multi-year base</b> → secular bull markets (1970s, 2001–11, 2019–) have lasted a decade.</>,
      <><b>When real yields rise sharply</b> → long gold bear markets (1980–2001, 2011–15).</>,
      <><b>When looking before 1971</b> → the price was fixed ($20.67 until 1934, $35 under Bretton Woods), so moves then reflect policy, not markets.</>,
    ],
    caveats: [<>Monthly averages smooth out intramonth highs and lows before 2000.</>],
    related: ['spx-gold', 'real-yield', 'gold-silver'],
  },

  vix: {
    what: <>The CBOE Volatility Index: the market's expectation of S&amp;P 500 volatility over the next 30 days, from option prices.</>,
    how: <>Yahoo Finance ^VIX, daily.</>,
    read: [
      <><b>When VIX spikes above 40</b> → panic; historically close to major lows (2008 above 80, March 2020 above 80, Aug 2024 spike).</>,
      <><b>When VIX sits below ~13 for months</b> → complacency; volatility tends to mean-revert higher eventually.</>,
      <><b>When VIX rises while stocks rise</b> → hedging demand into strength; often a warning.</>,
    ],
    related: ['macro-attention', 'credit', 'fear-greed'],
  },

  'running-roi': {
    what: <>Three rolling statistics for any asset on one time axis: the <b>running ROI</b> over a chosen window, the
      <b> drawdown from the all-time high</b>, and <b>annualised volatility</b>. ITC shows the same three on each asset's Metrics tab.</>,
    how: (
      <ol>
        <li>Running ROI: each close ÷ the close the chosen number of calendar days earlier (1 year = 365 days, as ITC counts it).</li>
        <li>Drawdown: each close ÷ the highest close up to that day, minus 1.</li>
        <li>Volatility: standard deviation of daily log returns over the window, × √365 for crypto or √252 for exchange-traded assets.</li>
      </ol>
    ),
    formula: 'running ROI = close(t) ÷ close(t − N days)\ndrawdown = close(t) ÷ max(close up to t) − 1\nvolatility = stdev(ln close(t)/close(t−1)) × √(trading days per year)',
    read: [
      <><b>When the 1-year ROI peaks lower each cycle</b> → diminishing returns, the pattern Cowen points to in BTC.</>,
      <><b>When the 1-year ROI falls below 1</b> → the asset is down over the year; for BTC that has meant a bear market.</>,
      <><b>When drawdown nears past cycle lows</b> → BTC's bear markets bottomed 93%, 85%, 84% and 77% below the high.</>,
      <><b>When volatility compresses to multi-year lows</b> → large moves (in either direction) have tended to follow.</>,
    ],
    caveats: [<>ITC scores running ROI as a risk indicator but gives it no weight in the price-risk average; this chart shows the raw values only.</>],
    related: ['roi-after-peak', 'btc-mas', 'risk'],
  },

  'total-mcap': {
    what: <>The whole crypto market's value with ITC-style <b>log regression bands</b>: a fair-value trendline and lower and upper
      bands that have contained the market since 2013.</>,
    how: (
      <ol>
        <li>Daily total crypto market cap from CoinMarketCap since 28 April 2013 (live CoinGecko for today).</li>
        <li>Fit log10(cap) against ln(days since 2009): least squares for fair value, 1% and 99% quantile regressions for the bands.</li>
        <li>Regression risk is the log position of today's cap between the two bands, held at 0 below the lower band and 1 above the upper.</li>
      </ol>
    ),
    formula: 'band(t) = 10^(c + a · ln(days since 2009-01-01))\nrisk = clamp( (log cap − log lower) ÷ (log upper − log lower), 0, 1 )',
    read: [
      <><b>When the market cap sits near the lower band</b> → historically deep value for the whole market (2015, late 2018, late 2022).</>,
      <><b>When it pushes into the upper band</b> → cycle tops (late 2013, January 2018, 2021).</>,
      <><b>When it falls below the lower band</b> → the market is cheaper relative to its trend than at any time since 2013; that is where it sits in December 2026.</>,
    ],
    caveats: [<>The bands are refitted on all data, so past readings use hindsight. ITC's coefficients are unpublished: our risk reads 0.079 on 15 Jul 2026 vs Cowen's 0.054, but higher than his in 2022 and 2025.</>,
      <>Straight power-law bands assume growth keeps slowing at the same rate; a market whose growth flattens faster will keep undercutting the lower band.</>],
    related: ['total-mcap-vs-trend', 'dominance', 'quantile-fan'],
  },

  'total-mcap-vs-trend': {
    what: <>The total crypto market cap as a percentage of its log-regression fair value: a one-line read of how stretched or depressed the whole market is.</>,
    how: <>Total market cap ÷ the fair-value line on Total Crypto Market Cap &amp; Trendline × 100.</>,
    formula: 'vs trend = total market cap ÷ fair value × 100',
    read: [
      <><b>When it is well above 100</b> → the market is running hot relative to trend; past tops reached several times the trend value.</>,
      <><b>When it is below 100</b> → weaker phases of the cycle; past bear-market lows came at roughly 50–70% of trend.</>,
    ],
    caveats: [<>Uses the same refitted coefficients as the regression chart, so the level of the line shifts slightly as new data arrives.</>],
    related: ['total-mcap', 'dominance'],
  },

  'roi-after-inauguration': {
    what: <>How an asset performed through each US presidential term, starting from inauguration day, back to 1929 for the S&amp;P 500.</>,
    how: ROI_EVENT_HOW,
    formula: 'ROI(t) = close(inauguration + t) ÷ close(inauguration)',
    read: [
      <><b>When the current term lags the average in its second year</b> → typical of midterm years, the weakest of the cycle.</>,
      <><b>When year 3 arrives</b> → pre-election years have been the strongest for US stocks (14% average since 1929).</>,
      <><b>For the dollar (DXY) or BTC</b> → Cowen compares these paths too; their history is much shorter.</>,
    ],
    caveats: [<>Politics is one of many drivers; recessions, wars and the rate cycle dominate individual terms.</>],
    related: ['presidential-cycle', 'roi-after-midterm', 'tradfi-ytd'],
  },

  'roi-after-midterm': {
    what: <>Asset paths after each US midterm election day since 1930.</>,
    how: ROI_EVENT_HOW,
    formula: 'ROI(t) = close(election + t) ÷ close(election)',
    read: [
      <><b>When stocks rally in the year after the midterms</b> → the historical norm; the pre-election year has been the strongest of the four.</>,
      <><b>When the current path runs below the average</b> → this cycle is not following the seasonal script.</>,
    ],
    caveats: [<>Averages hide wide dispersion: check the σ band and individual lines.</>],
    related: ['presidential-cycle', 'roi-after-inauguration', 'tradfi-ytd'],
  },

  'presidential-cycle': {
    what: <>Seasonality across the four years of a US presidential term: average calendar-year return by year of the term, or every
      month's return as a heatmap.</>,
    how: (
      <ol>
        <li>Take month-end closes; monthly return = this month-end ÷ last month-end − 1.</li>
        <li>Calendar-year return = December close ÷ previous December close − 1 (the current year is year-to-date).</li>
        <li>Group years by position in the term: election years are divisible by 4, then post-election, midterm and pre-election.</li>
      </ol>
    ),
    formula: 'phase = year mod 4  (0 election, 1 post-election, 2 midterm, 3 pre-election)',
    read: [
      <><b>When it is a midterm year (2026)</b> → the S&amp;P 500's weakest year on average (3.3% since 1929, median 0.6%).</>,
      <><b>When the pre-election year arrives (2027)</b> → the strongest: 14% average since 1929, up in 79% of years.</>,
      <><b>When the heatmap's average row shows a weak late summer and strong Q4 in midterm years</b> → the "midterm low then rally" Cowen describes.</>,
    ],
    caveats: [<>About 24 years per phase for the S&amp;P 500 and three or four for crypto; one extreme year can move an average a lot, so compare with the median.</>],
    related: ['roi-after-midterm', 'roi-after-inauguration', 'tradfi-ytd'],
  },

  politics: {
    what: <>How stocks (or any asset) have done under each mix of White House and Congress control, and after elections that change it,
      such as a midterm where the president's party loses one or both chambers.</>,
    how: (
      <ol>
        <li>A table of party control: president, House and Senate, by date, from 1927 (including the 50–50 Senates of 2001 and 2021).</li>
        <li>Every daily return is credited to the setup in office that day, then annualised; calendar years are assigned to the setup on 1 July.</li>
        <li>For elections, the setup on election day is compared with the one that takes office afterwards, and returns are measured from election day.</li>
        <li>Elections can also be grouped by direction: which party took a chamber from the other (and whether one or both), or which way the White House flipped.</li>
      </ol>
    ),
    formula: 'annualised = exp( mean daily log return × trading days per year ) − 1\nunified: president\'s party holds both chambers · split: one each · opposition: other party holds both',
    read: [
      <><b>When government is unified</b> → bigger policy swings are possible in either direction; markets have done fine under unified Democratic government but the record is mixed under unified Republican government (it includes 1929–32 and 2008).</>,
      <><b>When a midterm turns unified government into opposition control</b> (1946, 1954, 1994, 2006, and now 2026) → the following year averaged about +17% for the S&amp;P 500, though the four cases range from 0% to +33%.</>,
      <><b>When a unified government loses only one chamber</b> (1930, 2010, 2018, 2022) → the weakest group a year later, dragged down by 1930.</>,
    ],
    caveats: [<>Tiny samples and confounding: the economy, the Fed and wars matter far more than who holds which chamber. Treat these as base rates, not forecasts.</>,
      <>Price returns only (no dividends), not inflation-adjusted. Party averages are very sensitive to the start date. Compare "All history" with "Since 1950".</>],
    related: ['presidential-cycle', 'roi-after-midterm', 'roi-after-inauguration'],
  },

  'labor-leading': {
    what: <>Three labour-market series that tend to turn before the unemployment rate: continued claims, temporary-help employment and JOLTS layoffs.</>,
    how: <>FRED: CCSA (weekly), TEMPHELPS (monthly, shown as year-over-year %), JTSLDL (monthly, from Dec 2000).</>,
    read: [
      <><b>When continued claims climb while initial claims stay low</b> → firms aren't firing much but aren't hiring either; job seekers stay unemployed longer.</>,
      <><b>When temp-help employment shrinks year on year</b> → companies cut flexible staff first; it has turned negative ahead of past recessions.</>,
      <><b>When layoffs climb alongside widening credit spreads</b> → Cowen's invalidation signal for a soft landing.</>,
    ],
    caveats: [<>Temp-help has been in a long structural decline since 2022, so its signal is noisier than in past cycles.</>],
    related: ['labor', 'sahm', 'credit'],
  },

  oil: {
    what: <>West Texas Intermediate crude oil and its year-over-year change, with NBER recessions shaded.</>,
    how: <>FRED DCOILWTICO (daily spot price); the YoY line compares month-end prices 12 months apart.</>,
    formula: 'WTI YoY = month-end price ÷ price 12 months earlier − 1',
    read: [
      <><b>When oil roughly doubles in a year</b> → preceded the 1990, 2001 and 2008 recessions.</>,
      <><b>When oil spikes while growth slows</b> → supply-driven inflation the Fed can't cut its way out of (Cowen's "checkmate").</>,
      <><b>When energy stocks (XLE) outperform the S&amp;P 500</b> → often a late-cycle or inflationary regime; see Energy / S&amp;P 500.</>,
    ],
    related: ['inflation', 'xle-spx', 'recession-risk'],
  },

  housing: {
    what: <>The housing cycle: home-price growth, new building activity and mortgage rates.</>,
    how: <>FRED: CSUSHPINSA (Case-Shiller national, shown YoY), HOUST (starts), UNDCONTSA (under construction), MORTGAGE30US.</>,
    read: [
      <><b>When housing starts fall for a year or more</b> → building is slowing; units under construction usually follow with a lag.</>,
      <><b>When units under construction roll over</b> → construction employment is at risk next.</>,
      <><b>When home-price growth turns negative</b> → household wealth and spending come under pressure (2007–2011).</>,
    ],
    related: ['labor', 'yield-curve', 'recession-risk'],
  },

  'policy-uncertainty': {
    what: <>The Baker–Bloom–Davis index of US economic policy uncertainty, built from newspaper coverage, against the S&amp;P 500.</>,
    how: <>FRED USEPUINDXD (daily from 1985), shown as a 30-day average.</>,
    read: [
      <><b>When the index spikes to record levels</b> → the 2001, 2020 and April–May 2025 peaks all came close to equity lows.</>,
      <><b>When uncertainty stays elevated for months</b> → businesses tend to delay hiring and investment.</>,
    ],
    caveats: [<>It measures media attention, so it can stay high without a market selloff; read it as context, not a timing signal.</>],
    related: ['vix', 'macro-attention', 'credit'],
  },

  'xle-spx': {
    what: <>Energy stocks (the XLE sector ETF, from Dec 1998) relative to the S&amp;P 500.</>,
    how: RATIO_HOW,
    formula: 'ratio = XLE close ÷ S&P 500 close',
    read: [
      <><b>When the ratio rises</b> → energy leadership: typically inflationary, late-cycle phases (2000–2008, 2021–22).</>,
      <><b>When it falls for years</b> → growth/tech leadership and low inflation (2014–2020).</>,
    ],
    related: ['oil', 'inflation', 'breadth'],
  },
}
