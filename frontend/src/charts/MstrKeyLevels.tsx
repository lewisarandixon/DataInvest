import { useEffect, useMemo, useState } from 'react'
import type { Point } from '../api'
import { clip, last, sma } from '../lib/series'
import { useSeries } from '../lib/useSeries'
import { Tip } from '../components/Tip'
import { TIP } from '../lib/mstrTips'

/* "What would MSTR be if Bitcoin hits X?" — the plain-English entry point to the MSTR page.
   MSTR ≈ NAV per share at that BTC price × premium (mNAV). Prices come from the backend model (/api/mstr/calc). */

const DAY = 86_400_000
const usd = (v: number | null | undefined, d = 2) => (v == null ? 'n/a' : `$${v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}`)

export interface Level { name: string; btc: number; note: string }

/** Key BTC levels (on-chain and trend), today's price and an optional custom level, sorted low to high. */
export function useBtcLevels(btcNow: number | null, custom = ''): Level[] {
  const { data } = useSeries(['btc.price', 'btc.balanced_price', 'btc.realized_price', 'btc.cvdd'])
  return useMemo(() => {
    const L: Level[] = []
    const v = (id: string) => last(data?.[id]?.data ?? [])?.[1]
    const bal = v('btc.balanced_price'), rea = v('btc.realized_price'), cv = v('btc.cvdd')
    const ma = last(sma(data?.['btc.price']?.data ?? [], 1400))?.[1]
    if (bal) L.push({ name: 'Balanced price', btc: bal, note: 'has marked the deepest bear-market lows' })
    if (cv) L.push({ name: 'CVDD', btc: cv, note: 'on-chain floor touched at major bottoms' })
    if (rea) L.push({ name: 'Realized price', btc: rea, note: 'average cost of all coins; bear markets have bottomed near or below it' })
    if (ma) L.push({ name: '200-week moving average', btc: ma, note: 'long-term trend; past cycle floors' })
    if (btcNow) L.push({ name: 'Today', btc: btcNow, note: 'current BTC price' })
    const c = Number(custom.replace(/[,$\s]/g, ''))
    if (c > 0) L.push({ name: 'Your level', btc: c, note: 'the BTC price you typed' })
    return L.sort((a, b) => a.btc - b.btc)
  }, [data, btcNow, custom])
}

export interface RegimeStats { n: number; q: number[] | null; median?: number; first?: string }
export interface Regime {
  btc_uptrend: boolean | null; btc_trend_since: string | null; btc_vs_ma_pct: number | null; ma_days: number
  mnav: number; band: string | null; state: string | null; label: string | null
  stats: { uptrend: RegimeStats; downtrend: RegimeStats }; history_from: string; excluded_days: number
}
type Mode = 'regime' | 'uptrend' | 'downtrend' | 'year'

export function MstrKeyLevels({ btcNow, mstrNow, mnavNow, leverage, missing, stale, regime }: {
  btcNow: number | null; mstrNow: number | null; mnavNow: number | null; leverage: number | null; missing: string[]; stale: string[]
  regime: Regime | null
}) {
  const { data } = useSeries(['mstr.mnav.equity'])
  const [custom, setCustom] = useState<string>('')
  const [mode, setMode] = useState<Mode>('regime')
  const [prices, setPrices] = useState<(number | null)[][] | null>(null)

  const range = useMemo(() => {
    const eq: Point[] = data?.['mstr.mnav.equity']?.data ?? []
    const lp = last(eq)
    if (!lp) return null
    const y = clip(eq, lp[0] - 365 * DAY).map((p) => p[1])
    return { lo: Math.min(...y), hi: Math.max(...y) }
  }, [data])

  const levels = useBtcLevels(btcNow, custom)
  const curName = regime?.btc_uptrend == null ? null : regime.btc_uptrend ? 'uptrend' : 'downtrend'
  const which: 'uptrend' | 'downtrend' | null = mode === 'regime' ? curName : mode === 'year' ? null : mode
  const st = which ? regime?.stats?.[which] : null

  // Premium scenarios, sorted low to high so the columns read left (cautious) to right (optimistic).
  const cols = useMemo(() => {
    if (!mnavNow) return null
    const fixed = [
      { m: 1.0, label: 'No premium', sub: '1.00× (price = what it owns)', now: false, key: false, tip: TIP.kl_no_premium },
      { m: mnavNow, label: 'Premium as now', sub: `${mnavNow.toFixed(2)}×`, now: true, key: false, tip: TIP.kl_now },
    ]
    let scen: typeof fixed = []
    if (which && st?.q) {
      const [lo, mid, hi] = st.q
      scen = [
        { m: lo, label: 'Cautious', sub: `${lo.toFixed(2)}× (low end in ${which}s)`, now: false, key: true, tip: TIP.kl_low },
        { m: mid, label: `Typical in ${which}`, sub: `${mid.toFixed(2)}× (median)`, now: false, key: true, tip: TIP.kl_typical },
        { m: hi, label: 'Optimistic', sub: `${hi.toFixed(2)}× (high end in ${which}s)`, now: false, key: true, tip: TIP.kl_high },
      ]
    } else if (range) {
      scen = [
        { m: range.lo, label: 'Lowest premium', sub: `${range.lo.toFixed(2)}× (past year)`, now: false, key: true, tip: 'The lowest equity mNAV of the past year.' },
        { m: range.hi, label: 'Highest premium', sub: `${range.hi.toFixed(2)}× (past year)`, now: false, key: true, tip: 'The highest equity mNAV of the past year.' },
      ]
    }
    return [...scen, ...fixed].sort((a, b) => a.m - b.m)
  }, [range, mnavNow, which, st])
  const mnavs = useMemo(() => cols?.map((c) => c.m) ?? null, [cols])

  useEffect(() => {
    if (!mnavs || !levels.length || missing.length) return
    let alive = true
    fetch('/api/mstr/calc', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ btc_prices: levels.map((l) => l.btc), mnavs }) })
      .then((r) => r.json()).then((j) => alive && setPrices(j.grid.map((g: any) => g.prices))) // eslint-disable-line @typescript-eslint/no-explicit-any
      .catch(() => alive && setPrices(null))
    return () => { alive = false }
  }, [levels, mnavs, missing.length])

  if (missing.length) return <div className="tool-warn">Enter the missing inputs ({missing.join(', ')}) in the inputs table at the bottom of the page to see MSTR prices.</div>
  if (!mnavs || !cols) return null
  const up = regime?.stats?.uptrend, dn = regime?.stats?.downtrend
  const rng = (r?: RegimeStats) => (r?.q ? `${r.q[1].toFixed(2)}× (usually ${r.q[0].toFixed(2)}–${r.q[2].toFixed(2)}×)` : 'not enough history')
  const modes: { v: Mode; label: string }[] = [
    { v: 'regime', label: `Current regime${curName ? ` (${curName})` : ''}` },
    { v: 'downtrend', label: 'Downtrend' }, { v: 'uptrend', label: 'Uptrend' }, { v: 'year', label: 'Past-year low/high' },
  ]
  return (
    <div className="panel">
      <div className="tool-section" style={{ fontSize: 15 }}>What would MSTR be if Bitcoin hits…?</div>
      <p className="tool-note" style={{ maxWidth: 980 }}>
        MSTR's price ≈ <b>what Strategy owns per share</b> (its bitcoin plus cash, minus debt and preferred, divided by its shares) × <b>the premium</b> people pay on top.
        The first part moves with BTC{leverage ? <>, about {leverage.toFixed(1)}× as fast because of the debt</> : null}. The premium is the uncertain part, and it depends on the market phase.
        {regime && <> Since {regime.history_from.slice(0, 4)}, when BTC was <b>above</b> its 50-week average the premium was typically {rng(up)}; when <b>below</b>, {rng(dn)}.</>}
      </p>
      {regime?.btc_uptrend != null && (
        <div className="tool-note" style={{ fontSize: 13, color: 'var(--text)' }}>
          Now: BTC is in a <b className={regime.btc_uptrend ? 'up' : 'down'}>{regime.btc_uptrend ? 'uptrend' : 'downtrend'}</b>
          {regime.btc_vs_ma_pct != null && <> ({regime.btc_vs_ma_pct > 0 ? '+' : ''}{regime.btc_vs_ma_pct.toFixed(0)}% vs its 50-week average, since {regime.btc_trend_since})</>}.
          {' '}The premium is {regime.mnav.toFixed(2)}×: {regime.label}.
          {which === curName && st?.q && <> The columns below use the premium range seen in past {which}s.</>}
        </div>
      )}
      {stale.length > 0 && <div className="tool-warn">⚠ Out of date: {stale.join(', ')}. Update them in the inputs table at the bottom of the page; until then these prices can be off by several dollars.</div>}
      <div className="tool-caps">
        <div className="field"><span className="field-label">Premium assumptions</span>
          <div className="presets">{modes.map((x) => <button key={x.v} className={mode === x.v ? 'on' : ''} onClick={() => setMode(x.v)}>{x.label}</button>)}</div></div>
      </div>
      <table className="tool-table" style={{ margin: '6px 10px 4px' }}>
        <thead>
          <tr><th>If BTC hits…</th><th className="num">BTC price</th><th className="num">vs today</th>
            {cols.map((c) => <th key={c.label} className="num" style={c.key ? { color: 'var(--text)' } : { color: 'var(--muted)' }}><Tip text={c.tip} align="right">{c.label}</Tip><div className="muted small" style={{ fontWeight: 400 }}>{c.sub}</div></th>)}</tr>
        </thead>
        <tbody>
          {levels.map((l, i) => (
            <tr key={l.name} className={l.name === 'Today' ? 'current' : ''}>
              <td title={l.note}><b>{l.name}</b><div className="muted small">{l.note}</div></td>
              <td className="num">{usd(l.btc, 0)}</td>
              <td className="num">{btcNow && l.name !== 'Today' ? `${l.btc >= btcNow ? '+' : ''}${((l.btc / btcNow - 1) * 100).toFixed(0)}%` : ''}</td>
              {(prices?.[i] ?? cols.map(() => null)).map((p, j) => (
                <td key={j} className="num" style={cols[j]?.label.startsWith('Typical') ? { fontWeight: 700 } : cols[j]?.key ? undefined : { color: 'var(--muted)' }}>
                  {usd(p)}{mstrNow && p != null && l.name !== 'Today' && <div className="muted small">{p >= mstrNow ? '+' : ''}{((p / mstrNow - 1) * 100).toFixed(0)}%</div>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="tool-caps" style={{ alignItems: 'center' }}>
        <div className="field"><span className="field-label">Try your own BTC price</span>
          <input className="tool-input" style={{ width: 140 }} placeholder="e.g. 60000" value={custom} onChange={(e) => setCustom(e.target.value)} /></div>
        <span className="muted small">MSTR today: {usd(mstrNow)}. Estimates from Strategy's balance sheet and past premium ranges, not forecasts. "Usually" = the middle 80% of days{regime?.excluded_days ? `, leaving out ${regime.excluded_days} days in early 2023 when the premium was distorted by near-zero net reserve` : ''}. Planning sells for a future rally? Switch to "Uptrend".</span>
      </div>
    </div>
  )
}
