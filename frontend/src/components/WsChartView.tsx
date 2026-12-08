import * as echarts from 'echarts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { getSeries, type Point, type Series, type SeriesMeta } from '../api'
import { axisCommon, baseOption, valueAxis } from '../lib/chartKit'
import { isCrypto } from '../lib/assets'
import { fmtNum } from '../lib/format'
import {
  DENOMINATORS, LIBRARY, calcIndicator, chartAsset, divide, resolveSeries, type AssetClass, type IndicatorDef, type Place, type WsIndicator,
} from '../lib/indicators'
import { flagSpans } from '../lib/series'
import type { Drawing, WsChart, WsLine } from '../lib/workspace'
import { DrawingLayer, type Tool } from './DrawingLayer'

/* eslint-disable @typescript-eslint/no-explicit-any */
const PLACE_LABEL: Record<Place, string> = { price: 'Price axis', overlay: 'Own scale', pane: 'Pane' }
const CLASS_LABEL: Record<AssetClass, string> = { btc: 'Bitcoin', crypto: 'crypto', equity: 'stocks', metal: 'metals', dollar: 'the dollar', other: 'this chart' }
const SWATCHES = ['#3b8eea', '#f5a524', '#3ddc84', '#f0505a', '#a77bf3', '#36c5d6', '#e6d74a', '#ff7ab6', '#9fd356', '#e8e8ea']
const BOUNDED: Record<string, [number, number]> = { '0-1': [0, 1], '0-100': [0, 100], '0/1': [0, 1] }

/** Points the axes should include so drawings stay in view (patterns: their whole path). */
function drawingExtent(ds: Drawing[]): [number, number][] {
  const out: [number, number][] = []
  for (const d of ds) {
    if (d.kind === 'vline' || d.kind === 'hline' || d.kind === 'text') continue
    if (d.kind === 'pattern') {
      const a = d.pts[0]
      for (const [dx, k] of d.path ?? []) out.push([a.t + dx, d.mode === 'diff' ? a.v + k : a.v * k])
    } else for (const p of d.pts) out.push([p.t, p.v])
  }
  return out.filter(([t, v]) => Number.isFinite(t) && Number.isFinite(v)).sort((a, b) => a[0] - b[0])
}

/** Where a catalog series should go by default, from its unit. */
function guessPlace(m: SeriesMeta | undefined, asset: string | null): Place {
  if (!m) return 'overlay'
  if (asset && m.series_id.startsWith(`${asset}.`) && m.unit === 'USD' && /price|sma|ema|corridor|quantile|regression|fair value|cvdd/i.test(m.name)) return 'price'
  if (['0-1', '0-100', '%', 'z', 'ratio', 'pp', '0/1', '% of trend', 'index'].includes(m.unit)) return 'pane'
  return 'overlay'
}

const keyOf = (d: { series?: string; calc?: string }, asset: string | null) => d.calc ?? resolveSeries(d, asset) ?? ''

export function WsChartView({ chart, catalog, tool, setTool, color, selected, setSelected, onDrawings, onPatch }: {
  chart: WsChart; catalog: SeriesMeta[]; tool: Tool; setTool: (t: Tool) => void; color: string; selected: string | null
  setSelected: (id: string | null) => void; onDrawings: (d: Drawing[]) => void; onPatch: (p: Partial<WsChart>) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const inst = useRef<echarts.ECharts | null>(null)
  const [ready, setReady] = useState<echarts.ECharts | null>(null)
  const [tick, setTick] = useState(0)
  const [height, setHeight] = useState(600)
  const [drawer, setDrawer] = useState(false)
  const lastKey = useRef('')
  const inds = chart.indicators ?? []
  const timeX = chart.xType === 'time'
  const main = chart.lines.find((l) => l.axis === 0) ?? chart.lines[0]
  const { id: asset, cls } = useMemo(() => chartAsset(main?.src, chart.title), [main?.src, chart.title])

  // Data for indicators, the denominator and recession shading.
  const ids = useMemo(() => [...new Set([
    ...inds.map((i) => i.series).filter((x): x is string => !!x),
    ...(chart.divideBy ? [chart.divideBy] : []), ...(chart.recessions ? ['fred.USREC'] : []),
  ])].sort(), [inds, chart.divideBy, chart.recessions])
  const [extra, setExtra] = useState<Record<string, Series>>({})
  useEffect(() => {
    const missing = ids.filter((i) => !extra[i])
    if (!missing.length) return
    let alive = true
    getSeries(missing).then((d) => alive && setExtra((e) => ({ ...e, ...d }))).catch(() => {})
    return () => { alive = false }
  }, [ids.join()]) // eslint-disable-line react-hooks/exhaustive-deps

  const built = useMemo(() => {
    const den = chart.divideBy ? extra[chart.divideBy]?.data : undefined
    const denLabel = DENOMINATORS.find((d) => d.value === chart.divideBy)?.label.replace(/^÷ /, '') ?? ''
    const onPrice = (pts: [number, number][]) => (den && timeX ? divide(pts as Point[], den) : pts)
    // Main-panel lines (snapshot / live), price-axis lines divided when "Divide by" is on.
    const lines: (WsLine & { grid: number; yIndex: number; ind?: WsIndicator })[] = chart.lines.map((l) => ({ ...l, data: l.axis === 0 ? onPrice(l.data) : l.data, grid: 0, yIndex: l.axis }))
    const snapAxes = Math.max(1, chart.axisNames.length, ...chart.lines.map((l) => l.axis + 1))
    const yAxes: any[] = Array.from({ length: snapAxes }, (_, i) => ({
      ...valueAxis({ name: i === 0 && den ? `${chart.axisNames[0] || 'Price'} ÷ ${denLabel}` : chart.axisNames[i] ?? '', log: !!chart.logY[i] }, i), gridIndex: 0,
    }))
    let rightN = snapAxes - 1
    const firsts = chart.lines.map((l) => l.data[0]?.[0]).filter((t): t is number => t != null)
    const startT = firsts.length ? Math.min(...firsts) : null
    const panes: { ind: WsIndicator; data: [number, number][]; unit?: string }[] = []
    for (const ind of inds) {
      if (ind.hidden) continue
      let data: [number, number][] = []
      if (ind.calc && main && timeX) data = calcIndicator(ind.calc, main.data as Point[], isCrypto(asset ?? ''))
      else if (ind.series) data = extra[ind.series]?.data ?? []
      // Keep the chart's own date range: M2 since 1959 shouldn't stretch a Bitcoin chart.
      if (timeX && startT != null) data = data.filter((p) => p[0] >= startT)
      if (!data.length) continue
      if (ind.place === 'price') lines.push({ name: ind.name, color: ind.color, axis: 0, width: 1.2, data: onPrice(data), grid: 0, yIndex: 0, ind })
      else if (ind.place === 'overlay') {
        rightN += 1
        const shown = rightN <= 3
        yAxes.push({ ...valueAxis({ name: '', log: !!ind.log }, 1), gridIndex: 0, position: 'right', offset: (rightN - 1) * 58, show: shown,
          splitLine: { show: false }, axisLine: { show: shown, lineStyle: { color: ind.color } }, axisLabel: { ...axisCommon.axisLabel, color: ind.color, formatter: (v: number) => fmtNum(v) } })
        lines.push({ name: ind.name, color: ind.color, axis: yAxes.length - 1, width: 1.2, data, grid: 0, yIndex: yAxes.length - 1, ind })
      } else panes.push({ ind, data, unit: extra[ind.series ?? '']?.meta?.unit })
    }
    // Layout: main panel on top, one pane per pane-indicator underneath.
    const top = 34, bottomPad = 74, gap = 24
    const avail = Math.max(240, height - top - bottomPad)
    const paneH = panes.length ? Math.max(70, Math.min(130, (avail * 0.45) / panes.length)) : 0
    const mainH = avail - panes.length * (paneH + gap)
    const right = 72 + Math.max(0, Math.min(rightN, 3) - 1) * 58
    const grids = [{ left: 72, right, top, height: mainH }, ...panes.map((_, i) => ({ left: 72, right, top: top + mainH + gap + i * (paneH + gap), height: paneH }))]
    panes.forEach((p, i) => {
      const b = p.ind.calc?.startsWith('rsi') ? [0, 100] : BOUNDED[p.unit ?? '']
      yAxes.push({ ...valueAxis({ name: '', log: !!p.ind.log }, 0), gridIndex: i + 1, position: 'left', splitNumber: 2, min: b?.[0], max: b?.[1], scale: !b && !p.ind.log,
        axisLabel: { ...axisCommon.axisLabel, fontSize: 10, formatter: (v: number) => fmtNum(v) }, splitLine: { show: true, lineStyle: { color: '#16171a' } } })
      lines.push({ name: p.ind.name, color: p.ind.color, axis: yAxes.length - 1, width: 1.3, data: p.data, grid: i + 1, yIndex: yAxes.length - 1, ind: p.ind })
    })
    const nGrid = grids.length
    const opt: any = baseOption({ xType: chart.xType })
    delete opt.toolbox
    opt.grid = grids
    opt.xAxis = grids.map((_, i) => ({
      type: chart.xType, gridIndex: i, ...axisCommon, splitLine: { show: false },
      axisLabel: { ...axisCommon.axisLabel, show: i === nGrid - 1 }, axisTick: { show: i === nGrid - 1 }, name: i === nGrid - 1 ? chart.xName : undefined, nameLocation: 'middle', nameGap: 26,
      min: (v: { min: number }) => v.min, max: (v: { min: number; max: number }) => v.max + (v.max - v.min) * 0.15,
    }))
    opt.yAxis = yAxes
    opt.axisPointer = { link: [{ xAxisIndex: 'all' }] }
    const all = grids.map((_, i) => i)
    opt.dataZoom = opt.dataZoom.map((z: any) => ({ ...z, xAxisIndex: all }))
    opt.series = lines.map((l) => ({
      type: 'line', name: l.name, data: l.data, xAxisIndex: l.grid, yAxisIndex: l.yIndex, showSymbol: false, symbol: 'none', sampling: 'lttb', z: l.ind ? 3 : 2,
      lineStyle: { width: l.width ?? 1.4, color: l.color, type: l.dashed ? 'dashed' : 'solid' }, itemStyle: { color: l.color }, emphasis: { disabled: true },
      markLine: l.ind?.calc?.startsWith('rsi') ? { silent: true, symbol: 'none', label: { show: false }, lineStyle: { color: '#45474d', type: 'dashed' }, data: [{ yAxis: 30 }, { yAxis: 70 }] } : undefined,
    }))
    if (chart.recessions && extra['fred.USREC'] && opt.series[0]) {
      opt.series[0].markArea = { silent: true, itemStyle: { color: 'rgba(140,140,150,0.13)' }, data: flagSpans(extra['fred.USREC'].data).map(([a, b]) => [{ xAxis: a }, { xAxis: b }]) }
    }
    opt.legend.data = chart.lines.map((l) => l.name)
    opt.legend.selected = {}
    const ghost = drawingExtent(chart.drawings)
    if (ghost.length) opt.series.push({ type: 'line', name: '__drawings', data: ghost, xAxisIndex: 0, yAxisIndex: 0, showSymbol: false, symbol: 'none', silent: true,
      lineStyle: { opacity: 0 }, tooltip: { show: false }, emphasis: { disabled: true }, z: 0 })
    const drawLines: WsLine[] = lines.filter((l) => l.grid === 0 && l.yIndex === 0).map((l) => ({ ...l, axis: 0 }))
    const latest = Object.fromEntries(lines.filter((l) => l.ind).map((l) => [l.ind!.key, l.data[l.data.length - 1]?.[1]]))
    return { option: opt, drawLines, latest, gridTops: grids.map((g) => g.top), denLabel }
  }, [chart.lines, chart.logY, chart.axisNames, chart.xType, chart.xName, chart.drawings, chart.divideBy, chart.recessions, inds, extra, height, main, asset, timeX])

  useEffect(() => {
    if (!host.current) return
    const c = echarts.init(host.current, undefined, { renderer: 'canvas' })
    inst.current = c
    setReady(c)
    let raf = 0
    const bump = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        if (c.isDisposed()) return
        let key = `${c.getWidth()}x${c.getHeight()}`
        try {
          const a = c.convertToPixel({ xAxisIndex: 0, yAxisIndex: 0 }, [0, 1]) as unknown as number[]
          const b = c.convertToPixel({ xAxisIndex: 0, yAxisIndex: 0 }, [1e12, 10]) as unknown as number[]
          key += `|${a}|${b}`
        } catch { /* not ready */ }
        if (key !== lastKey.current) { lastKey.current = key; setTick((t) => t + 1) }
      })
    }
    c.on('finished', bump)
    c.on('datazoom', bump)
    c.getZr().on('dblclick', () => c.dispatchAction({ type: 'dataZoom', start: 0, end: 100 }))
    c.getZr().on('click', (e: any) => { if (!e.target) setSelected(null) })
    const ro = new ResizeObserver(() => { c.resize(); setHeight(c.getHeight()); bump() })
    ro.observe(host.current)
    setHeight(c.getHeight())
    return () => { ro.disconnect(); cancelAnimationFrame(raf); c.dispose(); inst.current = null; setReady(null) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const c = inst.current
    if (!c) return
    // Keep the zoom window (by value, since drawings can stretch the axis) across option changes.
    const dz = (c.getOption() as any)?.dataZoom?.[0]
    const o = { ...built.option }
    if (dz && (dz.start !== 0 || dz.end !== 100) && dz.startValue != null) o.dataZoom = built.option.dataZoom.map((z: any) => ({ ...z, start: undefined, end: undefined, startValue: dz.startValue, endValue: dz.endValue }))
    c.setOption(o, { notMerge: true })
  }, [built.option])

  /* ----- indicator edits ----- */
  const setInds = (next: WsIndicator[]) => onPatch({ indicators: next })
  const has = (k: string) => inds.some((i) => i.key === k)
  const addDef = (d: IndicatorDef) => {
    const k = keyOf(d, asset)
    if (!k) return
    if (has(k)) return setInds(inds.filter((i) => i.key !== k))
    setInds([...inds, { key: k, name: d.name, color: d.color, place: d.place, series: resolveSeries(d, asset), calc: d.calc, log: d.log }])
  }
  const addSeries = (m: SeriesMeta) => {
    if (has(m.series_id)) return setInds(inds.filter((i) => i.key !== m.series_id))
    const place = guessPlace(m, asset)
    setInds([...inds, { key: m.series_id, name: m.name, color: SWATCHES[inds.length % SWATCHES.length], place, series: m.series_id, log: place === 'overlay' && m.unit.startsWith('USD') }])
  }
  const patchInd = (k: string, p: Partial<WsIndicator>) => setInds(inds.map((i) => (i.key === k ? { ...i, ...p } : i)))

  return (
    <div className="ws-chart-wrap">
      <div className="ws-indbar">
        <button className={`ws-ind-btn${drawer ? ' on' : ''}`} onClick={() => setDrawer((d) => !d)} disabled={!timeX}
          title={timeX ? 'Add indicators and economic data' : 'Indicators need a date axis'}>
          <span className="ws-ind-glyph">✦</span> Indicators{inds.length ? <span className="ws-ind-count">{inds.length}</span> : null}
        </button>
        <div className="ws-chips">
          {inds.map((i) => (
            <div key={i.key} className={`ws-chip${i.hidden ? ' off' : ''}`} style={{ '--c': i.color } as React.CSSProperties}>
              <button className="ws-chip-dot" title="Change colour" onClick={() => patchInd(i.key, { color: SWATCHES[(SWATCHES.indexOf(i.color) + 1) % SWATCHES.length] })} />
              <span className="ws-chip-name">{i.name}</span>
              {!i.hidden && built.latest[i.key] != null && <span className="ws-chip-val">{fmtNum(built.latest[i.key], 3)}</span>}
              <select className="ws-chip-place" value={i.place} title="Where it's drawn" onChange={(e) => patchInd(i.key, { place: e.target.value as Place })}>
                {(['price', 'overlay', 'pane'] as Place[]).map((p) => <option key={p} value={p}>{PLACE_LABEL[p]}</option>)}
              </select>
              <button className="ws-chip-btn" title={i.hidden ? 'Show' : 'Hide'} onClick={() => patchInd(i.key, { hidden: !i.hidden })}>{i.hidden ? '◌' : '◉'}</button>
              <button className="ws-chip-btn" title="Remove" onClick={() => setInds(inds.filter((x) => x.key !== i.key))}>✕</button>
            </div>
          ))}
        </div>
        <div className="ws-indbar-right">
          {timeX && (
            <select className={`ws-denom${chart.divideBy ? ' on' : ''}`} value={chart.divideBy ?? ''} title="Show the price lines in other units, e.g. S&P 500 ÷ M2"
              onChange={(e) => onPatch({ divideBy: e.target.value || undefined })}>
              {DENOMINATORS.filter((d) => d.value !== main?.src).map((d) => <option key={d.value} value={d.value}>{d.value ? d.label : 'Divide by…'}</option>)}
            </select>
          )}
          {timeX && <button className={`ws-tool sm${chart.recessions ? ' on' : ''}`} title="Shade US recessions (NBER)" onClick={() => onPatch({ recessions: !chart.recessions })}>Recessions</button>}
          {(chart.axisNames.length ? chart.axisNames : ['']).map((n, i) => (
            <button key={i} className={`ws-tool sm${chart.logY[i] ? ' on' : ''}`} title={`${n || 'Axis'}: logarithmic scale`}
              onClick={() => onPatch({ logY: (chart.logY.length ? chart.logY : [false]).map((b, j) => (j === i ? !b : b)) })}>
              {i === 0 ? 'Log' : `Log (${n.slice(0, 14) || 'right'})`}
            </button>
          ))}
          <button className="ws-tool sm" onClick={() => inst.current?.dispatchAction({ type: 'dataZoom', start: 0, end: 100 })}>Reset zoom</button>
        </div>
      </div>
      {chart.divideBy && chart.drawings.length > 0 && <div className="ws-note">Drawings stay at the values they were drawn at, so they don't follow the data when you change “Divide by”.</div>}
      <div className="ws-chart">
        <div ref={host} className="ws-host" />
        <DrawingLayer chart={ready} tick={tick} lines={built.drawLines} xType={chart.xType} xName={chart.xName} drawings={chart.drawings}
          onChange={onDrawings} tool={tool} onToolDone={() => setTool('cursor')} selected={selected} onSelect={setSelected} color={color} />
        {drawer && <IndicatorDrawer cls={cls} asset={asset} catalog={catalog} has={has} onDef={addDef} onSeries={addSeries} onClose={() => setDrawer(false)} />}
      </div>
    </div>
  )
}

function IndicatorDrawer({ cls, asset, catalog, has, onDef, onSeries, onClose }: {
  cls: AssetClass; asset: string | null; catalog: SeriesMeta[]; has: (k: string) => boolean
  onDef: (d: IndicatorDef) => void; onSeries: (m: SeriesMeta) => void; onClose: () => void
}) {
  const [q, setQ] = useState('')
  const ids = useMemo(() => new Set(catalog.map((c) => c.series_id)), [catalog])
  const avail = (d: IndicatorDef) => { const s = resolveSeries(d, asset); return d.calc ? true : !!s && (ids.size === 0 || ids.has(s)) }
  const suggested = LIBRARY.filter((d) => d.for.includes(cls) && (!d.only || (asset && d.only.includes(asset))) && avail(d))
  const groups = [...new Set(suggested.map((d) => d.group))]
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const match = (s: string) => words.every((w) => s.toLowerCase().includes(w))
  const libHits = words.length ? LIBRARY.filter((d) => avail(d) && match(`${d.name} ${d.group} ${d.why}`)) : []
  const libSeries = new Set(LIBRARY.map((d) => resolveSeries(d, asset)))
  const catHits = words.length ? catalog.filter((c) => !libSeries.has(c.series_id) && match(`${c.name} ${c.series_id} ${c.category} ${c.subcategory}`)).slice(0, 60) : []
  const card = (key: string, name: string, color: string, place: Place, sub: string, on: () => void) => (
    <button key={key} className={`ws-card${has(key) ? ' added' : ''}`} onClick={on} style={{ '--c': color } as React.CSSProperties}>
      <span className="ws-card-dot" />
      <span className="ws-card-body">
        <span className="ws-card-name">{name}<span className={`ws-badge ${place}`}>{place === 'price' ? 'PRICE' : place === 'overlay' ? 'OVERLAY' : 'PANE'}</span></span>
        <span className="ws-card-sub">{sub}</span>
      </span>
      <span className="ws-card-add">{has(key) ? '✓' : '+'}</span>
    </button>
  )
  return (
    <div className="ws-drawer" onPointerDown={(e) => e.stopPropagation()}>
      <div className="ws-drawer-head">
        <div>
          <div className="ws-drawer-title"><span className="ws-ind-glyph">✦</span> Indicators</div>
          <div className="ws-drawer-sub">Suggested for {CLASS_LABEL[cls]}{asset ? ` (${asset.toUpperCase()})` : ''}</div>
        </div>
        <button className="ws-drawer-x" onClick={onClose}>✕</button>
      </div>
      <input className="ws-drawer-search" autoFocus placeholder={`Search ${catalog.length || 300}+ series: M2, yields, MVRV…`} value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="ws-drawer-list">
        {!words.length && groups.map((g) => (
          <div key={g}>
            <div className="ws-drawer-group">{g}</div>
            {suggested.filter((d) => d.group === g).map((d) => card(keyOf(d, asset), d.name, d.color, d.place, d.why, () => onDef(d)))}
          </div>
        ))}
        {words.length > 0 && <>
          {libHits.length > 0 && <div className="ws-drawer-group">Indicators</div>}
          {libHits.map((d) => card(keyOf(d, asset), d.name, d.color, d.place, d.why, () => onDef(d)))}
          {catHits.length > 0 && <div className="ws-drawer-group">All data</div>}
          {catHits.map((c) => card(c.series_id, c.name, '#8b8d93', guessPlace(c, asset), `${c.category} · ${c.subcategory} · ${c.unit} · from ${c.first_date?.slice(0, 4) ?? '?'}`, () => onSeries(c)))}
          {!libHits.length && !catHits.length && <div className="ws-drawer-empty">Nothing matches “{q}”.</div>}
        </>}
      </div>
      <div className="ws-drawer-foot">Click to add or remove. Change where each one is drawn (price axis, own scale or a pane) from its chip above the chart.</div>
    </div>
  )
}
