import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type * as echarts from 'echarts'
import { Link } from 'react-router-dom'
import { fmtDate } from '../lib/format'
import { canPin, saveWsChart, snapshotChart } from '../lib/workspace'
import {
  ChartContext, DEFAULT_SETTINGS, type AxisInfo, type AxisOverride, type ChartCtx, type ChartSettings,
} from './chartContext'
import { HasExplainer } from './explainerContext'

interface Props {
  title: string
  subtitle?: ReactNode
  controls?: ReactNode
  children: ReactNode
  description?: ReactNode
  usage?: ReactNode
  loading?: boolean
  error?: string | null
  /** data source line shown under the chart */
  source?: string
}

const DAY = 86_400_000
const RANGES: { label: string; years: number | null }[] = [
  { label: '6M', years: 0.5 }, { label: '1Y', years: 1 }, { label: '2Y', years: 2 }, { label: '4Y', years: 4 },
  { label: '8Y', years: 8 }, { label: 'All', years: null },
]

/* eslint-disable @typescript-eslint/no-explicit-any */
function download(name: string, href: string) {
  const a = document.createElement('a')
  a.href = href
  a.download = name
  a.click()
}

function toCsv(chart: echarts.ECharts, timeX: boolean): string {
  const opt: any = chart.getOption()
  const series = (opt.series as any[]).filter((s) => (s.type === 'line' || s.type === 'scatter' || s.type === 'bar') && s.name && !String(s.name).startsWith('__'))
  const cols = new Map<number, (number | undefined)[]>()
  series.forEach((s, j) => {
    for (const d of s.data as any[]) {
      const v = Array.isArray(d) ? d : d?.value
      if (!Array.isArray(v)) continue
      if (!cols.has(v[0])) cols.set(v[0], new Array(series.length))
      cols.get(v[0])![j] = v[1]
    }
  })
  const head = [timeX ? 'date' : 'x', ...series.map((s) => `"${String(s.name).replace(/"/g, "'")}"`)].join(',')
  const rows = [...cols.entries()].sort((a, b) => a[0] - b[0])
    .map(([t, vs]) => [timeX ? fmtDate(t) : t, ...vs.map((v) => (v == null ? '' : v))].join(','))
  return [head, ...rows].join('\n')
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

function AxisPanel({ axes, settings, onChange, onClose }: {
  axes: AxisInfo[]; settings: ChartSettings; onChange: (s: ChartSettings) => void; onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose() }
    setTimeout(() => document.addEventListener('mousedown', close), 0)
    return () => document.removeEventListener('mousedown', close)
  }, [onClose])
  const setAxis = (i: number, patch: Partial<AxisOverride>) =>
    onChange({ ...settings, yAxes: { ...settings.yAxes, [i]: { ...settings.yAxes[i], ...patch } } })
  const num = (v: string) => (v.trim() === '' ? null : Number(v))
  return (
    <div className="axis-panel" ref={ref}>
      <div className="ap-title">Chart settings</div>
      {axes.filter((a) => !a.hidden).map((a) => {
        const ov = settings.yAxes[a.index] ?? {}
        return (
          <div key={a.index} className="ap-axis">
            <div className="ap-axis-name">{a.name}</div>
            <div className="ap-row">
              <label>Scale</label>
              <div className="toggle sm">
                {(['auto', 'linear', 'log'] as const).map((s) => (
                  <button key={s} className={(ov.scale ?? 'auto') === s ? 'on' : ''} onClick={() => setAxis(a.index, { scale: s })}>
                    {s === 'auto' ? `Auto (${a.log ? 'log' : 'linear'})` : s === 'log' ? 'Log' : 'Linear'}
                  </button>
                ))}
              </div>
            </div>
            <div className="ap-row">
              <label>Range</label>
              <input className="select sm" type="number" placeholder="min (auto)" value={ov.min ?? ''} onChange={(e) => setAxis(a.index, { min: num(e.target.value) })} />
              <span className="muted">to</span>
              <input className="select sm" type="number" placeholder="max (auto)" value={ov.max ?? ''} onChange={(e) => setAxis(a.index, { max: num(e.target.value) })} />
            </div>
          </div>
        )
      })}
      <div className="ap-checks">
        <label><input type="checkbox" checked={settings.valueLabels} onChange={(e) => onChange({ ...settings, valueLabels: e.target.checked })} /> Latest-value labels</label>
        <label><input type="checkbox" checked={settings.crosshair} onChange={(e) => onChange({ ...settings, crosshair: e.target.checked })} /> Crosshair with axis readouts</label>
        <label><input type="checkbox" checked={settings.grid} onChange={(e) => onChange({ ...settings, grid: e.target.checked })} /> Grid lines</label>
      </div>
      <button className="btn sm" onClick={() => onChange({ ...DEFAULT_SETTINGS, range: settings.range })}>Reset axes</button>
    </div>
  )
}

export function ChartCard({ title, subtitle, controls, children, description, usage, loading, error, source }: Props) {
  const [settings, setSettings] = useState<ChartSettings>(DEFAULT_SETTINGS)
  const [axes, setAxes] = useState<AxisInfo[]>([])
  const [xType, setXType] = useState('time')
  const [xExtent, setXExtent] = useState<[number, number] | undefined>()
  const [panel, setPanel] = useState(false)
  const [full, setFull] = useState(false)
  const [showKey, setShowKey] = useState(true)
  const hasExplainer = useContext(HasExplainer)
  const chartRef = useRef<echarts.ECharts | null>(null)
  const [pinned, setPinned] = useState<{ id?: string; msg: string } | null>(null)
  const pin = async () => {
    const c = chartRef.current
    if (!c || !canPin(c)) { setPinned({ msg: "This chart can't be drawn on" }); return }
    try {
      const snap = snapshotChart(c, title)
      await saveWsChart(snap)
      setPinned({ id: snap.id, msg: 'Added to workspace' })
    } catch (e) { setPinned({ msg: String(e) }) }
    setTimeout(() => setPinned(null), 6000)
  }

  const setAxisInfo = useCallback((a: AxisInfo[], x: string, ext?: [number, number]) => {
    setAxes((prev) => (JSON.stringify(prev) === JSON.stringify(a) ? prev : a))
    setXType(x)
    setXExtent((prev) => (prev?.[0] === ext?.[0] && prev?.[1] === ext?.[1] ? prev : ext))
  }, [])
  const ctx = useMemo<ChartCtx>(() => ({ settings, setAxisInfo, showKey, chartRef }), [settings, setAxisInfo, showKey])

  useEffect(() => {
    if (!full) return
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setFull(false)
    document.addEventListener('keydown', esc)
    document.body.style.overflow = 'hidden'
    return () => { document.removeEventListener('keydown', esc); document.body.style.overflow = '' }
  }, [full])

  const timeX = xType === 'time'
  const activeRange = (() => {
    const r = settings.range
    if (!r?.from || !xExtent) return 'All'
    const yrs = (xExtent[1] - r.from) / (365.25 * DAY)
    return RANGES.find((x) => x.years && Math.abs(x.years - yrs) < 0.02)?.label ?? ''
  })()
  const setRange = (years: number | null) => {
    if (!years || !xExtent) return setSettings((s) => ({ ...s, range: undefined }))
    setSettings((s) => ({ ...s, range: { from: Math.max(xExtent[0], xExtent[1] - years * 365.25 * DAY), to: xExtent[1] } }))
  }
  const ready = !loading && !error

  return (
    <div className="chart-page">
      {controls && <div className="controls">{controls}</div>}
      <div className={`card${full ? ' fullscreen' : ''}`}>
        <div className="card-head">
          <div className="card-titles">
            <div className="card-title">{title}</div>
            {subtitle && <div className="card-sub">{subtitle}</div>}
          </div>
          {ready && (
            <div className="card-tools">
              {timeX && xExtent && (
                <div className="toggle sm range-tg" title="Visible time range">
                  {RANGES.filter((r) => !r.years || r.years * 365.25 * DAY < xExtent[1] - xExtent[0]).map((r) => (
                    <button key={r.label} className={activeRange === r.label ? 'on' : ''} onClick={() => setRange(r.years)}>{r.label}</button>
                  ))}
                </div>
              )}
              <div className="tool-wrap">
                <button className={`tool${panel ? ' on' : ''}`} onClick={() => setPanel((p) => !p)} title="Axis scale, min/max, labels, grid">⚙ Axes</button>
                {panel && <AxisPanel axes={axes} settings={settings} onChange={setSettings} onClose={() => setPanel(false)} />}
              </div>
              <button className={`tool${showKey ? ' on' : ''}`} onClick={() => setShowKey((k) => !k)} title="Show what each line means">Key</button>
              <button className="tool" title="Download the chart's data as CSV" onClick={() => chartRef.current && download(`${slug(title)}.csv`,
                URL.createObjectURL(new Blob([toCsv(chartRef.current, timeX)], { type: 'text/csv' })))}>CSV</button>
              <button className="tool" title="Download as PNG" onClick={() => chartRef.current && download(`${slug(title)}.png`,
                chartRef.current.getDataURL({ pixelRatio: 2, backgroundColor: '#0b0b0d' }))}>PNG</button>
              {xType !== 'category' && (
                <div className="tool-wrap">
                  <button className="tool" title="Copy this chart (as currently shown) to your Workspace to draw on it" onClick={pin}>＋ Workspace</button>
                  {pinned && <div className="pin-pop">{pinned.msg}{pinned.id && <> · <Link to={`/workspace/${pinned.id}`}>Open</Link></>}</div>}
                </div>
              )}
              <button className="tool" title={full ? 'Exit full screen (Esc)' : 'Full screen'} onClick={() => setFull((f) => !f)}>{full ? '✕' : '⛶'}</button>
            </div>
          )}
        </div>
        {error ? <div className="state error">Could not load data: {error}</div>
          : loading ? <div className="state">Loading…</div>
          : <ChartContext.Provider value={ctx}>{children}</ChartContext.Provider>}
        {ready && (
          <div className="chart-foot">
            <span className="hint">Drag to zoom · scroll to zoom · double-click to reset · click a legend item to hide/show that line</span>
            {source && <span className="source">Source: {source}</span>}
          </div>
        )}
      </div>
      {(description || usage) && !hasExplainer && (
        <div className="prose">
          {description && (<><h3>Description</h3>{typeof description === 'string' ? <p>{description}</p> : description}</>)}
          {usage && (<><h3>How to use it</h3>{typeof usage === 'string' ? <p>{usage}</p> : usage}</>)}
        </div>
      )}
      {(description || usage) && hasExplainer && (
        <details className="prose explainer-notes">
          <summary>Chart notes</summary>
          {description && (typeof description === 'string' ? <p>{description}</p> : description)}
          {usage && (typeof usage === 'string' ? <p>{usage}</p> : usage)}
        </details>
      )}
    </div>
  )
}
