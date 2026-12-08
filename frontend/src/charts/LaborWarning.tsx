import { useMemo, useState } from 'react'
import type { Point } from '../api'
import { ChartCard } from '../components/ChartCard'
import { Toggle } from '../components/controls'
import { EChart } from '../components/EChart'
import { axisCommon, baseOption, lineSeries, valueAxis } from '../lib/chartKit'
import { C } from '../lib/colors'
import { fmtDate, fmtNum } from '../lib/format'
import { clip, flagSpans, last } from '../lib/series'
import { useSeries } from '../lib/useSeries'

/* Labour-market early warning: six labour signals scored as progress towards the level that, historically,
   came before unemployment went non-linear. Computed in backend/app/compute.py (compute_labor_warning). */

const SIGNALS = [
  { key: 'claims', name: 'Initial jobless claims', rule: '+15% above 12-month low', color: '#f5a524' },
  { key: 'continuing', name: 'Continuing claims', rule: '+15% above 12-month low', color: '#ff7a45' },
  { key: 'insured', name: 'Insured unemployment rate', rule: '+0.3pp above 12-month low', color: '#e05d9b' },
  { key: 'unemployment', name: 'Unemployment rate (3-mo avg)', rule: '+0.3pp above 12-month low', color: '#f0505a' },
  { key: 'temp_help', name: 'Temporary help jobs', rule: '−3% below 12-month high', color: '#a77bf3' },
  { key: 'perm_losers', name: 'Permanent job losers', rule: '+20% above 12-month low', color: '#14b8a6' },
]
const WARN = 0.6
const BREAK = 0.5
const MONTH = 30.44 * 86_400_000
const addM = (t: number, m: number) => { const d = new Date(t); d.setUTCMonth(d.getUTCMonth() + m); return d.getTime() }
const mDiff = (a: number, b: number) => Math.round((b - a) / MONTH)
const ym = (t: number) => fmtDate(t).slice(0, 7)

/** First month of each run where `ok` holds, after at least `quiet` months without it. */
function episodes(pts: Point[], ok: (v: number) => boolean, quiet = 12): number[] {
  const out: number[] = []
  let lastOn: number | undefined
  for (const [t, v] of pts) {
    if (!ok(v)) continue
    if (lastOn === undefined || t - lastOn > quiet * MONTH) out.push(t)
    lastOn = t
  }
  return out
}
const between = (pts: Point[], a: number, b: number) => pts.filter(([t]) => t >= a && t <= b)
const priceAt = (pts: Point[], t: number) => { let v: number | undefined; for (const p of pts) { if (p[0] > t) break; v = p[1] } return v }

interface Episode { brk: number; urLow?: number; warn?: number; peak: number; low: number; lead?: number; ahead?: number; full: number; peakVsWarn?: number }

export function LaborWarning() {
  const [from, setFrom] = useState('1968')
  const ids = ['macro.labor_warning', 'macro.ur_gap', 'fred.UNRATE', 'spx.price', 'fred.USREC', ...SIGNALS.map((s) => `macro.labor_warning.${s.key}`)]
  const { data, error, loading } = useSeries(ids)

  const hist = useMemo(() => {
    if (!data) return null
    const score = data['macro.labor_warning']?.data ?? []
    const gap = data['macro.ur_gap']?.data ?? []
    const ur = data['fred.UNRATE']?.data ?? []
    const spx = data['spx.price']?.data ?? []
    const breaks = episodes(gap, (v) => v >= BREAK)
    const warns = episodes(score, (v) => v >= WARN)
    const eps: Episode[] = breaks.filter((b) => b >= Date.UTC(1970, 0, 1)).map((brk) => {
      const urWin = between(ur, addM(brk, -30), brk)
      const urLow = urWin.length ? urWin.reduce((a, b) => (b[1] < a[1] ? b : a))[0] : undefined
      const sWin = between(spx, addM(brk, -30), addM(brk, 6))
      const pk = sWin.reduce((a, b) => (b[1] > a[1] ? b : a))
      const after = between(spx, pk[0], addM(pk[0], 36))
      const lo = after.reduce((a, b) => (b[1] < a[1] ? b : a))
      const warn = warns.find((w) => w >= addM(brk, -24) && w <= addM(brk, 2))
      const pxWarn = warn !== undefined ? priceAt(spx, addM(warn, 1) - 1) : undefined
      return {
        brk, urLow, warn, peak: pk[0], low: lo[0], full: lo[1] / pk[1] - 1,
        lead: warn !== undefined ? mDiff(warn, brk) : undefined,
        peakVsWarn: warn !== undefined ? mDiff(warn, pk[0]) : undefined,
        ahead: warn !== undefined && pxWarn ? (warn < lo[0] ? lo[1] / pxWarn - 1 : 0) : undefined,
      }
    })
    const falseAlarms = warns.filter((w) => !breaks.some((b) => b >= addM(w, -6) && b <= addM(w, 24)) && w < addM(last(score)?.[0] ?? 0, -24))
    return { breaks, warns, eps, falseAlarms }
  }, [data])

  const option = useMemo(() => {
    if (!data || !hist) return null
    const start = Date.UTC(Number(from), 0, 1)
    const score = data['macro.labor_warning']?.data ?? []
    const opt = baseOption({})
    const grids = [{ top: 40, height: 230 }, { top: 300, height: 170 }, { top: 500, height: 120 }]
    opt.grid = grids.map((g) => ({ left: 72, right: 40, ...g }))
    opt.xAxis = grids.map((_, i) => ({ type: 'time', gridIndex: i, min: start, ...axisCommon, splitLine: { show: false }, axisLabel: { ...axisCommon.axisLabel, show: i === grids.length - 1 } }))
    opt.yAxis = [
      { ...valueAxis({ name: 'S&P 500 (log)', log: true }, 0), gridIndex: 0, nameGap: 50, splitLine: { lineStyle: { color: '#16171a' } } },
      { ...valueAxis({ name: 'Early warning (0–1)' }, 0), gridIndex: 1, min: 0, max: 1, nameGap: 50, splitLine: { lineStyle: { color: '#16171a' } } },
      { ...valueAxis({ name: 'Unemployment %' }, 0), gridIndex: 2, nameGap: 50, splitLine: { lineStyle: { color: '#16171a' } } },
    ]
    const rec = flagSpans(data['fred.USREC']?.data ?? []).filter(([, b]) => b >= start)
    // Warning periods: months the score sat at or above the threshold.
    const warnSpans: [number, number][] = []
    for (const [t, v] of score) {
      if (v < WARN) continue
      const end = addM(t, 1)
      const lastSpan = warnSpans[warnSpans.length - 1]
      if (lastSpan && t - lastSpan[1] < MONTH * 1.5) lastSpan[1] = end
      else warnSpans.push([t, end])
    }
    const breakLines = hist.breaks.filter((b) => b >= start).map((b) => ({ xAxis: b }))
    const breakMark = { silent: true, symbol: 'none', label: { show: false }, lineStyle: { color: C.red, type: 'dashed', width: 1, opacity: 0.9 }, emphasis: { disabled: true }, data: breakLines }
    const area = (spans: [number, number][], color: string) => spans.map(([a, b]) => [{ xAxis: a, itemStyle: { color } }, { xAxis: b }])
    const spx = lineSeries({ name: 'S&P 500', data: clip(data['spx.price']?.data ?? [], start), color: '#e6e7ea', width: 1.1 }, 0)
    spx.markArea = { silent: true, data: [...area(rec, 'rgba(140,140,150,0.13)'), ...area(warnSpans, 'rgba(245,165,36,0.16)')] }
    spx.markLine = breakMark
    const sc = lineSeries({ name: 'Early warning score', data: clip(score, start), color: C.orange, width: 1.8, area: true }, 1)
    sc.xAxisIndex = 1; sc.yAxisIndex = 1
    sc.markLine = { silent: true, symbol: 'none', data: [{ yAxis: WARN, lineStyle: { color: C.red, type: 'dashed' }, label: { formatter: 'warning 0.6', color: C.red, fontSize: 10 } }] }
    sc.markArea = { silent: true, data: area(rec, 'rgba(140,140,150,0.13)') }
    const comps = SIGNALS.map((s, i) => {
      const x = lineSeries({ name: s.name, data: clip((data[`macro.labor_warning.${s.key}`]?.data ?? []).map(([t, v]) => [t, Math.max(0, Math.min(1, v))] as Point), start), color: s.color, width: 1 }, i + 2)
      x.xAxisIndex = 1; x.yAxisIndex = 1
      return x
    })
    const u = lineSeries({ name: 'Unemployment rate', data: clip(data['fred.UNRATE']?.data ?? [], start), color: C.red, width: 1.3 }, 9)
    u.xAxisIndex = 2; u.yAxisIndex = 2
    u.markArea = { silent: true, data: area(rec, 'rgba(140,140,150,0.13)') }
    u.markLine = breakMark
    opt.series = [spx, sc, ...comps, u]
    opt.dataZoom = opt.dataZoom.map((z: Record<string, unknown>) => ({ ...z, xAxisIndex: [0, 1, 2] }))
    opt.axisPointer = { link: [{ xAxisIndex: 'all' }] }
    opt.legend.data = opt.series.map((s: { name: string }) => s.name)
    opt.legend.selected = Object.fromEntries(SIGNALS.map((s) => [s.name, false]))
    return opt
  }, [data, hist, from])

  const lp = data ? last(data['macro.labor_warning']?.data ?? []) : undefined
  const status = lp ? (lp[1] >= WARN ? 'WARNING' : lp[1] >= 0.35 ? 'Building' : 'Calm') : undefined
  const caught = hist?.eps.filter((e) => e.warn !== undefined).length ?? 0
  const big = hist?.eps.filter((e) => e.full <= -0.25 && e.ahead !== undefined) ?? []

  return (
    <ChartCard
      title="Labor Market Early Warning"
      subtitle={lp ? `${ym(lp[0])}: score ${lp[1].toFixed(2)} (${status}) · warning at ${WARN} · orange shading = warning periods · red dashes = unemployment went non-linear` : undefined}
      loading={loading} error={error}
      controls={<Toggle label="From" value={from} options={[{ value: '1968', label: '1968' }, { value: '1990', label: '1990' }, { value: '2005', label: '2005' }]} onChange={setFrom} />}
      description={<>
        <p>Cowen's point is that recessions, and the big stock-market falls that come with them, arrive when the labour market cracks and <b>unemployment goes non-linear</b>. Here that means the 3-month average unemployment rate rising 0.5pp above its 12-month low (the Sahm rule), marked by red dashes.</p>
        <p>The score averages six labour signals. Each one is scored by how far it has moved towards the level that, in the past, came <i>before</i> that break: 0 = no movement, 1 = fired. Claims and temp-help jobs move first because firms cut overtime, temps and hiring before they lay off permanent staff. The unemployment rate itself only moves later.</p>
        <p>Back-tested on revised FRED data from 1968: a score of {WARN} or more came before {caught} of {hist?.eps.length ?? 0} breaks{hist ? `, with ${hist.falseAlarms.length === 0 ? 'no false alarms' : `${hist.falseAlarms.length} false alarm(s)`}` : ''}. Revised data flatters any back-test a little, because real-time readings get revised.</p>
      </>}
      usage={<>
        The stock market usually peaks <b>around the unemployment low</b>, before the labour data turns. So the score won't call the exact top. What it has done is warn before the worst part: in the big recession bears{big.length ? ` (${big.map((e) => new Date(e.brk).getUTCFullYear()).join(', ')})` : ''} the S&P still had {big.length ? `${Math.round(Math.min(...big.map((e) => -(e.ahead ?? 0))) * 100)}–${Math.round(Math.max(...big.map((e) => -(e.ahead ?? 0))) * 100)}%` : 'much'} of its fall ahead when the warning fired. Not every warning meant a crash: 1990, 2020 and 2024 saw small or no falls. Use it with the recession, credit-spread and yield-curve charts, not on its own.
      </>}
    >
      {option && <EChart option={option} height={720} />}
      {data && hist && (
        <div className="lw-tables">
          <div>
            <h4>Signals now</h4>
            <table className="table">
              <thead><tr><th>Signal</th><th>Fires at</th><th style={{ width: '38%' }}>Progress</th></tr></thead>
              <tbody>
                {SIGNALS.map((s) => {
                  const p = last(data[`macro.labor_warning.${s.key}`]?.data ?? [])
                  const v = p ? Math.max(0, p[1]) : undefined
                  return (
                    <tr key={s.key}>
                      <td><span className="lw-dot" style={{ background: s.color }} />{s.name}</td>
                      <td className="muted">{s.rule}</td>
                      <td>
                        <div className="riskbar"><div style={{ width: `${Math.min(1, v ?? 0) * 100}%`, background: (v ?? 0) >= 1 ? C.red : (v ?? 0) >= 0.5 ? C.orange : '#3b8eea' }} />
                          <span>{v === undefined ? '—' : v >= 1 ? 'FIRED' : `${Math.round(v * 100)}%`}{p ? ` · ${ym(p[0])}` : ''}</span></div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div>
            <h4>Every time unemployment went non-linear</h4>
            <table className="table">
              <thead><tr><th>Break</th><th>Unemp. low</th><th>S&amp;P peak</th><th>Warning</th><th>Lead</th><th>S&amp;P fall after warning</th><th>Full fall</th></tr></thead>
              <tbody>
                {hist.eps.map((e) => (
                  <tr key={e.brk}>
                    <td>{ym(e.brk)}</td>
                    <td>{e.urLow ? ym(e.urLow) : '—'}</td>
                    <td>{ym(e.peak)}</td>
                    <td>{e.warn !== undefined ? ym(e.warn) : 'missed'}</td>
                    <td>{e.lead !== undefined ? `${e.lead} mo` : '—'}</td>
                    <td className={(e.ahead ?? 0) < 0 ? 'down' : 'up'}>{e.ahead !== undefined ? `${e.ahead >= 0 ? '+' : ''}${fmtNum(e.ahead * 100, 2)}%` : '—'}</td>
                    <td className="down">{fmtNum(e.full * 100, 2)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="muted small">Break = 3-month average unemployment 0.5pp above its 12-month low. S&amp;P peak = highest close from 30 months before to 6 after; fall = to the lowest close within 3 years. "Fall after warning" = from the end of the warning month to that low.</p>
          </div>
        </div>
      )}
    </ChartCard>
  )
}
