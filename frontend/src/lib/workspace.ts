// Workspace: charts pinned from anywhere in the app, with the user's drawings, saved in the backend DB.
import type * as echarts from 'echarts'
import { getSeries } from '../api'
import type { WsIndicator } from './indicators'

export type Pt = { t: number; v: number }

export type ToolKind = 'trend' | 'hline' | 'vline' | 'rect' | 'measure' | 'fib' | 'long' | 'short' | 'text' | 'pattern'

/** Every drawing keeps its anchor points in data coordinates (x = time or day number, y = value). */
export interface Drawing {
  id: string
  kind: ToolKind
  /** trend/rect/measure/fib: [a, b] · hline/vline/text: [a] · long/short: [entry, target, stop] · pattern: [anchor] */
  pts: Pt[]
  color: string
  text?: string
  /** trend: extend to the right edge */
  extend?: boolean
  /** pattern: path relative to the anchor, [dx, k] where y = anchor.v * k (ratio) or anchor.v + k (diff) */
  path?: [number, number][]
  mode?: 'ratio' | 'diff'
  /** pattern: drawn as candles (default) or a line */
  style?: 'candles' | 'line'
  label?: string
}

export interface WsLine {
  name: string
  color: string
  axis: number
  dashed?: boolean
  width?: number
  data: [number, number][]
  /** catalog series id when the line is that series unchanged, so the workspace can refresh it */
  src?: string
}

export interface WsChart {
  id: string
  title: string
  xType: 'time' | 'value'
  xName?: string
  logY: boolean[]
  axisNames: string[]
  lines: WsLine[]
  drawings: Drawing[]
  created: string
  /** where it was pinned from (chart page path) */
  from?: string
  /** overlays: indicators and economic data */
  indicators?: WsIndicator[]
  /** catalog series id the price lines are divided by (e.g. fred.M2SL) */
  divideBy?: string
  /** shade NBER recessions */
  recessions?: boolean
}

export interface WsListItem { id: string; title: string; created_at: string; updated_at: string }

export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8)

/* eslint-disable @typescript-eslint/no-explicit-any */
const asArray = (v: any): any[] => (Array.isArray(v) ? v : v ? [v] : [])

/** Whether a live chart can be pinned: a single time or numeric x-axis (not category bars). */
export function canPin(chart: echarts.ECharts | null): boolean {
  if (!chart) return false
  const opt: any = chart.getOption()
  const x = asArray(opt.xAxis)[0]
  return !!x && (x.type === 'time' || x.type === 'value') && asArray(opt.series).some((s: any) => s.type === 'line' && asArray(s.data).length)
}

/** Copy what's currently drawn in a chart (first panel only) into a workspace chart. */
export function snapshotChart(chart: echarts.ECharts, title: string): WsChart {
  const opt: any = chart.getOption()
  const xAxis = asArray(opt.xAxis)[0]
  const yAxes = asArray(opt.yAxis)
  const lines: WsLine[] = []
  for (const s of asArray(opt.series)) {
    if (s.type !== 'line' || !s.name || String(s.name).startsWith('__') || (s.xAxisIndex ?? 0) !== 0) continue
    const yi = s.yAxisIndex ?? 0
    if ((yAxes[yi]?.gridIndex ?? 0) !== 0) continue
    const data: [number, number][] = []
    for (const d of asArray(s.data)) {
      const v = Array.isArray(d) ? d : d?.value
      if (Array.isArray(v) && v[1] != null && Number.isFinite(v[0]) && Number.isFinite(v[1])) data.push([Number(v[0]), Number(v[1])])
    }
    if (!data.length) continue // switched off in the chart
    const color = s.lineStyle?.color ?? s.itemStyle?.color
    lines.push({ name: String(s.name).trim(), color: typeof color === 'string' ? color : '#8b8d93', axis: yi, dashed: s.lineStyle?.type === 'dashed',
      width: s.lineStyle?.width, data, src: s.__src })
  }
  // Re-index the axes actually used: 0 = left, others on the right.
  const used = [...new Set(lines.map((l) => l.axis))].sort((a, b) => a - b)
  for (const l of lines) l.axis = used.indexOf(l.axis)
  return {
    id: newId(), title, xType: xAxis?.type === 'value' ? 'value' : 'time', xName: xAxis?.name || undefined,
    logY: used.map((i) => yAxes[i]?.type === 'log'), axisNames: used.map((i) => String(yAxes[i]?.name ?? '')),
    lines, drawings: [], created: new Date().toISOString(), from: location.pathname,
  }
}

/** A blank chart of one catalog series (live). */
export async function chartFromSeries(id: string, log: boolean): Promise<WsChart> {
  const s = (await getSeries([id]))[id]
  return {
    id: newId(), title: s.meta?.name ?? id, xType: 'time', logY: [log], axisNames: [s.meta?.unit ?? ''],
    lines: [{ name: s.meta?.name ?? id, color: '#3b8eea', axis: 0, width: 1.4, data: s.data, src: id }],
    drawings: [], created: new Date().toISOString(),
  }
}

/** Replace lines that came straight from a catalog series with the latest data. */
export async function refreshLines(c: WsChart): Promise<WsChart> {
  const ids = [...new Set(c.lines.map((l) => l.src).filter((x): x is string => !!x))]
  if (!ids.length) return c
  const data = await getSeries(ids)
  return { ...c, lines: c.lines.map((l) => (l.src && data[l.src]?.data.length ? { ...l, data: data[l.src].data } : l)) }
}

/* ----- API ----- */
export async function listWorkspace(): Promise<WsListItem[]> {
  const r = await fetch('/api/workspace')
  if (!r.ok) throw new Error(`API ${r.status}`)
  return r.json()
}
export async function loadWsChart(id: string): Promise<WsChart> {
  const r = await fetch(`/api/workspace/${id}`)
  if (!r.ok) throw new Error(`API ${r.status}`)
  return r.json()
}
export async function saveWsChart(c: WsChart): Promise<void> {
  const r = await fetch(`/api/workspace/${c.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(c) })
  if (!r.ok) throw new Error(`Save failed (${r.status})`)
}
export async function deleteWsChart(id: string): Promise<void> {
  await fetch(`/api/workspace/${id}`, { method: 'DELETE' })
}
