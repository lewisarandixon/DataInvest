import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { getCatalog, type SeriesMeta } from '../api'
import type { Tool } from '../components/DrawingLayer'
import { WsChartView } from '../components/WsChartView'
import { ASSET_OPTS } from '../lib/assets'
import { fmtNum } from '../lib/format'
import {
  chartFromSeries, deleteWsChart, listWorkspace, loadWsChart, refreshLines, saveWsChart,
  type Drawing, type WsChart, type WsListItem,
} from '../lib/workspace'
import { SeriesPicker } from './WorkbenchPage'
import './workspace.css'

/* eslint-disable @typescript-eslint/no-explicit-any */
const COLORS = ['#3b8eea', '#f5a524', '#3ddc84', '#f0505a', '#a77bf3', '#36c5d6', '#e6d74a', '#ffffff']

const TOOLS: { id: Tool; label: string; icon: string; tip: string }[] = [
  { id: 'cursor', label: 'Select', icon: '↖', tip: 'Select, move and edit drawings · drag the chart to pan, scroll to zoom' },
  { id: 'trend', label: 'Trend line', icon: '╱', tip: 'Click-drag (or click twice) from one point to another' },
  { id: 'hline', label: 'Horizontal', icon: '─', tip: 'Price level: click once' },
  { id: 'vline', label: 'Vertical', icon: '│', tip: 'Date marker: click once' },
  { id: 'rect', label: 'Rectangle', icon: '▭', tip: 'Zone: drag between two corners' },
  { id: 'measure', label: 'Measure %', icon: '⇕', tip: 'Drag from A to B: % change, value change and time between' },
  { id: 'long', label: 'Long', icon: '▲', tip: 'Long position: click the entry, drag to the target (stop starts at half the distance; drag the handles)' },
  { id: 'short', label: 'Short', icon: '▼', tip: 'Short position: click the entry, drag to the target' },
  { id: 'fib', label: 'Fib', icon: 'φ', tip: 'Fibonacci retracement: drag from the swing start to the swing end' },
  { id: 'text', label: 'Text', icon: 'T', tip: 'Note: click to place, then type in the bar above the chart' },
  { id: 'pattern', label: 'Copy pattern', icon: '〰', tip: 'Drag across a stretch of the chart to copy that move as an outline you can drag anywhere' },
]
const KIND_NAME: Record<string, string> = {
  trend: 'Trend line', hline: 'Horizontal line', vline: 'Vertical line', rect: 'Rectangle', measure: 'Measure', fib: 'Fibonacci retracement',
  long: 'Long position', short: 'Short position', text: 'Text', pattern: 'Pattern',
}

export function WorkspacePage() {
  const { id } = useParams()
  const nav = useNavigate()
  const [list, setList] = useState<WsListItem[]>([])
  const [chart, setChart] = useState<WsChart | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [saved, setSaved] = useState<'saved' | 'saving' | 'error' | ''>('')
  const [tool, setTool] = useState<Tool>('cursor')
  const [color, setColor] = useState(COLORS[0])
  const [selected, setSelected] = useState<string | null>(null)
  const [catalog, setCatalog] = useState<SeriesMeta[]>([])
  const [newAsset, setNewAsset] = useState('btc')
  const history = useRef<Drawing[][]>([])
  const future = useRef<Drawing[][]>([])

  const refreshList = useCallback(() => listWorkspace().then(setList).catch((e) => setErr(String(e))), [])
  useEffect(() => { refreshList(); getCatalog().then(setCatalog).catch(() => setCatalog([])) }, [refreshList])

  // Open the chart in the URL (or the most recent one).
  useEffect(() => {
    const target = id ?? list.at(-1)?.id
    if (!target || chart?.id === target) return
    let alive = true
    setErr(null)
    loadWsChart(target).then(refreshLines).then((c) => {
      if (!alive) return
      setChart(c); setSelected(null); setTool('cursor'); history.current = []; future.current = []
    }).catch((e) => alive && setErr(`Could not open chart: ${e}`))
    return () => { alive = false }
  }, [id, list]) // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-save (debounced) whenever the chart changes.
  const dirty = useRef(false)
  useEffect(() => {
    if (!chart || !dirty.current) return
    setSaved('saving')
    const h = setTimeout(() => {
      saveWsChart(chart).then(() => { setSaved('saved'); dirty.current = false; refreshList() }).catch(() => setSaved('error'))
    }, 600)
    return () => clearTimeout(h)
  }, [chart, refreshList])
  const update = (patch: Partial<WsChart>) => { dirty.current = true; setChart((c) => (c ? { ...c, ...patch } : c)) }
  const commit = (drawings: Drawing[]) => {
    if (!chart) return
    history.current.push(chart.drawings); future.current = []
    if (history.current.length > 100) history.current.shift()
    update({ drawings })
  }
  const undo = () => { const prev = history.current.pop(); if (prev && chart) { future.current.push(chart.drawings); update({ drawings: prev }) } }
  const redo = () => { const nxt = future.current.pop(); if (nxt && chart) { history.current.push(chart.drawings); update({ drawings: nxt }) } }
  const sel = chart?.drawings.find((d) => d.id === selected) ?? null
  const patchSel = (p: Partial<Drawing>) => chart && sel && commit(chart.drawings.map((d) => (d.id === sel.id ? { ...d, ...p } : d)))
  const removeSel = () => { if (chart && sel) { commit(chart.drawings.filter((d) => d.id !== sel.id)); setSelected(null) } }

  // Keyboard: Delete, Esc, Ctrl+Z / Ctrl+Y.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest?.('input, textarea, select')
      if (typing) return
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel) { e.preventDefault(); removeSel() }
      else if (e.key === 'Escape') { setTool('cursor'); setSelected(null) }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo() }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo() }
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  })

  const addChart = async (c: WsChart | Promise<WsChart>) => {
    try {
      const w = await c
      await saveWsChart(w)
      await refreshList()
      nav(`/workspace/${w.id}`)
    } catch (e) { setErr(String(e)) }
  }
  const removeChart = async (cid: string) => {
    const it = list.find((x) => x.id === cid)
    if (!window.confirm(`Remove "${it?.title ?? 'this chart'}" and its drawings from the workspace?`)) return
    await deleteWsChart(cid)
    if (chart?.id === cid) setChart(null)
    const rest = list.filter((x) => x.id !== cid)
    setList(rest)
    nav(rest.length ? `/workspace/${rest[rest.length - 1].id}` : '/workspace')
  }

  return (
    <div className="ws-page">
      <aside className="ws-side">
        <div className="ws-side-title">Workspace</div>
        <div className="ws-side-hint">Pin any chart with <b>＋ Workspace</b> on its card, or start one here.</div>
        <div className="ws-new">
          <div className="ws-new-row">
            <select className="select" value={newAsset} onChange={(e) => setNewAsset(e.target.value)}>
              {ASSET_OPTS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <button className="btn sm" onClick={() => addChart(chartFromSeries(`${newAsset}.price`, true))}>＋ Add</button>
          </div>
          <SeriesPicker value="" catalog={catalog} onChange={(sid) => addChart(chartFromSeries(sid, false))} />
        </div>
        <div className="ws-list">
          {list.length === 0 && <div className="ws-empty">No charts yet.</div>}
          {[...list].reverse().map((it) => (
            <div key={it.id} className={`ws-item${chart?.id === it.id ? ' on' : ''}`} onClick={() => nav(`/workspace/${it.id}`)}>
              <div className="ws-item-title">{it.title}</div>
              <div className="ws-item-sub">{it.updated_at.slice(0, 10)}</div>
              <button className="ws-x" title="Remove from workspace" onClick={(e) => { e.stopPropagation(); removeChart(it.id) }}>✕</button>
            </div>
          ))}
        </div>
      </aside>

      <section className="ws-main">
        {err && <div className="state error">{err}</div>}
        {!chart && !err && <div className="state">{list.length ? 'Loading…' : 'Your workspace is empty. Pick an asset on the left, or open any chart and click ＋ Workspace.'}</div>}
        {chart && (
          <>
            <div className="ws-head">
              <input className="ws-title" value={chart.title} onChange={(e) => update({ title: e.target.value })} spellCheck={false} />
              <span className={`ws-saved ${saved}`}>{saved === 'saving' ? 'Saving…' : saved === 'saved' ? 'Saved' : saved === 'error' ? 'Save failed' : ''}</span>
              <button className="ws-tool sm" title="Undo (Ctrl+Z)" disabled={!history.current.length} onClick={undo}>↶ Undo</button>
              <button className="ws-tool sm" title="Redo (Ctrl+Y)" disabled={!future.current.length} onClick={redo}>↷ Redo</button>
              <button className="ws-tool sm" title="Remove every drawing on this chart" disabled={!chart.drawings.length}
                onClick={() => window.confirm('Remove all drawings on this chart?') && commit([])}>Clear all</button>
              {chart.from && <Link className="ws-from" to={chart.from}>Open original chart ↗</Link>}
            </div>
            <div className="ws-toolbar">
              {TOOLS.map((t) => (
                <button key={t.id} className={`ws-tool${tool === t.id ? ' on' : ''}`} title={t.tip} onClick={() => { setTool(t.id); if (t.id !== 'cursor') setSelected(null) }}>
                  <span className="ws-ico">{t.icon}</span>{t.label}
                </button>
              ))}
              <span className="ws-sep" />
              <div className="ws-colors" title="Colour for new drawings">
                {COLORS.map((c) => <button key={c} className={`ws-sw${color === c ? ' on' : ''}`} style={{ background: c }} onClick={() => { setColor(c); if (sel) patchSel({ color: c }) }} />)}
              </div>
            </div>
            <PropsBar sel={sel} chart={chart} onPatch={patchSel} onRemove={removeSel} />
            <WsChartView chart={chart} catalog={catalog} tool={tool} setTool={setTool} color={color} selected={selected} setSelected={setSelected}
              onDrawings={commit} onPatch={update} />
            <div className="ws-hint">Drag the chart to pan · scroll to zoom · double-click to reset · Del removes the selected drawing · Esc cancels · Ctrl+Z undo
              {chart.lines.some((l) => !l.src) && <> · lines without a live source are a snapshot from {chart.created.slice(0, 10)}</>}</div>
          </>
        )}
      </section>
    </div>
  )
}

/** Settings for the selected drawing. */
function PropsBar({ sel, chart, onPatch, onRemove }: { sel: Drawing | null; chart: WsChart; onPatch: (p: Partial<Drawing>) => void; onRemove: () => void }) {
  if (!sel) return <div className="ws-props muted">Select a drawing to edit it. Pick a tool above to draw.</div>
  const toLatest = () => {
    const src = chart.lines.find((l) => sel.label?.startsWith(`${l.name}:`)) ?? chart.lines.find((l) => l.axis === 0) ?? chart.lines[0]
    const last = src?.data.at(-1)
    if (last) onPatch({ pts: [{ t: last[0], v: last[1] }] })
  }
  const [e, tg, st] = sel.pts
  return (
    <div className="ws-props">
      <b>{KIND_NAME[sel.kind]}</b>
      {sel.kind === 'trend' && <label className="ws-chk"><input type="checkbox" checked={!!sel.extend} onChange={(ev) => onPatch({ extend: ev.target.checked })} /> Extend right</label>}
      {sel.kind === 'text' && <input className="select ws-text" autoFocus value={sel.text ?? ''} placeholder="Type a note" onChange={(ev) => onPatch({ text: ev.target.value })} />}
      {sel.kind === 'pattern' && <>
        <span className="muted">{sel.label}</span>
        <div className="toggle sm">
          <button className={sel.style !== 'line' ? 'on' : ''} onClick={() => onPatch({ style: 'candles' })}>Candles</button>
          <button className={sel.style === 'line' ? 'on' : ''} onClick={() => onPatch({ style: 'line' })}>Line</button>
        </div>
        <button className="btn sm" onClick={toLatest} title="Start the pattern at the latest price, to project it forward">Start at latest price</button>
        <button className="btn sm" onClick={() => onPatch({ pts: [{ ...sel.pts[0] }], path: sel.path?.map(([dx, k]) => [dx, sel.mode === 'diff' ? -k : 1 / k]) })}
          title="Mirror the move: rallies become drops">Flip</button>
      </>}
      {(sel.kind === 'long' || sel.kind === 'short') && <>
        <NumIn label="Entry" v={e.v} on={(v) => onPatch({ pts: [{ ...e, v }, tg, st] })} />
        <NumIn label="Target" v={tg.v} on={(v) => onPatch({ pts: [e, { ...tg, v }, st] })} />
        <NumIn label="Stop" v={st.v} on={(v) => onPatch({ pts: [e, tg, { ...st, v }] })} />
      </>}
      {sel.kind === 'hline' && <NumIn label="Level" v={sel.pts[0].v} on={(v) => onPatch({ pts: [{ ...sel.pts[0], v }] })} />}
      <span style={{ flex: 1 }} />
      <button className="btn sm danger" onClick={onRemove}>Delete</button>
    </div>
  )
}

function NumIn({ label, v, on }: { label: string; v: number; on: (v: number) => void }) {
  const [txt, setTxt] = useState(fmtNum(v, 4).replace(/K$/, ''))
  useEffect(() => { setTxt(String(Number(v.toPrecision(6)))) }, [v])
  return (
    <label className="ws-num">{label}
      <input className="select" value={txt} onChange={(ev) => setTxt(ev.target.value)}
        onBlur={() => { const n = Number(txt); if (Number.isFinite(n) && n > 0) on(n); else setTxt(String(Number(v.toPrecision(6)))) }}
        onKeyDown={(ev) => { if (ev.key === 'Enter') (ev.target as HTMLInputElement).blur() }} />
    </label>
  )
}

