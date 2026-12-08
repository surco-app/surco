// Measures the decks' own audio engine in the built app: sync between two click tracks, the
// delay from PLAY to sound, landing of hot cues, jumps and loops, memory, decode time, CPU and
// the timeline against the waveform. Every number comes from the mixer's real output, recorded
// in the page by a tap this script attaches from outside: nothing in the product is changed.
//
//   lockf /tmp/surco-heavy.lock sh -c 'caffeinate -dims node measure-decks.mjs [--skip-build] [--keep] [--only a,b] [--fake-output] [--plain-only | --locked-only]'
//
// --fake-output runs the context on Chromium's fake output stream: its clock runs on a timer,
// with no device. Needed when the Mac's own output does not clock (a display asleep stops its
// USB speakers and the context's time stands still); the output side's own latency is then not
// the machine's.
//
// Steps: env, cpuIdle, memory, room, memoryBreakdown, cpuLoaded, cpuPlaying, ffmpeg, sync, stretchProbe, lockedProbe, play,
// landing, locked48k, loops, swap, ended, swipe, scrub, element, formats, dev.
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const desk = resolve(import.meta.dirname, '../../../..')
const skill = join(desk, '.claude/skills/run-desktop')
const require = createRequire(join(skill, 'driver.mjs'))
const { _electron: electron } = require('playwright-core')
const { quietLaunch } = await import(join(skill, 'quiet-launch.mjs'))
const electronPath = createRequire(resolve(desk, '../../index.js'))('electron')
const ffmpeg = createRequire(resolve(desk, '../../package.json'))('ffmpeg-static')

const argv = process.argv.slice(2)
const flag = (name) => argv.includes(name)
const only = argv.includes('--only') ? new Set(argv[argv.indexOf('--only') + 1].split(',')) : null
const wants = (step) => !only || only.has(step)
// --plain-only leaves out the key-locked cases of sync, play, landing and loops: what the real
// output is measured for is whether the start lead is enough, which the plain voice shows exactly.
// --locked-only leaves out the plain ones, for a change to the stretcher alone.
const locks = flag('--plain-only') ? [false] : flag('--locked-only') ? [true] : [false, true]
const resultsFile = join(tmpdir(), 'surco-measure-decks-results.json')

// Every fixture, the profile and the recordings live in one folder of the OS temp dir, removed at
// the end: the run never reads or writes the home directory or a DJ library.
const work = realpathSync(mkdtempSync(join(tmpdir(), 'surco-measure-decks-')))
const music = join(work, 'music')
mkdirSync(music)
const R = { startedAt: new Date().toISOString(), work, notes: [], fakeOutput: flag('--fake-output') }
const note = (s) => {
  R.notes.push(s)
  console.log('note:', s)
}
const save = () => writeFileSync(resultsFile, JSON.stringify(R, null, 1))

if (!flag('--skip-build')) {
  console.log('building…')
  execFileSync(join(desk, '../../node_modules/.bin/electron-vite'), ['build'], { cwd: desk, stdio: 'ignore' })
}

// ---------- fixtures ----------
const SR = 44100
const CLICK = { hz: 2000, sec: 0.0016, amp: 0.25 }
// The waveform is decoded at 4 kHz, where a 2 kHz click would be filtered away: the tracks
// whose clicks are looked for in the waveform too carry a lower, longer one.
const LOW_CLICK = { hz: 500, sec: 0.006, amp: 0.25 }
const writeWav = (path, left, right) => {
  const n = left.length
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
  const q = (v) => Math.max(-32768, Math.min(32767, Math.round(v * 32767)))
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(q(left[i]), 44 + i * 4)
    buf.writeInt16LE(q(right[i]), 46 + i * 4)
  }
  writeFileSync(path, buf)
}
// A Hann-shaped burst with a cosine carrier centred on the beat: its energy is symmetric about
// the beat, so the energy centroid of what is heard is the beat itself, to a fraction of a sample.
const addClick = (ch, t, CLICK) => {
  const half = CLICK.sec / 2
  for (let i = Math.ceil((t - half) * SR); i <= Math.floor((t + half) * SR); i++) {
    if (i < 0 || i >= ch.length) continue
    const tau = i / SR - t
    ch[i] += CLICK.amp * 0.5 * (1 + Math.cos((Math.PI * tau) / half)) * Math.cos(2 * Math.PI * CLICK.hz * tau)
  }
}
const beatsOf = (bpm, firstSec, secs) => {
  const out = []
  for (let k = 0; firstSec + (k * 60) / bpm < secs - 0.01; k++) out.push(firstSec + (k * 60) / bpm)
  return out
}
// Deck A's track sounds only on the left and deck B's only on the right, so the mixer's stereo
// output holds each deck's kicks apart even when they land together.
const clickTrack = (file, { bpm, firstSec, secs, side, click = CLICK }) => {
  const n = Math.round(secs * SR)
  const l = new Float32Array(n)
  const r = new Float32Array(n)
  for (const t of beatsOf(bpm, firstSec, secs)) {
    if (side !== 'R') addClick(l, t, click)
    if (side !== 'L') addClick(r, t, click)
  }
  writeWav(join(music, file), l, r)
}
// A kick on every beat, for the key-locked rows: a stretcher keeps the timing of a sound, not of
// its peaks or its carrier's cycles, so a 2 kHz click cross-correlated or centroided under key
// lock can read a cycle (22 frames) off. Kept under the mixer limiter's threshold, so it reaches
// the tap with its shape.
const KICK = { sec: 0.25, amp: 0.25 }
// The kick as a perfect key lock plays it at `rate`: its own frequencies, every time in it
// shortened by the rate. At 1 it is the kick in the track.
const kickWave = (rate, sr) => {
  const out = new Float32Array(Math.round((KICK.sec * sr) / rate))
  let phase = 0
  for (let i = 0; i < out.length; i++) {
    const t = (i * rate) / sr
    phase += (2 * Math.PI * (45 + 110 * Math.exp(-t / 0.03))) / sr
    out[i] = KICK.amp * Math.min(1, (i * rate * SR) / (22 * sr)) * Math.exp(-t / 0.09) * Math.sin(phase)
  }
  return out
}
const kickTrack = (file, { bpm, firstSec, secs, side }) => {
  const n = Math.round(secs * SR)
  const l = new Float32Array(n)
  const r = new Float32Array(n)
  const kick = kickWave(1, SR)
  for (const t of beatsOf(bpm, firstSec, secs - KICK.sec)) {
    const at = Math.round(t * SR)
    if (side !== 'R') l.set(kick, at)
    if (side !== 'L') r.set(kick, at)
  }
  writeWav(join(music, file), l, r)
}
const toneTrack = (file, secs) => {
  const n = Math.round(secs * SR)
  const l = new Float32Array(n)
  for (let i = 0; i < n; i++) l[i] = 0.25 * Math.sin((2 * Math.PI * 1000 * i) / SR)
  writeWav(join(music, file), l, new Float32Array(n))
}
const ff = (...args) => execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'ignore' })

const T = {
  a: { file: 'click120.wav', title: 'click120', bpm: 120, firstSec: 0.5, secs: 90, side: 'L', hot: [16] },
  b: { file: 'click124.wav', title: 'click124', bpm: 124, firstSec: 0.3, secs: 90, side: 'R', hot: [16] },
  ka: { file: 'kick120.wav', title: 'kick120', bpm: 120, firstSec: 0.5, secs: 90, side: 'L', hot: [16] },
  kb: { file: 'kick124.wav', title: 'kick124', bpm: 124, firstSec: 0.3, secs: 90, side: 'R', hot: [16] },
  // A pair matched exactly at 0 %: sync's rate for B goes round 1 without its tempo moving.
  // Its name shares no run of letters with another's: a row is found by the text in it.
  kc: { file: 'r120kick.wav', title: 'r120kick', bpm: 120, firstSec: 0.3, secs: 90, side: 'R', hot: [16] },
  k48: { file: 'kick48k.wav', title: 'kick48k', bpm: 120, firstSec: 0.5, secs: 90, side: 'L', hot: [16] },
  tone: { file: 'tone.wav', title: 'tone', bpm: 120, firstSec: 0.5, secs: 240, hotSec: [10, 200] },
  short: { file: 'short.wav', title: 'short', bpm: 120, firstSec: 0.5, secs: 6, side: 'L', hot: [0] },
  e1: { file: 'noise7a.mp3', title: 'noise7a', bpm: 120, firstSec: 0.5, secs: 420 },
  e2: { file: 'noise7b.mp3', title: 'noise7b', bpm: 124, firstSec: 0.3, secs: 420 },
  ten: { file: 'ten48k.mp3', title: 'ten48k', bpm: 120, firstSec: 0.5, secs: 600, hot: [16, 32] },
  // A sweep whose pitch says where the deck is: 200 Hz at its start, one more each second.
  sweep: { file: 'sweep.wav', title: 'sweep', bpm: 120, firstSec: 0.5, secs: 300 },
  long: { file: 'longset.mp3', title: 'longset', bpm: 120, firstSec: 0.5, secs: 700, hot: [1199] },
}
const FORMATS = ['mp3', 'm4a', 'flac', 'wav', 'aiff']
for (const f of FORMATS) T[`fmt_${f}`] = { file: `fmt-${f}.${f}`, title: `fmt-${f}`, bpm: 120, firstSec: 0.5, secs: 20, hot: [7] }

console.log('fixtures in', work)
clickTrack(T.a.file, T.a)
clickTrack(T.b.file, T.b)
kickTrack(T.ka.file, T.ka)
kickTrack(T.kb.file, T.kb)
kickTrack(T.kc.file, T.kc)
// The 120 BPM kicks on the left and a 1 kHz tone on the right, resampled to 48 kHz: a file at
// another rate than the context's, its timing and its pitch under key lock.
{
  const n = Math.round(T.k48.secs * SR)
  const l = new Float32Array(n)
  const r = Float32Array.from({ length: n }, (_, i) => 0.1 * Math.sin((2 * Math.PI * 1000 * i) / SR))
  const kick = kickWave(1, SR)
  for (const t of beatsOf(T.k48.bpm, T.k48.firstSec, T.k48.secs - KICK.sec)) l.set(kick, Math.round(t * SR))
  writeWav(join(music, 'k48src.wav'), l, r)
  ff('-i', join(music, 'k48src.wav'), '-ar', '48000', '-c:a', 'pcm_s16le', join(music, T.k48.file))
  rmSync(join(music, 'k48src.wav'))
}
clickTrack(T.short.file, T.short)
{
  const n = Math.round(T.sweep.secs * SR)
  const ch = Float32Array.from({ length: n }, (_, i) => {
    const t = i / SR
    return 0.25 * Math.sin(2 * Math.PI * (200 * t + (t * t) / 2))
  })
  writeWav(join(music, T.sweep.file), ch, ch)
}
toneTrack(T.tone.file, T.tone.secs)
// The 7 and 10 minute tracks are pink noise, which an MP3 encoder cannot shrink much: the decode
// does the work a real track asks of it.
const noiseMp3 = (t, rate) =>
  ff('-f', 'lavfi', '-i', `anoisesrc=color=pink:amplitude=0.2:duration=${t.secs}:sample_rate=${rate}`, '-ac', '2', '-ar', String(rate), '-b:a', '320k', join(music, t.file))
noiseMp3(T.e1, 44100)
noiseMp3(T.e2, 44100)
noiseMp3(T.ten, 48000)
clickTrack('long.wav', { ...T.long, side: 'B', click: LOW_CLICK })
ff('-i', join(music, 'long.wav'), '-b:a', '128k', join(music, T.long.file))
rmSync(join(music, 'long.wav'))
clickTrack('fmt-src.wav', { ...T.fmt_wav, side: 'B', click: LOW_CLICK })
for (const f of FORMATS) {
  const out = join(music, `fmt-${f}.${f}`)
  if (f === 'wav') execFileSync('cp', [join(music, 'fmt-src.wav'), out])
  else ff('-i', join(music, 'fmt-src.wav'), ...(f === 'mp3' ? ['-b:a', '320k'] : f === 'm4a' ? ['-c:a', 'aac', '-b:a', '256k'] : []), out)
}
rmSync(join(music, 'fmt-src.wav'))

// A Traktor collection with exact grids (AutoGrid on button 1) and hot cue A on button 2, on beats.
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const dir = `/:${music.replace(/^\//, '').split('/').join('/:')}/:`
const keyOf = (t) => `Macintosh HD${dir}${t.file}`
const hotMs = (t) => (t.hotSec ?? (t.hot ?? []).map((k) => t.firstSec + (k * 60) / t.bpm)).map((s) => s * 1000)
const entryOf = (t) => {
  const cues = hotMs(t).map((ms, i) => `<CUE_V2 NAME="H${i}" DISPL_ORDER="0" TYPE="0" START="${ms.toFixed(6)}" LEN="0.000000" REPEATS="-1" HOTCUE="${i + 1}"></CUE_V2>`)
  const grid = `<CUE_V2 NAME="AutoGrid" DISPL_ORDER="0" TYPE="4" START="${(t.firstSec * 1000).toFixed(6)}" LEN="0.000000" REPEATS="-1" HOTCUE="0"><GRID BPM="${t.bpm.toFixed(6)}"></GRID></CUE_V2>`
  return `<ENTRY TITLE="${esc(t.title)}" ARTIST="Surco measure"><LOCATION DIR="${esc(dir)}" FILE="${esc(t.file)}" VOLUME="Macintosh HD" VOLUMEID="v"></LOCATION><INFO PLAYTIME="${Math.round(t.secs)}" PLAYTIME_FLOAT="${t.secs}.0" GENRE="Test" IMPORT_DATE="2026/1/1"></INFO><TEMPO BPM="${t.bpm.toFixed(6)}" BPM_QUALITY="100.000000"></TEMPO>${cues.join('')}${grid}</ENTRY>`
}
const all = Object.values(T)
writeFileSync(
  join(work, 'collection.nml'),
  `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>\n<NML VERSION="20"><HEAD COMPANY="www.native-instruments.com" PROGRAM="Traktor"></HEAD><COLLECTION ENTRIES="${all.length}">${all.map(entryOf).join('')}</COLLECTION><PLAYLISTS><NODE TYPE="FOLDER" NAME="$ROOT"><SUBNODES COUNT="1"><NODE TYPE="PLAYLIST" NAME="Measure"><PLAYLIST ENTRIES="${all.length}" TYPE="LIST" UUID="m1">${all.map((t) => `<ENTRY><PRIMARYKEY TYPE="TRACK" KEY="${esc(keyOf(t))}"></PRIMARYKEY></ENTRY>`).join('')}</PLAYLIST></NODE></SUBNODES></NODE></PLAYLISTS></NML>`,
)

// ---------- launch ----------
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
  args: [quiet.entry, '--force-device-scale-factor=1', `--user-data-dir=${ud}`, ...(flag('--fake-output') ? ['--disable-audio-output'] : [])],
  env: { ...process.env, ...quiet.env, PATH: `${join(skill, 'fake-bin')}:${process.env.PATH}`, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' },
})
const mainPid = app.process().pid
const page = await app.firstWindow()
const consoleErrors = []
page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && consoleErrors.push({ at: Date.now(), type: m.type(), text: m.text().slice(0, 300) }))
page.on('pageerror', (e) => consoleErrors.push({ at: Date.now(), type: 'pageerror', text: String(e).slice(0, 300) }))
await page.waitForLoadState('domcontentloaded')

// The packaged build sends this policy as a header (main/index.ts, only when app.isPackaged);
// the unpackaged build this script runs sends none, so it is put on here, word for word, and the
// page reloaded under it. The window is muted for the whole run.
const PACKAGED_CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: surco: https://i.discogs.com https://img.discogs.com https://*.bcbits.com https://*.dzcdn.net https://geo-media.beatport.com https://coverartarchive.org https://archive.org https://*.archive.org https://*.mzstatic.com",
  "media-src 'self' blob: surco:",
  "connect-src 'self' surco:",
].join('; ')
await app.evaluate(({ BrowserWindow, dialog, ipcMain, session }, csp) => {
  BrowserWindow.getAllWindows().forEach((w) => w.webContents.setAudioMuted(true))
  dialog.showMessageBox = async () => ({ response: 1 })
  for (const c of ['similar:status', 'similar:missing', 'similar:compute', 'similar:rank', 'similar:fit']) ipcMain.removeHandler(c)
  ipcMain.handle('similar:status', () => ({ state: 'ready' }))
  ipcMain.handle('similar:missing', () => [])
  ipcMain.handle('similar:compute', () => true)
  ipcMain.handle('similar:rank', () => [])
  ipcMain.handle('similar:fit', () => ({ seedVocal: true, rows: [] }))
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [csp] } })
  })
}, PACKAGED_CSP)
await page.reload()
await page.waitForLoadState('domcontentloaded')
const cdp = await page.context().newCDPSession(page)

// ---------- the tap, attached from outside ----------
// Runs before the app makes its mixer (made at the first track loaded). Whatever the app connects
// to a destination goes into a recorder instead: a splitter and a merger put the mix's two
// channels beside a ramp whose value is the context's frame, a ScriptProcessor copies the three
// out, and a zero gain sits before the real destination so nothing reaches the speakers. The ramp
// makes every recorded sample carry its exact frame, whatever the ScriptProcessor's own latency.
// The engine's own calls (buffer starts, stretcher schedules, buffers fed, markers) are logged by
// wrapping the Web Audio prototypes they go through.
function installTap() {
  if (window.__m) return
  const m = (window.__m = { worklets: [], ctxs: [], events: [], chunks: [], recording: false, csp: [], longtasks: [], media: [], addBytes: 0, frames: { last: 0, gaps: [] } })
  const now = () => performance.now()
  const log = (type, o = {}) => m.events.push({ type, t: now(), ...o })
  document.addEventListener('securitypolicyviolation', (e) => m.csp.push({ t: now(), dir: e.violatedDirective, uri: e.blockedURI }))
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) m.longtasks.push({ start: e.startTime, dur: e.duration }) }).observe({ entryTypes: ['longtask'] })
  } catch {}
  const tick = (t) => {
    if (m.frames.last && t - m.frames.last > 40) m.frames.gaps.push([m.frames.last, t - m.frames.last])
    m.frames.last = t
    m.frames.count = (m.frames.count ?? 0) + 1
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)

  const connect = AudioNode.prototype.connect
  const disconnect = AudioNode.prototype.disconnect
  const startBuffer = AudioBufferSourceNode.prototype.start
  const stopBuffer = AudioBufferSourceNode.prototype.stop
  const createBuffer = BaseAudioContext.prototype.createBuffer
  const N = 1 << 22
  const taps = new Map()
  const tapOf = (ctx) => {
    if (taps.has(ctx)) return taps.get(ctx)
    const sr = ctx.sampleRate
    const input = ctx.createGain()
    const split = ctx.createChannelSplitter(2)
    const merge = ctx.createChannelMerger(4)
    const rampBuf = createBuffer.call(ctx, 1, N, sr)
    const d = rampBuf.getChannelData(0)
    for (let i = 0; i < N; i++) d[i] = i
    const ramp = ctx.createBufferSource()
    ramp.buffer = rampBuf
    ramp.loop = true
    const sp = ctx.createScriptProcessor(16384, 4, 1)
    const mute = ctx.createGain()
    mute.gain.value = 0
    connect.call(input, split)
    connect.call(split, merge, 0, 0)
    connect.call(split, merge, 1, 1)
    connect.call(ramp, merge, 0, 2)
    connect.call(merge, sp)
    connect.call(sp, mute)
    connect.call(mute, ctx.destination)
    const rampStart = Math.ceil((ctx.currentTime + 0.02) * sr)
    startBuffer.call(ramp, rampStart / sr)
    const t = { ctx, input, sp, sr, rampStart, merge }
    sp.onaudioprocess = (e) => {
      if (!m.recording || m.tap !== t) return
      const ib = e.inputBuffer
      m.chunks.push([ib.getChannelData(0).slice(), ib.getChannelData(1).slice(), ib.getChannelData(2).slice(), ib.getChannelData(3).slice(), e.playbackTime])
    }
    taps.set(ctx, t)
    m.tap = t
    return t
  }
  m.ctx = () => m.tap?.ctx ?? null
  AudioNode.prototype.connect = function (dest, ...rest) {
    // An offline context renders into a buffer, not the speakers: it is left alone.
    if (dest instanceof AudioDestinationNode && dest.context instanceof AudioContext) {
      connect.call(this, tapOf(dest.context).input, ...rest)
      return dest
    }
    return connect.call(this, dest, ...rest)
  }
  AudioNode.prototype.disconnect = function (dest, ...rest) {
    if (dest instanceof AudioDestinationNode && dest.context instanceof AudioContext) return disconnect.call(this, tapOf(dest.context).input, ...rest)
    return disconnect.call(this, dest, ...rest)
  }
  const Ctx = window.AudioContext
  window.AudioContext = class extends Ctx {
    constructor(...a) {
      super(...a)
      const rec = { born: now(), states: [[now(), this.state]], sampleRate: this.sampleRate, baseLatency: this.baseLatency }
      m.ctxs.push(rec)
      this.addEventListener('statechange', () => rec.states.push([now(), this.state]))
    }
  }
  const Wn = window.AudioWorkletNode
  window.AudioWorkletNode = class extends Wn {
    constructor(c, name, o) {
      super(c, name, o)
      log('worklet', { name })
      // A processor let go of closes its port: one left running never does.
      this.port.addEventListener('close', () => log('worklet-closed', { name }))
      this.addEventListener('processorerror', (e) => log('processorerror', { name, message: String(e.message ?? e.error ?? e) }))
      // The worklet reports the input time it plays every 0.1 s; an analyser hung off its output
      // reads its level. Neither changes what it does.
      const node = this
      this.port.addEventListener('message', (e) => {
        if (e.data?.[0] === 'time') node.__time = e.data[1]
      })
      const an = c.createAnalyser()
      an.fftSize = 2048
      connect.call(this, an)
      m.worklets.push({ node, an, born: now() })
    }
  }
  AudioBufferSourceNode.prototype.start = function (when = 0, offset = 0, ...rest) {
    log('start', { when, offset, rate: this.playbackRate.value, dur: this.buffer?.duration, ctxNow: this.context.currentTime, loop: this.loop })
    return startBuffer.call(this, when, offset, ...rest)
  }
  AudioBufferSourceNode.prototype.stop = function (when = 0) {
    log('stop', { when, dur: this.buffer?.duration, ctxNow: this.context.currentTime })
    return stopBuffer.call(this, when)
  }
  BaseAudioContext.prototype.createBuffer = function (ch, len, sr) {
    log('createBuffer', { len, sr, ch, dur: len / sr })
    return createBuffer.call(this, ch, len, sr)
  }
  // The deck's loader makes the buffer its voice plays with the constructor, sized before the
  // stream comes.
  const Ab = window.AudioBuffer
  window.AudioBuffer = class extends Ab {
    constructor(o) {
      super(o)
      log('audioBuffer', { len: o.length, sr: o.sampleRate, dur: o.length / o.sampleRate })
    }
  }
  const onended = Object.getOwnPropertyDescriptor(AudioScheduledSourceNode.prototype, 'onended')
  Object.defineProperty(AudioScheduledSourceNode.prototype, 'onended', {
    configurable: true,
    get() { return onended.get.call(this) },
    set(fn) {
      const node = this
      onended.set.call(this, fn && node instanceof ConstantSourceNode ? function (e) { log('marker-ended', { ctxNow: node.context.currentTime }); return fn.call(this, e) } : fn)
    },
  })
  const startConst = ConstantSourceNode.prototype.start
  const stopConst = ConstantSourceNode.prototype.stop
  ConstantSourceNode.prototype.start = function (when = 0) { log('marker-start', { when, ctxNow: this.context.currentTime }); return startConst.call(this, when) }
  ConstantSourceNode.prototype.stop = function (when = 0) {
    try {
      return stopConst.call(this, when)
    } catch (e) {
      log('marker-stop-threw', { error: String(e) })
      throw e
    }
  }
  const post = MessagePort.prototype.postMessage
  // Each stretcher has its own port: what one holds is counted from its own buffers.
  const ports = new WeakMap()
  let portCount = 0
  MessagePort.prototype.postMessage = function (msg, ...rest) {
    if (Array.isArray(msg) && typeof msg[1] === 'string') {
      const kind = msg[1]
      const c = m.ctx()
      if (!ports.has(this)) ports.set(this, portCount++)
      const port = ports.get(this)
      if (kind === 'schedule') log('schedule', { ...msg[2], ctxNow: c?.currentTime, port })
      else if (kind === 'addBuffers') {
        const bytes = (msg[2] ?? []).reduce((s, a) => s + (a?.byteLength ?? 0), 0)
        m.addBytes += bytes
        log('addBuffers', { bytes, port })
      } else if (kind === 'dropBuffers') log('dropBuffers', { to: msg[2], port })
    }
    return post.call(this, msg, ...rest)
  }
  // Each decode is its own fetch: its end is logged with that fetch's id, so two decks loading
  // at once never count as each other's.
  const fetch0 = window.fetch
  let fetches = 0
  window.fetch = function (url, ...rest) {
    const u = String(url)
    if (!u.includes('pcm=')) return fetch0.call(this, url, ...rest)
    const id = ++fetches
    log('fetch', { id, url: u })
    // A step may hold decodes back, to see a deck while it decodes for as long as it needs.
    const held = m.holdDecodes ?? Promise.resolve()
    return held.then(() => fetch0.call(this, url, ...rest)).then((res) => {
      const body = res.body
      if (!body) return res
      const getReader = body.getReader.bind(body)
      body.getReader = (...a) => {
        const reader = getReader(...a)
        const read = reader.read.bind(reader)
        reader.read = (...b) =>
          read(...b).then((r) => {
            if (r.done) log('read-done', { id })
            return r
          })
        return reader
      }
      return res
    })
  }
  // The streamed voice hands its element to the context: that is where the script finds it.
  const fromElement = BaseAudioContext.prototype.createMediaElementSource ?? AudioContext.prototype.createMediaElementSource
  AudioContext.prototype.createMediaElementSource = function (el) {
    m.media.push(el)
    log('media-source')
    return fromElement.call(this, el)
  }

  // ---- helpers the script calls ----
  m.stamp = (label) => {
    const c = m.ctx()
    const out = c?.getOutputTimestamp?.()
    return { label, perf: now(), ctxNow: c?.currentTime ?? null, state: c?.state ?? null, outCtx: out?.contextTime ?? null, outPerf: out?.performanceTime ?? null, outputLatency: c?.outputLatency ?? null, baseLatency: c?.baseLatency ?? null }
  }
  m.press = (selector) => {
    const el = document.querySelector(selector)
    if (!el) throw new Error(`no ${selector}`)
    const s = m.stamp(selector)
    el.click()
    log('press', s)
    return s
  }
  m.attr = (selector, name) => document.querySelector(selector)?.getAttribute(name) ?? null
  m.setRange = (selector, v) => {
    const el = document.querySelector(selector)
    if (!el) throw new Error(`no ${selector}`)
    const s = m.stamp(selector)
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, String(v))
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
    log('range', { ...s, v })
    return s
  }
  // Each recording carries a pulse started at a frame chosen ahead of time, which a source started
  // in the future hits exactly: where it lands in the recording pins the recorder's frames to the
  // context's clock, whatever the ramp's own start did.
  m.rec = (on) => {
    if (on) {
      m.chunks = []
      const t = m.tap
      const pulse = t.ctx.createConstantSource()
      connect.call(pulse, t.merge, 0, 3)
      t.pulseFrame = Math.ceil(t.ctx.currentTime * t.sr) + Math.round(0.05 * t.sr)
      startConst.call(pulse, t.pulseFrame / t.sr)
      stopConst.call(pulse, (t.pulseFrame + 64) / t.sr)
    }
    m.recording = on
  }
  // The recording laid out on the context's frames, with any frame the recorder lost left as NaN.
  m.flat = () => {
    const t = m.tap
    const parts = []
    let broken = 0
    for (const [l, r, ramp, pulse, pt] of m.chunks) {
      const v = ramp[0]
      const len = ramp.length
      if (ramp[len - 1] !== (v + len - 1) % N && ramp[len - 1] !== v + len - 1) {
        broken++
        continue
      }
      if (v === 0 && ramp[len - 1] === 0) continue
      const approx = pt * t.sr
      const k = Math.round((approx - t.rampStart - v) / N)
      parts.push([t.rampStart + v + k * N, l, r, pulse])
    }
    if (!parts.length) return null
    let first = parts[0][0]
    const last = parts.at(-1)[0] + parts.at(-1)[1].length
    const L = new Float32Array(last - first).fill(Number.NaN)
    const Rr = new Float32Array(last - first).fill(Number.NaN)
    for (const [a, l, r] of parts) {
      L.set(l, a - first)
      Rr.set(r, a - first)
    }
    let lost = 0
    for (let i = 0; i < L.length; i++) if (Number.isNaN(L[i])) lost++
    let cal = null
    for (const [a, , , pulse] of parts) {
      const i = pulse.findIndex((v) => v > 0.5)
      if (i >= 0) {
        cal = a + i - t.pulseFrame
        break
      }
    }
    if (cal !== null) first -= cal
    m.lastFlat = { first, L, R: Rr, sr: t.sr, lost, broken }
    return { first, frames: L.length, lost, broken, sr: t.sr, calibrationFrames: cal }
  }
  const chan = (c) => (c === 0 ? m.lastFlat.L : m.lastFlat.R)
  // Energy centroid of each click, in absolute context frames.
  m.clicks = (c, fromAbs = -Infinity, toAbs = Infinity, rel = 0.25) => {
    const { first, sr } = m.lastFlat
    const x = chan(c)
    let peak = 0
    for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > peak) peak = Math.abs(x[i])
    const thr = Math.max(0.01, peak * rel)
    const out = []
    const back = Math.round(0.004 * sr)
    const ahead = Math.round(0.008 * sr)
    let i = Math.max(0, Math.ceil(fromAbs - first))
    const end = Math.min(x.length, Math.floor(toAbs - first))
    while (i < end) {
      if (Math.abs(x[i]) > thr) {
        let e = 0
        let s = 0
        let pk = 0
        for (let j = Math.max(0, i - back); j < Math.min(x.length, i + ahead); j++) {
          const v = x[j] * x[j]
          if (!Number.isFinite(v)) continue
          e += v
          s += v * j
          pk = Math.max(pk, Math.abs(x[j]))
        }
        out.push({ at: first + s / e, peak: pk })
        i += Math.round(0.15 * sr)
      } else i++
    }
    return { peak, thr, clicks: out }
  }
  // Each kick's onset, in absolute context frames, by cross-correlating what was heard with the kick
  // a perfect key lock plays (`ideal`, from its onset). A kick counts where the sound rises over
  // the threshold out of 30 ms of quiet before its own first 6 ms, so the tail of a kick cut by a
  // jump is not one.
  m.kicks = (c, fromAbs, toAbs, ideal, rel = 0.25) => {
    const { first, sr } = m.lastFlat
    const x = chan(c)
    let peak = 0
    for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > peak) peak = Math.abs(x[i])
    const thr = Math.max(0.01, peak * rel)
    const score = (at) => {
      let s = 0
      for (let k = 0; k < ideal.length; k++) {
        const v = x[at + k]
        if (Number.isFinite(v)) s += v * ideal[k]
      }
      return s
    }
    const quiet = Math.round(0.036 * sr)
    const attack = Math.round(0.006 * sr)
    const out = []
    let i = Math.max(quiet, Math.ceil(fromAbs - first))
    const end = Math.min(x.length, Math.floor(toAbs - first))
    while (i < end) {
      if (Math.abs(x[i]) <= thr) {
        i++
        continue
      }
      let before = 0
      for (let j = i - quiet; j < i - attack; j++) if (Math.abs(x[j]) > before) before = Math.abs(x[j])
      if (before < thr / 2) {
        let best = i - 400
        let bestScore = score(best)
        for (let at = i - 399; at <= i + 100; at++) {
          const s = score(at)
          if (s > bestScore) {
            bestScore = s
            best = at
          }
        }
        const [a, b, d] = [score(best - 1), bestScore, score(best + 1)]
        const den = a - 2 * b + d
        out.push({ at: first + best + (den < 0 ? (0.5 * (a - d)) / den : 0), peak: bestScore })
      }
      i += Math.round(0.15 * sr)
    }
    return { peak, thr, clicks: out, recorded: { from: first, to: first + x.length } }
  }
  m.onset = (c, fromAbs, thr = 0.02) => {
    const { first } = m.lastFlat
    const x = chan(c)
    for (let i = Math.max(0, Math.ceil(fromAbs - first)); i < x.length; i++) if (Math.abs(x[i]) > thr) return first + i
    return null
  }
  m.steps = (c, fromAbs, toAbs) => {
    const { first } = m.lastFlat
    const x = chan(c)
    let max = 0
    let at = null
    for (let i = Math.max(1, Math.ceil(fromAbs - first)); i < Math.min(x.length, toAbs - first); i++) {
      const d = Math.abs(x[i] - x[i - 1])
      if (d > max) {
        max = d
        at = first + i
      }
    }
    return { max, at }
  }
  // Root mean square in 1 ms windows: the lowest and highest over a stretch.
  m.rms = (c, fromAbs, toAbs) => {
    const { first, sr } = m.lastFlat
    const x = chan(c)
    const w = Math.round(sr / 1000)
    let lo = Infinity
    let hi = 0
    for (let a = Math.max(0, Math.ceil(fromAbs - first)); a + w <= Math.min(x.length, toAbs - first); a += w) {
      let s = 0
      for (let j = a; j < a + w; j++) s += x[j] * x[j]
      const v = Math.sqrt(s / w)
      lo = Math.min(lo, v)
      hi = Math.max(hi, v)
    }
    return { lo, hi }
  }
  m.silence = (c, fromAbs, toAbs, thr = 0.02) => {
    const { first } = m.lastFlat
    const x = chan(c)
    let best = 0
    let run = 0
    let bestEnd = null
    for (let i = Math.max(0, Math.ceil(fromAbs - first)); i < Math.min(x.length, toAbs - first); i++) {
      if (Math.abs(x[i]) < thr) run++
      else {
        if (run > best) {
          best = run
          bestEnd = first + i
        }
        run = 0
      }
    }
    if (run > best) {
      best = run
      bestEnd = first + Math.min(x.length, toAbs - first)
    }
    return { frames: best, endAbs: bestEnd }
  }
  m.eventsSince = (t, type) => m.events.filter((e) => e.t >= t && (!type || e.type === type))
  m.workletState = () =>
    m.worklets.map(({ node, an, born }) => {
      const d = new Float32Array(2048)
      an.getFloatTimeDomainData(d)
      return { born, inputTime: node.__time ?? null, rms: Math.sqrt(d.reduce((s, v) => s + v * v, 0) / d.length) }
    })
}
await page.evaluate(installTap)

// ---------- driving helpers ----------
const sleep = (ms) => page.waitForTimeout(ms)
const ev = (fn, arg) => page.evaluate(fn, arg)
const press = (sel) => ev((s) => window.__m.press(s), sel)
const attr = (sel, a) => ev(([s, n]) => window.__m.attr(s, n), [sel, a])
const perfNow = () => ev(() => performance.now())
const deckSel = (d) => `[data-testid="mix-deck-${d}"]`
const sel = {
  play: (d) => `${deckSel(d)} [data-testid="cues-play"]`,
  cue: (d) => `${deckSel(d)} [data-testid="mix-cue"]`,
  pad: (d, letter = 'A') => `[data-testid="mix-cues-${d}"] [data-testid="mix-pad-${letter}"]`,
  // Each deck's tempo column is its own element, mirrored beside the mixer.
  keyLock: (d) => `[data-testid="mix-tempo-column-${d}"] [data-testid="mix-key-lock"]`,
  tempo: (d) => `[data-testid="mix-tempo-column-${d}"] [data-testid="mix-tempo"]`,
  sync: (d) => `[data-testid="mix-tempo-column-${d}"] [data-testid="mix-sync"]`,
  loop: (d) => `${deckSel(d)} [data-testid="mix-loop"]`,
  loopHalve: (d) => `${deckSel(d)} [data-testid="mix-loop-halve"]`,
  jumpAhead: (d) => `${deckSel(d)} [data-testid="mix-jump-ahead"]`,
  jumpSize: (d) => `${deckSel(d)} [data-testid="mix-jump-size"]`,
  quantize: '[data-testid="mix-quantize"]',
}
const pressed = async (s) => (await attr(s, 'aria-pressed')) === 'true'
const setPressed = async (s, on) => {
  if ((await pressed(s)) !== on) await press(s)
  await sleep(150)
  if ((await pressed(s)) !== on) throw new Error(`${s} did not turn ${on ? 'on' : 'off'}`)
}
const stopDeck = async (d) => {
  if (await pressed(sel.play(d))) await press(sel.play(d))
  await sleep(200)
}
// The follower first: a master stopped while the other deck plays hands the master over, as a
// CDJ does, and every case here needs A to stay the master.
const stopBoth = async () => {
  await stopDeck('b')
  await stopDeck('a')
}
const setTempo = async (d, pct) => {
  await ev(([s, v]) => window.__m.setRange(s, v), [sel.tempo(d), pct])
  await sleep(200)
}
const sampleMetrics = () =>
  app.evaluate(({ app, BrowserWindow }) => {
    const rpid = BrowserWindow.getAllWindows()[0].webContents.getOSProcessId()
    return app.getAppMetrics().map((p) => ({ pid: p.pid, type: p.type, name: p.name ?? p.serviceName ?? '', cpu: p.cpu.percentCPUUsage, wsMB: p.memory.workingSetSize / 1024, renderer: p.pid === rpid }))
  })
const gc = async () => {
  await cdp.send('HeapProfiler.collectGarbage')
  await sleep(300)
  await cdp.send('HeapProfiler.collectGarbage')
}
const rendererMem = async () => {
  const ms = await sampleMetrics()
  const r = ms.find((p) => p.renderer)
  const heap = await cdp.send('Runtime.getHeapUsage')
  const pm = await ev(() => ({ used: performance.memory.usedJSHeapSize / 1048576, total: performance.memory.totalJSHeapSize / 1048576 }))
  // The decoded tracks live in array buffers outside the JS heap: backingStorageSize counts them.
  return { rssMB: r?.wsMB, heapUsedMB: heap.usedSize / 1048576, arrayBufferStorageMB: (heap.backingStorageSize ?? 0) / 1048576, perfMemUsedMB: pm.used }
}
const stats = (xs) => {
  if (!xs.length) return { n: 0 }
  const n = xs.length
  const mean = xs.reduce((a, b) => a + b, 0) / n
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / n)
  const r = (v) => Math.round(v * 1000) / 1000
  return { n, mean: r(mean), sd: r(sd), min: r(Math.min(...xs)), max: r(Math.max(...xs)), maxAbs: r(Math.max(...xs.map(Math.abs))) }
}
// A deck's track is in memory once the decode of that track's own file has ended.
const deckCreated = (sinceT, track) =>
  ev(([t, file]) => {
    const es = window.__m.eventsSince(t)
    const own = es.filter((e) => e.type === 'fetch' && e.url.includes(encodeURIComponent(file)))
    return es.filter((e) => e.type === 'read-done' && own.some((f) => f.id === e.id))
  }, [sinceT, track.file])

const loopBeats = async (d) => ((await page.locator(`${deckSel(d)} [data-testid="mix-loop"]`).textContent()) ?? '').match(/([\d/]+)\s*$/)?.[1] ?? null
const rowOf = (title) => page.locator('[data-testid="track-row"]', { hasText: title }).first()
const loadOn = async (t, deck, { wait = true } = {}) => {
  // The same track put on its own deck again is not loaded again: there is nothing to wait for.
  if (wait && ((await page.locator(`[data-testid="mix-title-${deck}"]`).textContent().catch(() => '')) ?? '').includes(t.title)) return perfNow()
  // The list shows a file's own tags, and these files have none: each row reads its file name.
  await rowOf(t.title).click({ timeout: 8000 })
  const since = await perfNow()
  await page.keyboard.press(deck === 'a' ? 'Shift+Enter' : 'Enter')
  if (wait) await waitLoaded(t, since)
  return since
}
const waitLoaded = async (t, since, timeout = 30000) => {
  const end = Date.now() + timeout
  const streamed = t.secs > 660
  for (;;) {
    if (streamed) {
      const ready = await ev((s) => window.__m.events.some((e) => e.t >= s && e.type === 'media-source') && window.__m.media.at(-1).readyState >= 1, since)
      if (ready) return
    } else if ((await deckCreated(since, t)).length) {
      await sleep(300)
      return
    }
    if (Date.now() > end) throw new Error(`${t.title} did not load in ${timeout} ms`)
    await sleep(100)
  }
}
const recStart = () => ev(() => window.__m.rec(true))
const recStop = async () => {
  const f = await ev(() => {
    window.__m.rec(false)
    return window.__m.flat()
  })
  if (!f) throw new Error('nothing recorded')
  if (f.lost || f.broken) note(`recording lost ${f.lost} frames, ${f.broken} broken chunks`)
  R.calibrationFrames = [...(R.calibrationFrames ?? []), f.calibrationFrames]
  return f
}
const clicks = (c, from, to, rel) => ev(([c, f, t, r]) => window.__m.clicks(c, f ?? -Infinity, t ?? Infinity, r), [c, from, to, rel])
// The first 90 ms of the kick, where its timing is, keeps the correlation quick. A kick the
// recording begins or ends inside is not timed: it correlates at a fraction of the others and lands
// anywhere. Any other kick is, cut or not, so a start that loses the head of its kick fails the
// row; the ones cut are counted.
const kicks = async (c, from, to, rate) => {
  const sr = await ctxRate()
  const ideal = Array.from(kickWave(rate, sr).subarray(0, Math.round(0.09 * sr)))
  const found = await ev(([c, f, t, k]) => window.__m.kicks(c, f ?? -Infinity, t ?? Infinity, k), [c, from, to, ideal])
  const length = (KICK.sec * sr) / rate
  const inside = found.clicks.filter((k) => k.at >= found.recorded.from + length && k.at + length <= found.recorded.to)
  const scores = inside.map((k) => k.peak).sort((x, y) => x - y)
  const median = scores[Math.floor(scores.length / 2)] ?? 0
  return { ...found, clicks: inside, atEdges: found.clicks.length - inside.length, cut: inside.filter((k) => k.peak < median / 2).length }
}
// Under key lock the kick tracks, timed by cross-correlation; plain, the click tracks, by their
// energy centroid, exact for a voice that plays the file as it is.
const beatTracks = (lock) => (lock ? { a: T.ka, b: T.kb } : { a: T.a, b: T.b })
const heard = (lock, c, from, to, rate) => (lock ? kicks(c, from, to, rate) : clicks(c, from, to))
const step = async (name, fn) => {
  if (!wants(name)) return
  console.log(`— ${name}`)
  const t0 = Date.now()
  const logged0 = consoleErrors.length
  try {
    R[name] = await fn()
  } catch (e) {
    R[name] = { failed: String(e?.stack ?? e).slice(0, 800) }
    console.log(`  ${name} FAILED`, String(e).slice(0, 300))
    await page.screenshot({ path: join(tmpdir(), `surco-measure-${name}.png`) }).catch(() => {})
  }
  // A start the context caught up with is moved by the engine and says so: how often the lead
  // was not enough, and by how much.
  const late = consoleErrors
    .slice(logged0)
    .map((e) => e.text.match(/^mix deck: start re-anchored, ([\d.]+) ms late/)?.[1])
    .filter(Boolean)
    .map(Number)
  if (late.length) console.log(`  ${name}: ${late.length} starts re-anchored, worst ${Math.max(...late)} ms`)
  R[name] = { ...(R[name] ?? {}), reanchored: { n: late.length, worstMs: late.length ? Math.max(...late) : 0 }, tookSec: Math.round((Date.now() - t0) / 1000) }
  save()
}
// Offsets between deck A's kicks (left) and deck B's (right), in ms: B minus A, nearest pairs.
const pairOffsets = (a, b, sr) =>
  a.map((x) => {
    let best = null
    for (const y of b) if (best === null || Math.abs(y.at - x.at) < Math.abs(best)) best = y.at - x.at
    return best
  }).filter((d) => d !== null && Math.abs(d) < 0.1 * sr).map((d) => (d / sr) * 1000)
const ctxRate = () => ev(() => window.__m.ctx()?.sampleRate ?? null)
// What the stretcher fed most lately holds, in MB: the buffers fed to its port, less those its
// drops let go of (whole chunks, up to the buffer second asked).
const stretcherHeldMB = () =>
  ev(() => {
    const sr = window.__m.ctx()?.sampleRate ?? 44100
    const ports = new Map()
    let last = null
    for (const e of window.__m.events) {
      if ((e.type !== 'addBuffers' && e.type !== 'dropBuffers') || e.port === undefined) continue
      const p = ports.get(e.port) ?? { chunks: [], end: 0 }
      ports.set(e.port, p)
      if (e.type === 'addBuffers') {
        const sec = e.bytes / 8 / sr
        p.chunks.push({ end: p.end + sec, bytes: e.bytes })
        p.end += sec
        last = e.port
      } else p.chunks = e.to === undefined ? [] : p.chunks.filter((c) => c.end > e.to + 1e-9)
    }
    const p = ports.get(last)
    return p ? Math.round((p.chunks.reduce((s, c) => s + c.bytes, 0) / 1048576) * 10) / 10 : null
  })

// ---------- open the player ----------
// Tall enough for the playlist's 13 rows to be on screen at once.
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1440, 1200))
await page.getByTestId('source-rail-traktor').click({ timeout: 60000 })
await sleep(2500)
await page.getByText('Measure', { exact: true }).first().click({ timeout: 20000 })
await page.locator('[data-testid="track-row"]').first().waitFor({ timeout: 60000 })
await sleep(1500)
await page.locator('[data-testid="player-switch-player"]').click({ timeout: 10000 })
await sleep(2500)

await step('env', async () => {
  const inline = await ev(() => {
    window.__inlineRan = false
    const s = document.createElement('script')
    s.textContent = 'window.__inlineRan = true'
    document.head.appendChild(s)
    s.remove()
    return window.__inlineRan
  })
  const f0 = await ev(() => window.__m.frames.count ?? 0)
  await sleep(2000)
  const f1 = await ev(() => window.__m.frames.count ?? 0)
  const fps = (f1 - f0) / 2
  return {
    packagedCspHeaderActive: !inline,
    rafPerSecHiddenWindow: fps,
    visibility: await ev(() => document.visibilityState),
    baseURI: await ev(() => document.baseURI),
  }
})
if ((R.env?.rafPerSecHiddenWindow ?? 60) < 30) {
  // A window never shown may have its frames throttled; a DJ's window is on screen, so frames run.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setBackgroundThrottling(false))
  note('frames were throttled in the hidden window: background throttling turned off for the run')
}

await step('cpuIdle', async () => {
  await sampleMetrics()
  await sleep(5000)
  return { idleNothingLoaded: await sampleMetrics() }
})

// ---------- memory and decode ----------
const memoryDuring = async (fn) => {
  let peak = 0
  let on = true
  const poll = (async () => {
    while (on) {
      const ms = await sampleMetrics()
      peak = Math.max(peak, ms.find((p) => p.renderer)?.wsMB ?? 0)
      await new Promise((r) => setTimeout(r, 50))
    }
  })()
  const out = await fn()
  await sleep(800)
  on = false
  await poll
  return { out, peakRssMB: peak }
}
const decodeOf = async (since) =>
  ev((s) => {
    const es = window.__m.eventsSince(s)
    const fetch = es.find((e) => e.type === 'fetch')
    const done = fetch && es.find((e) => e.type === 'read-done' && e.id === fetch.id)
    const built = fetch && es.find((e) => e.type === 'audioBuffer' && e.t >= fetch.t && e.dur > 60)
    const gaps = window.__m.frames.gaps.filter(([t]) => t >= s).map(([, g]) => g)
    const longs = window.__m.longtasks.filter((l) => l.start >= s).map((l) => l.dur)
    return {
      pressToFetchMs: fetch ? fetch.t - s : null,
      fetchToStreamEndMs: fetch && done ? done.t - fetch.t : null,
      pressToStorageMs: built ? built.t - s : null,
      storageSec: built ? built.dur : null,
      pressToDecodedMs: done ? done.t - s : null,
      longestFrameGapMs: gaps.length ? Math.max(...gaps) : 0,
      frameGapsOver40ms: gaps.length,
      longTasksMs: longs,
    }
  }, since)

await step('memory', async () => {
  await gc()
  const base = await rendererMem()
  const ten = await memoryDuring(async () => {
    const since = await loadOn(T.ten, 'a')
    return since
  })
  const tenDecode = await decodeOf(ten.out)
  await sleep(2000)
  await gc()
  const withTen = await rendererMem()
  const sr = await ctxRate()
  const e1 = await memoryDuring(() => loadOn(T.e1, 'a'))
  const e1Decode = await decodeOf(e1.out)
  await sleep(2000)
  await gc()
  const oneSeven = await rendererMem()
  const e2 = await memoryDuring(() => loadOn(T.e2, 'b'))
  const e2Decode = await decodeOf(e2.out)
  await sleep(2000)
  await gc()
  const twoSeven = await rendererMem()
  const ctxInfo = await ev(() => window.__m.ctxs.map((c) => ({ ...c })))
  return {
    contextSampleRate: sr,
    contexts: ctxInfo,
    base,
    ten48k: { peakRssMB: ten.peakRssMB, steady: withTen, deltaRssMB: withTen.rssMB - base.rssMB, decode: tenDecode },
    sevenA: { peakRssMB: e1.peakRssMB, steady: oneSeven, decode: e1Decode },
    sevenB: { peakRssMB: e2.peakRssMB, steady: twoSeven, decode: e2Decode },
    twoSevenDeltaRssMB: twoSeven.rssMB - base.rssMB,
    perDeckSevenRssMB: (twoSeven.rssMB - base.rssMB) / 2,
    perDeckSevenStorageMB: (twoSeven.arrayBufferStorageMB - base.arrayBufferStorageMB) / 2,
    tenStorageDeltaMB: withTen.arrayBufferStorageMB - base.arrayBufferStorageMB,
    stereoFloatOf10minMB: (600 * sr * 8) / 1048576,
    stereoFloatOf7minMB: (420 * sr * 8) / 1048576,
  }
})

// Where the renderer's memory sits with the two 7 min decks loaded, by Chromium's own allocators
// (a memory-infra dump through the page's DevTools session): what the decoded tracks hold against
// whatever else is resident.
// A track of unknown length is given room for 661 s: whether room never written is resident.
await step('room', async () => {
  await stopBoth()
  await gc()
  const base = await rendererMem()
  const sr = await ev(() => {
    const sr = window.__m.ctx()?.sampleRate ?? 44100
    window.__room = new AudioBuffer({ numberOfChannels: 2, length: 661 * sr, sampleRate: sr })
    return sr
  })
  await gc()
  const made = await rendererMem()
  await ev(() => {
    for (let c = 0; c < 2; c++) window.__room.getChannelData(c).fill(0.25, 0, 60 * window.__room.sampleRate)
  })
  await gc()
  const sixty = await rendererMem()
  await ev(() => {
    for (let c = 0; c < 2; c++) window.__room.getChannelData(c).fill(0.25)
  })
  await gc()
  const whole = await rendererMem()
  await ev(() => {
    window.__room = null
  })
  await gc()
  const after = await rendererMem()
  const mb = (sec) => (sec * sr * 2 * 4) / 1048576
  return {
    roomMB: mb(661),
    untouchedRssMB: made.rssMB - base.rssMB,
    written60sRssMB: sixty.rssMB - base.rssMB,
    expected60sMB: mb(60),
    writtenWholeRssMB: whole.rssMB - base.rssMB,
    releasedRssMB: after.rssMB - base.rssMB,
  }
})

await step('memoryBreakdown', async () => {
  await loadOn(T.e1, 'a')
  await loadOn(T.e2, 'b')
  await sleep(2000)
  await gc()
  const events = []
  const collect = (e) => events.push(...e.value)
  cdp.on('Tracing.dataCollected', collect)
  const done = new Promise((r) => cdp.once('Tracing.tracingComplete', r))
  await cdp.send('Tracing.start', { traceConfig: { includedCategories: ['disabled-by-default-memory-infra'], memoryDumpConfig: { triggers: [] } }, transferMode: 'ReportEvents' })
  await sleep(500)
  await cdp.send('Tracing.requestMemoryDump', { deterministic: true, levelOfDetail: 'detailed' })
  await sleep(500)
  await cdp.send('Tracing.end')
  await done
  cdp.off('Tracing.dataCollected', collect)
  const mb = (hex) => (hex ? Number.parseInt(hex, 16) / 1048576 : 0)
  const out = {}
  for (const e of events.filter((e) => e.ph === 'v' && e.args?.dumps)) {
    const d = e.args.dumps
    const top = {}
    for (const [name, a] of Object.entries(d.allocators ?? {})) {
      const size = mb(a.attrs?.size?.value)
      if (size < 1) continue
      const depth = name.split('/').length
      if (depth <= 3) top[name] = Math.round(size * 10) / 10
    }
    out[e.pid] = { residentMB: mb(d.process_totals?.resident_set_bytes), privateFootprintMB: mb(d.process_totals?.private_footprint_bytes), allocatorsMB: top }
  }
  return { byPid: out }
})

await step('cpuLoaded', async () => {
  await stopBoth()
  await sleep(5000)
  const state = await ev(() => window.__m.ctx()?.state)
  await sampleMetrics()
  await sleep(5000)
  return { contextState: state, restingTwoLoaded: await sampleMetrics() }
})

await step('cpuPlaying', async () => {
  const out = {}
  for (const [name, lock, tempo] of [['plainBoth', false, 0], ['lockedBoth', true, 3.4]]) {
    await stopBoth()
    await setPressed(sel.keyLock('a'), lock)
    await setPressed(sel.keyLock('b'), lock)
    await setTempo('a', tempo)
    await press(sel.play('a'))
    await sleep(300)
    await press(sel.play('b'))
    await sleep(1500)
    await sampleMetrics()
    await sleep(5000)
    out[name] = await sampleMetrics()
  }
  // Each deck keeps a stretcher connected even when its plain voice plays. What one idle node
  // costs is measured by adding 8 more, idle, to the mixer's own context for 5 s.
  await setTempo('a', 0)
  await setPressed(sel.keyLock('a'), false)
  await setPressed(sel.keyLock('b'), false)
  await sleep(500)
  await sampleMetrics()
  await sleep(5000)
  const before = await sampleMetrics()
  await ev(() => {
    const ctx = window.__m.ctx()
    const sink = ctx.createGain()
    sink.gain.value = 0
    sink.connect(ctx.destination)
    window.__idle = Array.from({ length: 8 }, () => {
      const n = new AudioWorkletNode(ctx, 'signalsmith-stretch', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] })
      n.connect(sink)
      return n
    })
  })
  await sampleMetrics()
  await sleep(5000)
  const withIdle = await sampleMetrics()
  await ev(() => window.__idle.forEach((n) => n.disconnect()))
  out.plainBothAgain = before
  out.plainBothPlus8IdleStretchers = withIdle
  await stopBoth()
  return out
})

// ---------- ffmpeg left behind ----------
const deckFfmpegs = () => {
  const rows = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,args='], { encoding: 'utf8' }).split('\n').map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean)
  const kids = new Map()
  for (const [, pid, ppid] of rows) kids.set(ppid, [...(kids.get(ppid) ?? []), pid])
  const tree = new Set([String(mainPid)])
  for (let grew = true; grew; ) {
    grew = false
    for (const p of [...tree]) for (const k of kids.get(p) ?? []) if (!tree.has(k)) { tree.add(k); grew = true }
  }
  const mine = rows.filter(([, pid, , args]) => tree.has(pid) && /ffmpeg/.test(args))
  return { deck: mine.filter(([, , , a]) => /f32le/.test(a)).length, other: mine.filter(([, , , a]) => !/f32le/.test(a)).length }
}
await step('ffmpeg', async () => {
  const watch = async (ms) => {
    const seen = []
    const end = Date.now() + ms
    while (Date.now() < end) {
      seen.push(deckFfmpegs().deck)
      await new Promise((r) => setTimeout(r, 100))
    }
    return seen
  }
  const before = deckFfmpegs()
  await loadOn(T.ten, 'a', { wait: false })
  await sleep(150)
  await loadOn(T.e1, 'a', { wait: false })
  await sleep(150)
  const replaced = await watch(300)
  await loadOn(T.a, 'a', { wait: false })
  const during = await watch(6000)
  const afterReplace = deckFfmpegs()
  // Leaving the player while a deck decodes unmounts the decks.
  await loadOn(T.ten, 'b', { wait: false })
  await sleep(200)
  const mid = deckFfmpegs()
  await page.locator('[data-testid="player-switch-list"]').click({ timeout: 10000 })
  const left = await watch(3000)
  await page.locator('[data-testid="player-switch-player"]').click({ timeout: 10000 })
  await sleep(1500)
  return { before, replacedWithin300ms: replaced, duringNextLoad: during.filter((v, i) => i % 5 === 0), afterReplace, midLoadBeforeLeaving: mid, afterLeavingPlayer: left.filter((v, i) => i % 5 === 0), endCount: deckFfmpegs() }
})

// ---------- sync ----------
await step('sync', async () => {
  const out = { cases: [] }
  const cases = locks.flatMap((lock) => [0, 1.9, 3.4, -4].map((tempo) => ({ lock, tempo, matched: false })))
  if (locks.includes(true)) cases.push({ lock: true, tempo: 0, matched: true })
  for (const { lock, tempo, matched } of cases) {
      const tracks = matched ? { a: T.ka, b: T.kc } : beatTracks(lock)
      await stopBoth()
      await loadOn(tracks.a, 'a')
      await loadOn(tracks.b, 'b')
      const sr = await ctxRate()
      out.sr = sr
      await setPressed(sel.quantize, true)
      await setPressed(sel.keyLock('a'), lock)
      await setPressed(sel.keyLock('b'), lock)
      await setTempo('a', tempo)
      const syncOnB = await attr(sel.sync('b'), 'aria-pressed')
      const masterA = await attr('[data-testid="mix-tempo-column-a"] [data-testid="mix-master"]', 'aria-pressed')
      const since = await perfNow()
      await press(sel.pad('a'))
      await sleep(1000)
      await press(sel.pad('b'))
      await sleep(300)
      const recording = await perfNow()
      await recStart()
      await sleep(20500)
      const f = await recStop()
      // B follows A's tempo: A's 120 BPM moved by the tempo, on B's own.
      const a = await heard(lock, 0, undefined, undefined, 1 + tempo / 100)
      const b = await heard(lock, 1, undefined, undefined, (120 * (1 + tempo / 100)) / tracks.b.bpm)
      // Each change of voice is a crossfade and, to the stretcher, a fresh start: while both play
      // steady, a stretcher turned on or off, or a plain source started without a seek, is one.
      const swaps = await ev((t) => {
        const es = window.__m.eventsSince(t)
        const was = new Map()
        let toggles = 0
        for (const e of es.filter((e) => e.type === 'schedule' && e.port !== undefined)) {
          if (was.has(e.port) && was.get(e.port) !== !!e.active) toggles++
          was.set(e.port, !!e.active)
        }
        return { stretcherToggles: toggles, stretcherStarts: es.filter((e) => e.type === 'schedule' && e.active).length, plainStarts: es.filter((e) => e.type === 'start').length }
      }, recording)
      const offs = pairOffsets(a.clicks, b.clicks, sr)
      const intervalsA = a.clicks.slice(1).map((c, i) => ((c.at - a.clicks[i].at) / sr) * 1000)
      const intervalsB = b.clicks.slice(1).map((c, i) => ((c.at - b.clicks[i].at) / sr) * 1000)
      const engine = await ev((t) => {
        const es = window.__m.eventsSince(t)
        const count = (k) => es.filter((e) => e.type === k).length
        return { starts: count('start'), schedules: count('schedule'), addBuffers: count('addBuffers'), drops: count('dropBuffers'), lastSchedules: es.filter((e) => e.type === 'schedule').slice(-3), firstStarts: es.filter((e) => e.type === 'start' || e.type === 'press' || (e.type === 'schedule' && e.active)).slice(0, 8).map(({ type, when, offset, rate, ctxNow, output, input, label }) => ({ type, when, offset, rate, ctxNow, output, input, label })) }
      }, since)
      out.cases.push({
        lock, tempo, matched, swaps, method: lock ? 'kick cross-correlation' : 'click centroid', recordedSec: f.frames / sr, lostFrames: f.lost,
        offsetsMs: stats(offs),
        firstSecondMs: stats(offs.slice(0, 2)),
        afterFirstSecondMs: stats(offs.slice(2)),
        beatAms: stats(intervalsA), beatBms: stats(intervalsB), expectedBeatMs: 500 / (1 + tempo / 100), syncOnB, masterA, engine,
        tempoText: { a: await attr(sel.tempo('a'), 'aria-valuetext'), b: await attr(sel.tempo('b'), 'aria-valuetext') },
        peaks: { a: a.peak, b: b.peak },
        // How whole each deck's first kicks are: a start that came too late loses the head of its
        // first one.
        firstScores: { a: a.clicks.slice(0, 3).map((c) => c.peak), b: b.clicks.slice(0, 3).map((c) => c.peak) },
        kicksAtEdges: { a: a.atEdges ?? 0, b: b.atEdges ?? 0 },
        cutKicks: { a: a.cut ?? 0, b: b.cut ?? 0 },
      })
      console.log('  sync', lock ? '♪on ' : '♪off', tempo, matched ? 'matched' : '', JSON.stringify(out.cases.at(-1).offsetsMs), JSON.stringify(swaps))
  }
  await stopBoth()
  await setTempo('a', 0)
  return out
})

// ---------- why a locked voice may be silent ----------
// A bare stretch node in the mixer's own context, spoken to over its port the way the library
// does, fed a 1 kHz tone, read through an analyser: (a) wired to the output from the start, (b)
// created and left unconnected for a second first, (c) behind a gain wired later, as the deck's
// locked voice is (its channel goes on the mixer only at the first PLAY).
await step('stretchProbe', async () => {
  await loadOn(T.a, 'a')
  return ev(async () => {
    const ctx = window.__m.ctx()
    await ctx.resume()
    const sr = ctx.sampleRate
    const tone = new Float32Array(sr * 10)
    for (let i = 0; i < tone.length; i++) tone[i] = 0.25 * Math.sin((2 * Math.PI * 1000 * i) / sr)
    const wait = (ms) => new Promise((r) => setTimeout(r, ms))
    const make = async () => {
      const n = new AudioWorkletNode(ctx, 'signalsmith-stretch', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] })
      await new Promise((r) => { n.port.onmessage = (e) => { if (e.data[0] === 'ready') r() } })
      return n
    }
    const feed = (n, input) => {
      n.port.postMessage([1, 'addBuffers', [tone.slice(), tone.slice()]])
      n.port.postMessage([2, 'schedule', { output: ctx.currentTime, active: true, input, rate: 1.034, semitones: 0, loopStart: 0, loopEnd: 0 }])
    }
    // The mixer puts its context to sleep 3 s after the decks stop: each reading wakes it first.
    const level = async (node) => {
      await ctx.resume()
      const an = ctx.createAnalyser()
      an.fftSize = 2048
      node.connect(an)
      const sink = ctx.createGain()
      sink.gain.value = 0
      an.connect(sink).connect(ctx.destination)
      await wait(600)
      const d = new Float32Array(2048)
      an.getFloatTimeDomainData(d)
      if (ctx.state !== 'running') return `context ${ctx.state}`
      return Math.sqrt(d.reduce((s, v) => s + v * v, 0) / d.length)
    }
    const out = {}
    const a = await make()
    feed(a, 1)
    out.wiredAtOnce = await level(a)
    const b = await make()
    feed(b, 1)
    await wait(1000)
    out.unconnectedFor1s = await level(b)
    const c = await make()
    const g = ctx.createGain()
    c.connect(g)
    feed(c, 1)
    await wait(1000)
    out.behindGainWiredLater = await level(g)
    const d2 = await make()
    await wait(1000)
    feed(d2, 1)
    out.fedAfter1sUnconnected = await level(d2)
    const e = await make()
    const e2 = await make()
    feed(e, 1)
    const wiredLate = level(e2)
    await wait(1000)
    feed(e2, 1)
    out.wiredAtOnceFedAfter1s = await level(e2)
    await wiredLate
    out.wiredAtOnceRepeat = await (async () => { const n = await make(); feed(n, 1); return level(n) })()
    // Fed late with input 0: whether the stretcher holds what it was fed at the first schedule only.
    const f = await make()
    await wait(1000)
    f.port.postMessage([1, 'addBuffers', [tone.slice(), tone.slice()]])
    await wait(200)
    f.port.postMessage([2, 'schedule', { output: ctx.currentTime, active: true, input: 1, rate: 1.034, semitones: 0, loopStart: 0, loopEnd: 0 }])
    out.fedAfter1sScheduled200msLater = await level(f)
    // Built while the context sleeps, as a deck's voice is when the context has just been made
    // or the decks have rested: then fed and read once it runs.
    await ctx.suspend()
    const g2 = await make()
    feed(g2, 1)
    out.builtWhileSuspended = await level(g2)
    // The deck voice's own sequence: the track fed in 1 s chunks, the window's start dropped,
    // then a schedule deep into what was fed.
    const chunked = async (drop, input, chunks = 30) => {
      const n = await make()
      for (let k = 0; k < chunks; k++) {
        const part = tone.subarray(0, sr).slice()
        n.port.postMessage([10 + k, 'addBuffers', [part, part.slice()]])
      }
      if (drop !== null) n.port.postMessage([99, 'dropBuffers', drop])
      n.port.postMessage([100, 'schedule', { output: ctx.currentTime, active: true, input, rate: 1.034, semitones: 0, loopStart: 0, loopEnd: 0 }])
      const r = await level(n)
      n.disconnect()
      return r
    }
    out.chunkedInput1 = await chunked(null, 1)
    out.chunkedInput8_5 = await chunked(null, 8.5)
    out.chunkedDrop3Input8_5 = await chunked(3, 8.5)
    out.wholeInput8_5 = await (async () => { const n = await make(); n.port.postMessage([1, 'addBuffers', [tone.slice(), tone.slice()]]); n.port.postMessage([2, 'schedule', { output: ctx.currentTime, active: true, input: 8.5, rate: 1.034, semitones: 0, loopStart: 0, loopEnd: 0 }]); const r = await level(n); n.disconnect(); return r })()
    out.workletsNow = window.__m.workletState()
    for (const n of [a, b, c, d2, e, e2, f, g2]) n.disconnect()
    out.expectedRms = 0.25 / Math.SQRT2
    return out
  })
})

// A deck playing with ♪ on: what its stretcher was sent, where it says it plays, how loud it is.
await step('lockedProbe', async () => {
  await loadOn(T.a, 'a')
  await stopBoth()
  await setPressed(sel.keyLock('a'), true)
  await setTempo('a', 3.4)
  const since = await perfNow()
  await press(sel.pad('a'))
  await sleep(2500)
  const state = await ev(() => window.__m.workletState())
  const sent = await ev((t) => window.__m.eventsSince(t).filter((e) => ['schedule', 'addBuffers', 'dropBuffers', 'start', 'stop', 'press'].includes(e.type)).map((e) => ({ ...e, t: Math.round(e.t - t) })), since)
  await stopDeck('a')
  await setTempo('a', 0)
  return { state, sent: sent.slice(0, 80), sentCount: sent.length }
})

// Chromium's DynamicsCompressor delays what passes it by a fixed lookahead; the mixer's limiter is
// one, so every sound reaches the destination that much after the voice starts. Measured on an
// offline context with the mixer's own settings.
const limiterDelay = () =>
  ev(async () => {
    const sr = window.__m.ctx().sampleRate
    const off = new OfflineAudioContext(2, sr, sr)
    const b = off.createBuffer(2, sr, sr)
    const at = 2000
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c)
      for (let i = -40; i <= 40; i++) d[at + i] = 0.18 * 0.5 * (1 + Math.cos((Math.PI * i) / 40)) * Math.cos((2 * Math.PI * 2000 * i) / sr)
    }
    const src = off.createBufferSource()
    src.buffer = b
    const lim = off.createDynamicsCompressor()
    lim.threshold.value = -5
    lim.knee.value = 0
    lim.ratio.value = 20
    lim.attack.value = 0
    lim.release.value = 0.1
    src.connect(lim).connect(off.destination)
    src.start(0)
    const out = (await off.startRendering()).getChannelData(0)
    let e = 0
    let s = 0
    for (let i = 0; i < out.length; i++) {
      e += out[i] * out[i]
      s += out[i] * out[i] * i
    }
    return { frames: s / e - at, sr }
  })

// ---------- first sound after PLAY ----------
await step('play', async () => {
  await loadOn(T.tone, 'a')
  await loadOn(T.b, 'b')
  const sr = await ctxRate()
  const lim = await limiterDelay()
  const out = { sr, limiterDelayFrames: lim.frames, trials: [] }
  for (const awake of [false, true])
    for (const lock of locks)
      for (let n = 0; n < 5; n++) {
        await stopBoth()
        await setPressed(sel.keyLock('a'), lock)
        await setTempo('a', lock ? 3.4 : 0)
        if (awake) {
          await press(sel.play('b'))
          await sleep(800)
        } else await sleep(4200)
        const state = await ev(() => window.__m.ctx().state)
        await recStart()
        await sleep(awake ? 400 : 0)
        const s = await press(sel.play('a'))
        await sleep(1500)
        const later = await ev(() => window.__m.stamp('after'))
        const engineWhen = await ev(([t, lock]) => (lock ? window.__m.eventsSince(t, 'schedule').find((e) => e.active)?.output : window.__m.eventsSince(t, 'start')[0]?.when) ?? null, [s.perf - 1, lock])
        await recStop()
        const on = await ev((s) => window.__m.onset(0, -Infinity), s)
        if (on === null) {
          out.trials.push({ awake, lock, n, state, onset: null })
          continue
        }
        const onSec = on / sr
        // Where the press falls on the context's clock: read at the press when the context runs;
        // a sleeping context's clock stands still, so the press is placed through the output
        // timestamp taken once it runs again.
        const toSpeakerMs = later.outPerf + (onSec - later.outCtx) * 1000 - s.perf
        const machineMs = (later.ctxNow - later.outCtx) * 1000 + later.outPerf - later.perf
        out.trials.push({
          awake, lock, n, state,
          contextDelayMs: s.state === 'running' ? (onSec - s.ctxNow) * 1000 : null,
          engineLeadMs: s.state === 'running' && engineWhen !== null ? (engineWhen - s.ctxNow) * 1000 : null,
          limiterMs: (lim.frames / sr) * 1000,
          afterEngineStartMs: s.state === 'running' && engineWhen !== null ? (onSec - engineWhen) * 1000 - (lim.frames / sr) * 1000 : null,
          pressToSpeakerMs: toSpeakerMs,
          machineOutputDelayMs: machineMs,
          overMachineMs: toSpeakerMs - machineMs,
          outputLatencyMs: later.outputLatency * 1000,
          baseLatencyMs: later.baseLatency * 1000,
        })
      }
  await stopBoth()
  await setTempo('a', 0)
  const group = (awake, lock) => out.trials.filter((t) => t.awake === awake && t.lock === lock)
  out.summary = {}
  for (const awake of [false, true])
    for (const lock of [false, true]) {
      const g = group(awake, lock)
      out.summary[`${awake ? 'awake' : 'asleep'}-${lock ? 'locked' : 'plain'}`] = {
        contextDelayMs: stats(g.map((t) => t.contextDelayMs).filter((v) => v !== null && v !== undefined)),
        engineLeadMs: stats(g.map((t) => t.engineLeadMs).filter((v) => v !== null && v !== undefined)),
        afterEngineStartMs: stats(g.map((t) => t.afterEngineStartMs).filter((v) => v !== null && v !== undefined)),
        overMachineMs: stats(g.map((t) => t.overMachineMs).filter(Number.isFinite)),
        pressToSpeakerMs: stats(g.map((t) => t.pressToSpeakerMs).filter(Number.isFinite)),
        states: g.map((t) => t.state),
      }
    }
  return out
})

// ---------- landing ----------
await step('landing', async () => {
  await loadOn(T.a, 'a')
  await stopBoth()
  const sr = await ctxRate()
  const lim = await limiterDelay()
  await setPressed(sel.quantize, false)
  const cueSec = hotMs(T.a)[0] / 1000
  const out = { sr, limiterDelayFrames: lim.frames, hotCue: [], jump4: [] }
  for (const [lock, tempo] of [[false, 0], [false, 3.4], [true, 3.4]].filter(([lock]) => locks.includes(lock))) {
    await stopBoth()
    await loadOn(beatTracks(lock).a, 'a')
    await setPressed(sel.keyLock('a'), lock)
    await setTempo('a', tempo)
    const rate = 1 + tempo / 100
    for (let n = 0; n < 5; n++) {
      // Playing from somewhere else, so the hot cue is a jump on a running deck.
      await press(sel.pad('a'))
      await sleep(2300 + n * 37)
      await recStart()
      await sleep(400)
      const s = await press(sel.pad('a'))
      await sleep(1700)
      await recStop()
      const startTap = await ev((t) => window.__m.eventsSince(t, 'start').at(-1) ?? null, s.perf - 1)
      // The press's own schedule is the first after it: later ones re-schedule the same voice.
      const scheduled = await ev((t) => window.__m.eventsSince(t, 'schedule').find((e) => e.active) ?? null, s.perf - 1)
      // The voice starts a few render quanta after the press, on purpose: the target is the beat
      // after the cue, 0.5 s of track later, from the instant the engine asked for, so a start
      // landing a quantum late shows here.
      const when = lock ? scheduled?.output : startTap?.when
      if (when === undefined) {
        out.hotCue.push({ lock, tempo, n, errorFrames: null, missing: lock ? 'schedule' : 'start' })
        continue
      }
      const target = (when + 0.5 / rate) * sr + lim.frames
      const c = await heard(lock, 0, target - 0.1 * sr, target + 0.1 * sr, rate)
      const got = c.clicks[0]?.at
      out.hotCue.push({ lock, tempo, n, errorFrames: got === undefined ? null : got - target, engineWhenMinusPressFrames: (when - s.ctxNow) * sr, startOffsetMinusCueFrames: startTap && !lock ? (startTap.offset - cueSec) * sr : null })
    }
    // A 4 beat jump forward keeps the place in the beat: the clicks after it continue the grid
    // the clicks before it were on.
    await ev(([s]) => window.__m.press(s), [sel.jumpSize('a')])
    await sleep(300)
    await page.locator('[data-testid="mix-jump-size-option-4"]').first().click({ timeout: 4000 }).catch(() => note('jump size 4 option not found'))
    await sleep(300)
    for (let n = 0; n < 5; n++) {
      await press(sel.pad('a'))
      await sleep(1000)
      await recStart()
      await sleep(1600 + n * 53)
      const s = await press(sel.jumpAhead('a'))
      await sleep(1800)
      await recStop()
      const pressAbs = s.ctxNow * sr
      const before = (await heard(lock, 0, pressAbs - 1.2 * sr, pressAbs - 0.01 * sr, rate)).clicks
      const after = (await heard(lock, 0, pressAbs + 0.02 * sr + lim.frames, pressAbs + 1.5 * sr, rate)).clicks
      if (before.length < 2 || !after.length) {
        out.jump4.push({ lock, tempo, n, errorFrames: null })
        continue
      }
      const beat = (0.5 / rate) * sr
      const last = before.at(-1).at
      const k = Math.round((after[0].at - last) / beat)
      out.jump4.push({ lock, tempo, n, errorFrames: after[0].at - (last + k * beat), measuredBeatFrames: before.at(-1).at - before.at(-2).at, expectedBeatFrames: beat })
    }
    await stopDeck('a')
  }
  await setTempo('a', 0)
  await setPressed(sel.quantize, true)
  const sum = (xs, lock, tempo) => stats(xs.filter((x) => x.lock === lock && x.tempo === tempo && x.errorFrames !== null).map((x) => x.errorFrames))
  out.summary = {}
  for (const [lock, tempo] of [[false, 0], [false, 3.4], [true, 3.4]])
    out.summary[`${lock ? 'locked' : 'plain'} ${tempo}%`] = { hotCueFrames: sum(out.hotCue, lock, tempo), jump4Frames: sum(out.jump4, lock, tempo) }
  return out
})

// ---------- a 48 kHz file under key lock ----------
// The deck feeds the file's own samples and shifts the pitch back by the rates' ratio: a hot cue
// on the beat as the 44.1 kHz kicks land, and the tone on the right at 1 kHz.
await step('locked48k', async () => {
  await stopBoth()
  await loadOn(T.k48, 'a')
  const sr = await ctxRate()
  const lim = await limiterDelay()
  await setPressed(sel.quantize, false)
  await setPressed(sel.keyLock('a'), true)
  await setTempo('a', 3.4)
  const rate = 1.034
  const out = { sr, trials: [] }
  for (let n = 0; n < 5; n++) {
    await press(sel.pad('a'))
    await sleep(2300 + n * 37)
    await recStart()
    await sleep(400)
    const s = await press(sel.pad('a'))
    await sleep(1700)
    await recStop()
    const when = await ev((t) => window.__m.eventsSince(t, 'schedule').find((e) => e.active)?.output ?? null, s.perf - 1)
    if (when === null) {
      out.trials.push({ n, errorFrames: null, hz: null })
      continue
    }
    const target = (when + 0.5 / rate) * sr + lim.frames
    const got = (await kicks(0, target - 0.1 * sr, target + 0.1 * sr, rate)).clicks[0]?.at
    const hz = await ev(([from, sr]) => {
      const { first, R } = window.__m.lastFlat
      const start = Math.round(from - first)
      let up = 0
      for (let i = start + 1; i < start + sr; i++) if (R[i - 1] < 0 && R[i] >= 0) up++
      return up
    }, [(when + 0.1) * sr, sr])
    out.trials.push({ n, errorFrames: got === undefined ? null : got - target, hz })
  }
  await stopDeck('a')
  await setTempo('a', 0)
  await setPressed(sel.quantize, true)
  out.summary = {
    hotCueFrames: stats(out.trials.map((t) => t.errorFrames).filter((v) => v !== null)),
    hz: stats(out.trials.map((t) => t.hz).filter((v) => v !== null)),
  }
  return out
})

// ---------- loops ----------
await step('loops', async () => {
  await loadOn(T.a, 'a')
  const sr = await ctxRate()
  await setPressed(sel.quantize, true)
  const out = { sr, fourBeat: [], nearEnd: [] }
  for (const [lock, tempo] of [[false, 0], [true, 3.4], [false, 3.4]].filter(([lock]) => locks.includes(lock))) {
    await stopBoth()
    await loadOn(beatTracks(lock).a, 'a')
    await setPressed(sel.keyLock('a'), lock)
    await setTempo('a', tempo)
    const rate = 1 + tempo / 100
    if ((await attr(sel.loop('a'), 'aria-pressed')) === 'true') await press(sel.loop('a'))
    for (let i = 0; i < 4 && (await loopBeats('a')) !== '4'; i++) {
      await press(sel.loopHalve('a'))
      await sleep(200)
    }
    await press(sel.pad('a'))
    await sleep(1100)
    await recStart()
    await sleep(300)
    const s = await press(sel.loop('a'))
    const beatSec = 0.5 / rate
    await sleep((16 * 4 * beatSec + 1.5) * 1000)
    await recStop()
    await press(sel.loop('a'))
    const c = (await heard(lock, 0, s.ctxNow * sr + 0.6 * sr, undefined, rate)).clicks.map((x) => x.at)
    const beat = beatSec * sr
    // Every click should sit on one straight line of beats from the first one on: a loop that
    // went round long or short by a sample adds that sample at every round.
    const resid = c.map((x, i) => x - (c[0] + i * beat))
    const rounds = c.slice(4).map((x, i) => x - c[i] - 4 * beat)
    out.fourBeat.push({ lock, tempo, clicks: c.length, roundsCovered: (c.length - 1) / 4, residualFromFirstFrames: stats(resid), perRoundErrorFrames: stats(rounds), loopBeats: await loopBeats("a") })
  }
  // A loop set at the track's end.
  await loadOn(T.short, 'a')
  for (const [lock, tempo] of [[false, 0], [true, 3.4]]) {
    await stopBoth()
    await setPressed(sel.keyLock('a'), lock)
    await setTempo('a', tempo)
    await press(sel.pad('a'))
    await sleep(((T.short.secs - 1.4) / (1 + tempo / 100)) * 1000)
    await recStart()
    const s = await press(sel.loop('a'))
    await sleep(6000)
    await recStop()
    const playing = await pressed(sel.play('a'))
    const looping = await pressed(sel.loop('a'))
    const c = (await clicks(0, s.ctxNow * (await ctxRate()))).clicks.map((x) => x.at)
    out.nearEnd.push({ lock, tempo, stillPlaying: playing, loopOn: looping, clicksIn6s: c.length, gapsMs: c.slice(1).map((x, i) => Math.round(((x - c[i]) / sr) * 10000) / 10), loopBeats: await loopBeats("a") })
    if (looping) await press(sel.loop('a'))
    await stopDeck('a')
  }
  await setTempo('a', 0)
  return out
})

// ---------- voice swaps, hard cuts, a jump outside the stretcher's window ----------
await step('swap', async () => {
  const sr = await ctxRate()
  const out = { sr }
  // Position: both click decks synced, ♪ toggled on B and tempo across 0 on A while they play.
  await loadOn(T.a, 'a')
  await loadOn(T.b, 'b')
  await setPressed(sel.quantize, true)
  await stopBoth()
  await setPressed(sel.keyLock('a'), false)
  await setPressed(sel.keyLock('b'), false)
  await setTempo('a', 3.4)
  await press(sel.pad('a'))
  await sleep(800)
  await press(sel.pad('b'))
  await sleep(1200)
  await recStart()
  await sleep(5000)
  const t1 = await press(sel.keyLock('b'))
  await sleep(5000)
  const t2 = await press(sel.keyLock('b'))
  await sleep(5000)
  await recStop()
  const offs = async (from, to) => {
    const a = (await clicks(0, from * sr, to * sr)).clicks
    const b = (await clicks(1, from * sr, to * sr)).clicks
    return stats(pairOffsets(a, b, sr))
  }
  out.keyLockToggleOnB = {
    before: await offs(t1.ctxNow - 4.5, t1.ctxNow),
    lockedAfter: await offs(t1.ctxNow + 0.05, t2.ctxNow),
    plainAgain: await offs(t2.ctxNow + 0.05, t2.ctxNow + 4.8),
  }
  await stopBoth()
  await setPressed(sel.keyLock('a'), true)
  await setPressed(sel.keyLock('b'), true)
  await setTempo('a', 1)
  await press(sel.pad('a'))
  await sleep(800)
  await press(sel.pad('b'))
  await sleep(1200)
  await recStart()
  await sleep(5000)
  const t3 = await ev(([s]) => window.__m.setRange(s, 0), [sel.tempo('a')])
  await sleep(4000)
  const t4 = await ev(([s]) => window.__m.setRange(s, -1), [sel.tempo('a')])
  await sleep(4000)
  await recStop()
  out.tempoAcrossZeroOnA = {
    lockedAt1: await offs(t3.ctxNow - 4.5, t3.ctxNow),
    plainAt0: await offs(t3.ctxNow + 0.05, t4.ctxNow),
    lockedAtMinus1: await offs(t4.ctxNow + 0.05, t4.ctxNow + 3.8),
  }
  await stopBoth()

  // Sound: the tone (1 kHz, left only) through a swap, and a hard cut at a hot cue.
  await loadOn(T.tone, 'a')
  const natural = (0.25 * Math.SQRT1_2 * 2 * Math.PI * 1000) / sr
  out.toneNaturalMaxStep = natural
  for (const [label, from, to] of [['plain→locked', false, true], ['locked→plain', true, false]]) {
    await stopBoth()
    await setPressed(sel.keyLock('a'), from)
    await setTempo('a', 3.4)
    await press(sel.pad('a'))
    await sleep(1500)
    await recStart()
    await sleep(600)
    const s = await press(sel.keyLock('a'))
    await sleep(800)
    await recStop()
    const at = s.ctxNow * sr
    const steady = await ev(([a, sr]) => window.__m.rms(0, a - 0.5 * sr, a - 0.05 * sr), [at, sr])
    const around = await ev(([a, sr]) => ({ steps: window.__m.steps(0, a - 0.01 * sr, a + 0.06 * sr), rms: window.__m.rms(0, a, a + 0.04 * sr) }), [at, sr])
    out[`swap ${label}`] = { maxStep: around.steps.max, stepOverNatural: around.steps.max / natural, rmsDuringFade: around.rms, rmsSteady: steady }
    await setPressed(sel.keyLock('a'), to)
  }
  for (const lock of [false, true]) {
    await stopBoth()
    await setPressed(sel.keyLock('a'), lock)
    await setTempo('a', lock ? 3.4 : 0)
    const trials = []
    for (let n = 0; n < 5; n++) {
      await press(sel.pad('a'))
      await sleep(1337 + n * 71)
      await recStart()
      await sleep(500)
      const s = await press(sel.pad('a'))
      await sleep(700)
      await recStop()
      const at = s.ctxNow * sr
      const st = await ev(([a, sr]) => window.__m.steps(0, a - 0.01 * sr, a + 0.05 * sr), [at, sr])
      const quiet = await ev(([a, sr]) => window.__m.silence(0, a, a + 0.3 * sr, 0.02), [at, sr])
      trials.push({ stepOverNatural: st.max / natural, stepAtMsAfterPress: st.at === null ? null : ((st.at - at) / sr) * 1000, longestSilenceMs: (quiet.frames / sr) * 1000 })
    }
    out[`hotCueCut ${lock ? 'locked' : 'plain'}`] = { stepOverNatural: stats(trials.map((t) => t.stepOverNatural)), trials }
  }
  // Hot cue B sits 190 s past hot cue A: with ♪ on, far outside the stretcher's held window.
  for (const lock of [true, false]) {
    await stopBoth()
    await setPressed(sel.keyLock('a'), lock)
    await setTempo('a', 3.4)
    await press(sel.pad('a'))
    await sleep(2000)
    await recStart()
    await sleep(500)
    const s = await press(sel.pad('a', 'B'))
    await sleep(1500)
    await recStop()
    const at = s.ctxNow * sr
    const quiet = await ev(([a, sr]) => window.__m.silence(0, a, a + 1.2 * sr, 0.02), [at, sr])
    const on = await ev(([a]) => window.__m.onset(0, a), [at])
    const firstLoud = await ev(([a, sr]) => {
      for (let t = a; t < a + 1.2 * sr; t += sr / 1000) {
        const r = window.__m.rms(0, t, t + sr / 1000)
        if (r.lo > 0.1) return t
      }
      return null
    }, [at, sr])
    out[`farJump ${lock ? 'locked' : 'plain'}`] = {
      longestSilenceMs: (quiet.frames / sr) * 1000,
      silenceEndsMsAfterPress: quiet.endAbs === null ? null : ((quiet.endAbs - at) / sr) * 1000,
      firstSoundMsAfterPress: on === null ? null : ((on - at) / sr) * 1000,
      fullLevelMsAfterPress: firstLoud === null ? null : ((firstLoud - at) / sr) * 1000,
    }
  }
  await stopBoth()
  await setTempo('a', 0)
  return out
})

// ---------- end of track ----------
await step('ended', async () => {
  await loadOn(T.short, 'a')
  const out = {}
  for (const [lock, tempo] of [[false, 0], [true, 3.4]]) {
    await stopBoth()
    await setPressed(sel.keyLock('a'), lock)
    await setTempo('a', tempo)
    const since = await perfNow()
    await press(sel.play('a'))
    const errs0 = consoleErrors.length
    // Rate changes while it plays move the end marker each time.
    for (const v of [tempo + 0.5, tempo - 0.5, tempo + 1, tempo]) {
      await sleep(250)
      await setTempo('a', v)
    }
    await sleep(((T.short.secs + 1) / (1 + tempo / 100)) * 1000)
    const ev1 = await ev((t) => window.__m.eventsSince(t).filter((e) => e.type.startsWith('marker')).map((e) => e.type), since)
    out[lock ? 'locked' : 'plain'] = {
      stoppedAtEnd: !(await pressed(sel.play('a'))),
      markerEndedCalls: ev1.filter((t) => t === 'marker-ended').length,
      markerStopThrew: ev1.filter((t) => t === 'marker-stop-threw').length,
      markersStarted: ev1.filter((t) => t === 'marker-start').length,
      consoleErrorsDuring: consoleErrors.slice(errs0).filter((e) => e.type !== 'warning'),
    }
  }
  await setTempo('a', 0)
  return out
})

// ---------- a track over 660 s ----------
const contentIdOf = (t) => `traktor:${keyOf(t)}`
// Where the waveform puts the click nearest a file time: its window API decodes at 4 kHz, one
// bucket per sample over half a second around it (the clicks are half a second apart, so no
// other click is in it), and the loudest bucket is the click's middle.
const drawnAt = async (path, sec) => {
  const win = await ev(([p, from]) => window.api.waveformWindow(p, from, 0.5, 2000), [path, sec - 0.25])
  if (!win?.peaks?.length) return null
  let peakI = 0
  for (let i = 0; i < win.peaks.length; i++) if (win.peaks[i] > win.peaks[peakI]) peakI = i
  drawnAt.last = { buckets: win.peaks.length, maxPeak: win.peaks[peakI], peakIndex: peakI, nonZero: win.peaks.filter((v) => v > 0.01).length }
  return sec - 0.25 + (peakI / win.peaks.length) * 0.5
}
// A sideways swipe on a playing deck's waveform, as real wheel input: each step must move the
// deck on from where the last one sent it, even inside the start lead, where the deck still
// sounds at the old place.
await step('swipe', async () => {
  await stopBoth()
  await loadOn(T.a, 'a')
  await setPressed(sel.quantize, false)
  await setPressed(sel.keyLock('a'), false)
  await setTempo('a', 0)
  const box = await page.locator('[data-testid="mix-lane-a"] [data-testid="cue-detail"]').boundingBox()
  if (!box) throw new Error('no waveform for deck A')
  const out = { widthPx: box.width, trials: [] }
  for (const gapMs of [0, 8, 8]) {
    await press(sel.play('a'))
    await sleep(1500)
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    const since = await perfNow()
    for (let i = 0; i < 8; i++) {
      await page.mouse.wheel(40, 0)
      if (gapMs) await sleep(gapMs)
    }
    await sleep(400)
    const starts = await ev((t) => window.__m.eventsSince(t, 'start').map((e) => ({ t: e.t, offset: e.offset })), since)
    const offsetsMs = starts.map((e) => Math.round(e.offset * 1000))
    out.trials.push({
      gapMs,
      seeks: starts.length,
      offsetsMs,
      stepsMs: offsetsMs.slice(1).map((o, i) => o - offsetsMs[i]),
      gapsBetweenSeeksMs: starts.slice(1).map((e, i) => Math.round((e.t - starts[i].t) * 10) / 10),
    })
    await stopDeck('a')
    await sleep(300)
  }
  console.log('  swipe', JSON.stringify(out.trials.map((t) => ({ gap: t.gapMs, steps: t.stepsMs }))))
  return out
})

// A playing key-locked deck dragged back across its overview with real mouse moves for about 2 s:
// each move is a jump outside the stretcher's window, which keeps the one it leaves until the
// jump is heard. The renderer's memory is read during the drag and after it, and the deck must
// sound where it was let go: the sweep's pitch, which key lock keeps at any tempo, says where.
await step('scrub', async () => {
  await stopBoth()
  await loadOn(T.sweep, 'a')
  await setPressed(sel.quantize, false)
  await setTempo('a', 3.4)
  await setPressed(sel.keyLock('a'), true)
  const box = await page.locator('[data-testid="mix-overview-a"]').boundingBox()
  if (!box) throw new Error('no overview for deck A')
  const y = box.y + box.height / 2
  const xAt = (sec) => box.x + (sec / T.sweep.secs) * box.width
  const [from, to] = [270, 60]
  await gc()
  const before = await rendererMem()
  await page.mouse.click(xAt(from), y)
  await press(sel.play('a'))
  await sleep(1500)
  const dragBack = async () => {
    await page.mouse.move(xAt(from), y)
    await page.mouse.down()
    const t0 = Date.now()
    let moves = 0
    while (Date.now() - t0 < 2000) {
      await page.mouse.move(xAt(from + ((to - from) * (Date.now() - t0)) / 2000), y)
      moves++
    }
    await page.mouse.move(xAt(to), y)
    await page.mouse.up()
    return moves
  }
  const drag = await memoryDuring(dragBack)
  const right = await rendererMem()
  await sleep(300)
  const shown = await ev((s) => {
    const at = window.__m.stamp('shown')
    const text = document.querySelector(s)?.textContent ?? ''
    const [m, sec] = text.replace('−', '').split(':').map(Number)
    return { ctxNow: at.ctxNow, remainingSec: m * 60 + sec }
  }, `${deckSel('a')} [data-testid="mix-remaining"]`)
  await recStart()
  await sleep(1500)
  await recStop()
  // Rising zero crossings over one second from the middle of the recording.
  const heard = await ev(() => {
    const { first, L, sr } = window.__m.lastFlat
    const from = Math.floor(L.length / 2 - sr / 2)
    let rises = 0
    let rms = 0
    for (let i = from + 1; i < from + sr; i++) {
      if (L[i - 1] < 0 && L[i] >= 0) rises++
      rms += L[i] * L[i]
    }
    return { hz: rises, rms: Math.sqrt(rms / sr), midCtx: (first + from + sr / 2) / sr }
  })
  // Four drags more: whether what the drags leave behind adds up or is given back.
  const again = []
  for (let i = 0; i < 4; i++) {
    await dragBack()
    await sleep(1000)
    await gc()
    again.push((await rendererMem()).rssMB)
  }
  await stopDeck('a')
  await sleep(1000)
  const settled = await rendererMem()
  await gc()
  const afterGc = await rendererMem()
  // Whether what the drags copied through, long let go of, is given back on its own.
  await sleep(20000)
  await gc()
  const later = await rendererMem()
  // The same drags on the deck stopped, once the mixer rests: its context suspended 3 s after
  // nothing plays, its time standing still. A jump's old window waited for an instant that never
  // came, and a drag kept every window it crossed. What the stretcher holds is counted from the
  // buffers fed to it and dropped, on its own port.
  await sleep(4000)
  const restingState = await ev(() => window.__m.ctx()?.state ?? null)
  await gc()
  const stoppedBefore = await rendererMem()
  const stopped = []
  for (let i = 0; i < 5; i++) {
    const moves = await dragBack()
    await sleep(1000)
    stopped.push({ moves, state: await ev(() => window.__m.ctx()?.state ?? null), stretcherHeldMB: await stretcherHeldMB() })
  }
  await gc()
  const stoppedAfter = await rendererMem()
  await setTempo('a', 0)
  // Leaving the player ejects both decks and closes the mixer's context, worklet and all: what
  // is still held after that is no deck's, but the renderer's own.
  await page.locator('[data-testid="player-switch-list"]').click({ timeout: 10000 })
  await sleep(1000)
  await gc()
  const ejected = await rendererMem()
  await sleep(20000)
  await gc()
  const ejectedLater = await rendererMem()
  await page.locator('[data-testid="player-switch-player"]').click({ timeout: 10000 })
  await sleep(1500)
  const shownSec = T.sweep.secs - shown.remainingSec
  const expectedSec = shownSec + (heard.midCtx - shown.ctxNow) * 1.034
  const out = {
    moves: drag.out,
    rssMB: { before: before.rssMB, peakDuring: drag.peakRssMB, rightAfter: right.rssMB, oneSecondStopped: settled.rssMB, afterGc: afterGc.rssMB, twentySecondsLater: later.rssMB, afterEachOfFourMoreDrags: again, ejected: ejected.rssMB, ejectedTwentySecondsLater: ejectedLater.rssMB },
    arrayBufferStorageMB: { before: before.arrayBufferStorageMB, rightAfter: right.arrayBufferStorageMB, oneSecondStopped: settled.arrayBufferStorageMB, afterGc: afterGc.arrayBufferStorageMB, ejected: ejected.arrayBufferStorageMB },
    releasedAtSec: to,
    shownSec,
    heardHz: heard.hz,
    heardSec: heard.hz - 200,
    expectedSec,
    heardMinusShownSec: heard.hz - 200 - expectedSec,
    heardRms: heard.rms,
    stoppedResting: { contextBefore: restingState, drags: stopped, rssMB: { before: stoppedBefore.rssMB, afterFiveDrags: stoppedAfter.rssMB } },
  }
  console.log('  scrub stopped', JSON.stringify(out.stoppedResting))
  console.log('  scrub', JSON.stringify({ moves: out.moves, rss: out.rssMB, heardMinusShownSec: out.heardMinusShownSec, heardRms: out.heardRms }))
  return out
})

await step('element', async () => {
  const sr = await ctxRate()
  await stopBoth()
  await setPressed(sel.quantize, false)
  const since = await loadOn(T.long, 'b')
  await sleep(1500)
  const out = {
    keyLockAriaDisabled: await attr(sel.keyLock('b'), 'aria-disabled'),
    keyLockAriaPressed: await attr(sel.keyLock('b'), 'aria-pressed'),
    builtInMemory: (await deckCreated(since, T.long)).length > 0,
    mediaElements: await ev(() => window.__m.media.length),
  }
  const leads = await ev(async (id) => ({ audition: await window.api.cues.auditionLead(id), deck: await window.api.cues.deckLead(id) }), contentIdOf(T.long))
  out.leads = leads
  // While it plays, the element's position is read against the context's clock on every frame;
  // a click heard at a context frame is where the element said it was at that frame.
  await press(sel.pad('b'))
  await sleep(1000)
  await ev(() => {
    window.__pos = []
    const el = window.__m.media.at(-1)
    const ctx = window.__m.ctx()
    const tick = () => {
      if (!window.__pos) return
      window.__pos.push([ctx.currentTime, el.currentTime])
      requestAnimationFrame(tick)
    }
    tick()
  })
  await recStart()
  await sleep(6000)
  await recStop()
  const pos = await ev(() => {
    const p = window.__pos
    window.__pos = null
    return p
  })
  const lim = await limiterDelay()
  const heard = (await clicks(1)).clicks.map((c) => c.at)
  const drawn = await drawnAt(join(music, T.long.file), 601)
  const vsDrawn = []
  const diffs = []
  for (const f of heard) {
    const t = (f - lim.frames) / sr
    const i = pos.findIndex(([c]) => c >= t)
    if (i < 1) continue
    const [c0, p0] = pos[i - 1]
    const [c1, p1] = pos[i]
    if (c1 === c0) continue
    const p = p0 + ((t - c0) / (c1 - c0)) * (p1 - p0)
    const beat = Math.round((p - T.long.firstSec) / 0.5)
    const fileSec = T.long.firstSec + beat * 0.5
    diffs.push((p - fileSec) * 1000)
    // Heard and drawn on the program's timeline, each with the lead the hook gives it; the
    // clicks are 0.5 s apart, so the difference is taken within half a beat.
    const d = p + leads.audition / 1000 - (drawn + leads.deck / 1000)
    vsDrawn.push((((d + 0.25) % 0.5 + 0.5) % 0.5 - 0.25) * 1000)
  }
  out.elementPositionMinusClickMs = stats(diffs)
  out.heardMinusDrawnMs = stats(vsDrawn)
  await stopDeck('b')
  await setPressed(sel.quantize, true)
  return out
})

// ---------- every format: sound against the waveform ----------
await step('formats', async () => {
  // The mixer's context exists from the first track loaded on.
  await loadOn(T.fmt_mp3, 'b')
  const sr = await ctxRate()
  const lim = await limiterDelay()
  await setPressed(sel.quantize, false)
  const out = { sr, limiterDelayFrames: lim.frames }
  for (const f of FORMATS) {
    const t = T[`fmt_${f}`]
    try {
      await stopBoth()
      await loadOn(t, 'b')
      await setPressed(sel.keyLock('b'), false)
      const id = contentIdOf(t)
      const lead = await ev((id) => window.api.cues.deckLead(id), id)
      const s = await press(sel.pad('b'))
      await recStart()
      await sleep(2200)
      await recStop()
      await stopDeck('b')
      const startTap = await ev((tt) => window.__m.eventsSince(tt, 'start').at(-1) ?? null, s.perf - 1)
      const heard = (await clicks(1, s.ctxNow * sr)).clicks.map((c) => c.at)
      // Heard file seconds through the voice's own start: what it was told to play from and when.
      const fileOf = (frame) => startTap.offset + ((frame - lim.frames) / sr - startTap.when) * startTap.rate
      const cueSec = hotMs(t)[0] / 1000
      const target = cueSec + 1
      const nearest = heard.map(fileOf).reduce((b, x) => (Math.abs(x - target) < Math.abs(b - target) ? x : b), Number.POSITIVE_INFINITY)
      const drawnFileSec = await drawnAt(join(music, t.file), target)
      out[f] = {
        deckLeadMs: lead,
        heardProgramMs: nearest * 1000 + lead,
        drawnProgramMs: drawnFileSec === null ? null : drawnFileSec * 1000 + lead,
        heardMinusDrawnMs: drawnFileSec === null ? null : (nearest - drawnFileSec) * 1000,
        waveformWindow: drawnAt.last,
        engineStartLateFrames: (startTap.when - s.ctxNow) * sr,
      }
    } catch (e) {
      out[f] = { failed: String(e).slice(0, 300) }
    }
  }
  await setPressed(sel.quantize, true)
  return out
})

// ---------- dev server's worklet ----------
// ---------- a nudge on a key-locked deck at 0 % ----------
// An exactly matched pair, ♪ on both, 0 %: the follower (a 1 kHz tone on the left, the master's
// kicks on the right only) nudged ahead for 1.5 s. The key holds through the nudge, by the tone's
// pitch, and the stretcher takes it on once and gives it back once, a second after the release.
await step('nudgeLocked', async () => {
  await stopBoth()
  await loadOn(T.kc, 'a')
  await loadOn(T.tone, 'b')
  await setPressed(sel.quantize, true)
  await setPressed(sel.keyLock('a'), true)
  await setPressed(sel.keyLock('b'), true)
  await setTempo('a', 0)
  await setTempo('b', 0)
  await press(sel.pad('a'))
  await sleep(1000)
  await press(sel.pad('b'))
  await sleep(1500)
  const since = await perfNow()
  await recStart()
  await sleep(1500)
  const nudge = `[data-testid="mix-tempo-column-b"] [data-testid="mix-nudge-ahead"]`
  const pointer = (s, type) =>
    ev(([s, type]) => {
      const st = window.__m.stamp(type)
      document.querySelector(s).dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1 }))
      return st
    }, [s, type])
  const down = await pointer(nudge, 'pointerdown')
  await sleep(1500)
  const up = await pointer(nudge, 'pointerup')
  await sleep(3000)
  await recStop()
  // The tone's frequency from its rising zero crossings, each placed between its two samples.
  const hz = (from, to) =>
    ev(([from, to]) => {
      const { first, L, sr } = window.__m.lastFlat
      const rises = []
      for (let i = Math.max(1, Math.round(from * sr - first)); i < Math.min(L.length, Math.round(to * sr - first)); i++)
        if (L[i - 1] < 0 && L[i] >= 0) rises.push(i - 1 + -L[i - 1] / (L[i] - L[i - 1]))
      return rises.length > 1 ? ((rises.length - 1) * sr) / (rises.at(-1) - rises[0]) : null
    }, [from, to])
  const cents = (f) => (f === null ? null : Math.round(1200 * Math.log2(f / 1000) * 100) / 100)
  const before = await hz(down.ctxNow - 1.2, down.ctxNow - 0.1)
  const during = await hz(down.ctxNow + 0.2, up.ctxNow - 0.05)
  const after = await hz(up.ctxNow + 1.3, up.ctxNow + 2.8)
  const swaps = await ev((t) => {
    const ports = new Map()
    for (const e of window.__m.eventsSince(t).filter((e) => e.type === 'schedule' && e.port !== undefined)) {
      const p = ports.get(e.port) ?? { on: false, toggles: 0, at: [] }
      if (p.on !== !!e.active) {
        p.toggles++
        p.at.push(e.output)
      }
      p.on = !!e.active
      ports.set(e.port, p)
    }
    return [...ports.values()].map(({ toggles, at }) => ({ toggles, at }))
  }, since)
  await stopBoth()
  return {
    pressCtx: down.ctxNow,
    releaseCtx: up.ctxNow,
    hz: { before, during, after },
    cents: { before: cents(before), during: cents(during), after: cents(after) },
    swaps,
  }
})

// ---------- the swap back after a nudge, by the kicks ----------
// The same nudge on a key-locked follower at 0 %, on kicks (A left, B right): B is ahead of A by
// what the nudge moved it, and the swap back to the plain voice must not move it again. B's kicks
// against A's before, during, between the release and the swap back, and after; and B's kicks
// after it against where the voice was started and where the deck shows it.
await step('nudgeKicks', async () => {
  await stopBoth()
  await loadOn(T.ka, 'a')
  await loadOn(T.kc, 'b')
  const sr = await ctxRate()
  const lim = await limiterDelay()
  await setPressed(sel.quantize, true)
  await setPressed(sel.keyLock('a'), true)
  await setPressed(sel.keyLock('b'), true)
  await setTempo('a', 0)
  await setTempo('b', 0)
  await press(sel.pad('a'))
  await sleep(1000)
  await press(sel.pad('b'))
  await sleep(1500)
  const since = await perfNow()
  await recStart()
  await sleep(4500)
  const nudge = `[data-testid="mix-tempo-column-b"] [data-testid="mix-nudge-ahead"]`
  const pointer = (type) =>
    ev(([s, type]) => {
      const st = window.__m.stamp(type)
      document.querySelector(s).dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1 }))
      return st
    }, [nudge, type])
  const down = await pointer('pointerdown')
  await sleep(1500)
  const up = await pointer('pointerup')
  await sleep(8000)
  const shown = await ev((s) => {
    const at = window.__m.stamp('shown')
    const text = document.querySelector(s)?.textContent ?? ''
    const [m, sec] = text.replace('−', '').split(':').map(Number)
    return { ctxNow: at.ctxNow, remainingSec: m * 60 + sec }
  }, `${deckSel('b')} [data-testid="mix-remaining"]`)
  await recStop()
  const engine = await ev((t) => {
    const es = window.__m.eventsSince(t)
    const ports = new Map()
    for (const e of es.filter((e) => e.type === 'schedule' && e.port !== undefined)) {
      const p = ports.get(e.port) ?? { on: false, toggles: [] }
      if (p.on !== !!e.active) p.toggles.push({ active: !!e.active, output: e.output })
      p.on = !!e.active
      ports.set(e.port, p)
    }
    return { toggles: [...ports.values()].map((p) => p.toggles), starts: es.filter((e) => e.type === 'start').map(({ when, offset, rate }) => ({ when, offset, rate })) }
  }, since)
  const b = engine.toggles.find((t) => t.length) ?? []
  const back = b.find((t) => !t.active)?.output ?? null
  const span = async (from, to, rateB) => {
    const ka = (await kicks(0, from * sr, to * sr, 1)).clicks
    const kb = (await kicks(1, from * sr, to * sr, rateB)).clicks
    return stats(pairOffsets(ka, kb, sr))
  }
  const out = {
    sr,
    pressCtx: down.ctxNow,
    releaseCtx: up.ctxNow,
    stretcherToggles: b,
    offsetsBminusAms: {
      before: await span(down.ctxNow - 4, down.ctxNow - 0.05, 1),
      during: await span(down.ctxNow + 0.1, up.ctxNow - 0.05, 1.04),
      beforeSwapBack: back === null ? null : await span(up.ctxNow + 0.05, back - 0.02, 1),
      afterSwapBack: back === null ? null : await span(back + 0.05, back + 7, 1),
    },
  }
  // The plain source the swap back started, and B's kicks after it against the kicks it was asked
  // to play from there (kicks on the track at 0.3 s and every 0.5 s after), and against the place
  // the deck shows.
  // The stretcher is stopped a crossfade after the plain source starts.
  const plain = back === null ? null : engine.starts.find((e) => Math.abs(e.when + 0.02 - back) < 0.005)
  if (plain) {
    const kb = (await kicks(1, (back + 0.05) * sr, (back + 7) * sr, 1)).clicks
    const asked = kb.map((k) => {
      const atSec = (k.at - lim.frames) / sr
      const pos = plain.offset + (atSec - plain.when) * plain.rate
      const beat = (pos - T.kc.firstSec) / 0.5
      return (beat - Math.round(beat)) * 0.5 * 1000
    })
    out.plainStart = plain
    out.heardMinusAskedMs = stats(asked)
    const sourcePos = plain.offset + (shown.ctxNow - plain.when) * plain.rate
    out.shownMinusSourceSec = Math.round((T.kc.secs - shown.remainingSec - sourcePos) * 1000) / 1000
  }
  await stopBoth()
  return out
})

// ---------- processors let go of ----------
// Each track loaded on a key-locked deck builds a stretcher; the one before it must stop running
// in the audio thread and free its WASM, not live on until the player is left. Counted by the
// ports the processors close as they let go, and by what the renderer holds and spends after.
await step('processors', async () => {
  await stopBoth()
  await gc()
  const before = await rendererMem()
  const since = await perfNow()
  const LOADS = 12
  for (let n = 0; n < LOADS; n++) {
    await loadOn(n % 2 ? T.kc : T.ka, 'a')
    // Each track comes up with its own key lock and tempo: set again so each plays locked.
    await setPressed(sel.keyLock('a'), true)
    await setTempo('a', 3.4)
    await press(sel.play('a'))
    await sleep(700)
    await stopDeck('a')
  }
  await sleep(1500)
  await gc()
  const after = await rendererMem()
  const cpu = []
  for (let k = 0; k < 5; k++) {
    await sleep(1000)
    cpu.push((await sampleMetrics()).find((p) => p.renderer)?.cpu ?? null)
  }
  const counts = await ev((t) => {
    const es = window.__m.eventsSince(t)
    return { built: es.filter((e) => e.type === 'worklet').length, closed: es.filter((e) => e.type === 'worklet-closed').length }
  }, since)
  await setTempo('a', 0)
  await setPressed(sel.keyLock('a'), false)
  return { loads: LOADS, ...counts, left: counts.built - counts.closed, rssDeltaMB: after.rssMB - before.rssMB, before, after, rendererCpuStopped: cpu }
})

// ---------- a deck that decodes ----------
// Its hot cues are known before its audio is: their pads stay dimmed and off until the deck can
// play them, at the size they keep once it can. Cut out of the window and drawn 3× to look at.
await step('loadingShot', async () => {
  await stopBoth()
  await loadOn(T.ka, 'b')
  await ev(() => {
    window.__m.holdDecodes = new Promise((r) => (window.__m.letDecodesGo = r))
  })
  const since = await loadOn(T.ten, 'b', { wait: false })
  const pads = page.locator('[data-testid="mix-cues-b"]')
  let loading = null
  for (const end = Date.now() + 10000; Date.now() < end; ) {
    const disabled = await pads.locator('[data-testid="mix-pad-A"]').isDisabled().catch(() => false)
    const title = (await page.locator('[data-testid="mix-title-b"]').textContent().catch(() => '')) ?? ''
    if (title.includes(T.ten.title) && disabled && (await deckCreated(since, T.ten)).length === 0) {
      // Past the dimming's own fade.
      await sleep(500)
      loading = { box: await pads.boundingBox() }
      break
    }
    await sleep(30)
  }
  const shot = async (name) => {
    const box = await pads.boundingBox()
    const area = await page.locator('[data-testid="mix-deck-b"]').boundingBox().catch(() => null)
    const clip = area ?? box
    const raw = join(tmpdir(), `surco-${name}-raw.png`)
    const out = join(tmpdir(), `surco-${name}-3x.png`)
    await page.screenshot({ path: raw, clip })
    ff('-i', raw, '-vf', 'scale=iw*3:ih*3:flags=neighbor', out)
    return { out, box }
  }
  const during = loading ? await shot('deck-loading') : null
  const stillLoading = (await deckCreated(since, T.ten)).length === 0
  await ev(() => {
    window.__m.letDecodesGo()
    window.__m.holdDecodes = undefined
  })
  await waitLoaded(T.ten, since)
  await sleep(400)
  const ready = await shot('deck-ready')
  const padDisabledReady = await pads.locator('[data-testid="mix-pad-A"]').isDisabled()
  return { caughtLoading: !!loading, stillLoadingAfterShot: stillLoading, during, ready, padDisabledReady, sameBox: JSON.stringify(during?.box) === JSON.stringify(ready.box) }
})

await step('dev', async () => {
  // The dev server serves the worklet through the plugin's middleware: the plugin is run here
  // against a stand-in server and what it would answer at /stretch-worklet.js compared with the
  // file the build emitted.
  const { stretchWorklet } = await import(pathToFileURL(join(desk, 'scripts/stretchWorklet.ts')).href)
  const plugin = stretchWorklet()
  let route = null
  let handler = null
  plugin.configureServer({ middlewares: { use: (r, h) => { route = r; handler = h } } })
  let body = ''
  let type = ''
  await handler({}, { setHeader: (k, v) => { if (k === 'Content-Type') type = v }, end: (b) => { body = b } })
  const { readFileSync } = await import('node:fs')
  const built = readFileSync(join(desk, 'out/renderer/stretch-worklet.js'), 'utf8')
  return { route, contentType: type, bytes: body.length, sameAsBuilt: body === built }
})

R.worklet = await ev(() => ({ created: window.__m.events.filter((e) => e.type === 'worklet').map((e) => e.name), processorErrors: window.__m.events.filter((e) => e.type === 'processorerror'), cspViolations: window.__m.csp }))
R.contexts = await ev(() => window.__m.ctxs)
R.consoleErrors = consoleErrors.filter((e) => e.type !== 'warning').map((e) => e.text)
R.consoleWarnings = [...new Set(consoleErrors.filter((e) => e.type === 'warning').map((e) => e.text))].slice(0, 30)
save()
await app.close()
if (!flag('--keep')) rmSync(work, { recursive: true, force: true })
console.log('results:', resultsFile)
