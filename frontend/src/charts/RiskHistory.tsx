import { useEffect, useMemo, useState } from 'react'
import type { Point } from '../api'
import { ChartCard } from '../components/ChartCard'
import { ComparePicker } from '../components/ComparePicker'
import { Select, Toggle, WeightSlider } from '../components/controls'
import { OVERLAY_OPTS, assetLabel } from '../lib/assets'
import { EChart } from '../components/EChart'
import { buildTimeOption, riskVisualMap, type AxisSpec, type LineSpec } from '../lib/chartKit'
import { C, SERIES_COLORS } from '../lib/colors'
import { fmtDate } from '../lib/format'
import { MA_OPTIONS, applyMa, valueAt } from '../lib/series'
import { useSeries } from '../lib/useSeries'

/** Weighted average of component risk series on the union of their dates. */
const CARRY_MS = 3 * 86_400_000

/** Each component carried forward up to 3 days onto the union of dates (matches the backend's carry_days=3),
 *  so a source that publishes a day later doesn't drop out of the latest reading. */
function carried(s: Point[], allT: number[]): Point[] {
  const out: Point[] = []
  let j = 0
  let lastV: number | undefined
  let lastT = -Infinity
  for (const t of allT) {
    while (j < s.length && s[j][0] <= t) { lastT = s[j][0]; lastV = s[j][1]; j++ }
    if (lastV !== undefined && t - lastT <= CARRY_MS) out.push([t, lastV])
  }
  return out
}

function weighted(components: Point[][], weights: number[], minCount = 2): Point[] {
  const byT = new Map<number, [number, number, number]>() // t -> [sum, wsum, count]
  const allT = [...new Set(components.flatMap((s) => s.map((p) => p[0])))].sort((a, b) => a - b)
  components.forEach((raw, i) => {
    const w = weights[i]
    if (w <= 0) return
    const s = carried(raw, allT)
    for (const [t, v] of s) {
      const e = byT.get(t) ?? [0, 0, 0]
      e[0] += v * w
      e[1] += w
      e[2] += 1
      byT.set(t, e)
    }
  })
  const active = weights.filter((w) => w > 0).length
  return [...byT.entries()]
    .filter(([, e]) => e[2] >= Math.min(minCount, active))
    .sort((a, b) => a[0] - b[0])
    .map(([t, e]) => [t, e[0] / e[1]])
}

function renormalize(p: Point[]): Point[] {
  let lo = Infinity
  let hi = -Infinity
  for (const [, v] of p) { lo = Math.min(lo, v); hi = Math.max(hi, v) }
  return p.map(([t, v]) => [t, (v - lo) / (hi - lo || 1)])
}

/** ITC-style "Historical Risk" page: component weights, renormalise, MA, raw vs colour-coded. */
export function RiskHistory({ composite, title }: { composite: string; title: string }) {
  const meta = useSeries([composite])
  const comps = (meta.data?.[composite]?.meta?.extra?.components as string[] | undefined) ?? []
  const defaults = (meta.data?.[composite]?.meta?.extra?.weights as Record<string, number> | undefined) ?? {}
  const [asset, setAsset] = useState('btc')
  const [compare, setCompare] = useState<string[]>([])
  // Colour-coded mode needs a price to colour; fall back to BTC when the overlay is removed.
  const priceAsset = asset === 'none' ? 'btc' : asset
  const { data, error, loading } = useSeries(comps.length ? [`${priceAsset}.price`, ...comps, ...compare] : [])
  const [weights, setWeights] = useState<Record<string, number>>({})
  const [renorm, setRenorm] = useState<'false' | 'true'>('false')
  const [ma, setMa] = useState('none')
  const [mode, setMode] = useState<'raw' | 'colored'>('raw')

  useEffect(() => {
    if (comps.length) setWeights(Object.fromEntries(comps.map((c) => [c, defaults[c] ?? 1])))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comps.join(',')])

  const total = useMemo(() => {
    if (!data || !comps.length) return []
    let t = weighted(comps.map((c) => data[c].data), comps.map((c) => weights[c] ?? 1))
    if (renorm === 'true') t = renormalize(t)
    return applyMa(t, ma)
  }, [data, comps, weights, renorm, ma])

  const option = useMemo(() => {
    if (!data || !total.length) return null
    const price = (data[`${priceAsset}.price`]?.data ?? []).filter(([t]) => t >= total[0][0])
    const pName = `${assetLabel(priceAsset)} Price`
    if (mode === 'colored') {
      const pts = price.map(([t, v]) => [t, v, valueAt(total, t) ?? NaN]).filter((x) => Number.isFinite(x[2]))
      return buildTimeOption({
        lines: [{ name: pName, data: price, color: '#2a2b30', width: 1 }],
        axes: [{ name: 'Price ($)', log: true }],
        legend: false,
        extraSeries: [{ type: 'scatter', name: title, data: pts, symbolSize: 3, large: true, largeThreshold: 20000, z: 3 }],
        visualMap: riskVisualMap(1),
      })
    }
    const axes: AxisSpec[] = [{ name: asset === 'none' ? '' : 'Price ($)', log: true, hidden: asset === 'none' }, { name: 'Risk', min: 0, max: 1 }]
    const lines: LineSpec[] = [
      ...(asset === 'none' ? [] : [{ name: pName, data: price, color: C.blue, width: 1.2 }]),
      { name: `Total ${title}`, data: total, axis: 1, color: C.red, width: 1.3 },
      ...comps.map((c, i) => ({
        name: data[c].meta?.name ?? c, data: applyMa(data[c].data, ma), axis: 1,
        color: SERIES_COLORS[(i + 1) % SERIES_COLORS.length], width: 1, hiddenByDefault: true,
      })),
    ]
    compare.forEach((id, k) => {
      const s = data[id]
      if (!s) return
      const name = s.meta?.name ?? id
      const pts = s.data.filter(([t]) => t >= total[0][0])
      const pos = pts.length > 0 && pts.every(([, v]) => v > 0)
      const vals = pts.map(([, v]) => v)
      axes.push({ name: name.length > 28 ? `${name.slice(0, 26)}…` : name, log: pos && Math.max(...vals) / Math.min(...vals) > 30 })
      lines.push({ name, data: pts, axis: axes.length - 1, color: ['#e6e7ea', '#d36bd8', '#14b8a6'][k % 3], width: 1.2, dashed: true })
    })
    return buildTimeOption({ lines, axes })
  }, [data, total, mode, comps, ma, title, asset, priceAsset, compare])

  const lastV = total[total.length - 1]
  const shortName = (c: string) => (data?.[c]?.meta?.name ?? c).replace(/ Risk$/, '')
  return (
    <ChartCard
      title={`Indicator Dashboard — Historical ${title}`}
      subtitle={lastV ? `Latest value: ${lastV[1].toFixed(3)} (${fmtDate(lastV[0])})` : undefined}
      loading={meta.loading || loading}
      error={meta.error || error}
      controls={<>
        <div className="sliders">
          {comps.map((c) => (
            <WeightSlider key={c} label={shortName(c)} value={weights[c] ?? 1} onChange={(v) => setWeights((w) => ({ ...w, [c]: v }))} />
          ))}
        </div>
        <Toggle label="Re-normalize Average" value={renorm} options={[{ value: 'false', label: 'False' }, { value: 'true', label: 'True' }]} onChange={setRenorm} />
        <Select label="Moving Average" value={ma} options={MA_OPTIONS} onChange={setMa} />
        <Select label="Price overlay" value={asset} options={OVERLAY_OPTS} onChange={setAsset} width={180} />
        <ComparePicker value={compare} onChange={setCompare} />
        <Toggle label="Chart Type" value={mode} options={[{ value: 'raw', label: 'Raw Values' }, { value: 'colored', label: 'Color-Coded' }]} onChange={setMode} />
      </>}
      description={<p>Historical back-test of the {title.toLowerCase()} gauge. The legend toggles the individual risk components; the sliders set each component's weight (0 removes it, 0.5 halves its contribution). By default the chart shows the true weighted average; <b>Re-normalize</b> maps that average back onto a 0–1 historical scale.</p>}
      usage={<p>Each component is scored as its log-position between a lower and upper envelope fitted through its values at past cycle bottoms and tops, so the upper bound decays over time (diminishing returns). Past tops therefore read near 1 and past bottoms near 0; the live reading uses the extrapolated envelope. Component definitions: hover the legend entries, or see the Data page.</p>}
    >
      {option && <EChart option={option} />}
    </ChartCard>
  )
}
