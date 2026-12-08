import * as echarts from 'echarts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { C } from '../lib/colors'
import { fmtNum } from '../lib/format'
import { ChartKey } from './ChartKey'
import { SeriesPicker } from './SeriesPicker'
import { useChartCtx, type AxisInfo, type ChartSettings, type KeyInfo, type SeriesInfo } from './chartContext'

/* eslint-disable @typescript-eslint/no-explicit-any */
interface Props {
  option: echarts.EChartsCoreOption
  height?: number | string
  onInit?: (chart: echarts.ECharts) => void
  /** called with the names of the series currently switched on (Lines picker / legend), e.g. to average them */
  onShownChange?: (names: string[]) => void
}

const asArray = (v: any): any[] => (Array.isArray(v) ? v : v ? [v] : [])

/** Thumbnail mode (?thumb in the URL): used by scripts/make_thumbs.mjs to snapshot each chart for the gallery. */
export const THUMB = typeof location !== 'undefined' && new URLSearchParams(location.search).has('thumb')

/** Strip a chart down to just its picture: no slider, legend, toolbox, titles or axis text, no animation. */
function thumbOption(o: any): any {
  const hideAxis = (a: any) => ({ ...a, name: '', axisLabel: { ...(a?.axisLabel ?? {}), show: false }, axisTick: { show: false } })
  const mapAx = (v: any) => (Array.isArray(v) ? v.map(hideAxis) : v ? hideAxis(v) : v)
  const grids = asArray(o.grid)
  const fix = (g: any) => ({ ...g, left: 10, right: 10, ...(g?.height == null ? { bottom: 10 } : {}), ...(g?.top == null || grids.length === 1 ? { top: 14 } : {}), containLabel: false })
  return {
    ...o, animation: false,
    grid: Array.isArray(o.grid) ? o.grid.map(fix) : fix(o.grid ?? {}),
    xAxis: mapAx(o.xAxis), yAxis: mapAx(o.yAxis),
    dataZoom: asArray(o.dataZoom).filter((z: any) => z?.type !== 'slider'),
    legend: asArray(o.legend).map((l: any) => ({ ...l, show: false })),
    toolbox: { show: false }, title: { show: false },
    visualMap: asArray(o.visualMap).map((v: any) => ({ ...v, show: false })),
  }
}

/** True when the option enables the toolbox box-zoom feature. */
function hasBoxZoom(option: any): boolean {
  return asArray(option.toolbox).some((t: any) => t?.feature?.dataZoom)
}

/** Arm drag-to-zoom so highlighting an area zooms into it without clicking the toolbox icon first. */
function armBoxZoom(c: echarts.ECharts) {
  c.dispatchAction({ type: 'takeGlobalCursor', key: 'dataZoomSelect', dataZoomSelectActive: true })
}

const lastPoint = (data: any[]): [number, number] | undefined => {
  for (let i = data.length - 1; i >= 0; i--) {
    const d = data[i]
    const v = Array.isArray(d) ? d : d?.value
    if (Array.isArray(v) && v[1] != null && Number.isFinite(v[1])) return [v[0], v[1]]
  }
  return undefined
}

/** Series the user can switch on/off (lines, scatters, bars and named bands). */
const isPickable = (s: any) => (isDataSeries(s) || s.type === 'custom') && s.name && !String(s.name).startsWith('__')

export function pickableNames(option: any): string[] {
  return [...new Set(asArray(option.series).filter(isPickable).map((s: any) => String(s.name)))]
}

/** Deselected series are removed outright (no data, no legend entry, no tooltip row), not greyed out.
 *  Annotations (zones, reference lines) attached to them are kept. */
function applyVisibility(option: any, isShown: (name: string) => boolean): any {
  const series = asArray(option.series)
  if (!series.some(isPickable)) return option
  const o = { ...option }
  o.series = series.map((s: any) => (isPickable(s) && !isShown(String(s.name)) ? { ...s, data: [], endLabel: undefined } : s))
  const legends = asArray(o.legend)
  if (legends.length && legends[0]) {
    const names = pickableNames(option)
    const base: string[] = legends[0].data ?? names
    o.legend = {
      ...legends[0],
      data: base.filter((n: any) => isShown(String(typeof n === 'object' ? n.name : n))),
      selected: Object.fromEntries(names.map((n) => [n, true])),
    }
  }
  return o
}

const isDataSeries = (s: any) => (s.type === 'line' || s.type === 'scatter' || s.type === 'bar') && s.name && !String(s.name).startsWith('__')

/** Apply the chart card's user settings (axis scale/min/max, range, labels, grid, crosshair) to an option. */
function applySettings(option: any, st: ChartSettings): any {
  const o = { ...option }
  const series: any[] = asArray(o.series).map((s) => ({ ...s }))
  const yAxes: any[] = asArray(o.yAxis).map((a, i) => {
    const ax = { ...a }
    // Label every axis: fall back to the name of the first series plotted on it.
    if (!ax.name && ax.show !== false) {
      const first = series.find((s) => (s.yAxisIndex ?? 0) === i && isDataSeries(s))
      if (first && asArray(o.yAxis).length > 1) ax.name = first.name
    }
    const ov = st.yAxes[i]
    if (ov?.scale === 'log' && ax.type !== 'log') {
      ax.type = 'log'; ax.logBase = 10; ax.scale = false
      ax.min = (v: { min: number }) => v.min * 0.92; ax.max = (v: { max: number }) => v.max * 1.08
    } else if (ov?.scale === 'linear' && ax.type === 'log') {
      ax.type = 'value'; ax.scale = true; ax.min = undefined; ax.max = undefined
    }
    if (ov?.min != null && Number.isFinite(ov.min)) ax.min = ov.min
    if (ov?.max != null && Number.isFinite(ov.max)) ax.max = ov.max
    ax.splitLine = { ...(ax.splitLine ?? {}), show: st.grid && (ax.splitLine?.show ?? i === 0) }
    return ax
  })
  if (yAxes.length) o.yAxis = Array.isArray(o.yAxis) ? yAxes : yAxes[0]

  if (o.tooltip?.trigger === 'axis') {
    o.tooltip = {
      ...o.tooltip,
      axisPointer: st.crosshair
        ? { type: 'cross', crossStyle: { color: '#55575d', type: 'dashed' }, lineStyle: { color: '#55575d', type: 'dashed' },
            label: { backgroundColor: '#24262b', color: C.text, fontSize: 10.5, padding: [3, 6], borderRadius: 3,
                     formatter: (p: any) => p.axisDimension === 'y' ? fmtNum(p.value, 3) : (o.xAxis?.type === 'time' || asArray(o.xAxis)[0]?.type === 'time') ? new Date(p.value).toISOString().slice(0, 10) : fmtNum(p.value, 3) } }
        : { type: 'line', lineStyle: { color: '#55575d', type: 'dashed' } },
    }
  }

  // Latest-value tags at the right end of each visible line (inside the plot, above the line end).
  // Charts that flag __nameLabels (many overlapping paths, e.g. ROI after events) also print the line's name.
  const lines = series.filter((s) => s.type === 'line' && isDataSeries(s) && asArray(s.data).length)
  const named = !!o.__nameLabels
  if (st.valueLabels && lines.length <= (named ? 30 : 6)) {
    for (const s of lines) {
      const color = s.lineStyle?.color ?? s.itemStyle?.color
      s.endLabel = {
        show: true, align: 'right', offset: [-4, -11], fontSize: 10.5, fontWeight: 600, color: '#0b0b0d',
        backgroundColor: typeof color === 'string' ? color : '#8b8d93', padding: [2, 5], borderRadius: 3,
        formatter: (p: any) => {
          const v = fmtNum(Array.isArray(p.value) ? p.value[1] : p.value, 3)
          return named ? `${String(p.seriesName).replace(/ · .*$/, '')}  ${v}` : v
        },
      }
      s.labelLayout = { hideOverlap: true }
    }
  }
  // With 3+ lines, hovering a line (or its legend entry) brings it forward and fades the others.
  if (lines.length >= 3) {
    for (const s of lines) {
      s.triggerLineEvent = true
      s.emphasis = { focus: 'series', lineStyle: { width: Math.max(2.6, (s.lineStyle?.width ?? 1.4) + 1.2) } }
      s.blur = { lineStyle: { opacity: 0.12 }, itemStyle: { opacity: 0.12 } }
    }
  }
  o.series = series

  if (st.range && (st.range.from || st.range.to)) {
    o.dataZoom = asArray(o.dataZoom).map((z) => ({ ...z, start: undefined, end: undefined, startValue: st.range!.from, endValue: st.range!.to }))
  }
  return o
}

function describe(option: any): { axes: AxisInfo[]; xType: string; xExtent?: [number, number]; series: SeriesInfo[]; groups: string[] } {
  const yAxes = asArray(option.yAxis)
  const series = asArray(option.series)
  const legendSel = asArray(option.legend)[0]?.selected ?? {}
  const axes: AxisInfo[] = yAxes.map((a, i) => ({ index: i, name: a.name ?? `Axis ${i + 1}`, log: a.type === 'log', hidden: a.show === false }))
  const xType = asArray(option.xAxis)[0]?.type ?? 'value'
  let lo = Infinity, hi = -Infinity
  const info: SeriesInfo[] = []
  for (const s of series) {
    if (!isDataSeries(s)) continue
    const data = asArray(s.data)
    const first = data.find((d: any) => Array.isArray(d))
    const lp = xType === 'category' ? undefined : lastPoint(data)
    if (first) lo = Math.min(lo, first[0])
    if (lp) hi = Math.max(hi, lp[0])
    if (legendSel[s.name] === false || !data.length) continue
    const color = s.lineStyle?.color ?? s.itemStyle?.color
    const yAx = yAxes[s.yAxisIndex ?? 0]
    info.push({ name: s.name, color: typeof color === 'string' ? color : undefined, last: lp?.[1], lastT: lp?.[0], axisName: yAx?.name,
      group: yAx?.gridIndex ?? 0 })
  }
  // Stacked charts (several grids): name each panel after its first y-axis so the key can be split by panel.
  const nGrids = asArray(option.grid).length
  const groups = nGrids > 1
    ? Array.from({ length: nGrids }, (_, g) => yAxes.find((a) => (a.gridIndex ?? 0) === g)?.name ?? `Panel ${g + 1}`)
    : []
  return { axes, xType, xExtent: Number.isFinite(lo) && Number.isFinite(hi) ? [lo, hi] : undefined, series: info, groups }
}

/**
 * ECharts wrapper: init once, setOption on change, auto-resize, dispose on unmount.
 * Charts with zoom: drag to box-zoom, mouse wheel to zoom, double-click to reset.
 * Inside a ChartCard it also applies the card's axis/range/label settings and reports axes + series for the key.
 */
export function EChart({ option, height = 540, onInit, onShownChange }: Props) {
  const el = useRef<HTMLDivElement>(null)
  const chart = useRef<echarts.ECharts | null>(null)
  const boxZoom = useRef(false)
  const ctx = useChartCtx()
  // User's explicit on/off choices by series name; otherwise the chart's own default (legend.selected).
  const [choice, setChoice] = useState<Record<string, boolean>>({})
  const defaultSel = (asArray((option as any).legend)[0]?.selected ?? {}) as Record<string, boolean>
  const isShown = (n: string) => (n in choice ? choice[n] : defaultSel[n] !== false)
  const names = useMemo(() => pickableNames(option), [option])
  const lastShown = useRef('')
  useEffect(() => {
    if (!onShownChange) return
    const shown = names.filter(isShown)
    const k = JSON.stringify(shown)
    if (k !== lastShown.current) { lastShown.current = k; onShownChange(shown) }
  }, [names, choice]) // eslint-disable-line react-hooks/exhaustive-deps
  const [key, setKey] = useState<KeyInfo | null>(null)
  const updateKey = (opt: any) => {
    const d = describe(opt)
    const next: KeyInfo = { series: d.series, groups: d.groups, timeX: d.xType === 'time' }
    setKey((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
  }

  const finalOption = useMemo(() => {
    const vis = applyVisibility(option, isShown)
    const out = ctx ? applySettings(vis, ctx.settings) : vis
    return THUMB ? thumbOption(out) : out
  }, [option, ctx?.settings, choice]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!el.current) return
    const c = echarts.init(el.current, undefined, { renderer: 'canvas' })
    chart.current = c
    if (ctx) ctx.chartRef.current = c
    onInit?.(c)
    // "Reset zoom" rebuilds the chart and drops the armed cursor: re-arm it.
    if (THUMB) c.on('finished', () => { (window as any).__chartFinished = Date.now() })
    c.on('restore', () => {
      if (boxZoom.current) setTimeout(() => armBoxZoom(c), 0)
    })
    // Clicking a legend entry removes that series (rather than greying it); the Lines picker brings it back.
    c.on('legendselectchanged', (e: any) => {
      setChoice((prev) => ({ ...prev, [e.name]: false }))
    })
    // Double-click anywhere on the chart resets the zoom to the full range.
    c.getZr().on('dblclick', () => {
      if (boxZoom.current) c.dispatchAction({ type: 'dataZoom', start: 0, end: 100 })
    })
    const ro = new ResizeObserver(() => c.resize())
    ro.observe(el.current)
    return () => {
      ro.disconnect()
      c.dispose()
      chart.current = null
      if (ctx) ctx.chartRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const c = chart.current
    if (!c) return
    c.setOption(finalOption, { notMerge: true })
    boxZoom.current = hasBoxZoom(finalOption)
    if (boxZoom.current) armBoxZoom(c)
    if (ctx) {
      const d = describe(option)
      ctx.setAxisInfo(d.axes, d.xType, d.xExtent)
      updateKey(finalOption)
    }
  }, [finalOption]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <div className="echart-wrap">
        <div ref={el} className="echart-host" style={{ width: '100%', height }} />
        {names.length >= 2 && (
          <SeriesPicker names={names} isShown={isShown}
            onChange={(next) => setChoice(next)} defaults={(n) => defaultSel[n] !== false} />
        )}
      </div>
      {ctx?.showKey && key && key.series.length > 0 && <ChartKey info={key} />}
    </>
  )
}
