import { useMemo, useState, type ReactNode } from 'react'
import { ChartCard } from '../components/ChartCard'
import { NumberField, SCALE_OPTS, Select, Toggle } from '../components/controls'
import { EChart } from '../components/EChart'
import { ASSET_OPTS, assetLabel } from '../lib/assets'
import { baseOption, buildTimeOption, usdFmt, valueAxis } from '../lib/chartKit'
import { C, riskColor } from '../lib/colors'
import { fmtNum, fmtUsd } from '../lib/format'
import {
  FORM_OPTS, PROFILE_OPTS, bandRisks, profileWeights, quantile, trendHistory,
  type ProfileForm, type ProfileName,
} from '../lib/portfolio'
import { DAY, clip, last } from '../lib/series'
import { useSeries } from '../lib/useSeries'
import './tools.css'

/* eslint-disable @typescript-eslint/no-explicit-any */

type Mapping = 'trend' | 'quantile'

export function HelpField({ help, children }: { help: string; children: ReactNode }) {
  return <div className="tool-field">{children}<div className="tool-help">{help}</div></div>
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="tool-stat">
      <div className="tool-stat-label">{label}</div>
      <div className="tool-stat-value">{value}</div>
      {sub && <div className="tool-stat-sub">{sub}</div>}
    </div>
  )
}

export function ExitPage() {
  const [asset, setAsset] = useState('btc')
  // BTC defaults to Cowen's quantile band: trend risk 1.0 is the 2011 bubble's extension, an unrealistic peak today.
  const [mapping, setMapping] = useState<Mapping>('quantile')
  const [coins, setCoins] = useState(1)
  const [peakInput, setPeakInput] = useState<number | null>(null) // null = use model price at risk 1.0
  const [profile, setProfile] = useState<ProfileName>('conservative')
  const [form, setForm] = useState<ProfileForm>('linear')
  const [startRisk, setStartRisk] = useState('0.5')
  const [sellPct, setSellPct] = useState(100)
  const [scale, setScale] = useState<'linear' | 'log'>('log')

  const useQuantile = asset === 'btc' && mapping === 'quantile'
  const ids = useMemo(() => {
    const s = [`${asset}.price`, `${asset}.risk.trend`]
    if (asset === 'btc') s.push('btc.quantile.paper.q01', 'btc.quantile.paper.q99')
    return s
  }, [asset])
  const { data, error, loading } = useSeries(ids)

  const model = useMemo(() => {
    if (!data) return null
    const price = data[`${asset}.price`]?.data ?? []
    const nowPt = last(price)
    if (!nowPt) return null
    const now = nowPt[0]
    if (useQuantile) {
      const q01 = data['btc.quantile.paper.q01']?.data ?? []
      const q99 = data['btc.quantile.paper.q99']?.data ?? []
      // quantile series extend into the future: take today's values
      const lo = q01.filter((p) => p[0] <= now).pop()?.[1]
      const hi = q99.filter((p) => p[0] <= now).pop()?.[1]
      if (!lo || !hi) return null
      const a = Math.log(lo)
      const b = Math.log(hi)
      return {
        price, now, current: nowPt[1],
        priceAt: (r: number) => Math.exp(a + r * (b - a)),
        currentRisk: Math.min(1, Math.max(0, (Math.log(nowPt[1]) - a) / (b - a))),
        note: `Risk 0 = today's 1% quantile (${fmtUsd(lo)}), risk 1 = today's 99% quantile (${fmtUsd(hi)}), log-linear in between.`,
      }
    }
    const { logExt, smaNow } = trendHistory(price)
    if (!smaNow || logExt.length < 200) return null
    const risk = data[`${asset}.risk.trend`]?.data ?? []
    return {
      price, now, current: nowPt[1],
      priceAt: (r: number) => smaNow * Math.exp(quantile(logExt, r)),
      currentRisk: last(risk)?.[1] ?? NaN,
      note: `Trend risk r = the r-th percentile of ln(price ÷ 200-week SMA) across ${assetLabel(asset)}'s history. Price at risk r today = 200W SMA (${fmtUsd(smaNow)}) × exp(that percentile).`,
    }
  }, [data, asset, useQuantile])

  const autoPeak = model ? model.priceAt(1) : undefined
  const peak = peakInput ?? (autoPeak ? Number(autoPeak.toPrecision(3)) : 0)

  const plan = useMemo(() => {
    if (!model || !peak) return null
    const risks = bandRisks(Number(startRisk))
    const weights = profileWeights(profile, form, risks.length)
    const p1 = model.priceAt(1)
    let cumCoins = 0
    let cumProceeds = 0
    const rows = risks.map((r, i) => {
      const bandPrice = peak * (model.priceAt(r) / p1)
      const share = weights[i] * (sellPct / 100)
      const sold = coins * share
      const proceeds = sold * bandPrice
      cumCoins += sold
      cumProceeds += proceeds
      return { band: i + 1, r, bandPrice, todayPrice: model.priceAt(r), share, sold, proceeds, cumCoins, cumProceeds, reached: model.current >= bandPrice }
    })
    return { rows, total: cumProceeds, sold: cumCoins, avg: cumCoins ? cumProceeds / cumCoins : NaN, kept: Math.abs(coins - cumCoins) < 1e-9 * Math.max(1, coins) ? 0 : coins - cumCoins }
  }, [model, peak, startRisk, profile, form, sellPct, coins])

  const ladderOption = useMemo(() => {
    if (!plan || !model) return null
    const opt: any = baseOption({ zoom: false })
    opt.grid = { ...opt.grid, left: 80, right: 84, bottom: 64 }
    opt.xAxis = {
      type: 'category',
      name: 'Sell band (risk level)',
      nameLocation: 'middle',
      nameGap: 30,
      data: plan.rows.map((r) => `#${r.band} · ${r.r.toFixed(2)}`),
      axisLine: { lineStyle: { color: '#3a3b40' } },
      axisLabel: { color: C.muted, fontSize: 11 },
      nameTextStyle: { color: C.muted, fontSize: 11 },
    }
    opt.yAxis = [
      { ...valueAxis({ name: 'Proceeds per band (USD)', format: usdFmt }, 0), nameGap: 58 },
      { ...valueAxis({ name: 'Band sell price (USD)', format: usdFmt, position: 'right' }, 1), nameGap: 58, scale: true },
    ]
    opt.tooltip = {
      ...opt.tooltip,
      formatter: (ps: any[]) => {
        const row = plan.rows[ps[0]?.dataIndex ?? 0]
        return `<div style="font-size:11px;color:${C.muted};margin-bottom:4px">Band ${row.band} · risk ${row.r.toFixed(2)}</div>`
          + `<div>Sell price: <b>${fmtUsd(row.bandPrice)}</b></div>`
          + `<div>Sell: <b>${(row.share * 100).toFixed(1)}%</b> (${fmtNum(row.sold, 4)} coins)</div>`
          + `<div>Proceeds: <b>${fmtUsd(row.proceeds)}</b></div>`
      },
    }
    opt.legend = { ...opt.legend, data: ['Proceeds per band', 'Band sell price', 'Current price'] }
    opt.series = [
      {
        type: 'bar', name: 'Proceeds per band', yAxisIndex: 0, barWidth: '46%',
        data: plan.rows.map((r) => ({ value: r.proceeds, itemStyle: { color: riskColor(Math.min(r.r, 0.999)), opacity: 0.85 } })),
        itemStyle: { color: C.orange },
        label: { show: true, position: 'top', color: C.muted, fontSize: 10, formatter: (p: any) => (p.value ? fmtUsd(p.value) : '') },
      },
      {
        type: 'line', name: 'Band sell price', yAxisIndex: 1, data: plan.rows.map((r) => r.bandPrice),
        symbol: 'circle', symbolSize: 7, lineStyle: { color: C.white, width: 1.5 }, itemStyle: { color: C.white },
      },
      {
        type: 'line', name: 'Current price', yAxisIndex: 1, data: [],
        lineStyle: { color: C.blue, type: 'dashed' }, itemStyle: { color: C.blue },
        markLine: {
          silent: true, symbol: 'none',
          data: [{ yAxis: model.current, label: { formatter: `Now ${fmtUsd(model.current)}`, color: C.blue, fontSize: 10, position: 'insideStartTop' } }],
          lineStyle: { color: C.blue, type: 'dashed' },
        },
      },
    ]
    return opt
  }, [plan, model])

  const historyOption = useMemo(() => {
    if (!plan || !model) return null
    const from = model.now - 6 * 365 * DAY
    return buildTimeOption({
      lines: [{ name: `${assetLabel(asset)} price`, data: clip(model.price, from), color: C.blue, width: 1.3 }],
      axes: [{ name: 'Price (USD)', log: scale === 'log', format: usdFmt }],
      hLines: [
        ...plan.rows.map((r) => ({ y: r.bandPrice, label: `Band ${r.band} (risk ${r.r.toFixed(2)}): ${fmtUsd(r.bandPrice)}`, color: riskColor(Math.min(r.r, 0.999)) })),
      ],
    })
  }, [plan, model, asset, scale])

  const profileHelp = PROFILE_OPTS.find((p) => p.value === profile)?.help ?? ''

  return (
    <ChartCard
      title={`Exit Strategy — ${assetLabel(asset)}`}
      subtitle={model ? `Current price ${fmtUsd(model.current)} · current risk ${Number.isFinite(model.currentRisk) ? model.currentRisk.toFixed(3) : '—'} (${useQuantile ? 'quantile band' : 'trend risk'})` : undefined}
      loading={loading}
      error={error}
      controls={<>
        <HelpField help="Coin or index you plan to sell.">
          <Select label="Asset" value={asset} options={ASSET_OPTS} onChange={(v) => { setAsset(v); setPeakInput(null); if (v !== 'btc') setMapping('trend') }} width={190} />
        </HelpField>
        {asset === 'btc' && (
          <HelpField help="How a risk level is turned into a price.">
            <Toggle label="Risk → price mapping" value={mapping} options={[{ value: 'trend', label: 'Trend risk' }, { value: 'quantile', label: 'Quantile band' }]}
              onChange={(v) => { setMapping(v); setPeakInput(null) }} />
          </HelpField>
        )}
        <HelpField help="Units you hold today.">
          <NumberField label="Coins / units held" value={coins} onChange={setCoins} step={0.1} min={0} width={120} />
        </HelpField>
        <HelpField help={`Your guess for the cycle top (= risk 1.0). Model today: ${autoPeak ? fmtUsd(autoPeak) : '—'}.`}>
          <NumberField label="Projected peak price ($)" value={peak} onChange={(v) => setPeakInput(v > 0 ? v : null)} step={1000} min={0} width={140} />
        </HelpField>
        <HelpField help={profileHelp}>
          <Select label="Weight profile" value={profile} options={PROFILE_OPTS} onChange={setProfile} width={170} />
        </HelpField>
        <HelpField help="How the amount grows across the active bands.">
          <Toggle label="Profile shape" value={form} options={FORM_OPTS} onChange={setForm} />
        </HelpField>
        <HelpField help="Six bands, evenly spaced from here to 1.0.">
          <Select label="First sell band at risk" value={startRisk} options={[{ value: '0.4', label: '0.40 (0.40–1.00)' }, { value: '0.5', label: '0.50 (0.50–1.00)' }]} onChange={setStartRisk} />
        </HelpField>
        <HelpField help="Share of your holdings the plan sells in total.">
          <NumberField label="Sell % of stack" value={sellPct} onChange={(v) => setSellPct(Math.min(100, Math.max(0, v)))} step={5} min={0} max={100} width={100} />
        </HelpField>
      </>}
      description={<>
        <p>ITC-style exit plan. Each of six sell bands sits at a risk level between the first band and 1.0. The <b>band price</b> scales your projected peak by how far below risk 1.0 that band is today: <code>band price = peak × (price at risk r ÷ price at risk 1.0)</code>. The weight profile decides what share of the stack is sold in each band; constant, linear (1, 2, 3…) and exponential (1, 2, 4, 8…) shapes are normalised to sum to 100%.</p>
        {model && <p>{model.note}</p>}
      </>}
      usage="Bands marked ✓ are already below the current price, i.e. that sell would trigger today. Proceeds ignore fees, slippage and tax. The risk models are fitted on past cycles; treat the ladder as a plan to adjust, not a forecast."
    >
      {plan && model && (
        <>
          <div className="tool-stats">
            <Stat label="Total proceeds" value={fmtUsd(plan.total)} sub={`from ${fmtNum(plan.sold, 4)} units sold`} />
            <Stat label="Average sell price" value={fmtUsd(plan.avg)} sub={`${((plan.avg / peak) * 100).toFixed(0)}% of projected peak`} />
            <Stat label="Units kept" value={fmtNum(plan.kept, 4)} sub={`worth ${fmtUsd(plan.kept * peak)} at the peak`} />
            <Stat label="Value today" value={fmtUsd(coins * model.current)} sub={`${fmtNum(coins, 4)} × ${fmtUsd(model.current)}`} />
          </div>
          <table className="table tool-table">
            <thead><tr>
              <th>Band</th><th className="num">Risk</th><th className="num">Sell price</th><th className="num">Price at this risk today</th>
              <th className="num">% of stack</th><th className="num">Units sold</th><th className="num">Proceeds</th><th className="num">Cumulative proceeds</th><th>Reached?</th>
            </tr></thead>
            <tbody>
              {plan.rows.map((r) => (
                <tr key={r.band}>
                  <td>#{r.band}</td>
                  <td className="num"><span className="risk-chip" style={{ background: riskColor(Math.min(r.r, 0.999)) }}>{r.r.toFixed(2)}</span></td>
                  <td className="num">{fmtUsd(r.bandPrice)}</td>
                  <td className="num">{fmtUsd(r.todayPrice)}</td>
                  <td className="num">{(r.share * 100).toFixed(1)}%</td>
                  <td className="num">{fmtNum(r.sold, 4)}</td>
                  <td className="num">{fmtUsd(r.proceeds)}</td>
                  <td className="num">{fmtUsd(r.cumProceeds)}</td>
                  <td>{r.reached ? <span className="up">✓ below current price</span> : <span style={{ color: C.muted }}>not yet</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="tool-section">Sell ladder</div>
          {ladderOption && <EChart option={ladderOption} height={360} />}
          <div className="controls" style={{ justifyContent: 'flex-start', margin: '10px 10px 0' }}>
            <Toggle label="Price history scale" value={scale} options={SCALE_OPTS} onChange={setScale} />
          </div>
          <div className="tool-section">Sell bands against the last six years of price</div>
          {historyOption && <EChart option={historyOption} height={460} />}
        </>
      )}
      {!plan && !loading && <div className="state">Not enough price history for this asset (needs 200-week SMA history).</div>}
    </ChartCard>
  )
}
