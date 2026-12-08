import { useMemo } from 'react'
import { RISK_BANDS, riskLabel } from '../lib/colors'
import { EChart } from './EChart'

export function Gauge({ value, title, sub }: { value: number | undefined; title: string; sub?: string }) {
  const option = useMemo(() => ({
    series: [{
      type: 'gauge',
      startAngle: 200,
      endAngle: -20,
      min: 0,
      max: 1,
      splitNumber: 5,
      radius: '95%',
      center: ['50%', '62%'],
      axisLine: { lineStyle: { width: 12, color: RISK_BANDS.map((c, i) => [(i + 1) / 10, c]) } },
      pointer: { width: 3, length: '62%', itemStyle: { color: '#e8e8ea' } },
      anchor: { show: true, size: 8, itemStyle: { color: '#e8e8ea' } },
      axisTick: { show: false },
      splitLine: { length: 6, lineStyle: { color: '#000', width: 2 } },
      axisLabel: { color: '#8b8d93', fontSize: 10, distance: 16, formatter: (v: number) => v.toFixed(1) },
      title: { show: false },
      detail: { valueAnimation: false, offsetCenter: [0, '42%'], fontSize: 22, fontWeight: 600, color: '#e8e8ea', formatter: (v: number) => v.toFixed(3) },
      data: [{ value: value ?? 0 }],
    }],
  }), [value])
  return (
    <div className="gauge">
      <div className="gauge-title">{title}</div>
      <EChart option={option} height={170} />
      <div className="gauge-label">{value !== undefined ? riskLabel(value) : '—'}</div>
      {sub && <div className="gauge-sub">{sub}</div>}
    </div>
  )
}
