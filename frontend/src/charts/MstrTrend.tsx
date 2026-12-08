import { useEffect, useMemo, useState } from 'react'
import { ChartCard } from '../components/ChartCard'
import { EChart } from '../components/EChart'
import { baseOption, buildTimeOption } from '../lib/chartKit'
import { C } from '../lib/colors'
import { useBtcLevels } from './MstrKeyLevels'

/* eslint-disable @typescript-eslint/no-explicit-any */

/* Where MSTR has typically traded for a given BTC price: a trendline fitted to MSTR vs BTC in log space
   (MSTR = e^a × BTC^b) with ±1 and ±2 standard-deviation bands. Maths: app/mstr/model.py loglog_fit. */

const DAY = 86_400_000
const usd = (v: number | null | undefined, d = 2) => (v == null ? 'n/a' : `$${v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}`)
const isoAgo = (days: number) => new Date(Date.now() - days * DAY).toISOString().slice(0, 10)
const PERIODS = [
  { label: 'Since first BTC buy (Aug 2020)', start: '2020-08-11' },
  { label: 'Since 2023', start: '2023-01-01' },
  { label: 'Last 2 years', start: isoAgo(730) },
  { label: 'Last 1 year', start: isoAgo(365) },
]
const BAND_NAMES = ['Very cheap (−2σ)', 'Cheap (−1σ)', 'Typical (trend)', 'Rich (+1σ)', 'Very rich (+2σ)']
const BAND_COLORS = ['#3ddc84', '#9fd356', '#e8e8ea', '#f5a524', '#f0505a']
const YEAR_COLORS = ['#5b6170', '#3b8eea', '#36c5d6', '#a77bf3', '#d36bd8', '#f5a524', '#ff7ab6']

function zWord(z: number | null | undefined): string {
  if (z == null) return 'n/a'
  if (z <= -2) return 'very cheap vs its usual relationship with BTC'
  if (z <= -1) return 'cheap vs its usual relationship with BTC'
  if (z < 1) return 'within its usual range vs BTC'
  if (z < 2) return 'rich vs its usual relationship with BTC'
  return 'very rich vs its usual relationship with BTC'
}

export function MstrTrend({ btcNow }: { btcNow: number | null }) {
  const [start, setStart] = useState(PERIODS[0].start)
  const [t, setT] = useState<any>(null)
  const [err, setErr] = useState<string | null>(null)
  const levels = useBtcLevels(btcNow)

  useEffect(() => {
    let alive = true
    setErr(null)
    fetch(`/api/mstr/trend?start=${start}&levels=${levels.map((l) => Math.round(l.btc)).join(',')}`)
      .then((r) => r.json()).then((j) => { if (alive) { setT(j); if (j.error) setErr(j.error) } })
      .catch((e) => alive && setErr(String(e)))
    return () => { alive = false }
  }, [start, levels])

  const fit = t?.fit
  const scatter = useMemo(() => {
    if (!fit || !t?.scatter?.length) return null
    const opt: any = baseOption({ zoom: false, legend: true, xType: 'value' })
    const xs = t.scatter.map((p: number[]) => p[0])
    const lo = Math.min(...xs, ...levels.map((l) => l.btc)) * 0.85, hi = Math.max(...xs) * 1.1
    opt.xAxis = { type: 'log', min: lo, max: hi,
      axisLabel: { color: C.muted, formatter: (v: number) => (v >= 1000 ? `$${(v / 1000).toFixed(0)}k` : `$${v}`) }, splitLine: { show: false } }
    opt.yAxis = { type: 'log', axisLabel: { color: C.muted }, splitLine: { lineStyle: { color: '#1d1f24' } } }
    opt.tooltip = { trigger: 'item', formatter: (p: any) => p.seriesType === 'scatter'
      ? `${p.data[2] ? new Date(p.data[2]).toISOString().slice(0, 10) + '<br/>' : ''}BTC ${usd(p.data[0], 0)}<br/>MSTR ${usd(p.data[1])}`
      : `${p.seriesName}<br/>BTC ${usd(p.data[0], 0)} → MSTR ${usd(p.data[1])}` }
    const years = [...new Set(t.scatter.map((p: number[]) => new Date(p[2]).getUTCFullYear()))] as number[]
    const series: any[] = years.map((y, i) => ({
      type: 'scatter', name: String(y), symbolSize: 5, itemStyle: { color: YEAR_COLORS[i % YEAR_COLORS.length], opacity: 0.85 },
      data: t.scatter.filter((p: number[]) => new Date(p[2]).getUTCFullYear() === y),
    }))
    const grid: number[] = []
    for (let i = 0; i <= 60; i++) grid.push(lo * Math.pow(hi / lo, i / 60))
    const pred = (p: number, k: number) => Math.exp(fit.a + fit.b * Math.log(p) + k * fit.sd)
    t.sds.forEach((k: number, j: number) => series.push({
      type: 'line', name: BAND_NAMES[j], showSymbol: false, silent: true,
      lineStyle: { color: BAND_COLORS[j], width: k === 0 ? 2 : 1.2, type: k === 0 ? 'solid' : Math.abs(k) === 2 ? 'dotted' : 'dashed' },
      itemStyle: { color: BAND_COLORS[j] }, data: grid.map((p) => [p, pred(p, k)]),
    }))
    if (t.live?.btc && t.live?.mstr) series.push({ type: 'scatter', name: 'Now', symbol: 'diamond', symbolSize: 14, z: 10,
      itemStyle: { color: '#fff', borderColor: '#000', borderWidth: 1 }, data: [[t.live.btc, t.live.mstr, 0]] })
    series[series.length - 1].markLine = { silent: true, symbol: 'none', data: levels.filter((l) => l.name !== 'Today').map((l) => ({
      xAxis: l.btc, lineStyle: { color: '#55575d', type: 'dashed' }, label: { formatter: l.name, color: C.muted, fontSize: 10, rotate: 90, position: 'insideStartTop' } })) }
    opt.series = series
    opt.legend.data = [...years.map(String), ...BAND_NAMES, 'Now']
    return opt
  }, [t, fit, levels])

  const timeOpt = useMemo(() => {
    if (!t?.history?.length) return null
    const h: any[] = t.history
    const col = (i: number) => h.map((r) => [r[0], r[i]] as [number, number])
    return buildTimeOption({
      lines: [
        { name: 'MSTR price', data: col(1), color: C.blue, width: 1.5, src: 'mstr.price' },
        ...t.sds.map((k: number, j: number) => ({ name: BAND_NAMES[j], data: col(3 + j), color: BAND_COLORS[j], width: k === 0 ? 1.6 : 1, dashed: k !== 0 })),
      ],
      axes: [{ name: 'USD (log)', log: true }],
    })
  }, [t])

  const zOpt = useMemo(() => {
    if (!t?.history?.length || !fit) return null
    const z = t.history.map((r: number[]) => [r[0], (Math.log(r[1]) - Math.log(r[5])) / fit.sd] as [number, number])
    return buildTimeOption({
      lines: [{ name: 'MSTR vs trend (σ)', data: z, color: C.blue, width: 1.3, area: true }],
      axes: [{ name: 'standard deviations from trend' }],
      hLines: [{ y: 2, label: 'very rich', color: '#f0505a' }, { y: 1, label: 'rich', color: '#f5a524' }, { y: 0, color: '#8b8d93' },
        { y: -1, label: 'cheap', color: '#9fd356' }, { y: -2, label: 'very cheap', color: '#3ddc84' }],
    })
  }, [t, fit])

  const live = t?.live
  const subtitle = fit && live?.z != null
    ? `Typical MSTR at today's BTC (${usd(live.btc, 0)}): ${usd(live.trend)} · actual ${usd(live.mstr)} = ${live.z > 0 ? '+' : ''}${live.z.toFixed(2)}σ, ${zWord(live.z)}`
    : undefined
  const periodCtl = (
    <div className="field"><span className="field-label">Fit the trend over</span>
      <div className="presets">{PERIODS.map((p) => (
        <button key={p.label} className={start === p.start ? 'on' : ''} onClick={() => setStart(p.start)}>{p.label}</button>
      ))}</div>
    </div>
  )
  const fitTxt = fit ? `MSTR ≈ ${Math.exp(fit.a).toExponential(2)} × BTC^${fit.b.toFixed(2)}; it explains ${(fit.r2 * 100).toFixed(0)}% of MSTR's moves (log scale) over ${fit.n} trading days. A 1σ band is ×${Math.exp(fit.sd).toFixed(2)} either side of the trend.` : ''

  return (
    <>
      <div className="panel">
        <div className="tool-section" style={{ fontSize: 15 }}>Where MSTR typically trades for a given BTC price</div>
        <p className="tool-note" style={{ maxWidth: 980 }}>
          This fits a trendline through every daily close of MSTR against BTC. It shows the price MSTR has <b>usually</b> traded at for each BTC price, and how far it normally strays either side.
          {fit && <> Over this period MSTR has moved about <b>{fit.b.toFixed(1)}% for every 1% BTC move</b>, and stays within ×{Math.exp(fit.sd).toFixed(2)} of the line about two-thirds of the time.</>}
          {' '}It's a guide from history, not a forecast: the relationship drifts as Strategy issues shares, borrows and buys BTC, so compare different fit periods.
        </p>
        <div className="tool-caps">{periodCtl}</div>
        {err && <div className="tool-warn">⚠ {err}</div>}
        {fit && t?.levels?.length > 0 && (
          <table className="tool-table" style={{ margin: '6px 10px 8px' }}>
            <thead><tr><th>If BTC hits…</th><th className="num">BTC price</th>
              {BAND_NAMES.map((n, j) => <th key={n} className="num" style={{ color: BAND_COLORS[j] }}>{n}</th>)}</tr></thead>
            <tbody>{levels.map((l, i) => {
              const row = t.levels.find((r: any) => Math.round(r.btc) === Math.round(l.btc)) ?? t.levels[i]
              return (
                <tr key={l.name} className={l.name === 'Today' ? 'current' : ''}>
                  <td title={l.note}><b>{l.name}</b></td><td className="num">{usd(l.btc, 0)}</td>
                  {(row?.prices ?? []).map((p: number | null, j: number) => <td key={j} className="num" style={j === 2 ? { fontWeight: 600 } : undefined}>{usd(p)}</td>)}
                </tr>
              )
            })}</tbody>
          </table>
        )}
        <p className="tool-note">{fitTxt} MSTR today: {usd(live?.mstr)}.</p>
      </div>

      <ChartCard title="MSTR vs BTC: the typical relationship (x = BTC price, y = MSTR price, both log)" loading={!t && !err} error={null} controls={periodCtl}
        subtitle={subtitle}
        description={<p>Each dot is one week's closing BTC and MSTR price, coloured by year. The white line is the trend; dashed lines are ±1σ and dotted ±2σ. The diamond is now; vertical lines mark the key BTC levels. {fitTxt}</p>}
        usage="Read up from a BTC level to the bands: the white line is where MSTR has typically traded for that BTC price, the dashed lines the normal range. Dots far below the line were cheap relative to BTC (often in bear markets); far above, rich (often near tops).">
        {scatter && <EChart option={scatter} height={480} />}
      </ChartCard>

      <ChartCard title="MSTR price vs its BTC trend over time" loading={!t && !err} error={null} controls={periodCtl}
        subtitle={subtitle}
        description={<p>The bands are the trend value for each day's BTC price, so they move with BTC. MSTR above the white line = richer than usual for that BTC price; below = cheaper. The fit uses the whole period, so this describes the past rather than signals that were knowable at the time.</p>}>
        {timeOpt && <EChart option={timeOpt} height={400} />}
      </ChartCard>

      <ChartCard title="How cheap or rich MSTR is vs its BTC trend (σ)" loading={!t && !err} error={null} controls={periodCtl}
        subtitle={live?.z != null ? `Now ${live.z > 0 ? '+' : ''}${live.z.toFixed(2)}σ: ${zWord(live.z)}` : undefined}
        description={<p>(ln MSTR − ln trend) ÷ σ. 0 = exactly on trend; −1/+1 = the edge of the normal range; beyond ±2 has been rare.</p>}
        usage="Look at direction as well as level: a reading rising from −2 toward 0 means MSTR is recovering relative to BTC; falling from +2 means the premium is unwinding.">
        {zOpt && <EChart option={zOpt} height={300} />}
      </ChartCard>
    </>
  )
}
