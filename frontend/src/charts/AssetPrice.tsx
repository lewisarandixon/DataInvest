import { useMemo, useState } from 'react'
import { ChartCard } from '../components/ChartCard'
import { SCALE_OPTS, Select, Toggle } from '../components/controls'
import { EChart } from '../components/EChart'
import { ASSET_OPTS, assetLabel, isCrypto } from '../lib/assets'
import { buildTimeOption, type LineSpec } from '../lib/chartKit'
import { C } from '../lib/colors'
import { fmtDate, fmtNum } from '../lib/format'
import { clip, sma, smaBars, weeklyMa } from '../lib/series'
import { useSeries } from '../lib/useSeries'

const RANGES = [
  { value: 'all', label: 'All' }, { value: '20', label: '20Y' }, { value: '10', label: '10Y' },
  { value: '5', label: '5Y' }, { value: '2', label: '2Y' }, { value: '1', label: '1Y' },
]

/** Any asset with the moving averages Cowen references (bull market support band, 50W, 200W...). */
export function AssetPrice({ defaultAsset = 'spx' }: { defaultAsset?: string }) {
  const [asset, setAsset] = useState(defaultAsset)
  const [range, setRange] = useState('all')
  const [scale, setScale] = useState<'linear' | 'log'>('log')
  const { data, error, loading } = useSeries([`${asset}.price`])

  const option = useMemo(() => {
    if (!data) return null
    const p = data[`${asset}.price`].data
    const from = range === 'all' ? undefined : p[p.length - 1][0] - Number(range) * 365.25 * 86_400_000
    const lines: LineSpec[] = [
      { name: `${assetLabel(asset)}`, data: clip(p, from), color: C.blue, width: 1.3, z: 5, src: `${asset}.price` },
      // Weekly averages from weekly closes, as on a TradingView weekly chart.
      { name: '20W SMA', data: clip(weeklyMa(p, 20), from), color: C.green, width: 1 },
      { name: '21W EMA', data: clip(weeklyMa(p, 21, 'ema'), from), color: '#9fd356', width: 1, dashed: true },
      { name: '50W SMA', data: clip(weeklyMa(p, 50), from), color: C.orange, width: 1.1 },
      { name: '200W SMA', data: clip(weeklyMa(p, 200), from), color: C.red, width: 1.2 },
      // "200-day" = 200 trading sessions for 5-day markets, 200 calendar days for 24/7 crypto (TradingView daily bars).
      { name: '200D SMA', data: clip(isCrypto(asset) ? sma(p, 200) : smaBars(p, 200), from), color: C.purple, width: 1, hiddenByDefault: true },
    ]
    return buildTimeOption({ lines, axes: [{ name: 'Price', log: scale === 'log' }] })
  }, [data, asset, range, scale])

  const lp = data?.[`${asset}.price`]?.data.at(-1)
  return (
    <ChartCard
      title={`${assetLabel(asset)} — Price & Long-Term Moving Averages`}
      subtitle={lp ? `Latest: ${fmtNum(lp[1], 2)} (${fmtDate(lp[0])})` : undefined}
      loading={loading}
      error={error}
      controls={<>
        <Select label="Asset" value={asset} options={ASSET_OPTS} onChange={setAsset} width={200} />
        <Toggle label="Range" value={range} options={RANGES} onChange={setRange} />
        <Toggle label="Price Scale" value={scale} options={SCALE_OPTS} onChange={setScale} />
      </>}
      description="Bull Market Support Band = 20-week SMA + 21-week EMA. Cowen treats holding above the band as bull-market behaviour and losing it as a warning; the 50W SMA needs two consecutive weekly closes above it to count as reclaimed, and the 200W SMA has acted as a cycle floor for Bitcoin."
    >
      {option && <EChart option={option} />}
    </ChartCard>
  )
}
