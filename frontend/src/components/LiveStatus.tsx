import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { bumpData, getAlerts, getStatus, type Status } from '../api'
import { fmtUsd } from '../lib/format'
import { last } from '../lib/series'
import { useSeries } from '../lib/useSeries'

function ago(iso: string | null | undefined): string {
  if (!iso) return 'never'
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m}m ago`
  const h = Math.round(m / 60)
  return h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`
}

/** Top-bar indicator: live BTC price, time since the last refresh, refresh activity and unseen alerts.
 *  Polls the server every 30s and reloads open charts when a refresh finishes. */
export function LiveStatus() {
  const [status, setStatus] = useState<Status | null>(null)
  const [unseen, setUnseen] = useState(0)
  const lastRefresh = useRef<string | null>(null)
  const { data } = useSeries(['btc.price'])
  const btc = data ? last(data['btc.price'].data) : undefined

  useEffect(() => {
    let alive = true
    const poll = async () => {
      try {
        const [s, a] = await Promise.all([getStatus(), getAlerts()])
        if (!alive) return
        setStatus(s)
        setUnseen(a.filter((x) => x.triggered && !x.seen).length)
        const stamp = s.refresh.last ?? s.updated_at
        if (lastRefresh.current && stamp !== lastRefresh.current && !s.refresh.running) bumpData()
        lastRefresh.current = stamp
      } catch { /* server restarting */ }
    }
    poll()
    const id = setInterval(poll, 30_000)
    return () => { alive = false; clearInterval(id) }
  }, [])

  const updated = status?.last_live && status?.last_full
    ? (status.last_live > status.last_full ? status.last_live : status.last_full)
    : status?.last_full ?? status?.updated_at
  const running = status?.refresh.running
  return (
    <div className="live">
      {unseen > 0 && <Link to="/alerts" className="alert-badge" title="Triggered alerts">🔔 {unseen}</Link>}
      <Link to="/data" className="live-chip" title={status ? `Last full download ${ago(status.last_full)} · live quotes every ${status.refresh.live_minutes} min` : ''}>
        <span className={`dot ${running ? 'busy' : status ? 'ok' : ''}`} />
        {btc && <b>BTC {fmtUsd(btc[1])}</b>}
        <span className="muted">{running ? `updating (${status?.refresh.kind})…` : `updated ${ago(updated)}`}</span>
      </Link>
    </div>
  )
}
