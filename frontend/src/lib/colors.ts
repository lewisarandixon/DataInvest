// Palette tuned for a black background, modelled on the ITC look (blue price, red metric).
export const C = {
  bg: '#000000',
  panel: '#0a0a0b',
  border: '#1f2023',
  grid: '#1a1b1e',
  text: '#e8e8ea',
  muted: '#8b8d93',
  blue: '#3b8eea',
  red: '#f0505a',
  green: '#3ddc84',
  orange: '#f5a524',
  yellow: '#e6d74a',
  purple: '#a77bf3',
  cyan: '#36c5d6',
  white: '#f4f4f5',
}

export const SERIES_COLORS = [C.red, C.green, C.orange, C.purple, C.cyan, C.yellow, '#ff7ab6', '#9fd356', '#7aa2ff', '#c0c0c0']

/** 10 risk bands 0.0-0.1 ... 0.9-1.0, blue (low) -> red (high), like the ITC colour-coded charts. */
export const RISK_BANDS = [
  '#1f3cff', '#1f7bff', '#16b4f0', '#1fd6c5', '#3ee08f',
  '#a6e83c', '#f2e33a', '#ffad2e', '#ff6a2b', '#e8243a',
]

export function riskColor(r: number): string {
  const i = Math.min(9, Math.max(0, Math.floor(r * 10)))
  return RISK_BANDS[i]
}

export function riskLabel(r: number): string {
  if (r < 0.2) return 'Very Low'
  if (r < 0.4) return 'Low'
  if (r < 0.6) return 'Moderate'
  if (r < 0.8) return 'Elevated'
  return 'High'
}

/** n clearly different colours (evenly spaced hues, alternating lightness), skipping red so it can mark "current". */
export function distinctColors(n: number): string[] {
  const out: string[] = []
  for (let i = 0; i < n; i++) {
    const hue = 25 + (i * 270) / Math.max(n, 1) // 25°..295°: keeps clear of red/pink (current)
    const light = i % 2 ? 68 : 56
    out.push(`hsl(${Math.round(hue)}, 70%, ${light}%)`)
  }
  return out
}
