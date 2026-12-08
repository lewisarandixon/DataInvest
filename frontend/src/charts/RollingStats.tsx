import { useMemo, useState } from 'react'
import { Select } from '../components/controls'
import { ASSET_OPTS, assetLabel, isCrypto } from '../lib/assets'
import { C } from '../lib/colors'
import { fmtDate } from '../lib/format'
import { drawdownPct, last, rollingVol, runningRoi } from '../lib/series'
import { StackedChart, type StackedConfig } from './StackedChart'

const ROI_WINDOWS = [
  { value: '30', label: '30 days' }, { value: '90', label: '90 days' }, { value: '180', label: '180 days' },
  { value: '365', label: '1 year' }, { value: '730', label: '2 years' }, { value: '1460', label: '4 years' },
]
const VOL_WINDOWS = [
  { value: '30', label: '30 days' }, { value: '90', label: '90 days' }, { value: '180', label: '180 days' }, { value: '365', label: '1 year' },
]
const winLabel = (opts: { value: string; label: string }[], v: string) => opts.find((o) => o.value === v)?.label ?? `${v} days`

/** ITC's asset "Metrics" tab: running ROI, drawdown from ATH and volatility for any asset, on one shared time axis. */
export function RollingStats({ defaultAsset = 'btc' }: { defaultAsset?: string }) {
  const [asset, setAsset] = useState(defaultAsset)
  const [roiWin, setRoiWin] = useState('365')
  const [volWin, setVolWin] = useState('180')

  const cfg = useMemo((): StackedConfig => {
    const id = `${asset}.price`
    const perYear = isCrypto(asset) ? 365 : 252
    const roiDays = Number(roiWin)
    const volDays = Number(volWin)
    const roiName = `${winLabel(ROI_WINDOWS, roiWin)} running ROI`
    const volName = `${winLabel(VOL_WINDOWS, volWin)} volatility (annualised)`
    return {
      title: `${assetLabel(asset)} — Running ROI, Drawdown & Volatility`,
      height: 800,
      panels: [
        { lines: [{ id, name: `${assetLabel(asset)} price`, color: C.blue }], axis: { name: 'Price (log)', log: true }, weight: 1.1 },
        { lines: [{ id, name: roiName, color: C.orange, transform: (p) => runningRoi(p, roiDays) }],
          axis: { name: `ROI (× price ${roiDays}d earlier)`, log: true }, hLines: [1] },
        { lines: [{ id, name: 'Drawdown from all-time high (%)', color: C.red, area: true, transform: drawdownPct }],
          axis: { name: 'Drawdown %', max: 0 }, hLines: [-50] },
        { lines: [{ id, name: volName, color: C.purple, transform: (p) => rollingVol(p, volDays, perYear) }],
          axis: { name: 'Volatility % (ann.)' } },
      ],
      summary: (d) => {
        const p = d[id]
        if (!p?.length) return undefined
        const roi = last(runningRoi(p, roiDays))
        const dd = last(drawdownPct(p))
        const vol = last(rollingVol(p, volDays, perYear))
        const parts = [
          roi && `${winLabel(ROI_WINDOWS, roiWin)} ROI ${roi[1].toFixed(3)}× (${((roi[1] - 1) * 100).toFixed(1)}%)`,
          dd && `${dd[1].toFixed(1)}% from ATH`,
          vol && `${volDays}D volatility ${vol[1].toFixed(0)}%`,
        ].filter(Boolean)
        return `${parts.join(' · ')} (${fmtDate(p[p.length - 1][0])})`
      },
      description: <>
        <p><b>Running ROI</b> (ITC's definition): each day's price divided by the price a fixed number of calendar days earlier, so 1.83 = +83% and 0.6 = −40% over the window. The dashed line at 1 is break-even.</p>
        <p><b>Drawdown</b>: how far price sits below its highest close so far. <b>Volatility</b>: standard deviation of daily log returns over the window, annualised with √365 for crypto (trades every day) and √252 for markets that trade on weekdays.</p>
      </>,
      usage: 'Cowen reads the 1-year running ROI for diminishing returns: each cycle\'s peak in BTC\'s running ROI has been lower than the last, and readings below 1 have marked bear markets. Drawdowns put a correction in historical context (BTC\'s last three bear markets bottomed 77–85% below the high, and 2011\'s 93% below); volatility tends to compress before large moves.',
    }
  }, [asset, roiWin, volWin])

  return (
    <StackedChart key={asset} cfg={cfg} controls={<>
      <Select label="Asset" value={asset} options={ASSET_OPTS} onChange={setAsset} width={200} />
      <Select label="ROI window" value={roiWin} options={ROI_WINDOWS} onChange={setRoiWin} width={120} />
      <Select label="Volatility window" value={volWin} options={VOL_WINDOWS} onChange={setVolWin} width={120} />
    </>} />
  )
}
