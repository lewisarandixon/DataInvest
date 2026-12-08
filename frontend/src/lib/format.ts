export function fmtNum(v: number | undefined | null, digits = 2): string {
  if (v === undefined || v === null || !Number.isFinite(v)) return '—'
  const a = Math.abs(v)
  if (a >= 1e12) return (v / 1e12).toFixed(2) + 'T'
  if (a >= 1e9) return (v / 1e9).toFixed(2) + 'B'
  if (a >= 1e6) return (v / 1e6).toFixed(2) + 'M'
  if (a >= 1e4) return (v / 1e3).toFixed(1) + 'K'
  if (a >= 100) return v.toFixed(0)
  if (a >= 1) return v.toFixed(digits)
  if (a === 0) return '0'
  return v.toPrecision(3)
}

export function fmtUsd(v: number | undefined | null): string {
  if (v === undefined || v === null || !Number.isFinite(v)) return '—'
  return '$' + fmtNum(v)
}

export function fmtDate(t: number): string {
  return new Date(t).toISOString().slice(0, 10)
}

export function fmtPct(v: number | undefined | null, digits = 1): string {
  if (v === undefined || v === null || !Number.isFinite(v)) return '—'
  return v.toFixed(digits) + '%'
}
