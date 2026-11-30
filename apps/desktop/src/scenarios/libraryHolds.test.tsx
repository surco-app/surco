// @vitest-environment jsdom
import { existsSync, writeFileSync } from 'node:fs'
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
    let goneFile: string
    let untitledPlayed: string
    let untitledLoose: string

    beforeAll(() => {
      const folder = scenarioDir('library-holds')
      traktorFile = makeTrack(join(folder, 'Kept.aiff'), { title: 'Kept', artist: 'A' })
      musicFile = makeTrack(join(folder, 'Played.aiff'), { title: 'Played', artist: 'B' })
      looseFile = makeTrack(join(folder, 'Loose.aiff'), { title: 'Loose', artist: 'C' })
      goneFile = makeTrack(join(folder, 'Gone.aiff'), { title: 'Gone', artist: 'D' })
      untitledPlayed = makeTrack(join(folder, 'untitled-played.wav'), { title: '', artist: '' })
      untitledLoose = makeTrack(join(folder, 'untitled-loose.wav'), { title: '', artist: '' })
      const nml = join(scenarioDir('library-holds-traktor'), 'collection.nml')
      writeFileSync(nml, collection(traktorFile))
      music.reset()
      music.addEntry({ location: musicFile, title: 'Played', artist: 'B' })
      music.addEntry({ location: untitledPlayed, title: 'untitled-played', artist: '' })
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

    // The trash keeps a file only Music plays, as it keeps one a DJ program lists, and asks
    // Music once for the whole selection.
    it('keeps out of the trash a file Music plays, and trashes the loose one', async () => {
      await api.expandPaths([traktorFile, musicFile, goneFile])
      expect(await api.trashHolds([traktorFile, musicFile, goneFile])).toEqual([
        'listed',
        'music',
        false,
      ])
      const [music, gone] = await api.trashFiles([
        { path: musicFile, permanentConfirmed: false },
        { path: goneFile, permanentConfirmed: false },
      ])
      expect(music).toEqual({ where: 'kept', held: 'music' })
      expect(existsSync(musicFile)).toBe(true)
      expect(gone.where).not.toBe('kept')
      expect(gone.where).not.toBe('failed')
      expect(existsSync(goneFile)).toBe(false)
    })

    // A downloaded WAV has no title to find its Music entry by. Taken as listed, the trash kept
    // it for good and the editor gave it the library button: Music's locations decide.
    it('finds a file with no title by where Music entries point', async () => {
      expect(await api.libraryHolds([untitledPlayed, untitledLoose], true)).toEqual([
        'listed',
        false,
      ])
      await api.expandPaths([untitledPlayed, untitledLoose])
      expect(await api.trashHolds([untitledPlayed, untitledLoose])).toEqual(['music', false])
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
