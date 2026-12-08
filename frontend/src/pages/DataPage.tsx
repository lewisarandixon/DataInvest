import { useEffect, useState } from 'react'
import { ApiKeysPanel } from '../components/ApiKeysPanel'
import { bumpData, getCatalog, getStatus, triggerRefresh, type SeriesMeta, type Status } from '../api'

const SOURCES: Record<string, { name: string; what: string; cadence: string; key: string }> = {
  coinmetrics: { name: 'CoinMetrics Community API', what: 'Crypto daily closes, market caps, MVRV, supply, issuance, fees, hash rate, addresses, BTC exchange inflows/outflows/balances (whale metrics)', cadence: 'Daily close, published the next morning (UTC)', key: 'None (free, non-commercial licence)' },
  live: { name: 'CoinGecko + Yahoo live quotes', what: "Today's intraday price for every crypto (24/7) and stocks/indices/metals during US market hours", cadence: 'Every 15 minutes while the app runs', key: 'None' },
  fred: { name: 'FRED (St. Louis Fed)', what: 'Rates, yields, liquidity, labour, inflation, GDP, credit spreads, recession dates', cadence: 'As each statistic is released (daily → quarterly)', key: 'Optional FRED_API_KEY (works without)' },
  yahoo: { name: 'Yahoo Finance (yfinance)', what: 'S&P 500, Nasdaq, Dow, Russell, VIX, DXY, gold/silver/copper/platinum futures, stocks', cadence: 'Daily close + intraday during market hours', key: 'None (unofficial, personal use)' },
  misc: { name: 'alternative.me · DefiLlama · Wikimedia · gold history', what: 'Fear & Greed, stablecoin supply, Wikipedia page views (coins, crypto figures, altcoins, macro), monthly gold since 1833', cadence: 'Daily', key: 'None' },
  trends: { name: 'Google Trends (pytrends)', what: 'Monthly search interest for bitcoin / ethereum / crypto since 2004', cadence: 'Once a day (complete months only)', key: 'None (unofficial)' },
  bgeo: { name: 'bitcoin-data.com (BGeometrics)', what: 'Balanced price, terminal price, CVDD, supply in profit', cadence: 'Once a day (free tier: 15 calls/day, last ~4 years; history accumulates)', key: 'None (paid key would unlock full history)' },
  youtube: { name: 'YouTube Data API', what: 'Subscriber and view totals of major crypto channels (influencer attention)', cadence: 'Every full refresh; history builds from the day a key is added', key: 'Free key required (optional; add it below)' },
  derived: { name: 'Computed locally', what: 'Risk scores, regressions, realized price, MVRV-Z, liquidity & recession models, ratios', cadence: 'After every refresh', key: '—' },
}

const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString() : '—')

export function DataPage() {
  const [status, setStatus] = useState<Status | null>(null)
  const [catalog, setCatalog] = useState<SeriesMeta[]>([])
  const [q, setQ] = useState('')

  const load = () => {
    getStatus().then(setStatus)
    getCatalog().then(setCatalog)
  }
  useEffect(load, [])
  useEffect(() => {
    if (!status?.refresh.running) return
    const t = setInterval(() => getStatus().then((s) => {
      setStatus(s)
      if (!s.refresh.running) { bumpData(); load() }
    }), 3000)
    return () => clearInterval(t)
  }, [status?.refresh.running])

  const run = (kind: 'full' | 'live') => triggerRefresh(kind).then(() => setTimeout(() => getStatus().then(setStatus), 500))
  const rows = catalog.filter((m) => !q || `${m.series_id} ${m.name} ${m.category} ${m.subcategory} ${m.source}`.toLowerCase().includes(q.toLowerCase()))
  const r = status?.refresh

  return (
    <div className="data-page">
      <div className="dash-head">
        <h1>Data</h1>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn ghost" disabled={r?.running} onClick={() => run('live')} title="Pull live prices and recompute (a few seconds)">Update live prices</button>
          <button className="btn" disabled={r?.running} onClick={() => run('full')} title="Re-download every series (1–2 minutes)">
            {r?.running ? `Refreshing (${r.kind})…` : 'Full refresh'}
          </button>
        </div>
      </div>
      {status && (
        <div className="panel">
          <div className="stat-row">
            <div><div className="tile-name">Series stored</div><div className="tile-val">{status.series}</div></div>
            <div><div className="tile-name">Last full download</div><div className="tile-val sm">{when(status.last_full)}</div></div>
            <div><div className="tile-name">Last live update</div><div className="tile-val sm">{when(status.last_live)}</div></div>
            <div><div className="tile-name">Auto-refresh</div><div className="tile-val sm">{r?.auto ? `On · live every ${r.live_minutes} min · full every ${r.full_hours} h` : 'Off'}</div></div>
            <div><div className="tile-name">Next full download</div><div className="tile-val sm">{when(r?.next_full)}</div></div>
          </div>
          {r?.message && <p className="muted small">Last run: {r.message}</p>}
          {status.failures.length > 0 && (
            <details><summary className="down">{status.failures.length} source(s) failed on their latest attempt (stored data is kept)</summary>
              <ul>{status.failures.map((f) => <li key={f.source}><code>{f.source}</code>: {f.message.slice(0, 220)}</li>)}</ul>
            </details>
          )}
        </div>
      )}

      <div className="panel">
        <h2>Where the data comes from</h2>
        <table className="table">
          <thead><tr><th>Source</th><th>What</th><th>Updates</th><th>API key</th><th>Series</th><th>Latest point</th></tr></thead>
          <tbody>
            {Object.entries(SOURCES).map(([k, s]) => {
              const st = status?.sources.find((x) => x.source === k)
              return (
                <tr key={k}>
                  <td><b>{s.name}</b></td><td className="muted">{s.what}</td><td className="muted">{s.cadence}</td><td className="muted">{s.key}</td>
                  <td>{k === 'live' ? '—' : st?.series ?? '—'}</td><td>{k === 'live' ? when(status?.last_live) : st?.latest_date ?? '—'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <ApiKeysPanel />

      <div className="panel">
        <h2>All series</h2>
        <input className="search" placeholder="Filter series…" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 360 }} />
        <table className="table">
          <thead><tr><th>Series id</th><th>Name</th><th>Category</th><th>Source</th><th>Freq</th><th>First</th><th>Last</th><th>Obs</th></tr></thead>
          <tbody>
            {rows.map((m) => (
              <tr key={m.series_id} title={m.description}>
                <td><code>{m.series_id}</code></td><td>{m.name}</td><td>{m.category} · {m.subcategory}</td>
                <td>{m.source}</td><td>{m.freq}</td><td>{m.first_date}</td><td>{m.last_date}</td><td>{m.n_obs}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
