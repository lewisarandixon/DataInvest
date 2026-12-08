import { useMemo, useState } from 'react'
import type { Point } from '../api'
import { ChartCard } from '../components/ChartCard'
import { Select, Toggle } from '../components/controls'
import { EChart } from '../components/EChart'
import { ASSET_OPTS, assetLabel, isCrypto, freeMarket } from '../lib/assets'
import { axisCommon, buildTimeOption } from '../lib/chartKit'
import { C } from '../lib/colors'
import { fmtDate } from '../lib/format'
import {
  CFG_NAME, comboLabel, electionDay, newCongressDay, newPresidentDay, regimeAt, regimeSpans, type Config, type Party, type Regime,
} from '../lib/politics'
import { DAY, valueAt } from '../lib/series'
import { useSeries } from '../lib/useSeries'

/* eslint-disable @typescript-eslint/no-explicit-any */

const FROM_OPTS = [
  { value: '0', label: 'All history' }, { value: '1950', label: 'Since 1950' }, { value: '1980', label: 'Since 1980' }, { value: '2000', label: 'Since 2000' },
]
const HORIZONS = [{ value: '91', label: '3 months' }, { value: '182', label: '6 months' }, { value: '365', label: '1 year' }]
const PARTY_COLOR: Record<Party, string> = { D: '#3b8eea', R: '#f0505a' }
const CFG_ALPHA: Record<Config, number> = { unified: 0.3, split: 0.16, opposition: 0.07 }
const rgba = (hex: string, a: number) => `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${a})`
const COMBOS: { pres: Party; cfg: Config }[] = (['D', 'R'] as Party[]).flatMap((pres) => (['unified', 'split', 'opposition'] as Config[]).map((cfg) => ({ pres, cfg })))
const CFG_SHORT: Record<Config, string> = { unified: 'Unified', split: 'Split', opposition: 'Opposition Congress' }
const pct = (v: number | null | undefined, d = 1) => (v == null ? '–' : `${v > 0 ? '+' : ''}${v.toFixed(d)}%`)
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
const tooltipBase = { backgroundColor: 'rgba(14,15,17,0.96)', borderColor: '#2c2d31', textStyle: { color: C.text, fontSize: 12 }, confine: true }
const baseCat = {
  backgroundColor: 'transparent', animation: false, textStyle: { fontFamily: 'Inter, system-ui, sans-serif', color: C.text },
  legend: { bottom: 6, textStyle: { color: C.muted, fontSize: 11 }, icon: 'roundRect', itemWidth: 12, itemHeight: 6 },
}

interface ElectionRow {
  year: number; t: number; mid: boolean; before: Regime; after: Regime; key: string; ctrl: string; flip: string; current: boolean
  r: Record<string, number | null>; daysSoFar: number; soFar: number | null
}
type GroupBy = 'control' | 'gain' | 'gainDetail' | 'whitehouse'
const PARTY_PLURAL: Record<Party, string> = { D: 'Democrats', R: 'Republicans' }
const NO_FLIP = 'No chamber changed hands'
const GAIN_ORDER = ['Democrats took both chambers', 'Democrats took one chamber', 'Democrats gained', 'Republicans took both chambers', 'Republicans took one chamber', 'Republicans gained', 'Mixed', NO_FLIP,
  'White House R → D', 'White House D → R', 'Democrats kept the White House', 'Republicans kept the White House']
const keyColor = (k: string) => (k.startsWith('Democrats') || k.endsWith('R → D') ? PARTY_COLOR.D : k.startsWith('Republicans') || k.endsWith('D → R') ? PARTY_COLOR.R : '#8b8d93')

/** Which chambers changed hands, and to whom. */
function congressFlip(b: Regime, a: Regime): { chambers: ('House' | 'Senate')[]; to: Party | 'mixed' | null; text: string } {
  const chambers = (['House', 'Senate'] as const).filter((c) => (c === 'House' ? b.house !== a.house : b.senate !== a.senate))
  if (!chambers.length) return { chambers: [], to: null, text: '–' }
  const tos = [...new Set(chambers.map((c) => (c === 'House' ? a.house : a.senate)))]
  const text = chambers.map((c) => `${c} ${c === 'House' ? b.house : b.senate}→${c === 'House' ? a.house : a.senate}`).join(', ')
  return { chambers: [...chambers], to: tos.length > 1 ? 'mixed' : tos[0], text }
}

function groupKey(by: GroupBy, mid: boolean, b: Regime, a: Regime): string {
  if (by === 'control') return transitionKey(mid ? 'midterm' : 'presidential', b, a)
  if (by === 'whitehouse') return a.pres !== b.pres ? `White House ${b.pres} → ${a.pres}` : `${PARTY_PLURAL[a.pres]} kept the White House`
  const f = congressFlip(b, a)
  if (!f.to) return NO_FLIP
  if (f.to === 'mixed') return 'Mixed'
  if (by === 'gain') return `${PARTY_PLURAL[f.to]} gained`
  return `${PARTY_PLURAL[f.to]} took ${f.chambers.length === 2 ? 'both chambers' : 'one chamber'}`
}

function transitionKey(kind: string, b: Regime, a: Regime): string {
  if (kind === 'presidential') {
    const flip = a.pres !== b.pres
    return `${flip ? 'White House flipped' : 'White House held'} → ${a.cfg === 'unified' ? 'unified' : 'divided'} government`
  }
  return b.cfg === a.cfg ? `Stayed ${CFG_SHORT[a.cfg].toLowerCase()}` : `${CFG_SHORT[b.cfg]} → ${CFG_SHORT[a.cfg].toLowerCase()}`
}

/** S&P 500 (or any asset) by party and control of Congress, and around elections that change control. */
export function PoliticalRegimes({ defaultAsset = 'spx' }: { defaultAsset?: string }) {
  const [asset, setAsset] = useState(defaultAsset)
  const [view, setView] = useState<'returns' | 'elections' | 'timeline'>('returns')
  const [group, setGroup] = useState<'party' | 'cfg' | 'combo'>('combo')
  const [kind, setKind] = useState<'midterm' | 'presidential' | 'all'>('midterm')
  const [byRaw, setBy] = useState<GroupBy>('control')
  const by: GroupBy = kind === 'midterm' && byRaw === 'whitehouse' ? 'gain' : byRaw
  const [horizon, setHorizon] = useState('365')
  const [from, setFrom] = useState('0')
  const { data, error, loading } = useSeries([`${asset}.price`])

  const res = useMemo(() => {
    const raw: Point[] | undefined = data?.[`${asset}.price`]?.data
    const pts = raw && freeMarket(asset, raw)
    if (!pts?.length) return null
    const start = Math.max(pts[0][0], from === '0' ? Date.UTC(1929, 0, 1) : Date.UTC(Number(from), 0, 1))
    const p = pts.filter(([t]) => t >= start)
    const now = p[p.length - 1][0]
    const perYear = isCrypto(asset) ? 365 : 252

    if (view === 'timeline') {
      const spans = regimeSpans(start, now)
      const opt = buildTimeOption({ lines: [{ name: `${assetLabel(asset)}`, data: p, color: '#e6e7ea', width: 1.2 }], axes: [{ name: 'Price (log)', log: true }] })
      opt.series[0].markArea = {
        silent: true,
        data: spans.map((s) => [{ xAxis: s.a, itemStyle: { color: rgba(PARTY_COLOR[s.r.pres], CFG_ALPHA[s.r.cfg]) } }, { xAxis: s.b }]),
      }
      const cur = regimeAt(now)
      return { option: opt, height: 540, rows: null, subtitle: `Now: ${comboLabel(cur)} (${cur.president}); from 3 Jan 2027: ${comboLabel(regimeAt(Date.UTC(2027, 0, 4)))}` }
    }

    if (view === 'returns') {
      // Daily log returns, each credited to the regime in office that day.
      const keyOf = (r: Regime) => (group === 'party' ? `${r.pres === 'D' ? 'Democratic' : 'Republican'} president` : group === 'cfg' ? CFG_SHORT[r.cfg] === 'Unified' ? 'Unified government' : r.cfg === 'split' ? 'Split Congress' : 'Opposition controls Congress' : comboLabel(r))
      const order = group === 'party' ? ['Democratic president', 'Republican president']
        : group === 'cfg' ? ['Unified government', 'Split Congress', 'Opposition controls Congress'] : COMBOS.map(comboLabel)
      const acc = new Map<string, { s: number; n: number }>()
      for (let i = 1; i < p.length; i++) {
        const [t, v] = p[i]
        const pv = p[i - 1][1]
        if (!(v > 0 && pv > 0)) continue
        const k = keyOf(regimeAt(t))
        const e = acc.get(k) ?? { s: 0, n: 0 }
        e.s += Math.log(v / pv); e.n += 1
        acc.set(k, e)
      }
      // Calendar years, classified by the regime on 1 July.
      const dec = new Map<number, number>()
      for (const [t, v] of pts) dec.set(new Date(t).getUTCFullYear(), v)
      const yrs = new Map<string, { y: number; r: number }[]>()
      const lastY = new Date(now).getUTCFullYear()
      for (let y = new Date(start).getUTCFullYear(); y < lastY; y++) {
        const a = dec.get(y - 1)
        const b = dec.get(y)
        if (!a || !b || Date.UTC(y - 1, 11, 31) < pts[0][0]) continue
        const k = keyOf(regimeAt(Date.UTC(y, 6, 1)))
        yrs.set(k, [...(yrs.get(k) ?? []), { y, r: (b / a - 1) * 100 }])
      }
      const stats = order.map((k) => {
        const e = acc.get(k)
        const ys = yrs.get(k) ?? []
        return { k, ann: e && e.n > 20 ? (Math.exp((e.s / e.n) * perYear) - 1) * 100 : null, years: e ? e.n / perYear : 0,
          avg: ys.length ? mean(ys.map((x) => x.r)) : null, n: ys.length, up: ys.length ? (ys.filter((x) => x.r > 0).length / ys.length) * 100 : null, ys }
      }).filter((s) => s.years > 0 || s.n > 0)
      const cats = stats.map((s) => `${s.k.replace(', ', ',\n')}\n${s.years.toFixed(0)} yrs in office · ${s.n} cal. yrs`)
      const comboColor = (k: string) => { const c = COMBOS.find((x) => comboLabel(x) === k); return c ? rgba(PARTY_COLOR[c.pres], 0.35 + CFG_ALPHA[c.cfg] * 2) : undefined }
      const opt: any = {
        ...baseCat, grid: { left: 72, right: 30, top: 40, bottom: 100 },
        tooltip: { ...tooltipBase, trigger: 'item', formatter: (q: any) => q.seriesName === 'Calendar years' ? `${q.data[2]}: <b>${pct(q.data[1])}</b>`
          : `${stats[q.dataIndex].k}<br/>${q.seriesName}: <b>${pct(q.value)}</b><br/>${stats[q.dataIndex].n} calendar years, ${stats[q.dataIndex].up?.toFixed(0) ?? '–'}% up` },
        xAxis: { type: 'category', data: cats, ...axisCommon, splitLine: { show: false }, axisLabel: { ...axisCommon.axisLabel, lineHeight: 14, interval: 0 } },
        yAxis: { type: 'value', name: 'Return (%)', nameLocation: 'middle', nameGap: 48, ...axisCommon, axisLabel: { ...axisCommon.axisLabel, formatter: (v: number) => `${v}%` } },
        series: [
          { type: 'bar', name: 'Annualised while in office', data: stats.map((s) => ({ value: s.ann, itemStyle: group === 'combo' ? { color: comboColor(s.k) } : undefined })),
            itemStyle: { color: C.blue }, barMaxWidth: 40, label: { show: true, position: 'top', color: C.text, fontSize: 11, formatter: (q: any) => pct(q.value) },
            markLine: { silent: true, symbol: 'none', data: [{ yAxis: 0 }], lineStyle: { color: '#55575d' }, label: { show: false } } },
          { type: 'bar', name: 'Average calendar year', data: stats.map((s) => s.avg), itemStyle: { color: '#8b8d93' }, barMaxWidth: 40,
            label: { show: true, position: 'top', color: C.muted, fontSize: 10, formatter: (q: any) => pct(q.value) } },
          { type: 'scatter', name: 'Calendar years', symbolSize: 5, itemStyle: { color: '#c0c2c8', opacity: 0.45 }, data: stats.flatMap((s, i) => s.ys.map((x) => [i, x.r, x.y])) },
        ],
      }
      const cur = regimeAt(now)
      const curStat = stats.find((s) => s.k === keyOf(cur))
      return { option: opt, height: 580, rows: null,
        subtitle: `Now: ${comboLabel(cur)}${curStat?.ann != null ? ` — ${pct(curStat.ann)} a year historically under this setup` : ''}. Price returns only (no dividends), ${fmtDate(start)} to ${fmtDate(now)}.` }
    }

    // Elections: who controlled what before vs after, and returns from election day.
    const H = [91, 182, 365]
    const rows: ElectionRow[] = []
    for (let y = 1928; y <= new Date(now).getUTCFullYear(); y += 2) {
      const isMid = y % 4 === 2
      if (kind !== 'all' && (kind === 'midterm') !== isMid) continue
      const t = electionDay(y)
      if (t < start || t > now) continue
      const before = regimeAt(t - DAY)
      const after = regimeAt((isMid ? newCongressDay(y) : newPresidentDay(y)) + DAY)
      const base = valueAt(p, t)
      if (!base) continue
      const r: Record<string, number | null> = {}
      for (const h of H) { const tt = t + h * DAY; const v = tt <= now ? valueAt(p, tt) : undefined; r[h] = v ? (v / base - 1) * 100 : null }
      const lastV = p[p.length - 1][1]
      rows.push({ year: y, t, mid: isMid, before, after, key: groupKey(by, isMid, before, after), ctrl: transitionKey(isMid ? 'midterm' : 'presidential', before, after),
        flip: congressFlip(before, after).text, current: r[365] == null,
        r, daysSoFar: Math.round((now - t) / DAY), soFar: (lastV / base - 1) * 100 })
    }
    const done = rows.filter((x) => x.r[horizon] != null)
    const keys = [...new Set(rows.map((x) => x.key))]
    const groups = keys.map((k) => {
      const xs = done.filter((x) => x.key === k).map((x) => x.r[horizon] as number)
      return { k, n: xs.length, avg: xs.length ? mean(xs) : null, up: xs.length ? (xs.filter((v) => v > 0).length / xs.length) * 100 : null, rows: done.filter((x) => x.key === k) }
    }).sort((a, b) => by === 'control' ? (b.avg ?? -999) - (a.avg ?? -999) : GAIN_ORDER.indexOf(a.k) - GAIN_ORDER.indexOf(b.k))
    const cur = rows.find((x) => x.current)
    const curIdx = cur ? groups.findIndex((g) => g.k === cur.key) : -1
    const hLabel = HORIZONS.find((h) => h.value === horizon)!.label
    const opt: any = {
      ...baseCat, grid: { left: 72, right: 30, top: 40, bottom: 96 },
      tooltip: { ...tooltipBase, trigger: 'item', formatter: (q: any) => q.seriesName === 'Each election' ? `${q.data[2]}: <b>${pct(q.data[1])}</b>`
        : q.seriesName.startsWith('This election') ? `${cur?.year}: <b>${pct(q.data[1])}</b> after ${cur?.daysSoFar} days`
        : `${groups[q.dataIndex].k}: <b>${pct(q.value)}</b> average (${groups[q.dataIndex].n} elections, ${groups[q.dataIndex].up?.toFixed(0) ?? '–'}% up)` },
      xAxis: { type: 'category', data: groups.map((g) => `${by === 'control' ? g.k.replace(' → ', ' →\n') : g.k}\n${g.n} election${g.n === 1 ? "" : "s"}`), ...axisCommon, splitLine: { show: false }, axisLabel: { ...axisCommon.axisLabel, lineHeight: 14, interval: 0 } },
      yAxis: { type: 'value', name: `Return ${hLabel} after election day (%)`, nameLocation: 'middle', nameGap: 48, ...axisCommon, axisLabel: { ...axisCommon.axisLabel, formatter: (v: number) => `${v}%` } },
      series: [
        { type: 'bar', name: 'Average', data: groups.map((g) => ({ value: g.avg, itemStyle: by === 'control' ? undefined : { color: rgba(keyColor(g.k), 0.75) } })), itemStyle: { color: C.blue }, barMaxWidth: 46,
          label: { show: true, position: 'top', color: C.text, fontSize: 11, formatter: (q: any) => pct(q.value) },
          markLine: { silent: true, symbol: 'none', data: [{ yAxis: 0 }], lineStyle: { color: '#55575d' }, label: { show: false } } },
        { type: 'scatter', name: 'Each election', symbolSize: 7, itemStyle: { color: '#c0c2c8', opacity: 0.6 }, data: groups.flatMap((g, i) => g.rows.map((x) => [i, x.r[horizon], x.year])) },
        ...(cur && curIdx >= 0 ? [{ type: 'scatter', name: `This election (${cur.year}, so far)`, symbol: 'diamond', symbolSize: 15, z: 5,
          itemStyle: { color: C.orange, borderColor: '#000', borderWidth: 1 }, data: [[curIdx, cur.soFar]] }] : []),
      ],
    }
    const cg = cur ? groups.find((g) => g.k === cur.key) : undefined
    return {
      option: opt, height: 560, rows, curGroup: cg,
      subtitle: cur ? `${cur.year}: ${by === 'control' ? cur.key.toLowerCase() : cur.key} (${comboLabel(cur.before)} → ${comboLabel(cur.after)}). ${pct(cur.soFar)} in ${cur.daysSoFar} days; past cases averaged ${pct(cg?.avg)} over ${hLabel} (${cg?.n ?? 0} elections)`
        : `${rows.length} ${kind === 'all' ? '' : `${kind} `}elections`,
    }
  }, [data, asset, view, group, kind, by, horizon, from])

  return (
    <ChartCard
      title={`${assetLabel(asset)} — Politics & Markets`}
      subtitle={res?.subtitle}
      loading={loading}
      error={error}
      controls={<>
        <Select label="Asset" value={asset} options={ASSET_OPTS} onChange={setAsset} width={200} />
        <Toggle label="View" value={view} onChange={setView}
          options={[{ value: 'returns', label: 'Returns by regime' }, { value: 'elections', label: 'Election transitions' }, { value: 'timeline', label: 'Timeline' }]} />
        {view === 'returns' && <Select label="Group by" value={group} width={210} onChange={setGroup}
          options={[{ value: 'combo', label: 'President + Congress' }, { value: 'party', label: "President's party" }, { value: 'cfg', label: 'Unified vs split' }]} />}
        {view === 'elections' && <Toggle label="Elections" value={kind} onChange={setKind} options={[{ value: 'midterm', label: 'Midterms' }, { value: 'presidential', label: 'Presidential' }, { value: 'all', label: 'All' }]} />}
        {view === 'elections' && <Select label="Group by" value={by} width={250} onChange={setBy}
          options={[{ value: 'control', label: 'How control changed' }, { value: 'gain', label: 'Which party took a chamber' }, { value: 'gainDetail', label: 'Which party took one / both chambers' },
            ...(kind === 'midterm' ? [] : [{ value: 'whitehouse', label: 'White House direction' }])] as { value: GroupBy; label: string }[]} />}
        {view === 'elections' && <Toggle label="Return over" value={horizon} options={HORIZONS} onChange={setHorizon} />}
        <Select label="History" value={from} options={FROM_OPTS} onChange={setFrom} width={140} />
      </>}
      description={<>
        <p><b>Returns by regime</b> credits every trading day to whoever held the White House, House and Senate that day. It shows the annualised return over all that time and the average calendar year (each year assigned to the setup in place on 1 July), with every year as a dot. <b>Unified</b> = the president's party holds both chambers; <b>split</b> = one chamber each; <b>opposition Congress</b> = the other party holds both.</p>
        <p><b>Election transitions</b> groups midterm (or presidential) elections by how control changed, e.g. a unified government losing one chamber (unified → split) or both (unified → opposition Congress), and measures the return from election day. Switch <b>Group by</b> to see it by direction instead: elections where Democrats took a chamber from Republicans vs the other way round, or (for presidential elections) the White House flipping R → D vs D → R. <b>All</b> pools midterms and presidential elections, since Congress also changes hands in presidential years (1948, 1952, 1980, 2020, 2024). The table lists every election and which chamber flipped which way. <b>Timeline</b> shades the price by setup: blue = Democratic president, red = Republican, darker = unified, paler = split or opposition Congress.</p>
        <p>Party control from the House and Senate historical party divisions; the Senate's 50–50 years count the vice president's party (2001 and 2021). The 120th Congress from 3 January 2027 is Democratic in both chambers after the November 2026 midterms.</p>
      </>}
      usage="Small samples: there are only 4–7 midterms in most transition groups, and the party averages lean heavily on a few episodes (the 1929–32 crash under Hoover, 2008 under Bush). Switch History to 'Since 1950' to see how much the early years drive the result. Returns are price only (no dividends) and not inflation-adjusted."
    >
      {res?.option && <EChart option={res.option} height={res.height} />}
      {view === 'timeline' && (
        <div className="compare-row" style={{ gap: 14, margin: '6px 4px 0', fontSize: 12, color: C.muted }}>
          {COMBOS.map((c) => (
            <span key={comboLabel(c)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span style={{ width: 14, height: 10, borderRadius: 2, background: rgba(PARTY_COLOR[c.pres], CFG_ALPHA[c.cfg] * 2), border: `1px solid ${rgba(PARTY_COLOR[c.pres], 0.6)}` }} />
              {comboLabel(c)}
            </span>
          ))}
        </div>
      )}
      {view === 'elections' && res?.rows && (
        <div style={{ overflowX: 'auto', marginTop: 10 }}>
          <table className="table">
            <thead><tr><th>Year</th><th>President</th><th>Before</th><th>After</th><th>Control change</th><th>Chambers flipped</th><th>3 months</th><th>6 months</th><th>1 year</th></tr></thead>
            <tbody>
              {[...res.rows].reverse().map((x) => (
                <tr key={x.year} style={x.current ? { background: 'rgba(240,160,60,0.08)' } : undefined}>
                  <td>{x.year}{x.current ? ' (now)' : ''}{kind === 'all' ? <span style={{ color: C.muted }}>{x.mid ? ' mid' : ' pres'}</span> : null}</td>
                  <td>{x.before.president}{x.after.president !== x.before.president ? ` → ${x.after.president}` : ''}</td>
                  <td>{comboLabel(x.before)}</td>
                  <td>{comboLabel(x.after)}</td>
                  <td>{x.ctrl}</td>
                  <td style={{ color: x.flip === '–' ? C.muted : keyColor(x.flip.includes('→D') ? 'R → D' : 'D → R') }}>{x.flip}</td>
                  {[91, 182, 365].map((h) => {
                    const v = x.r[h]
                    return <td key={h} style={{ color: v == null ? C.muted : v >= 0 ? C.green : C.red }}>
                      {v == null ? (x.current && x.daysSoFar < h ? `${pct(x.soFar)} so far` : '–') : pct(v)}</td>
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <p style={{ fontSize: 11.5, color: C.muted, margin: '6px 4px' }}>"Before" is the setup on election day; "After" is the one that took office afterwards ({kind === 'midterm' ? 'the new Congress' : kind === 'all' ? 'the new Congress, and after presidential elections the new president' : 'the new president and Congress'}). {CFG_NAME.split} = one chamber each. "Chambers flipped" shows which chamber changed party, e.g. House R→D = Republicans lost the House to Democrats.</p>
        </div>
      )}
    </ChartCard>
  )
}
