import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, NavLink, useParams } from 'react-router-dom'
import { CHARTS, GROUPS, chartById } from '../charts/registry'
import { EXPLAINERS } from '../charts/explainers'
import { ExplainerPanel } from '../components/ExplainerPanel'
import { HasExplainer } from '../components/explainerContext'
import { THUMB } from '../components/EChart'

/* Gallery pictures: frontend/scripts/make_thumbs.mjs snapshots every chart into /thumbs/<id>.webp and
   lists them (id -> version) in /thumbs/index.json. Charts without a picture fall back to a placeholder. */
let thumbCache: Promise<Record<string, number>> | null = null
function useThumbs() {
  const [t, setT] = useState<Record<string, number>>({})
  useEffect(() => {
    if (THUMB) return
    thumbCache ??= fetch('/thumbs/index.json').then((r) => (r.ok ? r.json() : {})).catch(() => ({}))
    let live = true
    thumbCache.then((m) => live && setT(m))
    return () => { live = false }
  }, [])
  return (id: string) => (t[id] ? `/thumbs/${id}.webp?v=${t[id]}` : undefined)
}

const WIDTH_KEY = 'cyclescope.sidebar.width'
const OPEN_KEY = 'cyclescope.sidebar.open'
const GROUPS_KEY = 'cyclescope.sidebar.collapsed'

function usePersisted<T>(key: string, initial: T) {
  const [v, setV] = useState<T>(() => {
    try { const s = localStorage.getItem(key); return s ? (JSON.parse(s) as T) : initial } catch { return initial }
  })
  useEffect(() => { localStorage.setItem(key, JSON.stringify(v)) }, [key, v])
  return [v, setV] as const
}

function Sidebar({ filter }: { filter: string }) {
  const [collapsed, setCollapsed] = usePersisted<Record<string, boolean>>(GROUPS_KEY, {})
  const thumb = useThumbs()
  const [peek, setPeek] = useState<{ id: string; top: number; left: number } | null>(null)
  const f = filter.toLowerCase()
  const peekEntry = peek ? chartById(peek.id) : undefined
  const peekUrl = peek ? thumb(peek.id) : undefined
  return (
    <aside className="sidebar" onMouseLeave={() => setPeek(null)}>
      {GROUPS.map((g) => {
        const items = CHARTS.filter((c) => c.group === g && (!f || c.title.toLowerCase().includes(f)))
        if (!items.length) return null
        const subs = [...new Set(items.map((c) => c.sub))]
        return (
          <div key={g} className="side-group">
            <button className="side-head" onClick={() => setCollapsed((s) => ({ ...s, [g]: !s[g] }))}>
              {g} <span className="chev">{collapsed[g] ? '▸' : '▾'}</span>
            </button>
            {!collapsed[g] && subs.map((s) => (
              <div key={s}>
                <div className="side-sub">{s}</div>
                {items.filter((c) => c.sub === s).map((c) => (
                  <NavLink key={c.id} to={`/charts/${c.id}`} className={({ isActive }) => `side-item${isActive ? ' active' : ''}`}
                    onMouseEnter={(e) => {
                      if (document.body.classList.contains('resizing')) return
                      const r = e.currentTarget.getBoundingClientRect()
                      setPeek({ id: c.id, left: r.right + 14, top: Math.max(60, Math.min(window.innerHeight - 290, r.top - 90)) })
                    }}
                    onMouseLeave={() => setPeek(null)}>
                    {c.title}
                  </NavLink>
                ))}
              </div>
            ))}
          </div>
        )
      })}
      {peek && peekEntry && peekUrl && createPortal(
        <div className="side-peek" key={peek.id} style={{ top: peek.top, left: peek.left }}>
          <img src={peekUrl} alt="" />
          <div className="sp-title">{peekEntry.title}</div>
          <div className="sp-blurb">{peekEntry.blurb}</div>
        </div>, document.body)}
    </aside>
  )
}

export function ChartsPage() {
  const { id } = useParams()
  const [filter, setFilter] = useState('')
  const [width, setWidth] = usePersisted(WIDTH_KEY, 260)
  const [open, setOpen] = usePersisted(OPEN_KEY, true)
  const drag = useRef<{ x: number; w: number } | null>(null)
  const entry = id ? chartById(id) : undefined
  const content = useMemo(() => (entry ? entry.render() : null), [entry])
  useEffect(() => {
    if (!THUMB) return
    document.body.classList.add('thumb-mode')
    return () => document.body.classList.remove('thumb-mode')
  }, [])

  useEffect(() => {
    const move = (e: MouseEvent) => {
      if (!drag.current) return
      setWidth(Math.min(520, Math.max(190, drag.current.w + e.clientX - drag.current.x)))
    }
    const up = () => { drag.current = null; document.body.classList.remove('resizing') }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
    return () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up) }
  }, [setWidth])

  return (
    <div className="with-sidebar">
      {open ? (
        <div className="side-wrap" style={{ width }}>
          <div className="side-top">
            <input className="search" placeholder="Search charts…" value={filter} onChange={(e) => setFilter(e.target.value)} />
            <button className="side-collapse" title="Hide sidebar" onClick={() => setOpen(false)}>«</button>
          </div>
          <Sidebar filter={filter} />
          <div className="side-resize" title="Drag to resize"
            onMouseDown={(e) => { drag.current = { x: e.clientX, w: width }; document.body.classList.add('resizing'); e.preventDefault() }}
            onDoubleClick={() => setWidth(260)} />
        </div>
      ) : (
        <button className="side-rail" title="Show chart list" onClick={() => setOpen(true)}>☰<span>Charts</span></button>
      )}
      <main className="main">
        {entry ? (
          <HasExplainer.Provider value={!!EXPLAINERS[entry.id]}>
            {content}
            {EXPLAINERS[entry.id] && <ExplainerPanel key={entry.id} ex={EXPLAINERS[entry.id]} titleOf={(cid) => chartById(cid)?.title} />}
          </HasExplainer.Provider>
        ) : <Gallery filter={filter} />}
      </main>
    </div>
  )
}

function Gallery({ filter }: { filter: string }) {
  const f = filter.toLowerCase()
  const thumb = useThumbs()
  return (
    <div className="gallery">
      {GROUPS.map((g) => {
        const items = CHARTS.filter((c) => c.group === g && (!f || c.title.toLowerCase().includes(f) || c.blurb.toLowerCase().includes(f)))
        if (!items.length) return null
        return (
          <section key={g}>
            <h2 className="gallery-head">{g}</h2>
            <div className="gallery-grid">
              {items.map((c) => (
                <Link key={c.id} to={`/charts/${c.id}`} className="gallery-card">
                  <div className="gc-thumb">
                    {thumb(c.id) ? <img src={thumb(c.id)} alt="" loading="lazy" /> : <Placeholder />}
                  </div>
                  <div className="gc-body">
                    <div className="gc-sub">{c.sub}</div>
                    <div className="gc-title">{c.title}</div>
                    <div className="gc-blurb">{c.blurb}</div>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        )
      })}
    </div>
  )
}

/** Shown until a chart has a snapshot: a faint chart-like squiggle. */
function Placeholder() {
  return (
    <svg className="gc-ph" viewBox="0 0 160 90" preserveAspectRatio="none" aria-hidden>
      <path d="M0 70 L18 62 L30 66 L46 48 L60 54 L76 34 L90 42 L106 26 L120 32 L136 16 L160 22" fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}
