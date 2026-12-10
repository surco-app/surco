// Profiles what a DJ feels in the player and the cue editor of the built app: frames dropped,
// the renderer's main thread busy per second, long tasks, React's own share, the CPU of every
// process, and the functions that spent the time, by their source line. Two real-sized MP3s
// (pink noise and kicks, 6 and 7 min, 320 kbps) on a Traktor collection in a temp folder.
//
//   lockf /tmp/surco-heavy.lock caffeinate -dims node profile-player.mjs [--skip-build] [--only a,b] [--secs 8]
//
// Scenes: playerIdle, playerOne, playerBoth, playerLocked, playerScrub, editorFolded,
// editorMaximized, editorScrub. Results in $TMPDIR/surco-profile-player.json, CPU profiles
// next to it.
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const desk = resolve(import.meta.dirname, '../../../..')
const skill = join(desk, '.claude/skills/run-desktop')
const require = createRequire(join(skill, 'driver.mjs'))
const { _electron: electron } = require('playwright-core')
const { quietLaunch } = await import(join(skill, 'quiet-launch.mjs'))
const electronPath = createRequire(resolve(desk, '../../index.js'))('electron')
const ffmpeg = createRequire(resolve(desk, '../../package.json'))('ffmpeg-static')

const argv = process.argv.slice(2)
const flag = (name) => argv.includes(name)
const arg = (name, d) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : d)
const only = argv.includes('--only') ? new Set(arg('--only').split(',')) : null
const wants = (scene) => !only || only.has(scene)
const SECS = Number(arg('--secs', '8'))
const outDir = join(tmpdir(), 'surco-profile-player')
mkdirSync(outDir, { recursive: true })
const resultsFile = join(outDir, 'results.json')

if (!flag('--skip-build')) {
  console.log('building…')
  execFileSync(join(desk, '../../node_modules/.bin/electron-vite'), ['build'], { cwd: desk, stdio: 'ignore' })
}

const work = realpathSync(mkdtempSync(join(tmpdir(), 'surco-profile-player-')))
const music = join(work, 'music')
mkdirSync(music)
const SR = 44100
const T = {
  a: { file: 'deep-a.mp3', title: 'deep-a', bpm: 124, firstSec: 0.4, secs: 380 },
  b: { file: 'deep-b.mp3', title: 'deep-b', bpm: 126, firstSec: 0.25, secs: 420 },
  c: { file: 'deep-c.mp3', title: 'deep-c', bpm: 125, firstSec: 0.3, secs: 400 },
  d: { file: 'deep-d.mp3', title: 'deep-d', bpm: 123, firstSec: 0.3, secs: 390 },
  e: { file: 'deep-e.mp3', title: 'deep-e', bpm: 127, firstSec: 0.3, secs: 410 },
  f: { file: 'deep-f.mp3', title: 'deep-f', bpm: 122, firstSec: 0.3, secs: 395 },
}
const cache = join(tmpdir(), 'surco-profile-player-fx')
mkdirSync(cache, { recursive: true })
for (const t of Object.values(T)) {
  const cached = join(cache, t.file)
  if (!existsSync(cached)) {
    const n = Math.round(t.secs * SR)
    const buf = Buffer.alloc(44 + n * 4)
    buf.write('RIFF', 0)
    buf.writeUInt32LE(36 + n * 4, 4)
    buf.write('WAVEfmt ', 8)
    buf.writeUInt32LE(16, 16)
    buf.writeUInt16LE(1, 20)
    buf.writeUInt16LE(2, 22)
    buf.writeUInt32LE(SR, 24)
    buf.writeUInt32LE(SR * 4, 28)
    buf.writeUInt16LE(4, 32)
    buf.writeUInt16LE(16, 34)
    buf.write('data', 36)
    buf.writeUInt32LE(n * 4, 40)
    const beat = (60 / t.bpm) * SR
    let b0 = 0
    let b1 = 0
    let b2 = 0
    let seed = 1
    for (let i = 0; i < n; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0
      const white = seed / 2 ** 32 - 0.5
      b0 = 0.99765 * b0 + white * 0.099046
      b1 = 0.963 * b1 + white * 0.2965164
      b2 = 0.57 * b2 + white * 1.0526913
      const pink = (b0 + b1 + b2 + white * 0.1848) * 0.08
      const since = (i - t.firstSec * SR) % beat
      const kt = since / SR
      const kick = since >= 0 && kt < 0.25 ? 0.5 * Math.exp(-kt / 0.08) * Math.sin(2 * Math.PI * (50 + 120 * Math.exp(-kt / 0.03)) * kt) : 0
      const v = Math.max(-1, Math.min(1, pink + kick))
      const q = Math.round(v * 32767)
      buf.writeInt16LE(q, 44 + i * 4)
      buf.writeInt16LE(q, 46 + i * 4)
    }
    const wav = join(cache, `${t.title}.wav`)
    writeFileSync(wav, buf)
    execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', wav, '-b:a', '320k', cached])
    rmSync(wav)
  }
  execFileSync('cp', [cached, join(music, t.file)])
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const dir = `/:${music.replace(/^\//, '').split('/').join('/:')}/:`
const keyOf = (t) => `Macintosh HD${dir}${t.file}`
const entryOf = (t) => {
  const hot = [16, 64, 128, 256].map((k, i) => `<CUE_V2 NAME="H${i}" DISPL_ORDER="0" TYPE="0" START="${((t.firstSec + (k * 60) / t.bpm) * 1000).toFixed(6)}" LEN="0.000000" REPEATS="-1" HOTCUE="${i + 1}"></CUE_V2>`)
  const grid = `<CUE_V2 NAME="AutoGrid" DISPL_ORDER="0" TYPE="4" START="${(t.firstSec * 1000).toFixed(6)}" LEN="0.000000" REPEATS="-1" HOTCUE="0"><GRID BPM="${t.bpm.toFixed(6)}"></GRID></CUE_V2>`
  return `<ENTRY TITLE="${esc(t.title)}" ARTIST="Surco profile"><LOCATION DIR="${esc(dir)}" FILE="${esc(t.file)}" VOLUME="Macintosh HD" VOLUMEID="v"></LOCATION><INFO PLAYTIME="${Math.round(t.secs)}" PLAYTIME_FLOAT="${t.secs}.0" GENRE="Test" IMPORT_DATE="2026/1/1"></INFO><TEMPO BPM="${t.bpm.toFixed(6)}" BPM_QUALITY="100.000000"></TEMPO>${hot.join('')}${grid}</ENTRY>`
}
// Real tracks on the NAS, only read: what a first load of a DJ's own file costs.
const NAS = arg('--nas', '').split('|').filter(Boolean)
const nasEntry = (path, i) => {
  const rel = path.replace(/^\/Volumes\/[^/]+\//, '').split('/')
  const file = rel.pop()
  const vol = path.match(/^\/Volumes\/([^/]+)\//)[1]
  return `<ENTRY TITLE="nas${i}" ARTIST="Surco profile"><LOCATION DIR="${esc(`/:${rel.join('/:')}/:`)}" FILE="${esc(file)}" VOLUME="${esc(vol)}" VOLUMEID="${esc(vol)}"></LOCATION><INFO GENRE="Test"></INFO></ENTRY>`
}
const nasKey = (path) => {
  const rel = path.replace(/^\/Volumes\/[^/]+\//, '').split('/')
  const file = rel.pop()
  return `${path.match(/^\/Volumes\/([^/]+)\//)[1]}/:${rel.join('/:')}/:${file}`
}
const all = Object.values(T)
writeFileSync(
  join(work, 'collection.nml'),
  `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>\n<NML VERSION="20"><HEAD COMPANY="www.native-instruments.com" PROGRAM="Traktor"></HEAD><COLLECTION ENTRIES="${all.length + NAS.length}">${all.map(entryOf).join('')}${NAS.map(nasEntry).join('')}</COLLECTION><PLAYLISTS><NODE TYPE="FOLDER" NAME="$ROOT"><SUBNODES COUNT="1"><NODE TYPE="PLAYLIST" NAME="Profile"><PLAYLIST ENTRIES="${all.length + NAS.length}" TYPE="LIST" UUID="p1">${all.map((t) => `<ENTRY><PRIMARYKEY TYPE="TRACK" KEY="${esc(keyOf(t))}"></PRIMARYKEY></ENTRY>`).join('')}${NAS.map((p) => `<ENTRY><PRIMARYKEY TYPE="TRACK" KEY="${esc(nasKey(p))}"></PRIMARYKEY></ENTRY>`).join('')}</PLAYLIST></NODE></SUBNODES></NODE></PLAYLISTS></NML>`,
)

const ud = join(work, 'profile')
mkdirSync(ud)
writeFileSync(
  join(ud, 'settings.json'),
  JSON.stringify({
    hasSeenOnboarding: true, lastSeenChangelogVersion: '99.0.0', donateNudgeDismissed: true, addToAppleMusic: false,
    outputDir: join(ud, 'Surco'), language: 'en', theme: 'dark', autoMatch: false, analyzeInBackground: false, learnCues: false,
    traktorNmlPath: join(work, 'collection.nml'),
  }),
)
const quiet = quietLaunch(join(desk, 'out/main/index.js'), electronPath)
const app = await electron.launch({
  executablePath: quiet.executablePath,
  args: [quiet.entry, '--force-device-scale-factor=2', `--user-data-dir=${ud}`],
  env: { ...process.env, ...quiet.env, PATH: `${join(skill, 'fake-bin')}:${process.env.PATH}`, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' },
})
const page = await app.firstWindow()
const errors = []
page.on('pageerror', (e) => errors.push(String(e).slice(0, 300)))
await page.waitForLoadState('domcontentloaded')
await app.evaluate(({ BrowserWindow, dialog, ipcMain }) => {
  BrowserWindow.getAllWindows().forEach((w) => w.webContents.setAudioMuted(true))
  dialog.showMessageBox = async () => ({ response: 1 })
  for (const c of ['similar:status', 'similar:missing', 'similar:compute', 'similar:rank', 'similar:fit']) ipcMain.removeHandler(c)
  ipcMain.handle('similar:status', () => ({ state: 'ready' }))
  ipcMain.handle('similar:missing', () => [])
  ipcMain.handle('similar:compute', () => true)
  ipcMain.handle('similar:rank', () => [])
  ipcMain.handle('similar:fit', () => ({ seedVocal: true, rows: [] }))
})
const cdp = await page.context().newCDPSession(page)
await app.evaluate(({ ipcMain }) => {
  globalThis.__ipcLog = []
  const handlers = ipcMain._invokeHandlers
  for (const [ch, fn] of handlers) {
    handlers.set(ch, async (...a) => {
      const t0 = Date.now()
      try {
        return await fn(...a)
      } finally {
        globalThis.__ipcLog.push({ ch, t0, ms: Date.now() - t0 })
      }
    })
  }
})
await page.evaluate(() => {
  window.__fetchLog = []
  window.__starts = []
  const st = AudioBufferSourceNode.prototype.start
  AudioBufferSourceNode.prototype.start = function (when = 0, offset, dur) {
    window.__starts.push({ wall: Date.now(), ahead: Math.round((when - this.context.currentTime) * 1000), offset: offset === undefined ? null : Math.round(offset * 1000) / 1000, secs: Math.round((this.buffer?.duration ?? 0)) })
    return st.call(this, when, offset, dur)
  }
  const post = MessagePort.prototype.postMessage
  window.__posts = []
  MessagePort.prototype.postMessage = function (m, ...r) {
    if (Array.isArray(m) && typeof m[1] === 'string') window.__posts.push({ wall: Date.now(), what: m[1], o: m[1] === 'addBuffers' ? `${m[2]?.[0]?.length} frames` : JSON.stringify(m[2])?.slice(0, 160) })
    return post.call(this, m, ...r)
  }
  const f = window.fetch
  window.fetch = async (...a) => {
    const row = { url: String(a[0]).slice(0, 120), t0: Date.now() }
    window.__fetchLog.push(row)
    const res = await f(...a)
    row.headersMs = Date.now() - row.t0
    if (res.body) {
      const [x, y] = res.body.tee()
      ;(async () => {
        const r = y.getReader()
        let bytes = 0
        for (;;) {
          const { done, value } = await r.read()
          if (done) break
          bytes += value.byteLength
        }
        row.bodyMs = Date.now() - row.t0
        row.mb = Math.round(bytes / 1e5) / 10
      })()
      return new Response(x, { status: res.status, headers: res.headers })
    }
    return res
  }
})
await app.evaluate(({ BrowserWindow }) => {
  const w = BrowserWindow.getAllWindows()[0]
  w.setContentSize(1440, 900)
  w.webContents.setBackgroundThrottling(false)
})

await page.evaluate(() => {
  const m = (window.__p = { frames: [], longtasks: [], on: false })
  new PerformanceObserver((l) => {
    if (m.on) for (const e of l.getEntries()) m.longtasks.push(e.duration)
  }).observe({ entryTypes: ['longtask'] })
  const Ctx = window.AudioContext
  m.ctxs = []
  window.AudioContext = class extends Ctx {
    constructor(...a) {
      super(...a)
      m.ctxs.push(this)
    }
  }
  m.moves = []
  m.sel = null
  const shiftOf = (root) => {
    const layer = root?.querySelector('[data-testid="cue-detail-layer"]')
    const mt = layer?.style.transform.match(/translateX\((-?[\d.]+)px\)/)
    const canvas = root?.querySelector('canvas')
    const width = root?.getBoundingClientRect().width ?? 0
    const left = canvas ? Number.parseFloat(canvas.style.left) : Number.NaN
    return { x: mt ? Number(mt[1]) : null, leftPx: Number.isFinite(left) ? (left / 100) * width : null }
  }
  // Every write of the slid layer's shift, with the frame it was written in: exact, whatever the
  // order of this page's frame callbacks and the app's.
  m.writes = []
  new MutationObserver((records) => {
    if (!m.on || !m.sel) return
    for (const r of records) {
      const el = r.target
      if (el.dataset?.testid !== 'cue-detail-layer' || !el.closest(m.sel)) continue
      const mt = el.style.transform.match(/translateX\((-?[\d.]+)px\)/)
      if (mt) m.writes.push({ t: document.timeline.currentTime, x: Number(mt[1]) })
    }
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['style'], subtree: true })
  let last = 0
  const tick = (t) => {
    if (m.on && last) m.frames.push(t - last)
    if (m.on && m.sel) {
      const root = document.querySelector(m.sel)
      const ctx = m.ctxs.at(-1)
      const ts = ctx?.getOutputTimestamp?.()
      m.moves.push({ t, ...shiftOf(root), ctxTime: ctx?.currentTime ?? null, outTime: ts?.contextTime ?? null, outPerf: ts?.performanceTime ?? null })
    }
    last = t
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
})

const sleep = (ms) => page.waitForTimeout(ms)
const ev = (fn, a) => page.evaluate(fn, a)
const R = { startedAt: new Date().toISOString(), secs: SECS, scenes: {} }
const save = () => writeFileSync(resultsFile, JSON.stringify(R, null, 1))

const metrics = () =>
  app.evaluate(({ app, BrowserWindow }) => {
    const rpid = BrowserWindow.getAllWindows()[0].webContents.getOSProcessId()
    return app.getAppMetrics().map((p) => ({ pid: p.pid, type: p.type, name: p.name ?? p.serviceName ?? '', cpu: p.cpu.percentCPUUsage, renderer: p.pid === rpid }))
  })
const sumBy = (ms) => {
  const o = {}
  for (const p of ms) {
    const k = p.renderer ? 'renderer' : p.type === 'Utility' ? `utility:${p.name}` : p.type
    o[k] = Math.round(((o[k] ?? 0) + p.cpu) * 10) / 10
  }
  return o
}

// Source maps for the renderer bundle, so the profile names its functions by source line.
const { SourceMapConsumer } = await (async () => {
  try {
    return require('source-map')
  } catch {
    return createRequire(resolve(desk, '../../package.json'))('source-map')
  }
})().catch(() => ({ SourceMapConsumer: null }))
const maps = new Map()
const mapOf = async (url) => {
  if (!SourceMapConsumer || !url.startsWith('file://')) return null
  if (maps.has(url)) return maps.get(url)
  const path = new URL(url).pathname
  let m = null
  if (existsSync(`${path}.map`)) m = await new SourceMapConsumer(JSON.parse(readFileSync(`${path}.map`, 'utf8')))
  maps.set(url, m)
  return m
}
const nameOf = async (cf) => {
  const m = await mapOf(cf.url)
  if (m && cf.lineNumber >= 0) {
    const o = m.originalPositionFor({ line: cf.lineNumber + 1, column: cf.columnNumber })
    if (o.source) return `${cf.functionName || '(anon)'} ${o.source.replace(/^.*\/src\//, '')}:${o.line}`
  }
  const file = cf.url.split('/').pop()
  return `${cf.functionName || '(anon)'} ${file}:${cf.lineNumber + 1}`
}
const summarize = async (profile, ms) => {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]))
  const parent = new Map()
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id)
  const dt = new Map()
  profile.samples.forEach((id, i) => dt.set(id, (dt.get(id) ?? 0) + (profile.timeDeltas[i] ?? 0)))
  const self = new Map()
  const total = new Map()
  let busy = 0
  for (const [id, us] of dt) {
    const n = byId.get(id)
    const fn = n.callFrame.functionName
    if (fn === '(idle)' || fn === '(program)') continue
    busy += us
    const key = await nameOf(n.callFrame)
    self.set(key, (self.get(key) ?? 0) + us)
    const seen = new Set()
    for (let at = id; at !== undefined; at = parent.get(at)) {
      const k = await nameOf(byId.get(at).callFrame)
      if (seen.has(k)) continue
      seen.add(k)
      total.set(k, (total.get(k) ?? 0) + us)
    }
  }
  const top = (m, n) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, us]) => [k, Math.round(us / 1000 / (ms / 1000))])
  return { jsMsPerSec: Math.round(busy / 1000 / (ms / 1000)), selfMsPerSec: top(self, 25), totalMsPerSec: top(total, 40).filter(([k]) => !k.startsWith('(root)')) }
}

// How evenly the wave moves: the shift of the detail wave from one frame to the next, against the
// time between the frames. A steady playback moves the same pixels per millisecond every frame.
const steadiness = (moves) => {
  const rows = []
  for (let i = 1; i < moves.length; i++) {
    const a = moves[i - 1]
    const b = moves[i]
    const pa = a.x ?? a.leftPx
    const pb = b.x ?? b.leftPx
    if (pa === null || pb === null) continue
    const kind = a.x !== null && b.x !== null ? 'slide' : 'left'
    rows.push({ dt: b.t - a.t, dx: pb - pa, kind, dctx: b.ctxTime !== null && a.ctxTime !== null ? (b.ctxTime - a.ctxTime) * 1000 : null })
  }
  const moving = rows.filter((r) => r.dx !== 0)
  const speeds = rows.filter((r) => Math.abs(r.dx) < 200).map((r) => -r.dx / r.dt)
  const med = (xs) => [...xs].sort((p, q) => p - q)[Math.floor(xs.length / 2)] ?? 0
  const m = med(speeds)
  const dev = speeds.map((v) => Math.abs(v - m) / (Math.abs(m) || 1))
  const ctxSteps = rows.map((r) => r.dctx).filter((v) => v !== null)
  const lead = moves.filter((v) => v.outTime !== null && v.ctxTime !== null).map((v) => (v.ctxTime - v.outTime) * 1000)
  const est = []
  for (let i = 1; i < moves.length; i++) {
    const a = moves[i - 1]
    const b = moves[i]
    if (a.outTime === null || b.outTime === null || !a.outPerf || !b.outPerf) continue
    const ea = a.outTime * 1000 + (a.t - a.outPerf)
    const eb = b.outTime * 1000 + (b.t - b.outPerf)
    est.push((eb - ea) / (b.t - a.t))
  }
  const ctxRate = []
  for (let i = 1; i < moves.length; i++) if (moves[i].ctxTime !== null && moves[i - 1].ctxTime !== null) ctxRate.push(((moves[i].ctxTime - moves[i - 1].ctxTime) * 1000) / (moves[i].t - moves[i - 1].t))
  const off = (xs, by) => xs.filter((v) => Math.abs(v - 1) > by).length
  // The wave's path against a straight line: the distance, in screen pixels at 2x, from where a
  // perfectly even playback would have it on every frame.
  let X = 0
  const path = [{ t: rows.length ? moves[0].t : 0, X: 0 }]
  for (let i = 0; i < rows.length; i++) {
    if (Math.abs(rows[i].dx) < 200) X += rows[i].dx
    path.push({ t: path.at(-1).t + rows[i].dt, X })
  }
  let residual = { p50: null, p95: null, max: null }
  if (path.length > 10) {
    const n = path.length
    const mt = path.reduce((a, p) => a + p.t, 0) / n
    const mx = path.reduce((a, p) => a + p.X, 0) / n
    const k = path.reduce((a, p) => a + (p.t - mt) * (p.X - mx), 0) / path.reduce((a, p) => a + (p.t - mt) ** 2, 0)
    const r = path.map((p) => Math.abs(p.X - (mx + k * (p.t - mt))) * 2).sort((a, b) => a - b)
    const q = (f) => Math.round(r[Math.min(r.length - 1, Math.floor(r.length * f))] * 100) / 100
    residual = { p50: q(0.5), p95: q(0.95), max: q(1) }
  }
  return {
    clockCtxOff10: off(ctxRate, 0.1),
    clockCtxOff30: off(ctxRate, 0.3),
    clockOutputTsOff10: off(est, 0.1),
    clockOutputTsOff30: off(est, 0.3),
    clockOutputTsN: est.length,
    offStraightDevicePx: residual,
    frames: rows.length,
    framesStill: rows.length - moving.length,
    redraws: rows.filter((r) => r.kind !== 'slide').length,
    pxPerMsMedian: Math.round(m * 1000) / 1000,
    speedOffBy10pct: dev.filter((d) => d > 0.1).length,
    speedOffBy30pct: dev.filter((d) => d > 0.3).length,
    ctxStepMsSeen: [...new Set(ctxSteps.map((v) => Math.round(v * 10) / 10))].sort((p, q) => p - q).slice(0, 12),
    contextAheadOfOutputMs: lead.length ? Math.round(med(lead) * 10) / 10 : null,
  }
}

// The slid layer's shifts as written, one per frame (the last write of a frame), against a
// straight line, in screen pixels at 2x. A redraw (shift back near 0) starts a new stretch.
const writtenPath = (writes) => {
  const byFrame = new Map()
  for (const w of writes) byFrame.set(w.t, w.x)
  const pts = [...byFrame].map(([t, x]) => ({ t, x }))
  if (pts.length < 20) return { frames: pts.length }
  let X = 0
  const path = [{ t: pts[0].t, X: 0 }]
  for (let i = 1; i < pts.length; i++) {
    const dx = pts[i].x - pts[i - 1].x
    if (Math.abs(dx) < 50) X += dx
    path.push({ t: pts[i].t, X })
  }
  const n = path.length
  const mt = path.reduce((a, p) => a + p.t, 0) / n
  const mx = path.reduce((a, p) => a + p.X, 0) / n
  const k = path.reduce((a, p) => a + (p.t - mt) * (p.X - mx), 0) / path.reduce((a, p) => a + (p.t - mt) ** 2, 0)
  const r = path.map((p) => Math.abs(p.X - (mx + k * (p.t - mt))) * 2).sort((a, b) => a - b)
  const q = (f) => Math.round(r[Math.min(r.length - 1, Math.floor(r.length * f))] * 100) / 100
  return { frames: n, offStraightDevicePx: { p50: q(0.5), p95: q(0.95), max: q(1) } }
}

// The samples taken before `skipMs` from the profile's start dropped: the profiler starting is
// not the app.
const trimmed = (profile, skipMs) => {
  const samples = []
  const timeDeltas = []
  let t = 0
  let kept = 0
  profile.samples.forEach((id, i) => {
    t += profile.timeDeltas[i] ?? 0
    if (t < skipMs * 1000) return
    samples.push(id)
    timeDeltas.push(kept === 0 ? 0 : profile.timeDeltas[i])
    kept++
  })
  return { ...profile, samples, timeDeltas }
}

const scene = async (name, setup, during, sel = null) => {
  if (!wants(name)) return
  console.log('scene', name)
  let tracing = false
  const traced = []
  const onTrace = (e) => traced.push(...e.value)
  try {
    if (setup) await setup()
    await sleep(800)
    await metrics()
    if (arg('--throttle')) await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(arg('--throttle')) })
    await cdp.send('Profiler.enable')
    await cdp.send('Profiler.setSamplingInterval', { interval: 200 })
    await cdp.send('Performance.enable')
    const profiled = Date.now()
    await cdp.send('Profiler.start')
    // --trace also records the renderer's own timeline (style, layout, paint, compositing, GPU),
    // where a long frame with little script in it spends its time.
    if (flag('--trace')) {
      cdp.on('Tracing.dataCollected', onTrace)
      tracing = true
      await cdp.send('Tracing.start', {
        transferMode: 'ReportEvents',
        traceConfig: {
          includedCategories: [
            'devtools.timeline',
            'disabled-by-default-devtools.timeline',
            'disabled-by-default-devtools.timeline.frame',
            'toplevel',
            'blink',
            'cc',
            'gpu',
            'viz',
            'v8',
            'blink.user_timing',
          ],
        },
      })
    }
    // Starting the profiler (and the trace) holds the renderer for 100 to 350 ms on a throttled
    // CPU: measured, it was always the scene's second frame. The frames are counted once it has.
    // The metrics and the profile are taken from the same instant.
    await sleep(500)
    const p0 = await cdp.send('Performance.getMetrics')
    await ev(() => {
      window.__p.frames = []
      window.__p.longtasks = []
      window.__p.moves = []
      window.__p.writes = []
      window.__p.on = true
    })
    await ev((s) => {
      window.__p.sel = s
    }, sel)
    const t0 = Date.now()
    if (during) await during()
    const rest = SECS * 1000 - (Date.now() - t0)
    if (rest > 0) await sleep(rest)
    const { profile: whole } = await cdp.send('Profiler.stop')
    const ms = Date.now() - t0
    const profile = trimmed(whole, t0 - profiled)
    const p1 = await cdp.send('Performance.getMetrics')
    const fr = await ev(() => {
      window.__p.on = false
      const ctx = window.__p.ctxs.at(-1)
      return { writes: window.__p.writes, frames: window.__p.frames, longtasks: window.__p.longtasks, moves: window.__p.moves, latency: ctx ? { base: ctx.baseLatency, output: ctx.outputLatency, sampleRate: ctx.sampleRate } : null }
    })
    // Ended once the scene is read: its dump holds the renderer for seconds, which are not the app.
    if (tracing) {
      const done = new Promise((r) => cdp.once('Tracing.tracingComplete', r))
      await cdp.send('Tracing.end')
      await done
      tracing = false
      cdp.off('Tracing.dataCollected', onTrace)
      writeFileSync(join(outDir, `${name}.trace.json`), JSON.stringify({ traceEvents: traced }))
    }
    if (arg('--throttle')) await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    const cpu = sumBy(await metrics())
    const pm = (k) => (p1.metrics.find((x) => x.name === k)?.value ?? 0) - (p0.metrics.find((x) => x.name === k)?.value ?? 0)
    const f = fr.frames
    const sorted = [...f].sort((a, b) => a - b)
    writeFileSync(join(outDir, `${name}.cpuprofile`), JSON.stringify(profile))
    R.scenes[name] = {
      fps: Math.round((f.length / ms) * 1000 * 10) / 10,
      frameP50: Math.round(sorted[Math.floor(sorted.length / 2)] ?? 0),
      frameP95: Math.round(sorted[Math.floor(sorted.length * 0.95)] ?? 0),
      frameMax: Math.round(sorted.at(-1) ?? 0),
      // When in the scene the longest frame began, from the first frame counted: one at the very
      // start is the profiler or the trace starting, not the app.
      frameMaxAtMs: Math.round(f.slice(0, f.indexOf(sorted.at(-1))).reduce((a, b) => a + b, 0)),
      framesOver25ms: f.filter((x) => x > 25).length,
      longTasks: fr.longtasks.length,
      longTaskMaxMs: Math.round(Math.max(0, ...fr.longtasks)),
      perSec: {
        scriptMs: Math.round((pm('ScriptDuration') * 1000) / (ms / 1000)),
        layoutMs: Math.round((pm('LayoutDuration') * 1000) / (ms / 1000)),
        styleMs: Math.round((pm('RecalcStyleDuration') * 1000) / (ms / 1000)),
        taskMs: Math.round((pm('TaskDuration') * 1000) / (ms / 1000)),
        layouts: Math.round(pm('LayoutCount') / (ms / 1000)),
        styleRecalcs: Math.round(pm('RecalcStyleCount') / (ms / 1000)),
        nodesNow: (p1.metrics.find((x) => x.name === 'Nodes') ?? {}).value,
      },
      cpuPercent: cpu,
      latency: fr.latency,
      motion: sel ? steadiness(fr.moves) : null,
      written: writtenPath(fr.writes),
      profile: await summarize(profile, ms),
    }
    console.log(name, JSON.stringify({ ...R.scenes[name], profile: undefined }))
  } catch (e) {
    R.scenes[name] = { error: String(e).slice(0, 500) }
    console.log(name, 'ERROR', String(e).slice(0, 500))
    // A scene that failed halfway leaves nothing running for the next one.
    await cdp.send('Profiler.stop').catch(() => {})
    if (tracing) {
      cdp.off('Tracing.dataCollected', onTrace)
      await cdp.send('Tracing.end').catch(() => {})
    }
    if (arg('--throttle')) await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 }).catch(() => {})
  }
  save()
}

const deckSel = (d) => `[data-testid="mix-deck-${d}"]`
const playSel = (d) => `${deckSel(d)} [data-testid="cues-play"]`
const pressedOf = (s) => ev((s) => document.querySelector(s)?.getAttribute('aria-pressed') === 'true', s)
const click = (s) => ev((s) => document.querySelector(s)?.click(), s)
const setPlay = async (d, on) => {
  if ((await pressedOf(playSel(d))) !== on) await click(playSel(d))
  await sleep(200)
}
const rowOf = (title) => page.locator('[data-testid="track-row"]', { hasText: title }).first()

await page.getByTestId('source-rail-traktor').click({ timeout: 60000 })
await sleep(2500)
await page.getByText('Profile', { exact: true }).first().click({ timeout: 20000 })
await page.locator('[data-testid="track-row"]').first().waitFor({ timeout: 60000 })
await sleep(1500)

// ---------- the player ----------
const loadOn = async (t, d) => {
  await rowOf(t.title).click({ timeout: 8000 })
  const t0 = Date.now()
  await page.keyboard.press(d === 'a' ? 'Shift+Enter' : 'Enter')
  for (;;) {
    const ready = await ev(
      ([s, title]) => {
        const deck = document.querySelector(s)
        return !!deck && deck.textContent.includes(title) && !deck.querySelector('[data-testid^="mix-skeleton"]') && !!deck.querySelector('[data-testid="cue-detail"] canvas')
      },
      [deckSel(d), t.title],
    )
    if (ready) break
    if (Date.now() - t0 > 60000) throw new Error(`${t.title} did not load on ${d}`)
    await sleep(25)
  }
  return Date.now() - t0
}

if ([...['playerLatency', 'playerIdle', 'playerOne', 'playerBoth', 'playerLocked', 'playerScrub']].some(wants)) {
  await page.locator('[data-testid="player-switch-player"]').click({ timeout: 10000 })
  await sleep(2500)
  R.loadMs = { a: await loadOn(T.a, 'a'), b: await loadOn(T.b, 'b') }
  console.log('load', R.loadMs)
  await sleep(1500)
  // From a press to the deck's meter lighting: the first sound out of the deck's channel.
  const sounds = async (d, timeout = 60000) => {
    const t0 = Date.now()
    for (;;) {
      if (await ev((s) => !!document.querySelector(`${s} [data-on]`), `[data-testid="mix-meter-${d}"]`)) return Date.now() - t0
      if (Date.now() - t0 > timeout) return -1
      await sleep(5)
    }
  }
  if (wants('playerLatency')) {
    const lat = { playLoaded: [], loadThenPlay: {} }
    lat.playAfterRest = []
    for (const rest of [800, 2500, 3500, 5000, 10000]) {
      await setPlay('a', false)
      await sleep(rest)
      const state0 = await ev(() => window.__p.ctxs.at(-1)?.state)
      const t0 = Date.now()
      const resumeAt = ev(() => new Promise((done) => {
        const c = window.__p.ctxs.at(-1)
        const t = performance.now()
        if (c.state === 'running') return done(0)
        c.addEventListener('statechange', () => done(Math.round(performance.now() - t)), { once: true })
        setTimeout(() => done(-1), 15000)
      }))
      await click(playSel('a'))
      const s = await sounds('a', 15000)
      lat.playAfterRest.push({ rest, state0, soundMs: s, resumedMs: await resumeAt })
    }
    for (let i = 0; i < 5; i++) {
      await setPlay('a', false)
      await sleep(800)
      const t0 = Date.now()
      await click(playSel('a'))
      const s = await sounds('a')
      lat.playLoaded.push(s < 0 ? -1 : s + (Date.now() - t0 - s))
    }
    await setPlay('a', false)
    lat.keyLockB = await pressedOf(`[data-testid="mix-tempo-column-b"] [data-testid="mix-key-lock"]`)
    lat.syncB = await pressedOf(`[data-testid="mix-tempo-column-b"] [data-testid="mix-sync"]`)
    if (flag('--no-lock') && lat.keyLockB) await click(`[data-testid="mix-tempo-column-b"] [data-testid="mix-key-lock"]`)
    if (flag('--no-sync') && lat.syncB) await click(`[data-testid="mix-tempo-column-b"] [data-testid="mix-sync"]`)
    await sleep(300)
    for (const [name, title, wait = 0] of [['wait0', T.c.title, 0], ['wait300', T.d.title, 300], ['wait1000', T.e.title, 1000], ['wait3000', T.f.title, 3000], ...NAS.map((p, i) => [`nas${i}`, arg('--nas-titles', '').split('|')[i] ?? p.split('/').pop().replace(/\.[^.]+$/, '')])]) {
      await setPlay('b', false)
      await sleep(500)
      const row = page.locator('[data-testid="track-row"]', { hasText: title }).first()
      if (!(await row.count())) {
        lat.loadThenPlay[name] = 'row not found'
        continue
      }
      await row.click({ timeout: 8000 })
      const t0 = Date.now()
      await page.keyboard.press('Enter')
      const shownBy = Date.now() + 10000
      while (!(await ev(([s, t]) => document.querySelector(s)?.textContent.includes(t), [deckSel('b'), title])) && Date.now() < shownBy) await sleep(5)
      const shown = Date.now() - t0
      await sleep(wait)
      const presses = []
      const watch = ev((s) => new Promise((done) => {
        const seen = []
        const t0 = performance.now()
        const tick = () => {
          const p = document.querySelector(s)?.getAttribute('aria-pressed')
          if (seen.at(-1)?.[1] !== p) seen.push([Math.round(performance.now() - t0), p])
          if (performance.now() - t0 < 6000) requestAnimationFrame(tick)
          else done(seen)
        }
        tick()
      }), playSel('b'))
      const readyBy = Date.now() + 30000
      while ((await ev((s) => document.querySelector(s)?.getAttribute('aria-disabled'), playSel('b'))) === 'true' && Date.now() < readyBy) await sleep(10)
      const playableMs = Date.now() - t0
      const tPress = Date.now()
      await click(playSel('b'))
      const pressedAfter = await pressedOf(playSel('b'))
      const s = await sounds('b', 8000)
      const fromPress = s < 0 ? -1 : Date.now() - tPress
      presses.push(await watch)
      const loadedBy = Date.now() + 30000
      while (!(await ev((s) => !!document.querySelector(`${s} [data-testid="cue-detail"] canvas`) && !document.querySelector(`${s} [data-testid^="mix-skeleton"]`), deckSel('b'))) && Date.now() < loadedBy) await sleep(20)
      lat.loadThenPlay[name] = { playableMs, fromPress, presses, titleShownMs: shown, pressedAfter, pressedNow: await pressedOf(playSel('b')), soundMs: s < 0 ? 'never sounded' : Date.now() - t0, loadedMs: Date.now() - t0 }
      lat.loadThenPlay[name].ipc = (await app.evaluate(() => globalThis.__ipcLog.splice(0))).filter((r) => r.t0 >= t0 - 50).map((r) => `${r.ch}@${r.t0 - t0}+${r.ms}`)
      lat.loadThenPlay[name].fetch = (await ev(() => window.__fetchLog.splice(0))).filter((r) => r.t0 >= t0 - 50).map((r) => `${r.url.split('/').slice(2, 4).join('/')}@${r.t0 - t0} headers+${r.headersMs} body+${r.bodyMs} ${r.mb}MB`)
      lat.loadThenPlay[name].starts = (await ev(() => window.__starts.splice(0))).filter((r) => r.wall >= t0).map((r) => ({ ...r, wall: r.wall - t0 }))
      lat.loadThenPlay[name].posts = (await ev(() => window.__posts.splice(0))).filter((r) => r.wall >= t0).slice(0, 30).map((r) => ({ ...r, wall: r.wall - t0 }))
      console.log(name, JSON.stringify(lat.loadThenPlay[name]))
      await page.screenshot({ path: join(outDir, `load-${name}.png`) })
      lat.loadThenPlay[name].playButton = await ev((s) => { const b = document.querySelector(s); return b ? { disabled: b.disabled, aria: b.getAttribute('aria-disabled'), label: b.getAttribute('aria-label') } : null }, playSel('b'))
      lat.loadThenPlay[name].deckText = await ev((s) => document.querySelector(s)?.textContent.slice(0, 200), deckSel('b'))
    }
    await setPlay('b', false)
    R.playerLatency = lat
    console.log('playerLatency', JSON.stringify(lat))
    save()
    await loadOn(T.b, 'b')
  }
  await scene('playerIdle', null, null)
  const laneA = `${deckSel('a')} [data-testid="cue-detail"]`
  const laneSel = '[data-testid="mix-lane-a"] [data-testid="cue-detail"]'
  const aDetail = (await ev((s) => !!document.querySelector(s), laneSel)) ? laneSel : laneA
  await scene('playerOne', () => setPlay('a', true), null, aDetail)
  await scene('playerBoth', () => setPlay('b', true), null, aDetail)
  await scene(
    'playerLocked',
    async () => {
      for (const d of ['a', 'b']) {
        const s = `[data-testid="mix-tempo-column-${d}"] [data-testid="mix-key-lock"]`
        if (!(await pressedOf(s))) await click(s)
      }
      await click(`[data-testid="mix-tempo-column-b"] [data-testid="mix-sync"]`)
    },
    null,
    aDetail,
  )
  await scene('playerScrub', () => setPlay('b', false), async () => {
    const box = await page.locator(`${deckSel('b')} [data-testid="cue-detail"]`).first().boundingBox()
    if (!box) throw new Error('no detail wave on B')
    const y = box.y + box.height / 2
    for (let k = 0; k < 4; k++) {
      await page.mouse.move(box.x + box.width * 0.7, y)
      await page.mouse.down()
      for (let i = 0; i <= 40; i++) {
        await page.mouse.move(box.x + box.width * (0.7 - (0.5 * i) / 40), y)
        await sleep(16)
      }
      await page.mouse.up()
    }
  })
  await setPlay('a', false)
  await setPlay('b', false)
  await page.locator('[data-testid="player-switch-list"]').click({ timeout: 10000 })
  await sleep(1500)
}

// ---------- the cue editor ----------
if (['editorFolded', 'editorMaximized', 'editorLatency', 'editorScrub'].some(wants)) {
  await rowOf(T.a.title).click({ timeout: 8000 })
  await page.locator('[data-testid="cues-editor"]').first().waitFor({ timeout: 30000 })
  await page.locator('[data-testid="cues-editor"]').first().scrollIntoViewIfNeeded()
  await sleep(2500)
  const editorPlay = '[data-testid="cues-editor"] [data-testid="cues-play"]'
  const playEditor = async (on) => {
    if ((await pressedOf(editorPlay)) !== on) await click(editorPlay)
    await sleep(300)
  }
  const editorDetail = '[data-testid="cues-editor"] [data-testid="cue-detail"]'
  await scene('editorFolded', () => playEditor(true), null, editorDetail)
  await playEditor(false)
  await ev(() => {
    const editor = document.querySelector('[data-testid="cues-editor"]')
    let el = editor
    while (el && !el.querySelector('[data-testid="section-maximize"]')) el = el.parentElement
    el?.querySelector('[data-testid="section-maximize"]')?.click()
  })
  await page.locator('[data-testid="cues-editor"][data-maximized="true"]').waitFor({ timeout: 10000 })
  await sleep(3000)
  await scene('editorMaximized', () => playEditor(true), null, editorDetail)
  if (wants('editorLatency')) {
    await playEditor(false)
    await ev(() => {
      const m = (window.__lat = { plays: [], seeks: [] })
      const play = HTMLMediaElement.prototype.play
      HTMLMediaElement.prototype.play = function (...a) {
        const row = { asked: performance.now() }
        m.plays.push(row)
        const el = this
        const t0 = el.currentTime
        const onPlaying = () => {
          row.playing = performance.now() - row.asked
          el.removeEventListener('playing', onPlaying)
          const poll = () => {
            if (el.currentTime !== t0 && row.advancing === undefined) row.advancing = performance.now() - row.asked
            else requestAnimationFrame(poll)
          }
          poll()
        }
        el.addEventListener('playing', onPlaying)
        return play.apply(this, a)
      }
      document.addEventListener('seeking', (e) => m.seeks.push({ at: performance.now(), el: e.target }), true)
      document.addEventListener(
        'seeked',
        (e) => {
          const s = m.seeks.findLast((x) => x.el === e.target && x.done === undefined)
          if (s) s.done = performance.now() - s.at
        },
        true,
      )
    })
    const presses = []
    for (let i = 0; i < 6; i++) {
      const t0 = await ev(() => performance.now())
      await click(editorPlay)
      await sleep(1200)
      presses.push(await ev((t) => performance.now() - t, t0))
      await click(editorPlay)
      await sleep(500)
    }
    await click(editorPlay)
    await sleep(1000)
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press(String((i % 4) + 1))
      await sleep(700)
    }
    await playEditor(false)
    R.editorLatency = await ev(() => ({
      plays: window.__lat.plays.map((r) => ({ playing: Math.round(r.playing ?? -1), advancing: Math.round(r.advancing ?? -1) })),
      seeks: window.__lat.seeks.map((r) => Math.round(r.done ?? -1)),
    }))
    console.log('editorLatency', JSON.stringify(R.editorLatency))
    save()
  }
  await scene('editorScrub', () => playEditor(false), async () => {
    const box = await page.locator('[data-testid="cues-editor"] [data-testid="cue-detail"]').first().boundingBox()
    if (!box) throw new Error('no detail wave in the editor')
    const y = box.y + box.height / 2
    for (let k = 0; k < 4; k++) {
      await page.mouse.move(box.x + box.width * 0.7, y)
      await page.mouse.down()
      for (let i = 0; i <= 40; i++) {
        await page.mouse.move(box.x + box.width * (0.7 - (0.5 * i) / 40), y)
        await sleep(16)
      }
      await page.mouse.up()
    }
  })
}

R.errors = errors
save()
console.log('results:', resultsFile)
await app.close().catch(() => {})
rmSync(work, { recursive: true, force: true })
