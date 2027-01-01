import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { session } from '../../kit.mjs'
import { BEAT, KEYS } from './count.mjs'

// No library of a DJ program is read, and Apple Music is hidden so nothing is written to it.
const s = await session('vinilo', {
  searchProviders: [],
  hiddenSources: ['appleMusic'],
  rekordboxDbPath: '/nonexistent/master.db',
})
const { page, mark } = s
let ok = false
try {
  await page.keyboard.press('Meta+k')
  await page.locator('[data-testid="palette-input"]').fill('Etiqueta de vinilo')
  await page.waitForTimeout(400)
  await page.keyboard.press('Enter')
  await page.waitForSelector('[data-testid="vinyl-sheet"]')
  // The reel paints its own keys, and the pointer has nothing to do in it.
  await page.evaluate(() => {
    document.getElementById('__cur').style.display = 'none'
  })
  await page.waitForTimeout(600)
  await s.startRec()
  await page.waitForTimeout(600)
  const start = Date.now()
  for (const { key, beat } of KEYS) {
    const left = start + beat * BEAT * 1000 - Date.now()
    if (left > 0) await page.waitForTimeout(left)
    mark(`key:${key}`)
    await page.keyboard.press(key)
  }
  await page.waitForTimeout(1500)
  const box = (sel) =>
    page.evaluate((sel) => {
      const r = document.querySelector(sel).getBoundingClientRect()
      return { x: r.x, y: r.y, w: r.width, h: r.height }
    }, sel)
  writeFileSync(
    join(s.dir, 'boxes.json'),
    JSON.stringify({
      modal: await box('[data-testid="vinyl-modal"]'),
      sheet: await box('[data-testid="vinyl-sheet"]'),
      rows: await page.locator('[data-testid="vinyl-row"]').count(),
      paper: await box('[data-testid="vinyl-paper"]'),
      print: await box('[data-testid="vinyl-print"]'),
      text: await page.locator('[data-testid="vinyl-preview"]').innerText(),
    }),
  )
  await s.shot('last')
  ok = true
} finally {
  await s.finish(ok)
}
