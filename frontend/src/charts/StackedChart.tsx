import { useMemo, useState, type ReactNode } from 'react'
import { ChartCard } from '../components/ChartCard'
import { ComparePicker } from '../components/ComparePicker'
import { Select } from '../components/controls'
import { EChart } from '../components/EChart'
import { OVERLAY_OPTS, assetLabel } from '../lib/assets'
import { C } from '../lib/colors'
import { axisCommon, baseOption, lineSeries, valueAxis, type AxisSpec } from '../lib/chartKit'
import { fmtDate, fmtNum } from '../lib/format'
import { clip, flagSpans, last } from '../lib/series'
import { useSeries } from '../lib/useSeries'
import { sourceLine } from '../lib/sources'
import type { SeriesLine } from './SeriesChart'
import type { Point } from '../api'

export interface Panel {
  lines: SeriesLine[]
  axis: AxisSpec
  weight?: number // relative height
  hLines?: number[]
}

export interface StackedConfig {
  title: string
  panels: Panel[]
  start?: string
  recessions?: boolean
  headline?: string
  description?: ReactNode
  usage?: ReactNode
  height?: number
  /** custom line under the title, from the raw series (otherwise the headline series' latest value) */
  summary?: (data: Record<string, Point[]>) => string | undefined
}

/** Several panels stacked vertically with one shared, synchronised time axis / zoom.
 *  Users can hide panels, overlay an asset's price on the top panel, and add panels for any other metric. */
export function StackedChart({ cfg, controls }: { cfg: StackedConfig; controls?: ReactNode }) {
  const [hiddenPanels, setHiddenPanels] = useState<number[]>([])
  const [overlay, setOverlay] = useState('none')
  const [compare, setCompare] = useState<string[]>([])
  const ids = useMemo(() => {
    const s = new Set(cfg.panels.flatMap((p) => p.lines.map((l) => l.id)))
    if (cfg.recessions) s.add('fred.USREC')
    if (overlay !== 'none') s.add(`${overlay}.price`)
    compare.forEach((c) => s.add(c))
    return [...s]
  }, [cfg, overlay, compare])
  const { data, error, loading } = useSeries(ids)
  const height = (cfg.height ?? 620) + compare.length * 120

  const option = useMemo(() => {
    if (!data) return null
    const from = cfg.start ? Date.parse(cfg.start) : undefined
    // Visible configured panels, then one extra panel per compared metric.
    const panels: Panel[] = [
      ...cfg.panels.filter((_, i) => !hiddenPanels.includes(i)),
      ...compare.filter((id) => data[id]).map((id): Panel => {
        const pts = data[id].data
        const pos = pts.length > 0 && pts.every(([, v]) => v > 0)
        const vals = pts.map(([, v]) => v)
        const log = pos && Math.max(...vals) / Math.min(...vals) > 30
        const name = data[id].meta?.name ?? id
        return { lines: [{ id, name, color: '#e6e7ea' }], axis: { name: name.length > 26 ? `${name.slice(0, 24)}…` : name, log } }
      }),
    ]
    if (!panels.length) return null
    const opt = baseOption({})
    const total = panels.reduce((a, p) => a + (p.weight ?? 1), 0)
    const top0 = 40
    const bottom0 = 92
    const gap = 26
    const H = height - top0 - bottom0 - gap * (panels.length - 1)
    let y = top0
    opt.grid = []
    opt.xAxis = []
    opt.yAxis = []
    opt.series = []
    const spans = cfg.recessions ? flagSpans(data['fred.USREC']?.data ?? []).filter(([, b]) => !from || b >= from) : []
    const hidden: string[] = []
    let colorIdx = 0
    const hasOverlay = overlay !== 'none' && data[`${overlay}.price`]
    panels.forEach((p, i) => {
      const h = (H * (p.weight ?? 1)) / total
      opt.grid.push({ left: 72, right: hasOverlay ? 72 : 40, top: y, height: h })
      y += h + gap
      opt.xAxis.push({
        type: 'time', gridIndex: i, ...axisCommon, splitLine: { show: false },
        axisLabel: { ...axisCommon.axisLabel, show: i === panels.length - 1 },
      })
      opt.yAxis.push({ ...valueAxis(p.axis, 0), gridIndex: i, nameGap: 50, splitLine: { lineStyle: { color: '#16171a' } } })
      const yIndex = opt.yAxis.length - 1
      p.lines.forEach((l, k) => {
        let pts: Point[] = data[l.id]?.data ?? []
        if (l.transform) pts = l.transform(pts)
        const s = lineSeries({ name: l.name, data: clip(pts, from), color: l.color, dashed: l.dashed, width: l.width, area: l.area, step: l.step }, colorIdx++)
        s.xAxisIndex = i
        s.yAxisIndex = yIndex
        if (l.hidden) hidden.push(l.name)
        if (k === 0) {
          if (spans.length) s.markArea = { silent: true, itemStyle: { color: 'rgba(140,140,150,0.13)' }, data: spans.map(([a, b]) => [{ xAxis: a }, { xAxis: b }]) }
          if (p.hLines?.length) s.markLine = { silent: true, symbol: 'none', label: { show: false }, data: p.hLines.map((v) => ({ yAxis: v, lineStyle: { color: '#55575d', type: 'dashed' } })) }
        }
        opt.series.push(s)
      })
      if (hasOverlay && i === 0) {
        // Asset price on its own right-hand axis inside the top panel.
        opt.yAxis.push({ ...valueAxis({ name: `${assetLabel(overlay)} price`, log: true }, 1), gridIndex: 0, nameGap: 50, splitLine: { show: false } })
        const s = lineSeries({ name: `${assetLabel(overlay)} Price`, data: clip(data[`${overlay}.price`].data, from), color: C.blue, width: 1.2 }, 0)
        s.xAxisIndex = 0
        s.yAxisIndex = opt.yAxis.length - 1
        opt.series.push(s)
      }
    })
    const all = panels.map((_, i) => i)
    opt.dataZoom = opt.dataZoom.map((z: Record<string, unknown>) => ({ ...z, xAxisIndex: all }))
    opt.axisPointer = { link: [{ xAxisIndex: 'all' }] }
    opt.legend.data = opt.series.map((s: { name: string }) => s.name)
    opt.legend.selected = Object.fromEntries(hidden.map((n) => [n, false]))
    return opt
  }, [data, cfg, hiddenPanels, overlay, compare, height])

  const head = cfg.headline ? data?.[cfg.headline] : undefined
  const lp = head ? last(head.data) : undefined
  const custom = data && cfg.summary ? cfg.summary(Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.data]))) : undefined
  const togglePanel = (i: number) =>
    setHiddenPanels((h) => (h.includes(i) ? h.filter((x) => x !== i) : h.length + 1 < cfg.panels.length ? [...h, i] : h))
  return (
    <ChartCard title={cfg.title} loading={loading} error={error} description={cfg.description} usage={cfg.usage}
      source={data ? sourceLine(ids.map((i) => data[i]?.meta)) : undefined}
      subtitle={custom ?? (lp ? `Latest: ${fmtNum(lp[1], 3)} (${fmtDate(lp[0])})` : undefined)}
      controls={<>
        {controls}
        <div className="field">
          <span className="field-label">Panels (click to show / hide)</span>
          <div className="compare-row">
            {cfg.panels.map((p, i) => (
              <span key={i} className={`chip toggleable${hiddenPanels.includes(i) ? ' off' : ''}`} onClick={() => togglePanel(i)}
                title={hiddenPanels.includes(i) ? 'Show this panel' : 'Hide this panel'}>
                {p.axis.name ?? p.lines[0]?.name}
              </span>
            ))}
          </div>
        </div>
        <Select label="Overlay asset (top panel)" value={overlay} options={OVERLAY_OPTS} onChange={setOverlay} width={190} />
        <ComparePicker value={compare} onChange={setCompare} label="Add a panel" />
      </>}>
      {option && <EChart option={option} height={height} />}
    </ChartCard>
  )
}
