import { useEffect, useState, useSyncExternalStore } from 'react'
import { getDataVersion, getSeries, subscribeData, type Series } from '../api'

/** Current data version; components re-render (and refetch) when the server finishes a refresh. */
export const useDataVersion = () => useSyncExternalStore(subscribeData, getDataVersion)

/** Load a set of series by id. Returns null until first loaded; on a data refresh the old data stays
 *  on screen until the new data arrives (no flicker). */
export function useSeries(ids: string[]) {
  const key = ids.join(',')
  const version = useDataVersion()
  const [state, setState] = useState<{ key: string; data: Record<string, Series> | null; error: string | null }>(
    { key: '', data: null, error: null })
  useEffect(() => {
    let alive = true
    if (!key) return
    getSeries(key.split(','))
      .then((d) => alive && setState({ key, data: d, error: null }))
      .catch((e) => alive && setState({ key, data: null, error: String(e) }))
    return () => { alive = false }
  }, [key, version])
  const data = state.key === key ? state.data : null
  const error = state.key === key ? state.error : null
  return { data, error, loading: !data && !error }
}
