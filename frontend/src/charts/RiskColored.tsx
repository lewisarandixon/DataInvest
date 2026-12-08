import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ChartCard } from '../components/ChartCard'
import { SCALE_OPTS, Select, Toggle } from '../components/controls'
import { EChart } from '../components/EChart'
import { ASSETS, assetLabel } from '../lib/assets'
import { buildTimeOption, riskVisualMap } from '../lib/chartKit'
import { C } from '../lib/colors'
import { fmtDate, fmtNum, fmtUsd } from '../lib/format'
import { last, valueAt } from '../lib/series'
import { useSeries } from '../lib/useSeries'

const BTC_RISKS = [
  { value: 'btc.risk.summary', label: 'Summary Risk' },
  { value: 'btc.risk.price', label: 'Price Risk' },
  { value: 'btc.risk.onchain', label: 'On-Chain Risk' },
  { value: 'btc.risk.social', label: 'Social Risk' },
  { value: 'btc.risk.trend', label: 'Trend Risk' },
]

const ASSET_RISK_OPTS = ASSETS.map((a) => ({ value: a.id, label: a.label }))

/** Price colour-coded by risk (ITC "Price Color-Coded by Risk") or raw price + risk line. */
export function RiskColored({ defaultAsset = 'btc' }: { defaultAsset?: string }) {
  const [params] = useSearchParams()
  const [asset, setAsset] = useState(params.get('asset') ?? defaultAsset)
  const [btcRisk, setBtcRisk] = useState('btc.risk.summary')
  const [mode, setMode] = useState<'colored' | 'raw'>('colored')
  const [scale, setScale] = useState<'linear' | 'log'>('log')
  const riskId = asset === 'btc' ? btcRisk : `${asset}.risk.trend`
  const { data, error, loading } = useSeries([`${asset}.price`, riskId])

  const option = useMemo(() => {
    if (!data) return null
    const price = data[`${asset}.price`].data
    const r = data[riskId].data
    if (!r.length) return null
    const start = r[0][0]
    const p = price.filter(([t]) => t >= start)
    if (mode === 'colored') {
      const pts = p.map(([t, v]) => [t, v, valueAt(r, t) ?? NaN]).filter((x) => Number.isFinite(x[2]))
      const opt = buildTimeOption({
        lines: [{ name: 'Price', data: p, color: '#2a2b30', width: 1 }],
        axes: [{ name: 'Price', log: scale === 'log' }],
        legend: false,
        extraSeries: [{ type: 'scatter', name: 'Risk-coloured price', data: pts, symbolSize: 3, large: true, largeThreshold: 20000, z: 3 }],
        visualMap: riskVisualMap(1),
      })
      opt.tooltip.formatter = (ps: { value: number[] }[]) => {
        const v = ps.find((q) => q.value.length === 3)?.value ?? ps[0]?.value
        if (!v) return ''
        const risk = v[2] ?? valueAt(r, v[0])
        return `<div style="font-size:11px;color:${C.muted}">${fmtDate(v[0])}</div>Price: <b>${fmtUsd(v[1])}</b><br/>Risk: <b>${risk !== undefined ? risk.toFixed(3) : '—'}</b>`
      }
      return opt
    }
    return buildTimeOption({
      lines: [
        { name: `${assetLabel(asset)} Price`, data: p, color: C.blue, width: 1.3 },
        { name: 'Risk', data: r, axis: 1, color: C.red, width: 1.2 },
      ],
      axes: [{ name: 'Price', log: scale === 'log' }, { name: 'Risk', min: 0, max: 1 }],
    })
  }, [data, asset, riskId, mode, scale])

  const lr = data ? last(data[riskId]?.data ?? []) : undefined
  return (
    <ChartCard
      title={`${assetLabel(asset)} — Historical Risk`}
      subtitle={lr ? `Latest risk: ${lr[1].toFixed(3)} (${fmtDate(lr[0])}) · price ${fmtNum(valueAt(data![`${asset}.price`].data, lr[0]))}` : undefined}
      loading={loading}
      error={error}
      controls={<>
        <Select label="Asset" value={asset} options={ASSET_RISK_OPTS} onChange={setAsset} width={200} />
        {asset === 'btc' && <Select label="Risk Model" value={btcRisk} options={BTC_RISKS} onChange={setBtcRisk} />}
        <Toggle label="Chart Type" value={mode} options={[{ value: 'raw', label: 'Raw Values' }, { value: 'colored', label: 'Color-Coded' }]} onChange={setMode} />
        <Toggle label="Price Scale" value={scale} options={SCALE_OPTS} onChange={setScale} />
      </>}
      description={<>
        <p>Price coloured by its 0–1 risk reading: blue = historically low risk (accumulation), red = historically high risk (speculative excess).</p>
        <p>For Bitcoin, <b>Summary Risk</b> averages Price, On-Chain and Social Risk (ITC's definition). Social Risk measures surges in Wikipedia and Google attention against their own two-year baseline. Price Risk combines the position within Cowen's quantile regression band, the Cowen Corridor, extension above the 50W and 20W SMAs (scored inside envelopes that decay over time to model diminishing returns) and the 90-day Fear &amp; Greed average.
          Other assets use <b>Trend Risk</b>: a look-ahead-free expanding percentile of the distance from the 200-week SMA.</p>
      </>}
      usage="Risk-based DCA: accumulate more aggressively in low bands, scale out progressively in high bands. These are approximations of the ITC methodology, not ITC's proprietary metric."
    >
      {option ? <EChart option={option} /> : <div className="state">No risk data for this asset (needs ~4 years of history).</div>}
    </ChartCard>
  )
}
