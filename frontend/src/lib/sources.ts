// Friendly names for the backend's `source` field, shown under each chart.
const NAMES: Record<string, string> = {
  coinmetrics: 'CoinMetrics', fred: 'FRED', yahoo: 'Yahoo Finance', misc: 'alternative.me / DefiLlama / Wikimedia',
  trends: 'Google Trends', bgeo: 'bitcoin-data.com', cmc: 'CoinMarketCap', live: 'CoinGecko (live)', derived: 'computed in CycleScope',
}
export function sourceLine(metas: ({ source?: string; series_id?: string } | null | undefined)[]): string | undefined {
  const names = new Set<string>()
  for (const m of metas) {
    if (!m?.source) continue
    if (m.source === 'misc' && m.series_id?.startsWith('social.wiki')) names.add('Wikimedia')
    else if (m.source === 'misc' && m.series_id === 'crypto.fear_greed') names.add('alternative.me')
    else if (m.source === 'misc') names.add('DefiLlama')
    else names.add(NAMES[m.source] ?? m.source)
  }
  return names.size ? [...names].join(' · ') : undefined
}
