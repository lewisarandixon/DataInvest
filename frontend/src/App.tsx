import { NavLink, Route, Routes, Link } from 'react-router-dom'
import { CHARTS } from './charts/registry'
import { LiveStatus } from './components/LiveStatus'
import { AlertsPage } from './pages/AlertsPage'
import { ChartsPage } from './pages/ChartsPage'
import { Dashboard } from './pages/Dashboard'
import { DataPage } from './pages/DataPage'
import { DcaPage } from './pages/DcaPage'
import { ExitPage } from './pages/ExitPage'
import { MptPage } from './pages/MptPage'
import { PortfolioPage } from './pages/PortfolioPage'
import { MstrPage } from './pages/MstrPage'
import { WorkbenchPage } from './pages/WorkbenchPage'
import { WorkspacePage } from './pages/WorkspacePage'

const MENUS: { label: string; groups: string[] }[] = [
  { label: 'Risk', groups: ['Risk'] },
  { label: 'Crypto', groups: ['Price Metrics', 'On-Chain', 'Social'] },
  { label: 'Stocks', groups: ['Stocks'] },
  { label: 'Metals & Commodities', groups: ['Metals & Commodities'] },
  { label: 'Economy', groups: ['Economy', 'Rates & Credit'] },
  { label: 'Ratios', groups: ['Ratios'] },
]

const TOOLS = [
  { to: '/tools/dca', label: 'DCA Simulator', sub: 'Equal, risk-based and lump-sum buying' },
  { to: '/tools/exit', label: 'Exit Strategy', sub: 'Plan a sell ladder across risk bands' },
  { to: '/tools/portfolio', label: 'Portfolio Risk', sub: 'Value-weighted risk of your holdings' },
  { to: '/tools/mpt', label: 'Portfolio Optimiser (MPT)', sub: 'Efficient frontier, max Sharpe / Sortino' },
  { to: '/tools/mstr', label: 'MSTR vs Bitcoin', sub: 'mNAV, fair price grid and limit-order ladder' },
  { to: '/tools/workbench', label: 'Workbench', sub: 'Build custom formulas from any series' },
  { to: '/alerts', label: 'Alerts', sub: 'Get flagged when a metric crosses a level' },
]

function Menu({ label, groups, right }: { label: string; groups: string[]; right?: boolean }) {
  return (
    <div className="menu">
      <span className="menu-btn">{label} <span className="chev">▾</span></span>
      <div className={`menu-pop${right ? " right" : ""}`}>
        {groups.map((g) => {
          const items = CHARTS.filter((c) => c.group === g)
          if (!items.length) return null
          return (
            <div key={g} className={`menu-col${items.length > 14 ? ' cols2' : ''}`}>
              {groups.length > 1 && <div className="menu-group">{g}</div>}
              {[...new Set(items.map((c) => c.sub))].map((sub) => (
                <div key={sub} className="menu-sec">
                  {items.length > 8 && <div className="menu-sub">{sub}</div>}
                  {items.filter((c) => c.sub === sub).map((c) => (
                    <Link key={c.id} to={`/charts/${c.id}`} className="menu-item">{c.title}</Link>
                  ))}
                </div>
              ))}
            </div>
          )
        })}
      </div>
    </div>
  )
}

const solo = (el: React.ReactNode) => <main className="main solo">{el}</main>

export default function App() {
  return (
    <div className="app">
      <header className="topnav">
        <Link to="/" className="brand">◆ Cycle<span>Scope</span></Link>
        <nav>
          <NavLink to="/" end>Dashboard</NavLink>
          <NavLink to="/charts" end>Charts</NavLink>
          <NavLink to="/workspace">Workspace</NavLink>
          {MENUS.map((m, i) => <Menu key={m.label} {...m} right={i >= MENUS.length - 2} />)}
          <div className="menu">
            <span className="menu-btn">Tools <span className="chev">▾</span></span>
            <div className="menu-pop">
              <div className="menu-col">
                {TOOLS.map((t) => (
                  <Link key={t.to} to={t.to} className="menu-item tool-item">
                    <span>{t.label}</span><span className="menu-sub">{t.sub}</span>
                  </Link>
                ))}
              </div>
            </div>
          </div>
          <NavLink to="/data">Data</NavLink>
        </nav>
        <LiveStatus />
      </header>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/charts" element={<ChartsPage />} />
        <Route path="/charts/:id" element={<ChartsPage />} />
        <Route path="/tools/dca" element={solo(<DcaPage />)} />
        <Route path="/tools/exit" element={solo(<ExitPage />)} />
        <Route path="/tools/portfolio" element={solo(<PortfolioPage />)} />
        <Route path="/tools/mpt" element={solo(<MptPage />)} />
        <Route path="/tools/mstr" element={solo(<MstrPage />)} />
        <Route path="/tools/workbench" element={solo(<WorkbenchPage />)} />
        <Route path="/workspace" element={solo(<WorkspacePage />)} />
        <Route path="/workspace/:id" element={solo(<WorkspacePage />)} />
        <Route path="/alerts" element={solo(<AlertsPage />)} />
        <Route path="/data" element={solo(<DataPage />)} />
      </Routes>
    </div>
  )
}
