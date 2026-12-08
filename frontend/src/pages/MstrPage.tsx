import React, { useEffect, useMemo, useState } from 'react'
import { ChartCard } from '../components/ChartCard'
import { EChart } from '../components/EChart'
import { baseOption, valueAxis } from '../lib/chartKit'
import { C } from '../lib/colors'
import { useSeries } from '../lib/useSeries'
import { last } from '../lib/series'
import { MstrHistory } from '../charts/MstrHistory'
import { MstrKeyLevels } from '../charts/MstrKeyLevels'
import { MstrTrend } from '../charts/MstrTrend'
import { MstrSignals, type Signals } from '../charts/MstrSignals'
import { Tip } from '../components/Tip'
import { TIP } from '../lib/mstrTips'
import './tools.css'

/* eslint-disable @typescript-eslint/no-explicit-any */

interface Quote { value: number | null; ts: string | null; source: string | null; live: boolean; status: string; age_minutes: number | null }
interface InputRow {
  key: string; label: string; value: number | null; source: string | null; as_of: string | null; age_days: number | null
  override: boolean; status: 'ok' | 'stale' | 'missing'; note: string | null
  fetched_value: number | null; fetched_source: string | null; fetched_as_of: string | null
}
interface Snapshot {
  prices: { btc: Quote; mstr: Quote; gbpusd: Quote }
  metrics: Record<string, number | null>
  inputs: InputRow[]
  missing: string[]
  warnings: string[]
  fetch_errors: { name: string; at: string; message: string }[]
  health: Health
  settings: any
  definitions: Record<string, string>
  grid_default: number[]
}
interface HealthSource { item: string; detail?: string; source?: string | null; as_of?: string | null; age_days?: number | null; status: string; fix?: string }
interface Health { flags: { level: 'red' | 'amber'; text: string }[]; red: number; amber: number; sources: HealthSource[]; failures: { at: string; source: string; message: string }[] }
interface Rung { btc: number; alloc_gbp: number }

const post = async (url: string, body: unknown) => {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const j = await r.json()
  if (!r.ok) throw new Error(j.detail ?? `HTTP ${r.status}`)
  return j
}

const usd = (v: number | null | undefined, d = 2) => (v == null ? 'n/a' : `$${v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}`)
const gbp = (v: number | null | undefined) => (v == null ? 'n/a' : `£${v.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
const num = (v: number | null | undefined, d = 2) => (v == null ? 'n/a' : v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }))
const big = (v: number | null | undefined) => {
  if (v == null) return 'n/a'
  const a = Math.abs(v)
  return a >= 1e9 ? `$${(v / 1e9).toFixed(2)}B` : a >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v.toLocaleString('en-US')
}
const when = (ts: string | null) => (ts ? new Date(ts).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'n/a')
const STATUS_CLS: Record<string, string> = { live: 'up', 'last close': 'muted', stale: 'down', unavailable: 'down', ok: 'up', missing: 'down' }

function QuoteTile({ label, q, digits = 2, tip, hero }: { label: string; q: Quote; digits?: number; tip?: string; hero?: boolean }) {
  return <div className={hero ? 'tool-stat hero' : 'tool-stat'}>
    <div className="tool-stat-label"><Tip text={tip} align="left">{label}</Tip></div>
    <div className="tool-stat-value">{q.value == null ? 'unavailable' : num(q.value, digits)}</div>
    <div className="tool-stat-sub" title={q.source ?? ''}><span className={STATUS_CLS[q.status]}>{q.status}</span> · {when(q.ts)}</div>
  </div>
}

function Metric({ label, value, def, tip, sub, hero }: { label: string; value: string; def?: string; tip?: string; sub?: React.ReactNode; hero?: boolean }) {
  return <div className={hero ? 'tool-stat hero' : 'tool-stat'}>
    <div className="tool-stat-label"><Tip text={tip} formula={def} align="left">{label}</Tip></div>
    <div className="tool-stat-value">{value}</div>
    {sub && <div className="tool-stat-sub">{sub}</div>}
  </div>
}

const SECTIONS: [string, string][] = [['summary', 'Summary'], ['levels', 'Key levels'], ['calculator', 'Calculator'], ['ladder', 'Ladder'],
  ['trend', 'Trendline'], ['signals', 'Signals'], ['history', 'History'], ['health', 'Data health']]

function InputEditor({ row, onSaved }: { row: InputRow; onSaved: (s: Snapshot) => void }) {
  const [val, setVal] = useState('')
  const [src, setSrc] = useState('')
  const [asOf, setAsOf] = useState(new Date().toISOString().slice(0, 10))
  const [err, setErr] = useState('')
  const save = async (clear = false) => {
    setErr('')
    try {
      const v = clear ? null : Number(val.replace(/[,_\s]/g, ''))
      if (!clear && !(v != null && Number.isFinite(v) && v >= 0)) { setErr('enter a number'); return }
      onSaved(await post(`/api/mstr/inputs/${row.key}`, { value: v, source: clear ? null : src || 'manual', as_of: clear ? null : asOf }))
      setVal(''); setSrc('')
    } catch (e) { setErr(String((e as Error).message)) }
  }
  return (
    <tr>
      <td><Tip text={row.note ?? undefined} align="left">{row.label}</Tip></td>
      <td className="num">{row.value == null ? '—' : row.value.toLocaleString('en-US')}</td>
      <td><span className={`st-${row.status}`}>{row.status === 'ok' ? 'ok' : `⚑ ${row.status}`}</span>{row.age_days != null && <span className="muted"> · {row.age_days}d</span>}</td>
      <td className="muted small" style={{ whiteSpace: 'normal', maxWidth: 300 }}>{row.override ? <Tip text={TIP.override} align="left">[override]</Tip> : ''} {row.source ?? '—'}{row.as_of ? ` · ${row.as_of}` : ''}</td>
      <td style={{ whiteSpace: 'nowrap' }}>
        <input className="tool-input" style={{ width: 120 }} placeholder="new value" value={val} onChange={(e) => setVal(e.target.value)} />{' '}
        <input className="tool-input" style={{ width: 130 }} placeholder="source" value={src} onChange={(e) => setSrc(e.target.value)} />{' '}
        <input className="tool-input" type="date" style={{ width: 130 }} value={asOf} onChange={(e) => setAsOf(e.target.value)} />{' '}
        <button className="btn sm" disabled={!val.trim()} onClick={() => save()}>Override</button>
        {row.override && <> <button className="tool-btn-sm" onClick={() => save(true)} title={`Back to ${row.fetched_value?.toLocaleString('en-US') ?? 'none'} (${row.fetched_source ?? ''})`}>Clear</button></>}
        {err && <span className="down small"> {err}</span>}
      </td>
    </tr>
  )
}

export function MstrPage() {
  const [snap, setSnap] = useState<Snapshot | null>(null)
  const [err, setErr] = useState('')
  const [updMsg, setUpdMsg] = useState('')
  const [lo, setLo] = useState<number | null>(null)
  const [hi, setHi] = useState<number | null>(null)
  const [step, setStep] = useState<number | null>(null)
  const [mnavText, setMnavText] = useState('')
  const [limit, setLimit] = useState<number>(0)
  const [rungs, setRungs] = useState<Rung[]>([])
  const [ladderMnav, setLadderMnav] = useState(1)
  const [fee, setFee] = useState(0.15)
  const [whole, setWhole] = useState(true)
  const [calc, setCalc] = useState<any>(null)
  const ref = useSeries(['btc.realized_price', 'btc.balanced_price'])
  const [sig, setSig] = useState<Signals | null>(null)

  const load = () => fetch('/api/mstr/snapshot').then((r) => r.json()).then((s: Snapshot) => {
    setSnap(s)
    setErr('')
    const g = s.grid_default
    setLo((v) => v ?? g[0]); setHi((v) => v ?? g[g.length - 1]); setStep((v) => v ?? (g[1] - g[0] || 5000))
    setMnavText((v) => v || s.settings.mnav_scenarios.join(', '))
    setRungs((v) => (v.length ? v : s.settings.ladder.default_rungs))
    setLadderMnav(s.settings.ladder.default_mnav)
    setFee((v) => (v === 0.15 ? s.settings.fx_fee * 100 : v))
    setWhole(s.settings.ladder.whole_shares)
    setLimit((v) => v || Math.round(s.prices.mstr.value ?? 0))
  }).catch((e) => setErr(String(e)))
  const loadSig = () => fetch('/api/mstr/signals').then((r) => r.json()).then(setSig).catch(() => {})
  useEffect(() => { load(); loadSig(); const t = setInterval(load, 60_000); const t2 = setInterval(loadSig, 300_000); return () => { clearInterval(t); clearInterval(t2) } }, [])

  const mnavs = useMemo(() => mnavText.split(/[,\s]+/).map(Number).filter((x) => Number.isFinite(x) && x > 0).slice(0, 10), [mnavText])
  const refLevels = useMemo(() => {
    const out: { name: string; value: number; color: string }[] = []
    const r = last(ref.data?.['btc.realized_price']?.data ?? []); if (r) out.push({ name: 'Realized price', value: r[1], color: C.cyan ?? '#36c5d6' })
    const b = last(ref.data?.['btc.balanced_price']?.data ?? []); if (b) out.push({ name: 'Balanced price', value: b[1], color: '#a77bf3' })
    return out
  }, [ref.data])

  useEffect(() => {
    if (!snap || lo == null || hi == null || !step || !mnavs.length) return
    const prices: number[] = []
    for (let p = lo; p <= hi + 1e-9 && prices.length < 400; p += step) prices.push(p)
    const t = setTimeout(() => {
      post('/api/mstr/calc', { btc_prices: prices, mnavs, limit_usd: limit || null, rungs: rungs.filter((r) => r.btc > 0 && r.alloc_gbp > 0),
        ladder_mnav: ladderMnav, fx_fee: fee / 100, whole_shares: whole }).then(setCalc).catch((e) => setErr(String(e)))
    }, 250)
    return () => clearTimeout(t)
  }, [snap, lo, hi, step, mnavs, limit, rungs, ladderMnav, fee, whole])

  const chart = useMemo(() => {
    if (!calc?.grid?.length) return null
    const opt: any = baseOption({ zoom: false, legend: true, xType: 'value', tooltipX: (v: number) => `BTC ${usd(v, 0)}` })
    opt.xAxis = { type: 'value', min: 'dataMin', max: 'dataMax',
      axisLabel: { color: C.muted, formatter: (v: number) => `$${(v / 1000).toFixed(0)}k` }, splitLine: { show: false } }
    opt.yAxis = [valueAxis({ name: 'MSTR fair price (USD)' }, 0)]
    const colors = ['#3ddc84', '#3b8eea', '#e6d74a', '#f5a524', '#f0505a', '#d36bd8', '#14b8a6']
    opt.series = calc.mnavs.map((m: number, i: number) => ({
      type: 'line', name: `mNAV ${m}`, showSymbol: false, lineStyle: { width: 1.5, color: colors[i % colors.length] }, itemStyle: { color: colors[i % colors.length] },
      data: calc.grid.filter((r: any) => r.prices[i] != null).map((r: any) => [r.btc, r.prices[i]]),
    }))
    const b = snap?.prices.btc.value, m = snap?.prices.mstr.value
    if (b && m) opt.series.push({ type: 'scatter', name: 'Now', symbolSize: 10, itemStyle: { color: '#fff' }, data: [[b, m]], z: 5 })
    opt.series[0].markLine = { silent: true, symbol: 'none', data: refLevels.map((r) => ({ xAxis: r.value, lineStyle: { color: r.color, type: 'dashed' },
      label: { formatter: `${r.name}\n${usd(r.value, 0)}`, color: r.color, fontSize: 10 } })) }
    opt.legend.data = [...calc.mnavs.map((m: number) => `mNAV ${m}`), 'Now']
    return opt
  }, [calc, snap, refLevels])

  if (!snap) return <div className="panel">{err ? <span className="down">{err}</span> : 'Loading…'}</div>
  const { prices: p, metrics: m, definitions: d } = snap
  const btcNow = p.btc.value
  const ladderRows: any[] = calc?.ladder ?? []
  const tot = ladderRows.reduce((a, r) => ({ gbp: a.gbp + (r.cost_gbp ?? 0), usd: a.usd + (r.cost_usd ?? 0), sh: a.sh + (r.shares ?? 0), fee: a.fee + (r.fx_fee_gbp ?? 0) }), { gbp: 0, usd: 0, sh: 0, fee: 0 })
  // Grid: nearest row to spot is highlighted; reference levels are shown as their own rows.
  const gridRows = [...(calc?.grid ?? []).map((r: any) => ({ ...r, kind: 'grid' }))]
  if (calc?.grid?.length) {
    for (const rl of refLevels) gridRows.push({ btc: rl.value, kind: rl.name, prices: null })
    gridRows.sort((a, b) => b.btc - a.btc)
  }
  const nearest = btcNow && calc?.grid?.length ? calc.grid.reduce((a: any, r: any) => (Math.abs(r.btc - btcNow) < Math.abs(a.btc - btcNow) ? r : a)).btc : null

  const h = snap.health
  const runway = m.runway_years
  const btcVsImplied = btcNow && m.implied_btc ? (btcNow / m.implied_btc - 1) * 100 : null

  return (
    <div className="tool-page">
      <h1 style={{ margin: '4px 10px 2px' }}>Strategy (MSTR) vs Bitcoin</h1>
      <p className="tool-note">Where MSTR would trade for a given BTC price, using Strategy's own definitions. This is information for your own decisions, not a buy or sell signal. Limit prices are in USD; only costs are converted to GBP. Hover any <span className="muted">ⓘ</span> for what a number means and how it's calculated.</p>

      <nav className="mstr-nav">
        {SECTIONS.map(([id, label]) => <a key={id} href={`#${id}`} onClick={(e) => { e.preventDefault(); document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' }) }}>{label}
          {id === 'health' && (h.red ? <span className="badge red">{h.red}</span> : h.amber ? <span className="badge amber">{h.amber}</span> : <span className="badge green">✓</span>)}</a>)}
      </nav>

      <section id="summary" className="mstr-sec">
        {snap.warnings.map((w) => <div key={w} className="tool-warn">⚠ {w}</div>)}
        <div className="tool-stats">
          <QuoteTile label="BTC (USD)" q={p.btc} tip={TIP.btc} hero />
          <QuoteTile label="MSTR (USD)" q={p.mstr} tip={TIP.mstr} hero />
          <Metric label="Equity mNAV" value={num(m.equity_mnav, 3)} def={d.equity_mnav} tip={TIP.equity_mnav} hero
            sub={m.premium_pct == null ? undefined : <>{m.premium_pct > 0 ? 'premium' : 'discount'} {Math.abs(m.premium_pct).toFixed(1)}%</>} />
          <Metric label="Enterprise mNAV" value={num(m.enterprise_mnav, 3)} def={d.enterprise_mnav} tip={TIP.enterprise_mnav} hero sub="Strategy's headline mNAV" />
          <Metric label="NAV per share" value={usd(m.nav_per_share)} def={d.nav_per_share} tip={TIP.nav_per_share} hero
            sub={m.nav_per_share && p.mstr.value ? <>MSTR is {usd(p.mstr.value - m.nav_per_share)} {p.mstr.value >= m.nav_per_share ? 'above' : 'below'}</> : undefined} />
          <Metric label="Implied BTC (mNAV 1)" value={usd(m.implied_btc, 0)} def={d.implied_btc} tip={TIP.implied_btc} hero
            sub={btcVsImplied == null ? undefined : <>BTC is {Math.abs(btcVsImplied).toFixed(0)}% {btcVsImplied < 0 ? 'below' : 'above'}</>} />
          <Metric label="Reserve runway" value={runway == null ? 'n/a' : `${runway.toFixed(1)} years`} def={d.runway_years} tip={TIP.runway_years} hero
            sub={sig?.runway?.direction ? <>quarter-to-quarter: <span className={sig.runway.direction === 'rising' ? 'up' : sig.runway.direction === 'falling' ? 'down' : 'muted'}>{sig.runway.direction}</span></> : undefined} />
        </div>
        <div className="tool-stats">
          <Metric label="NAV leverage to BTC" value={m.leverage == null ? 'n/a' : `${m.leverage.toFixed(2)}×`} def={d.leverage} tip={TIP.leverage} />
          <Metric label="Net reserve" value={big(m.net_reserve)} def={d.net_reserve} tip={TIP.net_reserve} />
          <Metric label="Breakeven BTC" value={usd(m.breakeven_btc, 0)} def={d.breakeven_btc} tip={TIP.breakeven_btc} />
          <QuoteTile label="GBP/USD" q={p.gbpusd} digits={4} tip={TIP.gbpusd} />
        </div>
        <div className="health-strip">
          {h.red ? <span className="down">⚑ {h.red} data problem{h.red > 1 ? 's' : ''}: some numbers may be off.</span>
            : h.amber ? <span style={{ color: 'var(--amber)' }}>{h.amber} data warning{h.amber > 1 ? 's' : ''}.</span>
            : <span className="up">✓ All inputs within their age limits.</span>}
          <a href="#health" onClick={(e) => { e.preventDefault(); document.getElementById('health')?.scrollIntoView({ behavior: 'smooth' }) }}>Data health →</a>
          <span className="muted">BTC {p.btc.status} · MSTR {p.mstr.status} ({when(p.mstr.ts)})</span>
        </div>
        <details className="defs">
          <summary>Definitions used (Strategy's own; other sites define mNAV differently)</summary>
          <p className="tool-note">{Object.entries(d).map(([k, v]) => <span key={k}><b>{k.replace(/_/g, ' ')}</b>: {v}<br /></span>)}
            Diluted shares = basic + options + RSUs. Convertible notes are counted once, as debt, so their conversion shares are excluded.</p>
        </details>
      </section>

      <section id="levels" className="mstr-sec">
        <MstrKeyLevels btcNow={p.btc.value} mstrNow={p.mstr.value} mnavNow={m.equity_mnav} leverage={m.leverage} missing={snap.missing} regime={sig && !sig.error ? sig.regime : null}
          stale={snap.inputs.filter((r) => r.status === 'stale').map((r) => `${r.label} (as of ${r.as_of})`)} />
      </section>

      <section id="calculator" className="mstr-sec">
      <ChartCard title="MSTR fair price by BTC price and mNAV"
        subtitle={`x axis: BTC price (USD). Fair price = mNAV × NAV per share. White dot = now${refLevels.length ? '; dashed lines = on-chain reference levels' : ''}.`}
        loading={!calc && !snap.missing.length} error={snap.missing.length ? `Missing inputs: ${snap.missing.join(', ')}. Enter them in the Data health panel.` : null}
        controls={<>
          <div className="field"><span className="field-label">BTC from</span><input className="tool-input" style={{ width: 100 }} type="number" value={lo ?? ''} onChange={(e) => setLo(Number(e.target.value))} /></div>
          <div className="field"><span className="field-label">to</span><input className="tool-input" style={{ width: 100 }} type="number" value={hi ?? ''} onChange={(e) => setHi(Number(e.target.value))} /></div>
          <div className="field"><span className="field-label">step</span><input className="tool-input" style={{ width: 90 }} type="number" value={step ?? ''} onChange={(e) => setStep(Math.max(100, Number(e.target.value)))} /></div>
          <div className="field"><span className="field-label">mNAV scenarios</span><input className="tool-input" style={{ width: 180 }} value={mnavText} onChange={(e) => setMnavText(e.target.value)} /></div>
        </>}
        description={<p>Each line is MSTR's price if the stock traded at that multiple of NAV. {d.fair_price}</p>}
        usage="Read across from a BTC level you care about to see the MSTR price at different premiums. A rising premium lifts every line; a falling premium can push MSTR down even if BTC holds."
      >
        {chart && <EChart option={chart} height={420} />}
      </ChartCard>

      <div className="tool-row">
        <div className="tool-grow panel">
          <div className="tool-section"><Tip text={TIP.grid} formula={d.fair_price} align="left">Sensitivity grid: MSTR price (USD)</Tip></div>
          <div style={{ maxHeight: 520, overflow: 'auto' }}>
            <table className="tool-table">
              <thead><tr><th className="num">BTC</th>{(calc?.mnavs ?? []).map((x: number) => <th key={x} className="num">mNAV {x}</th>)}</tr></thead>
              <tbody>
                {gridRows.map((r: any) => r.kind === 'grid' ? (
                  <tr key={`g${r.btc}`} className={r.btc === nearest ? 'current' : ''}>
                    <td className="num">{usd(r.btc, 0)}{r.btc === nearest ? ' ◀ spot' : ''}</td>
                    {r.prices.map((v: number | null, i: number) => <td key={i} className="num">{usd(v)}</td>)}
                  </tr>
                ) : (
                  <tr key={`r${r.kind}`}><td className="num" style={{ color: '#a77bf3' }}>{usd(r.btc, 0)}</td>
                    <td colSpan={calc.mnavs.length} className="muted small">{r.kind} (BTC on-chain reference level)</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="tool-side panel" style={{ flex: '0 0 320px' }}>
          <div className="tool-section"><Tip text={TIP.reverse} formula="BTC = (limit × diluted shares ÷ mNAV − USD reserve − USD cash + debt + preferred) ÷ BTC held" align="left">Reverse solver</Tip></div>
          <p className="tool-note">The BTC price at which an MSTR limit price would be fair, at each mNAV.</p>
          <div className="tool-caps"><div className="field"><span className="field-label">MSTR limit (USD)</span>
            <input className="tool-input" type="number" style={{ width: 120 }} value={limit || ''} onChange={(e) => setLimit(Number(e.target.value))} /></div></div>
          <table className="tool-table">
            <thead><tr><th className="num">mNAV</th><th className="num">BTC needed</th><th className="num">vs spot</th></tr></thead>
            <tbody>{(calc?.reverse ?? []).map((r: any) => (
              <tr key={r.mnav}><td className="num">{r.mnav}</td><td className="num">{usd(r.btc, 0)}</td>
                <td className="num">{r.btc && btcNow ? `${((r.btc / btcNow - 1) * 100).toFixed(1)}%` : 'n/a'}</td></tr>
            ))}</tbody>
          </table>
        </div>
      </div>
      </section>

      <section id="ladder" className="mstr-sec panel">
        <div className="tool-section"><Tip text={TIP.ladder} formula="limit = fair price at that BTC level and mNAV; shares = floor(GBP × (1 − fee) × GBP/USD ÷ limit)" align="left">Limit-order ladder</Tip></div>
        <p className="tool-note">Enter BTC levels and how much (GBP) to put in at each. The MSTR limit is the fair price at that BTC level and your chosen mNAV. Shares are whole shares bought with the GBP after the FX fee; cost in GBP includes the fee. GBP/USD: {num(calc?.gbpusd ?? p.gbpusd.value, 4)} ({p.gbpusd.status}).</p>
        <div className="tool-caps">
          <div className="field"><span className="field-label">mNAV assumption</span><input className="tool-input" type="number" step="0.05" style={{ width: 90 }} value={ladderMnav} onChange={(e) => setLadderMnav(Number(e.target.value))} /></div>
          <div className="field"><span className="field-label"><Tip text={TIP.fx_fee} align="left">FX fee %</Tip></span><input className="tool-input" type="number" step="0.05" style={{ width: 80 }} value={fee} onChange={(e) => setFee(Number(e.target.value))} /></div>
          <div className="field"><span className="field-label">Shares</span>
            <div className="toggle"><button className={whole ? 'on' : ''} onClick={() => setWhole(true)}>Whole</button><button className={!whole ? 'on' : ''} onClick={() => setWhole(false)}>Fractional</button></div></div>
        </div>
        <table className="tool-table">
          <thead><tr><th className="num">BTC level</th><th className="num">Allocation £</th><th className="num">MSTR limit $</th><th className="num">Shares</th><th className="num">Cost $</th><th className="num">Cost £</th><th className="num">FX fee £</th><th></th><th></th></tr></thead>
          <tbody>
            {rungs.map((r, i) => {
              const res = ladderRows.find((x) => x.btc === r.btc && x.alloc_gbp === r.alloc_gbp)
              const upd = (k: keyof Rung, v: number) => setRungs(rungs.map((x, j) => (j === i ? { ...x, [k]: v } : x)))
              return (
                <tr key={i}>
                  <td className="num"><input className="tool-input" type="number" style={{ width: 100 }} value={r.btc} onChange={(e) => upd('btc', Number(e.target.value))} /></td>
                  <td className="num"><input className="tool-input" type="number" style={{ width: 90 }} value={r.alloc_gbp} onChange={(e) => upd('alloc_gbp', Number(e.target.value))} /></td>
                  <td className="num">{usd(res?.limit_usd)}</td>
                  <td className="num">{res?.shares == null ? 'n/a' : num(res.shares, whole ? 0 : 3)}</td>
                  <td className="num">{usd(res?.cost_usd)}</td>
                  <td className="num">{gbp(res?.cost_gbp)}</td>
                  <td className="num">{gbp(res?.fx_fee_gbp)}</td>
                  <td className="muted small">{res?.notes?.join('; ')}</td>
                  <td><button className="tool-btn-sm" onClick={() => setRungs(rungs.filter((_, j) => j !== i))}>Remove</button></td>
                </tr>
              )
            })}
            <tr><td colSpan={3}><button className="btn ghost sm" onClick={() => setRungs([...rungs, { btc: Math.round(((rungs[rungs.length - 1]?.btc ?? btcNow ?? 50000) * 0.9) / 1000) * 1000, alloc_gbp: rungs[rungs.length - 1]?.alloc_gbp ?? 1000 }])}>+ Add level</button></td>
              <td className="num"><b>{num(tot.sh, whole ? 0 : 3)}</b></td><td className="num"><b>{usd(tot.usd)}</b></td><td className="num"><b>{gbp(tot.gbp)}</b></td><td className="num">{gbp(tot.fee)}</td><td colSpan={2}></td></tr>
          </tbody>
        </table>
      </section>

      <section id="trend" className="mstr-sec"><MstrTrend btcNow={p.btc.value} /></section>

      <section id="signals" className="mstr-sec"><MstrSignals sig={sig} /></section>

      <section id="history" className="mstr-sec"><MstrHistory cfg={snap.settings.history} /></section>

      <section id="health" className="mstr-sec panel">
        <div className="tool-section" style={{ fontSize: 15 }}>Data health</div>
        <p className="tool-note">Every number on this page comes from the inputs and feeds below. Red = a number is wrong or unavailable until fixed; amber = worth a look. Age limits are in backend/app/mstr/settings.json (<code>staleness</code> for inputs, <code>health</code> for daily series).</p>
        {h.flags.length === 0 ? <div className="flag"><span className="up">✓ No problems found.</span></div>
          : h.flags.map((f) => <div key={f.text} className={`flag ${f.level}`}><span className="dot" />{f.text}</div>)}

        <div className="tool-section">Balance-sheet inputs</div>
        <p className="tool-note">Every calculation reads these. Fetched values come from SEC filings (quarterly XBRL; the weekly holdings 8-K once an SEC contact is set on the Data page). strategy.com blocks automated requests, so check it by eye and enter overrides for anything newer. Overrides win until cleared.</p>
        <div className="tool-caps">
          <button className="btn sm" onClick={async () => {
            setUpdMsg('Updating…')
            try { const r = await post('/api/mstr/update-inputs', {}); setSnap(r.snapshot)
              setUpdMsg([...r.report.changed.map((x: string) => `updated ${x}`), ...r.report.skipped, ...r.report.errors.map((x: string) => `error: ${x}`)].join(' · ') || 'No change.')
            } catch (e) { setUpdMsg(String((e as Error).message)) }
          }}>Update from SEC</button>
          <span className="muted small">{updMsg}</span>
        </div>
        <table className="tool-table">
          <thead><tr><th>Input</th><th className="num">Value used</th><th><Tip text={TIP.input_status}>Status</Tip></th><th>Source · as of</th><th>Manual override</th></tr></thead>
          <tbody>{snap.inputs.map((r) => <InputEditor key={r.key} row={r} onSaved={setSnap} />)}</tbody>
        </table>

        <div className="tool-section">Prices</div>
        <table className="tool-table">
          <thead><tr><th>Price</th><th className="num">Value</th><th>Status</th><th>Time</th><th>Source</th></tr></thead>
          <tbody>{(['btc', 'mstr', 'gbpusd'] as const).map((k) => (
            <tr key={k}><td>{k.toUpperCase()}</td><td className="num">{num(p[k].value, k === 'gbpusd' ? 4 : 2)}</td>
              <td className={STATUS_CLS[p[k].status]}>{p[k].status}</td><td>{when(p[k].ts)}</td><td className="muted small">{p[k].source}</td></tr>
          ))}</tbody>
        </table>

        <div className="tool-section">Feeds, files and derived series</div>
        <table className="tool-table">
          <thead><tr><th>Item</th><th>Status</th><th>As of</th><th>Source</th><th>Detail</th></tr></thead>
          <tbody>{h.sources.map((x) => (
            <tr key={x.item}><td>{x.item}</td>
              <td className={`st-${x.status}`}>{x.status === 'ok' || x.status === 'off' ? x.status : `⚑ ${x.status}`}</td>
              <td>{x.as_of ?? '—'}{x.age_days != null && <span className="muted"> · {x.age_days}d</span>}</td>
              <td className="muted small">{x.source ?? ''}</td>
              <td className="muted small" style={{ whiteSpace: 'normal', maxWidth: 420 }}>{x.detail}{x.fix ? <><br /><span style={{ color: 'var(--amber)' }}>{x.fix}</span></> : null}</td></tr>
          ))}</tbody>
        </table>

        <div className="tool-section">Fetch failures (last {snap.settings.health?.failure_log_days ?? 14} days)</div>
        {h.failures.length === 0 && snap.fetch_errors.length === 0 ? <p className="tool-note">None.</p> : (
          <table className="tool-table">
            <thead><tr><th>When</th><th>Source</th><th>Message</th></tr></thead>
            <tbody>
              {snap.fetch_errors.map((e) => <tr key={`live${e.name}`}><td>{when(e.at)}</td><td>{e.name} <span className="muted small">(this session)</span></td><td className="muted small" style={{ whiteSpace: 'normal' }}>{e.message}</td></tr>)}
              {h.failures.map((e, i) => <tr key={i}><td>{when(e.at)}</td><td>{e.source}</td><td className="muted small" style={{ whiteSpace: 'normal', maxWidth: 700 }}>{e.message}</td></tr>)}
            </tbody>
          </table>)}
        <p className="tool-note">A failed live price falls back automatically (BTC: Coinbase → CoinGecko → daily close; MSTR: Yahoo intraday → daily close; GBP/USD: Yahoo → daily close → FRED). Failures are written to the ingest log in data/investing.db.</p>
      </section>
    </div>
  )
}
