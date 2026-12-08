// Shared ECharts option builders so every chart has the same look and interactions.
import type { Point } from '../api'
import { C, RISK_BANDS, SERIES_COLORS } from './colors'
import { fmtDate, fmtNum } from './format'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Opt = Record<string, any>

export interface AxisSpec {
  name?: string
  log?: boolean
  min?: number | 'dataMin'
  max?: number | 'dataMax'
  format?: (v: number) => string
  position?: 'left' | 'right'
  hidden?: boolean
  inverse?: boolean
}

export interface LineSpec {
  name: string
  data: Point[] | [number, number][]
  axis?: number
  color?: string
  width?: number
  dashed?: boolean
  dotted?: boolean
  area?: boolean
  step?: boolean
  opacity?: number
  hiddenByDefault?: boolean
  z?: number
  /** catalog series id when the line is that series unchanged (lets the Workspace refresh it) */
  src?: string
}

export interface ZoneSpec {
  from: number
  to: number
  label?: string
  color: string
  axis?: number
}

export interface TimeChartSpec {
  lines: LineSpec[]
  axes: AxisSpec[]
  zones?: ZoneSpec[]
  hLines?: { y: number; axis?: number; label?: string; color?: string }[]
  vSpans?: [number, number][] // shaded time ranges (e.g. NBER recessions)
  xType?: 'time' | 'value'
  xName?: string
  xFormat?: (v: number) => string
  tooltipX?: (v: number) => string
  zoom?: boolean
  legend?: boolean
  extraSeries?: Opt[]
  visualMap?: Opt
}

export const axisCommon = {
  axisLine: { lineStyle: { color: '#3a3b40' } },
  axisTick: { lineStyle: { color: '#3a3b40' } },
  axisLabel: { color: C.muted, fontSize: 11 },
  splitLine: { lineStyle: { color: C.grid } },
  nameTextStyle: { color: C.muted, fontSize: 11 },
}

export function valueAxis(a: AxisSpec, i: number): Opt {
  return {
    type: a.log ? 'log' : 'value',
    logBase: 10,
    name: a.name,
    nameLocation: 'middle',
    nameGap: 48,
    position: a.position ?? (i === 0 ? 'left' : 'right'),
    // Log axes otherwise snap to whole decades (0.1–10), flattening narrow ranges.
    min: a.min ?? (a.log ? (v: { min: number }) => v.min * 0.92 : undefined),
    max: a.max ?? (a.log ? (v: { max: number }) => v.max * 1.08 : undefined),
    inverse: a.inverse,
    show: !a.hidden,
    scale: !a.log,
    ...axisCommon,
    splitLine: { show: i === 0, lineStyle: { color: C.grid } },
    axisLabel: { ...axisCommon.axisLabel, formatter: (v: number) => (a.format ? a.format(v) : fmtNum(v)) },
  }
}

export function baseOption(spec: { zoom?: boolean; legend?: boolean; xType?: 'time' | 'value'; tooltipX?: (v: number) => string }): Opt {
  const zoom = spec.zoom !== false
  return {
    backgroundColor: 'transparent',
    animation: false,
    textStyle: { fontFamily: 'Inter, system-ui, sans-serif', color: C.text },
    grid: { left: 72, right: 72, top: 40, bottom: zoom ? 92 : 56, containLabel: false },
    tooltip: {
      trigger: 'axis',
      backgroundColor: 'rgba(14,15,17,0.96)',
      borderColor: '#2c2d31',
      textStyle: { color: C.text, fontSize: 12 },
      axisPointer: { type: 'line', lineStyle: { color: '#55575d', type: 'dashed' } },
      confine: true,
      formatter: (params: any[]) => tooltipHtml(params, spec.tooltipX ?? (spec.xType === 'value' ? String : fmtDate)),
    },
    legend: spec.legend === false ? undefined : {
      bottom: zoom ? 4 : 6,
      textStyle: { color: C.muted, fontSize: 11 },
      inactiveColor: '#3d3e43',
      icon: 'roundRect',
      itemWidth: 12,
      itemHeight: 4,
      type: 'scroll',
      pageTextStyle: { color: C.muted },
    },
    toolbox: {
      right: 8,
      top: 0,
      iconStyle: { borderColor: C.muted },
      emphasis: { iconStyle: { borderColor: C.text } },
      feature: {
        // Omit the key entirely without zoom: ECharts crashes on a feature set to undefined.
        ...(zoom ? { dataZoom: { yAxisIndex: 'none', title: { zoom: 'Drag to zoom (on by default)', back: 'Undo last zoom' } } } : {}),
        restore: { title: 'Reset zoom' },
        saveAsImage: { title: 'Download PNG', backgroundColor: '#000', pixelRatio: 2 },
      },
    },
    dataZoom: zoom
      ? [
          { type: 'inside', filterMode: 'filter', zoomOnMouseWheel: true, moveOnMouseMove: true },
          {
            type: 'slider', filterMode: 'filter', height: 18, bottom: 34, borderColor: '#26272b',
            backgroundColor: '#0d0e10', fillerColor: 'rgba(59,142,234,0.15)',
            dataBackground: { lineStyle: { color: '#3a3b40' }, areaStyle: { color: '#16171a' } },
            handleStyle: { color: '#55575d', borderColor: '#55575d' }, textStyle: { color: C.muted, fontSize: 10 },
            moveHandleStyle: { color: '#2c2d31' }, labelFormatter: (v: number) => (spec.xType === 'value' ? String(Math.round(v)) : fmtDate(v)),
          },
        ]
      : undefined,
  }
}

function tooltipHtml(params: any[], xFmt: (v: number) => string): string {
  if (!params?.length) return ''
  const x = Array.isArray(params[0].value) ? params[0].value[0] : params[0].axisValue
  let ps = params.filter((p) => p.seriesType !== 'custom' && p.value != null)
  // Many lines: list them highest first so the order matches the chart top-to-bottom.
  if (ps.length > 5) {
    const val = (p: any) => (Array.isArray(p.value) ? p.value[1] : p.value) ?? -Infinity
    ps = [...ps].sort((a, b) => val(b) - val(a))
  }
  const rows = ps
    .map((p) => {
      const v = Array.isArray(p.value) ? p.value[1] : p.value
      if (v == null || Number.isNaN(v)) return ''
      return `<div style="display:flex;justify-content:space-between;gap:16px"><span>${p.marker}${p.seriesName}</span><b>${fmtNum(v, 3)}</b></div>`
    })
    .join('')
  return `<div style="font-size:11px;color:${C.muted};margin-bottom:4px">${xFmt(Number(x))}</div>${rows}`
}

export function lineSeries(l: LineSpec, i: number): Opt {
  const color = l.color ?? SERIES_COLORS[i % SERIES_COLORS.length]
  return {
    type: 'line',
    name: l.name,
    data: l.data,
    yAxisIndex: l.axis ?? 0,
    showSymbol: false,
    symbol: 'none',
    step: l.step ? 'end' : undefined,
    sampling: 'lttb',
    z: l.z ?? 2,
    lineStyle: { width: l.width ?? 1.4, color, type: l.dashed ? 'dashed' : l.dotted ? 'dotted' : 'solid', opacity: l.opacity ?? 1 },
    itemStyle: { color },
    areaStyle: l.area ? { color, opacity: 0.12 } : undefined,
    emphasis: { disabled: true },
    __src: l.src,
  }
}

/** Filled polygon between two paths (works on log axes, unlike stacked areas). */
export function bandSeries(name: string, lower: [number, number][], upper: [number, number][], color: string, axis = 0, opacity = 0.18): Opt {
  return {
    type: 'custom',
    name,
    yAxisIndex: axis,
    silent: true,
    z: 1,
    // All band points are data so the zoomed y-axis fits the band; the whole polygon is drawn once,
    // from whichever point is first inside the zoom window (zoom filters points outside it).
    data: [...lower, ...upper],
    encode: { x: 0, y: 1 },
    clip: true,
    itemStyle: { color },
    renderItem: (params: any, api: any) => {
      if (params.dataIndexInside !== 0) return null
      const pts = [...upper.map((p) => api.coord(p)), ...lower.slice().reverse().map((p) => api.coord(p))]
      const cs = params.coordSys
      return {
        type: 'polygon', shape: { points: pts }, style: { fill: color, opacity },
        clipPath: { type: 'rect', shape: { x: cs.x, y: cs.y, width: cs.width, height: cs.height } },
      }
    },
  }
}

export function zonesMarkArea(zones: ZoneSpec[]): Opt {
  return {
    silent: true,
    data: zones.map((z) => [
      { yAxis: z.from, itemStyle: { color: z.color }, label: { show: !!z.label, position: 'insideTopLeft', color: C.muted, fontSize: 10, formatter: z.label } },
      { yAxis: z.to },
    ]),
  }
}

export function buildTimeOption(spec: TimeChartSpec): Opt {
  const opt = baseOption({ zoom: spec.zoom, legend: spec.legend, xType: spec.xType, tooltipX: spec.tooltipX })
  opt.xAxis = {
    type: spec.xType ?? 'time',
    name: spec.xName,
    nameLocation: 'middle',
    nameGap: 26,
    ...axisCommon,
    splitLine: { show: false },
    axisLabel: { ...axisCommon.axisLabel, formatter: spec.xFormat },
    min: spec.xType === 'value' ? 'dataMin' : undefined,
    max: spec.xType === 'value' ? 'dataMax' : undefined,
  }
  // Axes beyond the second stack outward on the right.
  opt.yAxis = spec.axes.map((a, i) => ({ ...valueAxis(a, i), offset: i >= 2 ? (i - 1) * 60 : 0 }))
  if (spec.axes.length > 2) opt.grid.right = 72 + (spec.axes.length - 2) * 60
  const series: Opt[] = spec.lines.map((l, i) => lineSeries(l, i))
  // Zones / spans / horizontal lines ride on the first series of the matching axis.
  const host = series[0]
  if (host) {
    if (spec.zones?.length) {
      const zAxis = spec.zones[0].axis ?? 0
      const target = series.find((s) => s.yAxisIndex === zAxis) ?? host
      target.markArea = zonesMarkArea(spec.zones)
    }
    if (spec.vSpans?.length) {
      const ma = {
        silent: true,
        itemStyle: { color: 'rgba(140,140,150,0.13)' },
        data: spec.vSpans.map(([a, b]) => [{ xAxis: a }, { xAxis: b }]),
      }
      if (host.markArea) series.push({ type: 'line', data: [], markArea: ma, yAxisIndex: 0, name: '__spans', legendHoverLink: false })
      else host.markArea = ma
    }
    if (spec.hLines?.length) {
      const axesUsed = [...new Set(spec.hLines.map((h) => h.axis ?? 0))]
      for (const ax of axesUsed) {
        const target = series.find((s) => s.yAxisIndex === ax) ?? host
        target.markLine = {
          silent: true,
          symbol: 'none',
          data: spec.hLines.filter((h) => (h.axis ?? 0) === ax).map((h) => ({
            yAxis: h.y,
            label: { show: !!h.label, formatter: h.label, color: C.muted, fontSize: 10, position: 'insideEndTop' },
            lineStyle: { color: h.color ?? '#55575d', type: 'dashed' },
          })),
        }
      }
    }
  }
  opt.series = [...series, ...(spec.extraSeries ?? [])]
  if (opt.legend) {
    opt.legend.data = spec.lines.map((l) => l.name)
    opt.legend.selected = Object.fromEntries(spec.lines.filter((l) => l.hiddenByDefault).map((l) => [l.name, false]))
  }
  if (spec.visualMap) opt.visualMap = spec.visualMap
  return opt
}

/** Piecewise visual map for 0-1 risk colouring on data dimension `dim` (scatter [t, price, risk]). */
export function riskVisualMap(seriesIndex: number | number[], dim = 2): Opt {
  return {
    type: 'piecewise',
    seriesIndex,
    dimension: dim,
    orient: 'horizontal',
    bottom: 4,
    left: 'center',
    itemWidth: 12,
    itemHeight: 8,
    itemGap: 6,
    textStyle: { color: C.muted, fontSize: 10 },
    pieces: RISK_BANDS.map((color, i) => ({ min: i / 10, max: (i + 1) / 10, color, label: `${(i / 10).toFixed(1)}–${((i + 1) / 10).toFixed(1)}` })),
  }
}

export const pctFmt = (v: number) => `${v.toFixed(0)}%`
export const usdFmt = (v: number) => `$${fmtNum(v)}`
