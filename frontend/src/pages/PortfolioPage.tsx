import { useEffect, useMemo, useState } from 'react'
import type { Point } from '../api'
import { ChartCard } from '../components/ChartCard'
import { Toggle } from '../components/controls'
import { EChart } from '../components/EChart'
import { Gauge } from '../components/Gauge'
import { ASSETS, assetLabel } from '../lib/assets'
import { baseOption, buildTimeOption, usdFmt } from '../lib/chartKit'
import { C, SERIES_COLORS, riskColor, riskLabel } from '../lib/colors'
import { fmtDate, fmtNum, fmtUsd } from '../lib/format'
import { DAY, last, valueAt } from '../lib/series'
import { useSeries } from '../lib/useSeries'
import { HelpField, Stat } from './ExitPage'
import './tools.css'

/* eslint-disable @typescript-eslint/no-explicit-any */

interface Holding { asset: string; amount: number }

const STORE_KEY = 'cyclescope.portfolio.v1'
const DEFAULT: Holding[] = [{ asset: 'btc', amount: 0.5 }, { asset: 'eth', amount: 4 }, { asset: 'gold', amount: 5 }]

function loadHoldings(): Holding[] {
  try {
    const raw = localStorage.getItem(STORE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Holding[]
      if (Array.isArray(parsed)) return parsed.filter((h) => ASSETS.some((a) => a.id === h.asset))
    }
  } catch { /* ignore corrupt storage */ }
  return DEFAULT
}

export function PortfolioPage() {
  const [holdings, setHoldings] = useState<Holding[]>(loadHoldings)
  const [btcModel, setBtcModel] = useState<'summary' | 'trend'>('summary')
  useEffect(() => { localStorage.setItem(STORE_KEY, JSON.stringify(holdings)) }, [holdings])

  const uniq = useMemo(() => [...new Set(holdings.map((h) => h.asset))].sort(), [holdings])
  const ids = useMemo(() => {
    const s = uniq.flatMap((a) => [`${a}.price`, `${a}.risk.trend`])
    if (uniq.includes('btc')) s.push('btc.risk.summary')
    return s
  }, [uniq])
  const { data, error, loading } = useSeries(ids)

  const riskSeries = (asset: string): Point[] =>
    (asset === 'btc' && btcModel === 'summary' ? data?.['btc.risk.summary']?.data : data?.[`${asset}.risk.trend`]?.data) ?? []

  const rows = useMemo(() => {
    if (!data) return null
    return holdings.map((h, i) => {
      const p = last(data[`${h.asset}.price`]?.data ?? [])
      const r = last(riskSeries(h.asset))
      return { i, ...h, price: p?.[1], priceDate: p?.[0], value: p ? p[1] * h.amount : undefined, risk: r?.[1] }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, holdings, btcModel])

  const summary = useMemo(() => {
    if (!rows) return null
    const valued = rows.filter((r) => r.value !== undefined && r.value > 0)
    const withRisk = valued.filter((r) => r.risk !== undefined)
    const total = valued.reduce((s, r) => s + r.value!, 0)
    const riskBase = withRisk.reduce((s, r) => s + r.value!, 0)
    const wr = riskBase > 0 ? withRisk.reduce((s, r) => s + r.value! * r.risk!, 0) / riskBase : undefined
    return { total, wr, excluded: valued.length - withRisk.length, coverage: total ? riskBase / total : 0 }
  }, [rows])

  const pieOption = useMemo(() => {
    if (!rows || !summary?.total) return null
    const items = rows.filter((r) => r.value && r.value > 0)
    const opt: any = baseOption({ zoom: false })
    delete opt.dataZoom
    opt.toolbox = { ...opt.toolbox, feature: { saveAsImage: opt.toolbox.feature.saveAsImage } }
    opt.tooltip = {
      ...opt.tooltip, trigger: 'item',
      formatter: (p: any) => `<b>${p.name}</b><br/>Value: ${fmtUsd(p.value)} (${p.percent.toFixed(1)}%)`,
    }
    opt.legend = { ...opt.legend, data: items.map((r) => assetLabel(r.asset)) }
    opt.series = [{
      type: 'pie', name: 'Allocation by value', radius: ['42%', '70%'], center: ['50%', '46%'],
      itemStyle: { borderColor: C.panel, borderWidth: 2 },
      label: { color: C.text, fontSize: 11, formatter: (p: any) => `${p.name}\n${p.percent.toFixed(1)}%` },
      labelLine: { lineStyle: { color: '#55575d' } },
      data: items.map((r, k) => ({ name: assetLabel(r.asset), value: r.value, itemStyle: { color: SERIES_COLORS[k % SERIES_COLORS.length] } })),
    }]
    return opt
  }, [rows, summary])

  // Weighted risk through time for today's holdings (constant amounts).
  const historyOption = useMemo(() => {
    if (!data || !rows) return null
    const usable = holdings.filter((h) => h.amount > 0 && riskSeries(h.asset).length && (data[`${h.asset}.price`]?.data.length ?? 0))
    if (!usable.length) return null
    const start = Math.max(...usable.map((h) => riskSeries(h.asset)[0][0]))
    const end = Math.max(...usable.map((h) => last(data[`${h.asset}.price`].data)![0]))
    const risk: Point[] = []
    const value: Point[] = []
    for (let t = start; t <= end; t += DAY) {
      let v = 0
      let vr = 0
      for (const h of usable) {
        const p = valueAt(data[`${h.asset}.price`].data, t)
        const r = valueAt(riskSeries(h.asset), t)
        if (p === undefined || r === undefined) continue
        v += p * h.amount
        vr += p * h.amount * r
      }
      if (v > 0) { risk.push([t, vr / v]); value.push([t, v]) }
    }
    return buildTimeOption({
      lines: [
        { name: 'Portfolio value (today\'s holdings)', data: value, axis: 0, color: C.blue, width: 1.2 },
        { name: 'Weighted risk', data: risk, axis: 1, color: C.red, width: 1.4 },
      ],
      axes: [
        { name: 'Portfolio value (USD)', log: true, format: usdFmt },
        { name: 'Weighted risk (0–1)', min: 0, max: 1, format: (v: number) => v.toFixed(1) },
      ],
      hLines: [
        { y: 0.8, axis: 1, label: 'High risk (0.8)', color: '#e8243a' },
        { y: 0.2, axis: 1, label: 'Low risk (0.2)', color: '#1f7bff' },
      ],
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, rows, holdings, btcModel])

  const update = (i: number, patch: Partial<Holding>) => setHoldings((hs) => hs.map((h, k) => (k === i ? { ...h, ...patch } : h)))
  const remove = (i: number) => setHoldings((hs) => hs.filter((_, k) => k !== i))
  const add = () => setHoldings((hs) => [...hs, { asset: ASSETS.find((a) => !hs.some((h) => h.asset === a.id))?.id ?? 'btc', amount: 1 }])

  return (
    <ChartCard
      title="Portfolio Weighted Risk"
      subtitle={summary ? `Total value ${fmtUsd(summary.total)} · weighted risk ${summary.wr !== undefined ? summary.wr.toFixed(3) : '—'}` : undefined}
      loading={loading && ids.length > 0}
      error={error}
      controls={<>
        {uniq.includes('btc') && (
          <HelpField help="Summary = average of price and on-chain risk; Trend = same model as every other asset.">
            <Toggle label="Bitcoin risk model" value={btcModel} options={[{ value: 'summary', label: 'BTC summary risk' }, { value: 'trend', label: 'Trend risk' }]} onChange={setBtcModel} />
          </HelpField>
        )}
      </>}
      description={<p>Your holdings' risk, weighted by today's market value: <code>Σ(amount × price × risk) ÷ Σ(amount × price)</code>. Risk is each asset's 0–1 trend risk (its percentile of price ÷ 200-week SMA); Bitcoin can use the BTC summary risk instead. Holdings are saved only in this browser (localStorage) and never sent to the server.</p>}
      usage="Assets without enough history for a risk reading (under about four years) count towards total value but are left out of the weighted risk. The history chart applies today's amounts to past prices, so it shows how risky this mix would have looked at each date, not your actual past portfolio."
    >
      <div className="tool-section">Holdings</div>
      <div className="tool-note">Pick an asset and enter how many units you hold (coins, ounces for metals, index points/shares for stocks and ETFs). Changes save automatically.</div>
      <table className="table tool-table">
        <thead><tr>
          <th>Asset</th><th className="num">Amount held</th><th className="num">Price</th><th className="num">Value</th>
          <th className="num">Share</th><th className="num">Risk</th><th>Level</th><th></th>
        </tr></thead>
        <tbody>
          {holdings.map((h, i) => {
            const r = rows?.[i]
            return (
              <tr key={i}>
                <td>
                  <select className="tool-input" value={h.asset} onChange={(e) => update(i, { asset: e.target.value })} aria-label="Asset">
                    {ASSETS.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                  </select>
                </td>
                <td className="num">
                  <input className="tool-input" type="number" min={0} step="any" style={{ width: 110, textAlign: 'right' }} value={h.amount}
                    aria-label="Amount held" onChange={(e) => update(i, { amount: Math.max(0, Number(e.target.value)) })} />
                </td>
                <td className="num" title={r?.priceDate ? `as of ${fmtDate(r.priceDate)}` : undefined}>{fmtUsd(r?.price)}</td>
                <td className="num">{fmtUsd(r?.value)}</td>
                <td className="num">{r?.value && summary?.total ? `${((r.value / summary.total) * 100).toFixed(1)}%` : '—'}</td>
                <td className="num">
                  {r?.risk !== undefined
                    ? <span className="risk-chip" style={{ background: riskColor(r.risk) }}>{r.risk.toFixed(3)}</span>
                    : <span style={{ color: C.muted }}>n/a</span>}
                </td>
                <td>{r?.risk !== undefined ? riskLabel(r.risk) : '—'}</td>
                <td><button className="tool-btn-sm" onClick={() => remove(i)} title="Remove this holding">Remove</button></td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <div style={{ margin: '0 10px 12px' }}><button className="btn" onClick={add}>+ Add holding</button></div>

      {summary && summary.total > 0 && (
        <div className="tool-row" style={{ margin: '0 10px' }}>
          <div className="tool-side">
            <Gauge value={summary.wr} title="Portfolio weighted risk"
              sub={summary.excluded ? `${summary.excluded} holding(s) without risk excluded (${(summary.coverage * 100).toFixed(0)}% of value covered)` : 'All holdings covered'} />
            <div className="tool-stats" style={{ margin: '10px 0 0', gridTemplateColumns: '1fr' }}>
              <Stat label="Total value" value={fmtUsd(summary.total)} sub={`${holdings.length} holding(s)`} />
            </div>
          </div>
          <div className="tool-grow">
            <div className="tool-section" style={{ marginTop: 0 }}>Allocation by value</div>
            {pieOption && <EChart option={pieOption} height={320} />}
          </div>
        </div>
      )}
      {historyOption && (
        <>
          <div className="tool-section">Weighted risk through time (today's holdings)</div>
          <EChart option={historyOption} height={440} />
        </>
      )}
      {!holdings.length && <div className="state">Add a holding to get started.</div>}
      {rows && rows.some((r) => r.price === undefined) && <div className="tool-warn">Some assets have no price data yet: {fmtNum(rows.filter((r) => r.price === undefined).length, 0)} holding(s).</div>}
    </ChartCard>
  )
}
