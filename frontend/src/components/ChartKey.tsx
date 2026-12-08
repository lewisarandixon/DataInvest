import { define } from '../lib/glossary'
import { fmtDate, fmtNum } from '../lib/format'
import type { KeyInfo, SeriesInfo } from './chartContext'

function Item({ s, timeX }: { s: SeriesInfo; timeX: boolean }) {
  const def = define(s.name)
  return (
    <div className="key-item">
      <span className="key-swatch" style={{ background: s.color ?? 'linear-gradient(90deg,#1f6fe5,#3ddc84,#f5a524,#f0505a)' }} />
      <div className="key-body">
        <div className="key-name">
          {s.name}
          {s.last !== undefined && (
            <span className="key-val">{fmtNum(s.last, 3)}{s.lastT && timeX ? <span className="muted"> · {fmtDate(s.lastT)}</span> : null}</span>
          )}
        </div>
        {def && <div className="key-def">{def}</div>}
      </div>
    </div>
  )
}

/** The key for one chart: only the lines drawn on it (legend-hidden ones excluded), split by panel when stacked. */
export function ChartKey({ info }: { info: KeyInfo }) {
  if (!info.groups.length) {
    return <div className="chart-key">{info.series.map((s) => <Item key={s.name} s={s} timeX={info.timeX} />)}</div>
  }
  return (
    <div className="chart-key grouped">
      {info.groups.map((g, i) => {
        const items = info.series.filter((s) => (s.group ?? 0) === i)
        if (!items.length) return null
        return (
          <div key={i} className="key-group">
            <div className="key-group-title">Panel {i + 1}: {g}</div>
            <div className="key-group-items">{items.map((s) => <Item key={s.name} s={s} timeX={info.timeX} />)}</div>
          </div>
        )
      })}
    </div>
  )
}
