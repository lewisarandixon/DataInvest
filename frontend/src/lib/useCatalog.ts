import { useEffect, useState } from 'react'
import { getCatalog, type SeriesMeta } from '../api'

let cached: Promise<SeriesMeta[]> | null = null

/** Every stored series (raw + derived), fetched once per session. */
export function useCatalog(): SeriesMeta[] {
  const [list, setList] = useState<SeriesMeta[]>([])
  useEffect(() => {
    cached ??= getCatalog().catch(() => { cached = null; return [] })
    let alive = true
    cached.then((l) => alive && setList(l))
    return () => { alive = false }
  }, [])
  return list
}
