import { useMemo, useState } from 'react'
import type { Point } from '../api'
import { ChartCard } from '../components/ChartCard'
import { DateField, SCALE_OPTS, Toggle } from '../components/controls'
import { EChart } from '../components/EChart'
import { buildTimeOption, type LineSpec } from '../lib/chartKit'
import { C } from '../lib/colors'
import { clip, flagSpans, last, valueAt } from '../lib/series'
import { useSeries } from '../lib/useSeries'

/* Phase 2: tracking and premium indicators for Strategy (MSTR) vs Bitcoin. All series are computed by the backend
   (app/mstr/compute.py) from SEC filings + recorded inputs, and stored like any other series. */

const DAY = 86_400_000
const IDS = ['mstr.mnav.equity', 'mstr.mnav.enterprise', 'mstr.premium_pct', 'mstr.implied_btc', 'mstr.sats_per_share',
  'mstr.net_sats_per_share', 'mstr.gap_days', 'mstr.beta.30d', 'mstr.beta.90d', 'mstr.beta.180d', 'mstr.corr.30d',
  'mstr.corr.90d', 'mstr.corr.180d', 'btc.price', 'mstr.price']

export interface HistCfg { estimated_gap_days: number; stat_windows_days: number[] }

/** Percentile rank (0–100) of the last value within `pts`. */
export function pctRank(pts: Point[], v: number): number {
  if (!pts.length) return NaN
  let below = 0
  for (const [, x] of pts) if (x < v) below++
  return (below / pts.length) * 100
}

/** Contiguous time ranges where gap_days exceeds the threshold (interpolated history). */
export function estimatedSpans(gap: Point[], threshold: number): [number, number][] {
  return flagSpans(gap.map(([t, g]) => [t, g > threshold ? 1 : 0] as Point))
}

function stats(pts: Point[], windows: number[]) {
  const lp = last(pts)
  if (!lp) return null
  const rows = windows.map((w) => {
    const sub = clip(pts, lp[0] - w * DAY)
    const vals = sub.map((p) => p[1])
    return { w, min: Math.min(...vals), max: Math.max(...vals), rank: pctRank(sub, lp[1]) }
  })
  return { now: lp[1], at: lp[0], rows, rankAll: pctRank(pts, lp[1]) }
}

const f = (v: number | undefined, d = 2) => (v == null || !Number.isFinite(v) ? 'n/a' : v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }))

function trendWord(pts: Point[], days: number): string {
  const lp = last(pts)
  if (!lp) return ''
  const prev = valueAt(pts, lp[0] - days * DAY)
  if (prev == null) return ''
  const ch = lp[1] - prev
  return `${ch >= 0 ? '+' : ''}${f(ch, 2)} over ${days}d`
}

export function MstrHistory({ cfg }: { cfg: HistCfg }) {
  const { data, error, loading } = useSeries(IDS)
  const [scale, setScale] = useState<'linear' | 'log'>('log')
  const [from, setFrom] = useState('2024-01-01')
  const [relStart, setRelStart] = useState('2020-08-11')
  const s = (id: string) => data?.[id]?.data ?? []
  const t0 = Date.parse(from)

  const spans = useMemo(() => (data ? estimatedSpans(s('mstr.gap_days'), cfg.estimated_gap_days).filter(([, b]) => b >= t0) : []),
    [data, cfg.estimated_gap_days, t0]) // eslint-disable-line react-hooks/exhaustive-deps

  const mnav = useMemo(() => data && buildTimeOption({
    lines: [
      { name: 'Equity mNAV', data: clip(s('mstr.mnav.equity'), t0), color: C.blue, width: 1.4, src: 'mstr.mnav.equity' },
      { name: 'Enterprise mNAV', data: clip(s('mstr.mnav.enterprise'), t0), color: C.orange, width: 1.4, src: 'mstr.mnav.enterprise' },
    ],
    axes: [{ name: 'mNAV', log: scale === 'log' }],
    hLines: [{ y: 1, label: 'mNAV 1 (price = NAV)', color: '#8b8d93' }],
    vSpans: spans,
  }), [data, scale, t0, spans]) // eslint-disable-line react-hooks/exhaustive-deps

  const prem = useMemo(() => data && buildTimeOption({
    lines: [
      { name: 'Premium to NAV %', data: clip(s('mstr.premium_pct'), t0), color: C.blue, width: 1.4, area: true, src: 'mstr.premium_pct' },
      { name: 'BTC price', data: clip(s('btc.price'), t0), axis: 1, color: C.orange, width: 1.2, src: 'btc.price' },
    ],
    axes: [{ name: 'Premium (+) / discount (−) %' }, { name: 'BTC (USD, log)', log: true }],
    hLines: [{ y: 0, color: '#8b8d93' }],
    vSpans: spans,
  }), [data, t0, spans]) // eslint-disable-line react-hooks/exhaustive-deps

  const implied = useMemo(() => data && buildTimeOption({
    lines: [
      { name: 'BTC spot', data: clip(s('btc.price'), t0), color: C.orange, width: 1.3, src: 'btc.price' },
      { name: 'MSTR-implied BTC (mNAV 1)', data: clip(s('mstr.implied_btc'), t0), color: C.blue, width: 1.4, src: 'mstr.implied_btc' },
    ],
    axes: [{ name: 'USD (log)', log: true }],
    vSpans: spans,
  }), [data, t0, spans]) // eslint-disable-line react-hooks/exhaustive-deps

  const sats = useMemo(() => data && buildTimeOption({
    lines: [
      { name: 'BTC per share (sats)', data: clip(s('mstr.sats_per_share'), t0), color: C.orange, width: 1.4, src: 'mstr.sats_per_share' },
      { name: 'Net BTC per share (sats)', data: clip(s('mstr.net_sats_per_share'), t0), color: C.blue, width: 1.4, src: 'mstr.net_sats_per_share' },
    ],
    axes: [{ name: 'sats per share' }],
    vSpans: spans,
  }), [data, t0, spans]) // eslint-disable-line react-hooks/exhaustive-deps

  const betaAvg = useMemo(() => {
    const b = s('mstr.beta.90d')
    return b.length ? b.reduce((a, p) => a + p[1], 0) / b.length : NaN
  }, [data]) // eslint-disable-line react-hooks/exhaustive-deps
  const beta = useMemo(() => data && buildTimeOption({
    lines: [
      { name: 'Beta 30d', data: clip(s('mstr.beta.30d'), t0), color: '#8b8d93', width: 1, src: 'mstr.beta.30d' },
      { name: 'Beta 90d', data: clip(s('mstr.beta.90d'), t0), color: C.blue, width: 1.5, src: 'mstr.beta.90d' },
      { name: 'Beta 180d', data: clip(s('mstr.beta.180d'), t0), color: C.orange, width: 1.5, src: 'mstr.beta.180d' },
      { name: 'Correlation 90d', data: clip(s('mstr.corr.90d'), t0), axis: 1, color: '#3ddc84', width: 1.1, dashed: true, src: 'mstr.corr.90d' },
    ] as LineSpec[],
    axes: [{ name: 'Beta to BTC' }, { name: 'Correlation', min: -0.2, max: 1 }],
    hLines: Number.isFinite(betaAvg) ? [{ y: betaAvg, label: `90d beta average since 2020: ${betaAvg.toFixed(2)}`, color: '#55575d' }] : [],
  }), [data, t0, betaAvg]) // eslint-disable-line react-hooks/exhaustive-deps

  const rel = useMemo(() => {
    if (!data) return null
    const t = Date.parse(relStart)
    const reb = (pts: Point[]) => {
      const c = clip(pts, t)
      const b = c[0]?.[1]
      return b ? c.map(([x, v]) => [x, (v / b) * 100] as Point) : []
    }
    return buildTimeOption({
      lines: [
        { name: 'MSTR', data: reb(s('mstr.price')), color: C.blue, width: 1.4 },
        { name: 'BTC', data: reb(s('btc.price')), color: C.orange, width: 1.4 },
      ],
      axes: [{ name: `Rebased to 100 on ${relStart} (log)`, log: true }],
      hLines: [{ y: 100, color: '#55575d' }],
    })
  }, [data, relStart]) // eslint-disable-line react-hooks/exhaustive-deps

  const eqStats = data ? stats(s('mstr.mnav.equity'), cfg.stat_windows_days) : null
  const enStats = data ? stats(s('mstr.mnav.enterprise'), cfg.stat_windows_days) : null
  const satsPts = s('mstr.sats_per_share'), netPts = s('mstr.net_sats_per_share')
  const ytd = (pts: Point[]) => {
    const lp = last(pts)
    if (!lp) return 'n/a'
    const y0 = valueAt(pts, Date.UTC(new Date(lp[0]).getUTCFullYear(), 0, 1))
    return y0 ? `${((lp[1] / y0 - 1) * 100).toFixed(1)}% YTD` : 'n/a'
  }
  const b90 = last(s('mstr.beta.90d'))
  const relPts = (id: string) => { const c = clip(s(id), Date.parse(relStart)); return c.length > 1 ? c[c.length - 1][1] / c[0][1] : NaN }
  const shared = { loading, error }
  const spanNote = spans.length ? ' Grey shading = estimated stretches, where BTC holdings are interpolated between filings more than ' + cfg.estimated_gap_days + ' days from a real figure.' : ''
  const fromCtl = <DateField label="From" value={from} onChange={setFrom} />

  return (
    <>
      <div className="tool-section" style={{ marginTop: 22 }}>Tracking and premium history</div>
      <p className="tool-note">Daily history from SEC filings and the inputs you record. Holdings and share counts are interpolated between filings. Adding an SEC contact on the Data page fills in the weekly 8-K holdings and removes most of the grey (estimated) shading.</p>

      <ChartCard title="mNAV history: equity and enterprise" {...shared}
        subtitle={eqStats && enStats ? `Equity ${f(eqStats.now, 3)} (${trendWord(s('mstr.mnav.equity'), 30)}) · Enterprise ${f(enStats.now, 3)} (${trendWord(s('mstr.mnav.enterprise'), 30)})` : undefined}
        controls={<>{fromCtl}<Toggle label="Scale" value={scale} options={SCALE_OPTS} onChange={setScale} /></>}
        description={<p>Equity mNAV = market cap ÷ net reserve; enterprise mNAV = EV ÷ BTC reserve (Strategy's headline figure). Equity mNAV swings much more, and blows up when net reserve is near zero (early 2023, when BTC was about $17k against $2.4B of debt). That's why the scale defaults to log.{spanNote}</p>}
        usage="Look at direction first: is the premium expanding or compressing, and how does today compare with its own 30-, 90- and 365-day range?">
        {mnav && <EChart option={mnav} height={400} />}
        {eqStats && enStats && (
          <table className="tool-table" style={{ margin: '6px 10px' }}>
            <thead><tr><th></th><th className="num">Now</th>{eqStats.rows.map((r) => <th key={r.w} className="num">{r.w}d range</th>)}{eqStats.rows.map((r) => <th key={'p' + r.w} className="num">{r.w}d pct</th>)}<th className="num">All-history pct</th></tr></thead>
            <tbody>{[['Equity mNAV', eqStats], ['Enterprise mNAV', enStats]].map(([n, st]: any) => (
              <tr key={n}><td>{n}</td><td className="num"><b>{f(st.now, 3)}</b></td>
                {st.rows.map((r: any) => <td key={r.w} className="num">{f(r.min, 2)} – {f(r.max, 2)}</td>)}
                {st.rows.map((r: any) => <td key={'p' + r.w} className="num">{f(r.rank, 0)}</td>)}
                <td className="num">{f(st.rankAll, 0)}</td></tr>
            ))}</tbody>
          </table>
        )}
      </ChartCard>

      <ChartCard title="Premium or discount to NAV vs BTC price" {...shared} controls={fromCtl}
        subtitle={last(s('mstr.premium_pct')) ? `Premium now ${f(last(s('mstr.premium_pct'))![1], 1)}%` : undefined}
        description={<p>(Equity mNAV − 1) × 100, against the BTC price on a log axis.{spanNote}</p>}
        usage="Premiums have tended to expand in BTC rallies and compress, sometimes to a discount, in drawdowns.">
        {prem && <EChart option={prem} height={380} />}
      </ChartCard>

      <ChartCard title="MSTR-implied BTC price vs spot" {...shared} controls={fromCtl}
        subtitle={last(s('mstr.implied_btc')) ? `Implied BTC ${f(last(s('mstr.implied_btc'))![1], 0)} vs spot ${f(last(s('btc.price'))?.[1], 0)}` : undefined}
        description={<p>The BTC price at which MSTR's closing price would equal NAV per share (mNAV 1). Above spot = the stock is pricing in a higher BTC (premium); below spot = a discount.{spanNote}</p>}>
        {implied && <EChart option={implied} height={360} />}
      </ChartCard>

      <ChartCard title="BTC per share and net BTC per share (dilution tracker)" {...shared} controls={fromCtl}
        subtitle={`BTC per share ${f(last(satsPts)?.[1], 0)} sats (${ytd(satsPts)}) · net ${f(last(netPts)?.[1], 0)} sats (${ytd(netPts)})`}
        description={<p>BTC per share = BTC held ÷ diluted shares. Net BTC per share takes off debt and preferred first, valued in BTC at each day's price, so it falls when BTC falls even with no dilution. History share counts are quarterly weighted-average basic shares, which run slightly below diluted.{spanNote}</p>}
        usage="Rising BTC per share = accretive issuance (selling stock above NAV to buy BTC). Falling = dilution.">
        {sats && <EChart option={sats} height={360} />}
      </ChartCard>

      <ChartCard title="Rolling beta and correlation of MSTR to BTC" {...shared} controls={fromCtl}
        subtitle={b90 && Number.isFinite(betaAvg) ? `90d beta ${f(b90[1], 2)}: ${b90[1] > betaAvg ? 'above' : 'below'} its average since 2020 of ${f(betaAvg, 2)} · 90d correlation ${f(last(s('mstr.corr.90d'))?.[1], 2)}` : undefined}
        description={<p>Beta = covariance of MSTR and BTC daily log returns ÷ variance of BTC's, over trailing 30, 90 and 180 calendar days. MSTR returns run from close to close (US market); BTC is the daily close at 00:00 UTC, about 3 hours later, and weekend BTC moves land in Monday's MSTR return.</p>}
        usage="Beta well above its long-run average = MSTR is acting more leveraged than usual; low correlation = it is trading on its own story (premium, issuance) more than on BTC.">
        {beta && <EChart option={beta} height={360} />}
      </ChartCard>

      <ChartCard title="Relative performance: MSTR vs BTC" {...shared}
        subtitle={`Since ${relStart}: MSTR ×${f(relPts('mstr.price'), 2)}, BTC ×${f(relPts('btc.price'), 2)}`}
        controls={<>
          <DateField label="Start" value={relStart} onChange={setRelStart} />
          <div className="presets">
            {[['First BTC buy', '2020-08-11'], ['2024', '2024-01-01'], ['YTD', `${new Date().getUTCFullYear()}-01-01`], ['1Y', new Date(Date.now() - 365 * DAY).toISOString().slice(0, 10)]].map(([l, d]) => (
              <button key={l} className={relStart === d ? 'on' : ''} onClick={() => setRelStart(d)}>{l}</button>
            ))}
          </div>
        </>}
        description={<p>Both rebased to 100 on the start date. MSTR prices are split-adjusted daily closes.</p>}>
        {rel && <EChart option={rel} height={360} />}
      </ChartCard>
    </>
  )
}
