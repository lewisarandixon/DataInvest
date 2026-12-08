import { useEffect, useMemo, useRef, useState } from 'react'
import { getCatalog, getSeries, type Point, type Series, type SeriesMeta } from '../api'
import { ChartCard } from '../components/ChartCard'
import { DateField, SCALE_OPTS, Select, Toggle } from '../components/controls'
import { EChart } from '../components/EChart'
import { buildTimeOption, type AxisSpec, type LineSpec } from '../lib/chartKit'
import { C, SERIES_COLORS } from '../lib/colors'
import { fmtDate, fmtNum } from '../lib/format'
import { FUNCTION_DOCS, FormulaError, evaluate, parse, references, type Value } from '../lib/formula'
import { clip, flagSpans } from '../lib/series'
import './workbench.css'

/* ------------------------------------------------------------------ model */

interface Style { show: boolean; name: string; color: string; axis: number }
interface MetricSlot extends Style { key: string; id: string }
interface FormulaSlot extends Style { key: string; expr: string }
interface Workbench {
  metrics: MetricSlot[]
  formulas: FormulaSlot[]
  logAxes: boolean[] // per y-axis (4)
  recessions: boolean
  start: string
  end: string
}

const MAX_AXES = 4
const AXIS_OPTS = [
  { value: '0', label: 'Left axis' },
  { value: '1', label: 'Right axis' },
  { value: '2', label: 'Right axis 2' },
  { value: '3', label: 'Right axis 3' },
]
const AXIS_SHORT = ['Left', 'Right', 'Right 2', 'Right 3']
const PALETTE = [C.blue, ...SERIES_COLORS]
const LS_CURRENT = 'cyclescope.workbench.current'
const LS_SAVED = 'cyclescope.workbench.saved'

const nextKey = (prefix: 'm' | 'f', used: string[]) =>
  prefix + (Math.max(0, ...used.map((k) => Number(k.slice(1)) || 0)) + 1)

const m = (key: string, id: string, o: Partial<Style> = {}): MetricSlot =>
  ({ key, id, show: true, name: '', color: PALETTE[(Number(key.slice(1)) - 1) % PALETTE.length], axis: 0, ...o })
const f = (key: string, expr: string, o: Partial<Style> = {}): FormulaSlot =>
  ({ key, expr, show: true, name: '', color: SERIES_COLORS[(Number(key.slice(1)) + 1) % SERIES_COLORS.length], axis: 0, ...o })
const wbOf = (p: Partial<Workbench>): Workbench =>
  ({ metrics: [], formulas: [], logAxes: [false, false, false, false], recessions: false, start: '', end: '', ...p })

const PRESETS: { id: string; label: string; wb: Workbench }[] = [
  {
    id: 'flippening', label: 'Flippening Index',
    wb: wbOf({
      start: '2016-01-01',
      metrics: [m('m1', 'eth.mcap', { show: false }), m('m2', 'btc.mcap', { show: false })],
      formulas: [f('f1', 'm1 / m2 * 100', { name: 'Flippening Index (%)', color: C.purple })],
    }),
  },
  {
    id: 'mvrvz', label: 'MVRV-Z rebuilt with cumstd',
    wb: wbOf({
      start: '2012-01-01',
      metrics: [m('m1', 'btc.mcap', { show: false }), m('m2', 'btc.realized_cap', { show: false }),
        m('m3', 'btc.mvrv_z', { name: 'MVRV-Z (pipeline)', color: '#55575d' })],
      formulas: [f('f1', '(m1 - m2) / cumstd(m1)', { name: 'MVRV-Z (rebuilt)', color: C.orange })],
    }),
  },
  {
    id: 'inflation', label: 'Inflation vs interest rates',
    wb: wbOf({
      start: '1960-01-01', recessions: true,
      metrics: [m('m1', 'macro.cpiaucsl_yoy', { name: 'CPI YoY (%)', color: C.red }), m('m2', 'fred.FEDFUNDS', { name: 'Fed funds (%)', color: C.blue })],
      formulas: [f('f1', 'm2 - m1', { name: 'Real policy rate (%)', color: C.green })],
    }),
  },
  {
    id: 'labor', label: 'Unemployment vs claims',
    wb: wbOf({
      start: '1970-01-01', recessions: true, logAxes: [false, true, false, false],
      metrics: [m('m1', 'fred.UNRATE', { name: 'Unemployment rate (%)', color: C.red }),
        m('m2', 'fred.ICSA', { name: 'Initial claims', color: '#55575d', axis: 1 })],
      formulas: [f('f1', 'sma(m2, 28)', { name: 'Initial claims (4-week avg)', color: C.blue, axis: 1 })],
    }),
  },
  {
    id: 'btcgold', label: 'BTC / Gold ratio',
    wb: wbOf({
      start: '2011-01-01', logAxes: [true, false, false, false],
      metrics: [m('m1', 'btc.price', { show: false }), m('m2', 'gold.price', { show: false })],
      formulas: [f('f1', 'm1 / m2', { name: 'BTC priced in gold (oz)', color: C.orange }),
        f('f2', 'sma(f1, 350)', { name: '50W SMA of ratio', color: C.blue })],
    }),
  },
  {
    id: 'netliq', label: 'BTC vs Net Liquidity',
    wb: wbOf({
      start: '2015-01-01', logAxes: [true, false, false, false],
      metrics: [m('m1', 'btc.price', { name: 'BTC price', color: C.blue }),
        m('m2', 'macro.net_liquidity', { name: 'Fed net liquidity ($T)', color: C.green, axis: 1 })],
      formulas: [f('f1', 'corr(log(m1), m2, 180)', { name: '180D correlation', color: C.orange, axis: 2 })],
    }),
  },
]

const DEFAULT_WB = PRESETS[4].wb

function loadCurrent(): Workbench {
  try {
    const raw = localStorage.getItem(LS_CURRENT)
    if (raw) { const w = sanitize(JSON.parse(raw)); if (w) return w }
  } catch { /* ignore */ }
  return DEFAULT_WB
}
function loadSaved(): Record<string, Workbench> {
  try { return JSON.parse(localStorage.getItem(LS_SAVED) ?? '{}') } catch { return {} }
}

/** Validate an imported / stored workbench object. */
function sanitize(x: unknown): Workbench | null {
  if (!x || typeof x !== 'object') return null
  const o = x as Partial<Workbench>
  if (!Array.isArray(o.metrics) || !Array.isArray(o.formulas)) return null
  const style = (s: Partial<Style>, i: number): Style => ({
    show: s.show !== false, name: String(s.name ?? ''), color: String(s.color ?? PALETTE[i % PALETTE.length]),
    axis: Math.min(MAX_AXES - 1, Math.max(0, Number(s.axis) || 0)),
  })
  return {
    metrics: o.metrics.filter((s) => s && typeof s.key === 'string').map((s, i) => ({ ...style(s, i), key: s.key, id: String(s.id ?? '') })),
    formulas: o.formulas.filter((s) => s && typeof s.key === 'string').map((s, i) => ({ ...style(s, i + 3), key: s.key, expr: String(s.expr ?? '') })),
    logAxes: Array.from({ length: MAX_AXES }, (_, i) => !!o.logAxes?.[i]),
    recessions: !!o.recessions,
    start: typeof o.start === 'string' ? o.start : '',
    end: typeof o.end === 'string' ? o.end : '',
  }
}

/* ------------------------------------------------------------ data hook */

/** Like useSeries, but keeps the previous data on screen while new ids load. */
function useSeriesKeep(ids: string[]) {
  const key = [...new Set(ids)].sort().join(',')
  const [state, setState] = useState<{ data: Record<string, Series>; error: string | null; loading: boolean }>(
    { data: {}, error: null, loading: false })
  useEffect(() => {
    if (!key) { setState((s) => ({ ...s, loading: false, error: null })); return }
    let alive = true
    setState((s) => ({ ...s, loading: true }))
    getSeries(key.split(','))
      .then((d) => alive && setState({ data: d, error: null, loading: false }))
      .catch((e) => alive && setState((s) => ({ ...s, error: String(e), loading: false })))
    return () => { alive = false }
  }, [key])
  return state
}

/* --------------------------------------------------------- series picker */

export function SeriesPicker({ value, catalog, onChange }: { value: string; catalog: SeriesMeta[]; onChange: (id: string) => void }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])
  const meta = catalog.find((c) => c.series_id === value)
  const groups = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    const hits = catalog.filter((c) => {
      const hay = `${c.name} ${c.series_id} ${c.category} ${c.subcategory}`.toLowerCase()
      return words.every((w) => hay.includes(w))
    }).slice(0, 250)
    const by = new Map<string, SeriesMeta[]>()
    for (const c of hits) {
      const g = `${c.category}${c.subcategory ? ' · ' + c.subcategory : ''}`
      if (!by.has(g)) by.set(g, [])
      by.get(g)!.push(c)
    }
    return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [catalog, q])

  return (
    <div className="wb-picker" ref={ref}>
      <button className="select wb-picker-btn" onClick={() => { setOpen(!open); setQ('') }} title={meta ? `${meta.name} (${meta.series_id})` : value}>
        {meta ? <><span className="nm">{meta.name}</span><span className="u">{meta.unit}</span></>
          : <span className="nm muted">{value || 'Pick a series…'}</span>}
      </button>
      {open && (
        <div className="wb-pop">
          <input className="select" autoFocus placeholder="Search series (name, id, category)…" value={q} onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false) }} />
          {groups.length === 0 && <div className="wb-pop-empty">No matching series.</div>}
          {groups.map(([g, items]) => (
            <div key={g}>
              <div className="wb-pop-cat">{g}</div>
              {items.map((c) => (
                <div key={c.series_id} className={`wb-pop-item${c.series_id === value ? ' sel' : ''}`}
                  onClick={() => { onChange(c.series_id); setOpen(false) }}>
                  <span className="nm">{c.name} <span className="muted small">{c.unit}</span></span>
                  <span className="id">{c.series_id}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/* -------------------------------------------------------------- helpers */

type SlotResult =
  | { kind: 'empty' }
  | { kind: 'loading' }
  | { kind: 'error'; error: FormulaError }
  | { kind: 'ok'; value: Point[] | number }

function StyleControls<T extends Style>({ slot, onChange, placeholder }: { slot: T; onChange: (p: Partial<Style>) => void; placeholder: string }) {
  return (
    <div className="wb-sub">
      <label className="wb-check" title="Show this line on the chart">
        <input type="checkbox" checked={slot.show} onChange={(e) => onChange({ show: e.target.checked })} /> Plot
      </label>
      <input className="select wb-small wb-name" placeholder={placeholder} value={slot.name} onChange={(e) => onChange({ name: e.target.value })} title="Display name" />
      <input className="wb-color" type="color" value={slot.color} onChange={(e) => onChange({ color: e.target.value })} title="Line colour" />
      <select className="select wb-small" value={String(slot.axis)} onChange={(e) => onChange({ axis: Number(e.target.value) })} title="Y-axis">
        {AXIS_OPTS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  )
}

function ResultLine({ r }: { r: SlotResult }) {
  if (r.kind === 'loading') return <div className="wb-status">Loading…</div>
  if (r.kind !== 'ok') return null
  if (typeof r.value === 'number') return <div className="wb-status ok">= {fmtNum(r.value, 4)} (constant, drawn as a flat line)</div>
  const lp = r.value[r.value.length - 1]
  if (!lp) return <div className="wb-status">No values (check the date range and inputs).</div>
  return <div className="wb-status ok">{r.value.length.toLocaleString()} points · {fmtDate(r.value[0][0])} → {fmtDate(lp[0])} · latest {fmtNum(lp[1], 4)}</div>
}

function ErrorLine({ expr, error }: { expr: string; error: FormulaError }) {
  const pos = Math.max(0, Math.min(error.pos, expr.length))
  return (
    <div className="wb-err">
      {error.message}{pos > 0 || expr ? ` (at character ${pos + 1})` : ''}
      {expr && <pre>{expr}{'\n'}{' '.repeat(pos)}^</pre>}
    </div>
  )
}

function download(name: string, text: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

/* ----------------------------------------------------------------- page */

export function WorkbenchPage() {
  const [wb, setWb] = useState<Workbench>(loadCurrent)
  const [catalog, setCatalog] = useState<SeriesMeta[]>([])
  const [saved, setSaved] = useState<Record<string, Workbench>>(loadSaved)
  const [saveName, setSaveName] = useState('')
  const [loadSel, setLoadSel] = useState('')
  const [preset, setPreset] = useState('')
  const [msg, setMsg] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => { getCatalog().then(setCatalog).catch(() => setCatalog([])) }, [])
  useEffect(() => { localStorage.setItem(LS_CURRENT, JSON.stringify(wb)) }, [wb])

  const catalogIds = useMemo(() => new Set(catalog.map((c) => c.series_id)), [catalog])
  const metaOf = (id: string) => catalog.find((c) => c.series_id === id)

  // Parse every formula once (for bracket refs and dependency checks).
  const parsed = useMemo(() => wb.formulas.map((s) => {
    if (!s.expr.trim()) return null
    try { return { node: parse(s.expr) } } catch (e) { return { error: e as FormulaError } }
  }), [wb.formulas])

  const ids = useMemo(() => {
    const out = new Set<string>()
    wb.metrics.forEach((s) => s.id && out.add(s.id))
    parsed.forEach((p) => {
      if (p && 'node' in p && p.node) references(p.node).ids.forEach((id) => { if (catalogIds.has(id)) out.add(id) })
    })
    if (wb.recessions) out.add('fred.USREC')
    return [...out]
  }, [wb.metrics, wb.recessions, parsed, catalogIds])

  const { data, error, loading } = useSeriesKeep(ids)

  /* evaluate metrics then formulas, in order */
  const results = useMemo(() => {
    const vars: Record<string, Point[] | number> = {}
    const mRes: SlotResult[] = wb.metrics.map((s) => {
      if (!s.id) return { kind: 'empty' }
      const ser = data[s.id]
      if (!ser) return loading ? { kind: 'loading' } : { kind: 'error', error: new FormulaError(`Series "${s.id}" not found`, 0) }
      if (!ser.data.length) return { kind: 'error', error: new FormulaError(`Series "${s.id}" has no data`, 0) }
      vars[s.key.toLowerCase()] = ser.data
      return { kind: 'ok', value: ser.data }
    })
    const series: Record<string, Point[]> = {}
    for (const [id, s] of Object.entries(data)) if (catalogIds.has(id)) series[id] = s.data
    const fKeys = wb.formulas.map((s) => s.key.toLowerCase())
    const mStatus = Object.fromEntries(wb.metrics.map((s, i) => [s.key.toLowerCase(), mRes[i]]))

    const fRes: SlotResult[] = wb.formulas.map((s, i) => {
      const p = parsed[i]
      if (!p) return { kind: 'empty' }
      if ('error' in p && p.error) return { kind: 'error', error: p.error }
      const node = (p as { node: ReturnType<typeof parse> }).node
      const refs = references(node)
      for (const v of refs.vars) {
        const j = fKeys.indexOf(v)
        if (j === i) return { kind: 'error', error: new FormulaError(`${s.key} can't refer to itself`, s.expr.toLowerCase().indexOf(v)) }
        if (j > i) return { kind: 'error', error: new FormulaError(`${v} is listed below ${s.key}: formulas can only use the ones above them (use ↑ ↓ to reorder)`, s.expr.toLowerCase().indexOf(v)) }
        if (j >= 0 && vars[v] === undefined) return { kind: 'error', error: new FormulaError(`${v} has no result yet, so ${s.key} can't be computed`, s.expr.toLowerCase().indexOf(v)) }
        const ms = mStatus[v]
        if (ms?.kind === 'loading') return { kind: 'loading' }
        if (ms?.kind === 'empty') return { kind: 'error', error: new FormulaError(`${v} has no series picked`, s.expr.toLowerCase().indexOf(v)) }
      }
      for (const id of refs.ids) if (catalogIds.has(id) && !series[id] && loading) return { kind: 'loading' }
      try {
        const v: Value = evaluate(node, { vars, series })
        if (typeof v === 'string') return { kind: 'error', error: new FormulaError('The formula produces text, not numbers', 0) }
        vars[s.key.toLowerCase()] = v
        return { kind: 'ok', value: v }
      } catch (e) {
        return { kind: 'error', error: e instanceof FormulaError ? e : new FormulaError(String(e), 0) }
      }
    })
    return { mRes, fRes }
  }, [wb.metrics, wb.formulas, parsed, data, loading, catalogIds])

  /* chart */
  const chart = useMemo(() => {
    const from = wb.start ? Date.parse(wb.start) : undefined
    const to = wb.end ? Date.parse(wb.end) : undefined
    const items: { style: Style; label: string; value: Point[] | number }[] = []
    wb.metrics.forEach((s, i) => {
      const r = results.mRes[i]
      if (s.show && r.kind === 'ok') items.push({ style: s, label: s.name || metaOf(s.id)?.name || s.id || s.key, value: r.value })
    })
    wb.formulas.forEach((s, i) => {
      const r = results.fRes[i]
      if (s.show && r.kind === 'ok') items.push({ style: s, label: s.name || `${s.key} = ${s.expr}`, value: r.value })
    })
    if (!items.length) return null

    // Range of the plotted series (for constants drawn as flat lines).
    let tMin = Infinity, tMax = -Infinity
    for (const it of items) if (Array.isArray(it.value) && it.value.length) {
      tMin = Math.min(tMin, it.value[0][0]); tMax = Math.max(tMax, it.value[it.value.length - 1][0])
    }
    if (from !== undefined) tMin = Math.max(tMin, from)
    if (to !== undefined) tMax = Math.min(tMax, to)

    const used = new Set<string>()
    const notes: string[] = []
    const lines: LineSpec[] = []
    for (const it of items) {
      let pts: Point[]
      if (typeof it.value === 'number') {
        if (!Number.isFinite(tMin) || !Number.isFinite(tMax)) continue
        pts = [[tMin, it.value], [tMax, it.value]]
      } else pts = clip(it.value, from, to)
      if (wb.logAxes[it.style.axis]) {
        const n = pts.length
        pts = pts.filter((p) => p[1] > 0)
        if (pts.length < n) notes.push(`${it.label}: ${n - pts.length} zero/negative values hidden on the log axis`)
      }
      let name = it.label
      while (used.has(name)) name += ' '
      used.add(name)
      lines.push({ name, data: pts, axis: it.style.axis, color: it.style.color, width: 1.4 })
    }
    const maxAxis = Math.max(0, ...lines.map((l) => l.axis ?? 0))
    const axes: AxisSpec[] = Array.from({ length: maxAxis + 1 }, (_, i) => {
      const onAxis = lines.filter((l) => (l.axis ?? 0) === i)
      const label = onAxis.map((l) => l.name.trim()).join(' · ')
      return { name: label.length > 46 ? label.slice(0, 44) + '…' : label, log: wb.logAxes[i], hidden: onAxis.length === 0 }
    })
    const usdRec = data['fred.USREC']?.data
    const option = buildTimeOption({
      lines,
      axes,
      vSpans: wb.recessions && usdRec ? flagSpans(usdRec).filter(([a, b]) => (from === undefined || b >= from) && (to === undefined || a <= to)) : undefined,
    })
    return { option, notes, usedAxes: [...new Set(lines.map((l) => l.axis ?? 0))].sort() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [results, wb, data, catalog])

  /* mutations */
  const patchMetric = (key: string, p: Partial<MetricSlot>) => setWb((w) => ({ ...w, metrics: w.metrics.map((s) => (s.key === key ? { ...s, ...p } : s)) }))
  const patchFormula = (key: string, p: Partial<FormulaSlot>) => setWb((w) => ({ ...w, formulas: w.formulas.map((s) => (s.key === key ? { ...s, ...p } : s)) }))
  const addMetric = () => setWb((w) => ({ ...w, metrics: [...w.metrics, m(nextKey('m', w.metrics.map((s) => s.key)), '')] }))
  const addFormula = () => setWb((w) => ({ ...w, formulas: [...w.formulas, f(nextKey('f', w.formulas.map((s) => s.key)), '')] }))
  const moveFormula = (i: number, d: -1 | 1) => setWb((w) => {
    const list = [...w.formulas]
    const j = i + d
    if (j < 0 || j >= list.length) return w
    ;[list[i], list[j]] = [list[j], list[i]]
    return { ...w, formulas: list }
  })

  const flash = (t: string) => { setMsg(t); setTimeout(() => setMsg(''), 2500) }
  const applyPreset = (id: string) => {
    setPreset(id)
    const p = PRESETS.find((x) => x.id === id)
    if (p) setWb(structuredClone(p.wb))
  }
  const saveCurrent = () => {
    const name = saveName.trim()
    if (!name) return
    const next = { ...saved, [name]: wb }
    setSaved(next)
    localStorage.setItem(LS_SAVED, JSON.stringify(next))
    setLoadSel(name)
    flash(`Saved "${name}"`)
  }
  const deleteSaved = () => {
    if (!loadSel || !saved[loadSel]) return
    const next = { ...saved }
    delete next[loadSel]
    setSaved(next)
    localStorage.setItem(LS_SAVED, JSON.stringify(next))
    flash(`Deleted "${loadSel}"`)
    setLoadSel('')
  }
  const onImport = async (file: File | undefined) => {
    if (!file) return
    try {
      const w = sanitize(JSON.parse(await file.text()))
      if (!w) throw new Error('not a workbench file')
      setWb(w)
      flash(`Imported ${file.name}`)
    } catch (e) {
      flash(`Import failed: ${(e as Error).message}`)
    }
    if (fileRef.current) fileRef.current.value = ''
  }

  const savedNames = Object.keys(saved).sort()

  return (
    <div className="wb-page">
      <ChartCard
        title="Workbench"
        subtitle="Combine any series with formulas. Metrics are m1, m2…; formulas are f1, f2… and can use metrics, formulas above them, or [series.id]."
        error={error}
        controls={<>
          <Select label="Preset" value={preset} width={220}
            options={[{ value: '', label: 'Choose a preset…' }, ...PRESETS.map((p) => ({ value: p.id, label: p.label }))]}
            onChange={applyPreset} />
          <DateField label="Start" value={wb.start} onChange={(v) => setWb((w) => ({ ...w, start: v }))} />
          <DateField label="End" value={wb.end} onChange={(v) => setWb((w) => ({ ...w, end: v }))} />
          <Toggle label="Recession shading" value={wb.recessions ? 'on' : 'off'}
            options={[{ value: 'off', label: 'Off' }, { value: 'on', label: 'NBER' }]}
            onChange={(v) => setWb((w) => ({ ...w, recessions: v === 'on' }))} />
          {(chart?.usedAxes ?? [0]).map((ax) => (
            <Toggle key={ax} label={`${AXIS_SHORT[ax]} axis scale`} value={wb.logAxes[ax] ? 'log' : 'linear'} options={SCALE_OPTS}
              onChange={(v) => setWb((w) => ({ ...w, logAxes: w.logAxes.map((b, i) => (i === ax ? v === 'log' : b)) }))} />
          ))}
        </>}
      >
        {chart ? (
          <>
            {chart.notes.map((n) => <div key={n} className="wb-note">{n}</div>)}
            <EChart option={chart.option} height={540} />
          </>
        ) : (
          <div className="state">{loading ? 'Loading…' : 'Nothing to plot yet: pick a metric or write a formula below, or choose a preset.'}</div>
        )}
      </ChartCard>

      <div className="wb-panels">
        <section className="wb-panel">
          <div className="wb-panel-head">
            <span className="wb-panel-title">Metrics</span>
            <button className="wb-add" onClick={addMetric}>+ Add metric</button>
          </div>
          <div className="wb-panel-hint">Raw or derived series from the database. Untick “Plot” to use a metric only as a formula input.</div>
          {wb.metrics.map((s, i) => {
            const r = results.mRes[i]
            return (
              <div key={s.key} className="wb-row">
                <div className="wb-line">
                  <span className="wb-key">{s.key}</span>
                  <div className="wb-grow"><SeriesPicker value={s.id} catalog={catalog} onChange={(id) => patchMetric(s.key, { id })} /></div>
                  <button className="wb-icon danger" title={`Remove ${s.key}`} onClick={() => setWb((w) => ({ ...w, metrics: w.metrics.filter((x) => x.key !== s.key) }))}>✕</button>
                </div>
                <StyleControls slot={s} onChange={(p) => patchMetric(s.key, p)} placeholder={metaOf(s.id)?.name ?? 'Display name'} />
                {r.kind === 'error' ? <div className="wb-err">{r.error.message}</div> : <ResultLine r={r} />}
              </div>
            )
          })}
          {!wb.metrics.length && <div className="wb-status">No metrics yet.</div>}
        </section>

        <section className="wb-panel">
          <div className="wb-panel-head">
            <span className="wb-panel-title">Formulas</span>
            <button className="wb-add" onClick={addFormula}>+ Add formula</button>
          </div>
          <div className="wb-panel-hint">e.g. <code>m1 / m2</code>, <code>sma(m1, 350)</code>, <code>(m1 - m2) / cumstd(m1)</code>, <code>[btc.price] / [gold.price]</code></div>
          {wb.formulas.map((s, i) => {
            const r = results.fRes[i]
            return (
              <div key={s.key} className="wb-row">
                <div className="wb-line">
                  <span className="wb-key f">{s.key}</span>
                  <div className="wb-grow">
                    <input className={`wb-expr${r.kind === 'error' ? ' bad' : ''}`} spellCheck={false} placeholder="Formula, e.g. m1 / m2"
                      value={s.expr} onChange={(e) => patchFormula(s.key, { expr: e.target.value })} />
                  </div>
                  <button className="wb-icon" title="Move up" disabled={i === 0} onClick={() => moveFormula(i, -1)}>↑</button>
                  <button className="wb-icon" title="Move down" disabled={i === wb.formulas.length - 1} onClick={() => moveFormula(i, 1)}>↓</button>
                  <button className="wb-icon danger" title={`Remove ${s.key}`} onClick={() => setWb((w) => ({ ...w, formulas: w.formulas.filter((x) => x.key !== s.key) }))}>✕</button>
                </div>
                <StyleControls slot={s} onChange={(p) => patchFormula(s.key, p)} placeholder={`${s.key} (display name)`} />
                {r.kind === 'error' ? <ErrorLine expr={s.expr} error={r.error} /> : <ResultLine r={r} />}
              </div>
            )
          })}
          {!wb.formulas.length && <div className="wb-status">No formulas yet.</div>}
        </section>
      </div>

      <div className="wb-bar">
        <div className="field">
          <span className="field-label">Save as</span>
          <input className="select" style={{ width: 200 }} placeholder="Workbench name" value={saveName}
            onChange={(e) => setSaveName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') saveCurrent() }} />
        </div>
        <button className="wb-btn" onClick={saveCurrent} disabled={!saveName.trim()}>Save</button>
        <Select label="Saved workbenches" value={loadSel} width={220}
          options={[{ value: '', label: savedNames.length ? 'Choose…' : 'None saved yet' }, ...savedNames.map((n) => ({ value: n, label: n }))]}
          onChange={setLoadSel} />
        <button className="wb-btn" disabled={!loadSel} onClick={() => { const w = sanitize(saved[loadSel]); if (w) { setWb(w); setSaveName(loadSel); flash(`Loaded "${loadSel}"`) } }}>Load</button>
        <button className="wb-btn" disabled={!loadSel} onClick={deleteSaved}>Delete</button>
        <span style={{ flex: 1 }} />
        <button className="wb-btn" onClick={() => download(`${(saveName.trim() || 'workbench').replace(/[^\w-]+/g, '_')}.json`, JSON.stringify(wb, null, 2))}>Export JSON</button>
        <button className="wb-btn" onClick={() => fileRef.current?.click()}>Import JSON</button>
        <input ref={fileRef} type="file" accept="application/json,.json" style={{ display: 'none' }} onChange={(e) => onImport(e.target.files?.[0])} />
        <button className="wb-btn" onClick={() => { setWb(wbOf({ metrics: [m('m1', '')], formulas: [f('f1', '')] })); setPreset('') }}>Clear</button>
      </div>
      {msg && <div className="wb-status ok" style={{ paddingLeft: 2 }}>{msg}</div>}

      <details className="wb-ref">
        <summary>Function reference</summary>
        <p>
          <b>Operators:</b> <code>+ - * / ^</code> (power is right-associative and binds tighter than a leading minus: <code>-2^2 = -4</code>), parentheses,
          numbers like <code>1.5e6</code>, constants <code>pi</code> and <code>e</code>. <b>Names:</b> <code>m1</code>… are metrics, <code>f1</code>… are formulas listed
          <i>above</i> the one you're writing, <code>[series.id]</code> uses any series directly (ids are shown in the metric picker). Dates go in quotes: <code>'2020-01-01'</code>.
        </p>
        <p>
          <b>Combining series:</b> two series are lined up on the union of their dates, each carried forward from its last value, so a monthly series can be divided by a daily
          one. A series is never extended before its first value or more than 45 days past its last one.
          <b> Windows (n):</b> on daily series (crypto, stocks, daily FRED) n counts calendar days, so <code>sma(x, 1400)</code> is a true 200-week average on both 7-day and
          5-day markets. On weekly, monthly or quarterly series n counts observations (<code>sma(x, 12)</code> on a monthly series is 12 months). A windowed value only starts once a
          full window of history exists.
        </p>
        <table className="table">
          <tbody>
            {FUNCTION_DOCS.map((d) => <tr key={d.sig}><td><code>{d.sig}</code></td><td>{d.desc}</td></tr>)}
          </tbody>
        </table>
      </details>
    </div>
  )
}
