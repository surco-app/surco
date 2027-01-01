import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { caseDir, FFMPEG, ROOT } from '../../kit.mjs'
import { BEAT, KEYS } from './count.mjs'

// The vertical cut for Instagram: the take of the count, its keys painted large, the label that
// came out of it and a closing card. No voice: a reel is mostly watched muted.
const HERE = dirname(fileURLToPath(import.meta.url))
const dir = caseDir('vinilo')
const out = process.argv[2] || join(homedir(), 'Desktop/surco-etiqueta-vinilo-reel.mp4')
const FPS = 30
const BROWSER = '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'

const { t0, frames, marks } = JSON.parse(readFileSync(join(dir, 'timeline.json'), 'utf8'))
const boxes = JSON.parse(readFileSync(join(dir, 'boxes.json'), 'utf8'))
const PART_KEYS = ['b', 'r', 'ArrowDown']
const scenes = { count: 8 * BEAT, label: 24 * BEAT, end: 32 * BEAT }
const total = 38 * BEAT
const pressed = marks.filter((m) => m.id.startsWith('key:'))
const data = {
  beat: BEAT,
  scenes,
  frames: pathToFileURL(join(dir, 'frames')).href,
  names: frames.map((f) => f.name),
  times: frames.map((f) => f.t - t0),
  keys: KEYS.map((k, n) => ({ at: scenes.count + k.beat * BEAT, src: pressed[n].t, part: PART_KEYS.indexOf(k.key) })),
  parts: [['B', 'Base'], ['R', 'Rollo'], ['↓', 'Baja']],
  // The lines as they are written, as wide as their strokes get. The keys are painted under them.
  crop: { x: boxes.sheet.x + 2, y: boxes.sheet.y + 1, w: 440, h: boxes.rows * 40 + 10 },
  paper: boxes.paper,
  paperWidth: 500,
}
const html = readFileSync(join(HERE, 'reel.html'), 'utf8')
  .replace('__FONT__', pathToFileURL(join(ROOT, 'node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2')).href)
  .replace('__ICON__', pathToFileURL(join(ROOT, 'apps/web/public/icon.png')).href)
  .replace('__DATA__', JSON.stringify(data))
const pagePath = join(dir, 'reel.html')
writeFileSync(pagePath, html)

const shots = join(dir, 'reel')
rmSync(shots, { recursive: true, force: true })
mkdirSync(shots)
const { chromium } = createRequire(join(ROOT, 'apps/desktop/.claude/skills/run-desktop/package.json'))('playwright-core')
const browser = await chromium.launch({ executablePath: BROWSER, args: ['--allow-file-access-from-files'] })
const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 })
await page.goto(pathToFileURL(pagePath).href)
await page.evaluate(() => window.ready)
const only = process.env.REEL_STILLS?.split(',').map(Number)
const count = Math.round(total * FPS)
for (let k = 0; k < count; k++) {
  if (only && !only.some((s) => Math.round(s * FPS) === k)) continue
  await page.evaluate((t) => window.render(t), k / FPS)
  await page.screenshot({ path: join(shots, `${String(k).padStart(5, '0')}.png`) })
}
await browser.close()
if (only) process.exit(0)
execFileSync(FFMPEG, [
  '-v', 'error', '-y',
  '-framerate', String(FPS), '-i', join(shots, '%05d.png'),
  '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
  '-shortest', '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p',
  '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart',
  out,
])
console.log(out)
