// Captures the /guia walkthrough shots: every section's screen, in every app language.
//
//   node guide-shots.mjs [sectionId ...] [--lang es,en]   # default: every section and language
//
// Writes apps/web/public/guide/<sectionId>-<lang>.webp at the walkthrough's export size.
// Every scene runs on the reference track (Tina Cousins, Pray), read from the NAS. Search
// results come from the live search, so the machine needs the network; no Discogs token is
// set, which is why the search panel shows its "works without setup" note.

import { execFileSync, spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { quietLaunch } from './quiet-launch.mjs'
import { APP_LANGUAGES } from './recipe-labels.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const appDir = resolve(here, '../../..')
const webDir = resolve(appDir, '../web')
const root = dirname(
  execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: here })
    .toString()
    .trim(),
)
const mainEntry = join(appDir, 'out/main/index.js')
const electronPath = createRequire(join(root, 'index.js'))('electron')
const { _electron: electron } = createRequire(
  join(root, 'apps/desktop/.claude/skills/run-desktop/package.json'),
)('playwright-core')
const ffmpeg = join(root, 'node_modules/ffmpeg-static/ffmpeg')

export const PRAY =
  '/Volumes/Public/Music/Media.localized/Music/Tina Cousins/Pray/Tina Cousins - Pray (W.I.P. In The Church Mix).wav'
const WIDTH = 1440
const HEIGHT = 867
const outDir = join(webDir, 'public/guide')

export async function launch(lang, extra = {}, env = {}, tagIndex) {
  const ud = join(tmpdir(), `surco-guide-shots-${lang}-${Date.now()}`)
  mkdirSync(ud, { recursive: true })
  if (tagIndex && existsSync(tagIndex)) copyFileSync(tagIndex, join(ud, 'tag-index.json'))
  writeFileSync(
    join(ud, 'settings.json'),
    JSON.stringify({
      theme: 'dark',
      language: lang,
      hasSeenOnboarding: true,
      lastSeenChangelogVersion: '99.0.0',
      donateNudgeDismissed: true,
      outputDir: join(ud, 'Surco'),
      addToAppleMusic: false,
      // With Music on the rail a fresh profile copies Music's Grouping into the audio files,
      // the ones on the NAS included. A scene that needs Music turns it back on itself.
      hiddenSources: ['appleMusic'],
      rekordboxDbPath: join(ud, 'no-rekordbox/master.db'),
      ...extra,
    }),
  )
  const quiet = quietLaunch(mainEntry, electronPath)
  const app = await electron.launch({
    executablePath: quiet.executablePath,
    args: [quiet.entry, '--force-device-scale-factor=1', `--user-data-dir=${ud}`],
    env: { ...process.env, ...quiet.env, ELECTRON_DISABLE_SECURITY_WARNINGS: '1', ...env },
  })
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await app.evaluate(({ BrowserWindow }, [w, h]) => {
    BrowserWindow.getAllWindows()[0].setContentSize(w, h)
  }, [WIDTH, HEIGHT])
  await page.waitForTimeout(1200)
  return { app, page, ud }
}

export async function open(app, page, paths) {
  await app.evaluate(({ BrowserWindow }, p) => {
    BrowserWindow.getAllWindows()[0].webContents.send('open-files', p)
  }, paths)
  await page.waitForSelector('[data-testid="track-row"]', { timeout: 30000 })
}

export async function save(page, name) {
  await page.mouse.move(2, 2)
  await page.waitForTimeout(300)
  const png = join(outDir, `${name}.png`)
  await page.screenshot({ path: png })
  execFileSync('cwebp', ['-quiet', '-q', '80', png, '-o', join(outDir, `${name}.webp`)])
  rmSync(png)
}

// Three takes of the reference track at the lengths of the release's A, B1 and B2, so the
// album match pairs each file with a side.
function albumTakes() {
  const dir = join(tmpdir(), 'surco-guide-album-v2')
  mkdirSync(dir, { recursive: true })
  return [
    ['A', 426],
    ['B1', 360],
    ['B2', 263],
  ].map(([side, secs]) => {
    const out = join(dir, `Pray ${side}.wav`)
    if (!existsSync(out))
      execFileSync(ffmpeg, [
        '-y', '-i', PRAY, '-t', String(secs), '-map_metadata', '-1',
        '-metadata', 'title=Pray', '-metadata', 'artist=Tina Cousins',
        '-metadata', 'album=Pray', '-metadata', 'date=1998', out,
      ], { stdio: 'ignore' })
    return out
  })
}

// The scenes work on a copy: with the file's own format picked, the convert button updates the
// original in place, and that is the DJ's own file on the NAS.
function referenceCopy() {
  const dir = join(tmpdir(), 'surco-guide-reference')
  mkdirSync(dir, { recursive: true })
  const copy = join(dir, basename(PRAY))
  copyFileSync(PRAY, copy)
  return copy
}

const wait = (page, ms) => page.waitForTimeout(ms)

async function selectPray(app, page) {
  await open(app, page, [referenceCopy()])
  await page.locator('[data-testid="track-row"]').first().click()
  await settle(page)
}

async function settle(page) {
  await page.locator('[data-testid="result-card"]').first().waitFor({ timeout: 60000 })
  await page
    .locator('[data-testid="best-match-skeleton"]')
    .waitFor({ state: 'detached', timeout: 60000 })
    .catch(() => {})
  await page
    .locator('[data-testid="sweep-icon-analyze"]')
    .waitFor({ state: 'detached', timeout: 180000 })
    .catch(() => {})
  await wait(page, 1500)
}

async function editorTop(page) {
  await page.evaluate(() => document.querySelector('[data-testid="editor-scroll"]')?.scrollTo(0, 0))
  await wait(page, 300)
}

async function scrollEditorTo(page, selector) {
  await page.evaluate((sel) => {
    const scroll = document.querySelector('[data-testid="editor-scroll"]')
    const el = document.querySelector(sel)
    scroll.scrollTo(0, el.getBoundingClientRect().top - scroll.getBoundingClientRect().top + scroll.scrollTop)
  }, selector)
  await wait(page, 400)
}

async function openSection(page, testid) {
  const toggle = page.locator(`[data-testid="${testid}"] button[aria-expanded="false"]`).first()
  if (await toggle.count()) await toggle.click()
  await wait(page, 600)
}

async function close(_app, page) {
  await page.keyboard.press('Escape')
  await wait(page, 500)
}

// Each scene leaves the window as the shot shows it; the runner saves, then calls `after`.
export const SCENES = {
  instalar: { fresh: { hasSeenOnboarding: false }, run: async (_app, page) => wait(page, 1500) },
  importar: { run: async (_app, page) => editorTop(page) },
  lista: { run: async (_app, page) => editorTop(page) },
  editor: { run: async (_app, page) => editorTop(page) },
  calidad: {
    run: async (_app, page) => {
      await page.locator('[data-testid="spectrogram"]').waitFor({ timeout: 60000 })
      await scrollEditorTo(page, '[data-testid="quality-status"]')
    },
  },
  declick: {
    run: async (_app, page) => {
      await openSection(page, 'editor-declick')
      await page.click('[data-testid="declick-mode-standard"]')
      await page.click('[data-testid="declick-noise-medium"]')
      await page.locator('[data-testid="declick-marks"]').waitFor({ timeout: 90000 })
      await wait(page, 4000)
      await scrollEditorTo(page, '[data-testid="editor-declick"]')
    },
    // The repair stays on the track otherwise, and the export scene would convert with it.
    after: async (_app, page) => {
      await page.click('[data-testid="declick-mode-off"]')
      await page.click('[data-testid="declick-noise-off"]')
      await wait(page, 300)
    },
  },
  discogs: { run: async (_app, page) => editorTop(page) },
  automatch: {
    run: async (_app, page) => {
      await editorTop(page)
      await page.click('[data-testid="open-activity"]')
      await wait(page, 800)
    },
    after: async (_app, page) => {
      await page.click('[data-testid="activity-close"]')
      await wait(page, 500)
    },
  },
  nombres: {
    run: async (_app, page) => {
      if (!(await page.locator('[data-testid="customize-output-name"]').count()))
        await page.click('[data-testid="output-name-summary"]')
      await page.click('[data-testid="customize-output-name"]')
      await wait(page, 800)
    },
    after: close,
  },
  convertir: {
    run: async (_app, page) => {
      await editorTop(page)
      await page.click('[data-testid="process-format-toggle"]')
      await wait(page, 600)
    },
    after: close,
  },
  atajos: {
    run: async (_app, page) => {
      await page.click('[data-testid="open-palette"]')
      await wait(page, 800)
    },
    after: close,
  },
  // Last: it converts for real (into the profile's own output folder), which changes the
  // footer every later scene would show.
  exportar: {
    run: async (_app, page) => {
      await editorTop(page)
      await page.click('[data-testid="process-format-toggle"]')
      await page.click('[data-testid="process-format-aiff"]')
      await page.click('[data-testid="process-btn"]')
      await page.locator('[data-testid="export-success"]').waitFor({ timeout: 180000 })
      await wait(page, 1000)
    },
  },
}

export const ALBUM_SCENES = {
  album: {
    run: async (_app, page) => {
      const expand = page.locator('[data-testid="best-match-slot"] button[aria-expanded="false"]').first()
      if (await expand.count()) await expand.click()
      // The menu the selection came from keeps the focus, and its button's name shows over the
      // results.
      await page.evaluate(() => document.activeElement?.blur())
      await wait(page, 1500)
    },
  },
}

// The rekordbox scenes run on an APFS clone of this Mac's collection (master.db and its share
// folder with the analysis files), never on the real one, and the window is killed rather
// than closed. Most of them save nothing, not even to the clone; the ones that do get a clone
// to themselves (onOwnClone).
const CLONE_DIR = join(tmpdir(), 'surco-guide-rekordbox')

export function rekordboxClone() {
  const real = join(homedir(), 'Library/Pioneer/rekordbox')
  if (!existsSync(join(CLONE_DIR, 'master.db'))) {
    // Copied while rekordbox writes it, master.db could be caught halfway through.
    if (spawnSync('/usr/bin/pgrep', ['-x', 'rekordbox']).status === 0)
      throw new Error('Quit rekordbox before its collection is cloned')
    mkdirSync(CLONE_DIR, { recursive: true })
    execFileSync('cp', ['-c', join(real, 'master.db'), CLONE_DIR])
    execFileSync('cp', ['-c', '-R', join(real, 'share'), CLONE_DIR])
  }
  return join(CLONE_DIR, 'master.db')
}

async function openFromRekordbox(page) {
  await page.click('[data-testid="source-rail-rekordbox"]')
  await page.waitForTimeout(3000)
  const seen = new Set()
  for (;;) {
    const names = await page.evaluate(() =>
      [...document.querySelectorAll('[data-testid^="source-node-"]')]
        // Neither every track, which takes minutes to read, nor the icons and counts of a row,
        // whose click opens the row all the same.
        .filter((e) => /^source-node-(surco:matching|\d+)$/.test(e.dataset.testid) && e.checkVisibility())
        .map((e) => e.dataset.testid),
    )
    const next = names.find((n) => !seen.has(n))
    if (!next) throw new Error('No rekordbox playlist holds the reference track')
    seen.add(next)
    await page.click(`[data-testid="${next}"]`)
    await page.waitForTimeout(1200)
    const row = page.locator('[data-testid="track-row"]', { hasText: 'Pray (W.I.P' })
    if (await row.count()) return row.first().click()
  }
}

async function loadRekordboxPlaylist(page) {
  await openFromRekordbox(page)
  // The read starts a moment after the playlist opens and can come in more than one pass,
  // so its icon gone for an instant is no end: only five quiet seconds in a row are.
  const reading = page.locator('[data-testid="sweep-icon-import"]')
  await reading.waitFor({ state: 'attached', timeout: 20000 }).catch(() => {})
  let quiet = 0
  for (const end = Date.now() + 900000; quiet < 5 && Date.now() < end; ) {
    quiet = (await reading.count()) ? 0 : quiet + 1
    await page.waitForTimeout(1000)
  }
  if (quiet < 5) throw new Error('the rekordbox playlist read never went quiet')
  await wait(page, 3000)
}

// The reference track in the maximized cue editor, with the playhead two steps into the
// music, where the grid's distance from the beats is on screen.
async function openPrayCues(page) {
  await openFromRekordbox(page)
  // The collection holds other mixes of the track, and the list cuts a long title in the
  // middle: the search leaves only the reference mix.
  await page.fill('[data-testid="track-search"]', 'Church Mix')
  await wait(page, 1500)
  await page.locator('[data-testid="track-row"]', { hasText: 'Pray (W.I.P' }).first().click()
  await page.locator('[data-testid="cues-section"]').waitFor({ timeout: 60000 })
  await wait(page, 4000)
  await page.click('[data-testid="cues-section"] [data-testid="section-maximize"]')
  await wait(page, 1500)
  await page.locator('[data-testid="cues-editor"]').waitFor({ timeout: 180000 })
  await page.focus('[data-testid="cues-editor"]')
  await page.keyboard.press('ArrowRight')
  await wait(page, 500)
  await page.keyboard.press('ArrowRight')
  await page.locator('[data-testid="cues-grid-offsets"]').waitFor({ timeout: 300000 })
  await wait(page, 1500)
}

// One stop in each tempo zone of the reference track's grid, in 16-bar steps of the playhead
// from where the editor opens: a move of the grid takes only the zone under the playhead.
const ZONE_STEPS = [2, 2, 1, 1, 5]

async function stepPlayhead(page, key, times) {
  await page.focus('[data-testid="cues-editor"]')
  for (let i = 0; i < times; i++) {
    await page.keyboard.press(key)
    await wait(page, 500)
  }
}

// Eight presses of 5 ms each.
async function moveZoneLate(page) {
  for (let i = 0; i < 8; i++) {
    await page.click('[data-testid="cues-grid-right"]')
    await wait(page, 120)
  }
}

async function cuadrarSays(page, kind) {
  const slot = page.locator('[data-testid="cues-grid-auto-slot"]:not([data-kind="measuring"])')
  await slot.waitFor({ timeout: 120000 })
  await page
    .locator(`[data-testid="cues-grid-auto-slot"][data-kind="${kind}"]`)
    .waitFor({ timeout: 60000 })
    .catch(async () => {
      throw new Error(`Cuadrar says ${await slot.getAttribute('data-kind')}, not ${kind}`)
    })
}

// The flow menu is only opened. The grid scene writes: the reference track's grid is right
// and Cuadrar would leave it alone, so the scene first saves it 40 ms late, as a grid the
// program laid badly arrives, and Cuadrar saves the one it lays. All of it lands on the clone.
export const CUE_SCENES = {
  // The flow menu open over the track's own cues: every flow that ships, drawn with the cues
  // it places, next to Auto mark.
  rekordbox: {
    run: async (_app, page) => {
      await page.click('[data-testid="cues-flow-box"] button')
      await wait(page, 1200)
    },
    after: async (_app, page) => {
      await page.keyboard.press('Escape')
      await wait(page, 600)
    },
  },
  // Shot two zoom steps in, where each grid line shows against its kick, once Cuadrar has
  // put the grid back on the beats: its button keeps the tick of a grid it squared.
  rejilla: {
    run: async (_app, page) => {
      await moveZoneLate(page)
      for (const steps of ZONE_STEPS) {
        await stepPlayhead(page, 'ArrowRight', steps)
        await moveZoneLate(page)
      }
      await stepPlayhead(
        page,
        'ArrowLeft',
        ZONE_STEPS.reduce((sum, steps) => sum + steps),
      )
      await page.click('[data-testid="cues-save"]')
      await page.mouse.move(2, 2)
      await page.locator('[data-testid="cues-save"]:disabled').waitFor({ timeout: 60000 })
      await cuadrarSays(page, 'off')
      await wait(page, 3000)
      await page.click('[data-testid="cues-grid-auto"]')
      await page.mouse.move(2, 2)
      await cuadrarSays(page, 'adjusted')
      // Its save mounts the editor anew, back at the first zoom.
      await wait(page, 3000)
      await page.click('[data-testid="cue-zoom-in"]')
      await page.click('[data-testid="cue-zoom-in"]')
      await page.mouse.move(2, 2)
      // The grid it replaced stays dashed under the new one for a moment, and for as long as
      // the pointer is on Cuadrar: the shot waits for it to go, with the pointer away.
      await page.waitForFunction(
        () =>
          document.querySelector('[data-testid="cue-detail-grid-before-layer"]')?.dataset.shown !==
          'true',
        null,
        { timeout: 30000 },
      )
      await wait(page, 2000)
      await cuadrarSays(page, 'adjusted')
    },
    after: async (_app, page) => {
      await page.click('[data-testid="cue-zoom-reset"]')
      await wait(page, 800)
    },
  },
}

// USB and Revisar read the same rekordbox clone and never write: the USB dialog is closed
// before exporting and the review before applying.
export const LIBRARY_SCENES = {
  usb: {
    run: async (_app, page) => {
      await page.click('[data-testid="source-tree-export-usb"]')
      await page.locator('[role="dialog"]').waitFor({ timeout: 30000 })
      await wait(page, 3000)
    },
    after: close,
  },
  // Shot on the plan and closed before Llevar, so Traktor's collection is only read.
  llevar: {
    run: async (_app, page) => {
      await page
        .locator('[data-testid^="source-node-"]', { hasText: /^MATCHING$/ })
        .first()
        .click({ button: 'right' })
      await page.hover('[data-testid="source-tree-take-to"]')
      await page.click('[data-testid="source-tree-take-to-traktor"]')
      await page.locator('[data-testid="transfer-start"]:enabled').waitFor({ timeout: 300000 })
      await wait(page, 4000)
    },
    after: close,
  },
  revisar: {
    run: async (_app, page) => {
      await page.click('[data-testid="toolbar-review"]')
      await page.locator('[data-testid="music-review"]').waitFor({ timeout: 30000 })
      await wait(page, 5000)
    },
    after: close,
  },
}

// The smart list is shot on its rules and cancelled, so nothing is created. The number under
// the rules needs the tags of the whole clone collection, read off the NAS on a new profile.
// The first profile to count leaves its index of them here, and every later launch starts
// from it and reads only the tracks it has not seen.
const TAG_INDEX = join(tmpdir(), 'surco-guide-tag-index.json')
const COUNT_TIMEOUT_MS = 90 * 60000

export const SMART_LIST_SCENE = {
  run: async (_app, page, ud) => {
    await page.click('[data-testid="source-rail-rekordbox"]')
    await page.waitForTimeout(3000)
    await page.click('[data-testid="source-tree-new-smart"]')
    await page.fill('[data-testid="smart-name"]', 'Trance 1995-1999')
    await page.click('[data-testid="smart-rule-0-field"]')
    await page.click('[data-testid="smart-rule-0-field-option-genre"]')
    await page.click('[data-testid="smart-rule-0-op"]')
    await page.click('[data-testid="smart-rule-0-op-option-contains"]')
    await page.fill('[data-testid="smart-rule-0-value"]', 'Trance')
    await page.click('[data-testid="smart-add-rule"]')
    await page.click('[data-testid="smart-rule-1-field"]')
    await page.click('[data-testid="smart-rule-1-field-option-year"]')
    await page.click('[data-testid="smart-rule-1-op"]')
    await page.click('[data-testid="smart-rule-1-op-option-between"]')
    await page.fill('[data-testid="smart-rule-1-value"]', '1995')
    await page.fill('[data-testid="smart-rule-1-value2"]', '1999')
    await page.locator('[data-testid="smart-count-rekordbox"]').waitFor({ timeout: 60000 })
    const asked = Date.now()
    await page
      .locator('[data-testid="smart-count-rekordbox-pending"]')
      .waitFor({ state: 'detached', timeout: COUNT_TIMEOUT_MS })
    console.log(`listas counted in ${Math.round((Date.now() - asked) / 1000)} s`)
    // The index is written two seconds after the read ends, and not at all when it read nothing.
    await wait(page, 4000)
    if (existsSync(join(ud, 'tag-index.json'))) copyFileSync(join(ud, 'tag-index.json'), TAG_INDEX)
  },
  after: async (_app, page) => {
    await page.click('[data-testid="smart-cancel"]')
    await wait(page, 500)
  },
}

// The paste step is the real XTV set the spec measured; the review is shot and the
// modal closed before anything is added, so the clone's playlist never changes. It only
// needs the tree, so it does not wait for a playlist to finish reading from the NAS.
export const TRACKLIST_SCENE = {
  run: async (_app, page) => {
    await page.click('[data-testid="source-rail-rekordbox"]')
    await page.waitForTimeout(3000)
    const first = await page.evaluate(() =>
      [...document.querySelectorAll('[data-testid^="source-node-"]')]
        .filter((e) => !e.querySelector('[data-testid="source-node-smart-icon"]'))
        .map((e) => e.dataset.testid)
        .find((id) => /^source-node-\d+$/.test(id)),
    )
    await page.click(`[data-testid="${first}"]`, { button: 'right' })
    await page.click('[data-testid="source-tree-paste-tracklist"]')
    await page.fill(
      '[data-testid="paste-tracklist-text"]',
      readFileSync(
        join(root, 'docs/superpowers/specs/2026-11-06-pegar-tracklist/set3-xtv-remember.txt'),
        'utf8',
      ),
    )
    await page.click('[data-testid="paste-tracklist-search"]')
    await page.locator('[data-testid="paste-tracklist-summary"]').waitFor({ timeout: 60000 })
    await wait(page, 1500)
  },
}

// Surco asks to quit rekordbox before writing whenever the program runs, whatever library
// it is pointed at, and that question never shows over the hidden window. The scenes that
// write do it to the clone, so the rekordbox check alone answers "closed" for their launch.
const REKORDBOX_CLOSED = { PATH: `${join(here, 'fake-bin')}:${process.env.PATH}` }

const FOLDER_ROLES = {
  BASES: 'base',
  CANTADITAS: 'vocal',
  COMBOS: 'any',
  TRACKLIST: 'any',
  BOLOS: 'any',
}

export const SESSION_SCENE = {
  run: async (_app, page) => {
    await page.click('[data-testid="source-rail-rekordbox"]')
    await page.waitForTimeout(3000)
    const folder = await page.evaluate(
      () =>
        [...document.querySelectorAll('[data-testid^="source-node-"]')].find((e) =>
          /^COMBOS/.test(e.textContent.trim()),
        )?.dataset.testid,
    )
    if (!folder) throw new Error('No folder called COMBOS in the rekordbox tree')
    await page.click(`[data-testid="${folder}"]`, { button: 'right' })
    await page.click('[data-testid="source-tree-session"]')
    await page.click('[data-testid="session-wizard-next"]')
    await page.evaluate((plan) => {
      for (const [name, role] of Object.entries(plan)) {
        const group = [...document.querySelectorAll('[aria-label]')].find(
          (e) =>
            e.querySelector('[data-testid^="session-wizard-folder-role-"]') &&
            new RegExp(`(^|\\s)${name}(\\s|$)`).test(e.getAttribute('aria-label')),
        )
        group?.querySelector(`[data-testid$="-${role}"]`)?.click()
      }
    }, FOLDER_ROLES)
    await page.click('[data-testid="session-wizard-next"]')
    await page.locator('[data-testid="session-wizard-build"]').waitFor({ timeout: 300000 })
    await page.click('[data-testid="session-wizard-build"]')
    await page.locator('[data-testid="session-band"]').waitFor({ timeout: 300000 })
    await wait(page, 15000)
  },
}

// The player scene loads two tracks of the rekordbox clone on the decks, A with ⇧↩ and B
// with ↩ as a DJ would, and waits for both waves; nothing plays and nothing is written.
const deckReady = (page, deck) =>
  page.waitForFunction(
    (sel) => {
      const d = document.querySelector(sel)
      return (
        !!d?.querySelector('[data-testid="cue-detail"] canvas') &&
        !d.querySelector('[data-testid^="mix-skeleton"]')
      )
    },
    `[data-testid="mix-deck-${deck}"]`,
    { timeout: 60000 },
  )

export const PLAYER_SCENE = {
  run: async (_app, page) => {
    await loadRekordboxPlaylist(page)
    await page.click('[data-testid="player-switch-player"]')
    await wait(page, 2000)
    const rows = page.locator('[data-testid="track-row"]')
    // The reference track: whatever heads the playlist may have no match in it.
    await rows.filter({ hasText: 'Pray (W.I.P' }).first().click()
    await page.keyboard.press('Shift+Enter')
    await deckReady(page, 'a')
    await page.click('[data-testid="fit-reference-a"]')
    await page.click('[data-testid="list-column-fit"]')
    if ((await page.getAttribute('[data-testid="list-column-fit"]', 'aria-sort')) !== 'descending')
      await page.click('[data-testid="list-column-fit"]')
    await wait(page, 1500)
    // The best fit a DJ could mix on the default 6 % range, so the shot shows a pair that
    // works rather than a saved one miles apart in tempo.
    const pick = await page.evaluate(() =>
      [...document.querySelectorAll('[data-testid="track-row"]')].findIndex((row) => {
        const bpm = row.querySelector('[data-testid="row-col-bpm"]')?.textContent ?? ''
        const shift = bpm.match(/([+\u2212-])(\d+)[.,](\d)\s*%/)
        return !!shift && Number(`${shift[2]}.${shift[3]}`) <= 6
      }),
    )
    if (pick < 0) throw new Error('No track in the playlist fits deck A within 6 %')
    await rows.nth(pick).click()
    await page.keyboard.press('Enter')
    await deckReady(page, 'b')
    await wait(page, 10000)
  },
}

// A profile written by hand counts as an old install and would open on Mix in 64: the guide
// shows the flow a new install starts on.
const CUE_SETTINGS = { activeCueFlow: 'entrada-y-drop' }

// A smart list is offered only in a program Surco keeps up to date.
const SMART_LIST_SETTINGS = { syncRekordbox: true }

async function shoot(app, page, lang, id, scene, ud) {
  await scene.run(app, page, ud)
  await save(page, `${id}-${lang}`)
  if (scene.after) await scene.after(app, page)
  console.log(`${id} ${lang}`)
}

// Killed rather than closed, so nothing is ever saved back, and killed even when a scene
// throws, or the app outlives the script.
async function onRekordboxClone(lang, run, env = {}, settings = {}, tagIndex) {
  let app
  try {
    const launched = await launch(
      lang,
      { rekordboxDbPath: rekordboxClone(), ...settings },
      env,
      tagIndex,
    )
    app = launched.app
    await run(launched.app, launched.page, launched.ud)
  } finally {
    app?.process().kill('SIGKILL')
  }
}

// A scene that writes gets a clone to itself, made anew and gone once it is shot, so no other
// scene reads what it left.
async function onOwnClone(lang, run, settings = {}) {
  rmSync(CLONE_DIR, { recursive: true, force: true })
  try {
    await onRekordboxClone(lang, run, REKORDBOX_CLOSED, settings)
  } finally {
    rmSync(CLONE_DIR, { recursive: true, force: true })
  }
}

async function main() {
  const args = process.argv.slice(2)
  const langFlag = args.indexOf('--lang')
  const langs = langFlag >= 0 ? args[langFlag + 1].split(',') : APP_LANGUAGES
  const only = args.filter((a, i) => !a.startsWith('--') && (langFlag < 0 || i !== langFlag + 1))
  const want = (id) => !only.length || only.includes(id)
  mkdirSync(outDir, { recursive: true })
  for (const lang of langs) {
    for (const [id, scene] of Object.entries(SCENES).filter(([id, s]) => s.fresh && want(id))) {
      const { app, page } = await launch(lang, scene.fresh)
      await shoot(app, page, lang, id, scene)
      await app.close()
    }
    const plain = Object.entries(SCENES).filter(([id, s]) => !s.fresh && want(id))
    if (plain.length) {
      const { app, page } = await launch(lang)
      await selectPray(app, page)
      for (const [id, scene] of plain) await shoot(app, page, lang, id, scene)
      await app.close()
    }
    const cues = Object.entries(CUE_SCENES).filter(([id]) => want(id))
    if (cues.length)
      await onOwnClone(
        lang,
        async (app, page) => {
          await openPrayCues(page)
          for (const [id, scene] of cues) await shoot(app, page, lang, id, scene)
        },
        CUE_SETTINGS,
      )
    if (want('reproductor'))
      await onRekordboxClone(lang, (app, page) =>
        shoot(app, page, lang, 'reproductor', PLAYER_SCENE),
      )
    if (want('listas'))
      await onRekordboxClone(
        lang,
        (app, page, ud) => shoot(app, page, lang, 'listas', SMART_LIST_SCENE, ud),
        {},
        SMART_LIST_SETTINGS,
        TAG_INDEX,
      )
    if (want('tracklist'))
      await onRekordboxClone(lang, (app, page) =>
        shoot(app, page, lang, 'tracklist', TRACKLIST_SCENE),
      )
    const library = Object.entries(LIBRARY_SCENES).filter(([id]) => want(id))
    if (library.length)
      await onRekordboxClone(lang, async (app, page) => {
        await loadRekordboxPlaylist(page)
        for (const [id, scene] of library) await shoot(app, page, lang, id, scene)
      })
    const album = Object.entries(ALBUM_SCENES).filter(([id]) => want(id))
    if (album.length) {
      const { app, page } = await launch(lang)
      await open(app, page, albumTakes())
      await page.click('[data-testid="list-actions-more"]')
      await page.click('[data-testid="select-all"]')
      await settle(page)
      for (const [id, scene] of album) await shoot(app, page, lang, id, scene)
      await app.close()
    }
    if (want('sesion'))
      await onOwnClone(lang, (app, page) => shoot(app, page, lang, 'sesion', SESSION_SCENE))
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await main()
  process.exit(0)
}
