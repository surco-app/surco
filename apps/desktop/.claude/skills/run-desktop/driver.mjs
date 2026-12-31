// Driver for the Surco Electron desktop app.
//
// Launches the *built* app (apps/desktop/out/) via Playwright's _electron and drives
// the renderer. Two modes:
//
//   node driver.mjs smoke         # full flow: launch → inject a tone WAV → open the
//                                 # player → screenshot → exit. Non-zero exit on failure.
//   node driver.mjs repl          # interactive: read commands from stdin (for tmux)
//
// REPL commands (one per line):
//   ss <name>            screenshot the window to /tmp/surco-<name>.png
//   click <selector>     click a DOM node (testid or css)
//   eval <js>            run JS in the renderer; prints the JSON result
//   open <wavPath>       feed a file to the app as if opened from Finder
//   tone [secs]          generate a tone WAV in /tmp and open it (default 5s)
//   play                 double-click the first track row → open the floating player
//   quit                 close the app and exit
//
// playwright-core is installed in this skill's own node_modules (see package.json) so
// the app manifest stays clean; it reuses Electron's bundled Chromium, no browser download.

import { execFileSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { quietLaunch } from './quiet-launch.mjs'
import { testProfile } from './test-profile.mjs'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'

const require = createRequire(import.meta.url)
const { _electron: electron } = require('playwright-core')

const here = dirname(fileURLToPath(import.meta.url))
// skill dir → apps/desktop
const appDir = resolve(here, '../../..')
const repoRoot = resolve(appDir, '../..')
const mainEntry = resolve(appDir, 'out/main/index.js')
const ffmpeg = resolve(repoRoot, 'node_modules/ffmpeg-static/ffmpeg')

// The pnpm-hoisted electron with its real binary lives at the repo root; the copy under
// apps/desktop has no binary (build scripts are skipped there). Resolve from the root.
const requireRoot = createRequire(resolve(repoRoot, 'index.js'))
const electronPath = requireRoot('electron')

if (!existsSync(mainEntry)) {
  console.error(`Build missing: ${mainEntry}\nRun "pnpm --filter surco build" first (see SKILL.md).`)
  process.exit(2)
}

// A short sine-tone WAV so the player has real audio to load. ffmpeg-static ships with
// the app's own deps, so no system ffmpeg is required.
function makeToneWav(secs = 5) {
  const out = `/tmp/surco-tone-${secs}s.wav`
  execFileSync(ffmpeg, [
    '-y', '-f', 'lavfi', '-i', `sine=frequency=440:duration=${secs}`,
    '-metadata', 'title=Driver Tone', '-metadata', 'artist=Surco Driver',
    out,
  ], { stdio: 'ignore' })
  return out
}

async function launch() {
  // Without its own, Electron opens the one every session shares in Application Support, which
  // may point at the real libraries of whoever runs this.
  const ud = mkdtempSync(join(tmpdir(), 'surco-driver-'))
  process.on('exit', () => rmSync(ud, { recursive: true, force: true, maxRetries: 3 }))
  testProfile(ud)
  const quiet = quietLaunch(
    process.env.SURCO_SIMULATE_PLATFORM ? resolve(here, 'simulate-platform.mjs') : mainEntry,
    electronPath,
  )
  const app = await electron.launch({
    executablePath: quiet.executablePath,
    // Pin the scale factor: on a Retina display the window renders at DPR 2 and every
    // screenshot comes out at twice the guide's 1440x895, which silently forks the
    // capture set into two resolutions.
    args: [
      quiet.entry,
      `--user-data-dir=${ud}`,
      '--force-device-scale-factor=1',
    ],
    env: { ...process.env, ...quiet.env, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' },
  })
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  return { app, page }
}

// Feed a path to the app the same way macOS does on double-click: the main process
// listens for 'open-file' and forwards 'open-files' to the live window's webContents.
async function openFile(app, page, wavPath) {
  await app.evaluate(async ({ BrowserWindow }, p) => {
    const win = BrowserWindow.getAllWindows()[0]
    win.webContents.send('open-files', [p])
  }, wavPath)
  // The list row carries the title from tags; wait for it to land.
  await page.waitForSelector('[data-testid="track-row"], [data-testid="player"]', { timeout: 15000 })
}

async function openPlayer(page) {
  // Double-clicking a track row plays it and mounts the floating player card
  // (TrackList wires onDoubleClick → onActivate → open player).
  const row = page.locator('[data-testid="track-row"]').first()
  await row.dblclick()
  await page.waitForSelector('[data-testid="player"]', { timeout: 15000 })
}

async function shot(page, name) {
  const path = `/tmp/surco-${name}.png`
  await page.screenshot({ path })
  return path
}

async function smoke() {
  const { app, page } = await launch()
  try {
    const wav = makeToneWav(5)
    await openFile(app, page, wav)
    await openPlayer(page)
    // Hover the card so the volume pill (and its slider) fade in, then capture.
    await page.locator('[data-testid="player"]').hover()
    await page.waitForTimeout(400)
    const path = await shot(page, 'player')
    const vol = await page
      .locator('[data-testid="player-volume-slider"]')
      .first()
      .getAttribute('aria-valuetext')
    console.log(`OK player up, volume slider reads "${vol?.trim()}", screenshot: ${path}`)
  } finally {
    await app.close()
  }
}

async function repl() {
  let app, page
  const rl = createInterface({ input: process.stdin })
  console.log('repl ready')
  for await (const line of rl) {
    const [cmd, ...rest] = line.trim().split(/\s+/)
    const arg = rest.join(' ')
    try {
      if (cmd === 'launch') { ({ app, page } = await launch()); console.log('launched') }
      else if (cmd === 'tone') { const w = makeToneWav(Number(arg) || 5); await openFile(app, page, w); console.log('opened ' + w) }
      else if (cmd === 'open') { await openFile(app, page, arg); console.log('opened ' + arg) }
      else if (cmd === 'play') { await openPlayer(page); console.log('player open') }
      else if (cmd === 'ss') { console.log(await shot(page, arg || 'shot')) }
      else if (cmd === 'click') { await page.locator(arg).first().click(); console.log('clicked ' + arg) }
      // clickat <selector> <fraction>: a real mouse press at a horizontal fraction of the
      // element (0 = left edge, 1 = right). Plain `click` always lands dead centre, which
      // cannot tell "the drag placed the cut" apart from "the cut was already centred".
      // dragat <selector> <fromFrac> <toFrac> [steps]: press at one horizontal fraction of
      // the element and move to another in N steps, like a hand does. `clickat` only ever
      // lands a single press, which cannot exercise the pointermove path a real drag walks.
      else if (cmd === 'dragat') {
        const parts = arg.split(' ')
        const steps = parts.length > 3 ? Number(parts.pop()) : 20
        const to = Number(parts.pop())
        const from = Number(parts.pop())
        const sel = parts.join(' ')
        const loc = page.locator(sel).first()
        await loc.scrollIntoViewIfNeeded()
        const box = await loc.boundingBox()
        const y = box.y + box.height / 2
        await page.mouse.move(box.x + box.width * from, y)
        await page.mouse.down()
        for (let i = 1; i <= steps; i++) {
          const f = from + ((to - from) * i) / steps
          await page.mouse.move(box.x + box.width * f, y)
        }
        await page.mouse.up()
        console.log(`dragged ${sel} ${from}->${to} in ${steps}`)
      }
      else if (cmd === 'clickat') {
        const sp = arg.lastIndexOf(' ')
        const sel = arg.slice(0, sp)
        const frac = Number(arg.slice(sp + 1))
        // Scroll it into view first: page.mouse takes absolute viewport coordinates and,
        // unlike locator.click(), does no auto-scrolling — a target below the fold gets
        // clicked at coordinates that are off screen, and the press lands on nothing.
        const loc = page.locator(sel).first()
        await loc.scrollIntoViewIfNeeded()
        const box = await loc.boundingBox()
        await page.mouse.click(box.x + box.width * frac, box.y + box.height / 2)
        console.log('clicked ' + sel + ' at ' + frac)
      }
      // win <w> <h>: size the window so a screenshot comes out at exactly w×h device
      // pixels. The guide's captures are 1440x895 and this display runs at DPR 2, so
      // launching untouched yields 2640x1640 and a set that no longer matches the rest.
      // zoomFactor 1/DPR makes the CSS viewport w×h at one device pixel each.
      else if (cmd === 'win') {
        const [w, h] = arg.split(/\s+/).map(Number)
        await app.evaluate(async ({ BrowserWindow }, [w, h]) => {
          const win = BrowserWindow.getAllWindows()[0]
          // Zoom is persisted per origin by Chromium, so a stale factor from an earlier
          // run silently rescales every capture. Pin it back to 1 before sizing.
          win.webContents.setZoomFactor(1)
          win.setContentSize(w, h)
        }, [w, h])
        await page.waitForTimeout(400)
        // setContentSize can land short when the OS clamps the frame, so correct once
        // against what the renderer actually reports rather than trusting the request.
        const [iw, ih] = await page.evaluate('[window.innerWidth,window.innerHeight]')
        if (iw !== w || ih !== h) {
          await app.evaluate(async ({ BrowserWindow }, [w, h, iw, ih]) => {
            const win = BrowserWindow.getAllWindows()[0]
            const [cw, ch] = win.getContentSize()
            win.setContentSize(cw + (w - iw), ch + (h - ih))
          }, [w, h, iw, ih])
          await page.waitForTimeout(400)
        }
        console.log('win ' + (await page.evaluate('window.innerWidth+"x"+window.innerHeight')))
      }
      // park: move the pointer to a dead corner. A row left under the cursor keeps its
      // hover affordances up (the play button and the remove ✕ sit on top of the title),
      // which is not what the guide should show.
      else if (cmd === 'park') { await page.mouse.move(2, 2); await page.waitForTimeout(250); console.log('parked') }
      // scrollto <selector>: bring a panel into view inside the editor's own scroller.
      // The editor column scrolls independently, so a section below the fold is present
      // in the DOM but absent from the screenshot.
      else if (cmd === 'scrollto') {
        await page.locator(arg).first().scrollIntoViewIfNeeded()
        await page.waitForTimeout(600)
        console.log('scrolled to ' + arg)
      }
      else if (cmd === 'hover') { await page.locator(arg).first().hover(); console.log('hovered ' + arg) }
      // clicktext <text>: click the first button whose label contains <text>. Some section
      // headers carry no testid of their own, so the visible label is the only handle.
      else if (cmd === 'clicktext') { await page.getByRole('button', { name: new RegExp(arg) }).first().click(); console.log('clicked text ' + arg) }
      // waitfor <selector>: block until it appears, for panels that fill in after an async
      // analysis. Screenshotting on a fixed sleep races the work and captures a blank panel.
      else if (cmd === 'waitfor') { await page.locator(arg).first().waitFor({ timeout: 120000 }); console.log('appeared ' + arg) }
      else if (cmd === 'key') { await page.keyboard.press(arg); console.log('pressed ' + arg) }
      else if (cmd === 'eval') { console.log(JSON.stringify(await page.evaluate(arg))) }
      else if (cmd === 'sleep') { await page.waitForTimeout(Number(arg) || 500); console.log('slept ' + (Number(arg) || 500)) }
      else if (cmd === 'quit') { if (app) await app.close(); console.log('bye'); break }
      else console.log('?' + cmd)
    } catch (e) { console.log('ERR ' + (e?.message || e)) }
  }
}

const mode = process.argv[2] || 'smoke'
if (mode === 'smoke') smoke().catch((e) => { console.error(e); process.exit(1) })
else if (mode === 'repl') repl().catch((e) => { console.error(e); process.exit(1) })
else { console.error('usage: node driver.mjs [smoke|repl]'); process.exit(2) }
