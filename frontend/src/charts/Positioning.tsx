import { useMemo, useState } from 'react'
import { ChartCard } from '../components/ChartCard'
import { Select, Toggle } from '../components/controls'
import { EChart } from '../components/EChart'
import { C } from '../lib/colors'
import { fmtDate } from '../lib/format'
import { last, valueAt } from '../lib/series'
import { useSeries } from '../lib/useSeries'
import { StackedChart, type StackedConfig } from './StackedChart'

/* CFTC Commitments of Traders: who is crowded into which futures market. Data: backend/app/sources/misc.py (cot_series),
   COT index in backend/app/compute.py (compute_cot). */

type Sector = 'Energy' | 'Metals' | 'Agriculture' | 'Stock Indices' | 'Volatility' | 'Rates' | 'Currencies' | 'Crypto'
interface Market { key: string; name: string; sector: Sector; price: string; inverse?: boolean; priceName?: string }

export const COT_MARKETS: Market[] = [
  { key: 'wti', name: 'WTI Crude Oil', sector: 'Energy', price: 'wti.price' }, { key: 'brent', name: 'Brent Crude Oil', sector: 'Energy', price: 'brent.price' },
  { key: 'natgas', name: 'Natural Gas', sector: 'Energy', price: 'natgas.price' }, { key: 'rbob', name: 'RBOB Gasoline', sector: 'Energy', price: 'rbob.price' },
  { key: 'heatoil', name: 'Heating Oil / Diesel', sector: 'Energy', price: 'heatoil.price' },
  { key: 'gold', name: 'Gold', sector: 'Metals', price: 'gold.price' }, { key: 'silver', name: 'Silver', sector: 'Metals', price: 'silver.price' },
  { key: 'platinum', name: 'Platinum', sector: 'Metals', price: 'platinum.price' }, { key: 'palladium', name: 'Palladium', sector: 'Metals', price: 'palladium.price' },
  { key: 'copper', name: 'Copper', sector: 'Metals', price: 'copper.price' },
  { key: 'corn', name: 'Corn', sector: 'Agriculture', price: 'corn.price' }, { key: 'wheat', name: 'Wheat (SRW)', sector: 'Agriculture', price: 'wheat.price' },
  { key: 'soybeans', name: 'Soybeans', sector: 'Agriculture', price: 'soybeans.price' }, { key: 'coffee', name: 'Coffee', sector: 'Agriculture', price: 'coffee.price' },
  { key: 'cocoa', name: 'Cocoa', sector: 'Agriculture', price: 'cocoa.price' }, { key: 'sugar', name: 'Sugar', sector: 'Agriculture', price: 'sugar.price' },
  { key: 'cotton', name: 'Cotton', sector: 'Agriculture', price: 'cotton.price' }, { key: 'cattle', name: 'Live Cattle', sector: 'Agriculture', price: 'cattle.price' },
  { key: 'spx', name: 'S&P 500 E-mini', sector: 'Stock Indices', price: 'spx.price' }, { key: 'ndx', name: 'Nasdaq-100 E-mini', sector: 'Stock Indices', price: 'ndx.price' },
  { key: 'vix', name: 'VIX Futures', sector: 'Volatility', price: 'vix.price' },
  { key: 'ust10', name: '10-Year Treasury Note', sector: 'Rates', price: 'fred.DGS10', inverse: true, priceName: '10Y yield % (inverted: up = bond prices up)' },
  { key: 'ust2', name: '2-Year Treasury Note', sector: 'Rates', price: 'fred.DGS2', inverse: true, priceName: '2Y yield % (inverted: up = bond prices up)' },
  { key: 'dxy', name: 'US Dollar Index', sector: 'Currencies', price: 'dxy.price' }, { key: 'eur', name: 'Euro', sector: 'Currencies', price: 'eurusd.price', priceName: 'EUR/USD' },
  { key: 'jpy', name: 'Japanese Yen', sector: 'Currencies', price: 'fred.DEXJPUS', inverse: true, priceName: 'USD/JPY (inverted: up = stronger yen)' },
  { key: 'gbp', name: 'British Pound', sector: 'Currencies', price: 'gbpusd.price', priceName: 'GBP/USD' },
  { key: 'btc', name: 'Bitcoin (CME)', sector: 'Crypto', price: 'btc.price' }, { key: 'eth', name: 'Ether (CME)', sector: 'Crypto', price: 'eth.price' },
]
const FINANCIAL = new Set<Sector>(['Stock Indices', 'Volatility', 'Rates', 'Currencies', 'Crypto'])
const SECTORS: Sector[] = ['Energy', 'Metals', 'Agriculture', 'Stock Indices', 'Volatility', 'Rates', 'Currencies', 'Crypto']
const WEEK = 7 * 86_400_000

const signal = (v?: number) => (v === undefined ? '' : v >= 80 ? 'Crowded long' : v <= 20 ? 'Crowded short' : v >= 65 ? 'Leaning long' : v <= 35 ? 'Leaning short' : 'Neutral')
const sigColor = (v?: number) => (v === undefined ? undefined : v >= 80 ? C.red : v <= 20 ? C.blue : v >= 65 ? '#f5a524' : v <= 35 ? C.cyan : C.muted)

function detailCfg(m: Market, start: string): StackedConfig {
  const fin = FINANCIAL.has(m.sector)
  return {
    title: `${m.name}: Futures Positioning`, start, height: 820, headline: `cot.${m.key}.index`,
    panels: [
      { lines: [{ id: m.price, name: m.priceName ?? `${m.name} price`, color: C.yellow }], axis: { name: 'price', log: !m.inverse, inverse: m.inverse }, weight: 1.3 },
      { lines: [{ id: `cot.${m.key}.spec_net_pct`, name: 'Speculators net % of OI', color: C.orange, area: true },
        ...(fin ? [] : [{ id: `cot.${m.key}.mm_net_pct`, name: 'Managed money net % of OI (from 2006)', color: C.purple }])], axis: { name: '% of OI' }, hLines: [0] },
      { lines: [{ id: `cot.${m.key}.index`, name: 'COT index (speculators, 3-year range)', color: C.red, step: true },
        ...(fin ? [] : [{ id: `cot.${m.key}.mm_index`, name: 'COT index (managed money)', color: C.purple, hidden: true, step: true }])], axis: { name: '0–100', min: 0, max: 100 }, hLines: [20, 80] },
      { lines: [{ id: `cot.${m.key}.comm_net_pct`, name: 'Hedgers (commercials) net % of OI', color: C.cyan },
        ...(fin ? [] : [{ id: `cot.${m.key}.pm_net_pct`, name: 'Producers & merchants net % of OI', color: C.green, hidden: true }])], axis: { name: '% of OI' }, hLines: [0] },
    ],
    description: `Weekly CFTC Commitments of Traders for ${m.name} futures (as of Tuesday, published Friday). Speculators are the large non-commercial traders; hedgers are the commercials who produce or use the commodity.${fin ? ' In financial futures, the non-commercial group also holds hedge funds\' basis trades (long cash, short futures), so their net short is partly arbitrage rather than a bearish bet.' : ' Managed money (hedge funds and CTAs) comes from the disaggregated report, which starts in 2006.'}`,
    usage: 'The COT index places this week\'s speculator position in its own 3-year range. Above 80 means speculators are as long as they have been in 3 years; below 20, as short. Extremes are contrarian: they show who is left to buy or sell. Hedgers usually take the opposite side, so their positioning at an extreme tends to be the "smart money" read.',
  }
}

export function Positioning() {
  const ids = useMemo(() => COT_MARKETS.flatMap((m) => [`cot.${m.key}.index`, `cot.${m.key}.spec_net_pct`, ...(FINANCIAL.has(m.sector) ? [] : [`cot.${m.key}.mm_index`])]), [])
  const { data, error, loading } = useSeries(ids)
  const [sel, setSel] = useState('gold')
  const [start, setStart] = useState('2006-01-01')
  const market = COT_MARKETS.find((m) => m.key === sel) ?? COT_MARKETS[0]

  const rows = useMemo(() => {
    if (!data) return []
    return COT_MARKETS.map((m) => {
      const idx = data[`cot.${m.key}.index`]?.data ?? []
      const net = data[`cot.${m.key}.spec_net_pct`]?.data ?? []
      const l = last(net)
      const prev = l ? valueAt(net, l[0] - WEEK) : undefined
      const yr = net.filter(([t]) => l && t >= l[0] - 3 * 52 * WEEK).map(([, v]) => v)
      return { ...m, idx: last(idx)?.[1], mm: last(data[`cot.${m.key}.mm_index`]?.data ?? [])?.[1], net: l?.[1], chg: l && prev !== undefined ? l[1] - prev : undefined,
        asOf: l?.[0], lo: yr.length ? Math.min(...yr) : undefined, hi: yr.length ? Math.max(...yr) : undefined }
    })
  }, [data])

  const bars = useMemo(() => {
    if (!rows.length) return null
    const ordered = [...rows].reverse()
    return {
      backgroundColor: 'transparent', animation: false,
      grid: { left: 150, right: 40, top: 24, bottom: 30 },
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, formatter: (p: { name: string; value: number }[]) => `${p[0].name}<br/>COT index <b>${p[0].value?.toFixed(0)}</b> · ${signal(p[0].value)}` },
      xAxis: { type: 'value', min: 0, max: 100, axisLabel: { color: C.muted }, splitLine: { lineStyle: { color: C.grid } } },
      yAxis: { type: 'category', data: ordered.map((r) => r.name), axisLabel: { color: C.text, fontSize: 11 }, axisTick: { show: false } },
      series: [{
        type: 'bar', barWidth: '62%', data: ordered.map((r) => ({ value: r.idx, itemStyle: { color: sigColor(r.idx), borderRadius: 2 } })),
        label: { show: true, position: 'right', color: C.text, fontSize: 10, formatter: (p: { value: number }) => (p.value === undefined ? '' : p.value.toFixed(0)) },
        markLine: { silent: true, symbol: 'none', label: { color: C.muted, fontSize: 10 }, lineStyle: { type: 'dashed', color: '#555' }, data: [{ xAxis: 20 }, { xAxis: 80 }] },
      }],
    }
  }, [rows])

  const asOf = rows.reduce((a, r) => Math.max(a, r.asOf ?? 0), 0)
  const extremes = rows.filter((r) => r.idx !== undefined && (r.idx >= 80 || r.idx <= 20))
  return (
    <>
      <ChartCard title="Futures Positioning: Who Is Crowded? (CFTC COT)"
        subtitle={asOf ? `Positions as of ${fmtDate(asOf)} · ${extremes.length} of ${rows.length} markets at a 3-year extreme · click a row to chart it below` : undefined}
        loading={loading} error={error}
        description={<>
          <p>Every week the US Commodity Futures Trading Commission publishes how large traders are positioned in each futures market. This page ranks 29 markets by the <b>COT index</b>: where speculators&apos; net position (longs minus shorts, as a share of open interest) sits in its own 3-year range, from 0 (most short in 3 years) to 100 (most long).</p>
          <p>Data: CFTC Commitments of Traders, futures only. Legacy report for speculators and hedgers (from 1986 for most markets) and the disaggregated report for managed money (commodities, from 2006).</p>
        </>}
        usage={<p>Positioning is a contrarian, slow signal. When speculators are crowded long (80+), there are few buyers left and bad news hits harder; crowded short (20 or below) sets up short-covering rallies. It works best combined with price turning: an extreme alone can last for months. This is not one of Cowen&apos;s own tools, but it is standard on professional commodity desks.</p>}>
        {bars && <EChart option={bars} height={rows.length * 21 + 50} />}
        <div className="pb-wrap" style={{ padding: '0 12px' }}>
          <table className="table pb-table">
            <thead><tr><th>Market</th><th>Sector</th><th className="num">Speculators net % OI</th><th className="num">Week change</th><th className="num">3-yr range</th><th className="num">COT index</th><th className="num">Managed money index</th><th>Read</th></tr></thead>
            <tbody>
              {SECTORS.flatMap((sec) => rows.filter((r) => r.sector === sec)).map((r) => (
                <tr key={r.key} onClick={() => setSel(r.key)} style={r.key === sel ? { background: 'rgba(59,142,234,0.12)' } : undefined}>
                  <td>{r.name}</td>
                  <td className="muted">{r.sector}</td>
                  <td className="num">{r.net === undefined ? '—' : `${r.net >= 0 ? '+' : ''}${r.net.toFixed(1)}%`}</td>
                  <td className="num">{r.chg === undefined ? '—' : `${r.chg >= 0 ? '+' : ''}${r.chg.toFixed(1)}pp`}</td>
                  <td className="num muted">{r.lo === undefined ? '—' : `${r.lo.toFixed(0)} to ${r.hi!.toFixed(0)}`}</td>
                  <td className="num" style={{ color: sigColor(r.idx), fontWeight: 600 }}>{r.idx === undefined ? '—' : r.idx.toFixed(0)}</td>
                  <td className="num">{r.mm === undefined ? '—' : r.mm.toFixed(0)}</td>
                  <td style={{ color: sigColor(r.idx) }}>{signal(r.idx)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </ChartCard>
      <div style={{ height: 18 }} />
      <StackedChart key={`${market.key}-${start}`} cfg={detailCfg(market, start)}
        controls={<>
          <Select label="Market" value={sel} options={COT_MARKETS.map((m) => ({ value: m.key, label: `${m.name} (${m.sector})` }))} onChange={setSel} width={240} />
          <Toggle label="From" value={start} options={[{ value: '1990-01-01', label: '1990' }, { value: '2006-01-01', label: '2006' }, { value: '2018-01-01', label: '2018' }, { value: '2023-01-01', label: '2023' }]} onChange={setStart} />
        </>} />
    </>
  )
}

