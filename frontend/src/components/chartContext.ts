import { createContext, useContext } from 'react'
import type * as echarts from 'echarts'

export interface AxisOverride {
  scale?: 'auto' | 'linear' | 'log'
  min?: number | null
  max?: number | null
}

export interface ChartSettings {
  yAxes: Record<number, AxisOverride>
  /** visible x range in epoch ms (time axes) — undefined = full history */
  range?: { from?: number; to?: number }
  valueLabels: boolean
  grid: boolean
  crosshair: boolean
}

export const DEFAULT_SETTINGS: ChartSettings = { yAxes: {}, valueLabels: true, grid: true, crosshair: true }

export interface AxisInfo { index: number; name: string; log: boolean; hidden: boolean }
export interface SeriesInfo { name: string; color?: string; last?: number; lastT?: number; axisName?: string; group?: number }
/** Key for one chart: its series, plus panel names when the chart has several stacked panels. */
export interface KeyInfo { series: SeriesInfo[]; groups: string[]; timeX: boolean }

export interface ChartCtx {
  settings: ChartSettings
  setAxisInfo: (axes: AxisInfo[], xType: string, xExtent?: [number, number]) => void
  /** whether each chart shows its own key underneath it */
  showKey: boolean
  chartRef: { current: echarts.ECharts | null }
}

export const ChartContext = createContext<ChartCtx | null>(null)
export const useChartCtx = () => useContext(ChartContext)
