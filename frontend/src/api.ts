// Thin client for the FastAPI backend, with an in-memory cache per series id.

export type Point = [number, number] // [epoch ms (UTC), value]

export interface SeriesMeta {
  series_id: string
  name: string
  category: string
  subcategory: string
  unit: string
  freq: string
  source: string
  description: string
  extra: Record<string, unknown>
  first_date: string
  last_date: string
  n_obs: number
  updated_at: string
}

export interface Series {
  id: string
  meta: SeriesMeta | null
  data: Point[]
}

const cache = new Map<string, Promise<Series>>()

const toPoints = (raw: [string, number | null][]): Point[] =>
  raw.filter((r) => r[1] !== null).map(([d, v]) => [Date.parse(d), v as number])

async function fetchBatch(ids: string[]): Promise<Record<string, Series>> {
  const res = await fetch(`/api/series?ids=${encodeURIComponent(ids.join(','))}`)
  if (!res.ok) throw new Error(`API ${res.status}`)
  const json = (await res.json()) as Record<string, { meta: SeriesMeta | null; data: [string, number | null][] }>
  const out: Record<string, Series> = {}
  for (const id of ids) {
    const r = json[id]
    out[id] = { id, meta: r?.meta ?? null, data: r ? toPoints(r.data) : [] }
  }
  return out
}

export function getSeries(ids: string[]): Promise<Record<string, Series>> {
  const missing = ids.filter((id) => !cache.has(id))
  if (missing.length) {
    const batch = fetchBatch(missing)
    for (const id of missing) cache.set(id, batch.then((b) => b[id]))
    batch.catch(() => missing.forEach((id) => cache.delete(id)))
  }
  return Promise.all(ids.map((id) => cache.get(id)!)).then((list) =>
    Object.fromEntries(list.map((s) => [s.id, s])),
  )
}

export async function getRatio(num: string, den: string): Promise<Point[]> {
  const res = await fetch(`/api/ratio?num=${encodeURIComponent(num)}&den=${encodeURIComponent(den)}`)
  if (!res.ok) throw new Error(`API ${res.status}`)
  const json = (await res.json()) as { data: [string, number | null][] }
  return toPoints(json.data)
}

export async function getCatalog(): Promise<SeriesMeta[]> {
  const res = await fetch('/api/catalog')
  return res.json()
}

export interface Status {
  series: number
  updated_at: string
  last_full: string | null
  last_live: string | null
  sources: { source: string; series: number; latest_date: string; updated_at: string }[]
  failures: { source: string; message: string; at: string }[]
  refresh: {
    running: boolean; kind: 'full' | 'live' | null; last: string | null; message: string
    auto: boolean; live_minutes: number; full_hours: number; next_live: string | null; next_full: string | null
  }
}

export async function getStatus(): Promise<Status> {
  return (await fetch('/api/status')).json()
}

export async function triggerRefresh(kind: 'full' | 'live' = 'full'): Promise<void> {
  await fetch(`/api/refresh?kind=${kind}`, { method: 'POST' })
}

export function clearCache() {
  cache.clear()
}

// ---- data version: bumped when the server finishes a refresh so open charts reload in place ----
let dataVersion = 0
const listeners = new Set<() => void>()
export const subscribeData = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb) } }
export const getDataVersion = () => dataVersion
export function bumpData() {
  cache.clear()
  dataVersion += 1
  listeners.forEach((l) => l())
}

// ---- alerts ----
export interface Alert {
  id: number; series_id: string; series_name: string; op: 'above' | 'below'; threshold: number; label: string
  created_at: string; active: number; last_value: number | null; last_date: string | null
  triggered: number; triggered_at: string | null; seen: number
}
export async function getAlerts(): Promise<Alert[]> {
  return (await fetch('/api/alerts')).json()
}
export async function addAlert(a: { series_id: string; op: 'above' | 'below'; threshold: number; label?: string }) {
  const r = await fetch('/api/alerts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(a) })
  if (!r.ok) throw new Error((await r.json()).detail ?? `API ${r.status}`)
}
export async function deleteAlert(id: number) {
  await fetch(`/api/alerts/${id}`, { method: 'DELETE' })
}
export async function markAlertsSeen() {
  await fetch('/api/alerts/seen', { method: 'POST' })
}

// ----- settings (API keys) -----
export interface SecretState { set: boolean; hint: string; from_env: boolean }
export interface Settings { youtube_api_key: SecretState; fred_api_key: SecretState; sec_user_agent: SecretState; youtube_channels: string[] }

export async function getSettings(): Promise<Settings> {
  return (await fetch('/api/settings')).json()
}
export async function saveSettings(s: { youtube_api_key?: string; fred_api_key?: string; sec_user_agent?: string; youtube_channels?: string[] }): Promise<Settings> {
  const res = await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(s) })
  const json = await res.json()
  if (!res.ok) throw new Error(json.detail ?? `HTTP ${res.status}`)
  return json
}
