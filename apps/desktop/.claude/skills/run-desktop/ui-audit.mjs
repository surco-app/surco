// Walks the built app through every settings tab and every editor section, in each UI
// language and at the smallest and a large window, and measures the layout faults a DJ
// notices at a glance: a label, heading or value set on two lines, two settings stacked with no gap, an option row split over two
// lines, a checkbox off its label's first line, text cut with no ellipsis, a button label that wraps, a control spilling
// out of its panel, a sideways scrollbar, two controls on top of each other.
//
//   node ui-audit.mjs     # writes /tmp/surco-ui-audit.json + one screenshot per surface with
//                         # findings; exit 1 if any, or if a surface could not be opened
//   AUDIT_LANGS=de,ja AUDIT_SIZES=1080x620 node ui-audit.mjs     # part of it
//
// Runs on a profile, a home folder and tracks of its own, thrown away at the end.

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { quietLaunch } from './quiet-launch.mjs'
import { testProfile } from './test-profile.mjs'

const require = createRequire(import.meta.url)
const { _electron: electron } = require('playwright-core')
const here = dirname(fileURLToPath(import.meta.url))
const appDir = resolve(here, '../../..')
const repoRoot = resolve(appDir, '../..')
const electronPath = createRequire(resolve(repoRoot, 'index.js'))('electron')
const ffmpeg = createRequire(resolve(repoRoot, 'index.js'))('ffmpeg-static')

const picked = (name, all) => process.env[name]?.split(',') ?? all
const LANGUAGES = picked('AUDIT_LANGS', ['es', 'en', 'de', 'fr', 'pt-BR', 'ca', 'it', 'ja'])
const SIZES = picked('AUDIT_SIZES', ['1080x620', '1440x900']).map((s) => s.split('x').map(Number))
// Opened by the id of their menu command, over the loaded list. None of them writes anything
// until its own button is pressed.
const COMMANDS = ['find-replace', 'rename', 'info', 'export', 'activity', 'backups']
const { TABS, ROW_OF } = (() => {
  const source = readFileSync(resolve(appDir, 'src/renderer/src/lib/settingsTabs.ts'), 'utf8')
  const tabs = []
  const rowOf = {}
  for (const [, args] of source.matchAll(/\bentry\(([^)]*)\)/g)) {
    const ids = [...args.matchAll(/'([a-z]+)'/g)].map((m) => m[1])
    if (ids.length === 0) continue
    tabs.push(...ids)
    for (const id of ids.slice(1)) rowOf[id] = ids[0]
  }
  return { TABS: tabs, ROW_OF: rowOf }
})()

// A stick nobody has to plug in: one that is empty and one another program filled, and what a plan
// over them warns of. Nothing is ever copied, since the export button is never pressed.
const STICKS = {
  lastKey: null,
  volumes: [
    { uuid: 'AUDIT-1', name: 'USB', mountPoint: '/Volumes/USB', filesystem: 'fat32', partitionScheme: 'mbr', totalBytes: 64e9, freeBytes: 41.7e9, holder: { by: 'empty', at: null }, remembered: null, stickPlaylists: null },
    { uuid: 'AUDIT-2', name: 'KINGSTON DATATRAVELER', mountPoint: '/Volumes/KINGSTON DATATRAVELER', filesystem: 'exfat', partitionScheme: 'gpt', totalBytes: 1024e9, freeBytes: 873.4e9, holder: { by: 'rekordbox', at: Date.UTC(2026, 10, 24) }, remembered: null, stickPlaylists: null },
  ],
}
const STICK_TRACKS = ['A very long title for a track that is being copied to the stick right now', 'Pray', 'Strings of Life', 'Energy Flash'].map(
  (title, i) => ({ id: `${i}`, title, artist: 'Rhythim Is Rhythim', size: 31e6, onStick: i === 1, separator: false, cover: null, wave: null }),
)
const STICK_PLAN = {
  tracks: STICK_TRACKS,
  trackCount: 1284,
  newCount: 1037,
  newBytes: 38.4e9,
  keptCount: 247,
  removedSinceLast: 12,
  warnings: [{ kind: 'exfat' }, { kind: 'gpt' }, { kind: 'sourcesUnreachable', volume: 'Public', tracks: 18 }],
}

// Runs in the page. Returns one finding per fault, named by the nearest data-testid.
// Gaps and overlaps are told of the settings alone: elsewhere rows touch, headers stay over a list
// and menus open over it by design.
const MEASURE = (scopeSelector) => {
  const scope = scopeSelector ? document.querySelector(scopeSelector) : document.body
  if (!scope) return []
  const found = []
  const visible = (el) =>
    el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) !== false &&
    el.getBoundingClientRect().width > 0 &&
    !el.closest('[aria-hidden="true"]')
  const where = (el) => {
    const t = el.closest('[data-testid]')?.getAttribute('data-testid') ?? el.tagName.toLowerCase()
    return `${t} «${(el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 50)}»`
  }
  const add = (kind, el, detail = '') => found.push({ kind, where: where(el), detail })
  // The part of an element the DJ can see: its box cut by every scrolling or clipping
  // ancestor, so a control scrolled under a header is not taken for one beside it.
  const shown = (el, scrolledToo = false) => {
    let r = el.getBoundingClientRect()
    let box = { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
    for (let a = el.parentElement; a; a = a.parentElement) {
      const cs = getComputedStyle(a)
      if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue
      if (scrolledToo && /auto|scroll/.test(cs.overflowX + cs.overflowY)) continue
      r = a.getBoundingClientRect()
      box = {
        left: Math.max(box.left, r.left),
        top: Math.max(box.top, r.top),
        right: Math.min(box.right, r.right),
        bottom: Math.min(box.bottom, r.bottom),
      }
    }
    return box.right - box.left > 0 && box.bottom - box.top > 0 ? box : null
  }
  // The most lines any one piece of text inside el is set on, counted from where its
  // glyphs land: an icon beside a label, or a badge above it, is not a wrapped label.
  const lines = (el) => {
    let most = 0
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.textContent.trim()) continue
      const range = document.createRange()
      range.selectNodeContents(n)
      const rects = [...range.getClientRects()].filter((r) => r.width > 0)
      const lh = Number.parseFloat(getComputedStyle(n.parentElement).lineHeight) || 16
      const tops = []
      for (const r of rects) if (!tops.some((t) => Math.abs(t - r.top) < lh / 2)) tops.push(r.top)
      most = Math.max(most, tops.length)
    }
    return most
  }

  // A Japanese character says as much as two letters, and takes their width.
  const wide = (text) => [...text].reduce((n, ch) => n + (/[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? 2 : 1), 0)

  // The lines an element's whole text takes, its pieces together: « · » and the figure after it
  // are separate text nodes, each on one line even when the sentence they make is on two.
  const wholeLines = (el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    const lh = Number.parseFloat(getComputedStyle(el).lineHeight) || 16
    const tops = []
    for (const r of range.getClientRects())
      if (r.width > 0 && r.height > 0 && !tops.some((t) => Math.abs(t - r.bottom) < lh / 2)) tops.push(r.bottom)
    return tops.length
  }

  for (const group of scope.querySelectorAll('[role="group"]')) {
    const buttons = [...group.querySelectorAll(':scope > button[aria-pressed]')].filter(visible)
    if (buttons.length < 2) continue
    const tops = buttons.map((b) => Math.round(b.getBoundingClientRect().top))
    const rows = new Set(tops)
    // A deliberate grid (SegmentedControl in a narrow panel) is fine as long as its rows
    // are even; a row that wrapped on its own leaves its last options alone below.
    const counts = [...rows].map((t) => tops.filter((x) => x === t).length)
    if (group.dataset.layout === 'grid' ? Math.max(...counts) - Math.min(...counts) > 1 : rows.size > 1)
      add('options-wrap', group, `${rows.size} rows`)
  }

  for (const box of scope.querySelectorAll('input[type="checkbox"], input[type="radio"]')) {
    if (!visible(box)) continue
    const label = box.closest('label')
    const text = label && [...label.querySelectorAll('span')].find((s) => s.textContent?.trim())
    if (!text) continue
    const lh = Number.parseFloat(getComputedStyle(text).lineHeight)
    const t = text.getBoundingClientRect()
    if (!lh || t.height < lh * 1.5) continue
    const b = box.getBoundingClientRect()
    const off = b.top + b.height / 2 - (t.top + lh / 2)
    if (Math.abs(off) > 2) add('checkbox-off-first-line', label, `${off.toFixed(1)}px`)
  }

  for (const el of scope.querySelectorAll('*')) {
    if (!visible(el)) continue
    const cs = getComputedStyle(el)
    const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
    if (
      hasText &&
      el.clientWidth > 1 &&
      ['hidden', 'clip'].includes(cs.overflowX) &&
      cs.textOverflow !== 'ellipsis' &&
      el.scrollWidth > el.clientWidth + 1
    )
      add('text-cut', el, `${el.scrollWidth}>${el.clientWidth}`)
    if (
      ['auto', 'scroll'].includes(cs.overflowX) &&
      el.scrollWidth > el.clientWidth + 1 &&
      el.clientWidth > 0
    )
      add('sideways-scroll', el, `${el.scrollWidth}>${el.clientWidth}`)
  }

  // A choice of a menu cut with an ellipsis: the menu takes the width its words need. The DJ's
  // own words are the exception, as long as they like: playlist names and a field's values.
  for (const el of scope.querySelectorAll('[role="menu"] *')) {
    if (!visible(el) || el.closest('[data-playlist-list], [data-testid^="field-insert-option-"]') || getComputedStyle(el).textOverflow !== 'ellipsis') continue
    if (el.scrollWidth > el.clientWidth + 1) add('menu-cut', el, `${el.scrollWidth}>${el.clientWidth}`)
  }

  // A menu taller than the window whose last choices no scroll brings into view.
  for (const menu of scope.querySelectorAll('[role="menu"], [role="listbox"]')) {
    const box = menu.getBoundingClientRect()
    if (!visible(menu) || (box.bottom <= innerHeight + 1 && box.top >= -1)) continue
    let scroller = menu.parentElement
    while (scroller && !(/auto|scroll/.test(getComputedStyle(scroller).overflowY) && scroller.scrollHeight > scroller.clientHeight))
      scroller = scroller.parentElement
    if (!scroller) add('menu-off-screen', menu, `${Math.round(box.top)}..${Math.round(box.bottom)} of ${innerHeight}`)
  }

  const holdsControl = (el) =>
    el.matches('button, input, select, textarea, [role="group"]') ||
    !!el.querySelector('button, input, select, textarea, [role="group"]')
  const ruled = (el) => {
    const cs = getComputedStyle(el)
    const side = (s) => Number.parseFloat(cs[`border${s}Width`]) > 0
    return (side('Top') || side('Bottom')) && !side('Left')
  }
  const ink = (el) => {
    const rects = []
    for (const c of [el, ...el.querySelectorAll('button, input, select, textarea')])
      if (c.matches('button, input, select, textarea') && visible(c)) rects.push(c.getBoundingClientRect())
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.textContent.trim() || !visible(n.parentElement)) continue
      const box = n.parentElement.getBoundingClientRect()
      if (box.width <= 1 && box.height <= 1) continue
      const range = document.createRange()
      range.selectNodeContents(n)
      for (const r of range.getClientRects()) if (r.width > 0) rects.push(r)
    }
    if (rects.length === 0) return null
    return {
      top: Math.min(...rects.map((r) => r.top)),
      bottom: Math.max(...rects.map((r) => r.bottom)),
    }
  }
  for (const parent of scopeSelector ? scope.querySelectorAll('*') : []) {
    const kids = [...parent.children].filter(
      (k) => visible(k) && !k.matches('[role="tab"]') && !k.querySelector('[role="tab"]'),
    )
    for (let i = 1; i < kids.length; i++) {
      const [x, y] = [kids[i - 1], kids[i]]
      const a = x.getBoundingClientRect()
      const b = y.getBoundingClientRect()
      const stacked = b.top >= a.bottom - 1 && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 20
      if (!stacked || a.height > 160 || b.height > 160) continue
      if (!holdsControl(x) || !holdsControl(y) || ruled(x) || ruled(y)) continue
      if (b.left > a.left + 12) continue
      const [p, q] = [ink(x), ink(y)]
      if (!p || !q) continue
      const gap = q.top - p.bottom
      if (gap < 8) add('settings-touch', y, `${gap.toFixed(0)}px under ${where(x)}`)
    }
  }

  // A label, heading, value or fact set on two lines. Running text wraps by nature: it is
  // longer than a label or holds a whole sentence.
  const RUNNING = /[.!?…。！？]($|\s)|[。！？]/
  for (const el of scope.querySelectorAll('*')) {
    if (el.matches('script, style, option, textarea, button') || el.closest('svg') || !visible(el)) continue
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
    const display = getComputedStyle(el).display
    if (!own || display === 'inline' || el.closest('button')) continue
    if ([...el.children].some((c) => !getComputedStyle(c).display.startsWith('inline'))) continue
    const text = el.textContent.trim()
    if (text.length < 2 || wide(text) > 48) continue
    if (RUNNING.test(text) || !shown(el, true)) continue
    const n = wholeLines(el)
    if (n > 1) add('text-wraps', el, `${n} lines in ${Math.round(el.getBoundingClientRect().width)}px`)
  }

  // The same fault made of pieces: a row whose facts moved to a second line one by one. Pieces
  // clipped out of sight on purpose are not there for the DJ, and a row of controls is not text.
  for (const row of scope.querySelectorAll('*')) {
    const cs = getComputedStyle(row)
    if (!cs.display.endsWith('flex') || cs.flexWrap === 'nowrap' || !visible(row)) continue
    if (row.querySelector('button, input, select') || row.textContent.trim().length > 60) continue
    const pieces = [...row.children].filter((c) => visible(c) && c.textContent.trim() && shown(c, true))
    const bottoms = []
    for (const c of pieces) {
      const b = c.getBoundingClientRect()
      if (!bottoms.some((y) => Math.abs(y - b.bottom) < b.height / 2)) bottoms.push(b.bottom)
    }
    if (bottoms.length > 1) add('row-wraps', row, `${bottoms.length} lines in ${Math.round(row.getBoundingClientRect().width)}px`)
  }

  const controls = [
    ...scope.querySelectorAll('button, [role="tab"], [role="menuitem"], input, select, textarea'),
  ].filter(visible)
  for (const c of controls) {
    if (c.matches('button, [role="tab"], [role="menuitem"]')) {
      const text = (c.textContent ?? '').trim()
      if (text && wide(text) < 60 && shown(c, true) && lines(c) > 1) add('button-label-wraps', c)
    }
    let clip = c.parentElement
    while (clip && getComputedStyle(clip).overflowX === 'visible') clip = clip.parentElement
    if (clip && clip !== document.body && clip !== document.documentElement) {
      const r = c.getBoundingClientRect()
      const k = clip.getBoundingClientRect()
      const scrolls = ['auto', 'scroll'].includes(getComputedStyle(clip).overflowX)
      if (!scrolls && c.clientWidth > 1 && (r.right > k.right + 1 || r.left < k.left - 1))
        add('control-spills', c, `${Math.round(r.left)}..${Math.round(r.right)} in ${Math.round(k.left)}..${Math.round(k.right)}`)
    }
  }
  for (let i = 0; scopeSelector && i < controls.length; i++)
    for (let j = i + 1; j < controls.length; j++) {
      const [a, b] = [controls[i], controls[j]]
      if (a.contains(b) || b.contains(a)) continue
      const p = shown(a)
      const q = shown(b)
      if (!p || !q) continue
      // One laid inside the other on purpose: a clear button in a search field, a drag
      // handle over its row.
      const inside = (x, y) =>
        x.left >= y.left - 1 && x.right <= y.right + 1 && x.top >= y.top - 1 && x.bottom <= y.bottom + 1
      if (inside(p, q) || inside(q, p)) continue
      const w = Math.min(p.right, q.right) - Math.max(p.left, q.left)
      const h = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top)
      if (w > 3 && h > 3) add('controls-overlap', a, `with ${where(b)}`)
    }
  return found
}

async function main() {
  const work = mkdtempSync(join(tmpdir(), 'surco-ui-audit-'))
  // AUDIT_FX names a folder where the tracks stay between runs: making them takes a while.
  const fixtures = process.env.AUDIT_FX ?? work
  if (!existsSync(join(fixtures, 'fx/player/tracks.json')))
    for (const script of ['fixtures-list.mjs', 'fixtures-player.mjs'])
      execFileSync(process.execPath, [join(here, 'worst-case', script)], {
        env: { ...process.env, WORST_DIR: fixtures },
        stdio: 'inherit',
      })
  const tracks = JSON.parse(readFileSync(join(fixtures, 'fx/player/tracks.json'), 'utf8'))
  // A lossless copy of a track the Traktor collection holds as MP3, so the library section has
  // two copies to compare and opens its table.
  const twin = join(work, 'twin.flac')
  execFileSync(ffmpeg, ['-y', '-i', tracks.d1.path, '-map', '0:a', twin], { stdio: 'ignore' })
  const ud = join(work, 'profile')
  testProfile(ud, {
    outputDir: join(work, 'Surco'),
    language: LANGUAGES[0],
    autoMatch: false,
    analyzeInBackground: false,
    learnCues: false,
    traktorNmlPath: join(fixtures, 'fx/player/collection.nml'),
  })
  // A second program to take a playlist to: an empty Serato library in the home made for the run.
  const utf16 = Buffer.from('2.0/Serato Scratch LIVE Database', 'utf16le').swap16()
  const size32 = Buffer.alloc(4)
  size32.writeUInt32BE(utf16.length)
  const quiet = quietLaunch(resolve(appDir, 'out/main/index.js'), electronPath)
  const serato = join(quiet.env.HOME, 'Music', '_Serato_')
  mkdirSync(serato, { recursive: true })
  writeFileSync(join(serato, 'database V2'), Buffer.concat([Buffer.from('vrsn'), size32, utf16]))
  const app = await electron.launch({
    executablePath: quiet.executablePath,
    args: [quiet.entry, '--force-device-scale-factor=1', `--user-data-dir=${ud}`],
    env: {
      ...process.env,
      ...quiet.env,
      PATH: `${join(here, 'fake-bin')}:${process.env.PATH}`,
      ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
    },
  })
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  page.setDefaultTimeout(6000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const report = []
  const missed = new Map()
  const seen = new Map()
  const shots = '/tmp/surco-ui-audit'
  rmSync(shots, { recursive: true, force: true })
  mkdirSync(shots, { recursive: true })
  let lang = LANGUAGES[0]
  let size = SIZES[0]
  const record = async (surface, scope = null) => {
    await page.waitForTimeout(180)
    seen.set(surface, (seen.get(surface) ?? 0) + 1)
    const findings = await page.evaluate(MEASURE, scope)
    const name = `${surface}-${lang}-${size.join('x')}`.replace(/[^\w.-]/g, '_')
    if (findings.length > 0 || process.env.AUDIT_SHOTS) await page.screenshot({ path: `${shots}/${name}.png` })
    for (const f of findings) report.push({ surface, lang, size: size.join('x'), ...f })
  }
  // A surface that could not be opened was not measured: it is told at the end, never skipped
  // in silence.
  const attempt = async (surface, open) => {
    try {
      await open()
    } catch (e) {
      await page.screenshot({ path: `${shots}/NOT-MEASURED-${surface}-${lang}.png` }).catch(() => {})
      missed.set(surface, `${lang}: ${String(e).split('\n')[0].slice(0, 140)}`)
    }
  }
  const command = (id) =>
    app.evaluate(({ BrowserWindow }, id) => BrowserWindow.getAllWindows()[0].webContents.send('menu:command', id), id)
  const resize = () =>
    app.evaluate(({ BrowserWindow }, [w, h]) => {
      const win = BrowserWindow.getAllWindows()[0]
      win.webContents.setZoomFactor(1)
      win.setContentSize(w, h)
    }, size)
  const shut = async () => {
    for (let i = 0; i < 3 && (await page.locator('[role="dialog"], [data-testid$="-backdrop"]').count()) > 0; i++) {
      await page.keyboard.press('Escape')
      await page.waitForTimeout(120)
    }
  }

  // A clean report means nothing if the rule went blind: a heading broken in the middle of a
  // figure and a row that lost a piece to a second line are put on screen, and must be told.
  const selfCheck = async () => {
    await page.evaluate(() => {
      const box = document.createElement('div')
      box.dataset.testid = 'audit-planted'
      box.style.cssText = 'position:fixed;top:0;left:0;width:160px;z-index:99999'
      box.innerHTML =
        '<div>Apple Music · AAC · 262 kbps · 44.1 kHz</div><div style="display:flex;flex-wrap:wrap"><span>MusicBrainz 1998</span><span>Digital Media</span></div>'
      document.body.append(box)
    })
    const kinds = (await page.evaluate(MEASURE, '[data-testid="audit-planted"]')).map((f) => f.kind)
    await page.evaluate(() => document.querySelector('[data-testid="audit-planted"]').remove())
    for (const kind of ['text-wraps', 'row-wraps'])
      if (!kinds.includes(kind)) throw new Error(`the audit no longer sees a planted ${kind}`)
  }
  // What the app shows by itself at launch: the first run and the news after an update. Each is
  // decided from the stored settings, so those are set and the page loaded again.
  const launched = async (patch, selector) => {
    await page.evaluate((p) => window.api.saveSettings(p), { language: lang, ...patch })
    await page.reload()
    await page.waitForSelector(selector)
    await page.waitForTimeout(200)
  }
  const launch = async () => {
    await attempt('onboarding', async () => {
      await launched({ hasSeenOnboarding: false }, '[data-testid="onboarding-next"]')
      const steps = await page.locator('[data-testid^="onboarding-step-dot-"]').count()
      for (let i = 1; i <= steps; i++) {
        await record(`onboarding-${i}`)
        if (i < steps) await page.click('[data-testid="onboarding-next"]')
      }
    })
    await attempt('whats-new', async () => {
      await launched({ hasSeenOnboarding: true, lastSeenChangelogVersion: '1.55.0' }, '[data-testid="whats-new-close"]')
      await record('whats-new')
    })
  }
  // Every menu that opens from a button of the editor, or of the columns beside it. Opening one
  // changes nothing. A column's name is left out: its click sorts, and its menu is a right click.
  const menus = async (surface, editor = true) => {
    const buttons = await page.evaluate((editor) => {
      const found = []
      for (const b of document.querySelectorAll('button[aria-haspopup]')) {
        const inEditor = b.closest('[data-testid="editor-scroll"]') || b.dataset.testid?.startsWith('process-')
        if (!!inEditor !== editor || b.disabled || b.ariaDisabled === 'true') continue
        if (!b.checkVisibility({ visibilityProperty: true }) || b.dataset.testid?.startsWith('list-column-')) continue
        const id = b.dataset.testid ?? b.getAttribute('aria-label') ?? 'menu'
        if (found.includes(id)) continue
        b.dataset.auditMenu = id
        found.push(id)
      }
      return found
    }, editor)
    if (buttons.length === 0) throw new Error(`no menus in ${editor ? 'the editor' : 'the columns'}`)
    for (const id of buttons)
      await attempt(`${surface}-${id}`, async () => {
        const button = page.locator(`[data-audit-menu="${id}"]`).first()
        await button.scrollIntoViewIfNeeded()
        await button.click()
        await page.waitForFunction((x) => document.querySelector(`[data-audit-menu="${x}"]`)?.getAttribute('aria-expanded') === 'true', id, { timeout: 2000 })
        await record(`${surface}-${id}`)
        await page.keyboard.press('Escape')
        await page.waitForTimeout(80)
      })
  }
  // A right click's menu, and each of the menus that open out of it.
  const contextMenu = (surface, target, testid) =>
    attempt(surface, async () => {
      await target.scrollIntoViewIfNeeded()
      // Forced: a name that is dimmed still has its menu.
      await target.click({ button: 'right', force: true })
      const menu = page.getByTestId(testid)
      await menu.waitFor()
      await record(surface)
      // Taller than the window: the wheel has to bring its last choice into view.
      if (await menu.evaluate((el) => el.getBoundingClientRect().top < 0)) throw new Error('it does not open at its first choice')
      const below = () => menu.evaluate((el) => el.getBoundingClientRect().bottom > innerHeight + 1)
      if (await below()) {
        await menu.hover({ position: { x: 20, y: 100 } })
        await page.mouse.wheel(0, 2000)
        await page.waitForTimeout(200)
        await record(`${surface}-end`)
        if (await below()) throw new Error('its last choices cannot be reached')
        await page.mouse.wheel(0, -2000)
        await page.waitForTimeout(200)
      }
      const outs = await menu.locator('[aria-haspopup="menu"]').evaluateAll((els) => els.map((e) => e.dataset.testid))
      for (const id of outs) {
        await page.getByTestId(id).hover()
        await page.waitForFunction((x) => document.querySelector(`[data-testid="${x}"]`)?.ariaExpanded === 'true', id, { timeout: 2000 })
        await record(`${surface}-${id}`)
      }
      // One at a time: an Escape with no menu left open clears the selection.
      for (let i = 0; i < 3 && (await menu.count()) > 0; i++) {
        await page.keyboard.press('Escape')
        await page.waitForTimeout(100)
      }
      if ((await menu.count()) > 0) throw new Error('the menu stayed open')
    })
  // Every section of the editor open and its form at the top. Clicked in the page: a header
  // that the opening of another one moved is still the same header.
  const unfold = async () => {
    await page.waitForSelector('[data-section-header]')
    await page.evaluate(() => {
      for (const h of document.querySelectorAll('[data-section-header][aria-expanded="false"]')) h.click()
    })
    await page.waitForTimeout(400)
    const folded = await page.locator('[data-section-header][aria-expanded="false"]').count()
    if (folded > 0) throw new Error(`${folded} sections stayed folded`)
  }
  const settings = async () => {
    await page.click('[data-testid="open-settings"]')
    await page.click('[data-testid="settings-tab-general"]')
    await page.click('[data-testid="settings-language"]')
    await page.click(`[data-testid="settings-language-option-${lang}"]`)
    for (const tab of TABS) {
      const row = ROW_OF[tab]
      if (row) await page.click(`[data-testid="settings-tab-${row}"]`)
      const button = page.locator(`[data-testid="${row ? 'settings-subtab' : 'settings-tab'}-${tab}"]`)
      if ((await button.count()) === 0) {
        missed.set(`settings-${tab}`, `${lang}: no tab`)
        continue
      }
      await button.click()
      await record(`settings-${tab}`, '[role="dialog"]')
    }
    await page.click('[data-testid="settings-close"]')
    await page.waitForTimeout(150)
  }
  const list = async () => {
    await page.locator('[data-testid="track-row"]').first().click()
    await page.waitForTimeout(300)
    await unfold()
    await record('editor')
    await attempt('menu', () => menus('menu'))
    await attempt('menu-list', () => menus('menu-list', false))
    await attempt('filters', async () => {
      await page.click('[data-testid="quality-filter-trigger"]')
      const sections = await page.$$eval('[data-testid^="quality-filter-section-"]', (els) =>
        els.map((e) => e.dataset.testid).filter((t) => /^quality-filter-section-[a-z]+$/i.test(t)),
      )
      for (const id of sections) {
        await page.getByTestId(id).click()
        await record(`filters-${id.split('-').pop()}`)
      }
    })
    await shut()
    await contextMenu('context-menu', page.locator('[data-testid="track-row"]').first(), 'track-menu')
    await shut()
    for (const id of COMMANDS) {
      await attempt(id, async () => {
        const before = await page.evaluate(() => document.body.innerText)
        await command(id)
        await page.waitForTimeout(150)
        if ((await page.evaluate(() => document.body.innerText)) === before) throw new Error('nothing opened')
        await record(id)
      })
      if (id === 'activity') await page.click('[data-testid="activity-close"]').catch(() => {})
      await shut()
    }
    await page.click('[data-testid="source-rail-tracks"]')
    await page.locator('[data-testid="track-row"]').first().click()
    await page.keyboard.press('Meta+a')
    await page.waitForTimeout(300)
    await unfold()
    await record('editor-several')
    await attempt('menu-several', () => menus('menu-several'))
    await attempt('menu-list-several', () => menus('menu-list-several', false))
    await contextMenu('context-menu-several', page.locator('[data-testid="track-row"]').first(), 'track-menu')
  }
  const comparison = async () => {
    const own = page.locator('[data-testid="track-row"]', { hasText: tracks.d1.title }).first()
    await own.scrollIntoViewIfNeeded()
    await own.click()
    await page.waitForTimeout(300)
    await unfold()
    const row = page.locator('[data-testid="library-row"][data-row="traktor"]')
    // It opens once the two files have been measured against each other.
    await page.locator('[data-testid="library-row"][data-row="traktor"][aria-expanded]').waitFor({ timeout: 40000 })
    if ((await row.getAttribute('aria-expanded')) !== 'true') await row.click()
    await page.locator('[data-testid="copy-comparison"]').scrollIntoViewIfNeeded()
    await record('comparison')
  }
  const library = async () => {
    await page.click('[data-testid="source-rail-traktor"]')
    await page.waitForSelector('[data-testid="source-tree"]')
    await record('sources')
    await page.getByText('Worst', { exact: true }).first().click()
    await page.locator('[data-testid="track-row"]').first().waitFor({ timeout: 60000 })
    await page.locator('[data-testid="track-row"]', { hasText: tracks.long.title.slice(0, 15) }).first().click()
    await page.waitForTimeout(300)
    await unfold()
    await record('editor-library')
    await attempt('menu-library', () => menus('menu-library'))
    await attempt('menu-list-library', () => menus('menu-list-library', false))
    await contextMenu('context-menu-library', page.locator('[data-testid="track-row"]').first(), 'track-menu')
    // Surco's own smart list, told to the page over a playlist that is there: a saved one would be
    // written into every library the app finds.
    const one = (await page.locator('[data-testid^="source-node-"]', { hasText: /^One/ }).first().getAttribute('data-testid')).replace('source-node-', '')
    await app.evaluate(({ BrowserWindow, ipcMain }, playlistId) => {
      const list = { id: 'audit', name: 'One', match: 'all', rules: [{ field: 'genre', op: 'is', value: 'House' }], links: { traktor: { playlistId } } }
      ipcMain.removeHandler('smartLists:list')
      ipcMain.handle('smartLists:list', () => [list])
      BrowserWindow.getAllWindows()[0].webContents.send('smartLists:changed')
    }, one)
    await page.waitForSelector('[data-testid="source-node-surco-smart-icon"]')
    for (const [name, node] of [['all', null], ['playlist', 'Worst'], ['folder', 'Sets'], ['smart', 'One']]) {
      const row = page.locator('[data-testid^="source-node-"]:not([data-testid^="source-node-count"]):not([data-testid^="source-node-expand"])')
      const target = name === 'all' ? row.filter({ has: page.getByTestId('source-node-all-icon') }) : row.filter({ hasText: new RegExp(`^${node}`) })
      await contextMenu(`tree-menu-${name}`, target.first(), 'source-tree-menu')
    }
    await attempt('move-to', async () => {
      await command('move-to')
      await page.waitForSelector('[data-testid="move-to"]')
      await record('move-to')
    })
    await shut()
    // Several tracks whose artwork differs, which the loaded list has none of.
    await page.keyboard.press('Meta+a')
    await page.waitForTimeout(400)
    await unfold()
    await record('editor-library-several')
    await attempt('smart-list', async () => {
      await page.click('[data-testid="source-tree-new-smart"]')
      await page.waitForSelector('[data-testid="smart-cancel"]')
      await record('smart-list')
    })
    await shut()
    await attempt('session', async () => {
      const before = await page.locator('[role="dialog"]').count()
      await command('new-session')
      await page.waitForTimeout(400)
      if ((await page.locator('[role="dialog"]').count()) === before) throw new Error('nothing opened')
      await record('session')
      await page.click('[data-testid="session-wizard-duration-custom"]')
      await record('session-custom')
      await page.click('[data-testid="session-wizard-next"]')
      await page.locator('[data-testid^="session-wizard-role-"]').first().click()
      await record('session-sources')
      await page.click('[data-testid="session-wizard-next"]')
      await page.waitForSelector('[data-testid="session-wizard-build"]')
      await record('session-character')
    })
    await shut()
    await attempt('lost-files', async () => {
      await command('lost-files')
      await page.waitForSelector('[data-testid^="lost-files-row-"]')
      await record('lost-files')
    })
    await shut()
    await attempt('usb', async () => {
      await page.click('[data-testid="source-tree-export-usb"]')
      await page.click('[data-testid="usb-volume-pick-AUDIT-2"]')
      await page.locator('[data-testid^="check-node-"]').first().click()
      await page.waitForSelector('[data-testid="usb-warning-exfat"]')
      await record('usb')
      const tell = (...events) =>
        app.evaluate(({ BrowserWindow }, list) => {
          for (const e of list) BrowserWindow.getAllWindows()[0].webContents.send('usb:event', e)
        }, events)
      await tell(
        { type: 'started', tracks: STICK_TRACKS, targetName: 'KINGSTON DATATRAVELER', startedAt: Date.now() - 60000 },
        { type: 'track', index: 1, state: 'kept' },
        { type: 'progress', index: 0, bytes: 12e6 },
      )
      await record('usb-copying')
      await tell({ type: 'finished', outcome: 'done', tracks: 1284, failed: 3, ms: 754000, syncFiles: true })
      await record('usb-done')
      await page.click('[data-testid="usb-close"]')
    })
    await shut()
    await attempt('help', async () => {
      await page.click('[data-testid="open-help"]')
      await record('help')
    })
  }
  const player = async () => {
    await page.click('[data-testid="player-switch-player"]')
    for (const [name, key] of [[tracks.long.title, 'Shift+Enter'], [tracks.set.title, 'Enter']]) {
      await page.locator('[data-testid="track-row"]', { hasText: name.slice(0, 20) }).first().click()
      await page.keyboard.press(key)
      await page.waitForTimeout(400)
    }
    await record('player')
    for (const deck of ['a', 'b']) {
      await page.locator(`[data-testid="mix-deck-${deck}"] [data-testid="mix-pitch-menu"]`).click()
      await record(`player-tempo-${deck}`)
      await shut()
    }
    await contextMenu('player-columns-menu', page.locator('[data-testid="list-column-title"]'), 'view-menu')
    await contextMenu('player-order-menu', page.locator('[data-testid="list-column-order"]'), 'list-column-order-menu')
  }

  try {
    await page.waitForSelector('[data-testid="open-settings"]', { timeout: 20000 })
    await app.evaluate(
      ({ ipcMain }, [sticks, plan]) => {
        for (const [channel, answer] of [['usb:volumes', sticks], ['usb:plan', { ok: true, plan }]]) {
          ipcMain.removeHandler(channel)
          ipcMain.handle(channel, () => answer)
        }
        // Refused, so that a click gone wrong can never write to a stick that is plugged in.
        ipcMain.removeHandler('usb:export')
        ipcMain.handle('usb:export', () => ({ ok: false, reason: 'unsupported' }))
      },
      [STICKS, STICK_PLAN],
    )
    for (size of SIZES) {
      await resize()
      for (lang of LANGUAGES) await launch()
    }
    await launched({ hasSeenOnboarding: true, lastSeenChangelogVersion: '99.0.0' }, '[data-testid="open-settings"]')
    await app.evaluate(({ BrowserWindow }, p) => {
      const win = BrowserWindow.getAllWindows()[0]
      win.webContents.setAudioMuted(true)
      win.webContents.send('open-files', p)
    }, [join(fixtures, 'fx/worst'), twin])
    await page.waitForSelector('[data-testid="track-row"]', { timeout: 20000 })
    await selfCheck()
    for (size of SIZES) {
      await resize()
      for (lang of LANGUAGES) {
        const started = Date.now()
        await attempt('settings', settings)
        await shut()
        await attempt('list', list)
        await shut()
        await attempt('comparison', comparison)
        await attempt('library', library)
        await shut()
        await attempt('player', player)
        await shut()
        await page.click('[data-testid="player-switch-list"]').catch(() => {})
        await page.click('[data-testid="source-rail-tracks"]').catch(() => {})
        console.log(`${lang} ${size.join('x')} ${Math.round((Date.now() - started) / 1000)} s`)
      }
    }
  } finally {
    await app.close()
    rmSync(work, { recursive: true, force: true })
  }
  writeFileSync('/tmp/surco-ui-audit.json', JSON.stringify(report, null, 2))
  const byFault = new Map()
  for (const f of report) {
    const key = `${f.kind} ${f.where} ${f.detail}`
    byFault.set(key, [...(byFault.get(key) ?? []), `${f.surface}/${f.lang}/${f.size}`])
  }
  for (const [key, where] of byFault) console.log(`${key}\n    ${where.slice(0, 6).join(', ')}${where.length > 6 ? ` +${where.length - 6}` : ''}`)
  console.log(`${seen.size} surfaces: ${[...seen].map(([name, n]) => `${name} ${n}`).join(', ')}`)
  for (const [surface, why] of missed) console.log(`NOT MEASURED ${surface} (${why})`)
  console.log(`${byFault.size} distinct faults, ${report.length} findings`)
  process.exit(report.length > 0 || missed.size > 0 ? 1 : 0)
}

main().catch((e) => {
  console.error(e)
  process.exit(2)
})
