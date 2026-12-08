import { useEffect, useMemo, useRef, useState } from 'react'
import { useCatalog } from '../lib/useCatalog'

/**
 * "+ Compare" button: overlay any stored series (price, on-chain, macro, risk...) on a chart.
 * Selected series show as removable chips.
 */
export function ComparePicker({ value, onChange, max = 3, label = 'Compare with' }: {
  value: string[]; onChange: (v: string[]) => void; max?: number; label?: string
}) {
  const catalog = useCatalog()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])
  const nameOf = (id: string) => catalog.find((m) => m.series_id === id)?.name ?? id
  const matches = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    return catalog
      .filter((m) => !value.includes(m.series_id) && m.n_obs > 10)
      .filter((m) => words.every((w) => `${m.name} ${m.series_id} ${m.category} ${m.subcategory}`.toLowerCase().includes(w)))
      .slice(0, 80)
  }, [catalog, q, value])

  return (
    <div className="field compare" ref={ref}>
      <span className="field-label">{label}</span>
      <div className="compare-row">
        {value.map((id) => (
          <span key={id} className="chip" title={id}>
            {nameOf(id)}
            <button onClick={() => onChange(value.filter((v) => v !== id))} title="Remove">×</button>
          </span>
        ))}
        {value.length < max && (
          <button className="btn ghost sm compare-add" onClick={() => setOpen((o) => !o)}>+ Add metric</button>
        )}
      </div>
      {open && (
        <div className="compare-pop">
          <input autoFocus className="select" placeholder="Search any series, e.g. 'gold', 'unemployment', 'mvrv'…"
            value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="compare-list">
            {matches.map((m) => (
              <button key={m.series_id} className="compare-item" onClick={() => { onChange([...value, m.series_id]); setOpen(false); setQ('') }}>
                <span>{m.name}</span>
                <span className="muted">{m.category} · {m.subcategory}{m.unit ? ` · ${m.unit}` : ''}</span>
              </button>
            ))}
            {!matches.length && <div className="muted" style={{ padding: 8 }}>No matching series.</div>}
          </div>
        </div>
      )}
    </div>
  )
}
