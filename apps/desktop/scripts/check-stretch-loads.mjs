import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { quietLaunch } from '../.claude/skills/run-desktop/quiet-launch.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const desktop = resolve(here, '..')
const MIN_RMS = 0.1

// The page carries the packaged policy as a meta tag so the check does not depend on
// whether Electron applies response headers to file:// pages.
function packagedPolicy() {
  const main = readFileSync(join(desktop, 'src/main/index.ts'), 'utf8')
  const block = main.match(/const csp = \[([\s\S]*?)\]\.join/)?.[1]
  if (!block) throw new Error('packaged CSP not found in src/main/index.ts')
  return [...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]).join('; ')
}

async function build() {
  const { build: viteBuild } = await import('vite')
  const { stretchWorklet } = await import('./stretchWorklet.ts')
  const out = realpathSync(mkdtempSync(join(tmpdir(), 'surco-stretch-check-')))
  const entry = join(out, 'harness.ts')
  writeFileSync(
    entry,
    `import { createStretch } from ${JSON.stringify(join(desktop, 'src/renderer/src/lib/deckEngine/stretch.ts'))}
const rate = 48000
const ctx = new AudioContext({ sampleRate: rate })
const stretch = await createStretch(ctx)
const sine = new Float32Array(rate)
for (let i = 0; i < rate; i++) sine[i] = Math.sin((2 * Math.PI * 1000 * i) / rate)
// Fed in chunks as the deck feeds it: a single buffer played even with the walk broken.
for (let at = 0; at < rate; at += rate / 4) {
  const chunk = sine.slice(at, at + rate / 4)
  await stretch.addBuffers([chunk, chunk.slice()])
}
const analyser = ctx.createAnalyser()
const mute = ctx.createGain()
mute.gain.value = 0
stretch.node.connect(analyser)
analyser.connect(mute)
mute.connect(ctx.destination)
await ctx.resume()
stretch.schedule({ output: ctx.currentTime, active: true, input: 0, rate: 1 })
const data = new Float32Array(analyser.fftSize)
const heard = []
for (let i = 0; i < 20; i++) {
  await new Promise((r) => setTimeout(r, 50))
  analyser.getFloatTimeDomainData(data)
  heard.push(Math.sqrt(data.reduce((s, v) => s + v * v, 0) / data.length))
}
// The quietest moment past the first chunk boundaries: a walk that breaks there plays the
// first chunk and nothing after it.
window.__rms = Math.min(...heard.slice(6, 16))
`,
  )
  writeFileSync(
    join(out, 'index.html'),
    `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${packagedPolicy()}"></head><body><script type="module" src="./harness.js"></script></body></html>`,
  )
  const dist = join(out, 'dist')
  await viteBuild({
    root: out,
    base: './',
    logLevel: 'warn',
    configFile: false,
    plugins: [stretchWorklet()],
    build: {
      outDir: dist,
      emptyOutDir: true,
      rollupOptions: { input: { index: join(out, 'index.html') } },
    },
  })
  return dist
}

async function inElectron(dist) {
  const { app, BrowserWindow } = await import('electron')
  app.dock?.hide()
  app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
  // A fake output stream keeps the context's clock running when the Mac's own output is not
  // (a display asleep stops its USB speakers), and nothing can reach the speakers.
  app.commandLine.appendSwitch('disable-audio-output')
  app.setPath('userData', mkdtempSync(join(tmpdir(), 'surco-stretch-check-user-')))
  // Not awaited at the top level of the entry: an ESM main that awaits ready never gets it.
  await new Promise((done) => app.whenReady().then(done))
  const win = new BrowserWindow({ show: false, focusable: false, webPreferences: { sandbox: true } })
  const problems = []
  win.webContents.on('console-message', (event) => {
    const text = event.message ?? ''
    if (/Content Security Policy|Refused to/i.test(text)) problems.push(text)
  })
  win.webContents.on('render-process-gone', (_e, details) => problems.push(`renderer gone: ${details.reason}`))
  await win.loadFile(join(dist, 'index.html'))
  let rms
  for (let i = 0; i < 100 && rms === undefined; i++) {
    await new Promise((r) => setTimeout(r, 100))
    rms = await win.webContents.executeJavaScript('window.__rms')
  }
  const ok = rms !== undefined && rms > MIN_RMS && problems.length === 0
  if (ok) console.log('stretch ok')
  else console.error(`stretch FAILED: rms=${rms} csp=${JSON.stringify(problems)}`)
  app.exit(ok ? 0 : 1)
}

if (process.versions.electron) {
  inElectron(process.env.SURCO_STRETCH_DIST)
} else {
  const dist = await build()
  const electron = (await import('electron')).default
  const launch = quietLaunch(fileURLToPath(import.meta.url), electron)
  const run = spawnSync(launch.executablePath, [launch.entry], {
    stdio: 'inherit',
    env: { ...process.env, ...launch.env, SURCO_STRETCH_DIST: dist },
  })
  process.exit(run.status ?? 1)
}
