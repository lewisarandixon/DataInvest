import { Link } from 'react-router-dom'
import type { Explainer } from '../charts/explainers'

/** "What it is / How it's built / Formula / How to read it / Caveats / Related" block under a chart. */
export function ExplainerPanel({ ex, titleOf }: { ex: Explainer; titleOf: (id: string) => string | undefined }) {
  const related = (ex.related ?? []).map((id) => ({ id, title: titleOf(id) })).filter((r) => r.title)
  return (
    <div className="card explainer-card">
      <div className="explainer">
        <section>
          <h3>What it is</h3>
          <p>{ex.what}</p>
        </section>
        <section>
          <h3>How it's built</h3>
          {typeof ex.how === 'string' ? <p>{ex.how}</p> : ex.how}
        </section>
        {ex.formula && (
          <section className="wide">
            <h3>Formula</h3>
            <pre className="formula">{ex.formula}</pre>
          </section>
        )}
        <section className={ex.caveats?.length ? '' : 'wide'}>
          <h3>How to read it</h3>
          <ul className="read">{ex.read.map((r, i) => <li key={i}>{r}</li>)}</ul>
        </section>
        {!!ex.caveats?.length && (
          <section>
            <h3>Caveats</h3>
            <ul>{ex.caveats.map((c, i) => <li key={i}>{c}</li>)}</ul>
          </section>
        )}
        {related.length > 0 && (
          <section className="wide">
            <h3>Related charts</h3>
            <div className="related">{related.map((r) => <Link key={r.id} to={`/charts/${r.id}`}>{r.title}</Link>)}</div>
          </section>
        )}
      </div>
    </div>
  )
}
