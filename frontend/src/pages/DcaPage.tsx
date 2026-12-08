import { useMemo, useState } from 'react'
import type { Point } from '../api'
import { ChartCard } from '../components/ChartCard'
import { DateField, NumberField, SCALE_OPTS, Select, Toggle } from '../components/controls'
import { EChart } from '../components/EChart'
import { ASSET_OPTS, assetLabel } from '../lib/assets'
import { buildTimeOption, usdFmt } from '../lib/chartKit'
import { C } from '../lib/colors'
import { fmtNum, fmtUsd } from '../lib/format'
import { DAY, valueAt } from '../lib/series'
import { useSeries } from '../lib/useSeries'

type Freq = 'daily' | 'weekly' | 'monthly'

interface Result {
  name: string
  invested: number
  units: number
  value: number
  buys: number
  curve: Point[]
  investedCurve: Point[]
}

function schedule(price: Point[], from: number, to: number, freq: Freq): Point[] {
  const out: Point[] = []
  let next = from
  for (const p of price) {
    if (p[0] < from || p[0] > to) continue
    if (p[0] >= next) {
      out.push(p)
      if (freq === 'daily') next = p[0] + DAY
      else if (freq === 'weekly') next = p[0] + 7 * DAY
      else { const d = new Date(p[0]); next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()) }
    }
  }
  return out
}

/** Simulate a buy schedule; `sizeFn` returns the dollar amount for a given buy (0 = skip). */
function simulate(name: string, price: Point[], buys: Point[], sizeFn: (t: number) => number, to: number): Result {
  let units = 0
  let invested = 0
  let n = 0
  const curve: Point[] = []
  const investedCurve: Point[] = []
  let k = 0
  for (const [t, p] of price) {
    if (t > to) break
    while (k < buys.length && buys[k][0] <= t) {
      const amt = sizeFn(buys[k][0])
      if (amt > 0) { units += amt / buys[k][1]; invested += amt; n++ }
      k++
    }
    if (invested > 0) { curve.push([t, units * p]); investedCurve.push([t, invested]) }
  }
  const lastP = valueAt(price, to) ?? 0
  return { name, invested, units, value: units * lastP, buys: n, curve, investedCurve }
}

export function DcaPage() {
  const [asset, setAsset] = useState('btc')
  const [amount, setAmount] = useState(100)
  const [freq, setFreq] = useState<Freq>('weekly')
  const [from, setFrom] = useState('2018-01-01')
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10))
  const [threshold, setThreshold] = useState(5) // buy only when risk < threshold/10
  const [curve, setCurve] = useState<'linear' | 'exponential'>('exponential')
  const [scale, setScale] = useState<'linear' | 'log'>('log')
  const riskId = asset === 'btc' ? 'btc.risk.summary' : `${asset}.risk.trend`
  const { data, error, loading } = useSeries([`${asset}.price`, riskId])

  const results = useMemo(() => {
    if (!data) return null
    const price = data[`${asset}.price`].data
    const risk = data[riskId].data
    const f = Date.parse(from)
    const t = Math.min(Date.parse(to), price[price.length - 1][0])
    const buys = schedule(price, f, t, freq)
    if (!buys.length) return null
    const equal = simulate('Equal DCA', price, buys, () => amount, t)
    const lump = simulate('Lump sum (same total, day 1)', price, [buys[0]], () => amount * buys.length, t)
    const dyn = simulate(`Dynamic DCA (risk < ${(threshold / 10).toFixed(1)})`, price, buys, (bt) => {
      const r = valueAt(risk, bt)
      if (r === undefined) return 0
      const band = Math.floor(r * 10)
      if (band >= threshold) return 0
      const d = threshold - 1 - band // bands below the threshold band
      return amount * (curve === 'linear' ? 1 + d : 2 ** d)
    }, t)
    return { list: [equal, dyn, lump], hasRisk: risk.length > 0 }
  }, [data, asset, riskId, amount, freq, from, to, threshold, curve])

  const option = useMemo(() => {
    if (!results) return null
    const colors = [C.blue, C.orange, C.purple]
    return buildTimeOption({
      lines: results.list.flatMap((r, i) => [
        { name: `${r.name} — value`, data: r.curve, color: colors[i], width: 1.4 },
        { name: `${r.name} — invested`, data: r.investedCurve, color: colors[i], width: 1, dashed: true, step: true, hiddenByDefault: i === 2 },
      ]),
      axes: [{ name: 'USD', log: scale === 'log', format: usdFmt }],
    })
  }, [results, scale])

  return (
    <ChartCard
      title={`DCA Simulator — ${assetLabel(asset)}`}
      loading={loading}
      error={error}
      controls={<>
        <Select label="Asset" value={asset} options={ASSET_OPTS} onChange={setAsset} width={190} />
        <NumberField label="Amount per buy ($)" value={amount} onChange={setAmount} step={50} min={1} width={110} />
        <Toggle label="Frequency" value={freq} options={[{ value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }, { value: 'monthly', label: 'Monthly' }]} onChange={setFreq} />
        <DateField label="Start" value={from} onChange={setFrom} />
        <DateField label="End" value={to} onChange={setTo} />
        <Select label="Dynamic: buy when risk below" value={String(threshold)} options={[3, 4, 5, 6, 7].map((v) => ({ value: String(v), label: (v / 10).toFixed(1) }))} onChange={(v) => setThreshold(Number(v))} />
        <Toggle label="Dynamic sizing" value={curve} options={[{ value: 'linear', label: 'Linear' }, { value: 'exponential', label: 'Exponential' }]} onChange={setCurve} />
        <Toggle label="Scale" value={scale} options={SCALE_OPTS} onChange={setScale} />
      </>}
      description={<p><b>Equal DCA</b> buys the same amount on every scheduled date. <b>Dynamic DCA</b> (ITC-style) only buys when risk is below the threshold and scales the amount by how many 0.1 risk bands below the threshold it sits: linear = amount × (1 + d), exponential = amount × 2^d. Risk = BTC summary risk for Bitcoin, trend risk for other assets. <b>Lump sum</b> invests the equal-DCA total on the first date.</p>}
      usage="No fees, slippage or taxes are modelled. Risk models are calibrated on the full history, so back-tests of the dynamic strategy flatter it relative to live use."
    >
      {results && (
        <table className="table dca-table">
          <thead><tr><th>Strategy</th><th>Buys</th><th>Invested</th><th>Units</th><th>Avg cost</th><th>Value</th><th>Return</th><th>Multiple</th></tr></thead>
          <tbody>
            {results.list.map((r) => (
              <tr key={r.name}>
                <td>{r.name}</td><td>{r.buys}</td><td>{fmtUsd(r.invested)}</td><td>{fmtNum(r.units, 4)}</td>
                <td>{fmtUsd(r.units ? r.invested / r.units : undefined)}</td><td>{fmtUsd(r.value)}</td>
                <td className={r.value >= r.invested ? 'up' : 'down'}>{r.invested ? (((r.value / r.invested) - 1) * 100).toFixed(1) + '%' : '—'}</td>
                <td>{r.invested ? (r.value / r.invested).toFixed(2) + '×' : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {option && <EChart option={option} height={480} />}
    </ChartCard>
  )
}
