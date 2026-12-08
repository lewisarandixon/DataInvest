import { useEffect, useMemo, useState } from 'react'
import { getRatio, type Point } from '../api'
import { ChartCard } from '../components/ChartCard'
import { ComparePicker } from '../components/ComparePicker'
import { SCALE_OPTS, Select, Toggle } from '../components/controls'
import { EChart } from '../components/EChart'
import { ASSET_OPTS, OVERLAY_OPTS, assetLabel } from '../lib/assets'
import { buildTimeOption, type AxisSpec, type LineSpec } from '../lib/chartKit'
import { C } from '../lib/colors'
import { fmtDate, fmtNum } from '../lib/format'
import { MA_OPTIONS, applyMa, clip, flagSpans, sma } from '../lib/series'
import { useSeries } from '../lib/useSeries'

/** Money and macro series that can sit on either side of a ratio (catalog ids, not asset ids). */
const MACRO = [
  { value: 'fred.M2SL', label: 'M2 Money Supply', short: 'M2' },
  { value: 'macro.net_liquidity', label: 'Fed Net Liquidity', short: 'NetLiq' },
  { value: 'fred.WALCL', label: 'Fed Balance Sheet', short: 'Fed BS' },
  { value: 'fred.CPIAUCSL', label: 'CPI (inflation-adjusted)', short: 'CPI' },
]
const OPTS = [...ASSET_OPTS, ...MACRO.map((m) => ({ value: m.value, label: m.label }))]
const sid = (x: string) => (x.includes('.') ? x : `${x}.price`)
const nameOf = (x: string) => MACRO.find((m) => m.value === x)?.label ?? assetLabel(x)
const shortOf = (x: string) => MACRO.find((m) => m.value === x)?.short ?? x.toUpperCase()

export const RATIO_PRESETS: [string, string, string][] = [
  ['spx', 'gold', 'Cowen\'s primary risk-appetite gauge: rising = equities lead; a breakdown = late-cycle rotation to defensives.'],
  ['btc', 'gold', 'Bitcoin priced in gold. Past BTC/gold bottoms came ~1 year after the cycle peak.'],
  ['btc', 'spx', 'In late cycles BTC weakens against equities before equities crack (2019 analogue).'],
  ['eth', 'btc', 'ETH/BTC weakens under tight monetary policy; alt strength only counts when broad vs BTC.'],
  ['gold', 'silver', 'Gold/silver: silver tends to peak before gold late in the cycle (1973–74, 2011).'],
  ['rsp', 'spx', 'Equal-weight vs cap-weight S&P: market breadth.'],
  ['ndx', 'spx', 'Tech leadership vs the broad market.'],
  ['copper', 'gold', 'Copper/gold: growth vs safety, tracks long yields.'],
  ['sol', 'eth', 'SOL vs ETH.'],
  ['spx', 'fred.M2SL', 'S&P 500 priced in M2 money supply: how much of the rally is real growth versus money printing. M2 is in $ billions, so the level is arbitrary; the trend is what matters.'],
  ['btc', 'fred.M2SL', 'Bitcoin relative to M2 money supply (M2 in $ billions, so watch the trend, not the level).'],
  ['gold', 'fred.M2SL', 'Gold relative to M2: gold has tended to keep pace with money supply over decades, with long swings above and below it.'],
]

const COMPARE_COLORS = ['#d36bd8', '#14b8a6', '#f2c14e']
const ONOFF = [{ value: 'off', label: 'Off' }, { value: 'on', label: 'On' }] as const

/** Log axis for an overlaid series when it is all-positive and spans more than ~1.5 decades. */
function autoLog(pts: Point[]): boolean {
  let lo = Infinity, hi = -Infinity
  for (const [, v] of pts) { lo = Math.min(lo, v); hi = Math.max(hi, v) }
  return lo > 0 && hi / lo > 30
}
const short = (n: string) => (n.length > 28 ? `${n.slice(0, 26)}…` : n)

export function RatioChart({ num: num0 = 'btc', den: den0 = 'gold' }: { num?: string; den?: string }) {
  const [num, setNum] = useState(num0)
  const [den, setDen] = useState(den0)
  const [ma, setMa] = useState('sma1400')
  const [scale, setScale] = useState<'linear' | 'log'>('log')
  const [data, setData] = useState<Point[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [overlay, setOverlay] = useState('none')
  const [compare, setCompare] = useState<string[]>([])
  const [invert, setInvert] = useState<'off' | 'on'>('off')
  const [rec, setRec] = useState<'off' | 'on'>('off')
  const extraIds = useMemo(() => {
    const s = new Set<string>()
    if (overlay !== 'none') s.add(`${overlay}.price`)
    compare.forEach((c) => s.add(c))
    if (rec === 'on') s.add('fred.USREC')
    return [...s]
  }, [overlay, compare, rec])
  const extra = useSeries(extraIds)

  useEffect(() => {
    let alive = true
    setData(null)
    getRatio(sid(num), sid(den)).then((d) => alive && setData(d)).catch((e) => alive && setError(String(e)))
    return () => { alive = false }
  }, [num, den])

  const option = useMemo(() => {
    if (!data?.length) return null
    const lines: LineSpec[] = [{ name: `${nameOf(num)} / ${nameOf(den)}`, data, color: C.blue, width: 1.3 }]
    if (ma !== 'none') lines.push({ name: MA_OPTIONS.find((m) => m.value === ma)!.label, data: applyMa(data, ma), color: C.orange, width: 1.3 })
    const axes: AxisSpec[] = [{ name: 'Ratio', log: scale === 'log' }]
    const ex = extraIds.length ? extra.data : null
    const start = data[0][0]
    if (ex && overlay !== 'none') {
      const pts = clip(ex[`${overlay}.price`]?.data ?? [], start)
      axes.push({ name: `${assetLabel(overlay)}${invert === 'on' ? ' (inverted)' : ''}`, log: autoLog(pts), inverse: invert === 'on' })
      lines.push({ name: `${assetLabel(overlay)} price`, data: pts, axis: axes.length - 1, color: '#e6e7ea', width: 1.2, src: `${overlay}.price` })
    }
    if (ex) compare.forEach((id, k) => {
      const s = ex[id]
      if (!s) return
      const pts = clip(s.data, start)
      const name = s.meta?.name ?? id
      axes.push({ name: short(name), log: autoLog(pts) })
      lines.push({ name, data: pts, axis: axes.length - 1, color: COMPARE_COLORS[k % COMPARE_COLORS.length], width: 1.2, dashed: true, src: id })
    })
    const vSpans = ex && rec === 'on' ? flagSpans(ex['fred.USREC']?.data ?? []).filter(([, b]) => b >= start) : undefined
    return buildTimeOption({ lines, axes, vSpans })
  }, [data, num, den, ma, scale, extra.data, extraIds.length, overlay, compare, invert, rec])

  const lp = data?.[data.length - 1]
  const preset = RATIO_PRESETS.find((p) => p[0] === num && p[1] === den)
  const dev = data && data.length > 1400 ? sma(data, 1400) : null
  const devTxt = dev?.length && lp ? ` · ${(((lp[1] / dev[dev.length - 1][1]) - 1) * 100).toFixed(1)}% vs 200W SMA` : ''
  return (
    <ChartCard
      title={`${nameOf(num)} / ${nameOf(den)}`}
      subtitle={lp ? `Latest: ${fmtNum(lp[1], 4)} (${fmtDate(lp[0])})${devTxt}` : undefined}
      loading={!data && !error}
      error={error ?? extra.error}
      controls={<>
        <Select label="Numerator" value={num} options={OPTS} onChange={setNum} width={190} />
        <Select label="Denominator" value={den} options={OPTS} onChange={setDen} width={190} />
        <Select label="Moving Average" value={ma} options={MA_OPTIONS} onChange={setMa} />
        <Toggle label="Scale" value={scale} options={SCALE_OPTS} onChange={setScale} />
        <Select label="Overlay asset" value={overlay} options={OVERLAY_OPTS} onChange={setOverlay} width={180} />
        {overlay !== 'none' && <Toggle label="Invert overlay" value={invert} options={[...ONOFF]} onChange={setInvert} />}
        <Toggle label="Recessions" value={rec} options={[...ONOFF]} onChange={setRec} />
        <ComparePicker value={compare} onChange={setCompare} />
        <div className="presets">
          {RATIO_PRESETS.map(([a, b]) => (
            <button key={a + b} className={a === num && b === den ? 'on' : ''} onClick={() => { setNum(a); setDen(b) }}>
              {shortOf(a)}/{shortOf(b)}
            </button>
          ))}
        </div>
      </>}
      description={<p>Values one asset in terms of another rather than in dollars, removing currency debasement from the picture. The denominator is forward-filled onto the numerator's dates, so crypto (7-day) vs stock-market (5-day) calendars line up. {preset?.[2]}</p>}
      usage="Cowen's 'quality ladder': in tight liquidity capital climbs alts → BTC → large-cap stocks → gold. Watch which ratios are trending, and whether they hold above or below their long moving averages. Use Overlay asset to put a price on its own right-hand axis (Invert flips it, e.g. the dollar), and Compare with to add any stored metric such as yields, M2, the unemployment rate or a risk score."
    >
      {option && <EChart option={option} />}
    </ChartCard>
  )
}
