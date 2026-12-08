export interface Asset {
  id: string
  label: string
  group: 'Crypto' | 'Indexes' | 'Metals' | 'Stocks' | 'Currencies' | 'ETFs' | 'Sectors' | 'Global' | 'Bonds' | 'Commodities'
  /** added in the Dec 2026 expansion; kept out of the dashboard's core risk table */
  extra?: boolean
}

export const ASSETS: Asset[] = [
  { id: 'btc', label: 'BTC · Bitcoin', group: 'Crypto' },
  { id: 'eth', label: 'ETH · Ethereum', group: 'Crypto' },
  { id: 'sol', label: 'SOL · Solana', group: 'Crypto' },
  { id: 'xrp', label: 'XRP', group: 'Crypto' },
  { id: 'bnb', label: 'BNB', group: 'Crypto' },
  { id: 'ada', label: 'ADA · Cardano', group: 'Crypto' },
  { id: 'doge', label: 'DOGE · Dogecoin', group: 'Crypto' },
  { id: 'trx', label: 'TRX · TRON', group: 'Crypto' },
  { id: 'link', label: 'LINK · Chainlink', group: 'Crypto' },
  { id: 'avax', label: 'AVAX · Avalanche', group: 'Crypto' },
  { id: 'ltc', label: 'LTC · Litecoin', group: 'Crypto' },
  { id: 'dot', label: 'DOT · Polkadot', group: 'Crypto' },
  { id: 'xlm', label: 'XLM · Stellar', group: 'Crypto' },
  { id: 'bch', label: 'BCH · Bitcoin Cash', group: 'Crypto' },
  { id: 'xmr', label: 'XMR · Monero', group: 'Crypto' },
  { id: 'spx', label: 'S&P 500', group: 'Indexes' },
  { id: 'ndx', label: 'Nasdaq-100', group: 'Indexes' },
  { id: 'nasdaq', label: 'Nasdaq Composite', group: 'Indexes' },
  { id: 'dji', label: 'Dow Jones', group: 'Indexes' },
  { id: 'rut', label: 'Russell 2000', group: 'Indexes' },
  { id: 'rsp', label: 'S&P 500 Equal Weight (RSP)', group: 'ETFs' },
  { id: 'qqq', label: 'QQQ', group: 'ETFs' },
  { id: 'xle', label: 'XLE · Energy Sector', group: 'ETFs' },
  { id: 'gold', label: 'Gold', group: 'Metals' },
  { id: 'silver', label: 'Silver', group: 'Metals' },
  { id: 'copper', label: 'Copper', group: 'Metals' },
  { id: 'platinum', label: 'Platinum', group: 'Metals' },
  { id: 'dxy', label: 'US Dollar Index (DXY)', group: 'Currencies' },
  { id: 'mstr', label: 'MSTR · Strategy', group: 'Stocks' },
  { id: 'aapl', label: 'AAPL · Apple', group: 'Stocks' },
  { id: 'msft', label: 'MSFT · Microsoft', group: 'Stocks' },
  { id: 'nvda', label: 'NVDA · NVIDIA', group: 'Stocks' },
  { id: 'tsla', label: 'TSLA · Tesla', group: 'Stocks' },
  ...([
    ['xlk', 'XLK · Technology', 'Sectors'], ['xlf', 'XLF · Financials', 'Sectors'], ['xlv', 'XLV · Health Care', 'Sectors'],
    ['xly', 'XLY · Consumer Discretionary', 'Sectors'], ['xlp', 'XLP · Consumer Staples', 'Sectors'], ['xli', 'XLI · Industrials', 'Sectors'],
    ['xlu', 'XLU · Utilities', 'Sectors'], ['xlb', 'XLB · Materials', 'Sectors'], ['xlre', 'XLRE · Real Estate', 'Sectors'],
    ['xlc', 'XLC · Communication', 'Sectors'], ['smh', 'SMH · Semiconductors', 'Sectors'], ['kre', 'KRE · Regional Banks', 'Sectors'],
    ['itb', 'ITB · Homebuilders', 'Sectors'], ['ijr', 'IJR · S&P SmallCap 600', 'ETFs'], ['mdy', 'MDY · S&P MidCap 400', 'ETFs'],
    ['ftse', 'FTSE 100 (UK)', 'Global'], ['dax', 'DAX (Germany)', 'Global'], ['stoxx50', 'Euro Stoxx 50', 'Global'],
    ['nikkei', 'Nikkei 225 (Japan)', 'Global'], ['hsi', 'Hang Seng (Hong Kong)', 'Global'], ['shanghai', 'Shanghai Composite', 'Global'],
    ['eem', 'EEM · Emerging Markets', 'Global'],
    ['tlt', 'TLT · 20+Y Treasuries', 'Bonds'], ['ief', 'IEF · 7-10Y Treasuries', 'Bonds'], ['shy', 'SHY · 1-3Y Treasuries', 'Bonds'],
    ['hyg', 'HYG · High Yield Bonds', 'Bonds'], ['lqd', 'LQD · Investment Grade Bonds', 'Bonds'], ['tip', 'TIP · TIPS', 'Bonds'],
    ['palladium', 'Palladium', 'Metals'], ['gdx', 'GDX · Gold Miners', 'Metals'],
    ['dbc', 'DBC · Commodity Index', 'Commodities'], ['ura', 'URA · Uranium', 'Commodities'],
    ['gsci', 'S&P GSCI Commodity Index', 'Commodities'],
    ['wti', 'WTI Crude Oil', 'Commodities'], ['brent', 'Brent Crude Oil', 'Commodities'], ['natgas', 'Natural Gas', 'Commodities'],
    ['heatoil', 'Heating Oil / Diesel', 'Commodities'], ['rbob', 'RBOB Gasoline', 'Commodities'],
    ['corn', 'Corn', 'Commodities'], ['wheat', 'Wheat', 'Commodities'], ['soybeans', 'Soybeans', 'Commodities'],
    ['coffee', 'Coffee', 'Commodities'], ['sugar', 'Sugar', 'Commodities'], ['cocoa', 'Cocoa', 'Commodities'],
    ['cotton', 'Cotton', 'Commodities'], ['cattle', 'Live Cattle', 'Commodities'],
    ['sil', 'SIL · Silver Miners', 'Metals'], ['copx', 'COPX · Copper Miners', 'Metals'],
    ['eurusd', 'EUR/USD', 'Currencies'], ['usdjpy', 'USD/JPY', 'Currencies'], ['gbpusd', 'GBP/USD', 'Currencies'],
  ] as [string, string, Asset['group']][]).map(([id, label, group]) => ({ id, label, group, extra: true })),
]

export const assetLabel = (id: string) => ASSETS.find((a) => a.id === id)?.label ?? id.toUpperCase()
export const ASSET_OPTS = ASSETS.map((a) => ({ value: a.id, label: a.label }))
export const OVERLAY_OPTS = [{ value: 'none', label: 'None' }, ...ASSET_OPTS]
export const isCrypto = (id: string) => ASSETS.find((a) => a.id === id)?.group === 'Crypto'

/** Start of free-market pricing. Gold was fixed by law until the gold window closed in Aug 1971 (first full free year
 *  1972) and silver was capped by US Treasury sales until 1967, so seasonality and event statistics skip those years. */
export const FREE_FROM: Record<string, number> = { gold: Date.UTC(1972, 0, 1), silver: Date.UTC(1968, 0, 1) }
export const freeMarket = <P extends [number, number]>(asset: string, p: P[]): P[] => {
  const t = FREE_FROM[asset]
  return t ? p.filter(([x]) => x >= t) : p
}
