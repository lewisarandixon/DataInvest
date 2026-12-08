import { Link } from 'react-router-dom'
import type { Point } from '../api'
import { Gauge } from '../components/Gauge'
import { ASSETS } from '../lib/assets'
import { riskColor } from '../lib/colors'
import { fmtDate, fmtNum, fmtPct, fmtUsd } from '../lib/format'
import { DAY, last, valueAt } from '../lib/series'
import { useSeries } from '../lib/useSeries'
import { regression } from '../lib/quantile'

const GAUGES = [
  { id: 'btc.risk.summary', title: 'BTC Summary Risk', link: '/charts/risk' },
  { id: 'btc.risk.price', title: 'BTC Price Risk', link: '/charts/price-risk' },
  { id: 'btc.risk.onchain', title: 'BTC On-Chain Risk', link: '/charts/onchain-risk' },
  { id: 'btc.risk.social', title: 'BTC Social Risk', link: '/charts/social-risk' },
  { id: 'macro.liquidity_risk', title: 'Liquidity Risk', link: '/charts/liquidity-risk' },
  { id: 'macro.recession_risk', title: 'Recession Risk', link: '/charts/recession-risk' },
]

interface Tile { id: string; name: string; fmt: (v: number) => string; link?: string; chg?: 'pct' | 'abs' }
const TILES: Tile[] = [
  { id: 'btc.price', name: 'Bitcoin', fmt: fmtUsd, link: '/charts/btc-mas', chg: 'pct' },
  { id: 'btc.realized_price', name: 'BTC Realized Price', fmt: fmtUsd, link: '/charts/realized-price', chg: 'pct' },
  { id: 'btc.sma.200w', name: 'BTC 200W SMA', fmt: fmtUsd, link: '/charts/btc-mas', chg: 'pct' },
  { id: 'btc.mvrv_z', name: 'MVRV Z-Score', fmt: (v) => v.toFixed(2), link: '/charts/mvrv-z', chg: 'abs' },
  { id: 'btc.dominance_total_exstable', name: 'BTC Dominance (ex-stables)', fmt: (v) => fmtPct(v), link: '/charts/dominance', chg: 'abs' },
  { id: 'crypto.fear_greed', name: 'Fear & Greed', fmt: (v) => v.toFixed(0), link: '/charts/fear-greed', chg: 'abs' },
  { id: 'btc.whale.activity', name: 'Whale Activity (0–1)', fmt: (v) => v.toFixed(2), link: '/charts/whale-activity', chg: 'abs' },
  { id: 'btc.whale.selling_pressure', name: 'Whale Selling Pressure', fmt: (v) => v.toFixed(2), link: '/charts/whale-activity', chg: 'abs' },
  { id: 'btc.exchange_balance', name: 'BTC on Exchanges', fmt: (v) => fmtNum(v) + ' BTC', link: '/charts/exchange-flows', chg: 'pct' },
  { id: 'btc.risk.social.influencers', name: 'Influencer Attention', fmt: (v) => v.toFixed(2), link: '/charts/influencer-attention', chg: 'abs' },
  { id: 'eth.price', name: 'Ethereum', fmt: fmtUsd, chg: 'pct' },
  { id: 'spx.price', name: 'S&P 500', fmt: (v) => fmtNum(v), link: '/charts/tradfi-mas', chg: 'pct' },
  { id: 'gold.price', name: 'Gold', fmt: fmtUsd, chg: 'pct' },
  { id: 'ratio.spx_gold', name: 'S&P 500 / Gold', fmt: (v) => v.toFixed(3), link: '/charts/spx-gold', chg: 'pct' },
  { id: 'dxy.price', name: 'DXY', fmt: (v) => v.toFixed(2), link: '/charts/dollar', chg: 'pct' },
  { id: 'fred.DGS10', name: '10Y Yield', fmt: (v) => fmtPct(v, 2), link: '/charts/yield-curve', chg: 'abs' },
  { id: 'macro.ff_minus_2y', name: 'Fed Funds − 2Y', fmt: (v) => v.toFixed(2) + 'pp', link: '/charts/fed-vs-2y', chg: 'abs' },
  { id: 'fred.UNRATE', name: 'Unemployment', fmt: (v) => fmtPct(v), link: '/charts/labor', chg: 'abs' },
  { id: 'macro.claims_4wk', name: 'Claims (4-wk avg)', fmt: (v) => fmtNum(v), link: '/charts/labor', chg: 'pct' },
  { id: 'macro.core_pce_yoy', name: 'Core PCE YoY', fmt: (v) => fmtPct(v), link: '/charts/inflation', chg: 'abs' },
  { id: 'fred.BAA10Y', name: 'Baa Credit Spread', fmt: (v) => fmtPct(v, 2), link: '/charts/credit', chg: 'abs' },
  { id: 'macro.net_liquidity', name: 'Fed Net Liquidity', fmt: (v) => '$' + v.toFixed(2) + 'T', link: '/charts/net-liquidity', chg: 'pct' },
]

const RISK_ASSETS = ASSETS.filter((a) => a.id !== 'dxy' && !a.extra)
const CHECK_IDS = ['macro.labor_warning', 'macro.recession_check', 'macro.states.sahm_count','macro.payrolls_yoy', 'fred.NFCI', 'fred.T10Y3M', 'fred.SAHMREALTIME', 'btc.balanced_price']

function change(p: Point[], days: number, mode: 'pct' | 'abs' = 'pct'): number | undefined {
  const l = last(p)
  if (!l) return undefined
  const prev = valueAt(p, l[0] - days * DAY)
  if (prev === undefined) return undefined
  return mode === 'pct' ? (l[1] / prev - 1) * 100 : l[1] - prev
}

type Light = 'green' | 'amber' | 'red'
interface Check { label: string; detail: string; light: Light; link: string }

export function Dashboard() {
  const ids = [...GAUGES.map((g) => g.id), ...TILES.map((t) => t.id), ...CHECK_IDS,
    ...RISK_ASSETS.flatMap((a) => [`${a.id}.price`, `${a.id}.risk.trend`])]
  const { data, error } = useSeries([...new Set(ids)])
  if (error) return <div className="state error">Could not reach the API: {error}. Is the backend running on port 8000?</div>
  if (!data) return <div className="state">Loading dashboard…</div>

  const lv = (id: string) => last(data[id]?.data ?? [])?.[1]
  const asOf = last(data['btc.price']?.data ?? [])?.[0]

  // Cowen-style regime checklist, evaluated on the latest data.
  const price = lv('btc.price')
  const checks: Check[] = []
  const add = (ok: boolean | undefined, warn: boolean, label: string, detail: string, link: string) =>
    ok !== undefined && checks.push({ label, detail, light: ok ? 'green' : warn ? 'amber' : 'red', link })
  const claims = lv('macro.claims_4wk')
  add(claims !== undefined ? claims < 300_000 : undefined, false, 'Initial claims below 300K', `4-wk avg ${fmtNum(claims)} — Cowen: no recession until claims print above ~300K`, '/charts/labor')
  const pay = lv('macro.payrolls_yoy')
  add(pay !== undefined ? pay > 0.5 : undefined, (pay ?? -1) > 0, 'Payrolls growing YoY', `${fmtPct(pay, 2)} — recessions coincide with YoY payrolls turning negative`, '/charts/labor')
  const lw = lv('macro.labor_warning')
  add(lw !== undefined ? lw < 0.35 : undefined, (lw ?? 1) < 0.6, 'Labour early warning quiet', `Score ${lw?.toFixed(2)} (0.6+ has come before every non-linear rise in unemployment since 1968)`, '/charts/labor-warning')
  const rc = lv('macro.recession_check')
  add(rc !== undefined ? rc < 1.5 : undefined, (rc ?? 9) < 3, 'Correction, not recession', `${rc?.toFixed(1)} of 8 recession signals red (3+ has come with every recession since 1973)`, '/charts/recession-check')
  const st = lv('macro.states.sahm_count')
  add(st !== undefined ? st < 10 : undefined, (st ?? 99) < 20, 'Few states in a Sahm recession', `${st} states triggered (20+ only in or just before recessions)`, '/charts/state-breadth')
  const sahm = lv('fred.SAHMREALTIME')
  add(sahm !== undefined ? sahm < 0.3 : undefined, (sahm ?? 1) < 0.5, 'Sahm rule not triggered', `${sahm?.toFixed(2)}pp (trigger 0.50)`, '/charts/sahm')
  const ff2 = lv('macro.ff_minus_2y')
  add(ff2 !== undefined ? ff2 < 0 : undefined, (ff2 ?? 1) < 0.25, 'Policy accommodative vs 2Y', `Fed funds − 2Y = ${ff2?.toFixed(2)}pp (positive = restrictive)`, '/charts/fed-vs-2y')
  const liq = lv('macro.liquidity_risk')
  add(liq !== undefined ? liq < 0.5 : undefined, (liq ?? 1) < 0.75, 'Liquidity not tight', `Liquidity risk ${liq?.toFixed(3)} (>0.75 very tight)`, '/charts/liquidity-risk')
  const nfci = lv('fred.NFCI')
  add(nfci !== undefined ? nfci < -0.25 : undefined, (nfci ?? 1) < 0, 'Financial conditions loose (NFCI < 0)', `NFCI ${nfci?.toFixed(3)} — a move above zero is the warning`, '/charts/credit')
  const rp = lv('btc.realized_price')
  if (price && rp) checks.push({ label: 'BTC vs realized price', detail: `${fmtUsd(price)} vs ${fmtUsd(rp)} (${((price / rp - 1) * 100).toFixed(1)}%) — below = historical capitulation zone (accumulation)`, light: price < rp ? 'green' : price < rp * 1.3 ? 'amber' : 'red', link: '/charts/realized-price' })
  const bp = lv('btc.balanced_price')
  if (price && bp) checks.push({ label: 'BTC vs balanced price', detail: `${fmtUsd(price)} vs ${fmtUsd(bp)} — balanced price has marked the deepest bear-market lows`, light: price < bp * 1.1 ? 'green' : 'amber', link: '/charts/balanced-terminal' })
  const wsp = lv('btc.whale.selling_pressure')
  if (wsp !== undefined) checks.push({ label: 'Whale selling pressure', detail: `${wsp.toFixed(2)}: ${wsp > 0.7 ? 'heavy net deposits onto exchanges (distribution)' : wsp < 0.3 ? 'coins leaving exchanges (accumulation)' : 'balanced exchange flows'}`, light: wsp < 0.3 ? 'green' : wsp > 0.7 ? 'red' : 'amber', link: '/charts/whale-activity' })
  const rec = lv('macro.recession_risk')
  add(rec !== undefined ? rec < 0.3 : undefined, (rec ?? 1) < 0.5, 'Recession model quiet', `Recession risk ${rec?.toFixed(3)} (above 0.5 has coincided with recessions)`, '/charts/recession-risk')
  if (price && asOf) {
    const q01 = regression.paper(0.01, asOf)
    checks.push({ label: 'BTC vs 1% quantile line', detail: `1% line ${fmtUsd(q01)} — ${price < q01 ? "price is in Cowen's 'golden pocket' below the 1% quantile" : 'price above the 1% quantile'}`, light: price < q01 ? 'green' : 'amber', link: '/charts/quantile-fan' })
  }

  const assetRows = RISK_ASSETS.map((a) => {
    const r = last(data[`${a.id}.risk.trend`]?.data ?? [])
    const p = data[`${a.id}.price`]?.data ?? []
    return { a, risk: r?.[1], price: last(p)?.[1], y1: change(p, 365), m1: change(p, 30) }
  }).filter((r) => r.risk !== undefined).sort((x, y) => (x.risk ?? 0) - (y.risk ?? 0))

  return (
    <div className="dashboard">
      <div className="dash-head">
        <h1>Dashboard</h1>
        {asOf && <span className="muted">Data as of {fmtDate(asOf)}</span>}
      </div>
      <div className="gauges">
        {GAUGES.map((g) => {
          const s = data[g.id]?.data ?? []
          const l = last(s)
          return (
            <Link key={g.id} to={g.link} className="gauge-link">
              <Gauge value={l?.[1]} title={g.title} sub={l ? `${fmtDate(l[0])} · 30d ago ${valueAt(s, l[0] - 30 * DAY)?.toFixed(3) ?? '—'}` : undefined} />
            </Link>
          )
        })}
      </div>

      <div className="dash-grid">
        <section className="panel">
          <h2>Key Readings</h2>
          <div className="tiles">
            {TILES.map((t) => {
              const p = data[t.id]?.data ?? []
              const v = last(p)?.[1]
              const c = change(p, 30, t.chg)
              const body = (
                <>
                  <div className="tile-name">{t.name}</div>
                  <div className="tile-val">{v !== undefined ? t.fmt(v) : '—'}</div>
                  <div className={`tile-chg ${c === undefined ? '' : c >= 0 ? 'up' : 'down'}`}>
                    {c === undefined ? '' : `${c >= 0 ? '+' : ''}${t.chg === 'abs' ? c.toFixed(2) : c.toFixed(1) + '%'} 1M`}
                  </div>
                </>
              )
              return t.link ? <Link key={t.id} to={t.link} className="tile">{body}</Link> : <div key={t.id} className="tile">{body}</div>
            })}
          </div>
        </section>

        <section className="panel">
          <h2>Cowen Regime Checklist</h2>
          <div className="checks">
            {checks.map((c) => (
              <Link key={c.label} to={c.link} className="check">
                <span className={`light ${c.light}`} />
                <div><div className="check-label">{c.label}</div><div className="check-detail">{c.detail}</div></div>
              </Link>
            ))}
          </div>
          <p className="footnote">Green = supportive for risk assets (or, for BTC valuation, a historically attractive accumulation zone); amber = borderline; red = headwind. Rules paraphrase Cowen's memos.</p>
        </section>
      </div>

      <section className="panel">
        <h2>Asset Risk <span className="muted small">trend risk: expanding percentile of distance from the 200-week SMA</span></h2>
        <table className="table">
          <thead><tr><th>Asset</th><th>Price</th><th>1M</th><th>1Y</th><th style={{ width: '38%' }}>Risk</th></tr></thead>
          <tbody>
            {assetRows.map((r) => (
              <tr key={r.a.id}>
                <td><Link to={`/charts/asset-risk?asset=${r.a.id}`}>{r.a.label}</Link></td>
                <td>{fmtNum(r.price)}</td>
                <td className={(r.m1 ?? 0) >= 0 ? 'up' : 'down'}>{fmtPct(r.m1)}</td>
                <td className={(r.y1 ?? 0) >= 0 ? 'up' : 'down'}>{fmtPct(r.y1)}</td>
                <td>
                  <div className="riskbar"><div style={{ width: `${(r.risk ?? 0) * 100}%`, background: riskColor(r.risk ?? 0) }} /><span>{r.risk?.toFixed(3)}</span></div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  )
}
