import { useEffect, useRef, useState } from 'react'

export interface PickItem {
  value: string
  label: string
  /** the live / in-progress path (highlighted; always kept on the chart by quick picks) */
  current?: boolean
  /** can't feed the average (e.g. a partial current year) */
  noAvg?: boolean
}

type Target = 'both' | 'lines' | 'avg'

/** Checkbox for a whole column: ticked when all are on, dash when some are. */
function ColumnCheck({ on, total, onChange, title }: { on: number; total: number; onChange: (all: boolean) => void; title: string }) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => { if (ref.current) ref.current.indeterminate = on > 0 && on < total }, [on, total])
  return <input ref={ref} type="checkbox" title={title} checked={total > 0 && on === total} onChange={(e) => onChange(e.target.checked)} />
}

/**
 * One dropdown for paths-plus-average charts (YTD ROI, ROI after events) with independent columns:
 * Line = drawn on the chart; Avg = feeds the average (and σ band); σ = optional separate set for the band.
 * Hiding a line never changes the average, and taking one out of the average never hides it.
 */
export function LinePicker({ label = 'Lines & average', items, shown, avg, sd, onShown, onAvg, onSd, sdOn, presets, noun, width = 230 }: {
  label?: string
  items: PickItem[]
  shown: string[]
  avg: string[]
  /** null = σ band uses the average's selection */
  sd: string[] | null
  onShown: (v: string[]) => void
  onAvg: (v: string[]) => void
  onSd: (v: string[] | null) => void
  /** σ band switched on (shows the "own selection" option) */
  sdOn: boolean
  presets?: { label: string; values: string[] }[]
  /** plural noun for the summary, e.g. "years" */
  noun: string
  width?: number
}) {
  const [open, setOpen] = useState(false)
  const [target, setTarget] = useState<Target>('both')
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])

  const avgable = items.filter((i) => !i.noAvg).map((i) => i.value)
  const currents = items.filter((i) => i.current).map((i) => i.value)
  const order = (vs: string[]) => items.map((i) => i.value).filter((v) => vs.includes(v))
  const toggle = (list: string[], v: string, on: boolean) => order(on ? [...list, v] : list.filter((x) => x !== v))
  const sepSd = sdOn && sd !== null
  const nShown = shown.filter((v) => items.some((i) => i.value === v)).length
  const nAvg = avg.filter((v) => avgable.includes(v)).length

  const applyPreset = (values: string[]) => {
    // Quick picks keep the live path on the chart but never put it in the average.
    if (target !== 'avg') onShown(order([...new Set([...values, ...currents])]))
    if (target !== 'lines') onAvg(order(values.filter((v) => avgable.includes(v) && !currents.includes(v))))
  }

  return (
    <div className="field">
      <span className="field-label">{label}</span>
      <div className="multiselect" ref={ref} style={{ width }}>
        <button className="select ms-button" onClick={() => setOpen(!open)}>
          <span className="ms-text">{nShown} shown · {nAvg ? `${nAvg} in average` : 'no average'}</span>
        </button>
        {open && (
          <div className="ms-menu lp-menu">
            {presets && presets.length > 0 && (
              <div className="lp-presets">
                <div className="lp-row-head">
                  <span>Quick pick</span>
                  <div className="lp-target">
                    {(['both', 'lines', 'avg'] as Target[]).map((t) => (
                      <button key={t} className={t === target ? 'on' : ''} onClick={() => setTarget(t)}>{t === 'both' ? 'Both' : t === 'lines' ? 'Lines' : 'Average'}</button>
                    ))}
                  </div>
                </div>
                <div className="ms-actions">{presets.map((p) => <button key={p.label} onClick={() => applyPreset(p.values)}>{p.label}</button>)}</div>
              </div>
            )}
            {currents.length > 0 && (
              <div className="lp-quick">
                <button className="btn ghost sm" title="Hide every past line; the average and σ band stay as they are"
                  onClick={() => onShown(currents)}>Show only the current line</button>
                <button className="btn ghost sm" onClick={() => onShown(items.map((i) => i.value))}>Show all lines</button>
              </div>
            )}
            <table className="lp-table">
              <thead>
                <tr>
                  <th>{noun[0].toUpperCase() + noun.slice(1)}</th>
                  <th title="Draw this line on the chart">Line</th>
                  <th title="Include in the average">Avg</th>
                  {sepSd && <th title="Include in the σ band">σ</th>}
                </tr>
                <tr className="lp-all">
                  <td>All / none</td>
                  <td><ColumnCheck title="Show all / none" on={nShown} total={items.length} onChange={(a) => onShown(a ? items.map((i) => i.value) : [])} /></td>
                  <td><ColumnCheck title="Average all / none" on={nAvg} total={avgable.length}
                    onChange={(a) => onAvg(a ? avgable.filter((v) => !currents.includes(v)) : [])} /></td>
                  {sepSd && <td><ColumnCheck title="σ from all / none" on={sd!.filter((v) => avgable.includes(v)).length} total={avgable.length}
                    onChange={(a) => onSd(a ? avgable.filter((v) => !currents.includes(v)) : [])} /></td>}
                </tr>
              </thead>
              <tbody>
                {items.map((it) => {
                  const s = shown.includes(it.value)
                  return (
                    <tr key={it.value} className={s ? '' : 'lp-off'}>
                      <td>{it.label}{it.current && <span className="lp-cur"> current</span>}</td>
                      <td><input type="checkbox" checked={s} onChange={(e) => onShown(toggle(shown, it.value, e.target.checked))} /></td>
                      <td><input type="checkbox" disabled={it.noAvg} title={it.noAvg ? 'Incomplete, so left out of the average' : undefined}
                        checked={!it.noAvg && avg.includes(it.value)} onChange={(e) => onAvg(toggle(avg, it.value, e.target.checked))} /></td>
                      {sepSd && <td><input type="checkbox" disabled={it.noAvg} checked={!it.noAvg && sd!.includes(it.value)}
                        onChange={(e) => onSd(toggle(sd!, it.value, e.target.checked))} /></td>}
                    </tr>
                  )
                })}
              </tbody>
            </table>
            <div className="lp-foot">
              {sdOn && (
                <label className="ms-item">
                  <input type="checkbox" checked={sepSd} onChange={(e) => onSd(e.target.checked ? [...avg] : null)} />
                  σ band uses its own selection
                </label>
              )}
              <div className="lp-hint">Line and Avg are independent: hide a line and it stays in the average; untick Avg and the line stays drawn (dotted).</div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

/** Short list of averaged members for a series name: all of them when few, else the count plus the few left out
 *  of `pool` (everything that could have been averaged), else the count and range. */
export function memberText(labels: string[], noun: string, pool?: string[]): string {
  if (labels.length <= 6) return labels.join(', ')
  const missing = pool ? pool.filter((v) => !labels.includes(v)) : []
  if (pool && missing.length <= 3) return missing.length ? `${labels.length} ${noun}, all but ${missing.join(', ')}` : `all ${labels.length} ${noun}`
  return `${labels.length} ${noun} (${labels[0]}–${labels[labels.length - 1]})`
}
