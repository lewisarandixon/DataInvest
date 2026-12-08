import { useMemo, useState } from 'react'
import type { Point } from '../api'
import { ChartCard } from '../components/ChartCard'
import { Select, Toggle } from '../components/controls'
import { EChart } from '../components/EChart'
import { ASSET_OPTS, assetLabel, freeMarket } from '../lib/assets'
import { axisCommon } from '../lib/chartKit'
import { C } from '../lib/colors'
import { useSeries } from '../lib/useSeries'

/* eslint-disable @typescript-eslint/no-explicit-any */

const PHASES = [
  { key: 1, label: 'Post-election (year 1)' },
  { key: 2, label: 'Midterm (year 2)' },
  { key: 3, label: 'Pre-election (year 3)' },
  { key: 0, label: 'Election (year 4)' },
]
const phaseOf = (y: number) => y % 4 // 0 election, 1 post-election, 2 midterm, 3 pre-election
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const FROM_OPTS = [
  { value: '0', label: 'All history' }, { value: '1950', label: 'Since 1950' }, { value: '1980', label: 'Since 1980' },
  { value: '2000', label: 'Since 2000' }, { value: '2010', label: 'Since 2010' },
]

interface YearRow { year: number; months: (number | null)[]; total: number | null; partial: boolean }

/** Month-end closes → monthly and calendar-year % returns. The current year's total is year-to-date. */
function calendarReturns(points: Point[]): YearRow[] {
  const closes = new Map<number, number>() // y*12+m -> last close of that month
  for (const [t, v] of points) {
    const d = new Date(t)
    closes.set(d.getUTCFullYear() * 12 + d.getUTCMonth(), v)
  }
  const keys = [...closes.keys()].sort((a, b) => a - b)
  if (!keys.length) return []
  const lastKey = keys[keys.length - 1]
  const y0 = Math.floor(keys[0] / 12)
  const y1 = Math.floor(lastKey / 12)
  const rows: YearRow[] = []
  for (let y = y0; y <= y1; y++) {
    const months = MONTHS.map((_, m) => {
      const k = y * 12 + m
      const a = closes.get(k - 1)
      const b = closes.get(k)
      return a && b ? (b / a - 1) * 100 : null
    })
    const prevDec = closes.get(y * 12 - 1)
    const end = closes.get(Math.min(y * 12 + 11, lastKey))
    // The latest year is incomplete until its last close is in (data can reach December before the year ends).
    const partial = y === y1 && (lastKey % 12 !== 11 || points[points.length - 1][0] < Date.UTC(y, 11, 28) || Date.now() < Date.UTC(y + 1, 0, 1))
    rows.push({ year: y, months, total: prevDec && end ? (end / prevDec - 1) * 100 : null, partial })
  }
  return rows
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  const n = s.length
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2
}
const pct = (v: number | null | undefined, d = 1) => (v == null ? '–' : `${v > 0 ? '+' : ''}${v.toFixed(d)}%`)

const tooltipBase = {
  backgroundColor: 'rgba(14,15,17,0.96)', borderColor: '#2c2d31', textStyle: { color: C.text, fontSize: 12 }, confine: true,
}

/** Presidential-cycle seasonality: average calendar-year return by year of the term, and a monthly-return heatmap. */
export function PresidentialCycle({ defaultAsset = 'spx' }: { defaultAsset?: string }) {
  const [asset, setAsset] = useState(defaultAsset)
  const [view, setView] = useState<'avg' | 'heat'>('avg')
  const [phase, setPhase] = useState('2')
  const [from, setFrom] = useState('0')
  const { data, error, loading } = useSeries([`${asset}.price`])

  const { option, subtitle, height } = useMemo(() => {
    const empty = { option: null as any, subtitle: '', height: 560 }
    const raw = data?.[`${asset}.price`]?.data
    const pts = raw && freeMarket(asset, raw)
    if (!pts?.length) return empty
    const all = calendarReturns(pts)
    const cur = all[all.length - 1]
    const done = all.filter((r) => r.year >= Number(from) && !r.partial && r.total != null)

    if (view === 'avg') {
      const stats = PHASES.map((ph) => {
        const rs = done.filter((r) => phaseOf(r.year) === ph.key)
        const tot = rs.map((r) => r.total as number)
        return { ...ph, rs, n: tot.length, mean: tot.length ? mean(tot) : null, median: tot.length ? median(tot) : null,
          up: tot.length ? (tot.filter((v) => v > 0).length / tot.length) * 100 : null }
      })
      const cats = stats.map((s) => `${s.label}\n${s.n} years · ${s.up == null ? '–' : s.up.toFixed(0)}% up`)
      const curIdx = PHASES.findIndex((p) => p.key === phaseOf(cur.year))
      const opt: any = {
        backgroundColor: 'transparent', animation: false, textStyle: { fontFamily: 'Inter, system-ui, sans-serif', color: C.text },
        grid: { left: 72, right: 40, top: 40, bottom: 80 },
        legend: { bottom: 6, textStyle: { color: C.muted, fontSize: 11 }, icon: 'roundRect', itemWidth: 12, itemHeight: 6 },
        tooltip: { ...tooltipBase, trigger: 'item', formatter: (p: any) =>
          p.seriesName === 'Individual years' ? `${p.data[2]}: <b>${pct(p.data[1])}</b>`
            : p.seriesName.startsWith(String(cur.year)) ? `${cur.year} year-to-date: <b>${pct(p.data[1])}</b>`
            : `${p.seriesName}, ${stats[p.dataIndex].label}: <b>${pct(p.value)}</b>` },
        xAxis: { type: 'category', data: cats, ...axisCommon, splitLine: { show: false }, axisLabel: { ...axisCommon.axisLabel, lineHeight: 15 } },
        yAxis: { type: 'value', name: 'Calendar-year return (%)', nameLocation: 'middle', nameGap: 48, ...axisCommon,
          axisLabel: { ...axisCommon.axisLabel, formatter: (v: number) => `${v}%` } },
        series: [
          { type: 'bar', name: 'Average', data: stats.map((s) => s.mean), itemStyle: { color: C.blue }, barGap: '10%', barMaxWidth: 46,
            label: { show: true, position: 'top', color: C.text, fontSize: 11, formatter: (p: any) => pct(p.value) },
            markLine: { silent: true, symbol: 'none', data: [{ yAxis: 0 }], lineStyle: { color: '#55575d' }, label: { show: false } } },
          { type: 'bar', name: 'Median', data: stats.map((s) => s.median), itemStyle: { color: C.purple }, barMaxWidth: 46,
            label: { show: true, position: 'top', color: C.muted, fontSize: 10, formatter: (p: any) => pct(p.value) } },
          { type: 'scatter', name: 'Individual years', symbolSize: 6, itemStyle: { color: '#8b8d93', opacity: 0.55 },
            data: stats.flatMap((s, i) => s.rs.map((r) => [i, r.total, r.year])) },
          ...(cur.partial && curIdx >= 0 ? [{ type: 'scatter', name: `${cur.year} year-to-date`, symbol: 'diamond', symbolSize: 15,
            itemStyle: { color: C.orange, borderColor: '#000', borderWidth: 1 }, z: 5, data: [[curIdx, cur.total]] }] : []),
        ],
      }
      const curStat = stats[curIdx]
      return {
        option: opt, height: 560,
        subtitle: `${cur.year} is a ${PHASES[curIdx].label.split(' (')[0].toLowerCase()} year: ${pct(cur.total)} year-to-date`
          + (curStat?.mean != null ? ` vs a ${pct(curStat.mean)} average full year (${curStat.n} years)` : ''),
      }
    }

    // Heatmap of monthly returns for the chosen phase of the term.
    const rows = all.filter((r) => r.year >= Number(from) && (phase === 'all' || phaseOf(r.year) === Number(phase)))
    // Averages use completed years only (the current month is still in progress).
    const complete = rows.filter((r) => !r.partial)
    const avgRow = MONTHS.map((_, m) => {
      const xs = complete.map((r) => r.months[m]).filter((v): v is number => v != null)
      return xs.length ? mean(xs) : null
    })
    const upRow = MONTHS.map((_, m) => {
      const xs = complete.map((r) => r.months[m]).filter((v): v is number => v != null)
      return xs.length ? (xs.filter((v) => v > 0).length / xs.length) * 100 : null
    })
    const fullYears = rows.filter((r) => !r.partial && r.total != null).map((r) => r.total as number)
    const yLabels = ['Average', ...rows.map((r) => String(r.year) + (r.partial ? ' (YTD)' : ''))].reverse()
    const cells: any[] = []
    const yIdx = (label: string) => yLabels.indexOf(label)
    MONTHS.forEach((_, m) => { if (avgRow[m] != null) cells.push([m, yIdx('Average'), avgRow[m], upRow[m]]) })
    if (fullYears.length) cells.push([12, yIdx('Average'), mean(fullYears), (fullYears.filter((v) => v > 0).length / fullYears.length) * 100])
    rows.forEach((r) => {
      const lab = String(r.year) + (r.partial ? ' (YTD)' : '')
      r.months.forEach((v, m) => { if (v != null) cells.push([m, yIdx(lab), v]) })
      if (r.total != null) cells.push([12, yIdx(lab), r.total])
    })
    const dense = rows.length > 40
    const h = Math.max(420, Math.min(2400, yLabels.length * (dense ? 14 : 24) + 130))
    const opt: any = {
      backgroundColor: 'transparent', animation: false, textStyle: { fontFamily: 'Inter, system-ui, sans-serif', color: C.text },
      grid: { left: 90, right: 30, top: 30, bottom: 70 },
      tooltip: { ...tooltipBase, trigger: 'item', formatter: (p: any) => {
        const [m, y, v, up] = p.data
        const col = m === 12 ? 'Full year' : MONTHS[m]
        return `${yLabels[y]} · ${col}: <b>${pct(v)}</b>${up != null ? `<br/>${up.toFixed(0)}% of years up` : ''}`
      } },
      xAxis: { type: 'category', data: [...MONTHS, 'Year'], position: 'top', ...axisCommon, splitLine: { show: false } },
      yAxis: { type: 'category', data: yLabels, ...axisCommon, splitLine: { show: false },
        axisLabel: { ...axisCommon.axisLabel, fontSize: dense ? 9 : 11 } },
      visualMap: { type: 'continuous', min: -8, max: 8, calculable: false, orient: 'horizontal', left: 'center', bottom: 8,
        itemHeight: 220, itemWidth: 10, text: ['+8%', '−8%'], textStyle: { color: C.muted, fontSize: 10 }, dimension: 2,
        inRange: { color: ['#b3262e', '#5a1f24', '#1a1b1f', '#1f4d34', '#2fa060'] } },
      series: [{ type: 'heatmap', name: '__monthly', data: cells,
        label: { show: !dense, fontSize: 10, color: '#e6e7ea', formatter: (p: any) => p.data[2].toFixed(1) },
        itemStyle: { borderColor: '#0b0b0d', borderWidth: 1 }, emphasis: { itemStyle: { borderColor: '#fff' } } }],
    }
    const phaseLabel = phase === 'all' ? 'all years' : `${PHASES.find((p) => String(p.key) === phase)!.label.split(' (')[0].toLowerCase()} years`
    const best = avgRow.map((v, m) => [v ?? -Infinity, m] as const).sort((a, b) => b[0] - a[0])
    return {
      option: opt, height: h,
      subtitle: `${rows.length} ${phaseLabel}: strongest average months ${MONTHS[best[0][1]]} (${pct(best[0][0])}) and ${MONTHS[best[1][1]]} (${pct(best[1][0])}); weakest ${MONTHS[best[11][1]]} (${pct(best[11][0])})`,
    }
  }, [data, asset, view, phase, from])

  return (
    <ChartCard
      title={`${assetLabel(asset)} — Presidential Cycle ${view === 'avg' ? 'Returns' : 'Monthly Returns'}`}
      subtitle={subtitle}
      loading={loading}
      error={error}
      controls={<>
        <Select label="Asset" value={asset} options={ASSET_OPTS} onChange={setAsset} width={200} />
        <Toggle label="View" value={view} options={[{ value: 'avg', label: 'By year of term' }, { value: 'heat', label: 'Monthly heatmap' }]} onChange={setView} />
        {view === 'heat' && <Select label="Years" value={phase} width={190} onChange={setPhase}
          options={[...PHASES.map((p) => ({ value: String(p.key), label: p.label })), { value: 'all', label: 'All years' }]} />}
        <Select label="History" value={from} options={FROM_OPTS} onChange={setFrom} width={140} />
      </>}
      description={<>
        <p>Splits history by the four years of a US presidential term: post-election (year 1, e.g. 2025), midterm (year 2, 2026), pre-election (year 3, 2027) and election (year 4, 2028). <b>By year of term</b> shows the average and median calendar-year return of each, every individual year as a grey dot, and the current year-to-date as an orange diamond. <b>Monthly heatmap</b> shows each month's return (month-end close vs the previous month-end), with the average of every column in the top row and the share of years that rose in the tooltip.</p>
        <p>The S&amp;P 500 history starts in 1928. Crypto has only three or four years in each phase, so read its averages loosely.</p>
      </>}
      usage="Cowen's midterm-year playbook: midterm years have been the weakest of the cycle for the S&P 500, often with a mid-year low and a strong fourth quarter into the pre-election year, the strongest of the four. Compare this year's path with the average in Year-To-Date ROI (filter to midterm years) and ROI After Midterm Election."
    >
      {option && <EChart option={option} height={height} />}
    </ChartCard>
  )
}
