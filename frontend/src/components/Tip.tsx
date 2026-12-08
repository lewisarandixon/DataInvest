import type { ReactNode } from 'react'

/* Hover / keyboard-focus tooltip: plain-English explanation plus an optional formula line.
   Pure CSS (.tip in pages/tools.css), so it works inside tables and tiles without a portal. */
export function Tip({ text, formula, children, align = 'center' }: { text?: ReactNode; formula?: string; children: ReactNode; align?: 'center' | 'left' | 'right' }) {
  if (!text && !formula) return <>{children}</>
  return (
    <span className={`tip tip-${align}`} tabIndex={0}>
      {children}<span className="tip-i" aria-hidden>ⓘ</span>
      <span className="tip-pop" role="tooltip">
        {text && <span className="tip-text">{text}</span>}
        {formula && <span className="tip-formula">{formula}</span>}
      </span>
    </span>
  )
}
