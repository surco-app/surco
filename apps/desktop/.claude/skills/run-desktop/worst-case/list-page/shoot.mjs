// node shoot.mjs <name> "<query>" [height] [zoom] : a capture of the page and what it measured.
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
const skill = process.env.SKILL_MODULES ?? join(import.meta.dirname, '../..')
const { chromium } = createRequire(join(skill, 'driver.mjs'))('playwright-core')
const out = join(process.env.WORST_DIR ?? '/tmp/surco-worst-case', 'pshots')
mkdirSync(out, { recursive: true })
const shots = JSON.parse(process.argv[2])
const browser = await chromium.launch({ executablePath: process.env.BROWSER_BIN ?? '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser', headless: true })
for (const [name, query, height = 1000, scale = 2] of shots) {
  const q = new URLSearchParams(query)
  const page = await browser.newPage({ viewport: { width: Math.max(Number(q.get('w') ?? 363), 320), height }, deviceScaleFactor: scale })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(`http://localhost:5199/?${query}`)
  await page.waitForSelector('[data-testid="worst-pane"]', { timeout: 30000 })
  await page.waitForTimeout(700)
  await page.addStyleTag({ content: '[data-testid="worst-bar"]{display:none!important}' })
  const rows = await page.evaluate(() => [...document.querySelectorAll('[data-testid="track-row"]')].slice(0, 14).map((r, i) => {
    const rb = r.getBoundingClientRect()
    const box = (e) => e.getBoundingClientRect()
    const vis = (e) => !e.closest('.sr-only,[data-testid="track-key-sizer"],[role="tooltip"]') && getComputedStyle(e).visibility !== 'hidden'
    const over = [...r.querySelectorAll('[data-testid]')].filter((e) => vis(e) && box(e).width > 0 && (box(e).right > rb.right + 0.5 || box(e).left < rb.left - 0.5)).map((e) => `${e.dataset.testid} ${Math.round(box(e).right - rb.right)}`)
    const spill = [...r.querySelectorAll('[data-testid^="row-col"],[data-testid="track-duration-slot"],[data-testid="track-detail-line"],[data-testid="track-title-line"],[data-testid="list-position"]')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => `${e.dataset.testid} ${e.scrollWidth}/${e.clientWidth}`)
    const w = (id) => { const e = r.querySelector(`[data-testid="${id}"]`); return e ? Math.round(box(e).width) : null }
    const title = r.querySelector('[data-testid="track-title"]')?.parentElement
    const artist = r.querySelector('[data-testid="track-artist"]')?.parentElement
    return [i, `h${Math.round(rb.height)}`, `title ${title ? Math.round(box(title).width) : '-'}`, `artist ${artist ? Math.round(box(artist).width) : '-'}`, `fig ${w('track-duration-slot')} «${r.querySelector('[data-testid="track-figure"]')?.childNodes[0]?.textContent ?? ''}»`, over.length ? `OVER ${over}` : '', spill.length ? `SPILL ${spill}` : ''].filter(Boolean).join(' | ')
  }))
  await page.screenshot({ path: join(out, `${name}.png`) })
  console.log(`\n== ${name} ${errors.join(' ; ')}\n${rows.join('\n')}`)
  await page.close()
}
await browser.close()
