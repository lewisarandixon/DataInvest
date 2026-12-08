import { useEffect, useRef, useState } from 'react'

/**
 * "Lines ▾" menu at the top-left of a chart: tick the series to draw. Unticked series are removed from
 * the chart, the legend, the tooltip and the key.
 */
export function SeriesPicker({ names, isShown, onChange, defaults }: {
  names: string[]
  isShown: (n: string) => boolean
  onChange: (choice: Record<string, boolean>) => void
  defaults: (n: string) => boolean
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])
  const current = Object.fromEntries(names.map((n) => [n, isShown(n)]))
  const nOn = names.filter((n) => current[n]).length
  const all = (v: boolean) => onChange(Object.fromEntries(names.map((n) => [n, v])))
  return (
    <div className="series-picker" ref={ref}>
      <button className={`tool${open ? ' on' : ''}`} onClick={() => setOpen((o) => !o)} title="Choose which lines are drawn">
        Lines {nOn}/{names.length} ▾
      </button>
      {open && (
        <div className="sp-menu">
          <div className="ms-actions">
            <button onClick={() => all(true)}>All</button>
            <button onClick={() => all(false)}>None</button>
            <button onClick={() => onChange(Object.fromEntries(names.map((n) => [n, defaults(n)])))}>Default</button>
          </div>
          <div className="sp-list">
            {names.map((n) => (
              <label key={n} className="ms-item">
                <input type="checkbox" checked={current[n]} onChange={(e) => onChange({ ...current, [n]: e.target.checked })} />
                {n}
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
