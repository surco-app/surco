// @vitest-environment jsdom
import { realpathSync } from 'node:fs'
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

import { readTags } from '../main/ffmpeg'
import { music } from './fakeMusic'
import { audioMd5, coverJpg, embeddedCover, listFiles, makeTrack, scenarioDir } from './fixtures'
import { openSurco, type Scenario } from './harness'

// A Music playlist is tracks the DJ already has: converting from it never builds a set of
// copies somewhere else (that is Export to DJ app). Each row is a library track, updated where
// it is in its own format, or converted in its own folder with Music's entry following it.
function seedMusic(library: string) {
  const wav = makeTrack(join(library, 'Show Me Love.wav'), {
    title: 'Show Me Love',
    artist: 'Robin S',
  })
  const flac = makeTrack(join(library, 'Tagged.flac'), { title: 'Tagged', artist: 'Someone' })
  music.reset()
  const fromMusic = music.addEntry({
    location: wav,
    title: 'Show Me Love',
    artist: 'Robin S',
    album: 'Show Me Love',
    year: 1993,
    artwork: coverJpg(join(scenarioDir('art'), 'robin.jpg')),
  })
  const streaming = music.addEntry({ location: null, title: 'Streamed', artist: 'Cloud' })
  const tagged = music.addEntry({ location: flac, title: 'Tagged', artist: 'Someone' })
  const friday = music.addPlaylist({
    name: 'Friday',
    entries: [fromMusic.persistentId, streaming.persistentId, tagged.persistentId],
  })
  const empty = music.addPlaylist({ name: 'Empty', entries: [] })
  return { wav, flac, fromMusic, tagged, friday, empty }
}

describe.skipIf(process.platform !== 'darwin')('Update an Apple Music playlist where it is', () => {
  let library: string
  let output: string
  let surco: Scenario
  let seeded: ReturnType<typeof seedMusic>
  let imported: Awaited<ReturnType<Scenario['importPlaylist']>>
  let importedEmpty: Awaited<ReturnType<Scenario['importPlaylist']>>
  const audio = new Map<string, string>()

  beforeAll(async () => {
    library = scenarioDir('music-library')
    output = scenarioDir('set')
    seeded = seedMusic(library)
    for (const file of listFiles(library)) audio.set(file, audioMd5(join(library, file)))
    surco = await openSurco({ settings: { outputDir: output }, destination: 'folder' })
    importedEmpty = await surco.importPlaylist(seeded.empty.persistentId, 'Empty')
    imported = await surco.importPlaylist(seeded.friday.persistentId, 'Friday')
    await surco.convertAll('confirm')
  }, 120_000)

  it('loads the files on disk and counts the streaming ones apart', () => {
    expect(imported).toEqual({ name: 'Friday', imported: 2, missing: 1 })
  })

  it('reports an empty playlist as empty, not as one track without a file', () => {
    expect(importedEmpty).toEqual({ name: 'Empty', imported: 0, missing: 0 })
  })

  it('keeps every file where it is, in its own format, and writes nothing to the output folder', () => {
    expect(listFiles(library)).toEqual(['Show Me Love.wav', 'Tagged.flac'])
    expect(listFiles(output)).toEqual([])
  })

  it('writes the tags without touching the audio', async () => {
    for (const [file, md5] of audio) expect(audioMd5(join(library, file)), file).toBe(md5)
    expect(await readTags(join(library, 'Show Me Love.wav'))).toMatchObject({
      title: 'Show Me Love',
      artist: 'Robin S',
      year: '1993',
    })
  })

  it('keeps Music on the same files, reads them again and adds nothing', () => {
    expect(music.state.added).toEqual([])
    expect(realpathSync(seeded.fromMusic.location as string)).toBe(realpathSync(seeded.wav))
    expect(music.state.refreshed).toContain(seeded.fromMusic.persistentId)
  })

  it('runs without a single error the user would see, and skips nothing', () => {
    expect(surco.errors).toEqual([])
    expect(surco.summary()).toMatchObject({ converted: 2, skipped: 0, failed: 0 })
  })
})

describe.skipIf(process.platform !== 'darwin')('Convert an Apple Music playlist to AIFF', () => {
  let library: string
  let output: string
  let surco: Scenario
  let seeded: ReturnType<typeof seedMusic>

  beforeAll(async () => {
    library = scenarioDir('music-library')
    output = scenarioDir('set')
    seeded = seedMusic(library)
    surco = await openSurco({ settings: { outputDir: output }, destination: 'folder' })
    await surco.importPlaylist(seeded.friday.persistentId, 'Friday')
    await surco.convertAll('confirm', 'aiff', 'library')
  }, 120_000)

  it('converts each file in its own folder, one AIFF in place of the original', () => {
    expect(listFiles(library)).toEqual(['Show Me Love.aiff', 'Tagged.aiff'])
  })

  it('leaves the output folder empty', () => {
    expect(listFiles(output)).toEqual([])
  })

  it("moves Music's entry onto the new AIFF and adds nothing", () => {
    expect(seeded.fromMusic.location).toBe(realpathSync(join(library, 'Show Me Love.aiff')))
    expect(seeded.tagged.location).toBe(realpathSync(join(library, 'Tagged.aiff')))
    expect(music.state.added).toEqual([])
  })

  it('takes from Music what the file lacked, like the year and the cover', async () => {
    const path = join(library, 'Show Me Love.aiff')
    expect(await readTags(path)).toMatchObject({
      title: 'Show Me Love',
      artist: 'Robin S',
      year: '1993',
    })
    expect(embeddedCover(path)).not.toBeNull()
  })

  it('runs without a single error the user would see, and skips nothing', () => {
    expect(surco.errors).toEqual([])
    expect(surco.summary()).toMatchObject({ converted: 2, skipped: 0, failed: 0 })
  })
})

// The DJ wanted an MP3 to send by WhatsApp and Convert replaced the file the library used
// (23/12). A Music row is a library track too: with no Replace in library picked, converting
// the playlist writes a copy next to each original and Music never learns of it.
describe.skipIf(process.platform !== 'darwin')(
  'Convert an Apple Music playlist to AIFF with no destination picked',
  () => {
    let library: string
    let output: string
    let surco: Scenario
    let seeded: ReturnType<typeof seedMusic>
    let fridayBefore: string[]
    const audio = new Map<string, string>()

    beforeAll(async () => {
      library = scenarioDir('music-library')
      output = scenarioDir('set')
      seeded = seedMusic(library)
      fridayBefore = [...seeded.friday.entries]
      for (const file of listFiles(library)) audio.set(file, audioMd5(join(library, file)))
      surco = await openSurco({ settings: { outputDir: output }, destination: 'folder' })
      await surco.importPlaylist(seeded.friday.persistentId, 'Friday')
      await surco.convertAll('confirm', 'aiff')
    }, 120_000)

    it('writes an AIFF next to each original and leaves the originals as they were', () => {
      expect(listFiles(library)).toEqual([
        'Show Me Love.aiff',
        'Show Me Love.wav',
        'Tagged.aiff',
        'Tagged.flac',
      ])
      for (const [file, md5] of audio) expect(audioMd5(join(library, file)), file).toBe(md5)
      expect(listFiles(output)).toEqual([])
    })

    it('keeps Music on the originals, in the same playlist, and adds or removes nothing', () => {
      expect(realpathSync(seeded.fromMusic.location as string)).toBe(realpathSync(seeded.wav))
      expect(realpathSync(seeded.tagged.location as string)).toBe(realpathSync(seeded.flac))
      expect(music.playlist(seeded.friday.persistentId)?.entries).toEqual(fridayBefore)
      expect(music.state.added).toEqual([])
      expect(music.state.deleted).toEqual([])
      expect(music.state.updated).toEqual([])
    })

    it('runs without a single error the user would see', () => {
      expect(surco.errors).toEqual([])
      expect(surco.summary()).toMatchObject({ converted: 2, skipped: 0, failed: 0 })
    })
  },
)
