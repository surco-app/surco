// @vitest-environment jsdom
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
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
vi.mock('../main/traktorProcess', () => ({ isTraktorRunning: vi.fn().mockResolvedValue(false) }))
vi.mock('../main/engineProcess', () => ({ isEngineDjRunning: vi.fn(async () => false) }))

import { buildEngineDatabase } from '../main/engine'
import { toNmlLocation } from '../main/ffmpeg'
import { bootVolumeName } from '../main/traktorNmlLibrary'
import { fromDestination } from '../renderer/src/lib/destination'
import { supersededFile } from '../renderer/src/lib/supersededFile'
import type { TrackItem } from '../renderer/src/types'
import { osTrash } from './electronFake'
import { music } from './fakeMusic'
import { listFiles, makeTrack, scenarioDir } from './fixtures'
import { openSurco } from './harness'
import { makeRekordbox, type RekordboxRow, rekordboxRow } from './rekordboxFixture'

function traktorCollection(path: string): string {
  const { volume: pathVolume, dir, file } = toNmlLocation(path)
  const volume = pathVolume || bootVolumeName()
  return `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<NML VERSION="19"><HEAD COMPANY="www.native-instruments.com" PROGRAM="Traktor"></HEAD>
<COLLECTION ENTRIES="1">
<ENTRY MODIFIED_DATE="2026/10/14" TITLE="Show Me Love" ARTIST="Robin S"><LOCATION DIR="${dir}" FILE="${file}" VOLUME="${volume}" VOLUMEID="${volume}"></LOCATION></ENTRY>
</COLLECTION>
</NML>
`
}

// A Music row is a library track. With Apple Music on in Settings, a format change replaces
// the entry Music already has (Task 2b): the new file lands where Music files it, Music plays
// it and rekordbox follows it there. The WAV it replaced is then used by nothing, so once the
// check comes back ok it is retired like any original a format change superseded.
async function emptyEngineLibrary(library: string): Promise<string> {
  mkdirSync(join(library, 'Database2'), { recursive: true })
  writeFileSync(
    join(library, 'Database2', 'm.db'),
    Buffer.from(await buildEngineDatabase([], 'Surco')),
  )
  return library
}

async function convertMusicRow(
  name: string,
  { traktorStaysOnWav = false, besideOriginal = false } = {},
) {
  const root = scenarioDir(name)
  const output = scenarioDir(`${name}-out`)
  const wav = makeTrack(join(root, 'Music', 'Show Me Love.wav'), {
    title: 'Show Me Love',
    artist: 'Robin S',
  })
  music.reset()
  music.state.mediaFolder = join(root, 'Media')
  const entry = music.addEntry({ location: wav, title: 'Show Me Love', artist: 'Robin S' })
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
  // Read by Surco, which Traktor never gets to follow: its sync is off.
  const nml = join(root, 'traktor', 'collection.nml')
  if (traktorStaysOnWav) {
    makeTrack(join(root, 'traktor', 'placeholder.wav'), { title: 'x', artist: 'x' })
    writeFileSync(nml, traktorCollection(wav))
  }
  const surco = await openSurco({
    settings: {
      outputDir: output,
      syncRekordbox: true,
      rekordboxDbPath: db,
      ...(traktorStaysOnWav && { traktorNmlPath: nml, syncTraktor: false }),
      // Music on in Settings, with Next to the original and Engine DJ too: the radio cannot
      // store both, an older setting or an edited file can, and Engine keeps the copy Music
      // would otherwise take alone.
      ...(besideOriginal && {
        ...fromDestination('appleMusic'),
        convertBesideOriginal: true,
        addToEngineDj: true,
        engineLibraryDir: await emptyEngineLibrary(join(root, 'Engine Library')),
      }),
    },
    ...(!besideOriginal && { destination: 'appleMusic' as const }),
    verify: true,
  })
  await surco.importPlaylist(friday.persistentId, 'Friday')
  await surco.convertAll('confirm', 'aiff', 'library')
  const row = (): TrackItem => surco.rows()[0]
  await vi.waitFor(
    () =>
      expect(row().supersededTrashed || row().supersededKept || row().originalTrashed).toBe(true),
    { timeout: 30_000, interval: 100 },
  )
  return { root, output, wav, entryId: entry.persistentId, surco, row, db }
}

describe.skipIf(process.platform !== 'darwin')(
  'Convert a track of an Apple Music playlist to AIFF with Apple Music on',
  () => {
    let run: Awaited<ReturnType<typeof convertMusicRow>>
    let rb: RekordboxRow

    beforeAll(async () => {
      run = await convertMusicRow('music-row-aiff')
      rb = rekordboxRow(run.db, '900001')
    }, 120_000)

    it('leaves exactly one AIFF of the track, and nothing in the output folder', () => {
      const aiffs = listFiles(run.root).filter((f) => f.endsWith('Show Me Love.aiff'))
      expect(aiffs).toHaveLength(1)
      expect(listFiles(run.output)).toEqual([])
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
      expect(friday?.entries).not.toContain(run.entryId)
    })

    it('moves rekordbox onto the same AIFF', () => {
      expect(rb.path.endsWith('Show Me Love.aiff')).toBe(true)
      expect(existsSync(rb.path)).toBe(true)
    })

    // One file of the track at the end: the WAV nothing plays any more goes once the check
    // is ok, to the Trash of its disk, where it can still come back.
    it('retires the WAV it replaced once the check is ok, into the Trash', () => {
      expect(run.row().verification?.status).toBe('ok')
      expect(run.row().supersededTrashed).toBe(true)
      expect(existsSync(run.wav)).toBe(false)
      expect(osTrash.some((p) => p.endsWith('Music/Show Me Love.wav'))).toBe(true)
    })

    it('runs without a single error the user would see', () => {
      expect(run.surco.errors).toEqual([])
      expect(run.surco.summary()).toMatchObject({ converted: 1, failed: 0 })
    })
  },
)

describe.skipIf(process.platform !== 'darwin')(
  'Convert a Music track to AIFF while a program still plays the WAV',
  () => {
    let run: Awaited<ReturnType<typeof convertMusicRow>>

    beforeAll(async () => {
      run = await convertMusicRow('music-row-traktor', { traktorStaysOnWav: true })
    }, 120_000)

    // Traktor never followed, so retiring the WAV would lose its entry: it stays, and the row
    // keeps the offer to clean it up by hand.
    it('keeps the WAV a program still plays, and offers it to clean up by hand', () => {
      expect(existsSync(run.wav)).toBe(true)
      expect(run.row().supersededTrashed).not.toBe(true)
      expect(supersededFile(run.row())).toBe(run.wav)
    })
  },
)

// "Next to the original" and Engine DJ in Settings are for loose files. Read for a Music row
// Music replaces, they wrote a second AIFF beside the WAV while Music filed its own.
describe.skipIf(process.platform !== 'darwin')(
  'Convert a Music track to AIFF with Next to the original and Engine DJ on in Settings',
  () => {
    let run: Awaited<ReturnType<typeof convertMusicRow>>

    beforeAll(async () => {
      run = await convertMusicRow('music-row-beside', { besideOriginal: true })
    }, 120_000)

    it('leaves exactly one AIFF of the track, and nothing in the output folder', () => {
      const aiffs = listFiles(run.root).filter((f) => f.endsWith('Show Me Love.aiff'))
      expect(aiffs).toHaveLength(1)
      expect(listFiles(run.output)).toEqual([])
    })
  },
)

// Two seconds of silence, then the music: a cut made twice takes two seconds of the music.
const LEAD_IN = 'aevalsrc=if(lt(t\\,2)\\,0\\,0.4*sin(2*PI*220*t)):s=44100:d=20'

function decoded(path: string): Buffer {
  return execFileSync(
    ffmpegStatic as unknown as string,
    ['-v', 'error', '-i', path, '-ac', '1', '-f', 's16le', '-'],
    { maxBuffer: 64 * 1024 * 1024 },
  )
}

describe.skipIf(process.platform !== 'darwin')(
  'Update the tags of a Music track after its silence was cut',
  () => {
    it('leaves the audio Music plays as the first conversion wrote it', async () => {
      const root = scenarioDir('music-row-cut')
      const wav = makeTrack(join(root, 'Music', 'Show Me Love.wav'), {
        title: 'Show Me Love',
        artist: 'Robin S',
        lavfi: LEAD_IN,
      })
      music.reset()
      music.state.mediaFolder = join(root, 'Media')
      const entry = music.addEntry({ location: wav, title: 'Show Me Love', artist: 'Robin S' })
      const friday = music.addPlaylist({ name: 'Friday', entries: [entry.persistentId] })
      const surco = await openSurco({
        settings: { outputDir: scenarioDir('music-row-cut-out') },
        destination: 'appleMusic',
      })
      await surco.importPlaylist(friday.persistentId, 'Friday')
      await surco.trimDetectedSilence()
      const cutAt = surco.rows()[0].trim?.startSec ?? 0
      expect(cutAt).toBeGreaterThan(1.5)
      const whole = decoded(wav).length
      await surco.convertAll('confirm', 'aiff', 'library')
      const landed = surco.rows()[0].inputPath
      expect(landed.startsWith(music.state.mediaFolder)).toBe(true)
      const first = decoded(landed)
      expect((whole - first.length) / 2 / 44100).toBeCloseTo(cutAt, 1)

      surco.editMeta('Show Me Love.aiff', { genre: 'House' })
      await surco.convertAll('confirm', 'aiff', 'library')
      expect(surco.errors).toEqual([])
      expect(surco.summary()).toMatchObject({ converted: 1, failed: 0 })
      expect(decoded(surco.rows()[0].inputPath).equals(first)).toBe(true)
    }, 120_000)
  },
)
