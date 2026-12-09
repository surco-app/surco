import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
const desk = resolve(import.meta.dirname, '../../../..')
const skill = join(desk, '.claude/skills/run-desktop')
const require = createRequire(join(skill, 'driver.mjs'))
const { _electron: electron } = require('playwright-core')
const { quietLaunch } = await import(join(skill, 'quiet-launch.mjs'))
const electronPath = createRequire(resolve(desk, '../../index.js'))('electron')
const here = process.env.WORST_DIR ?? '/tmp/surco-worst-case'
const [set = 'worst', lang = 'es', theme = 'dark', sizesArg = '1440x900,1280x720,1080x620', zoom = '1', tag = ''] = process.argv.slice(2)
const sizes = sizesArg.split(',').map((s) => s.split('x').map(Number))
const name = `${set}-${lang}-${theme}-z${zoom}${tag}`
const outDir = join(here, 'pshots')
mkdirSync(outDir, { recursive: true })
const ud = join(here, 'profiles', `player-${name}-${Date.now()}`)
mkdirSync(ud, { recursive: true })
const big = set === 'big'
const soakDb = join(process.env.TMPDIR ?? tmpdir(), 'surco-soak', 'master.db')
if (big && !existsSync(soakDb)) throw new Error(`no soak fixture at ${soakDb}`)
const tracks = big ? {} : JSON.parse(readFileSync(join(here, 'fx/player/tracks.json'), 'utf8'))
writeFileSync(
  join(ud, 'settings.json'),
  JSON.stringify({
    hasSeenOnboarding: true, lastSeenChangelogVersion: '99.0.0', donateNudgeDismissed: true, addToAppleMusic: false,
    outputDir: join(ud, 'Surco'), language: lang, theme, autoMatch: false, analyzeInBackground: false, learnCues: false,
    ...(big ? { rekordboxDbPath: soakDb } : { traktorNmlPath: join(here, 'fx/player/collection.nml') }),
  }),
)
const quiet = quietLaunch(join(desk, 'out/main/index.js'), electronPath)
const app = await electron.launch({
  executablePath: quiet.executablePath,
  args: [quiet.entry, '--force-device-scale-factor=1', `--user-data-dir=${ud}`],
  env: { ...process.env, ...quiet.env, PATH: `${join(skill, 'fake-bin')}:${process.env.PATH}`, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' },
})
const page = await app.firstWindow()
const consoleErrors = []
page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text().slice(0, 200)))
page.on('pageerror', (e) => consoleErrors.push(`pageerror ${String(e).slice(0, 200)}`))
await page.waitForLoadState('domcontentloaded')

// The sound engine needs a model download: a stub answers by file, so every fit state exists.
// The long track is the reference; the emoji one is a clash in everything (0 %), the others are neutral.
const zeroPath = tracks.emoji?.path
await app.evaluate(({ BrowserWindow, dialog, ipcMain }, zeroPath) => {
  BrowserWindow.getAllWindows().forEach((w) => w.webContents.setAudioMuted(true))
  dialog.showMessageBox = async () => ({ response: 1 })
  for (const c of ['similar:status', 'similar:missing', 'similar:compute', 'similar:rank', 'similar:fit']) ipcMain.removeHandler(c)
  ipcMain.handle('similar:status', () => ({ state: 'ready' }))
  ipcMain.handle('similar:missing', () => [])
  ipcMain.handle('similar:compute', () => true)
  ipcMain.handle('similar:rank', () => [])
  ipcMain.handle('similar:fit', (_e, seed, paths) => ({
    seedVocal: true,
    rows: paths.filter((p) => p !== seed).map((id, i) =>
      id === zeroPath ? { id, vocal: true, sound: 0 } : { id, vocal: i % 3 !== 0, ...(i % 7 === 0 ? {} : { sound: ((i * 37) % 100) / 100 }) }),
  }))
}, zeroPath)

const size = async (w, h) => {
  await app.evaluate(({ BrowserWindow }, [w, h, z]) => {
    const win = BrowserWindow.getAllWindows()[0]
    win.setContentSize(w, h)
    win.webContents.setZoomFactor(z)
  }, [w, h, Number(zoom)])
  await page.waitForTimeout(900)
}
await size(...sizes[0])
const q = (p, label) => p.catch((e) => console.log('skip', label, String(e).slice(0, 120)))
const sleep = (ms) => page.waitForTimeout(ms)

const measure = () =>
  page.evaluate(() => {
    const R = (e) => {
      if (!e) return null
      const b = e.getBoundingClientRect()
      return [Math.round(b.left), Math.round(b.top), Math.round(b.right), Math.round(b.bottom)]
    }
    const W = window.innerWidth
    const H = window.innerHeight
    const out = { win: [W, H], docOverflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth, cut: [], offscreen: [], overlaps: [], texts: {} }
    const sel = '[data-testid^="mix-"], [data-testid^="row-col-"], [data-testid^="list-column-"], [data-testid^="fit-reference"], [data-testid="track-search"], [data-testid="list-head-title"], [data-testid^="cues-"]'
    for (const e of document.querySelectorAll(sel)) {
      const id = e.getAttribute('data-testid')
      const b = e.getBoundingClientRect()
      if (!b.width || !b.height) continue
      if (id.startsWith('row-col-') || id === 'mix-bar-number') continue
      if (b.right > W + 0.5 || b.left < -0.5 || b.bottom > H + 0.5) out.offscreen.push(`${id} ${R(e)}`)
    }
    for (const e of document.querySelectorAll('[data-testid^="mix-"] *, [data-testid^="row-col-"], [data-testid^="row-col-"] *, [data-testid^="list-column-"] *')) {
      if (e.children.length > 0) continue
      const t = e.textContent.trim()
      if (!t || e.scrollWidth <= e.clientWidth + 1) continue
      const owner = e.closest('[data-testid]')?.getAttribute('data-testid')
      const cs = getComputedStyle(e)
      if (cs.overflow === 'visible' && cs.textOverflow !== 'ellipsis') {
        out.cut.push({ owner, text: t.slice(0, 40), kind: 'spills', sw: e.scrollWidth, cw: e.clientWidth })
        continue
      }
      out.cut.push({ owner, text: t.slice(0, 40), kind: cs.textOverflow === 'ellipsis' ? 'ellipsis' : 'clipped', title: e.getAttribute('title') ?? e.closest('[title]')?.getAttribute('title') ?? null, sw: e.scrollWidth, cw: e.clientWidth })
    }
    for (const l of ['a', 'b']) {
      const head = document.querySelector(`[data-testid="mix-head-${l}"]`)
      if (!head) continue
      const hb = head.getBoundingClientRect()
      const kids = [...head.querySelectorAll('[data-testid]')].map((k) => [k.getAttribute('data-testid'), k.getBoundingClientRect()])
      for (const [id, b] of kids) if (b.width && (b.right > hb.right + 0.5 || b.left < hb.left - 0.5)) out.overlaps.push(`deck ${l}: ${id} leaves its head ${R(head)}`)
      for (let i = 0; i < kids.length; i++)
        for (let j = i + 1; j < kids.length; j++) {
          const x = kids[i][1]
          const y = kids[j][1]
          if (/mix-title|mix-edit/.test(kids[i][0] + kids[j][0])) continue
          const owns = (a, b) => document.querySelector(`[data-testid="${a}"]`)?.contains(document.querySelector(`[data-testid="${b}"]`))
          if (owns(kids[i][0], kids[j][0]) || owns(kids[j][0], kids[i][0])) continue
          if (x.width && y.width && x.left < y.right - 0.5 && y.left < x.right - 0.5 && x.top < y.bottom - 0.5 && y.top < x.bottom - 0.5 && !kids[i][1].contains?.(kids[j][1]))
            out.overlaps.push(`deck ${l}: ${kids[i][0]} / ${kids[j][0]}`)
        }
      out.texts[l] = {
        title: document.querySelector(`[data-testid="mix-title-${l}"]`)?.textContent,
        time: document.querySelector(`[data-testid="mix-head-time-${l}"]`)?.textContent,
        timeW: document.querySelector(`[data-testid="mix-head-time-${l}"]`)?.getBoundingClientRect().width,
        remainingW: document.querySelector(`[data-testid="mix-deck-${l}"] [data-testid="mix-remaining"]`)?.getBoundingClientRect().width,
        bpm: document.querySelector(`[data-testid="mix-deck-${l}"] [data-testid="mix-bpm"]`)?.textContent,
        pitch: document.querySelector(`[data-testid="mix-deck-${l}"] [data-testid="mix-pitch"]`)?.textContent,
        key: document.querySelector(`[data-testid="mix-head-${l}"] [data-testid="mix-key"]`)?.textContent,
        headBox: R(head),
        deckBox: R(document.querySelector(`[data-testid="mix-deck-${l}"]`)),
        cueRow: R(document.querySelector(`[data-testid="mix-cues-${l}"]`)),
        column: R(document.querySelector(`[data-testid="mix-tempo-column-${l}"]`)),
      }
    }
    const scroll = document.querySelector('[data-testid="track-list-scroll"]')
    const sb = scroll?.getBoundingClientRect()
    const rows = [...document.querySelectorAll('[data-testid="track-row"]')]
    out.rowsRendered = rows.length
    out.visibleRows = sb ? rows.filter((r) => { const b = r.getBoundingClientRect(); return b.top >= sb.top - 1 && b.bottom <= sb.bottom + 1 }).length : 0
    out.listBox = R(scroll)
    out.rowH = [...new Set(rows.slice(0, 40).map((r) => Math.round(r.getBoundingClientRect().height)))]
    out.rows = rows.slice(0, 20).map((r) => {
      const c = (id) => r.querySelector(`[data-testid="${id}"]`)
      const rb = r.getBoundingClientRect()
      const over = [...r.querySelectorAll('*')].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && (b.right > rb.right + 0.5 || b.left < rb.left - 0.5) }).length
      return {
        title: c('row-col-title')?.textContent?.slice(0, 50), artist: c('row-col-artist')?.textContent?.slice(0, 30), genre: c('row-col-genre')?.textContent,
        bpm: c('row-col-bpm')?.textContent, key: c('row-col-key')?.textContent, time: c('row-col-time')?.textContent,
        fit: c('row-fit')?.getAttribute('data-score'), hist: c('row-fit-history')?.getAttribute('data-history') ?? null, deck: c('row-col-deck')?.textContent,
        fitLabel: c('row-fit')?.getAttribute('aria-label')?.slice(0, 120), h: Math.round(rb.height), over,
      }
    })
    // The ellipsis is the only defence against a title, artist or cue name of any length (nothing
    // caps them upstream): none of them may widen a deck head, a hot cue chip or a row.
    const box = (e) => e.getBoundingClientRect()
    const near = (xs) => xs.length < 2 || Math.max(...xs) - Math.min(...xs) <= 1
    const head = (l) => document.querySelector(`[data-testid="mix-head-${l}"]`)
    const chips = (l) => [...document.querySelectorAll(`[data-testid="mix-cues-${l}"] [data-testid^="mix-pad-"]`)].filter((e) => !e.dataset.testid.includes('time'))
    const rowBoxes = [...document.querySelectorAll('[data-testid="track-row"]')].map(box)
    out.checks = {
      docNoOverflow: !out.docOverflowX,
      headsEqual: !head('a') || !head('b') || near([box(head('a')).width, box(head('b')).width]),
      headsInside: ['a', 'b'].every((l) => !head(l) || box(head(l)).right <= box(document.querySelector(`[data-testid="mix-deck-${l}"]`)).right + 0.5),
      chipsEqual: ['a', 'b'].every((l) => near(chips(l).map((c) => box(c).width))),
      rowsEqual: near(rowBoxes.map((b) => b.width)),
      rowsInside: out.rows?.every?.((r) => r.over === 0) ?? true,
      // The short decks take height from the detail wave, which may not go under 64 px.
      waveTallEnough: ['a', 'b'].every((l) => { const w = document.querySelector(`[data-testid="mix-deck-wave-${l}"]`); return !w || box(w).height >= 64 }),
    }
    // How wide a hot cue time really is in the chip's own type, to set the width at which the
    // chip may show it whole.
    const chip = document.querySelector('[data-testid="mix-pad-A"]')
    if (chip) {
      const probe = document.createElement('span')
      probe.className = 'tabular-nums'
      probe.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap'
      chip.appendChild(probe)
      out.chipTimeW = {}
      for (const t of ['0:08', '59:59', '1:00:00', '10:00:00']) { probe.textContent = t; out.chipTimeW[t] = probe.getBoundingClientRect().width }
      probe.remove()
      out.chipW = chip.getBoundingClientRect().width
      out.chipInnerW = chip.clientWidth - 8
    }
    out.emptyText = document.querySelector('[data-testid="track-list-scroll"]')?.textContent?.slice(0, 200) ?? null
    return out
  })

const results = {}
const shoot = async (label) => {
  for (const [w, h] of sizes) {
    await size(w, h)
    await page.mouse.move(2, 2)
    await sleep(700)
    const file = join(outDir, `${name}-${w}x${h}-${label}.png`)
    if (Number(zoom) === 1) await page.screenshot({ path: file })
    else {
      const b64 = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'))
      writeFileSync(file, Buffer.from(b64, 'base64'))
    }
    results[`${w}x${h}-${label}`] = await measure()
  }
  await size(...sizes[0])
  console.log('shot', label)
}

if (!big && tracks.long) {
  await page.evaluate(([a, b]) => window.api.addMatchingPair(a, b), [tracks.long.path, tracks.noGenre.path])
  await page.reload()
  await page.waitForLoadState('domcontentloaded')
  await sleep(2500)
}
if (big) {
  await page.locator('[data-testid="source-rail-rekordbox"]').click({ timeout: 60000 })
  await page.getByText('SOAK BIG', { exact: true }).first().click({ timeout: 60000 })
} else {
  await page.getByTestId('source-rail-traktor').click({ timeout: 60000 })
  await sleep(3000)
  const open = async (n) => {
    const folders = page.locator('[data-testid="source-tree"] button[aria-expanded="false"]')
    for (let i = 0; i < 4 && (await folders.count()) > 0; i++) await folders.first().click()
    await page.getByText(n, { exact: true }).first().click({ timeout: 20000 })
  }
  await open({ demo: 'Demo', worst: 'Worst', empty: 'Empty', one: 'One' }[set])
}
if (set !== 'empty') await page.locator('[data-testid="track-row"]').first().waitFor({ timeout: 180000 })
await sleep(big ? 12000 : 2500)

await q(page.locator('[data-testid="player-switch-player"]').click({ timeout: 10000 }), 'open player')
// FIT=off leaves Encaje as the player opens it, to capture the off state.
if (process.env.FIT !== 'off') await q(page.locator('[data-testid="fit-reference-auto"]').click({ timeout: 10000 }), 'turn Encaje on')
await sleep(3000)
const rowOf = (text) => page.locator('[data-testid="track-row"]', { hasText: text }).first()
const loadOn = async (text, deck) => {
  const search = page.locator('[data-testid="track-search"]')
  const found = await rowOf(text).click({ timeout: 4000 }).then(() => true, () => false)
  if (!found) {
    await search.fill(text.slice(0, 14))
    await sleep(600)
    await q(rowOf(text).click({ timeout: 4000 }), `select ${text}`)
    await search.fill('')
    await sleep(400)
  }
  await page.keyboard.press(deck === 'a' ? 'Shift+Enter' : 'Enter')
  await sleep(3500)
}
await shoot('0-list-only')

if (set === 'empty') {
  await q(page.locator('[data-testid="track-search"]').fill('zzzz'), 'search')
  await shoot('1-empty-search')
} else if (set === 'one') {
  await loadOn(tracks.d1.title, 'a')
  await shoot('1-own-row-on-a')
  await q(page.locator('[data-testid="track-search"]').fill('zzzzqq'), 'search')
  await shoot('2-no-result')
} else if (set === 'demo') {
  await loadOn(tracks.d1.title, 'a')
  await loadOn(tracks.d3.title, 'b')
  await shoot('1-demo-ab')
} else if (set === 'worst') {
  await loadOn(tracks.long.title.slice(0, 20), 'a')
  await loadOn(tracks.set.title.slice(0, 20), 'b')
  await shoot('1-long-A-set-B')
  await q(page.locator('[data-testid="mix-deck-a"] [data-testid="mix-tempo"]').fill('-6'), 'tempo a min')
  await q(page.locator('[data-testid="mix-deck-b"] [data-testid="mix-tempo"]').fill('6'), 'tempo b max')
  await sleep(500)
  await shoot('2-tempo-ends-6')
  for (const [deck, v] of [['a', '-16'], ['b', '16']]) {
    await q(page.locator(`[data-testid="mix-deck-${deck}"] [data-testid="mix-pitch-menu"]`).click({ timeout: 4000 }), 'menu')
    await q(page.locator('[data-testid="mix-range-option-16"]').click({ timeout: 4000 }), 'range 16')
    await q(page.locator(`[data-testid="mix-deck-${deck}"] [data-testid="mix-tempo"]`).fill(v), `tempo ${deck}`)
  }
  await sleep(500)
  await shoot('3-tempo-ends-16')
  await loadOn(tracks.jingle.title, 'a')
  await loadOn(tracks.bare.title, 'b')
  await shoot('4-jingle-A-bare-B')
  await loadOn(tracks.bpm300.title.slice(0, 20), 'a')
  await loadOn(tracks.bpm0.title.slice(0, 20), 'b')
  await shoot('5-bpm300-A-bpm0-B')
  await loadOn(tracks.bpm59.title.slice(0, 20), 'a')
  await loadOn(tracks.cjk.title.slice(0, 10), 'b')
  await shoot('6-bpm59-A-cjk-B')
  await loadOn(tracks.rtl.title.slice(0, 8), 'a')
  await loadOn(tracks.emoji.title.slice(0, 8), 'b')
  await shoot('7-rtl-A-emoji-B')
  await loadOn(tracks.missing.title.slice(0, 20), 'a')
  await shoot('8-missing-file-tried-on-A')
  await loadOn(tracks.long.title.slice(0, 20), 'a')
  await loadOn(tracks.noKey.title, 'b')
  await shoot('9-long-A-nokey-B')
  await loadOn('HUGE', 'a')
  await shoot('11-huge-A-set-B')
  await q(page.locator('[data-testid="track-search"]').fill('zzzzqq'), 'search')
  await shoot('10-no-result-with-decks')
} else if (big) {
  await q(rowOf('').click({ timeout: 8000 }), 'first row')
  await page.keyboard.press('Shift+Enter')
  await sleep(4000)
  await shoot('1-big-a')
  await page.evaluate(() => { const s = document.querySelector('[data-testid="track-list-scroll"]'); s.scrollTop = s.scrollHeight / 2 })
  await sleep(1500)
  await shoot('2-big-middle')
}
for (const [shot, m] of Object.entries(results)) {
  const broken = Object.entries(m.checks ?? {}).filter(([, ok]) => !ok).map(([k]) => k)
  if (broken.length) console.log('CHECK FAILED', shot, broken.join(', '))
}
results.consoleErrors = [...new Set(consoleErrors)]
writeFileSync(join(outDir, `${name}.json`), JSON.stringify(results, null, 1))
console.log(name, 'done', results.consoleErrors.length, 'console errors')
await app.close()
