import { useMemo, useState, type ReactNode } from 'react'
import type { Point } from '../api'
import { ChartCard } from '../components/ChartCard'
import { ComparePicker } from '../components/ComparePicker'
import { SCALE_OPTS, Select, Toggle } from '../components/controls'
import { EChart } from '../components/EChart'
import { OVERLAY_OPTS, assetLabel } from '../lib/assets'
import { buildTimeOption, type AxisSpec, type LineSpec, type ZoneSpec } from '../lib/chartKit'
import { C } from '../lib/colors'
import { fmtDate, fmtNum } from '../lib/format'
import { MA_OPTIONS, applyMa, clip, flagSpans, last } from '../lib/series'
import { useSeries } from '../lib/useSeries'
import { sourceLine } from '../lib/sources'

export interface SeriesLine {
  id: string
  name: string
  axis?: number
  color?: string
  dashed?: boolean
  width?: number
  hidden?: boolean
  area?: boolean
  step?: boolean
  transform?: (p: Point[]) => Point[]
  /** apply the user-selected moving average to this line */
  ma?: boolean
}

export interface SeriesChartConfig {
  title: string
  lines: SeriesLine[]
  axes: AxisSpec[]
  /** asset price overlay (adds a line on `axis`). Charts without one still get an overlay picker (default None)
   *  that plots on its own right-hand axis. */
  overlay?: { default: string; axis: number; log?: boolean }
  /** hide the overlay / compare pickers (e.g. charts that are already a single asset's price) */
  noOverlay?: boolean
  zones?: ZoneSpec[]
  hLines?: { y: number; axis?: number; label?: string; color?: string }[]
  recessions?: boolean
  maToggle?: boolean
  scaleToggles?: { axis: number; label: string }[]
  start?: string
  headline?: string // series id whose latest value is shown under the title
  headlineFmt?: (v: number) => string
  description?: ReactNode
  usage?: ReactNode
  height?: number
}

const COMPARE_COLORS = ['#e6e7ea', '#d36bd8', '#14b8a6', '#f2c14e']

/** Use a log axis for a compared series when it is all-positive and spans more than ~1.5 decades. */
function autoLog(pts: Point[]): boolean {
  let lo = Infinity, hi = -Infinity
  for (const [, v] of pts) { lo = Math.min(lo, v); hi = Math.max(hi, v) }
  return lo > 0 && hi / lo > 30
}

export function SeriesChart({ cfg }: { cfg: SeriesChartConfig }) {
  const [overlay, setOverlay] = useState(cfg.overlay?.default ?? 'none')
  const [compare, setCompare] = useState<string[]>([])
  const [ma, setMa] = useState('none')
  const [scales, setScales] = useState<Record<number, 'linear' | 'log'>>(() =>
    Object.fromEntries(cfg.axes.map((a, i) => [i, a.log ? 'log' : 'linear'])),
  )

  const ids = useMemo(() => {
    const s = new Set(cfg.lines.map((l) => l.id))
    if (overlay !== 'none') s.add(`${overlay}.price`)
    compare.forEach((c) => s.add(c))
    if (cfg.recessions) s.add('fred.USREC')
    return [...s]
  }, [cfg, overlay, compare])
  const { data, error, loading } = useSeries(ids)

  const option = useMemo(() => {
    if (!data) return null
    const from = cfg.start ? Date.parse(cfg.start) : undefined
    const lines: LineSpec[] = cfg.lines.map((l) => {
      let pts = data[l.id]?.data ?? []
      if (l.transform) pts = l.transform(pts)
      if (l.ma && cfg.maToggle) pts = applyMa(pts, ma)
      return { name: l.name, data: clip(pts, from), axis: l.axis ?? 0, color: l.color, dashed: l.dashed, width: l.width, hiddenByDefault: l.hidden, area: l.area, step: l.step,
        src: l.transform || (l.ma && cfg.maToggle) ? undefined : l.id }
    })
    const axes: AxisSpec[] = cfg.axes.map((a, i) => ({ ...a, log: scales[i] === 'log' }))
    const firstMetric = Math.min(...lines.map((l) => (l.data[0] as Point | undefined)?.[0] ?? Infinity))
    const start = Number.isFinite(firstMetric) ? Math.max(firstMetric, from ?? -Infinity) : from
    if (overlay !== 'none') {
      const pts = clip(data[`${overlay}.price`]?.data ?? [], start)
      let axis = cfg.overlay?.axis
      if (axis === undefined) {
        axis = axes.length
        axes.push({ name: `${assetLabel(overlay)} price`, log: true })
      }
      lines.unshift({ name: `${assetLabel(overlay)} Price`, data: pts, axis, color: C.blue, width: 1.3, src: `${overlay}.price` })
    }
    compare.forEach((id, k) => {
      const s = data[id]
      if (!s) return
      const pts = clip(s.data, start)
      const name = s.meta?.name ?? id
      axes.push({ name: name.length > 28 ? `${name.slice(0, 26)}…` : name, log: autoLog(pts) })
      lines.push({ name, data: pts, axis: axes.length - 1, color: COMPARE_COLORS[k % COMPARE_COLORS.length], width: 1.3, dashed: true })
    })
    return buildTimeOption({
      lines,
      axes,
      zones: cfg.zones,
      hLines: cfg.hLines,
      vSpans: cfg.recessions ? flagSpans(data['fred.USREC']?.data ?? []).filter(([, b]) => !from || b >= from) : undefined,
    })
  }, [data, cfg, overlay, compare, ma, scales])

  const head = cfg.headline ? data?.[cfg.headline] : undefined
  const lastPt = head ? last(head.data) : undefined

  return (
    <ChartCard
      title={cfg.title}
      subtitle={lastPt ? `Latest: ${(cfg.headlineFmt ?? ((v: number) => fmtNum(v, 3)))(lastPt[1])} (${fmtDate(lastPt[0])})` : undefined}
      loading={loading}
      error={error}
      description={cfg.description}
      usage={cfg.usage}
      source={data ? sourceLine(ids.map((i) => data[i]?.meta)) : undefined}
      controls={
        <>
          {!cfg.noOverlay && <Select label="Overlay asset" value={overlay} options={OVERLAY_OPTS} onChange={setOverlay} width={200} />}
          {cfg.maToggle && <Select label="Moving Average" value={ma} options={MA_OPTIONS} onChange={setMa} />}
          {cfg.scaleToggles?.map((t) => (
            <Toggle key={t.axis} label={t.label} value={scales[t.axis]} options={SCALE_OPTS}
              onChange={(v) => setScales((s) => ({ ...s, [t.axis]: v }))} />
          ))}
          {!cfg.noOverlay && <ComparePicker value={compare} onChange={setCompare} />}
        </>
      }
    >
      {option && <EChart option={option} height={cfg.height} />}
    </ChartCard>
  )
}
