import { useEffect, useState } from 'react'
import { getSettings, saveSettings, type SecretState, type Settings } from '../api'

function KeyRow({ label, state, help, onSave }: {
  label: string; state: SecretState; help: React.ReactNode; onSave: (v: string) => Promise<void>
}) {
  const [val, setVal] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const save = async (v: string) => {
    setBusy(true); setMsg(null)
    try { await onSave(v); setVal(''); setMsg({ ok: true, text: v ? 'Saved and verified.' : 'Removed.' }) }
    catch (e) { setMsg({ ok: false, text: String((e as Error).message) }) }
    finally { setBusy(false) }
  }
  return (
    <div className="key-row">
      <div className="key-row-head">
        <b>{label}</b>
        <span className={state.set ? 'up' : 'muted'}>{state.set ? `Set ${state.hint}${state.from_env ? ' (from environment variable)' : ''}` : 'Not set'}</span>
      </div>
      <div className="muted small">{help}</div>
      <div className="key-row-form">
        <input className="select" type="password" placeholder={state.set ? 'Paste a new key to replace' : 'Paste key'} value={val}
          onChange={(e) => setVal(e.target.value)} style={{ width: 340 }} />
        <button className="btn sm" disabled={busy || !val.trim()} onClick={() => save(val.trim())}>{busy ? 'Checking…' : 'Save'}</button>
        {state.set && !state.from_env && <button className="btn ghost sm" disabled={busy} onClick={() => save('')}>Remove</button>}
        {msg && <span className={msg.ok ? 'up small' : 'down small'}>{msg.text}</span>}
      </div>
    </div>
  )
}

/** Optional API keys, stored locally in data/settings.json (never sent anywhere except the provider). */
export function ApiKeysPanel() {
  const [s, setS] = useState<Settings | null>(null)
  const [channels, setChannels] = useState('')
  const [chMsg, setChMsg] = useState('')
  useEffect(() => { getSettings().then((x) => { setS(x); setChannels(x.youtube_channels.join(', ')) }) }, [])
  if (!s) return null
  return (
    <div className="panel">
      <h2>Optional API keys</h2>
      <p className="muted small">Everything works without keys. Keys are stored only on this computer (data/settings.json).</p>
      <KeyRow label="YouTube Data API v3" state={s.youtube_api_key}
        help={<>Free. Turns on the YouTube part of the Influencer Attention Index: daily subscriber and view totals for the channels below. YouTube has no history API, so data builds up from the day you add the key, and it joins the index after 90 days. To get a key: <a href="https://console.cloud.google.com/apis/library/youtube.googleapis.com" target="_blank" rel="noreferrer">Google Cloud console</a> → enable "YouTube Data API v3" → Credentials → Create API key. Daily use is about 15 of the 10,000 free units.</>}
        onSave={async (v) => setS(await saveSettings({ youtube_api_key: v }))} />
      <div className="key-row">
        <div className="key-row-head"><b>YouTube channels tracked</b></div>
        <div className="muted small">Comma-separated @handles (or channel IDs starting UC…).</div>
        <div className="key-row-form">
          <textarea className="select" rows={2} style={{ width: 560, height: 'auto' }} value={channels} onChange={(e) => setChannels(e.target.value)} />
          <button className="btn sm" onClick={async () => {
            const x = await saveSettings({ youtube_channels: channels.split(/[,\n]/).map((c) => c.trim()).filter(Boolean) })
            setS(x); setChMsg('Saved.')
          }}>Save</button>
          {chMsg && <span className="up small">{chMsg}</span>}
        </div>
      </div>
      <KeyRow label="FRED API key" state={s.fred_api_key}
        help={<>Free from <a href="https://fred.stlouisfed.org/docs/api/api_key.html" target="_blank" rel="noreferrer">fred.stlouisfed.org</a>. Same data; the official API is more reliable than the public CSV export.</>}
        onSave={async (v) => setS(await saveSettings({ fred_api_key: v }))} />
      <KeyRow label="SEC EDGAR contact (for the MSTR module)" state={s.sec_user_agent}
        help={<>Optional. The SEC asks automated tools to say who they are, e.g. <code>Your Name your@email.com</code>. It is sent only to sec.gov, as the User-Agent header, when you run the MSTR input update. With it, the update reads Strategy's weekly holdings 8-K; without it, only the quarterly figures are fetched and you enter weekly changes by hand.</>}
        onSave={async (v) => setS(await saveSettings({ sec_user_agent: v }))} />
    </div>
  )
}
