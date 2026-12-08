import { useEffect, useRef, useState, type ReactNode } from 'react'

export interface Opt<T extends string = string> {
  value: T
  label: string
}

function Field({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <div className="field">
      {label && <span className="field-label">{label}</span>}
      {children}
    </div>
  )
}

/** Segmented toggle, e.g. "Price Scale: Linear | Logarithmic". */
export function Toggle<T extends string>({ label, value, options, onChange }: {
  label?: string; value: T; options: Opt<T>[]; onChange: (v: T) => void
}) {
  return (
    <Field label={label}>
      <div className="toggle">
        {options.map((o) => (
          <button key={o.value} className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)}>
            {o.label}
          </button>
        ))}
      </div>
    </Field>
  )
}

export function Select<T extends string>({ label, value, options, onChange, width }: {
  label?: string; value: T; options: Opt<T>[]; onChange: (v: T) => void; width?: number
}) {
  return (
    <Field label={label}>
      <select className="select" style={{ width }} value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </Field>
  )
}

/** Dropdown with checkboxes (e.g. pick the years that feed an average / std band). */
export function MultiSelect({ label, values, options, onChange, placeholder = 'Select', width = 180, presets, summary }: {
  label?: string; values: string[]; options: Opt[]; onChange: (v: string[]) => void; placeholder?: string; width?: number
  /** extra quick-pick buttons, e.g. { label: 'Midterms', values: [...] } */
  presets?: { label: string; values: string[] }[]
  /** custom button text (default: the selected labels) */
  summary?: string
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])
  const text = summary ?? (values.length ? options.filter((o) => values.includes(o.value)).map((o) => o.label).join(', ') : placeholder)
  return (
    <Field label={label}>
      <div className="multiselect" ref={ref} style={{ width }}>
        <button className="select ms-button" onClick={() => setOpen(!open)} title={text}>
          <span className="ms-text">{text}</span>
        </button>
        {open && (
          <div className="ms-menu">
            <div className="ms-actions">
              <button onClick={() => onChange(options.map((o) => o.value))}>All</button>
              <button onClick={() => onChange([])}>None</button>
              {presets?.map((p) => <button key={p.label} onClick={() => onChange(p.values)}>{p.label}</button>)}
            </div>
            {options.map((o) => (
              <label key={o.value} className="ms-item">
                <input
                  type="checkbox"
                  checked={values.includes(o.value)}
                  onChange={(e) => onChange(e.target.checked ? [...values, o.value] : values.filter((v) => v !== o.value))}
                />
                {o.label}
              </label>
            ))}
          </div>
        )}
      </div>
    </Field>
  )
}

export function NumberField({ label, value, onChange, step = 0.5, min, max, width = 90 }: {
  label?: string; value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number; width?: number
}) {
  return (
    <Field label={label}>
      <input className="select" type="number" style={{ width }} value={value} step={step} min={min} max={max}
        onChange={(e) => onChange(Number(e.target.value))} />
    </Field>
  )
}

export function DateField({ label, value, onChange }: { label?: string; value: string; onChange: (v: string) => void }) {
  return (
    <Field label={label}>
      <input className="select" type="date" value={value} onChange={(e) => onChange(e.target.value)} />
    </Field>
  )
}

/** Vertical weight slider like the ITC risk-dashboard component weights. */
export function WeightSlider({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <div className="wslider" title={`${label}: weight ${value.toFixed(2)}`}>
      <span className="wslider-label">{label}</span>
      <input type="range" min={0} max={1} step={0.05} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="wslider-val">{value.toFixed(2)}</span>
    </div>
  )
}

export const SCALE_OPTS: Opt<'linear' | 'log'>[] = [
  { value: 'linear', label: 'Linear' },
  { value: 'log', label: 'Logarithmic' },
]
