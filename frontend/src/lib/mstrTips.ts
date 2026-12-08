/* Plain-English explanations for every metric on the MSTR page (Phase 4).
   The exact formulas come from the backend (service.DEFINITIONS) so there is one source for them;
   these strings say what the number means and how to read it. No numbers are hard-coded here. */

export const TIP: Record<string, string> = {
  btc: 'Bitcoin\'s price in US dollars. Trades 24/7, so it is usually live. Weekend moves show up in MSTR as a Monday gap.',
  mstr: 'Strategy\'s share price in US dollars (Nasdaq). Outside US trading hours this is the last close, not a live price.',
  gbpusd: 'How many US dollars one pound buys. Used only to convert ladder costs into pounds; limit prices stay in dollars.',
  equity_mnav: 'How many times what Strategy owns (after debts) the market pays for the shares. 1.0 = shares priced at exactly what the company owns per share. Above 1 = a premium, below 1 = a discount.',
  enterprise_mnav: 'Strategy\'s headline mNAV: the whole company\'s value (shares + debt + preferred, less cash) compared with its bitcoin alone. Moves less than equity mNAV because debt is counted on both sides.',
  premium_pct: 'The same as equity mNAV, written as a percentage: how far above (+) or below (−) what the company owns per share the stock trades.',
  nav_per_share: 'What each share would be worth if Strategy sold all its bitcoin, kept its cash, and paid off all debt and preferred stock. Moves about twice as fast as BTC because of the debt.',
  implied_btc: 'The BTC price at which today\'s MSTR price would equal what each share owns, with no premium. If BTC is below this, MSTR is trading at a premium.',
  leverage: 'How much a 1% BTC move changes what each share owns. 1.9× means a 10% BTC move changes NAV per share by about 19%, before any change in the premium.',
  net_reserve: 'Everything Strategy owns minus everything it owes: bitcoin at today\'s price, plus cash, minus debt and preferred stock.',
  breakeven_btc: 'The BTC price at which the bitcoin and cash would only just cover the debt and preferred stock. Below it, shareholders\' slice is worth nothing on paper.',
  runway_years: 'How many years the cash pile pays interest and preferred dividends if Strategy sold no new shares or preferred. Shorter = more pressure to raise money.',

  // Key-levels table
  kl_no_premium: 'MSTR\'s price if the stock traded at exactly what each share owns (mNAV 1.0).',
  kl_low: 'The low end of the premium seen in this kind of market (10th percentile of past days): a cautious estimate.',
  kl_typical: 'The typical premium in this kind of market (median of past days). The most useful single estimate.',
  kl_high: 'The high end of the premium seen in this kind of market (90th percentile of past days): an optimistic estimate.',
  kl_now: 'Assumes today\'s premium stays the same, and only BTC moves.',

  // Calculator
  grid: 'MSTR\'s fair price at each BTC price and premium (mNAV). The row nearest today\'s BTC price is highlighted.',
  reverse: 'The opposite question: what BTC price would make your MSTR limit price fair, at each premium?',
  ladder: 'Plan staged buys: at each BTC level, the MSTR limit price at your chosen premium and how many shares your pounds buy after the FX fee.',
  fx_fee: 'Your broker\'s currency conversion fee, as a percentage of the amount converted.',

  // Signals
  direction: 'Rising, falling or flat over the main window. Moves smaller than the "flat" threshold in settings count as flat.',
  change: 'Change over that many trading days: % for prices and mNAV, absolute change for beta, correlation and z-score.',
  since: 'When the current direction began: how long the trend has been running.',
  regime: 'BTC above its 50-week average = uptrend; below = downtrend. The premium people pay for MSTR has been much higher in uptrends.',
  band: 'Which band today\'s equity mNAV falls in. The band limits are set in settings.json.',
  divergence: 'BTC and the premium moving in opposite directions by at least the set amount. A premium rising while BTC falls means MSTR is holding up better than BTC alone would suggest.',
  zscore: 'How unusual today\'s premium is compared with its own past year, in standard deviations. +2 = very high for the year, −2 = very low.',
  dilution: 'Shares issued vs BTC bought. If BTC per share rises, selling shares added value for existing holders; if it falls, it diluted them.',
  backtest: 'What MSTR did afterwards on past days in a similar state. Overlapping windows, so "episodes" is the real number of separate occasions. History, not a forecast.',
  episodes: 'Separate runs of matching days. 85 days in 10 runs is really 10 data points, not 85.',
  middle_half: 'The middle 50% of outcomes (25th to 75th percentile).',
  baseline: 'The same figures for every day in the same period, so you can see whether the state made any difference.',

  // Data health
  input_status: 'ok = within its age limit; stale = older than staleness.max_age_days in settings.json; missing = no value at all.',
  override: 'A value you entered by hand. It wins over the SEC figure until you clear it.',
}
