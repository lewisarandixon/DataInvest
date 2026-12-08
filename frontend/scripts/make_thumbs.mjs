// Snapshot every chart into a small picture for the Charts gallery.
//
//   node scripts/make_thumbs.mjs            all charts
//   node scripts/make_thumbs.mjs risk mvrv  just these chart ids
//
// Needs the app running on http://127.0.0.1:8000 and Google Chrome installed.
// Writes public/thumbs/<id>.webp + public/thumbs/index.json, and copies them into dist/ so the
// running app shows them straight away (no rebuild needed).
import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const BASE = process.env.APP_URL ?? 'http://127.0.0.1:8000'
const OUT = join(ROOT, 'public', 'thumbs')
const DIST = join(ROOT, 'dist', 'thumbs')
const PORT = 9360
const WORKERS = 3
const CHROME = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
].find((p) => p && existsSync(p))
if (!CHROME) throw new Error('Chrome not found; set CHROME=/path/to/chrome')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
mkdirSync(OUT, { recursive: true })
mkdirSync(DIST, { recursive: true })

const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, '--hide-scrollbars',
  `--user-data-dir=${join(tmpdir(), 'cyclescope-thumbs')}`, 'about:blank'], { stdio: 'ignore' })
process.on('exit', () => chrome.kill())

async function json(path, method = 'GET') {
  for (let i = 0; i < 40; i++) {
    try { return await (await fetch(`http://127.0.0.1:${PORT}${path}`, { method })).json() } catch { await sleep(250) }
  }
  throw new Error('Chrome did not start')
}

async function connect(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((r) => ws.addEventListener('open', r))
  let id = 0
  const pending = new Map()
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    if (pending.has(m.id)) { pending.get(m.id)(m.result ?? {}); pending.delete(m.id) }
  })
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) })
  const ev = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.value
  await send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 640, deviceScaleFactor: 1, mobile: false })
  return { send, ev, close: () => ws.close() }
}

const first = (await json('/json')).find((t) => t.type === 'page')
const main = await connect(first)
await main.send('Page.navigate', { url: `${BASE}/charts` })
let ids = []
for (let i = 0; i < 60 && !ids.length; i++) {
  await sleep(250)
  ids = (await main.ev(`[...document.querySelectorAll('a.gallery-card')].map(a => a.getAttribute('href').split('/').pop())`)) ?? []
}
const wanted = process.argv.slice(2)
if (wanted.length) ids = ids.filter((id) => wanted.includes(id))
console.log(`${ids.length} charts`)

const indexPath = join(OUT, 'index.json')
const index = existsSync(indexPath) ? JSON.parse(readFileSync(indexPath, 'utf8')) : {}
const failed = []
let done = 0

async function worker(tab) {
  // Load the app once in thumbnail mode, then move between charts with client-side navigation.
  await tab.send('Page.navigate', { url: `${BASE}/charts?thumb=1` })
  await sleep(2500)
  while (ids.length) {
    const id = ids.shift()
    await tab.ev(`window.__chartFinished = 0; history.pushState({}, '', '/charts/${id}?thumb=1'); dispatchEvent(new PopStateEvent('popstate'))`)
    let rect = null
    for (let t = 0; t < 120; t++) { // up to 30 s
      await sleep(250)
      const s = await tab.ev(`(() => { const f = window.__chartFinished || 0; const h = document.querySelector('.echart-host');
        if (document.querySelector('.state.error')) return { err: true };
        if (!h || !f || Date.now() - f < 700) return null; const r = h.getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height } })()`)
      if (s?.err) break
      if (s && s.w > 50 && s.h > 50) { rect = s; break }
    }
    if (!rect) { done++; failed.push(id); console.log(`  ${done} ✗ ${id}`); continue }
    const shot = await tab.send('Page.captureScreenshot', {
      format: 'webp', quality: 80, clip: { x: rect.x, y: rect.y, width: rect.w, height: Math.min(rect.h, rect.w * 9 / 16), scale: 0.5 },
    })
    writeFileSync(join(OUT, `${id}.webp`), Buffer.from(shot.data, 'base64'))
    copyFileSync(join(OUT, `${id}.webp`), join(DIST, `${id}.webp`))
    index[id] = Date.now()
    done++
    console.log(`  ${done} ✓ ${id}`)
  }
}

const tabs = [main]
for (let i = 1; i < WORKERS; i++) {
  const t = await json('/json/new?about:blank', 'PUT')
  tabs.push(await connect(t))
}
await Promise.all(tabs.map(worker))
writeFileSync(indexPath, JSON.stringify(index, null, 0))
copyFileSync(indexPath, join(DIST, 'index.json'))
console.log(`done: ${Object.keys(index).length} pictures${failed.length ? `; no picture for: ${failed.join(', ')}` : ''}`)
tabs.forEach((t) => t.close())
process.exit(0)
