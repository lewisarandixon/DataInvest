// Cowen (May 2026) quantile regression, evaluated client-side for quick lookups.
const GENESIS = Date.UTC(2009, 0, 1)
const X0 = 7.9914
const PAPER: Record<number, [number, number, number]> = {
  0.01: [2.837, 2.578, -0.024],
  0.5: [3.214, 2.482, -0.113],
  0.99: [4.028, 1.904, -0.326],
}

export const regression = {
  paper(q: 0.01 | 0.5 | 0.99, t: number): number {
    const [c, a, b] = PAPER[q]
    const x = Math.log((t - GENESIS) / 86_400_000) - X0
    return 10 ** (c + a * x + b * x * x)
  },
}
