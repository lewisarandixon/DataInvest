import { useMemo, useState, type ReactNode } from 'react'
import type { Point } from '../api'
import { ChartCard } from '../components/ChartCard'
import { Toggle } from '../components/controls'
import { EChart } from '../components/EChart'
import { assetLabel } from '../lib/assets'
import { buildTimeOption } from '../lib/chartKit'
import { SERIES_COLORS } from '../lib/colors'
import { fmtDate, fmtNum } from '../lib/format'
import { last, valueAt } from '../lib/series'
import { useSeries } from '../lib/useSeries'

/* A heat-map table of returns for a basket of assets plus a chart of them all rebased to 100.
   Used for sectors, global markets, bonds, metals, commodities and currencies. */

const DAY = 86_400_000
const COLS = [
  { key: 'w1', label: '1W', days: 7 }, { key: 'm1', label: '1M', days: 30 }, { key: 'm3', label: '3M', days: 91 },
  { key: 'm6', label: '6M', days: 182 }, { key: 'ytd', label: 'YTD', days: 0 }, { key: 'y1', label: '1Y', days: 365 },
  { key: 'y3', label: '3Y/yr', days: 1096 }, { key: 'y5', label: '5Y/yr', days: 1826 },
] as const
type ColKey = (typeof COLS)[number]['key'] | 'dd' | 'risk' | 'name'
const PERIODS = [
  { value: '91', label: '3M' }, { value: 'ytd', label: 'YTD' }, { value: '365', label: '1Y' },
  { value: '1096', label: '3Y' }, { value: '1826', label: '5Y' }, { value: '3652', label: '10Y' },
]

interface Row { id: string; name: string; price?: number; asOf?: number; dd?: number; risk?: number; [k: string]: number | string | undefined }

function ret(p: Point[], days: number, annualise = false): number | undefined {
  const l = last(p)
  if (!l) return undefined
  const from = days ? l[0] - days * DAY : Date.UTC(new Date(l[0]).getUTCFullYear() - 1, 11, 31)
  if (p[0][0] > from + 5 * DAY) return undefined // not enough history
  const v0 = valueAt(p, from)
  if (!v0) return undefined
  const r = l[1] / v0
  return (annualise ? r ** (365.25 / days) - 1 : r - 1) * 100
}

/** Background for a return cell: green / red, stronger for bigger moves relative to the column's spread. */
function heat(v: number | undefined, scale: number, invert = false): string | undefined {
  if (v === undefined || !Number.isFinite(v) || !scale) return undefined
  const x = Math.max(-1, Math.min(1, v / scale)) * (invert ? -1 : 1)
  return x >= 0 ? `rgba(61,220,132,${0.08 + 0.42 * x})` : `rgba(240,80,90,${0.08 + 0.42 * -x})`
}

export function PerformanceBoard({ title, ids, names, description, usage, defaultPeriod = '365' }: {
  title: string
  /** asset ids (uses `${id}.price` and `${id}.risk.trend`) or full series ids containing a dot */
  ids: string[]
  names?: Record<string, string>
  description?: ReactNode
  usage?: ReactNode
  defaultPeriod?: string
}) {
  const sid = (id: string) => (id.includes('.') ? id : `${id}.price`)
  const want = useMemo(() => ids.flatMap((id) => (id.includes('.') ? [id] : [`${id}.price`, `${id}.risk.trend`])), [ids])
  const { data, error, loading } = useSeries(want)
  const [sort, setSort] = useState<{ k: ColKey; desc: boolean }>({ k: 'y1', desc: true })
  const [period, setPeriod] = useState(defaultPeriod)
  const [hidden, setHidden] = useState<string[]>([])
  const nameOf = (id: string) => names?.[id] ?? (id.includes('.') ? data?.[id]?.meta?.name ?? id : assetLabel(id))

  const rows: Row[] = useMemo(() => {
    if (!data) return []
    return ids.map((id) => {
      const p = data[sid(id)]?.data ?? []
      const l = last(p)
      const yr = p.filter(([t]) => l && t >= l[0] - 365 * DAY)
      const hi = yr.length ? Math.max(...yr.map(([, v]) => v)) : undefined
      const row: Row = { id, name: nameOf(id), price: l?.[1], asOf: l?.[0], dd: l && hi ? (l[1] / hi - 1) * 100 : undefined,
        risk: last(data[`${id}.risk.trend`]?.data ?? [])?.[1] }
      for (const c of COLS) row[c.key] = p.length ? ret(p, c.days, c.key === 'y3' || c.key === 'y5') : undefined
      return row
    })
  }, [data, ids]) // eslint-disable-line react-hooks/exhaustive-deps

  const scales = useMemo(() => Object.fromEntries(COLS.map((c) => {
    const vals = rows.map((r) => Math.abs(Number(r[c.key]))).filter(Number.isFinite).sort((a, b) => a - b)
    return [c.key, vals.length ? vals[Math.floor(vals.length * 0.8)] || vals[vals.length - 1] : 0]
  })), [rows])

  const sorted = useMemo(() => [...rows].sort((a, b) => {
    const av = a[sort.k], bv = b[sort.k]
    if (sort.k === 'name') return String(av).localeCompare(String(bv)) * (sort.desc ? -1 : 1)
    const x = typeof av === 'number' ? av : -Infinity, y = typeof bv === 'number' ? bv : -Infinity
    return sort.desc ? y - x : x - y
  }), [rows, sort])

  const option = useMemo(() => {
    if (!data) return null
    const lines = ids.filter((id) => !hidden.includes(id)).map((id, i) => {
      const p = data[sid(id)]?.data ?? []
      const l = last(p)
      if (!l) return null
      const from = period === 'ytd' ? Date.UTC(new Date(l[0]).getUTCFullYear() - 1, 11, 31) : l[0] - Number(period) * DAY
      const seg = p.filter(([t]) => t >= from)
      const base = valueAt(p, from) ?? seg[0]?.[1]
      if (!base || seg.length < 2) return null
      return { name: nameOf(id), data: seg.map(([t, v]) => [t, (v / base) * 100] as Point), color: SERIES_COLORS[ids.indexOf(id) % SERIES_COLORS.length], width: 1.3, z: 3 + i }
    }).filter((x): x is NonNullable<typeof x> => !!x)
    return buildTimeOption({ lines, axes: [{ name: 'Rebased to 100' }] })
  }, [data, ids, period, hidden]) // eslint-disable-line react-hooks/exhaustive-deps

  const th = (k: ColKey, label: string, tip?: string) => (
    <th className={`pb-sort${sort.k === k ? ' on' : ''}`} title={tip ?? 'Click to sort'} onClick={() => setSort((s) => ({ k, desc: s.k === k ? !s.desc : true }))}>
      {label}{sort.k === k ? (sort.desc ? ' ▾' : ' ▴') : ''}
    </th>
  )
  const latest = rows.reduce((a, r) => Math.max(a, r.asOf ?? 0), 0)

  return (
    <ChartCard title={title} subtitle={latest ? `Prices to ${fmtDate(latest)} · click a row to hide / show it on the chart · click a heading to sort` : undefined}
      loading={loading} error={error} description={description} usage={usage}
      controls={<Toggle label="Chart period" value={period} options={PERIODS} onChange={setPeriod} />}>
      <div className="pb-wrap">
        <table className="table pb-table">
          <thead>
            <tr>
              {th('name', 'Asset')}
              <th>Price</th>
              {COLS.map((c) => th(c.key, c.label, c.key === 'y3' || c.key === 'y5' ? 'Annualised return' : undefined))}
              {th('dd', 'From 1Y high', 'Distance below the highest close of the last year')}
              {th('risk', 'Trend risk', 'Expanding percentile of the price vs its 200-week average (0 = cheapest, 1 = most stretched)')}
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => {
              const off = hidden.includes(r.id)
              const color = SERIES_COLORS[ids.indexOf(r.id) % SERIES_COLORS.length]
              return (
                <tr key={r.id} className={off ? 'pb-off' : ''} onClick={() => setHidden((h) => (off ? h.filter((x) => x !== r.id) : [...h, r.id]))}>
                  <td><span className="lw-dot" style={{ background: off ? '#3a3c42' : color }} />{r.name}</td>
                  <td className="num">{r.price === undefined ? '—' : r.price >= 1000 ? fmtNum(r.price, 0) : r.price >= 10 ? r.price.toFixed(2) : r.price.toFixed(4)}</td>
                  {COLS.map((c) => {
                    const v = r[c.key] as number | undefined
                    return <td key={c.key} className="num" style={{ background: heat(v, scales[c.key]) }}>{v === undefined ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`}</td>
                  })}
                  <td className="num" style={{ background: heat(r.dd, 25) }}>{r.dd === undefined ? '—' : `${r.dd.toFixed(1)}%`}</td>
                  <td className="num" style={{ background: r.risk === undefined ? undefined : heat(r.risk - 0.5, 0.5, true) }}>{r.risk === undefined ? '—' : r.risk.toFixed(2)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {option && <EChart option={option} height={460} />}
    </ChartCard>
  )
}
