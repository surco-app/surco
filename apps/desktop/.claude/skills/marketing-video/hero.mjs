// Takes the picture of the whole app that the READMEs show and that the site hands search
// engines: a folder of tracks, one picked and its Discogs match applied, in every app language.
//
//   node hero.mjs [--lang es,en]   # default: every app language
//
// Writes apps/web/public/hero-app-<lang>.webp and nothing else. The tracks are read from
// SURCO_HERO_DIR (default: the NAS folder below), on a throwaway profile with no rekordbox and
// Music hidden: with Music on the rail the app writes its Grouping into the real audio files.
// Search runs without a Discogs token.

import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { quietLaunch } from '../run-desktop/quiet-launch.mjs'
import { APP_DIR, ELECTRON, MAIN_ENTRY, ROOT } from './kit.mjs'

const SOURCE = process.env.SURCO_HERO_DIR || '/Volumes/Public/Musica/FLAC/bases buenas'
const FIRST = 'Bom Da De'
const PICK = 'Fire Wire (Club Mix)'
const WIDTH = 1440
const HEIGHT = 894
const OUT = resolve(APP_DIR, '../web/public')
const LANGUAGES = ['es', 'en', 'de', 'fr', 'pt-BR', 'ja', 'ca', 'it']

const { _electron: electron } = createRequire(
  join(ROOT, 'apps/desktop/.claude/skills/run-desktop/package.json'),
)('playwright-core')

async function shoot(lang) {
  const work = join(tmpdir(), `surco-hero-${lang}-${Date.now()}`)
  const ud = join(work, 'ud')
  mkdirSync(ud, { recursive: true })
  writeFileSync(
    join(ud, 'settings.json'),
    JSON.stringify({
      theme: 'dark',
      language: lang,
      hasSeenOnboarding: true,
      lastSeenChangelogVersion: '99.0.0',
      donateNudgeDismissed: true,
      betaUpdates: false,
      searchProviders: ['discogs'],
      autoMatch: false,
      hiddenSources: ['appleMusic'],
      outputFormat: 'aiff',
      outputDir: join(work, 'Surco'),
      addToAppleMusic: false,
      syncRekordbox: false,
      syncTraktor: false,
      syncEngineDj: false,
      addToEngineDj: false,
      rekordboxDbPath: join(work, 'no-rekordbox/master.db'),
      deezerProviderMigrated: true,
      musicbrainzProviderMigrated: true,
      backupPolicyMigrated: true,
      backupLimitsMigrated: true,
      trackImportFieldsMigrated: true,
      outputCopyMigrated: true,
      mixInBarsMigrated: true,
    }),
  )
  const quiet = quietLaunch(MAIN_ENTRY, ELECTRON)
  const app = await electron.launch({
    executablePath: quiet.executablePath,
    args: [quiet.entry, '--force-device-scale-factor=2', `--user-data-dir=${ud}`],
    env: { ...process.env, ...quiet.env, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' },
  })
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await app.evaluate(
    ({ BrowserWindow }, [w, h]) => {
      const win = BrowserWindow.getAllWindows()[0]
      win.webContents.setZoomFactor(1)
      win.setContentSize(w, h)
      win.center()
    },
    [WIDTH, HEIGHT],
  )
  await page.waitForTimeout(1200)
  const files = readdirSync(SOURCE)
    .filter((f) => f.endsWith('.flac'))
    .sort()
    .map((f) => join(SOURCE, f))
  await app.evaluate(
    ({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0].webContents.send('open-files', p),
    files,
  )
  await page.waitForSelector('[data-testid="track-row"]', { timeout: 60000 })
  // The header counts the tags still being read; the picture waits for it.
  await page
    .locator('[data-testid="top-progress"]')
    .waitFor({ state: 'hidden', timeout: 120000 })
    .catch(() => {})
  await page.waitForTimeout(1500)
  const row =(title) => page.locator('[data-testid="track-row"]', { hasText: title }).first()
  const matched = async () => {
    await page.locator('[data-testid="discogs-track"]').first().waitFor({ timeout: 60000 })
    await page.waitForTimeout(1500)
  }
  await row(FIRST).click()
  await matched()
  await page.mouse.move(2, 2)

  await row(PICK).click()
  await matched()
  await page
    .locator('[data-testid="discogs-track"]', { hasText: 'Club Mix' })
    .first()
    .click()
  await page.waitForTimeout(1800)
  const still = join(work, 'still.png')
  await page.screenshot({ path: still })
  app.process().kill('SIGKILL')
  execFileSync('cwebp', [
    '-quiet', '-q', '82', '-resize', '2000', '0', still, '-o', join(OUT, `hero-app-${lang}.webp`),
  ])
  rmSync(work, { recursive: true, force: true })
  console.log(`hero ${lang}`)
}

const flag = process.argv.indexOf('--lang')
const langs = flag >= 0 ? process.argv[flag + 1].split(',') : LANGUAGES
for (const lang of langs) await shoot(lang)
process.exit(0)
