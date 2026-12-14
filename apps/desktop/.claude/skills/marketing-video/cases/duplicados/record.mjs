import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import { caseDir, HERE, fresh, session } from '../../kit.mjs'

const base = realpathSync(caseDir('duplicados'))
const home = join(base, 'home')
fresh(join(base, 'pristine'), home)
// rekordbox points nowhere and osascript answers empty, so the take never reads the real
// collection or the real Apple Music library: only the Serato library under this home.
const s = await session(
  'duplicados',
  { syncSerato: true, searchProviders: [], rekordboxDbPath: '/nonexistent/master.db' },
  { home, bin: join(HERE, 'cases/duplicados/bin') },
)
const { page, step, clickOn, glide, glideTo, zoomAt, unzoom } = s
const bodas = async () => {
  await clickOn(page.locator('[data-testid="source-rail-serato"]'), 800)
  await page.getByText('Bodas', { exact: true }).last().waitFor()
  await page.waitForTimeout(500)
  await clickOn(page.getByText('Bodas', { exact: true }).last(), 800)
  await page.waitForTimeout(900)
}
let ok = false
try {
  await s.startRec()
  await page.waitForTimeout(800)
  await step('open', async () => {
    await page.waitForTimeout(1500)
    await s.openFiles([join(home, 'Music', 'DJ')])
    await page.waitForTimeout(2500)
  })
  await step('serato', async () => {
    await bodas()
    zoomAt(560, 300, 1.6)
    await glide(583, 180, 900)
    await page.waitForTimeout(500)
    await glide(583, 343, 900)
  })
  await step('review', async () => {
    unzoom()
    await clickOn(page.locator('[data-testid="source-rail-tracks"]').or(page.getByText('Pistas', { exact: true }).first()).first(), 800)
    await page.waitForTimeout(800)
    await clickOn(page.locator('[data-testid="list-actions-more"]'), 800)
    await page.waitForTimeout(500)
    await clickOn(page.locator('[data-testid="list-review-open"]'), 800)
    await page.waitForTimeout(1500)
  })
  await step('dups', async () => {
    const dup = page.locator('[data-testid="music-review-filter-duplicates"]')
    if (!(await dup.isVisible())) await clickOn(page.locator('[data-testid="music-review-filter-trigger"]'), 700)
    await clickOn(dup, 700)
    await page.waitForTimeout(800)
    await clickOn(page.locator('[data-testid="music-review-row"]').first(), 800)
    await page.waitForTimeout(800)
    zoomAt(1110, 330, 1.35)
    await glideTo(page.locator('[data-testid="music-review-copy"]').first(), 1200, 0, 40)
    await glideTo(page.locator('[data-testid="music-review-copy"]').last(), 1200, 0, 40)
  })
  await step('pick', async () => {
    unzoom()
    for (let i = 0; i < 3; i++) {
      if (i) {
        await clickOn(page.locator('[data-testid="music-review-row"]').nth(i), 700)
        await page.waitForTimeout(600)
      }
      await clickOn(page.locator('[data-testid="music-review-stage"]'), 700)
      await page.waitForTimeout(500)
    }
  })
  await step('apply', async () => {
    await clickOn(page.locator('[data-testid="music-review-apply"]'), 900)
    await page.locator('[data-testid="music-review-confirm-apply"]').waitFor()
    await page.waitForTimeout(1500)
    await clickOn(page.locator('[data-testid="music-review-confirm-apply"]'), 900)
  })
  await step('done', async () => {
    await page.locator('[data-testid="music-review-continue"]').waitFor({ timeout: 60000 })
    await page.waitForTimeout(600)
    zoomAt(720, 405, 1.3)
    await glideTo(page.locator('[data-testid="music-review-done-dest-serato"]').or(page.getByText('Serato', { exact: true }).last()).first(), 1000)
  })
  await step('check', async () => {
    unzoom()
    await clickOn(page.locator('[data-testid="music-review-continue"]'), 700)
    await page.waitForTimeout(500)
    await page.keyboard.press('Escape')
    await page.locator('[data-testid="music-review-row"], [data-testid="music-review-detail"]').first().waitFor({ state: 'detached' })
    await page.waitForTimeout(400)
    await bodas()
    zoomAt(560, 300, 1.6)
    await glide(583, 180, 900)
    await page.waitForTimeout(500)
    await glide(583, 343, 900)
  })
  await step('close', async () => {
    unzoom()
    await page.waitForTimeout(800)
  })
  ok = true
} finally {
  await s.finish(ok)
}
