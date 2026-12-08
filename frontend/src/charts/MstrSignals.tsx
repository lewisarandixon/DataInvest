import { useMemo } from 'react'
import { ChartCard } from '../components/ChartCard'
import { EChart } from '../components/EChart'
import { buildTimeOption } from '../lib/chartKit'
import { C } from '../lib/colors'
import { clip } from '../lib/series'
import { useSeries } from '../lib/useSeries'
import type { Regime } from './MstrKeyLevels'
import { Tip } from '../components/Tip'
import { TIP } from '../lib/mstrTips'

/* eslint-disable @typescript-eslint/no-explicit-any */

/* Phase 3: trend and early-signal layer. Direction and rate of change first, levels second.
   Everything comes from /api/mstr/signals (app/mstr/signals.py). Descriptive only — no buy/sell signals. */

const ARROW: Record<string, string> = { rising: '▲', falling: '▼', flat: '▬', 'n/a': '·' }
const ACLS: Record<string, string> = { rising: 'up', falling: 'down', flat: 'muted', 'n/a': 'muted' }
const f = (v: number | null | undefined, d = 2) => (v == null || !Number.isFinite(v) ? 'n/a' : v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }))
const pct = (v: number | null | undefined, d = 1) => (v == null ? 'n/a' : `${v > 0 ? '+' : ''}${v.toFixed(d)}%`)
const bn = (v: number | null | undefined) => (v == null ? 'n/a' : `$${(v / 1e9).toFixed(2)}B`)
const days = (since: string | null) => (since ? Math.round((Date.now() - Date.parse(since)) / 86_400_000) : null)

export interface Signals {
  indicators: any[]; divergence: string | null; regime: Regime & { stats_enterprise: any }
  runway: { years: number | null; cash: number; annual_obligations: number | null; interest: number | null; dividends: number | null; direction: string; history: any[] }
  dilution?: any[]; dilution_known_points?: string[]
  backtest: { condition: string; rows: any[]; from: string }
  settings: any; error?: string
}

function fmtVal(ind: any): string {
  if (ind.value == null) return 'n/a'
  if (ind.unit === 'USD') return `$${f(ind.value, ind.value > 1000 ? 0 : 2)}`
  if (ind.unit === 'sats') return f(ind.value, 0)
  return `${f(ind.value, ind.unit === 'σ' ? 2 : 3)}${ind.unit === 'x' ? '×' : ind.unit === 'σ' ? 'σ' : ''}`
}
const fmtChg = (ind: any, v: number | null) => (v == null ? 'n/a' : ind.pct ? pct(v) : `${v > 0 ? '+' : ''}${f(v, ind.unit === 'σ' ? 2 : 3)}`)

export function MstrSignals({ sig }: { sig: Signals | null }) {
  const { data } = useSeries(['mstr.mnav.z1y'])
  const zOpt = useMemo(() => {
    const z = clip(data?.['mstr.mnav.z1y']?.data ?? [], Date.parse('2024-01-01'))
    if (!z.length) return null
    return buildTimeOption({
      lines: [{ name: 'mNAV z-score (1y)', data: z, color: C.blue, width: 1.3, area: true, src: 'mstr.mnav.z1y' }],
      axes: [{ name: 'σ vs trailing year' }],
      hLines: [{ y: 2, label: 'very stretched', color: '#f0505a' }, { y: 1, label: 'stretched', color: '#f5a524' }, { y: 0, color: '#8b8d93' },
        { y: -1, label: 'compressed', color: '#9fd356' }, { y: -2, label: 'very compressed', color: '#3ddc84' }],
    })
  }, [data])

  if (!sig) return null
  if (sig.error) return <div className="tool-warn">{sig.error}</div>
  const W: number[] = sig.settings.windows
  const r = sig.regime
  const rs = (x: any) => (x?.q ? `${f(x.q[1])}× (usually ${f(x.q[0])}–${f(x.q[2])}×, ${x.n} days)` : 'not enough history')
  const rw = sig.runway
  const bt = sig.backtest

  return (
    <>
      <div className="tool-section" style={{ marginTop: 22, fontSize: 15 }}>Trend and early signals</div>
      <p className="tool-note" style={{ maxWidth: 980 }}>Direction and rate of change first, levels second. For each reading: which way it's moving, how fast over {W.join(', ')} trading days, and how long the current direction has lasted. This describes the state of things; it's not a buy or sell signal.</p>

      <div className="tool-row">
        <div className="tool-grow panel">
          <div className="tool-section"><Tip text={TIP.regime} align="left">Regime</Tip></div>
          <table className="tool-table">
            <tbody>
              <tr><td>BTC trend</td><td><b className={r.btc_uptrend ? 'up' : 'down'}>{r.btc_uptrend ? 'Uptrend' : 'Downtrend'}</b> — {pct(r.btc_vs_ma_pct, 0)} vs its {Math.round(r.ma_days / 7)}-week average, since {r.btc_trend_since} ({days(r.btc_trend_since)} days)</td></tr>
              <tr><td><Tip text={TIP.band} align="left">Premium (equity mNAV)</Tip></td><td><b>{f(r.mnav)}×</b> — {r.band}, {r.state} over {sig.settings.main_window} trading days</td></tr>
              <tr><td>State</td><td><b>{r.label}</b> while BTC is in a{r.btc_uptrend ? 'n uptrend' : ' downtrend'}</td></tr>
              <tr><td>Premium in uptrends</td><td>{rs(r.stats.uptrend)} · enterprise {rs(r.stats_enterprise?.uptrend)}</td></tr>
              <tr><td>Premium in downtrends</td><td>{rs(r.stats.downtrend)} · enterprise {rs(r.stats_enterprise?.downtrend)}</td></tr>
            </tbody>
          </table>
          {sig.divergence && <div className="tool-warn"><Tip text={TIP.divergence} align="left">⚑ Divergence</Tip>: {sig.divergence}</div>}
          <p className="tool-note">Bands: {sig.settings.mnav_bands.map((b: any) => `${b.label}${b.max ? ` < ${b.max}` : ''}`).join(' · ')}. Thresholds live in backend/app/mstr/settings.json.</p>
        </div>
        <div className="tool-side panel" style={{ flex: '0 0 380px' }}>
          <div className="tool-section"><Tip text={TIP.runway_years} align="left">Funding pressure</Tip></div>
          <div style={{ fontSize: 26, fontWeight: 600, margin: '2px 10px' }}>{rw.years == null ? 'n/a' : `${rw.years.toFixed(1)} years`}</div>
          <p className="tool-note">Runway = USD cash and reserve ({bn(rw.cash)}) ÷ yearly interest ({bn(rw.interest)}) + preferred dividends ({bn(rw.dividends)}). How long the cash pays the obligations with no new share or preferred sales. Quarter-to-quarter: <span className={ACLS[rw.direction]}>{ARROW[rw.direction]} {rw.direction}</span>.</p>
          <table className="tool-table">
            <thead><tr><th>Quarter end</th><th className="num">Cash</th><th className="num">Obligations / yr</th><th className="num">Runway</th></tr></thead>
            <tbody>{rw.history.map((h: any) => (
              <tr key={h.quarter_end}><td>{h.quarter_end}</td><td className="num">{bn(h.cash)}</td><td className="num">{bn(h.annual_obligations)}</td><td className="num">{f(h.runway_years, 1)}y</td></tr>
            ))}</tbody>
          </table>
          <p className="tool-note">Quarterly history from SEC filings (latest quarter × 4). Before the USD reserve (Dec 2025), Strategy paid dividends from share sales, so cash was small.</p>
        </div>
      </div>

      <div className="panel">
        <div className="tool-section">Readings: direction, rate of change, duration</div>
        <table className="tool-table">
          <thead><tr><th>Indicator</th><th className="num">Now</th><th><Tip text={TIP.direction}>Direction ({sig.settings.main_window}d)</Tip></th>{W.map((w) => <th key={w} className="num"><Tip text={TIP.change}>{w}d change</Tip></th>)}<th><Tip text={TIP.since}>Running since</Tip></th><th>What it is</th></tr></thead>
          <tbody>{sig.indicators.map((ind) => (
            <tr key={ind.name}>
              <td><Tip text={ind.note} align="left">{ind.name}</Tip></td>
              <td className="num"><b>{fmtVal(ind)}</b></td>
              <td className={ACLS[ind.direction]}>{ARROW[ind.direction]} {ind.direction}{ind.window !== sig.settings.main_window ? ` (${ind.window}d)` : ''}</td>
              {W.map((w) => <td key={w} className="num">{fmtChg(ind, ind.changes[String(w)])}</td>)}
              <td>{ind.since ? `${ind.since} (${ind.run_obs} trading days)` : 'n/a'}</td>
              <td className="muted small">{ind.note}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>

      <div className="tool-row">
        <div className="tool-grow panel">
          <div className="tool-section"><Tip text={TIP.dilution} align="left">Dilution pace</Tip></div>
          <table className="tool-table">
            <thead><tr><th>Trailing</th><th className="num">Shares</th><th className="num">BTC held</th><th className="num">BTC added</th><th className="num">BTC per share</th></tr></thead>
            <tbody>{(sig.dilution ?? []).map((d: any) => (
              <tr key={d.weeks}><td>{d.weeks} weeks</td><td className="num">{pct(d.shares_pct)}</td><td className="num">{pct(d.btc_pct)}</td>
                <td className="num">{d.btc_added == null ? 'n/a' : f(d.btc_added, 0)}</td>
                <td className={`num ${d.btc_per_share_pct > 0 ? 'up' : d.btc_per_share_pct < 0 ? 'down' : ''}`}>{pct(d.btc_per_share_pct, 2)}</td></tr>
            ))}</tbody>
          </table>
          <p className="tool-note">BTC per share rising = accretive (shares sold above NAV to buy BTC); falling = dilutive. Based on the known figures {sig.dilution_known_points?.join(', ')} and interpolated in between, so short windows are approximate until weekly figures are recorded (the SEC contact or weekly overrides).</p>
        </div>
        <div className="tool-grow panel">
          <div className="tool-section"><Tip text={TIP.backtest} align="left">What happened next, historically</Tip></div>
          <p className="tool-note">MSTR's return over the following 30/90/180 days after past days with <b>{bt.condition}</b>, since {bt.from}, compared with all days in the same period. Overlapping windows: "episodes" is the real number of separate occasions. Descriptive history, not a forecast.</p>
          <table className="tool-table">
            <thead><tr><th>After</th><th className="num"><Tip text={TIP.episodes}>Days (episodes)</Tip></th><th className="num">Median</th><th className="num"><Tip text={TIP.middle_half}>Middle half</Tip></th><th className="num">% up</th><th className="num"><Tip text={TIP.baseline} align="right">All days: median, % up</Tip></th></tr></thead>
            <tbody>{bt.rows.map((x: any) => (
              <tr key={x.horizon_days}><td>{x.horizon_days} days</td><td className="num">{x.n} ({x.episodes})</td>
                <td className="num">{x.median == null ? 'too few' : pct(x.median, 0)}</td>
                <td className="num">{x.p25 == null ? '' : `${pct(x.p25, 0)} to ${pct(x.p75, 0)}`}</td>
                <td className="num">{x.pct_up == null ? '' : `${x.pct_up.toFixed(0)}%`}</td>
                <td className="num muted">{pct(x.base_median, 0)}, {x.base_pct_up?.toFixed(0)}%</td></tr>
            ))}</tbody>
          </table>
        </div>
      </div>

      <ChartCard title="Premium stretch: equity mNAV vs its own trailing year (z-score)" loading={!data} error={null}
        description={<p>(equity mNAV − its 365-day average) ÷ its 365-day standard deviation. Shows whether the premium is high or low <i>relative to its own recent history</i>, which matters because the premium's typical level drifts over time.</p>}
        usage="Above +1: the premium is stretched vs the past year; below −1: compressed. Direction matters as much as the level.">
        {zOpt && <EChart option={zOpt} height={300} />}
      </ChartCard>
    </>
  )
}
