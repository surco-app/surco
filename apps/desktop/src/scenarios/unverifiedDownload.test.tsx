// @vitest-environment jsdom
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', async () => (await import('./electronFake')).electronFake())
vi.mock('../main/applemusic', async (original) => ({
  ...(await import('./fakeMusic')).appleMusicModule(await original()),
  scenarioFake: true,
}))
vi.mock('../main/appleMusicPlaylists', async () => (await import('./fakeMusic')).playlistsModule())
vi.mock('../main/appleMusicArtwork', async (original) =>
  (await import('./fakeMusic')).artworkModule(await original()),
)
vi.mock('../main/engineProcess', () => ({ isEngineDjRunning: vi.fn(async () => false) }))

import { saveLibraryCache } from '../main/appleMusicLibraryCache'
import { buildEngineDatabase, loadSqlJs } from '../main/engine'
import { music } from './fakeMusic'
import { audioMd5, listFiles, makeTrack, scenarioDir } from './fixtures'
import { openSurco, type Scenario } from './harness'

async function engineTitles(db: string): Promise<unknown[]> {
  const SQL = await loadSqlJs()
  const opened = new SQL.Database(readFileSync(db))
  try {
    return (opened.exec('SELECT title FROM Track ORDER BY title')[0]?.values ?? []).flat()
  } finally {
    opened.close()
  }
}

// Buying the FLAC of a track owned as an MP3 is normal: a closed Music whose saved library has
// a track of that name only says Music may play the download ('unverified'). That doubt made the
// row a library track, and the conversion went into the download's own folder and retired it.
// The row stays loose: the AIFF goes where Settings send a loose track, Music and Engine get it
// as a new track, and the download is left as it was.
describe.skipIf(process.platform !== 'darwin')(
  'Convert a download Music may have a track of the same name for',
  () => {
    let surco: Scenario
    let output: string
    let download: string
    let downloadMd5: string
    let mdb: string

    beforeAll(async () => {
      const root = scenarioDir('unverified-download')
      output = join(root, 'Surco')
      const library = join(root, 'Engine Library')
      mdb = join(library, 'Database2', 'm.db')
      mkdirSync(join(library, 'Database2'), { recursive: true })
      writeFileSync(mdb, Buffer.from(await buildEngineDatabase([], 'Surco')))
      download = makeTrack(join(root, 'Downloads', 'Plastic Dreams.flac'), {
        title: 'Plastic Dreams',
        artist: 'Jaydee',
      })
      downloadMd5 = audioMd5(download)
      music.reset()
      surco = await openSurco({
        settings: {
          outputDir: output,
          outputFormat: 'aiff',
          addToAppleMusic: true,
          keepOutputCopy: true,
          engineLibraryDir: library,
          addToEngineDj: true,
        },
      })
      await surco.drop(download)
      music.state.running = false
      saveLibraryCache([{ title: 'Plastic Dreams', artist: 'Jaydee' }])
      // The answer the editor puts on the row (App's useLibraryHeld), asked of main as it asks.
      const [held] = await window.api.libraryHolds([download], true)
      expect(held).toBe('unverified')
      surco.patchTrack('Plastic Dreams.flac', { held })
      await surco.convertAll()
    }, 120_000)

    afterAll(() => {
      surco?.close()
      saveLibraryCache([])
    })

    it('writes the AIFF to the output folder and leaves the download as it was', () => {
      expect(listFiles(output)).toEqual(['Plastic Dreams.aiff'])
      expect(existsSync(download)).toBe(true)
      expect(audioMd5(download)).toBe(downloadMd5)
      expect(listFiles(dirname(download))).toEqual(['Plastic Dreams.flac'])
    })

    it('adds the AIFF to Music and Engine DJ as a new track', async () => {
      expect(music.state.added.map((a) => a.path)).toEqual([join(output, 'Plastic Dreams.aiff')])
      expect(await engineTitles(mdb)).toEqual(['Plastic Dreams'])
    })

    it('runs without a single error the user would see', () => {
      expect(surco.errors).toEqual([])
    })
  },
)
