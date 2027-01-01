// @vitest-environment jsdom
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fireEvent, screen, waitFor } from '@testing-library/react'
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
vi.mock('../main/traktorProcess', () => ({ isTraktorRunning: vi.fn().mockResolvedValue(false) }))
vi.mock('../main/rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))

import { toNmlLocation } from '../main/ffmpeg'
import { findEntries } from '../main/traktorNml'
import { bootVolumeName } from '../main/traktorNmlLibrary'
import { type AppScenario, openApp } from './app'
import { osTrash } from './electronFake'
import { music } from './fakeMusic'
import { makeTrack, scenarioDir } from './fixtures'
import { makeRekordbox, rekordboxPaths, rekordboxRow } from './rekordboxFixture'

const TAGS = { title: 'Show Me Love', artist: 'Robin S' }

function traktorCollection(source: string): string {
  const { volume: pathVolume, dir, file } = toNmlLocation(source)
  const volume = pathVolume || bootVolumeName()
  return `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<NML VERSION="19"><HEAD COMPANY="www.native-instruments.com" PROGRAM="Traktor"></HEAD>
<COLLECTION ENTRIES="1">
<ENTRY MODIFIED_DATE="2026/10/14" TITLE="Show Me Love" ARTIST="Robin S"><LOCATION DIR="${dir}" FILE="${file}" VOLUME="${volume}" VOLUMEID="${volume}"></LOCATION>
</ENTRY>
</COLLECTION>
<PLAYLISTS><NODE TYPE="FOLDER" NAME="$ROOT"><SUBNODES COUNT="1">
<NODE TYPE="PLAYLIST" NAME="Peak"><PLAYLIST ENTRIES="1" TYPE="LIST" UUID="peak">
<ENTRY><PRIMARYKEY TYPE="TRACK" KEY="${volume}${dir}${file}"></PRIMARYKEY></ENTRY>
</PLAYLIST></NODE>
</SUBNODES></NODE></PLAYLISTS>
</NML>
`
}

// The track the DJ deletes, in Music inside a playlist the Music tab opens. Returns its
// file and the id of that playlist's node in the source tree.
function musicTrack(root: string): { file: string; entry: string; node: string } {
  const file = makeTrack(join(root, 'Music', 'Show Me Love.aiff'), { ...TAGS, signal: 'kick' })
  music.reset()
  const entry = music.addEntry({ location: file, ...TAGS, durationSec: 8 })
  const playlist = music.addPlaylist({ name: 'Friday', entries: [entry.persistentId] })
  return { file, entry: entry.persistentId, node: playlist.persistentId }
}

// A playlist's rows show before main has stat'ed their files, and main grants a file to the
// window only then: a delete sent earlier names a file main refuses to touch. Under a loaded
// suite that window lasted long enough to fail the delete.
async function deleteFromMusicTab(node: string, file: string): Promise<void> {
  fireEvent.click(await screen.findByTestId('source-rail-appleMusic'))
  fireEvent.click(await screen.findByTestId(`source-node-${node}`))
  const row = await screen.findByTestId('track-row', {}, { timeout: 30_000 })
  await waitFor(
    async () => {
      if (!(await window.api.keepsTrash(file)))
        throw new Error('scenario: main never granted the file')
    },
    { timeout: 60_000 },
  )
  fireEvent.contextMenu(row)
  fireEvent.click(screen.getByTestId('track-menu-delete'))
  fireEvent.click(await screen.findByTestId('confirm-ok'))
}

// Deleting a track from the Music tab used to take the Music entry and the file and leave the
// DJ library pointing at nothing: Traktor showed it missing in the playlist at the next gig.
// Now the delete goes through the DJ libraries first, then Music, then the Trash.
describe.skipIf(process.platform !== 'darwin')(
  'Delete a track from the Music tab and Traktor forgets it too',
  () => {
    let surco: AppScenario
    let file: string
    let entry: string
    let nml: string
    let trashedBefore: number

    beforeAll(async () => {
      const root = scenarioDir('music-tab-delete-traktor')
      const track = musicTrack(root)
      file = track.file
      entry = track.entry
      nml = join(scenarioDir('music-tab-delete-traktor-library'), 'collection.nml')
      writeFileSync(nml, traktorCollection(file))
      surco = await openApp({
        settings: { syncTraktor: true, traktorNmlPath: nml },
        destination: 'appleMusic',
      })
      trashedBefore = osTrash.length
      await deleteFromMusicTab(track.node, file)
      await waitFor(() => expect(screen.queryAllByTestId('track-row')).toHaveLength(0), {
        timeout: 60_000,
      })
    }, 120_000)

    // The delete reads the Music tab's playlist again; its rows land after the checks above.
    afterAll(async () => {
      await surco.settled()
      surco.close()
    }, 60_000)

    it('takes the entry out of the Traktor collection and its playlist', () => {
      const after = readFileSync(nml, 'utf8')
      expect(findEntries(after)).toEqual([])
      expect(after).not.toContain('PRIMARYKEY')
    })

    it('takes the entry out of Music', () => {
      expect(music.entry(entry)).toBeUndefined()
    })

    it('sends the file to the Trash', () => {
      expect(osTrash.slice(trashedBefore)).toEqual([file])
      expect(existsSync(file)).toBe(false)
    })

    it('runs without a single error the user would see', () => {
      expect(surco.errors).toEqual([])
    })
  },
)

// rekordbox keeps the row (deleting it is not measured yet), so the file it still lists stays
// on disk, and the DJ is told why rather than finding it still there.
describe.skipIf(process.platform !== 'darwin')(
  'Delete a track from the Music tab and rekordbox takes it out of its playlists',
  () => {
    let surco: AppScenario
    let file: string
    let entry: string
    let db: string
    let trashedBefore: number

    beforeAll(async () => {
      const root = scenarioDir('music-tab-delete-rekordbox')
      const track = musicTrack(root)
      file = track.file
      entry = track.entry
      db = makeRekordbox(join(root, 'rekordbox'), [
        { id: '900001', path: file, ...TAGS, fileType: 12, playlists: ['pl-peak'] },
      ])
      surco = await openApp({
        settings: { syncRekordbox: true, rekordboxDbPath: db },
        destination: 'appleMusic',
      })
      trashedBefore = osTrash.length
      await deleteFromMusicTab(track.node, file)
      await screen.findAllByText(/File kept, a DJ program uses it/, {}, { timeout: 60_000 })
    }, 120_000)

    // The delete reads the Music tab's playlist again; its rows land after the checks above.
    afterAll(async () => {
      await surco.settled()
      surco.close()
    }, 60_000)

    it('takes the track out of its rekordbox playlist and keeps its row', () => {
      expect(rekordboxRow(db, '900001').playlists).toEqual([])
      expect(rekordboxPaths(db)).toEqual([file])
    })

    it('still takes the entry out of Music', () => {
      expect(music.entry(entry)).toBeUndefined()
    })

    it('drops the row from the Music tab, since Music no longer has the entry', async () => {
      await waitFor(() => expect(screen.queryAllByTestId('track-row')).toHaveLength(0), {
        timeout: 10_000,
      })
    })

    it('keeps the file rekordbox still lists out of the Trash', () => {
      expect(osTrash.slice(trashedBefore)).toEqual([])
      expect(existsSync(file)).toBe(true)
    })

    it('runs without a single error the user would see', () => {
      expect(surco.errors).toEqual([])
    })
  },
)
