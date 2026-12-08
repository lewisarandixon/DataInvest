import { createContext } from 'react'

/** True when the chart page renders a full explainer below the chart, so ChartCard folds its own short notes away. */
export const HasExplainer = createContext(false)
