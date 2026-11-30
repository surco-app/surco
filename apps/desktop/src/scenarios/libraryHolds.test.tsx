// @vitest-environment jsdom
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', async () => (await import('./electronFake')).electronFake())
vi.mock('../main/traktorProcess', () => ({ isTraktorRunning: vi.fn().mockResolvedValue(false) }))
vi.mock('../main/applemusic', async (original) => ({
  ...(await import('./fakeMusic')).appleMusicModule(await original()),
  scenarioFake: true,
}))
vi.mock('../main/appleMusicPlaylists', async () => (await import('./fakeMusic')).playlistsModule())

import { toNmlLocation } from '../main/ffmpeg'
import { bootVolumeName } from '../main/traktorNmlLibrary'
import type { Api } from '../preload/api'
import { music } from './fakeMusic'
import { makeTrack, scenarioDir } from './fixtures'
import { bootMain, closeMain } from './harness'

function collection(source: string): string {
  const { volume: pathVolume, dir, file } = toNmlLocation(source)
  const volume = pathVolume || bootVolumeName()
  return `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<NML VERSION="19"><HEAD COMPANY="www.native-instruments.com" PROGRAM="Traktor"></HEAD>
<COLLECTION ENTRIES="1">
<ENTRY MODIFIED_DATE="2026/10/14" TITLE="Kept" ARTIST="A"><LOCATION DIR="${dir}" FILE="${file}" VOLUME="${volume}" VOLUMEID="${volume}"></LOCATION>
</ENTRY>
</COLLECTION>
</NML>
`
}

// The editor asks main which loose files a DJ program or Music uses, to know which ones it
// must update where they are. Traktor with its sync off still points at its file, so it
// counts; Music is asked only when the caller says so, the same word a conversion asks it by,
// so the editor and the run never disagree about a file only Music plays.
describe.skipIf(process.platform !== 'darwin')(
  'Tell which loose files a DJ program or Music uses',
  () => {
    let api: Api
    let traktorFile: string
    let musicFile: string
    let looseFile: string

    beforeAll(() => {
      const folder = scenarioDir('library-holds')
      traktorFile = makeTrack(join(folder, 'Kept.aiff'), { title: 'Kept', artist: 'A' })
      musicFile = makeTrack(join(folder, 'Played.aiff'), { title: 'Played', artist: 'B' })
      looseFile = makeTrack(join(folder, 'Loose.aiff'), { title: 'Loose', artist: 'C' })
      const nml = join(scenarioDir('library-holds-traktor'), 'collection.nml')
      writeFileSync(nml, collection(traktorFile))
      music.reset()
      music.addEntry({ location: musicFile, title: 'Played', artist: 'B' })
      api = bootMain({ settings: { syncTraktor: false, traktorNmlPath: nml } }).api
    })

    afterAll(() => {
      closeMain()
    })

    it('leaves Music out when the caller does not ask it', async () => {
      expect(await api.libraryHolds([traktorFile, musicFile, looseFile], false)).toEqual([
        'listed',
        false,
        false,
      ])
    })

    it('counts the file Music plays when the caller asks it', async () => {
      expect(await api.libraryHolds([traktorFile, musicFile, looseFile], true)).toEqual([
        'listed',
        'listed',
        false,
      ])
    })

    // A Music that cannot answer may still play the file, so it stays where it is.
    it('says a file it could not check with Music is unverified', async () => {
      music.state.unresponsive = true
      try {
        expect(await api.libraryHolds([musicFile, looseFile], true)).toEqual([
          'unverified',
          'unverified',
        ])
      } finally {
        music.state.unresponsive = false
      }
    })
  },
)
