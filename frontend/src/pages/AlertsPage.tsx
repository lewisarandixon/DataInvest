import { useEffect, useMemo, useState } from 'react'
import { addAlert, deleteAlert, getAlerts, getCatalog, markAlertsSeen, type Alert, type SeriesMeta } from '../api'
import { fmtNum } from '../lib/format'

const PRESETS: { label: string; series_id: string; op: 'above' | 'below'; threshold: number }[] = [
  { label: 'BTC summary risk drops below 0.2 (accumulation zone)', series_id: 'btc.risk.summary', op: 'below', threshold: 0.2 },
  { label: 'BTC summary risk rises above 0.8 (take-profit zone)', series_id: 'btc.risk.summary', op: 'above', threshold: 0.8 },
  { label: 'Liquidity risk falls below 0.5 (no longer tight)', series_id: 'macro.liquidity_risk', op: 'below', threshold: 0.5 },
  { label: 'Recession risk rises above 0.5', series_id: 'macro.recession_risk', op: 'above', threshold: 0.5 },
  { label: 'Initial claims 4-wk average above 300K (Cowen recession line)', series_id: 'macro.claims_4wk', op: 'above', threshold: 300000 },
  { label: 'Sahm rule reaches 0.5', series_id: 'fred.SAHMREALTIME', op: 'above', threshold: 0.5 },
  { label: 'MVRV Z-Score below 0 (price under realized value)', series_id: 'btc.mvrv_z', op: 'below', threshold: 0 },
]

export function AlertsPage() {
  const [alerts, setAlerts] = useState<Alert[]>([])
  const [catalog, setCatalog] = useState<SeriesMeta[]>([])
  const [q, setQ] = useState('')
  const [sid, setSid] = useState('btc.risk.summary')
  const [op, setOp] = useState<'above' | 'below'>('below')
  const [thr, setThr] = useState('0.2')
  const [label, setLabel] = useState('')
  const [err, setErr] = useState<string | null>(null)

  const load = () => getAlerts().then(setAlerts)
  useEffect(() => {
    load()
    getCatalog().then(setCatalog)
    markAlertsSeen()
  }, [])

  const matches = useMemo(() => {
    const f = q.toLowerCase()
    return catalog.filter((m) => !f || m.name.toLowerCase().includes(f) || m.series_id.includes(f)).slice(0, 200)
  }, [catalog, q])
  const meta = catalog.find((m) => m.series_id === sid)

  const create = async (a = { series_id: sid, op, threshold: Number(thr), label }) => {
    setErr(null)
    try { await addAlert(a); setLabel(''); load() } catch (e) { setErr(String(e)) }
  }

  return (
    <div className="chart-page">
      <h1>Alerts</h1>
      <p className="muted">Alerts are checked after every refresh (live quotes every 15 minutes, full data every 6 hours while the app is running). A triggered alert shows a bell in the top bar until you open this page.</p>

      <section className="panel">
        <h2>Quick add</h2>
        <div className="presets left">
          {PRESETS.map((p) => <button key={p.label} onClick={() => create({ ...p })}>{p.label}</button>)}
        </div>
      </section>

      <section className="panel">
        <h2>Custom alert</h2>
        <div className="alert-form">
          <div className="field grow">
            <span className="field-label">Series (search {catalog.length} series)</span>
            <input className="select" placeholder="e.g. risk, MVRV, claims…" value={q} onChange={(e) => setQ(e.target.value)} />
            <select className="select" size={6} value={sid} onChange={(e) => setSid(e.target.value)}>
              {matches.map((m) => <option key={m.series_id} value={m.series_id}>{m.name} — {m.series_id} ({m.unit})</option>)}
            </select>
          </div>
          <div className="field">
            <span className="field-label">Condition</span>
            <div className="toggle">
              <button className={op === 'above' ? 'on' : ''} onClick={() => setOp('above')}>Rises above</button>
              <button className={op === 'below' ? 'on' : ''} onClick={() => setOp('below')}>Falls below</button>
            </div>
          </div>
          <div className="field">
            <span className="field-label">Level {meta ? `(${meta.unit})` : ''}</span>
            <input className="select" type="number" value={thr} onChange={(e) => setThr(e.target.value)} style={{ width: 120 }} />
          </div>
          <div className="field grow">
            <span className="field-label">Note (optional)</span>
            <input className="select" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Why this level matters" />
          </div>
          <button className="btn" onClick={() => create()}>Add alert</button>
        </div>
        {err && <div className="state error" style={{ padding: 8 }}>{err}</div>}
      </section>

      <section className="panel">
        <h2>Your alerts</h2>
        {alerts.length === 0 ? <p className="muted">No alerts yet.</p> : (
          <table className="table">
            <thead><tr><th>Status</th><th>Series</th><th>Condition</th><th>Latest</th><th>Last triggered</th><th>Note</th><th /></tr></thead>
            <tbody>
              {alerts.map((a) => (
                <tr key={a.id}>
                  <td><span className={`light ${a.triggered ? 'red' : 'green'}`} style={{ display: 'inline-block', marginRight: 6 }} />{a.triggered ? 'Triggered' : 'Watching'}</td>
                  <td>{a.series_name}<div className="muted small">{a.series_id}</div></td>
                  <td>{a.op === 'above' ? 'Rises above' : 'Falls below'} {fmtNum(a.threshold, 3)}</td>
                  <td>{fmtNum(a.last_value, 3)}<div className="muted small">{a.last_date}</div></td>
                  <td className="muted">{a.triggered_at ? a.triggered_at.replace('T', ' ').slice(0, 16) + ' UTC' : '—'}</td>
                  <td className="muted">{a.label}</td>
                  <td><button className="link-btn" onClick={() => deleteAlert(a.id).then(load)}>Delete</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  )
}
