// Pure time-series helpers. Points are [epoch ms UTC, value], sorted ascending.
import type { Point } from '../api'

export const DAY = 86_400_000

export function last(points: Point[]): Point | undefined {
  return points[points.length - 1]
}

/** Value of `points` at or before time t (binary search). */
export function valueAt(points: Point[], t: number): number | undefined {
  let lo = 0
  let hi = points.length - 1
  if (hi < 0 || points[0][0] > t) return undefined
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (points[mid][0] <= t) lo = mid
    else hi = mid - 1
  }
  return points[lo][1]
}

/** Divide a by b on a's dates, forward-filling b (handles 7-day crypto vs 5-day markets). */
export function divide(a: Point[], b: Point[]): Point[] {
  const out: Point[] = []
  let j = 0
  let bv: number | undefined
  for (const [t, v] of a) {
    while (j < b.length && b[j][0] <= t) bv = b[j++][1]
    if (bv !== undefined && bv !== 0) out.push([t, v / bv])
  }
  return out
}

/** Simple moving average over a calendar window of `days` (needs >= 60% coverage). */
export function sma(points: Point[], days: number): Point[] {
  const out: Point[] = []
  const span = days * DAY
  let i0 = 0
  let sum = 0
  for (let i = 0; i < points.length; i++) {
    sum += points[i][1]
    while (points[i0][0] <= points[i][0] - span) sum -= points[i0++][1]
    const n = i - i0 + 1
    if (points[i][0] - points[0][0] >= span * 0.98) out.push([points[i][0], sum / n])
  }
  return out
}

/** EMA with span measured in observations. */
export function ema(points: Point[], span: number): Point[] {
  const a = 2 / (span + 1)
  const out: Point[] = []
  let e: number | undefined
  points.forEach(([t, v], i) => {
    e = e === undefined ? v : a * v + (1 - a) * e
    if (i >= span) out.push([t, e])
  })
  return out
}

export const MA_OPTIONS = [
  { value: 'none', label: 'None' },
  { value: 'sma7', label: '7D SMA' },
  { value: 'sma30', label: '30D SMA' },
  { value: 'sma90', label: '90D SMA' },
  { value: 'sma140', label: '20W SMA' },
  { value: 'sma350', label: '50W SMA' },
  { value: 'sma1400', label: '200W SMA' },
]

export function applyMa(points: Point[], ma: string): Point[] {
  if (ma === 'none' || !ma) return points
  const days = Number(ma.replace('sma', ''))
  return sma(points, days)
}

export function clip(points: Point[], from?: number, to?: number): Point[] {
  return points.filter(([t]) => (from === undefined || t >= from) && (to === undefined || t <= to))
}

export const year = (t: number) => new Date(t).getUTCFullYear()
export const dayOfYear = (t: number) => {
  const d = new Date(t)
  return Math.floor((t - Date.UTC(d.getUTCFullYear(), 0, 1)) / DAY)
}

/** Split into calendar years; each year's values divided by the first value of that year (YTD ROI).
 *  A year whose data starts after mid-January (e.g. BTC's 2010 starting in July) is skipped. */
export function ytdByYear(points: Point[]): Map<number, [number, number][]> {
  const out = new Map<number, [number, number][]>()
  let cur = -1
  let base = 0
  let skip = false
  let prev: Point | undefined
  for (const [t, v] of points) {
    const y = year(t)
    if (y !== cur) {
      cur = y
      // Base = the price as of 1 January: that day's close for 24/7 markets, else the prior year's last close
      // (how Cowen quotes S&P/DXY YTD returns).
      base = dayOfYear(t) > 0 && prev && t - prev[0] <= 7 * DAY ? prev[1] : v
      skip = dayOfYear(t) > 14
      if (!skip) out.set(y, [])
    }
    if (!skip) out.get(y)!.push([dayOfYear(t), v / base])
    prev = [t, v]
  }
  return out
}

/** Event study: value / value-at-event for `horizonDays` after each event date. */
export function afterEvent(points: Point[], eventT: number, horizonDays: number): [number, number][] | null {
  const base = valueAt(points, eventT)
  if (base === undefined || points[0][0] > eventT + 5 * DAY) return null
  const out: [number, number][] = []
  for (const [t, v] of points) {
    if (t < eventT) continue
    const d = Math.round((t - eventT) / DAY)
    if (d > horizonDays) break
    out.push([d, v / base])
  }
  return out.length ? out : null
}

/** Mean and mean ± k·std per day-index across several [day, value] paths (computed in log space when log=true). */
export function bandStats(paths: [number, number][][], log: boolean, maxDay: number, k = 1) {
  const grid: (number | undefined)[][] = paths.map((p) => {
    const g: (number | undefined)[] = new Array(maxDay + 1).fill(undefined)
    let k = 0
    let lastV: number | undefined
    for (let d = 0; d <= maxDay; d++) {
      while (k < p.length && p[k][0] <= d) lastV = p[k++][1]
      if (p.length && d <= p[p.length - 1][0]) g[d] = lastV
    }
    return g
  })
  const mean: [number, number][] = []
  const lower: [number, number][] = []
  const upper: [number, number][] = []
  for (let d = 0; d <= maxDay; d++) {
    const vals = grid.map((g) => g[d]).filter((v): v is number => v !== undefined && v > 0)
    if (vals.length < 1) continue
    const xs = log ? vals.map(Math.log) : vals
    const m = xs.reduce((a, b) => a + b, 0) / xs.length
    const sd = xs.length > 1 ? Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1)) : 0
    const f = log ? Math.exp : (x: number) => x
    mean.push([d, f(m)])
    lower.push([d, f(m - k * sd)])
    upper.push([d, f(m + k * sd)])
  }
  return { mean, lower, upper }
}

/** Recession (or any 0/1 flag) spans -> [[start, end], ...]. */
export function flagSpans(points: Point[]): [number, number][] {
  const spans: [number, number][] = []
  let start: number | null = null
  for (const [t, v] of points) {
    if (v >= 0.5 && start === null) start = t
    if (v < 0.5 && start !== null) {
      spans.push([start, t])
      start = null
    }
  }
  if (start !== null) spans.push([start, points[points.length - 1][0]])
  return spans
}

/** Week index with weeks running Monday–Sunday UTC (1970-01-01 was a Thursday). */
const weekOf = (t: number) => Math.floor((Math.floor(t / DAY) + 3) / 7)

/**
 * Moving average of weekly closes, as TradingView draws it on a weekly chart: the week's close is its last daily
 * close, and each day shows the value with the in-progress week closing at that day's price.
 */
export function weeklyMa(points: Point[], n: number, kind: 'sma' | 'ema' = 'sma'): Point[] {
  const closes: number[] = [] // completed weekly closes, oldest first
  const out: Point[] = []
  let curWeek: number | undefined
  let curClose = 0
  const a = 2 / (n + 1)
  let emaPrev: number | undefined // EMA through the last completed week
  for (const [t, v] of points) {
    const w = weekOf(t)
    if (curWeek !== undefined && w !== curWeek) {
      // Weeks with no data (e.g. monthly history such as long-run gold) carry the last close forward,
      // so a 200-week average always spans 200 calendar weeks rather than 200 data points.
      const gap = Math.min(Math.max(1, w - curWeek), 600)
      for (let g = 0; g < gap; g++) {
        closes.push(curClose)
        if (kind === 'ema') emaPrev = emaPrev === undefined ? curClose : a * curClose + (1 - a) * emaPrev
      }
    }
    curWeek = w
    curClose = v
    if (kind === 'sma') {
      if (closes.length >= n - 1) {
        let s = v
        for (let k = closes.length - (n - 1); k < closes.length; k++) s += closes[k]
        out.push([t, s / n])
      }
    } else if (emaPrev !== undefined && closes.length >= n) {
      out.push([t, a * v + (1 - a) * emaPrev])
    }
  }
  return out
}

/** Running ROI (ITC): price ÷ price `days` calendar days earlier (1.83 = +83%). Starts once a full window exists. */
export function runningRoi(points: Point[], days: number): Point[] {
  const out: Point[] = []
  const span = days * DAY
  let j = 0
  for (const [t, v] of points) {
    const target = t - span
    if (!points.length || points[0][0] > target) continue
    while (j + 1 < points.length && points[j + 1][0] <= target) j++
    const b = points[j][1]
    if (b > 0) out.push([t, v / b])
  }
  return out
}

/** Drawdown from the running all-time high, in % (0 at a new high, −50 = half the peak). */
export function drawdownPct(points: Point[]): Point[] {
  let peak = -Infinity
  return points.map(([t, v]) => {
    peak = Math.max(peak, v)
    return [t, (v / peak - 1) * 100]
  })
}

/** Annualised volatility (%) of daily log returns over a `days` calendar-day window: std × √perYear
 *  (365 for 24/7 crypto, 252 for exchange-traded assets). */
export function rollingVol(points: Point[], days: number, perYear: number): Point[] {
  const r: Point[] = []
  for (let i = 1; i < points.length; i++) {
    const [t, v] = points[i]
    const p = points[i - 1][1]
    if (v > 0 && p > 0) r.push([t, Math.log(v / p)])
  }
  const out: Point[] = []
  const span = days * DAY
  let i0 = 0
  let s = 0
  let s2 = 0
  for (let i = 0; i < r.length; i++) {
    s += r[i][1]
    s2 += r[i][1] ** 2
    while (r[i0][0] <= r[i][0] - span) { s -= r[i0][1]; s2 -= r[i0][1] ** 2; i0++ }
    const n = i - i0 + 1
    if (n > 10 && r[i][0] - r[0][0] >= span * 0.98) {
      const varr = Math.max(0, (s2 - (s * s) / n) / (n - 1))
      out.push([r[i][0], Math.sqrt(varr * perYear) * 100])
    }
  }
  return out
}

/** Simple moving average over the last n observations (bars), e.g. the stock-market "200-day" = 200 trading days. */
export function smaBars(points: Point[], n: number): Point[] {
  const out: Point[] = []
  let sum = 0
  for (let i = 0; i < points.length; i++) {
    sum += points[i][1]
    if (i >= n) sum -= points[i - n][1]
    if (i >= n - 1) out.push([points[i][0], sum / n])
  }
  return out
}
