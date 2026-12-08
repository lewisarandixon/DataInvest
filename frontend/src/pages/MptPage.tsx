import { useMemo, useState } from 'react'
import { ChartCard } from '../components/ChartCard'
import { DateField, MultiSelect, NumberField, Select, Toggle } from '../components/controls'
import { EChart } from '../components/EChart'
import { ASSET_OPTS, assetLabel, isCrypto } from '../lib/assets'
import { baseOption, buildTimeOption } from '../lib/chartKit'
import { C, SERIES_COLORS } from '../lib/colors'
import { fmtDate, fmtNum } from '../lib/format'
import {
  alignPrices, backtest, curveStats, efficientFrontier, moments, periodsPerYear, randomPortfolios, returnsOf,
  type PortfolioStats, type Rebalance,
} from '../lib/portfolio'
import { DAY, last } from '../lib/series'
import { useSeries } from '../lib/useSeries'
import { HelpField, Stat } from './ExitPage'
import './tools.css'

/* eslint-disable @typescript-eslint/no-explicit-any */

const pct = (v: number, d = 1) => (Number.isFinite(v) ? `${(v * 100).toFixed(d)}%` : '—')

const PICK_COLORS = { sharpe: C.orange, sortino: C.purple, minvol: C.cyan, equal: C.muted }

export function MptPage() {
  const [assets, setAssets] = useState<string[]>(['btc', 'eth', 'spx', 'gold'])
  const [from, setFrom] = useState('2019-01-01')
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10))
  const [freq, setFreq] = useState<'daily' | 'weekly'>('daily')
  const [rfMode, setRfMode] = useState<'fred' | 'manual'>('fred')
  const [rfManual, setRfManual] = useState(4)
  const [caps, setCaps] = useState<Record<string, number>>({})
  const [holdout, setHoldout] = useState<'on' | 'off'>('on')
  const [rebalance, setRebalance] = useState<Rebalance>('monthly')
  const [feeBps, setFeeBps] = useState(10)

  const valid = assets.length >= 2 && assets.length <= 8
  const ids = useMemo(() => (valid ? [...assets.map((a) => `${a}.price`), 'fred.DTB3'] : ['fred.DTB3']), [assets, valid])
  const { data, error, loading } = useSeries(ids)

  const rfLatest = data ? last(data['fred.DTB3']?.data ?? [])?.[1] : undefined
  const rf = (rfMode === 'fred' ? rfLatest ?? 0 : rfManual) / 100

  const result = useMemo(() => {
    if (!data || !valid) return null
    const series = assets.map((a) => data[`${a}.price`]?.data ?? [])
    const missing = assets.filter((_, i) => !series[i].length)
    if (missing.length) return { error: `No price data for ${missing.map(assetLabel).join(', ')}.` }
    const aligned = alignPrices(series, Date.parse(from), Date.parse(to), freq)
    if (aligned.dates.length < 60) return { error: 'Not enough overlapping history for these assets and dates (need at least 60 common observations).' }
    const ppy = freq === 'weekly' ? 52.18 : periodsPerYear(aligned.dates)
    // Split: fit window vs holdout (last 365 days).
    const lastT = aligned.dates[aligned.dates.length - 1]
    const split = holdout === 'on' ? lastT - 365 * DAY : Infinity
    const fitIdx = aligned.dates.findIndex((t) => t > split)
    const fitEnd = fitIdx === -1 ? aligned.dates.length : fitIdx
    if (fitEnd < 60) return { error: 'The fit window before the 365-day holdout is too short. Move the start date earlier or turn the holdout off.' }
    const fitPrices = aligned.prices.slice(0, fitEnd)
    const m = moments(returnsOf(fitPrices))
    const capArr = assets.map((a) => Math.min(1, Math.max(0, (caps[a] ?? 100) / 100)))
    if (capArr.reduce((x, y) => x + y, 0) < 1 - 1e-9) return { error: 'The weight caps add up to less than 100%, so no fully invested portfolio fits. Raise some caps.' }
    const count = assets.length >= 3 ? 15000 : 5000
    const ps = randomPortfolios(assets.length, count, capArr, m, ppy, rf)
    const frontier = efficientFrontier(ps)
    const pick = (f: (p: PortfolioStats) => number) => ps.reduce((a, b) => (f(b) > f(a) ? b : a))
    const best = {
      sharpe: pick((p) => p.sharpe),
      sortino: pick((p) => p.sortino),
      minvol: pick((p) => -p.vol),
      equal: ps[0], // first seed is equal weight (after caps)
    }
    let hold: null | { curves: Record<keyof typeof best, any>; ppy: number; start: number } = null
    if (holdout === 'on' && fitEnd < aligned.dates.length - 5) {
      const hAligned = { dates: aligned.dates.slice(fitEnd - 1), prices: aligned.prices.slice(fitEnd - 1) }
      const curves = Object.fromEntries((Object.keys(best) as (keyof typeof best)[]).map((k) => {
        const c = backtest(hAligned, best[k].w, rebalance, feeBps)
        return [k, { curve: c, ...curveStats(c, ppy) }]
      })) as Record<keyof typeof best, any>
      hold = { curves, ppy, start: hAligned.dates[0] }
    }
    const fitFrom = aligned.dates[0]
    const fitTo = aligned.dates[fitEnd - 1]
    return { ps, frontier, best, hold, ppy, fitFrom, fitTo, n: fitEnd, count: ps.length }
  }, [data, valid, assets, from, to, freq, holdout, caps, rf, rebalance, feeBps])

  const scatterOption = useMemo(() => {
    if (!result || 'error' in result) return null
    const { ps, frontier, best } = result
    const opt: any = baseOption({ zoom: false })
    opt.grid = { ...opt.grid, left: 76, right: 110, bottom: 64 }
    const axis = (name: string) => ({
      type: 'value', name, nameLocation: 'middle', nameGap: 44, scale: true,
      axisLine: { lineStyle: { color: '#3a3b40' } }, axisLabel: { color: C.muted, fontSize: 11, formatter: (v: number) => `${(v * 100).toFixed(0)}%` },
      splitLine: { lineStyle: { color: C.grid } }, nameTextStyle: { color: C.muted, fontSize: 11 },
    })
    opt.xAxis = { ...axis('Annualised volatility (%)'), nameGap: 30 }
    opt.yAxis = axis('Annualised return (%)')
    const sharpes = ps.map((p) => p.sharpe)
    opt.visualMap = {
      type: 'continuous', seriesIndex: 0, dimension: 2, right: 6, top: 'middle', itemHeight: 180, calculable: false,
      min: Math.min(...sharpes), max: Math.max(...sharpes), precision: 2,
      text: ['Sharpe high', 'low'], textStyle: { color: C.muted, fontSize: 10 },
      inRange: { color: ['#1f3cff', '#16b4f0', '#3ee08f', '#f2e33a', '#ff6a2b', '#e8243a'] },
    }
    const label = (name: string) => ({ show: true, formatter: name, position: 'right', color: C.text, fontSize: 11, fontWeight: 600 })
    const markers = [
      { key: 'sharpe', name: 'Max Sharpe', symbol: 'diamond' },
      { key: 'sortino', name: 'Max Sortino', symbol: 'triangle' },
      { key: 'minvol', name: 'Min volatility', symbol: 'rect' },
      { key: 'equal', name: 'Equal weight', symbol: 'circle' },
    ] as const
    opt.legend = { ...opt.legend, data: ['Random portfolios', 'Efficient frontier', ...markers.map((m) => m.name)] }
    opt.tooltip = {
      ...opt.tooltip,
      trigger: 'item',
      formatter: (p: any) => {
        const w: number[] | undefined = p.data?.w ?? (p.seriesIndex === 0 ? ps[p.dataIndex]?.w : undefined)
        const [vol, ret, sh] = p.value ?? []
        const rows = w ? assets.map((a, i) => `<div style="display:flex;justify-content:space-between;gap:14px"><span>${assetLabel(a)}</span><b>${pct(w[i])}</b></div>`).join('') : ''
        return `<div style="font-size:11px;color:${C.muted};margin-bottom:4px">${p.seriesName}</div>`
          + `<div>Return <b>${pct(ret)}</b> · Vol <b>${pct(vol)}</b>${sh !== undefined ? ` · Sharpe <b>${fmtNum(sh, 2)}</b>` : ''}</div>${rows}`
      },
    }
    opt.series = [
      {
        type: 'scatter', name: 'Random portfolios', symbolSize: 3, large: false, progressive: 0,
        data: ps.map((p) => [p.vol, p.ret, p.sharpe]), itemStyle: { opacity: 0.75, color: C.blue },
      },
      {
        type: 'line', name: 'Efficient frontier', data: frontier, symbol: 'none', smooth: 0.3,
        lineStyle: { color: C.white, width: 2 }, itemStyle: { color: C.white }, z: 5,
      },
      ...markers.map((m) => ({
        type: 'scatter', name: m.name, symbol: m.symbol, symbolSize: 15, z: 10,
        itemStyle: { color: PICK_COLORS[m.key], borderColor: '#000', borderWidth: 1.5 },
        label: label(m.name),
        data: [{ value: [best[m.key].vol, best[m.key].ret, best[m.key].sharpe], w: best[m.key].w }],
      })),
    ]
    return opt
  }, [result, assets])

  const holdOption = useMemo(() => {
    if (!result || 'error' in result || !result.hold) return null
    const c = result.hold.curves
    return buildTimeOption({
      lines: [
        { name: 'Max Sharpe', data: c.sharpe.curve, color: PICK_COLORS.sharpe, width: 1.6 },
        { name: 'Max Sortino', data: c.sortino.curve, color: PICK_COLORS.sortino, width: 1.4 },
        { name: 'Min volatility', data: c.minvol.curve, color: PICK_COLORS.minvol, width: 1.4 },
        { name: 'Equal weight', data: c.equal.curve, color: C.white, width: 1.2, dashed: true },
      ],
      axes: [{ name: 'Portfolio value (start = 100)', format: (v: number) => v.toFixed(0) }],
      hLines: [{ y: 100, label: 'Start (100)', color: '#55575d' }],
    })
  }, [result])

  const err = result && 'error' in result ? result.error : null
  const ok = result && !('error' in result) ? result : null

  return (
    <ChartCard
      title="Modern Portfolio Theory — Random Portfolio Simulation"
      subtitle={ok ? `${ok.count.toLocaleString()} portfolios · fit ${fmtDate(ok.fitFrom)} → ${fmtDate(ok.fitTo)} (${ok.n} ${freq} observations, ${ok.ppy.toFixed(0)} per year) · risk-free ${pct(rf, 2)}` : undefined}
      loading={loading && valid}
      error={error}
      controls={<>
        <HelpField help="Choose 2–8 assets.">
          <MultiSelect label="Assets" values={assets} options={ASSET_OPTS} onChange={(v) => setAssets(v.slice(0, 8))} width={230} />
        </HelpField>
        <HelpField help="Start of the lookback window.">
          <DateField label="From" value={from} onChange={setFrom} />
        </HelpField>
        <HelpField help="End of the lookback window.">
          <DateField label="To" value={to} onChange={setTo} />
        </HelpField>
        <HelpField help="Daily uses only dates every asset traded; weekly samples every 7 days.">
          <Toggle label="Return frequency" value={freq} options={[{ value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }]} onChange={setFreq} />
        </HelpField>
        <HelpField help={rfMode === 'fred' ? `Latest 3-month T-bill (FRED DTB3): ${rfLatest !== undefined ? rfLatest.toFixed(2) + '%' : '—'}.` : 'Annual rate used for Sharpe and Sortino.'}>
          <Toggle label="Risk-free rate" value={rfMode} options={[{ value: 'fred', label: 'T-bill (DTB3)' }, { value: 'manual', label: 'Manual' }]} onChange={setRfMode} />
        </HelpField>
        {rfMode === 'manual' && (
          <HelpField help="Annual %, e.g. 4 = 4%.">
            <NumberField label="Risk-free rate (%)" value={rfManual} onChange={setRfManual} step={0.25} width={100} />
          </HelpField>
        )}
        <HelpField help="Fit on everything except the last 365 days, then test out-of-sample on them.">
          <Toggle label="Holdout test" value={holdout} options={[{ value: 'on', label: 'Last 365 days' }, { value: 'off', label: 'Off' }]} onChange={setHoldout} />
        </HelpField>
        {holdout === 'on' && <>
          <HelpField help="How often holdout portfolios are reset to target weights.">
            <Select label="Rebalance" value={rebalance} options={[{ value: 'none', label: 'Never (buy & hold)' }, { value: 'monthly', label: 'Monthly' }, { value: 'quarterly', label: 'Quarterly' }]} onChange={setRebalance} />
          </HelpField>
          <HelpField help="Charged on the value traded (1 bp = 0.01%).">
            <NumberField label="Trading fee (bps)" value={feeBps} onChange={(v) => setFeeBps(Math.max(0, v))} step={5} min={0} width={100} />
          </HelpField>
        </>}
      </>}
      description={<>
        <p>Generates {assets.length >= 3 ? '15,000' : '5,000'} random long-only portfolios of the chosen assets, scores each on annualised return, volatility, <b>Sharpe</b> ((return − risk-free) ÷ volatility) and <b>Sortino</b> ((return − risk-free) ÷ downside deviation), and plots them coloured by Sharpe. The white line is the <b>efficient frontier</b>: the best return found at each level of volatility.</p>
        <p><b>Mixed calendars:</b> in daily mode only dates on which every selected asset has a close are used, so with stocks or metals in the mix crypto's weekend moves are folded into Monday's return, and annualisation uses the number of observations actually present per year (≈365 for crypto only, ≈252 with stocks). Weekly mode samples every asset's last close on a 7-day grid (52 per year).</p>
      </>}
      usage="Returns are arithmetic means of simple returns, annualised; downside deviation uses the semicovariance of returns below zero. Optimal weights are very sensitive to the lookback window. Past returns, especially crypto's, do not predict future ones. Use the holdout to see how the 'optimal' mix did on data it never saw."
    >
      {!valid && <div className="tool-warn">Select between 2 and 8 assets.</div>}
      {valid && assets.length > 0 && (
        <>
          <div className="tool-section">Maximum weight per asset (%)</div>
          <div className="tool-caps">
            {assets.map((a) => (
              <NumberField key={a} label={assetLabel(a)} value={caps[a] ?? 100} min={0} max={100} step={5} width={74}
                onChange={(v) => setCaps((c) => ({ ...c, [a]: Math.min(100, Math.max(0, v)) }))} />
            ))}
          </div>
          <div className="tool-note">Caps limit how much of the portfolio any one asset can take (100% = no limit). Mixing {assets.filter(isCrypto).length} crypto and {assets.filter((a) => !isCrypto(a)).length} traditional asset(s).</div>
        </>
      )}
      {err && <div className="tool-warn">{err}</div>}
      {ok && (
        <>
          {scatterOption && <EChart option={scatterOption} height={520} />}
          <div className="tool-section">Selected portfolios (fit window)</div>
          <table className="table tool-table">
            <thead><tr>
              <th>Portfolio</th>
              {assets.map((a) => <th key={a} className="num">{assetLabel(a)}</th>)}
              <th className="num">Return (ann.)</th><th className="num">Volatility (ann.)</th><th className="num">Sharpe</th><th className="num">Sortino</th>
            </tr></thead>
            <tbody>
              {([['sharpe', 'Max Sharpe'], ['sortino', 'Max Sortino'], ['minvol', 'Min volatility'], ['equal', 'Equal weight']] as const).map(([k, name]) => {
                const p = ok.best[k]
                return (
                  <tr key={k}>
                    <td><span style={{ color: PICK_COLORS[k] === C.muted ? C.text : PICK_COLORS[k] }}>■</span> {name}</td>
                    {p.w.map((w, i) => <td key={i} className="num">{pct(w)}</td>)}
                    <td className="num">{pct(p.ret)}</td><td className="num">{pct(p.vol)}</td>
                    <td className="num">{fmtNum(p.sharpe, 2)}</td><td className="num">{fmtNum(p.sortino, 2)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {ok.hold && holdOption && (
            <>
              <div className="tool-section">Holdout test — last 365 days, out of sample ({rebalance === 'none' ? 'buy & hold' : `${rebalance} rebalance`}, {feeBps} bps fees)</div>
              <div className="tool-stats">
                {([['sharpe', 'Max Sharpe'], ['sortino', 'Max Sortino'], ['minvol', 'Min volatility'], ['equal', 'Equal weight']] as const).map(([k, name]) => {
                  const s = ok.hold!.curves[k]
                  return <Stat key={k} label={name} value={<span className={s.total >= 0 ? 'up' : 'down'}>{pct(s.total)}</span>} sub={`vol ${pct(s.vol)} · max drawdown ${pct(s.maxDd)}`} />
                })}
              </div>
              <EChart option={holdOption} height={420} />
            </>
          )}
        </>
      )}
      {ok && <div className="tool-note" style={{ color: SERIES_COLORS[9] }}>Random draws use a fixed seed, so the same inputs always give the same cloud.</div>}
    </ChartCard>
  )
}
