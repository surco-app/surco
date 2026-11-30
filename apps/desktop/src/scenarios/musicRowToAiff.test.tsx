// @vitest-environment jsdom
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', async () => (await import('./electronFake')).electronFake())
vi.mock('../main/applemusic', async (original) => ({
  ...(await import('./fakeMusic')).appleMusicModule(await original()),
  scenarioFake: true,
}))
vi.mock('../main/appleMusicPlaylists', async () => (await import('./fakeMusic')).playlistsModule())
vi.mock('../main/appleMusicArtwork', async (original) =>
  (await import('./fakeMusic')).artworkModule(await original()),
)
vi.mock('../main/rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))

import { music } from './fakeMusic'
import { listFiles, makeTrack, scenarioDir } from './fixtures'
import { openSurco, type Scenario } from './harness'
import { makeRekordbox, type RekordboxRow, rekordboxRow } from './rekordboxFixture'

// A Music row is a library track. With Apple Music on in Settings, a format change replaces
// the entry Music already has (Task 2b): the new file lands where Music files it, Music plays
// it, rekordbox follows it there, and only one AIFF of the track exists.
describe.skipIf(process.platform !== 'darwin')(
  'Convert a track of an Apple Music playlist to AIFF with Apple Music on',
  () => {
    let surco: Scenario
    let root: string
    let output: string
    let row: RekordboxRow
    let entryId: string

    beforeAll(async () => {
      root = scenarioDir('music-row-aiff')
      output = scenarioDir('music-row-out')
      const wav = makeTrack(join(root, 'Music', 'Show Me Love.wav'), {
        title: 'Show Me Love',
        artist: 'Robin S',
      })
      music.reset()
      music.state.mediaFolder = join(root, 'Media')
      const entry = music.addEntry({ location: wav, title: 'Show Me Love', artist: 'Robin S' })
      entryId = entry.persistentId
      const friday = music.addPlaylist({ name: 'Friday', entries: [entry.persistentId] })
      const db = makeRekordbox(join(root, 'rekordbox'), [
        {
          id: '900001',
          path: wav,
          title: 'Show Me Love',
          artist: 'Robin S',
          fileType: 5,
          playlists: ['pl-peak'],
          cuesMs: [32000],
        },
      ])
      surco = await openSurco({
        settings: { outputDir: output, syncRekordbox: true, rekordboxDbPath: db },
        destination: 'appleMusic',
      })
      await surco.importPlaylist(friday.persistentId, 'Friday')
      await surco.convertAll('confirm', 'aiff')
      row = rekordboxRow(db, '900001')
    }, 120_000)

    it('leaves exactly one AIFF of the track, and nothing in the output folder', () => {
      const aiffs = listFiles(root).filter((f) => f.endsWith('Show Me Love.aiff'))
      expect(aiffs).toHaveLength(1)
      expect(listFiles(output)).toEqual([])
    })

    it("keeps Music's entry playing the AIFF", () => {
      const playing = music.state.entries.filter(
        (e) => e.location !== null && e.title === 'Show Me Love' && existsSync(e.location),
      )
      expect(playing).toHaveLength(1)
      expect(playing[0].location?.endsWith('Show Me Love.aiff')).toBe(true)
    })

    // Music replaces the entry with one for the AIFF; the playlist the row came from keeps it.
    it('keeps the track in its Music playlist, on the AIFF entry', () => {
      const aiff = music.state.entries.find(
        (e) => e.title === 'Show Me Love' && e.location?.endsWith('.aiff'),
      )
      const friday = music.state.playlists.find((p) => p.name === 'Friday')
      expect(friday?.entries).toContain(aiff?.persistentId)
      expect(friday?.entries).not.toContain(entryId)
    })

    it('moves rekordbox onto the same AIFF', () => {
      const playing = music.state.entries.find(
        (e) => e.title === 'Show Me Love' && e.location?.endsWith('.aiff'),
      )
      expect(row.path.endsWith('Show Me Love.aiff')).toBe(true)
      expect(existsSync(row.path)).toBe(true)
      expect(playing?.location).toContain(row.path.split('/').slice(-2).join('/'))
    })

    it('runs without a single error the user would see', () => {
      expect(surco.errors).toEqual([])
      expect(surco.summary()).toMatchObject({ converted: 1, failed: 0 })
    })
  },
)
