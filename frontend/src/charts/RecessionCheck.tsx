import { useMemo, useState } from 'react'
import { ChartCard } from '../components/ChartCard'
import { Toggle } from '../components/controls'
import { EChart } from '../components/EChart'
import { buildTimeOption } from '../lib/chartKit'
import { C } from '../lib/colors'
import { fmtDate, fmtNum } from '../lib/format'
import { clip, flagSpans, last } from '../lib/series'
import { useSeries } from '../lib/useSeries'

/* "Correction or recession?" — eight signals Cowen watches to tell a normal pull-back from a recessionary bear market.
   Each is scored monthly 0 (green) / 1 (amber) / 2 (red) in backend/app/compute.py (compute_recession_check). */

const CHECKS = [
  { key: 'credit', name: 'Credit spreads widening', red: 'Baa–10Y spread +0.5pp above its 6-month low', amber: '+0.25pp' },
  { key: 'claims', name: 'Jobless claims rising', red: '4-week average 15% above its 12-month low', amber: '8% above' },
  { key: 'payrolls', name: 'Payrolls shrinking', red: 'Year-on-year payroll growth at or below 0%', amber: 'below 0.5%' },
  { key: 'nfci', name: 'Financial conditions tight', red: 'Chicago Fed NFCI above 0', amber: 'above −0.25' },
  { key: 'labor', name: 'Labour early warning', red: 'Score of 0.6 or more', amber: '0.35 or more' },
  { key: 'states', name: 'States with a Sahm trigger', red: '20 or more states', amber: '10 or more' },
  { key: 'curve', name: 'Yield curve re-steepening', red: '10Y−3M back above 0 within 12 months of an inversion', amber: 'curve currently inverted' },
  { key: 'model', name: 'Recession model', red: 'Probability 0.5 or more', amber: '0.3 or more' },
]
const LIGHT = [C.green, '#f5a524', C.red]
const WORD = ['Green', 'Amber', 'Red']

export function RecessionCheck() {
  const [from, setFrom] = useState('1973')
  const ids = ['macro.recession_check', 'spx.price', 'fred.USREC', ...CHECKS.map((c) => `macro.recession_check.${c.key}`)]
  const { data, error, loading } = useSeries(ids)

  const now = useMemo(() => {
    if (!data) return null
    return CHECKS.map((c) => {
      const p = data[`macro.recession_check.${c.key}`]?.data ?? []
      const l = last(p)
      // months the signal has been in its current state
      let since = l?.[0]
      for (let i = p.length - 1; i >= 0 && l && p[i][1] === l[1]; i--) since = p[i][0]
      return { ...c, level: l?.[1], asOf: l?.[0], since }
    })
  }, [data])

  const option = useMemo(() => {
    if (!data) return null
    const t0 = Date.UTC(Number(from), 0, 1)
    const score = clip(data['macro.recession_check']?.data ?? [], t0)
    const spx = clip(data['spx.price']?.data ?? [], t0)
    const rec = flagSpans(clip(data['fred.USREC']?.data ?? [], t0))
    return buildTimeOption({
      lines: [
        { name: 'Signals red (amber = ½)', data: score, color: C.red, width: 1.6, step: true, area: true, opacity: 0.25 },
        { name: 'S&P 500', data: spx, axis: 1, color: '#c9ccd3', width: 1.1 },
      ],
      axes: [{ name: 'Signals', min: 0, max: 8 }, { name: 'S&P 500', log: true, position: 'right', format: (v) => fmtNum(v, 0) }],
      hLines: [{ y: 3, label: '3 = recession watch', color: '#f5a524' }, { y: 4.5, label: '4.5', color: C.red }],
      vSpans: rec,
    })
  }, [data, from])

  const total = last(data?.['macro.recession_check']?.data ?? [])
  const verdict = !total ? '' : total[1] >= 4.5 ? 'Recession conditions' : total[1] >= 3 ? 'Recession watch' : total[1] >= 1.5 ? 'Late-cycle wobble — mostly a correction profile' : 'Correction profile — no recession signal'

  return (
    <ChartCard
      title="Correction or Recession? Checklist"
      subtitle={total ? `${total[1].toFixed(1)} of 8 signals red as of ${fmtDate(total[0])} · ${verdict}` : undefined}
      loading={loading} error={error}
      controls={<Toggle label="From" value={from} options={[{ value: '1973', label: '1973' }, { value: '1990', label: '1990' }, { value: '2005', label: '2005' }, { value: '2018', label: '2018' }]} onChange={setFrom} />}
      description={<>
        <p>Most stock-market drops are corrections that recover within months. The deep ones (−30% to −55%) almost always come with a recession. These eight signals, scored green / amber / red each month, help tell the two apart. Each red signal counts 1 and each amber ½.</p>
        <p>Since 1973 the score climbed to 3 or more before or during every US recession, while corrections without a recession (1987, 1998, 2011, 2018, 2022) mostly kept it at 2 or below.</p>
      </>}
      usage={<p>A sell-off with the score under 2 has usually been a buying opportunity. A score rising through 3 means the drop may be the start of something larger: Cowen&apos;s view is that the stock market tends to make its final low only after the labour market has clearly broken.</p>}
    >
      {now && (
        <div className="pb-wrap" style={{ padding: "0 12px" }}><table className="table pb-table rc-table">
          <thead><tr><th>Signal</th><th>Now</th><th>Since</th><th>Red when</th><th>Amber when</th></tr></thead>
          <tbody>
            {now.map((r) => (
              <tr key={r.key}>
                <td>{r.name}</td>
                <td>{r.level === undefined ? '—' : <><span className="lw-dot" style={{ background: LIGHT[r.level] }} />{WORD[r.level]}</>}</td>
                <td className="num">{r.since ? fmtDate(r.since).slice(0, 7) : '—'}</td>
                <td className="muted">{r.red}</td>
                <td className="muted">{r.amber}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
      {option && <EChart option={option} height={480} />}
    </ChartCard>
  )
}

