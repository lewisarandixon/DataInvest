import { useMemo, useState } from 'react'
import { ChartCard } from '../components/ChartCard'
import { SCALE_OPTS, Toggle } from '../components/controls'
import { EChart } from '../components/EChart'
import { bandSeries, buildTimeOption, usdFmt } from '../lib/chartKit'
import { C } from '../lib/colors'
import { fmtDate, fmtUsd } from '../lib/format'
import { last, valueAt } from '../lib/series'
import { useSeries } from '../lib/useSeries'

const FIT_Q = ['01', '10', '25', '50', '75', '95', '99']
const FIT_COLORS: Record<string, string> = {
  '01': '#1f7bff', '10': '#16b4f0', '25': '#3ee08f', '50': '#f2e33a', '75': '#ffad2e', '95': '#ff6a2b', '99': '#e8243a',
}

export function QuantileFan() {
  const [model, setModel] = useState<'paper' | 'fit'>('paper')
  const [scale, setScale] = useState<'linear' | 'log'>('log')
  const qs = model === 'paper' ? ['01', '50', '99'] : FIT_Q
  const ids = ['btc.price', ...qs.map((q) => `btc.quantile.${model}.q${q}`)]
  const { data, error, loading } = useSeries(ids)

  const option = useMemo(() => {
    if (!data) return null
    const q = (k: string) => data[`btc.quantile.${model}.q${k}`]?.data ?? []
    const lo = q('01')
    const hi = q('99')
    // "Golden pocket": zone below the 1st percentile sized by past intraday breaches (deepest -34.6%).
    const pocketLo = lo.map(([t, v]) => [t, v * (1 - 0.346)] as [number, number])
    return buildTimeOption({
      lines: [
        { name: 'BTC Price', data: data['btc.price'].data, color: C.white, width: 1.3, z: 5 },
        ...qs.map((k) => ({ name: `${Number(k)}% quantile`, data: q(k), color: FIT_COLORS[k], width: k === '50' ? 1.6 : 1.1, dashed: k !== '50' })),
      ],
      axes: [{ name: 'Price ($)', log: scale === 'log', format: usdFmt }],
      extraSeries: [
        bandSeries('1–99% band', lo, hi, '#3b8eea', 0, 0.06),
        bandSeries('Golden pocket', pocketLo, lo, '#f5a524', 0, 0.10),
      ],
    })
  }, [data, model, qs, scale])

  const lp = data ? last(data['btc.price'].data) : undefined
  const at = (k: string) => (data && lp ? valueAt(data[`btc.quantile.${model}.q${k}`]?.data ?? [], lp[0]) : undefined)
  return (
    <ChartCard
      title="Asymmetric Quantile Regression Fan"
      subtitle={lp ? `${fmtDate(lp[0])}: price ${fmtUsd(lp[1])} · 1%: ${fmtUsd(at('01'))} · 50%: ${fmtUsd(at('50'))} · 99%: ${fmtUsd(at('99'))}` : undefined}
      loading={loading}
      error={error}
      controls={<>
        <Toggle label="Model" value={model} options={[{ value: 'paper', label: "Cowen paper (1/50/99)" }, { value: 'fit', label: 'Refit (7 quantiles)' }]} onChange={setModel} />
        <Toggle label="Price Scale" value={scale} options={SCALE_OPTS} onChange={setScale} />
      </>}
      description={<>
        <p>Cowen's May 2026 working paper models Bitcoin's price quantiles as <code>Q(log₁₀P) = c + a·x + b·x²</code> with <code>x = ln(days since 2009-01-01) − 7.9914</code>. The curvature is strongly asymmetric: the upper quantiles flatten much faster than the lower ones (b = −0.326 vs −0.024), i.e. the ceiling compresses faster than the floor — his formalisation of diminishing returns.</p>
        <p><b>Cowen paper</b> uses his published coefficients (they reproduce his memo levels exactly: 1% ≈ $72.1K, median ≈ $127.1K, 99% ≈ $213K on 30 Oct 2026). <b>Refit</b> re-estimates an unconstrained quadratic quantile regression for seven quantiles on all daily closes, so it updates as new data arrives. Lines extend four years forward.</p>
      </>}
      usage="Breaks below the 1% line have historically been brief and marked generational lows. The orange 'golden pocket' spans down to the deepest historical breach below the 1% line (−34.6%, 2010); Cowen sizes it from past breaches (FTX −7.35%, COVID −17.4%, 2015 −22.6%)."
    >
      {option && <EChart option={option} />}
    </ChartCard>
  )
}
