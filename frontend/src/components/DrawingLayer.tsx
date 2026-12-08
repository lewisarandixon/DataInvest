import type * as echarts from 'echarts'
import { useEffect, useRef, useState, type PointerEvent as RPE } from 'react'
import { fmtDate, fmtNum } from '../lib/format'
import { newId, type Drawing, type Pt, type ToolKind, type WsLine } from '../lib/workspace'

/* eslint-disable @typescript-eslint/no-explicit-any */
const DAY = 86_400_000
const FIB = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]
const UP = '#3ddc84'
const DOWN = '#f0505a'
type Rect = { x: number; y: number; width: number; height: number }
type XY = [number, number]

export type Tool = ToolKind | 'cursor'
const TWO_POINT: Tool[] = ['trend', 'rect', 'measure', 'fib', 'long', 'short', 'pattern']

const pct = (a: number, b: number) => (a ? ((b / a - 1) * 100) : NaN)
/** Default stop: half the target's distance, as a ratio so it stays positive (and looks half-way on a log scale). */
const halfStop = (entry: number, target: number) => (entry > 0 && target > 0 ? entry * Math.sqrt(entry / target) : entry - (target - entry) / 2)
const sgn = (v: number, d = 2) => (Number.isFinite(v) ? `${v >= 0 ? '+' : ''}${v.toFixed(d)}%` : '–')

/* ----- pattern candles ----- */
const TIME_PERIODS: [number, string][] = [[DAY, 'Daily'], [2 * DAY, '2-day'], [3 * DAY, '3-day'], [7 * DAY, 'Weekly'], [14 * DAY, '2-week'],
  [30.44 * DAY, 'Monthly'], [91.31 * DAY, 'Quarterly'], [182.6 * DAY, '6-month'], [365.25 * DAY, 'Yearly']]
const NUM_PERIODS: [number, string][] = [1, 2, 3, 5, 7, 14, 30, 60, 90, 180, 365].map((p) => [p, `${p}-day`])
type Candle = { b: number; o: number; h: number; l: number; c: number }

/** Bucket a close-only path into OHLC candles of `period` x-units, aligned to the pattern's start.
 *  Each candle opens at the previous close, so the candles join up like a real chart. */
function toCandles(path: [number, number][], period: number): Candle[] {
  const out: Candle[] = []
  let cur: Candle | null = null
  let prev = path[0]?.[1] ?? 0
  for (const [dx, k] of path) {
    const b = Math.floor(dx / period + 1e-9)
    if (!cur || cur.b !== b) {
      if (cur) { out.push(cur); prev = cur.c }
      cur = { b, o: prev, h: Math.max(prev, k), l: Math.min(prev, k), c: k }
    } else { cur.h = Math.max(cur.h, k); cur.l = Math.min(cur.l, k); cur.c = k }
  }
  if (cur) out.push(cur)
  return out
}

/** Smallest natural candle period that gives each candle at least `minPx` pixels (and isn't finer than the data). */
function pickPeriod(path: [number, number][], pxPerX: number, timeX: boolean, minPx: number): [number, string] {
  const list = timeX ? TIME_PERIODS : NUM_PERIODS
  const gaps = path.slice(1, 200).map(([dx], i) => dx - path[i][0]).filter((g) => g > 0).sort((a, b) => a - b)
  const spacing = gaps.length ? gaps[gaps.length >> 1] : 0
  const span = (path.at(-1)?.[0] ?? 0) - (path[0]?.[0] ?? 0)
  let pick = list[list.length - 1]
  for (const p of list) if (p[0] >= spacing * 0.95 && p[0] * pxPerX >= minPx && span / p[0] <= 160) { pick = p; break }
  // Fall back to finer candles when that would leave too few to show the shape.
  while (span / pick[0] < 6 && list.indexOf(pick) > 0 && list[list.indexOf(pick) - 1][0] >= spacing * 0.95) pick = list[list.indexOf(pick) - 1]
  return pick
}

/** Value of a line at x (last point at or before x). */
function valueAt(data: [number, number][], x: number): number | undefined {
  let lo = 0, hi = data.length - 1
  if (hi < 0 || x < data[0][0]) return undefined
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (data[mid][0] <= x) lo = mid; else hi = mid - 1 }
  return data[lo][1]
}

export function DrawingLayer({ chart, tick, lines, xType, xName, drawings, onChange, tool, onToolDone, selected, onSelect, color }: {
  chart: echarts.ECharts | null
  /** bumps whenever the chart's zoom / size changes */
  tick: number
  lines: WsLine[]
  xType: 'time' | 'value'
  xName?: string
  drawings: Drawing[]
  onChange: (d: Drawing[]) => void
  tool: Tool
  onToolDone: () => void
  selected: string | null
  onSelect: (id: string | null) => void
  color: string
}) {
  const svg = useRef<SVGSVGElement>(null)
  const [live, setLive] = useState<Drawing | null>(null) // drawing being created or dragged
  const op = useRef<{ kind: 'create' | 'body' | 'handle'; orig: Drawing; handle?: number; start: XY; moved: boolean; clickMode?: boolean } | null>(null)

  /* ----- coordinates ----- */
  const finder = { xAxisIndex: 0, yAxisIndex: 0 }
  const ok = !!chart && !(chart as any).isDisposed?.()
  const toPx = (p: Pt): XY => {
    if (!ok) return [NaN, NaN]
    const r = chart!.convertToPixel(finder, [p.t, p.v]) as unknown as XY
    return r ?? [NaN, NaN]
  }
  const fromPx = ([x, y]: XY): Pt => {
    const r = chart!.convertFromPixel(finder, [x, y]) as unknown as XY
    return { t: r[0], v: r[1] }
  }
  let R: Rect = { x: 0, y: 0, width: 0, height: 0 }
  try { if (ok) R = (chart as any).getModel().getComponent('grid', 0).coordinateSystem.getRect() } catch { /* not ready */ }
  void tick

  const local = (e: { clientX: number; clientY: number }): XY => {
    const b = svg.current!.getBoundingClientRect()
    return [e.clientX - b.left, e.clientY - b.top]
  }
  const dxLabel = (a: Pt, b: Pt) => {
    const d = b.t - a.t
    if (xType === 'time') { const days = Math.round(d / DAY); return Math.abs(days) >= 730 ? `${(days / 365.25).toFixed(1)} yrs` : `${days} days` }
    return /day/i.test(xName ?? '') ? `${Math.round(d)} days` : `Δx ${fmtNum(d)}`
  }

  /* ----- creating ----- */
  const makeNew = (kind: ToolKind, a: Pt, b: Pt): Drawing => {
    const id = newId()
    if (kind === 'long' || kind === 'short') {
      const span = Math.abs(b.t - a.t) > 0 ? b.t : a.t + (fromPx([R.x + R.width, 0]).t - fromPx([R.x, 0]).t) * 0.12
      let target = b.v
      if (Math.abs(target - a.v) / a.v < 0.002) target = a.v * (kind === 'long' ? 1.06 : 0.94)
      return { id, kind, color, pts: [a, { t: span, v: target }, { t: span, v: halfStop(a.v, target) }] }
    }
    if (kind === 'hline' || kind === 'vline') return { id, kind, color, pts: [a] }
    if (kind === 'text') return { id, kind, color, pts: [a], text: 'Note' }
    return { id, kind, color, pts: [a, b] }
  }

  /** Copy the nearest line's path between a.t and b.t as a movable pattern. */
  const makePattern = (a: Pt, b: Pt, startPx: XY): Drawing | null => {
    const [t1, t2] = a.t < b.t ? [a.t, b.t] : [b.t, a.t]
    let best: WsLine | null = null, bestD = Infinity
    const PATTERN_ALT = '#f5a524'
    for (const l of lines) {
      if ((l.axis ?? 0) !== 0) continue
      const v = valueAt(l.data, a.t)
      if (v === undefined) continue
      const d = Math.abs(toPx({ t: a.t, v })[1] - startPx[1])
      if (d < bestD) { bestD = d; best = l }
    }
    if (!best) return null
    let seg = best.data.filter(([t]) => t >= t1 && t <= t2)
    if (seg.length < 2) return null
    const step = Math.ceil(seg.length / 5000)
    if (step > 1) seg = seg.filter((_, i) => i % step === 0 || i === seg.length - 1)
    const [t0, v0] = seg[0]
    const ratio = seg.every(([, v]) => v > 0)
    const last = seg[seg.length - 1][1]
    const fmtX = (t: number) => (xType === 'time' ? fmtDate(t) : `day ${Math.round(t)}`)
    return {
      // Orange by default, and never the same colour as the line it was copied from.
      id: newId(), kind: 'pattern', color: color.toLowerCase() === best.color.toLowerCase() || color === '#3b8eea' ? (best.color.toLowerCase() === PATTERN_ALT ? '#a77bf3' : PATTERN_ALT) : color,
      pts: [{ t: t0, v: v0 }], mode: ratio ? 'ratio' : 'diff', style: 'candles',
      path: seg.map(([t, v]) => [t - t0, ratio ? v / v0 : v - v0]),
      label: `${best.name}: ${fmtX(t0)} → ${fmtX(seg[seg.length - 1][0])} (${ratio ? sgn(pct(v0, last), 1) : `${last - v0 >= 0 ? '+' : ''}${fmtNum(last - v0)}`})`,
    }
  }

  /* ----- moving ----- */
  const moved = (d: Drawing, kind: 'body' | 'handle', handle: number | undefined, start: XY, now: XY): Drawing => {
    const dx = now[0] - start[0], dy = now[1] - start[1]
    if (kind === 'body') {
      return { ...d, pts: d.pts.map((p) => { const [x, y] = toPx(p); return fromPx([x + dx, y + dy]) }) }
    }
    const p = fromPx(now)
    const pts = d.pts.map((q) => ({ ...q }))
    const i = handle ?? 0
    if (d.kind === 'long' || d.kind === 'short') {
      if (i === 0) pts[0] = p
      else { pts[i] = p; pts[i === 1 ? 2 : 1].t = p.t } // target and stop share the right edge
    } else pts[i] = p
    return { ...d, pts }
  }

  const onWin = useRef<{ move: (e: PointerEvent) => void; up: (e: PointerEvent) => void } | null>(null)
  const endListeners = () => {
    if (!onWin.current) return
    window.removeEventListener('pointermove', onWin.current.move)
    window.removeEventListener('pointerup', onWin.current.up)
    onWin.current = null
  }
  useEffect(() => endListeners, [])

  const listen = () => {
    endListeners()
    const move = (e: PointerEvent) => {
      const o = op.current
      if (!o) return
      const now = local(e)
      if (Math.hypot(now[0] - o.start[0], now[1] - o.start[1]) > 3) o.moved = true
      if (o.kind === 'create') setLive({ ...o.orig, pts: updateCreate(o.orig, fromPx(now)) })
      else setLive(moved(o.orig, o.kind, o.handle, o.start, now))
    }
    const up = (e: PointerEvent) => {
      const o = op.current
      if (!o) return
      if (o.kind === 'create' && !o.moved && !o.clickMode) { o.clickMode = true; return } // click-click: wait for the second click
      finish(local(e))
    }
    onWin.current = { move, up }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  /** While creating: second point follows the pointer. */
  const updateCreate = (d: Drawing, p: Pt): Pt[] => {
    if (d.kind === 'long' || d.kind === 'short') {
      const a = d.pts[0]
      return [a, { t: p.t, v: p.v }, { t: p.t, v: halfStop(a.v, p.v) }]
    }
    return [d.pts[0], p]
  }

  const finish = (now: XY) => {
    const o = op.current
    op.current = null
    endListeners()
    setLive(null)
    if (!o) return
    if (o.kind === 'create') {
      const b = fromPx(now)
      const a = o.orig.pts[0]
      let d: Drawing | null
      if (o.orig.kind === 'pattern') d = makePattern(a, b, o.start)
      else if (o.orig.kind === 'long' || o.orig.kind === 'short') {
        d = Math.hypot(now[0] - o.start[0], now[1] - o.start[1]) > 6 ? { ...o.orig, pts: updateCreate(o.orig, b) } : makeNew(o.orig.kind, a, a)
      } else d = { ...o.orig, pts: [a, b] }
      if (d) { onChange([...drawings, d]); onSelect(d.id) }
      onToolDone()
      return
    }
    if (!o.moved) return
    onChange(drawings.map((x) => (x.id === o.orig.id ? moved(o.orig, o.kind as 'body' | 'handle', o.handle, o.start, now) : x)))
  }

  const startCreate = (e: RPE) => {
    if (e.button !== 0 || tool === 'cursor') return
    e.preventDefault()
    const xy = local(e)
    const p = fromPx(xy)
    if (op.current?.kind === 'create' && op.current.clickMode) { finish(xy); return }
    if (!TWO_POINT.includes(tool)) { // single click tools
      const d = makeNew(tool, p, p)
      onChange([...drawings, d]); onSelect(d.id); onToolDone()
      return
    }
    const orig: Drawing = tool === 'pattern' ? { id: '__p', kind: 'pattern', color, pts: [p, p] } : makeNew(tool, p, p)
    op.current = { kind: 'create', orig: tool === 'long' || tool === 'short' ? { ...orig, pts: [p, p, p] } : orig, start: xy, moved: false }
    setLive(op.current.orig)
    listen()
  }

  const startDrag = (e: RPE, d: Drawing, handle?: number) => {
    if (e.button !== 0 || tool !== 'cursor') return
    e.stopPropagation(); e.preventDefault()
    onSelect(d.id)
    op.current = { kind: handle === undefined ? 'body' : 'handle', orig: d, handle, start: local(e), moved: false }
    listen()
  }

  // Esc cancels a drawing in progress.
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && op.current) { op.current = null; endListeners(); setLive(null); onToolDone() } }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  })

  /* ----- rendering ----- */
  const shown = live && op.current?.kind !== 'create' ? drawings.map((d) => (d.id === live.id ? live : d)) : drawings
  const creating = live && op.current?.kind === 'create' ? live : null
  const right = R.x + R.width
  const bottom = R.y + R.height
  const fine = (n: number) => Number.isFinite(n)

  const tag = (x: number, y: number, text: string, bg: string, anchor: 'start' | 'end' | 'middle' = 'start', fg = '#0b0b0d') => {
    const lines = text.split('\n')
    const w = Math.max(...lines.map((l) => l.length)) * 6.4 + 10
    const h = lines.length * 14 + 4
    const x0 = anchor === 'end' ? x - w : anchor === 'middle' ? x - w / 2 : x
    return (
      <g pointerEvents="none">
        <rect x={x0} y={y - h / 2} width={w} height={h} rx={3} fill={bg} opacity={0.92} />
        {lines.map((l, i) => <text key={i} x={x0 + 5} y={y - h / 2 + 13 + i * 14} fontSize={11} fontWeight={600} fill={fg}>{l}</text>)}
      </g>
    )
  }

  const render = (d: Drawing, isSel: boolean, preview = false) => {
    const P = d.pts.map(toPx)
    if (P.some(([x, y]) => !fine(x) || !fine(y)) && d.kind !== 'hline' && d.kind !== 'vline') return null
    const hit = (el: React.ReactNode) => (preview ? null : el)
    const sw = isSel ? 2 : 1.5
    const out: React.ReactNode[] = []
    const handles: XY[] = []
    const c = d.color
    switch (d.kind) {
      case 'trend': {
        let [[x1, y1], [x2, y2]] = P
        if (d.extend && x2 !== x1) { const k = (y2 - y1) / (x2 - x1); const xe = x2 > x1 ? right : R.x; y2 = y1 + k * (xe - x1); x2 = xe }
        out.push(<line key="l" x1={x1} y1={y1} x2={x2} y2={y2} stroke={c} strokeWidth={sw} />)
        hit && out.push(hit(<line key="h" x1={x1} y1={y1} x2={x2} y2={y2} stroke="transparent" strokeWidth={12} />))
        if (isSel || preview) out.push(<g key="t">{tag(P[1][0] + 8, P[1][1], `${sgn(pct(d.pts[0].v, d.pts[1].v))} · ${dxLabel(d.pts[0], d.pts[1])}`, c)}</g>)
        handles.push(P[0], P[1])
        break
      }
      case 'hline': {
        const y = toPx({ t: d.pts[0].t, v: d.pts[0].v })[1]
        if (!fine(y)) return null
        out.push(<line key="l" x1={R.x} y1={y} x2={right} y2={y} stroke={c} strokeWidth={sw} strokeDasharray={isSel ? undefined : '6 4'} />)
        out.push(hit(<line key="h" x1={R.x} y1={y} x2={right} y2={y} stroke="transparent" strokeWidth={12} />))
        out.push(<g key="t">{tag(right - 2, y, fmtNum(d.pts[0].v, 4), c, 'end')}</g>)
        handles.push([R.x + 40, y])
        break
      }
      case 'vline': {
        const x = toPx({ t: d.pts[0].t, v: d.pts[0].v })[0]
        if (!fine(x)) return null
        out.push(<line key="l" x1={x} y1={R.y} x2={x} y2={bottom} stroke={c} strokeWidth={sw} strokeDasharray={isSel ? undefined : '6 4'} />)
        out.push(hit(<line key="h" x1={x} y1={R.y} x2={x} y2={bottom} stroke="transparent" strokeWidth={12} />))
        out.push(<g key="t">{tag(x, bottom - 12, xType === 'time' ? fmtDate(d.pts[0].t) : fmtNum(d.pts[0].t), c, 'middle')}</g>)
        handles.push([x, R.y + 30])
        break
      }
      case 'rect': {
        const [[x1, y1], [x2, y2]] = P
        const box = { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) }
        out.push(<rect key="r" {...box} fill={c} fillOpacity={0.12} stroke={c} strokeWidth={sw} />)
        out.push(hit(<rect key="h" {...box} fill="transparent" stroke="transparent" strokeWidth={10} />))
        handles.push(P[0], P[1])
        break
      }
      case 'measure': {
        const [[x1, y1], [x2, y2]] = P
        const [a, b] = d.pts
        const col = b.v >= a.v ? UP : DOWN
        const box = { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) }
        const xm = (x1 + x2) / 2, ym = (y1 + y2) / 2
        out.push(<rect key="r" {...box} fill={col} fillOpacity={0.14} stroke={col} strokeOpacity={0.5} />)
        out.push(<line key="v" x1={xm} y1={y1} x2={xm} y2={y2} stroke={col} strokeWidth={1.4} markerEnd={`url(#arrow-${col === UP ? 'up' : 'down'})`} />)
        out.push(<line key="hz" x1={x1} y1={ym} x2={x2} y2={ym} stroke={col} strokeWidth={1} strokeDasharray="3 3" />)
        out.push(hit(<rect key="h" {...box} fill="transparent" />))
        out.push(<g key="t">{tag(xm, (b.v >= a.v ? box.y - 22 : box.y + box.height + 22), `${sgn(pct(a.v, b.v))}  (${b.v - a.v >= 0 ? '+' : ''}${fmtNum(b.v - a.v, 4)})\n${dxLabel(a, b)} · ${fmtNum(a.v, 4)} → ${fmtNum(b.v, 4)}`, col, 'middle')}</g>)
        handles.push(P[0], P[1])
        break
      }
      case 'fib': {
        const [a, b] = d.pts
        const xs = [P[0][0], P[1][0]]
        const xl = Math.min(...xs), xr = Math.max(...xs, xl + 60)
        FIB.forEach((L, i) => {
          const v = b.v + (a.v - b.v) * L
          const y = toPx({ t: a.t, v })[1]
          if (!fine(y)) return
          const next = FIB[i + 1] !== undefined ? toPx({ t: a.t, v: b.v + (a.v - b.v) * FIB[i + 1] })[1] : NaN
          if (fine(next)) out.push(<rect key={`f${i}`} x={xl} y={Math.min(y, next)} width={xr - xl} height={Math.abs(next - y)} fill={c} fillOpacity={0.04 + (i % 2) * 0.05} pointerEvents="none" />)
          out.push(<line key={`l${i}`} x1={xl} y1={y} x2={xr} y2={y} stroke={c} strokeWidth={L === 0.5 || L === 0.618 ? 1.4 : 1} strokeOpacity={0.85} />)
          out.push(<text key={`t${i}`} x={xl - 4} y={y + 4} fontSize={10.5} fill={c} textAnchor="end" pointerEvents="none">{L} ({fmtNum(v, 4)})</text>)
        })
        out.push(<line key="d" x1={P[0][0]} y1={P[0][1]} x2={P[1][0]} y2={P[1][1]} stroke={c} strokeDasharray="4 4" strokeOpacity={0.6} />)
        const ys = P.map((p) => p[1])
        out.push(hit(<rect key="h" x={xl} y={Math.min(...ys)} width={xr - xl} height={Math.abs(ys[1] - ys[0])} fill="transparent" />))
        handles.push(P[0], P[1])
        break
      }
      case 'long':
      case 'short': {
        const [e, tg, st] = d.pts
        const [xe, ye] = P[0], [x2, yt] = P[1], ys = P[2][1]
        const xl = Math.min(xe, x2), w = Math.max(Math.abs(x2 - xe), 4)
        const isLong = d.kind === 'long'
        const gain = isLong ? pct(e.v, tg.v) : -pct(e.v, tg.v)
        const loss = isLong ? pct(e.v, st.v) : -pct(e.v, st.v)
        const rr = Math.abs(tg.v - e.v) / Math.max(1e-12, Math.abs(e.v - st.v))
        out.push(<rect key="tz" x={xl} y={Math.min(ye, yt)} width={w} height={Math.abs(yt - ye)} fill={UP} fillOpacity={0.18} stroke={UP} strokeOpacity={0.5} />)
        out.push(<rect key="sz" x={xl} y={Math.min(ye, ys)} width={w} height={Math.abs(ys - ye)} fill={DOWN} fillOpacity={0.18} stroke={DOWN} strokeOpacity={0.5} />)
        out.push(<line key="e" x1={xl} y1={ye} x2={xl + w} y2={ye} stroke="#c8cad0" strokeWidth={1.4} />)
        out.push(hit(<rect key="h" x={xl} y={Math.min(yt, ys)} width={w} height={Math.abs(yt - ys)} fill="transparent" />))
        const tgAbove = yt < ys
        out.push(<g key="t1">{tag(xl + w / 2, yt + (tgAbove ? -13 : 13), `Target ${fmtNum(tg.v, 4)}  ${sgn(gain)}`, UP, 'middle')}</g>)
        out.push(<g key="t2">{tag(xl + w / 2, ys + (tgAbove ? 13 : -13), `Stop ${fmtNum(st.v, 4)}  ${sgn(loss)}`, DOWN, 'middle')}</g>)
        out.push(<g key="t3">{tag(xl - 6, ye, `${isLong ? 'Long' : 'Short'} @ ${fmtNum(e.v, 4)}\nR:R ${rr.toFixed(2)}`, '#c8cad0', 'end')}</g>)
        handles.push(P[0], P[1], P[2])
        break
      }
      case 'text': {
        const [[x, y]] = P
        out.push(<text key="t" x={x} y={y} fontSize={13} fontWeight={600} fill={c} pointerEvents="none">{d.text || 'Note'}</text>)
        out.push(hit(<rect key="h" x={x - 4} y={y - 15} width={(d.text || 'Note').length * 7.5 + 8} height={20} fill="transparent" />))
        if (isSel) out.push(<rect key="s" x={x - 4} y={y - 15} width={(d.text || 'Note').length * 7.5 + 8} height={20} fill="none" stroke={c} strokeDasharray="3 3" />)
        handles.push(P[0])
        break
      }
      case 'pattern': {
        const a = d.pts[0]
        const path = d.path ?? []
        if (path.length < 2) return null
        const val = (k: number) => (d.mode === 'diff' ? a.v + k : a.v * k)
        const span = path[path.length - 1][0] - path[0][0] || 1
        const xA = toPx({ t: a.t, v: a.v })[0], xB = toPx({ t: a.t + span, v: a.v })[0]
        if (!fine(xA) || !fine(xB)) return null
        const pxPerX = Math.abs(xB - xA) / span
        const asLine = d.style === 'line'
        const [period, pname] = pickPeriod(path, pxPerX, xType === 'time', asLine ? 1.5 : 3)
        const cs = toCandles(path, period)
        const slot = period * pxPerX
        const xOf = (b: number) => toPx({ t: a.t + (b + 0.5) * period, v: a.v })[0]
        const yOf = (k: number) => toPx({ t: a.t, v: val(k) })[1]
        const hi = Math.max(...cs.map((q) => q.h)), lo = Math.min(...cs.map((q) => q.l))
        const yT = yOf(hi), yB = yOf(lo)
        if (!fine(yT) || !fine(yB)) return null
        const x0 = Math.min(xA, xB), x1 = Math.max(xA, xB)
        const frame = { x: x0 - 4, y: Math.min(yT, yB) - 6, width: x1 - x0 + 8, height: Math.abs(yB - yT) + 12 }
        // A faint frame marks it as a copy; grab anywhere inside it to move it.
        out.push(<rect key="f" {...frame} rx={4} fill={c} fillOpacity={isSel ? 0.07 : 0.035} stroke={c} strokeOpacity={isSel ? 0.75 : 0.3} strokeDasharray="4 3" />)
        if (asLine) {
          const dstr = cs.map((q, i) => `${i ? 'L' : 'M'}${xOf(q.b).toFixed(1)},${yOf(q.c).toFixed(1)}`).join('')
          out.push(<path key="g" d={dstr} fill="none" stroke={c} strokeWidth={6} strokeOpacity={0.12} strokeLinejoin="round" pointerEvents="none" />)
          out.push(<path key="p" d={dstr} fill="none" stroke={c} strokeWidth={1.6} strokeLinejoin="round" pointerEvents="none" />)
        } else {
          const bw = Math.max(1, Math.min(slot * (slot < 5 ? 0.8 : 0.7), 18))
          cs.forEach((q, i) => {
            const x = xOf(q.b), yo = yOf(q.o), yc = yOf(q.c), yh = yOf(q.h), yl = yOf(q.l)
            if (!fine(x) || !fine(yo) || !fine(yc)) return
            const up = q.c >= q.o
            const col = up ? UP : DOWN
            out.push(<line key={`w${i}`} x1={x} y1={yh} x2={x} y2={yl} stroke={col} strokeWidth={1} strokeOpacity={0.9} pointerEvents="none" />)
            out.push(<rect key={`b${i}`} x={x - bw / 2} y={Math.min(yo, yc)} width={bw} height={Math.max(1, Math.abs(yc - yo))}
              fill={col} fillOpacity={up ? 0.85 : 0.9} stroke={col} strokeWidth={0.6} pointerEvents="none" />)
          })
        }
        out.push(hit(<rect key="h" {...frame} fill="transparent" />))
        if (isSel || preview) out.push(<g key="t">{tag(frame.x + 2, frame.y - 30 < R.y ? frame.y + frame.height + 18 : frame.y - 14, `${d.label ?? 'Pattern'}\n${pname} ${asLine ? 'line' : 'candles'} · ${cs.length} bars`, c)}</g>)
        handles.push(P[0])
        break
      }
    }
    return (
      <g key={d.id} className={preview ? '' : 'dl-item'} onPointerDown={preview ? undefined : (e) => startDrag(e, d)} style={{ cursor: tool === 'cursor' ? 'move' : undefined }}>
        {out}
        {isSel && !preview && handles.map(([x, y], i) => (
          <circle key={`h${i}`} cx={x} cy={y} r={5} fill="#0b0b0d" stroke={c === '#ffffff' ? '#3b8eea' : c} strokeWidth={2} style={{ cursor: 'grab' }}
            onPointerDown={(e) => startDrag(e, d, i)} />
        ))}
      </g>
    )
  }

  const previewPattern = creating?.kind === 'pattern' ? (() => {
    const [x1, x2] = creating.pts.map((p) => toPx(p)[0])
    const ghost = op.current && Math.abs(x2 - x1) > 4 ? makePattern(creating.pts[0], creating.pts[1], op.current.start) : null
    return (
      <>
        <rect x={Math.min(x1, x2)} y={R.y} width={Math.abs(x2 - x1)} height={R.height} fill={color} fillOpacity={0.06} stroke={color} strokeOpacity={0.6} strokeDasharray="4 3" pointerEvents="none" />
        {ghost && render(ghost, false, true)}
      </>
    )
  })() : null

  return (
    <svg ref={svg} className={`dl-svg${tool !== 'cursor' ? ' drawing' : ''}`}>
      <defs>
        <clipPath id="dl-clip"><rect x={R.x} y={R.y} width={R.width} height={R.height} /></clipPath>
        <marker id="arrow-up" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill={UP} /></marker>
        <marker id="arrow-down" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill={DOWN} /></marker>
      </defs>
      {tool !== 'cursor' && <rect x={R.x} y={R.y} width={R.width} height={R.height} fill="transparent" style={{ cursor: 'crosshair', pointerEvents: 'all' }} onPointerDown={startCreate} />}
      <g clipPath="url(#dl-clip)">
        {shown.map((d) => render(d, d.id === selected))}
        {creating && creating.kind !== 'pattern' && render(creating, false, true)}
        {previewPattern}
      </g>
    </svg>
  )
}
