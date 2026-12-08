import { useEffect, useMemo, useState } from 'react'
import { ChartCard } from '../components/ChartCard'
import { SCALE_OPTS, Select, Toggle } from '../components/controls'
import { EChart } from '../components/EChart'
import { LinePicker, memberText } from '../components/LinePicker'
import { ASSET_OPTS, assetLabel, freeMarket } from '../lib/assets'
import { bandSeries, buildTimeOption, type LineSpec } from '../lib/chartKit'
import { C, distinctColors } from '../lib/colors'
import { bandStats, ytdByYear } from '../lib/series'
import { useSeries } from '../lib/useSeries'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const monthFmt = (d: number) => MONTHS[Math.round(d / (365 / 12)) % 12]
const dayFmt = (d: number) => new Date(Date.UTC(2001, 0, 1) + Math.round(d) * 86_400_000).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' })

// US election cycle groupings (presidential elections in years divisible by 4).
const GROUPS: Record<string, { label: string; short: string; test: (y: number) => boolean }> = {
  midterm: { label: 'Midterm years', short: 'Midterm', test: (y) => y % 4 === 2 },
  election: { label: 'Election years', short: 'Election-year', test: (y) => y % 4 === 0 },
  post: { label: 'Post-election years', short: 'Post-election', test: (y) => y % 4 === 1 },
  pre: { label: 'Pre-election years', short: 'Pre-election', test: (y) => y % 4 === 3 },
  all: { label: 'All years', short: 'All-year', test: () => true },
}
const SD_OPTS = [{ value: '0', label: 'Off' }, { value: '0.5', label: '±0.5σ' }, { value: '1', label: '±1σ' }, { value: '1.5', label: '±1.5σ' }, { value: '2', label: '±2σ' }, { value: '3', label: '±3σ' }]
const AVG_TYPE = [{ value: 'geo', label: 'Log (geometric)' }, { value: 'arith', label: 'Arithmetic' }] as const

export function YtdRoi({ defaultAsset = 'btc' }: { defaultAsset?: string }) {
  const [asset, setAsset] = useState(defaultAsset)
  // Lines drawn, years in the average and years in the σ band are independent selections (null = default).
  const [picked, setPicked] = useState<string[] | null>(null)
  const [avgPicked, setAvgPicked] = useState<string[] | null>(null)
  const [sdPicked, setSdPicked] = useState<string[] | null>(null) // null = same years as the average
  const [avgType, setAvgType] = useState<'geo' | 'arith'>('geo')
  const [sd, setSd] = useState('1')
  const [scale, setScale] = useState<'linear' | 'log'>('log')
  const { data, error, loading } = useSeries([`${asset}.price`])

  const byYear = useMemo(() => (data ? ytdByYear(freeMarket(asset, data[`${asset}.price`].data)) : null), [data, asset])
  const years = useMemo(() => (byYear ? [...byYear.keys()] : []), [byYear])
  const current = years[years.length - 1]
  useEffect(() => { setPicked(null); setAvgPicked(null); setSdPicked(null) }, [asset])
  // Default: every year (the last 30 for long histories such as the S&P 500), all completed ones averaged.
  const defaults = useMemo(() => years.filter((y) => y >= current - 30).map(String), [years, current])
  const shownSel = picked ?? defaults
  const avgSel = avgPicked ?? defaults.filter((y) => y !== String(current))
  const shown = useMemo(() => years.filter((y) => shownSel.includes(String(y))), [years, shownSel.join()]) // eslint-disable-line react-hooks/exhaustive-deps
  /** Completed years only: the current year is partial. */
  const complete = (sel: string[]) => years.filter((y) => y !== current && sel.includes(String(y)))
  const avgYears = useMemo(() => complete(avgSel), [years, current, avgSel.join()]) // eslint-disable-line react-hooks/exhaustive-deps
  const sdYears = useMemo(() => (sdPicked ? complete(sdPicked) : avgYears), [years, current, sdPicked?.join(), avgYears]) // eslint-disable-line react-hooks/exhaustive-deps

  const option = useMemo(() => {
    if (!byYear) return null
    const past = shown.filter((y) => y !== current)
    const colorful = past.length <= 24
    const palette = distinctColors(past.length)
    // Past years left out of the average are drawn dotted and fainter.
    const out = (y: number) => y !== current && avgYears.length > 0 && !avgYears.includes(y)
    const lines: LineSpec[] = shown.map((y) => ({
      name: String(y),
      data: byYear.get(y)!,
      color: y === current ? C.red : colorful ? palette[past.indexOf(y)] : '#5d5f66',
      width: y === current ? 2.4 : colorful ? 1.1 : 0.8,
      opacity: y === current ? 1 : (colorful ? 0.85 : 0.55) * (out(y) ? 0.6 : 1),
      dotted: out(y),
      z: y === current ? 8 : 2,
    }))
    const extra = []
    const pastPool = years.filter((y) => y !== current).map(String)
    const geo = avgType === 'geo'
    if (avgYears.length) {
      const st = bandStats(avgYears.map((y) => byYear.get(y)!), geo, 365)
      lines.push({ name: `Average (${geo ? 'log' : 'arith.'}) · ${memberText(avgYears.map(String), 'years', pastPool)}`, data: st.mean, color: C.white, width: 2, dashed: true, z: 7 })
    }
    const k = Number(sd)
    if (k > 0 && sdYears.length > 1) {
      const st = bandStats(sdYears.map((y) => byYear.get(y)!), geo, 365, k)
      const tag = sdYears.join() === avgYears.join() ? '' : ` · ${memberText(sdYears.map(String), 'years', pastPool)}`
      lines.push({ name: `Upper ${k}σ${tag}`, data: st.upper, color: '#9a9ca3', width: 0.8, z: 4 })
      lines.push({ name: `Lower ${k}σ${tag}`, data: st.lower, color: '#9a9ca3', width: 0.8, z: 4 })
      extra.push(bandSeries(`±${k}σ band${tag}`, st.lower, st.upper, '#c8cad0', 0, 0.12))
    }
    const opt = buildTimeOption({
      lines,
      axes: [{ name: 'ROI (× Jan 1 price)', log: scale === 'log' }],
      xType: 'value',
      xFormat: monthFmt,
      tooltipX: (d) => `${dayFmt(d)} · day ${Math.round(d)}`,
      extraSeries: extra,
      hLines: [{ y: 1, color: '#45474d' }],
    })
    opt.xAxis.min = 0
    opt.xAxis.max = 365
    opt.xAxis.interval = 365 / 12
    opt.__nameLabels = true
    return opt
  }, [byYear, shown, current, avgYears, sdYears, avgType, sd, scale])

  const latest = byYear?.get(current)
  const lv = latest?.[latest.length - 1]?.[1]
  const preset = (test: (y: number) => boolean) => years.filter(test).map(String)
  const excluded = shown.filter((y) => y !== current && avgYears.length > 0 && !avgYears.includes(y)).length
  return (
    <ChartCard
      title={`${assetLabel(asset)} Year-To-Date ROI`}
      subtitle={lv !== undefined ? `Latest value: ${lv.toFixed(3)} (${current}) · ${((lv - 1) * 100).toFixed(1)}% YTD`
        + (avgYears.length ? ` · average of ${avgYears.length} year${avgYears.length === 1 ? '' : 's'}${excluded ? ' (dotted lines are not in it)' : ''}` : '') : undefined}
      loading={loading}
      error={error}
      controls={<>
        <Select label="Asset" value={asset} options={ASSET_OPTS} onChange={setAsset} width={200} />
        <LinePicker items={[...years].reverse().map((y) => ({ value: String(y), label: String(y), current: y === current, noAvg: y === current }))}
          shown={shownSel} avg={avgSel} sd={sdPicked} onShown={setPicked} onAvg={setAvgPicked} onSd={setSdPicked} sdOn={sd !== '0'} noun="years"
          presets={[
            { label: 'All', values: years.map(String) },
            { label: 'Midterms', values: preset(GROUPS.midterm.test) },
            { label: 'Elections', values: preset(GROUPS.election.test) },
            { label: 'Post-election', values: preset(GROUPS.post.test) },
            { label: 'Pre-election', values: preset(GROUPS.pre.test) },
            { label: 'Last 4 midterms', values: preset(GROUPS.midterm.test).filter((y) => Number(y) !== current).slice(-4) },
            { label: 'Last 10', values: years.filter((y) => y !== current).slice(-10).map(String) },
          ]} />
        <Toggle label="Average type" value={avgType} options={[...AVG_TYPE]} onChange={setAvgType} />
        <Select label="Std-dev band" value={sd} options={SD_OPTS} onChange={setSd} />
        <Toggle label="ROI Scale" value={scale} options={SCALE_OPTS} onChange={setScale} />
      </>}
      description="Year-to-date return for each calendar year: price on each day divided by the price as of 1 January (the 1 January close for crypto, the last close of the prior year for markets shut on New Year’s Day; 0.6 = down 40%). Red is the current year. Years you untick in the Line column are removed from the chart, the legend and the tooltip."
      usage={<p>Cowen compares the current year with its cycle analogues, e.g. Bitcoin's midterm years (2014, 2018, 2022) all ended deeply negative. Open <b>Lines &amp; average</b>: the <b>Line</b> column picks which years are drawn, the <b>Avg</b> column picks which feed the average and σ band. They're independent: hide a year and it stays in the average; untick Avg and it stays on the chart, dotted. Quick picks (e.g. <b>Last 4 midterms</b>) apply to both columns, or just Lines or just Average. Tick <b>σ band uses its own selection</b> to take the band from a different set of years. <b>Log (geometric)</b> averages the logarithm of each year's ROI, so a +300% year and a −75% year cancel out instead of the big winner dominating; the <b>σ band</b> is the spread of those log returns.</p>}
    >
      {option && <EChart option={option} />}
    </ChartCard>
  )
}
