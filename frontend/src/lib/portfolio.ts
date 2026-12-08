// Maths helpers for the Exit Strategy, MPT and Portfolio tool pages. Pure functions, no React.
import type { Point } from '../api'
import { DAY, sma, valueAt } from './series'

/* ------------------------------------------------------------------ */
/* Generic                                                              */
/* ------------------------------------------------------------------ */

/** Small, fast seeded PRNG (mulberry32) so random portfolios are reproducible. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Linear-interpolated quantile of an unsorted array (q in 0..1). */
export function quantile(values: number[], q: number): number {
  const s = [...values].sort((a, b) => a - b)
  if (!s.length) return NaN
  const pos = Math.min(1, Math.max(0, q)) * (s.length - 1)
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  return s[lo] + (s[hi] - s[lo]) * (pos - lo)
}

/* ------------------------------------------------------------------ */
/* Exit strategies                                                      */
/* ------------------------------------------------------------------ */

export type ProfileName = 'conservative' | 'moderate' | 'aggressive' | 'hodler' | 'yolo' | 'sea'
export type ProfileForm = 'constant' | 'linear' | 'exponential'

export const PROFILE_OPTS: { value: ProfileName; label: string; help: string }[] = [
  { value: 'conservative', label: 'Conservative', help: 'Sells in all six bands, starting at the lowest.' },
  { value: 'moderate', label: 'Moderate', help: 'Skips the first band; sells in the top five.' },
  { value: 'aggressive', label: 'Aggressive', help: 'Skips two bands; sells in the top four.' },
  { value: 'hodler', label: 'The Hodler', help: 'Skips three bands; sells in the top three.' },
  { value: 'yolo', label: 'YOLO', help: 'Only sells in the top two bands.' },
  { value: 'sea', label: 'Sea of Tranquility', help: 'Sells everything in the last band (risk 1.0 = your peak price).' },
]

export const FORM_OPTS: { value: ProfileForm; label: string }[] = [
  { value: 'constant', label: 'Constant' },
  { value: 'linear', label: 'Linear' },
  { value: 'exponential', label: 'Exponential' },
]

const SKIP: Record<ProfileName, number> = { conservative: 0, moderate: 1, aggressive: 2, hodler: 3, yolo: 4, sea: 5 }

/**
 * Share of the stack sold in each of `n` bands. Active bands get weights 1 (constant), k (linear) or
 * 2^(k-1) (exponential), normalised to 1. Reproduces ITC's published examples, e.g. Conservative
 * linear = [1..6]/21, Conservative exponential = [1,2,4,8,16,32]/63, Moderate constant = [0,.2,.2,.2,.2,.2].
 */
export function profileWeights(profile: ProfileName, form: ProfileForm, n = 6): number[] {
  const skip = Math.min(SKIP[profile], n - 1)
  const raw = Array.from({ length: n }, (_, i) => {
    if (i < skip) return 0
    const k = i - skip + 1
    return form === 'constant' ? 1 : form === 'linear' ? k : 2 ** (k - 1)
  })
  const sum = raw.reduce((a, b) => a + b, 0)
  return raw.map((w) => w / sum)
}

/** Six evenly spaced risk levels from `start` to 1.0. */
export function bandRisks(start: number, n = 6): number[] {
  return Array.from({ length: n }, (_, i) => +(start + ((1 - start) * i) / (n - 1)).toFixed(4))
}

/**
 * Trend-risk inversion: history of ln(price / 200-week SMA). Trend risk is the percentile of today's
 * reading within that history, so the price at risk r is SMA × exp(quantile_r(history)).
 */
export function trendHistory(price: Point[]): { logExt: number[]; smaNow: number | undefined } {
  const s = sma(price, 1400)
  const logExt: number[] = []
  for (const [t, v] of s) {
    const p = valueAt(price, t)
    if (p && v > 0) logExt.push(Math.log(p / v))
  }
  return { logExt, smaNow: s[s.length - 1]?.[1] }
}

/* ------------------------------------------------------------------ */
/* MPT                                                                  */
/* ------------------------------------------------------------------ */

export interface Aligned {
  dates: number[]
  prices: number[][] // [date][asset]
}

/**
 * Align several price series. Daily: only dates where every asset has a close (so a mix with stocks
 * uses trading days and the weekend crypto move lands in Monday's return). Weekly: a 7-day grid with
 * each asset's last close at or before the grid date.
 */
export function alignPrices(series: Point[][], from: number, to: number, freq: 'daily' | 'weekly'): Aligned {
  if (!series.length || series.some((s) => !s.length)) return { dates: [], prices: [] }
  const start = Math.max(from, ...series.map((s) => s[0][0]))
  const end = Math.min(to, ...series.map((s) => s[s.length - 1][0]))
  const dates: number[] = []
  const prices: number[][] = []
  if (freq === 'daily') {
    const maps = series.map((s) => new Map(s.map(([t, v]) => [t, v])))
    for (const [t] of series[0]) {
      if (t < start || t > end) continue
      const row = maps.map((m) => m.get(t))
      if (row.every((v) => v !== undefined && v > 0)) { dates.push(t); prices.push(row as number[]) }
    }
  } else {
    for (let t = start; t <= end; t += 7 * DAY) {
      const row = series.map((s) => valueAt(s, t))
      if (row.every((v) => v !== undefined && v > 0)) { dates.push(t); prices.push(row as number[]) }
    }
  }
  return { dates, prices }
}

export function returnsOf(prices: number[][]): number[][] {
  const out: number[][] = []
  for (let i = 1; i < prices.length; i++) out.push(prices[i].map((p, j) => p / prices[i - 1][j] - 1))
  return out
}

/** Observations per year actually present in the aligned data (≈365 crypto-only, ≈252 with stocks, 52 weekly). */
export function periodsPerYear(dates: number[]): number {
  if (dates.length < 2) return 252
  const years = (dates[dates.length - 1] - dates[0]) / (365.25 * DAY)
  return (dates.length - 1) / years
}

export interface Moments {
  mu: number[] // mean per-period return
  cov: number[][] // covariance per period
  semi: number[][] // downside semicovariance (returns below 0), per period
}

export function moments(rets: number[][]): Moments {
  const n = rets[0]?.length ?? 0
  const T = rets.length
  const mu = new Array(n).fill(0)
  for (const r of rets) for (let j = 0; j < n; j++) mu[j] += r[j] / T
  const cov = Array.from({ length: n }, () => new Array(n).fill(0))
  const semi = Array.from({ length: n }, () => new Array(n).fill(0))
  for (const r of rets) {
    for (let i = 0; i < n; i++) {
      const di = r[i] - mu[i]
      const si = Math.min(r[i], 0)
      for (let j = i; j < n; j++) {
        cov[i][j] += (di * (r[j] - mu[j])) / (T - 1)
        semi[i][j] += (si * Math.min(r[j], 0)) / T
      }
    }
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) { cov[i][j] = cov[j][i]; semi[i][j] = semi[j][i] }
  return { mu, cov, semi }
}

const quad = (w: number[], m: number[][]) => {
  let s = 0
  for (let i = 0; i < w.length; i++) for (let j = 0; j < w.length; j++) s += w[i] * w[j] * m[i][j]
  return s
}

export interface PortfolioStats {
  w: number[]
  ret: number // annualised arithmetic return (fraction)
  vol: number // annualised volatility (fraction)
  sharpe: number
  sortino: number
}

export function stats(w: number[], m: Moments, ppy: number, rf: number): PortfolioStats {
  const ret = w.reduce((a, wi, i) => a + wi * m.mu[i], 0) * ppy
  const vol = Math.sqrt(Math.max(quad(w, m.cov), 0) * ppy)
  const down = Math.sqrt(Math.max(quad(w, m.semi), 0) * ppy)
  return { w, ret, vol, sharpe: vol > 0 ? (ret - rf) / vol : 0, sortino: down > 0 ? (ret - rf) / down : 0 }
}

/** Clip weights to caps, redistributing the excess over uncapped assets. Returns null if caps sum < 1. */
export function applyCaps(w: number[], caps: number[]): number[] | null {
  if (caps.reduce((a, b) => a + b, 0) < 1 - 1e-9) return null
  const out = [...w]
  for (let iter = 0; iter < 50; iter++) {
    let excess = 0
    let freeSum = 0
    for (let i = 0; i < out.length; i++) {
      if (out[i] > caps[i]) { excess += out[i] - caps[i]; out[i] = caps[i] }
      else if (out[i] < caps[i]) freeSum += out[i]
    }
    if (excess < 1e-12) break
    if (freeSum <= 0) {
      // spread evenly over assets with headroom
      const free = out.map((v, i) => (v < caps[i] ? i : -1)).filter((i) => i >= 0)
      for (const i of free) out[i] += excess / free.length
    } else {
      for (let i = 0; i < out.length; i++) if (out[i] < caps[i]) out[i] += (excess * out[i]) / freeSum
    }
  }
  return out
}

/**
 * Random long-only portfolios. Mixes flat Dirichlet draws with more concentrated ones (exponent 2–4)
 * so the cloud reaches the corners and the efficient frontier is well covered.
 */
export function randomPortfolios(n: number, count: number, caps: number[], m: Moments, ppy: number, rf: number, seed = 42): PortfolioStats[] {
  const rng = mulberry32(seed)
  const out: PortfolioStats[] = []
  const powers = [1, 1, 2, 4]
  // Always include the pure single-asset portfolios (if caps allow) and equal weight.
  const seeds: number[][] = [new Array(n).fill(1 / n)]
  for (let i = 0; i < n; i++) seeds.push(Array.from({ length: n }, (_, j) => (j === i ? 1 : 0)))
  for (const s of seeds) {
    const w = applyCaps(s, caps)
    if (w) out.push(stats(w, m, ppy, rf))
  }
  while (out.length < count) {
    const k = powers[Math.floor(rng() * powers.length)]
    const raw = Array.from({ length: n }, () => (-Math.log(1 - rng())) ** k)
    const sum = raw.reduce((a, b) => a + b, 0)
    const w = applyCaps(raw.map((v) => v / sum), caps)
    if (!w) break
    out.push(stats(w, m, ppy, rf))
  }
  return out
}

/** Upper envelope of the (vol, return) cloud from the minimum-volatility point outwards. */
export function efficientFrontier(ps: PortfolioStats[], bins = 70): [number, number][] {
  if (!ps.length) return []
  const minVol = ps.reduce((a, b) => (b.vol < a.vol ? b : a))
  const maxVol = Math.max(...ps.map((p) => p.vol))
  const width = (maxVol - minVol.vol) / bins || 1
  const best: (PortfolioStats | undefined)[] = new Array(bins + 1).fill(undefined)
  for (const p of ps) {
    const b = Math.min(bins, Math.floor((p.vol - minVol.vol) / width))
    if (!best[b] || p.ret > best[b]!.ret) best[b] = p
  }
  const out: [number, number][] = [[minVol.vol, minVol.ret]]
  let top = minVol.ret
  for (const p of best) {
    if (p && p.ret > top) { out.push([p.vol, p.ret]); top = p.ret }
  }
  return out
}

export type Rebalance = 'none' | 'monthly' | 'quarterly'

/** Equity curve (start = 100) for fixed target weights over aligned prices, with rebalancing and fees (bps of turnover). */
export function backtest(a: Aligned, w: number[], rebalance: Rebalance, feeBps: number): Point[] {
  if (!a.dates.length) return []
  const fee = feeBps / 10_000
  let value = 100 * (1 - fee) // initial purchase = turnover of 1
  let units = w.map((wi, j) => (value * wi) / a.prices[0][j])
  const out: Point[] = [[a.dates[0], value]]
  const period = (t: number) => {
    const d = new Date(t)
    return rebalance === 'monthly' ? d.getUTCFullYear() * 12 + d.getUTCMonth() : d.getUTCFullYear() * 4 + Math.floor(d.getUTCMonth() / 3)
  }
  let cur = period(a.dates[0])
  for (let i = 1; i < a.dates.length; i++) {
    const p = a.prices[i]
    const vals = units.map((u, j) => u * p[j])
    value = vals.reduce((s, v) => s + v, 0)
    if (rebalance !== 'none') {
      const per = period(a.dates[i])
      if (per !== cur) {
        cur = per
        const turnover = vals.reduce((s, v, j) => s + Math.abs(value * w[j] - v), 0)
        value -= turnover * fee
        units = w.map((wi, j) => (value * wi) / p[j])
      }
    }
    out.push([a.dates[i], value])
  }
  return out
}

export function curveStats(curve: Point[], ppy: number) {
  if (curve.length < 2) return { total: NaN, vol: NaN, maxDd: NaN }
  const rets: number[] = []
  let peak = curve[0][1]
  let maxDd = 0
  for (let i = 1; i < curve.length; i++) {
    rets.push(curve[i][1] / curve[i - 1][1] - 1)
    peak = Math.max(peak, curve[i][1])
    maxDd = Math.min(maxDd, curve[i][1] / peak - 1)
  }
  const m = rets.reduce((a, b) => a + b, 0) / rets.length
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, rets.length - 1))
  return { total: curve[curve.length - 1][1] / curve[0][1] - 1, vol: sd * Math.sqrt(ppy), maxDd }
}
