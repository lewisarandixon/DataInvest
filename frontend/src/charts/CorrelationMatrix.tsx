import { useMemo, useState } from 'react'
import type { Point } from '../api'
import { ChartCard } from '../components/ChartCard'
import { Select, Toggle } from '../components/controls'
import { EChart } from '../components/EChart'
import { assetLabel } from '../lib/assets'
import { buildTimeOption } from '../lib/chartKit'
import { C } from '../lib/colors'
import { fmtDate } from '../lib/format'
import { useSeries } from '../lib/useSeries'

/* Cross-asset correlation: a heat map of weekly-return correlations over a chosen window, plus a rolling correlation
   for any one pair. */

const DAY = 86_400_000
const WEEK = 7 * DAY
const DEFAULT = ['btc', 'eth', 'spx', 'ndx', 'rut', 'gold', 'silver', 'copper', 'wti', 'dxy', 'tlt', 'hyg', 'eem']
const NAMES: Record<string, string> = { 'fred.DCOILWTICO': 'WTI Oil', 'fred.DCOILBRENTEU': 'Brent Oil', 'fred.DHHNGSP': 'Natural Gas' }
const sid = (id: string) => (id.includes('.') ? id : `${id}.price`)
const label = (id: string) => NAMES[id] ?? assetLabel(id)
const WINDOWS = [{ value: '26', label: '6M' }, { value: '52', label: '1Y' }, { value: '156', label: '3Y' }, { value: '260', label: '5Y' }]

/** Weekly log returns on a shared Friday grid (last close on or before each grid date). */
function weekly(p: Point[], grid: number[]): (number | null)[] {
  const out: (number | null)[] = []
  let j = 0, prev: number | null = null
  for (const g of grid) {
    while (j < p.length && p[j][0] <= g) j++
    const v = j > 0 && p[j - 1][0] > g - 10 * DAY ? p[j - 1][1] : null
    out.push(prev !== null && v !== null && prev > 0 && v > 0 ? Math.log(v / prev) : null)
    prev = v
  }
  return out
}

function corr(a: (number | null)[], b: (number | null)[], from: number, to: number): number | null {
  let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0
  for (let i = from; i < to; i++) {
    const x = a[i], y = b[i]
    if (x === null || y === null) continue
    n++; sa += x; sb += y; saa += x * x; sbb += y * y; sab += x * y
  }
  if (n < 12) return null
  const cov = sab - (sa * sb) / n, va = saa - (sa * sa) / n, vb = sbb - (sb * sb) / n
  return va > 0 && vb > 0 ? cov / Math.sqrt(va * vb) : null
}

export function CorrelationMatrix({ ids = DEFAULT }: { ids?: string[] }) {
  const { data, error, loading } = useSeries(useMemo(() => ids.map(sid), [ids]))
  const [win, setWin] = useState('52')
  const [a, setA] = useState('btc')
  const [b, setB] = useState('spx')

  const prep = useMemo(() => {
    if (!data) return null
    const end = Math.max(...ids.map((id) => data[sid(id)]?.data.at(-1)?.[0] ?? 0))
    const endFri = end - ((new Date(end).getUTCDay() + 2) % 7) * DAY // last Friday on or before the end
    const grid: number[] = []
    for (let t = Date.UTC(2010, 0, 1) + ((5 - new Date(Date.UTC(2010, 0, 1)).getUTCDay() + 7) % 7) * DAY; t <= endFri; t += WEEK) grid.push(t)
    const r = Object.fromEntries(ids.map((id) => [id, weekly(data[sid(id)]?.data ?? [], grid)]))
    return { grid, r, end: endFri }
  }, [data, ids])

  const heat = useMemo(() => {
    if (!prep) return null
    const n = Number(win), to = prep.grid.length, from = Math.max(0, to - n)
    const labels = ids.map(label)
    const cells: [number, number, number | null][] = []
    ids.forEach((x, i) => ids.forEach((y, j) => cells.push([j, i, i === j ? 1 : corr(prep.r[x], prep.r[y], from, to)])))
    return {
      backgroundColor: 'transparent',
      animation: false,
      tooltip: { formatter: (p: { value: [number, number, number | null] }) => `${labels[p.value[1]]} vs ${labels[p.value[0]]}<br/><b>${p.value[2] === null ? 'n/a' : p.value[2].toFixed(2)}</b>` },
      grid: { left: 110, right: 70, top: 10, bottom: 90 },
      xAxis: { type: 'category', data: labels, axisLabel: { color: C.text, rotate: 45, fontSize: 11 }, splitArea: { show: true } },
      yAxis: { type: 'category', data: labels, inverse: true, axisLabel: { color: C.text, fontSize: 11 }, splitArea: { show: true } },
      visualMap: { min: -1, max: 1, calculable: true, orient: 'vertical', right: 0, top: 'center', itemHeight: 220, textStyle: { color: C.text },
        inRange: { color: ['#2f6fdb', '#1b2335', '#14161b', '#3a1c22', '#f0505a'] } },
      series: [{ type: 'heatmap', data: cells, label: { show: true, color: '#e8e9ec', fontSize: 10, formatter: (p: { value: [number, number, number | null] }) => (p.value[2] === null ? '' : p.value[2].toFixed(2)) },
        itemStyle: { borderColor: '#0d0e11', borderWidth: 1 } }],
    }
  }, [prep, win, ids])

  const rolling = useMemo(() => {
    if (!prep) return null
    const n = Number(win), pts: Point[] = []
    for (let i = n; i <= prep.grid.length; i++) {
      const c = corr(prep.r[a], prep.r[b], i - n, i)
      if (c !== null) pts.push([prep.grid[i - 1], c])
    }
    return buildTimeOption({
      lines: [{ name: `${label(a)} vs ${label(b)} (${WINDOWS.find((w) => w.value === win)?.label} rolling)`, data: pts, color: C.cyan, width: 1.5, area: true, opacity: 0.15 }],
      axes: [{ name: 'Correlation', min: -1, max: 1, format: (v) => v.toFixed(1) }],
      hLines: [{ y: 0, color: '#666' }],
    })
  }, [prep, win, a, b])

  const opts = ids.map((id) => ({ value: id, label: label(id) }))
  return (
    <ChartCard title="Cross-Asset Correlations" subtitle={prep ? `Weekly returns to ${fmtDate(prep.end)}` : undefined} loading={loading} error={error}
      controls={<>
        <Toggle label="Window" value={win} options={WINDOWS} onChange={setWin} />
        <Select label="Pair" value={a} options={opts} onChange={setA} width={170} />
        <Select label="vs" value={b} options={opts} onChange={setB} width={170} />
      </>}
      description={<p>How closely assets have moved together, from −1 (opposite) through 0 (unrelated) to +1 (in lock-step), using weekly returns. Red cells move together, blue cells move against each other.</p>}
      usage={<p>Watch for regime changes. Bitcoin&apos;s correlation with the Nasdaq rises in liquidity-driven markets and in sell-offs; gold&apos;s link to real yields and the dollar shifts over a cycle. Holding assets with low correlation to each other is what makes diversification work.</p>}>
      {heat && <EChart option={heat} height={Math.max(420, ids.length * 34 + 110)} />}
      {rolling && <EChart option={rolling} height={300} />}
    </ChartCard>
  )
}
