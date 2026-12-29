// Captures the /guia walkthrough shots: every section's screen, in every app language.
//
//   node guide-shots.mjs [sectionId ...] [--lang es,en]   # default: every section and language
//
// Writes apps/web/public/guide/<sectionId>-<lang>.webp, each one cropped to the part of the
// window its chapter explains, and their sizes in apps/web/src/lib/guideShots.json: the page
// declares them, or every lazy image would push the text down as it lands.
// Every scene runs on the reference track (Tina Cousins, Pray), read from the NAS. Search
// results come from the live search, so the machine needs the network; no Discogs token is
// set, which is why the search panel shows its "works without setup" note.

import { execFileSync, spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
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
const sizesFile = join(webDir, 'src/lib/guideShots.json')
// Three device pixels a point: a crop of a third of the window still fills a retina column.
const SCALE = 3
// The widest a shot is painted, doubled for retina: a column of the page, or all of it.
const COLUMN = 1240
const FULL = 2400

export async function launch(lang, extra = {}, env = {}, tagIndex, scale = 1) {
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
      // MusicBrainz times out often enough to leave a red line in Activity.
      searchProviders: ['discogs', 'bandcamp', 'deezer', 'itunes'],
      deezerProviderMigrated: true,
      musicbrainzProviderMigrated: true,
      itunesProviderMigrated: true,
      ...extra,
    }),
  )
  const quiet = quietLaunch(mainEntry, electronPath)
  const app = await electron.launch({
    executablePath: quiet.executablePath,
    args: [quiet.entry, `--force-device-scale-factor=${scale}`, `--user-data-dir=${ud}`],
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

// The box that holds everything `sel` matches, cut to `frame.height` when only its top matters.
async function boxOf(page, { sel, height, pad = 0, from, above = 0, y: fixed }) {
  return page.evaluate(
    ({ sel, height, pad, from, above, fixed }) => {
      const boxes = [...document.querySelectorAll(sel)]
        .map((e) => e.getBoundingClientRect())
        .filter((b) => b.width > 1 && b.height > 1)
      if (!boxes.length) throw new Error(`nothing to crop to: ${sel}`)
      const x = Math.max(0, Math.min(...boxes.map((b) => b.left)) - pad)
      const top = from ? document.querySelector(from).getBoundingClientRect().top : null
      const y = fixed ?? Math.max(0, (top ?? Math.min(...boxes.map((b) => b.top))) - pad - above)
      const right = Math.min(innerWidth, Math.max(...boxes.map((b) => b.right)) + pad)
      const bottom = Math.min(innerHeight, Math.max(...boxes.map((b) => b.bottom)) + pad)
      return { x, y, width: right - x, height: Math.min(height ?? Infinity, bottom - y) }
    },
    { sel, height, pad, from, above, fixed },
  )
}

export async function save(page, name, frame) {
  await page.mouse.move(2, 2)
  await page.waitForTimeout(300)
  const png = join(outDir, `${name}.png`)
  const file = join(outDir, `${name}.webp`)
  await page.screenshot({ path: png, ...(frame && { clip: await boxOf(page, frame) }) })
  const [width, height] = [16, 20].map((at) => readFileSync(png).readUInt32BE(at))
  const to = Math.min(width, !frame || frame.wide ? FULL : COLUMN)
  const size = [to, Math.round((height * to) / width)]
  execFileSync('cwebp', ['-quiet', '-q', '82', '-resize', ...size.map(String), png, '-o', file])
  rmSync(png)
  const sizes = existsSync(sizesFile) ? JSON.parse(readFileSync(sizesFile, 'utf8')) : {}
  sizes[`${name}.webp`] = size
  const sorted = Object.keys(sizes).sort().map((k) => `  ${JSON.stringify(k)}: [${sizes[k].join(', ')}]`)
  writeFileSync(sizesFile, `{\n${sorted.join(',\n')}\n}\n`)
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

// The A side of a real 12", its two songs joined with surface noise around them: there is no
// recording of a whole side on the NAS.
const SIDE_DIR = "/Volumes/Public/Music/Media.localized/Music/Head Horny's & Miguel Serna/Bases E.P_"
function vinylSide() {
  const dir = join(tmpdir(), 'surco-guide-side')
  mkdirSync(dir, { recursive: true })
  const out = join(dir, 'Bases EP A.wav')
  const same = 'aresample=44100,aformat=channel_layouts=stereo'
  if (!existsSync(out))
    execFileSync(ffmpeg, [
      '-y', '-i', join(SIDE_DIR, "Thinking Black (Klubb'ed Mix).wav"),
      '-i', join(SIDE_DIR, 'Rock Da House (Base Mix).wav'),
      '-f', 'lavfi', '-t', '3', '-i', 'anoisesrc=c=pink:a=0.004:r=44100',
      '-filter_complex',
      `[2:a]${same},asplit=3[n0][n1][n2];[0:a]${same}[a];[1:a]${same}[b];[n0][a][n1][b][n2]concat=n=5:v=0:a=1[o]`,
      '-map', '[o]', '-map_metadata', '-1', '-metadata', "artist=Head Horny's",
      '-metadata', 'album=Bases EP', '-metadata', 'title=Bases EP', '-c:a', 'pcm_s16le', out,
    ], { stdio: 'ignore' })
  return out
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
  // The DJ's own playlists travel in the file's Grouping, and they are nobody else's business.
  await page.fill('[data-testid="field-grouping"]', '')
  await page.evaluate(() => document.activeElement?.blur())
}

// The list needs more than one track to look like a list. They are read where they are and
// nothing in these scenes writes.
const LIST_DIR = process.env.SURCO_HERO_DIR || '/Volumes/Public/Musica/FLAC/bases buenas'
const LIST_TRACKS =
  /^(Bad Habit|Basic|BK|Blutonium|Brain|Candy|Cosmic Gate - (Fire Wire\.|The Truth)|Da Hard|David|DJ (DBC|Omar))/

async function openList(app, page) {
  const files = readdirSync(LIST_DIR).filter((f) => LIST_TRACKS.test(f)).sort()
  await open(app, page, files.map((f) => join(LIST_DIR, f)))
  await page.locator('[data-testid="track-row"]', { hasText: 'Weekend' }).click()
  await page.waitForFunction(
    () => {
      const seen = [...document.querySelectorAll('[data-testid="track-row"]')].filter(
        (r) => r.getBoundingClientRect().top < innerHeight,
      )
      return seen.length > 6 && seen.every((r) => r.querySelector('[data-testid="track-wave"] svg'))
    },
    null,
    { timeout: 180000 },
  )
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

const DIALOG = { sel: '[role="dialog"]' }
const PANEL = '[data-testid="editor-scroll"]'

// Each scene leaves the window as the shot shows it; the runner saves the part of it `frame`
// names, or all of it, then calls `after`.
export const LIST_SCENES = {
  importar: {
    frame: { sel: '[data-testid="sidebar"]', height: 480 },
    run: async (_app, page) => wait(page, 500),
  },
  lista: {
    frame: { sel: '[data-testid="sidebar"], [data-testid="quality-filter-menu"]', height: 480 },
    run: async (_app, page) => {
      await page.click('[data-testid="quality-filter-trigger"]')
      await wait(page, 800)
    },
    after: close,
  },
}

export const SCENES = {
  instalar: {
    fresh: { hasSeenOnboarding: false },
    frame: DIALOG,
    run: async (_app, page) => wait(page, 1500),
  },
  editor: { frame: { sel: PANEL, height: 600 }, run: async (_app, page) => editorTop(page) },
  calidad: {
    frame: { sel: PANEL, height: 560 },
    run: async (_app, page) => {
      await page.locator('[data-testid="spectrogram"]').waitFor({ timeout: 60000 })
      await scrollEditorTo(page, '[data-testid="quality-status"]')
    },
  },
  declick: {
    frame: { sel: '[data-testid="editor-declick"]', pad: 14 },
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
  discogs: {
    frame: { sel: '[data-testid="matches-column"]', height: 560 },
    run: async (_app, page) => editorTop(page),
  },
  automatch: {
    frame: { sel: '[data-testid="activity-panel"]' },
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
    frame: DIALOG,
    run: async (_app, page) => {
      if (!(await page.locator('[data-testid="customize-output-name"]').count()))
        await page.click('[data-testid="output-name-summary"]')
      await page.click('[data-testid="customize-output-name"]')
      await wait(page, 800)
    },
    after: close,
  },
  convertir: {
    frame: { sel: '[role="menu"], [data-testid="process-btn-wrap"]', pad: 16 },
    run: async (_app, page) => {
      await editorTop(page)
      await page.click('[data-testid="process-format-toggle"]')
      await wait(page, 600)
    },
    after: close,
  },
  atajos: {
    frame: DIALOG,
    run: async (_app, page) => {
      await page.click('[data-testid="open-palette"]')
      await wait(page, 800)
    },
    after: close,
  },
  // Last: it converts for real (into the profile's own output folder), which changes the
  // footer every later scene would show.
  exportar: {
    frame: { sel: `${PANEL}, [data-testid="footer-state"]`, from: '[data-testid="playlists-field-label"]', above: 44 },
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

// The pages about WAV and MP3 (/convertir/wav-a-mp3) show their own format, never the AIFF of
// the guide's scenes. The WAV are read where they are, like the list above.
const WAV_DIR = resolve(dirname(PRAY), '../..')
const WAV_TRACKS = [
  'Alice Deejay/Better Off Alone/Better Off Alone (Signum Remix).wav',
  'Absolom/Stars/Stars (Extended Mix).wav',
  'Barthezz/On The Move/On The Move (Original Mix).wav',
  'Tina Cousins/Pray/Tina Cousins - Pray (W.I.P. In The Church Mix).wav',
  'DJ Valium/Omen III/Omen III (Klubbheads Remix).wav',
  "Aquagen/Hard To Say I'm Sorry/Hard To Say I'm Sorry (Club Mix).wav",
]

export const WAV_SCENE = {
  frame: { sel: '[data-testid="sidebar"]', height: 480 },
  run: async (app, page) => {
    await open(app, page, WAV_TRACKS.map((f) => join(WAV_DIR, f)))
    await page.locator('[data-testid="track-row"]').nth(1).click()
    await page.waitForFunction(
      (n) => document.querySelectorAll('[data-testid="track-row"] [data-testid="track-wave"] svg').length >= n,
      WAV_TRACKS.length,
      { timeout: 180000 },
    )
    await settle(page)
  },
}

export const MP3_SCENES = {
  convertirmp: {
    frame: SCENES.convertir.frame,
    run: async (_app, page) => {
      await editorTop(page)
      await page.click('[data-testid="process-format-toggle"]')
      await page.click('[data-testid="process-format-mp3"]')
      await page.click('[data-testid="process-format-toggle"]')
      await wait(page, 600)
    },
    after: close,
  },
  exportarmp: {
    frame: SCENES.exportar.frame,
    run: async (_app, page) => {
      await page.click('[data-testid="process-btn"]')
      await page.locator('[data-testid="export-success"]').waitFor({ timeout: 180000 })
      await wait(page, 1000)
    },
  },
  fichamp: {
    frame: { sel: `${PANEL}, [data-testid="footer-state"]` },
    run: async (_app, page) => editorTop(page),
  },
}

export const ALBUM_SCENES = {
  album: {
    frame: { sel: '[data-testid="matches-column"]', height: 460 },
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

// Its songs have breaks as quiet as a gap, so the cut is right only once the record is found.
// The recording with its songs inside and the settings they share, and no more of the window:
// the guide shows it in a narrow column, where the whole width leaves the words unreadable.
export const SIDE_SCENE = {
  frame: {
    sel: '[data-testid="track-row"], [data-testid="side-editor"] [data-testid="section-title"], [data-testid="side-volume-whole"]',
    pad: 16,
  },
  run: async (app, page) => {
    const recording = vinylSide()
    // The songs of an earlier shot, so every language splits into a folder of the same name.
    for (const entry of readdirSync(dirname(recording), { withFileTypes: true }))
      if (entry.isDirectory()) rmSync(join(dirname(recording), entry.name), { recursive: true })
    await open(app, page, [recording])
    await page.locator('[data-testid="track-row"]').first().click({ button: 'right' })
    await page.click('[data-testid="track-menu-split-side"]')
    await page
      .locator('[data-testid="split-side-split"]:not([disabled])')
      .waitFor({ timeout: 60000 })
    await page.click('[data-testid="split-side-release"]')
    await page
      .locator('[data-testid="split-side-result"]', { hasText: 'P-968-12' })
      .click({ timeout: 60000 })
    await page.locator('[data-testid="split-side-release-remove"]').waitFor({ timeout: 60000 })
    await wait(page, 1500)
    await page.click('[data-testid="split-side-split"]')
    await page.locator('[data-testid="side-fold"]').waitFor({ timeout: 120000 })
    await page.locator('[data-testid="track-row"]').first().click()
    // The cover of the release reaches the songs a moment after their tags.
    await page.locator('[data-testid="track-row"] img').first().waitFor({ timeout: 20000 }).catch(() => {})
    await page.click('[data-testid="side-volume-whole"]')
    // The line under Volume ends in an ellipsis while the recording is measured.
    await page.waitForFunction(
      () => {
        const line = document.querySelector('[data-testid="side-volume-target"]')
        return line?.dataset.shown === 'true' && !line.textContent.includes('…')
      },
      null,
      { timeout: 120000 },
    )
    await page.evaluate(() => document.activeElement?.blur())
    await wait(page, 2500)
  },
}

// The rekordbox scenes run on an APFS clone of this Mac's collection (master.db and its share
// folder with the analysis files), never on the real one, and the window is killed rather
// than closed. Most of them save nothing, not even to the clone; the ones that do get a clone
// to themselves (onOwnClone).
const CLONE_DIR = join(tmpdir(), 'surco-guide-rekordbox-own')

// The shots are public and the playlists' names are the DJ's own, so the clone takes neutral
// ones, in the language of the shot, before any scene opens it.
const PLAYLIST_NAMES = {
  128329742: { es: 'Parejas', en: 'Pairs', de: 'Paare', fr: 'Paires', it: 'Coppie', 'pt-BR': 'Pares', ca: 'Parelles', ja: 'ペア' },
  4231554138: { es: 'Festivales', en: 'Festivals', de: 'Festivals', fr: 'Festivals', it: 'Festival', 'pt-BR': 'Festivais', ca: 'Festivals', ja: 'フェス' },
  2633087252: { es: 'Vocales', en: 'Vocals', de: 'Vocals', fr: 'Voix', it: 'Vocali', 'pt-BR': 'Vocais', ca: 'Vocals', ja: 'ボーカル' },
  1401397687: { es: 'Instrumentales', en: 'Instrumentals', de: 'Instrumentals', fr: 'Instrumentaux', it: 'Strumentali', 'pt-BR': 'Instrumentais', ca: 'Instrumentals', ja: 'インスト' },
  1037404647: { es: 'Mezclas', en: 'Blends', de: 'Blends', fr: 'Mélanges', it: 'Mix', 'pt-BR': 'Misturas', ca: 'Mescles', ja: 'ブレンド' },
  156782954: { es: 'Sesiones', en: 'Sets', de: 'Sets', fr: 'Sets', it: 'Set', 'pt-BR': 'Sets', ca: 'Sessions', ja: 'セット' },
  1093662869: { es: 'Comienzos', en: 'Openers', de: 'Opener', fr: 'Ouvertures', it: 'Aperture', 'pt-BR': 'Aberturas', ca: 'Obertures', ja: 'オープニング' },
  2297320344: { es: 'Hard trance', en: 'Hard trance', de: 'Hard Trance', fr: 'Hard trance', it: 'Hard trance', 'pt-BR': 'Hard trance', ca: 'Hard trance', ja: 'ハードトランス' },
  2274901174: { es: 'Fiestas', en: 'Parties', de: 'Partys', fr: 'Soirées', it: 'Feste', 'pt-BR': 'Festas', ca: 'Festes', ja: 'パーティー' },
  145521285: { es: 'Himnos', en: 'Anthems', de: 'Hymnen', fr: 'Hymnes', it: 'Inni', 'pt-BR': 'Hinos', ca: 'Himnes', ja: 'アンセム' },
}

export async function rekordboxClone(lang) {
  const dir = join(tmpdir(), `surco-guide-rekordbox-${lang}`)
  if (existsSync(join(dir, 'master.db'))) return join(dir, 'master.db')
  // Copied while rekordbox writes it, master.db could be caught halfway through.
  if (spawnSync('/usr/bin/pgrep', ['-x', 'rekordbox']).status === 0)
    throw new Error('Quit rekordbox before its collection is cloned')
  const real = join(homedir(), 'Library/Pioneer/rekordbox')
  const half = `${dir}-half`
  rmSync(half, { recursive: true, force: true })
  mkdirSync(half, { recursive: true })
  execFileSync('cp', ['-c', join(real, 'master.db'), half])
  execFileSync('cp', ['-c', '-R', join(real, 'share'), half])
  const { app, page } = await launch(
    lang,
    { rekordboxDbPath: join(half, 'master.db') },
    REKORDBOX_CLOSED,
  )
  try {
    await page.click('[data-testid="source-rail-rekordbox"]')
    await wait(page, 4000)
    for (const [id, names] of Object.entries(PLAYLIST_NAMES)) {
      const node = page.locator(`[data-testid="source-node-${id}"]`)
      await node.click({ button: 'right' })
      await page.click('[data-testid="source-tree-rename"]')
      await page.fill('[data-testid="source-tree-rename-field"]', names[lang])
      await page.keyboard.press('Enter')
      await node.filter({ hasText: names[lang] }).waitFor({ timeout: 20000 })
      await wait(page, 500)
    }
  } finally {
    app.process().kill('SIGKILL')
  }
  // Only a clone with every name changed takes the name the scenes look for.
  renameSync(half, dir)
  return join(dir, 'master.db')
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
// The editor fills the window and leaves its top and bottom empty.
const EDITOR = { sel: 'body', y: 28, height: 716, wide: true }

export const CUE_SCENES = {
  // The flow menu open over the track's own cues: every flow that ships, drawn with the cues
  // it places, next to Auto mark.
  rekordbox: {
    frame: EDITOR,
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
    frame: EDITOR,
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
    frame: DIALOG,
    run: async (_app, page) => {
      await page.click('[data-testid="source-tree-export-usb"]')
      await page.locator('[role="dialog"]').waitFor({ timeout: 30000 })
      await wait(page, 3000)
    },
    after: close,
  },
  // Shot on the plan and closed before Llevar, so Traktor's collection is only read.
  llevar: {
    frame: DIALOG,
    run: async (_app, page) => {
      await page.click('[data-testid="source-node-128329742"]', { button: 'right' })
      await page.hover('[data-testid="source-tree-take-to"]')
      await page.click('[data-testid="source-tree-take-to-traktor"]')
      await page.locator('[data-testid="transfer-start"]:enabled').waitFor({ timeout: 300000 })
      await wait(page, 4000)
    },
    after: close,
  },
  revisar: {
    frame: { sel: 'main', height: 430 },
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
  frame: DIALOG,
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
  frame: DIALOG,
  run: async (_app, page) => {
    await page.click('[data-testid="source-rail-rekordbox"]')
    await page.waitForTimeout(3000)
    await page.click('[data-testid="source-node-145521285"]', { button: 'right' })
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

// What each folder of the clone holds, by its id in rekordbox: its name changes with the language.
const FOLDER_ROLES = {
  1401397687: 'base',
  2633087252: 'vocal',
  1037404647: 'any',
  156782954: 'any',
  4231554138: 'any',
}

export const SESSION_SCENE = {
  frame: { sel: '[data-testid="sidebar"]', height: 620 },
  run: async (_app, page) => {
    await page.click('[data-testid="source-rail-rekordbox"]')
    await page.waitForTimeout(3000)
    await page.click('[data-testid="source-node-1037404647"]', { button: 'right' })
    await page.click('[data-testid="source-tree-session"]')
    await page.click('[data-testid="session-wizard-next"]')
    for (const [id, role] of Object.entries(FOLDER_ROLES))
      await page.click(`[data-testid="session-wizard-folder-role-${id}-${role}"]`)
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
    // Loaded, a track waits at its first beat, with half of its wave still empty.
    for (const deck of ['a', 'b']) {
      const wave = await page.locator(`[data-testid="mix-overview-${deck}"]`).boundingBox()
      await page.mouse.click(wave.x + wave.width * 0.345, wave.y + wave.height / 2)
      await wait(page, 1500)
    }
  },
}

// A profile written by hand counts as an old install and would open on Mix in 64: the guide
// shows the flow a new install starts on.
const CUE_SETTINGS = { activeCueFlow: 'entrada-y-drop' }

// A smart list is offered only in a program Surco keeps up to date.
const SMART_LIST_SETTINGS = { syncRekordbox: true }

async function shoot(app, page, lang, id, scene, ud) {
  await scene.run(app, page, ud)
  await save(page, `${id}-${lang}`, scene.frame)
  if (scene.after) await scene.after(app, page)
  console.log(`${id} ${lang}`)
}

// Killed rather than closed, so nothing is ever saved back, and killed even when a scene
// throws, or the app outlives the script.
async function onRekordboxClone(lang, run, env = {}, settings = {}, tagIndex, db) {
  const rekordboxDbPath = db ?? (await rekordboxClone(lang))
  let app
  try {
    const launched = await launch(
      lang,
      { rekordboxDbPath, ...settings },
      env,
      tagIndex,
      SCALE,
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
  const shared = dirname(await rekordboxClone(lang))
  rmSync(CLONE_DIR, { recursive: true, force: true })
  execFileSync('cp', ['-c', '-R', shared, CLONE_DIR])
  try {
    await onRekordboxClone(
      lang,
      run,
      REKORDBOX_CLOSED,
      settings,
      undefined,
      join(CLONE_DIR, 'master.db'),
    )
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
      const { app, page } = await launch(lang, scene.fresh, {}, undefined, SCALE)
      await shoot(app, page, lang, id, scene)
      await app.close()
    }
    const list = Object.entries(LIST_SCENES).filter(([id]) => want(id))
    if (list.length) {
      const { app, page } = await launch(lang, {}, {}, undefined, SCALE)
      await openList(app, page)
      for (const [id, scene] of list) await shoot(app, page, lang, id, scene)
      await app.close()
    }
    const plain = Object.entries(SCENES).filter(([id, s]) => !s.fresh && want(id))
    if (plain.length) {
      const { app, page } = await launch(lang, {}, {}, undefined, SCALE)
      await selectPray(app, page)
      for (const [id, scene] of plain) await shoot(app, page, lang, id, scene)
      await app.close()
    }
    if (want('importarwav')) {
      const { app, page } = await launch(lang, {}, {}, undefined, SCALE)
      await shoot(app, page, lang, 'importarwav', WAV_SCENE)
      await app.close()
    }
    const mp3 = Object.entries(MP3_SCENES).filter(([id]) => want(id))
    if (mp3.length) {
      const { app, page } = await launch(lang, {}, {}, undefined, SCALE)
      await selectPray(app, page)
      for (const [id, scene] of mp3) await shoot(app, page, lang, id, scene)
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
      const { app, page } = await launch(lang, {}, {}, undefined, SCALE)
      await open(app, page, albumTakes())
      await page.click('[data-testid="list-actions-more"]')
      await page.click('[data-testid="select-all"]')
      await settle(page)
      for (const [id, scene] of album) await shoot(app, page, lang, id, scene)
      await app.close()
    }
    if (want('separar')) {
      const { app, page } = await launch(lang, {}, {}, undefined, SCALE)
      await shoot(app, page, lang, 'separar', SIDE_SCENE)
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
