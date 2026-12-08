import { useEffect, useMemo, useState } from 'react'
import { ChartCard } from '../components/ChartCard'
import { DateField, SCALE_OPTS, Select, Toggle } from '../components/controls'
import { EChart } from '../components/EChart'
import { LinePicker, memberText } from '../components/LinePicker'
import { ASSET_OPTS, assetLabel, freeMarket } from '../lib/assets'
import { bandSeries, buildTimeOption, type LineSpec } from '../lib/chartKit'
import { C, SERIES_COLORS } from '../lib/colors'
import { afterEvent, bandStats, last } from '../lib/series'
import { useSeries } from '../lib/useSeries'

interface EventSet {
  label: string
  dates: string[]
  noun: string
  note: string
}

export const EVENT_SETS: Record<string, EventSet> = {
  hikes: {
    label: 'First Fed rate hike', noun: 'hike',
    dates: ['1955-04-13', '1958-08-14', '1963-07-16', '1967-11-19', '1968-12-17', '1971-07-15', '1973-01-12', '1977-08-29', '1980-09-25', '1984-04-06', '1987-09-04', '1994-02-04', '1997-03-25', '1999-06-30', '2004-06-30', '2015-12-16', '2022-03-16', '2026-09-16'],
    note: 'First FOMC hike of each tightening cycle (discount-rate increases before 1994).',
  },
  cuts: {
    label: 'First Fed rate cut', noun: 'cut',
    dates: ['1989-06-05', '1995-07-06', '1998-09-29', '2001-01-03', '2007-09-18', '2019-07-31', '2024-09-18'],
    note: 'First FOMC cut of each easing cycle since 1989. Cuts in 2001 and 2007 came as recessions began and stocks kept falling; 1995, 1998 and 2019 were "insurance" cuts and stocks rallied.',
  },
  recessions: {
    label: 'Recession start (NBER)', noun: 'recession',
    dates: ['1929-08-01', '1937-05-01', '1945-02-01', '1948-11-01', '1953-07-01', '1957-08-01', '1960-04-01', '1969-12-01', '1973-11-01',
      '1980-01-01', '1981-07-01', '1990-07-01', '2001-03-01', '2007-12-01', '2020-02-01'],
    note: 'First month of each US recession as dated by the NBER (the business-cycle peak). The NBER announces these months or even a year after the fact.',
  },
  halvings: {
    label: 'Bitcoin halving', noun: 'halving',
    dates: ['2012-11-28', '2016-07-09', '2020-05-11', '2024-04-20'],
    note: 'Block-reward halvings.',
  },
  peaks: {
    label: 'BTC cycle peak', noun: 'peak',
    dates: ['2011-06-08', '2013-12-04', '2017-12-17', '2021-11-08', '2025-10-06'],
    note: 'Bitcoin cycle tops (daily close). Prior bear-market lows came 363–406 days after the peak.',
  },
  bottoms: {
    label: 'BTC cycle bottom', noun: 'bottom',
    dates: ['2011-11-18', '2015-01-14', '2018-12-15', '2022-11-21'],
    note: 'Bitcoin cycle lows (daily close).',
  },
  qtend: {
    label: 'Fed QT ending', noun: 'QT end',
    dates: ['2019-08-01', '2025-12-01'],
    note: 'End of quantitative tightening. Cowen: BTC peaked before QT ended in both 2019 and 2025.',
  },
  inaugurations: {
    label: 'Presidential inauguration', noun: 'inauguration',
    dates: ['1929-03-04', '1933-03-04', '1937-01-20', '1941-01-20', '1945-01-20', '1949-01-20', '1953-01-20', '1957-01-21', '1961-01-20',
      '1965-01-20', '1969-01-20', '1973-01-20', '1977-01-20', '1981-01-20', '1985-01-21', '1989-01-20', '1993-01-20', '1997-01-20',
      '2001-01-20', '2005-01-20', '2009-01-20', '2013-01-21', '2017-01-20', '2021-01-20', '2025-01-20'],
    note: 'US presidential inaugurations (public ceremony date when 20 January fell on a Sunday; 4 March before 1937). Cowen compares the S&P 500, DXY and BTC paths through each term.',
  },
  midterms: {
    label: 'Midterm election', noun: 'midterm',
    dates: electionDays(1930, 2026),
    note: 'US midterm election days (the Tuesday after the first Monday in November). Midterm years have tended to bottom before the election and rally into the following year.',
  },
  elections: {
    label: 'Presidential election', noun: 'election',
    dates: electionDays(1928, 2024),
    note: 'US presidential election days (the Tuesday after the first Monday in November).',
  },
}

/** US federal election days (Tuesday after the first Monday in November) every 4 years from `from` to `to`. */
function electionDays(from: number, to: number): string[] {
  const out: string[] = []
  for (let y = from; y <= to; y += 4) {
    const nov1 = new Date(Date.UTC(y, 10, 1)).getUTCDay() // 0 = Sunday
    const firstMonday = 1 + ((8 - nov1) % 7)
    out.push(`${y}-11-${String(firstMonday + 1).padStart(2, '0')}`)
  }
  return out
}

// Past events never use orange (reserved for the current event) or yellow (too close to it).
const PAST_COLORS = SERIES_COLORS.filter((c) => c !== C.orange && c !== C.yellow)

const LENGTHS = [
  { value: '90', label: '90 Days' }, { value: '180', label: '180 Days' }, { value: '365', label: '1 Year' },
  { value: '730', label: '2 Years' }, { value: '1460', label: '4 Years' },
]

/** Quick picks for past events: all, post-war / recent eras when the history is long, and the last few. */
function eventPresets(past: string[]): { label: string; values: string[] }[] {
  const out = [{ label: 'All', values: past }]
  for (const y of [1950, 1980, 2000]) {
    const vs = past.filter((d) => Number(d.slice(0, 4)) >= y)
    if (vs.length >= 3 && vs.length < past.length && !out.some((o) => o.values.length === vs.length)) out.push({ label: `Since ${y}`, values: vs })
  }
  for (const n of [3, 4, 6]) if (past.length > n) out.push({ label: `Last ${n}`, values: past.slice(-n) })
  return out
}

/** ROI after an event (rate hikes, halvings, cycle peaks...): price / price on event day. */
export function EventRoi({ defaultAsset = 'btc', defaultSet = 'hikes' }: { defaultAsset?: string; defaultSet?: string }) {
  const [asset, setAsset] = useState(defaultAsset)
  const [setKey, setSetKey] = useState(defaultSet)
  const [len, setLen] = useState('365')
  const [scale, setScale] = useState<'linear' | 'log'>('log')
  // Lines drawn, events in the average and events in the σ band are independent selections.
  const [picked, setPicked] = useState<string[] | null>(null) // null = all events
  const [avgPicked, setAvgPicked] = useState<string[] | null>(null) // null = all past events (not the current one)
  const [sdPicked, setSdPicked] = useState<string[] | null>(null) // null = same as the average
  const [avgType, setAvgType] = useState<'geo' | 'arith'>('geo')
  const [sd, setSd] = useState('1')
  const [custom, setCustom] = useState('')
  const { data, error, loading } = useSeries([`${asset}.price`])
  const set = EVENT_SETS[setKey]
  useEffect(() => { setPicked(null); setAvgPicked(null); setSdPicked(null) }, [setKey, asset])
  const evLabel = (d: string) => new Date(d).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })

  const { option, latestTxt, available, currentDate } = useMemo(() => {
    const empty = { option: null, latestTxt: '', available: [] as string[], currentDate: '' }
    if (!data) return empty
    const price = freeMarket(asset, data[`${asset}.price`].data)
    const horizon = Number(len)
    const now = last(price)?.[0] ?? Date.now()
    const all = set.dates
      .filter((d) => Date.parse(d) <= now)
      .map((d) => ({ d, p: afterEvent(price, Date.parse(d), horizon) }))
      .filter((x): x is { d: string; p: [number, number][] } => x.p !== null)
    const available = all.map((x) => x.d)
    if (!all.length) return { ...empty, available }
    // The most recent event is always "current": highlighted and tracked live, even once it's older than the window.
    const current = all[all.length - 1]
    const curFull = afterEvent(price, Date.parse(current.d), 100_000) ?? current.p
    const curDay = curFull[curFull.length - 1]
    const paths = all.filter((x) => !picked || picked.includes(x.d))
    const nameOf = (x: { d: string }) => (x === current ? `${evLabel(x.d)} (current)` : evLabel(x.d))
    // Average and σ band come from their own selections, whatever is drawn.
    const avgSel = avgPicked ?? all.filter((x) => x !== current).map((x) => x.d)
    const avgSet = all.filter((x) => avgSel.includes(x.d))
    const sdSet = sdPicked ? all.filter((x) => sdPicked.includes(x.d)) : avgSet
    const lines: LineSpec[] = paths.map((x) => {
      const cur = x === current
      const out = !cur && avgSet.length > 0 && !avgSet.includes(x) // left out of the average: dotted
      return {
        name: nameOf(x), data: x.p,
        color: cur ? C.orange : PAST_COLORS[all.indexOf(x) % PAST_COLORS.length],
        width: cur ? 2.6 : 1.1, opacity: cur ? 1 : out ? 0.5 : 0.8, dotted: out, z: cur ? 8 : 2,
      }
    })
    // Optional custom start date (e.g. a suspected new peak or bottom) tracked alongside.
    const cp = custom ? afterEvent(price, Date.parse(custom), horizon) : null
    if (cp) lines.push({ name: `Tracking from ${custom}`, data: cp, color: '#d36bd8', width: 2.4, z: 8 })
    const extra = []
    const pool = all.filter((x) => x !== current).map((x) => evLabel(x.d))
    const geo = avgType === 'geo'
    if (avgSet.length >= 1) {
      const st = bandStats(avgSet.map((x) => x.p), geo, horizon)
      lines.push({ name: `Average (${geo ? 'log' : 'arith.'}) · ${memberText(avgSet.map((x) => evLabel(x.d)), `${set.noun}s`, pool)}`, data: st.mean, color: C.white, width: 2, dashed: true, z: 7 })
    }
    const k = Number(sd)
    if (k > 0 && sdSet.length >= 2) {
      const st = bandStats(sdSet.map((x) => x.p), geo, horizon, k)
      const tag = sdSet.map((x) => x.d).join() === avgSet.map((x) => x.d).join() ? '' : ` · ${memberText(sdSet.map((x) => evLabel(x.d)), `${set.noun}s`, pool)}`
      lines.push({ name: `Upper ${k}σ${tag}`, data: st.upper, color: '#9a9ca3', width: 0.8, z: 4 })
      lines.push({ name: `Lower ${k}σ${tag}`, data: st.lower, color: '#9a9ca3', width: 0.8, z: 4 })
      extra.push(bandSeries(`±${k}σ band${tag}`, st.lower, st.upper, '#c8cad0', 0, 0.12))
    }
    const beyond = curDay[0] > horizon ? ` · beyond this ${horizon}-day window, pick a longer Data Length to see it all` : ''
    const opt = buildTimeOption({
      lines, axes: [{ name: 'ROI (× event-day price)', log: scale === 'log' }], xType: 'value', extraSeries: extra,
      xName: `Days since ${set.noun}`, tooltipX: (d) => `Day ${Math.round(d)}`, hLines: [{ y: 1, color: '#45474d' }],
    })
    opt.__nameLabels = true
    return {
      option: opt,
      latestTxt: `Current: ${curDay[1].toFixed(3)}× (${((curDay[1] - 1) * 100).toFixed(1)}%) on day ${curDay[0]} since the ${current.d} ${set.noun}${beyond}`
        + (cp ? ` · since ${custom}: ${cp[cp.length - 1][1].toFixed(3)}× on day ${cp[cp.length - 1][0]}` : '')
        + (avgSet.length ? ` · average of ${avgSet.length} ${set.noun}${avgSet.length === 1 ? '' : 's'}${paths.some((x) => x !== current && !avgSet.includes(x)) ? ' (dotted lines are not in it)' : ''}` : ''),
      available,
      currentDate: current.d,
    }
  }, [data, asset, set, len, scale, picked, avgType, sd, custom, avgPicked, sdPicked]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <ChartCard
      title={`${assetLabel(asset)} ROI After ${set.label}`}
      subtitle={latestTxt}
      loading={loading}
      error={error}
      controls={<>
        <Select label="Asset" value={asset} options={ASSET_OPTS} onChange={setAsset} width={200} />
        <Select label="Event" value={setKey} options={Object.entries(EVENT_SETS).map(([value, s]) => ({ value, label: s.label }))} onChange={setSetKey} />
        <Toggle label="Data Length" value={len} options={LENGTHS} onChange={setLen} />
        <LinePicker items={[...available].reverse().map((d) => ({ value: d, label: `${evLabel(d)} (${d})`, current: d === currentDate }))}
          shown={picked ?? available} avg={avgPicked ?? available.filter((d) => d !== currentDate)} sd={sdPicked}
          onShown={setPicked} onAvg={setAvgPicked} onSd={setSdPicked} sdOn={sd !== '0'} noun={`${set.noun}s`} width={240}
          presets={eventPresets(available.filter((d) => d !== currentDate))} />
        <div className="field">
          <span className="field-label">Track from date (optional)</span>
          <div style={{ display: 'flex', gap: 6 }}>
            <DateField value={custom} onChange={setCustom} />
            {custom && <button className="btn ghost sm" onClick={() => setCustom('')}>Clear</button>}
          </div>
        </div>
        <Toggle label="Average type" value={avgType} options={[{ value: 'geo', label: 'Log (geometric)' }, { value: 'arith', label: 'Arithmetic' }]} onChange={setAvgType} />
        <Select label="Std-dev band" value={sd} options={[{ value: '0', label: 'Off' }, { value: '0.5', label: '±0.5σ' }, { value: '1', label: '±1σ' }, { value: '1.5', label: '±1.5σ' }, { value: '2', label: '±2σ' }]} onChange={setSd} />
        <Toggle label="ROI Scale" value={scale} options={SCALE_OPTS} onChange={setScale} />
      </>}
      description={<p>Overlays the asset's return after each event: price on each day divided by the price on the event day (0.8 = down 20%, 1.5 = up 50%). {set.note} Events before the asset's history began are left out, so younger assets show fewer lines. The most recent event is always tracked as <b>current</b> (orange) and is left out of the average unless you tick its <b>Avg</b> box. <b>Track from date</b> adds a path from any start you choose, e.g. a suspected new top or bottom. In <b>Lines &amp; average</b> the <b>Line</b> column picks which events are drawn and the <b>Avg</b> column which feed the average and σ band; they're independent, so you can hide a line and keep it in the average, or keep it drawn (dotted) but out of the average. Tick <b>σ band uses its own selection</b> to take the band from a different set. <b>Log (geometric)</b> averages log returns so one huge rally doesn't dominate.</p>}
      usage="Compare how an asset behaved after past events with the path it is taking now (highlighted in orange). Cowen uses this for rate-hike analogues — e.g. BTC weakened ~7 weeks after the September hikes of 2018 and 2022."
    >
      {option ? <EChart option={option} /> : <div className="state">No events inside this asset's history.</div>}
    </ChartCard>
  )
}
