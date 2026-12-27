// @vitest-environment jsdom
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import Database from 'better-sqlite3-multiple-ciphers'
import ffmpegStatic from 'ffmpeg-static'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', async () => (await import('./electronFake')).electronFake())
vi.mock('../main/rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))
vi.mock('../main/engineProcess', () => ({ isEngineDjRunning: vi.fn(async () => false) }))
vi.mock('../main/traktorProcess', () => ({ isTraktorRunning: vi.fn(async () => false) }))
vi.mock('../main/virtualdjProcess', () => ({
  isVirtualdjRunning: vi.fn(async () => false),
  waitForVirtualdjExit: vi.fn(async () => true),
}))

import { analysedTrack } from '../main/enginePerformanceFixture'
import { engineDbPath, writeEngineLibraryFixture } from '../main/enginePlaylistsFixture'
import { probeAudio, readTags, toNmlLocation } from '../main/ffmpeg'
import { isRekordboxRunning } from '../main/rekordboxProcess'
import { findEntries } from '../main/traktorNml'
import { bootVolumeName } from '../main/traktorNmlLibrary'
import { parseVirtualdjDatabase } from '../main/virtualdjDatabase'
import type { Api } from '../preload/api'
import type { ProcessResult } from '../shared/types'
import { virtualdjLibrary } from './djPrograms/virtualdj'
import { audioMd5, listFiles, makeTrack, scenarioDir } from './fixtures'
import { bootMain, closeMain, openSurco, type Scenario } from './harness'
import { makeRekordbox, rekordboxPaths, rekordboxRow } from './rekordboxFixture'

const FF = ffmpegStatic as unknown as string

// A loose download goes to the output folder in its own format too, and the file a DJ program
// uses stays where it is even when its row came in as loose: main reads rekordbox itself.
describe.skipIf(process.platform !== 'darwin')(
  'A loose track goes to its destination and a library track is updated where it is',
  () => {
    let surco: Scenario
    let output: string
    let loose: string
    let looseMd5: string
    let listed: string
    let db: string

    beforeAll(async () => {
      const root = scenarioDir('two-buttons')
      output = join(root, 'Surco')
      loose = makeTrack(join(root, 'Downloads', 'Plastic Dreams.aiff'), {
        title: 'Plastic Dreams',
        artist: 'Jaydee',
      })
      looseMd5 = audioMd5(loose)
      listed = makeTrack(join(root, 'Collection', 'Show Me Love.aiff'), {
        title: 'Show Me Love',
        artist: 'Robin S',
      })
      db = makeRekordbox(join(root, 'rekordbox'), [
        { id: '900001', path: listed, title: 'Show Me Love', artist: 'Robin S', fileType: 12 },
      ])
      surco = await openSurco({
        settings: {
          outputDir: output,
          outputFormat: 'aiff',
          syncRekordbox: true,
          rekordboxDbPath: db,
        },
        destination: 'folder',
      })
      await surco.drop(loose, listed)
      await surco.convertAll()
    }, 120_000)

    afterAll(() => {
      surco?.close()
    })

    it('copies the loose track to the output folder and leaves the download as it was', () => {
      expect(listFiles(output)).toEqual(['Plastic Dreams.aiff'])
      expect(existsSync(loose)).toBe(true)
      expect(audioMd5(loose)).toBe(looseMd5)
    })

    it('updates the track rekordbox lists where it is, with rekordbox still on it', () => {
      expect(existsSync(listed)).toBe(true)
      expect(rekordboxPaths(db)).toEqual([listed])
    })

    it('runs without a single error the user would see', () => {
      expect(surco.errors).toEqual([])
    })
  },
)

// What the DJ chose in Settings is applied to every file: "Corrected" brings a 32-bit master a
// program already holds to the 24 bits a CDJ-3000 loads, and rekordbox reanalyses it.
describe.skipIf(process.platform !== 'darwin')(
  'A library track takes the depth Settings pin',
  () => {
    let api: Api
    let master: string
    let result: ProcessResult

    beforeAll(async () => {
      const root = scenarioDir('two-buttons-depth')
      mkdirSync(join(root, 'Collection'))
      master = join(root, 'Collection', 'Master.wav')
      execFileSync(FF, [
        '-y',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'aevalsrc=0.3*sin(2*PI*220*t)+0.0001*sin(2*PI*3000*t):s=44100:d=2',
        '-ac',
        '2',
        '-c:a',
        'pcm_s32le',
        '-metadata',
        'title=Master',
        master,
      ])
      api = bootMain({ settings: { outputBitDepth: 'corrected', outputFormat: 'wav' } }).api
      result = await api.processTrack({
        id: 'master',
        inputPath: master,
        outputName: 'Master',
        meta: await readTags(master),
        format: 'wav',
        library: true,
      })
    }, 120_000)

    afterAll(() => {
      closeMain()
    })

    it('updates it where it is at the 24 bits Corrected writes', async () => {
      expect(result.outputPath).toBe(master)
      expect((await probeAudio(master)).codecName).toBe('pcm_s24le')
    })
  },
)

function traktorCollection(source: string): string {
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

// Replace in library: converted to another format a library track is written in its own
// folder, every program follows it there with its cues and the old file goes to Copias. A
// copy in the output folder left Traktor on the old file. A program that cannot follow (its
// sync off) still plays the old file, so that one stays.
describe.skipIf(process.platform !== 'darwin')(
  'A library track converted to another format stays in its own folder',
  () => {
    let surco: Scenario
    let root: string
    let db: string
    let listed: string
    let kept: string

    beforeAll(async () => {
      root = scenarioDir('two-buttons-format')
      listed = makeTrack(join(root, 'Collection', 'Show Me Love.flac'), {
        title: 'Show Me Love',
        artist: 'Robin S',
        signal: 'kick',
      })
      kept = makeTrack(join(root, 'Collection', 'Kept.flac'), { title: 'Kept', artist: 'A' })
      db = makeRekordbox(join(root, 'rekordbox'), [
        {
          id: '900001',
          path: listed,
          title: 'Show Me Love',
          artist: 'Robin S',
          fileType: 5,
          cuesMs: [2000],
        },
      ])
      const nml = join(root, 'Traktor', 'collection.nml')
      mkdirSync(join(root, 'Traktor'))
      writeFileSync(nml, traktorCollection(kept))
      surco = await openSurco({
        settings: {
          outputDir: join(root, 'Surco'),
          outputFormat: 'aiff',
          syncRekordbox: true,
          rekordboxDbPath: db,
          syncTraktor: false,
          traktorNmlPath: nml,
          backupPolicy: 'always',
        },
        destination: 'folder',
      })
      await surco.drop(listed, kept)
      surco.patchTrack('Show Me Love.flac', { held: 'listed' })
      surco.patchTrack('Kept.flac', { held: 'listed' })
      await surco.convertAll('confirm', 'aiff', 'library')
    }, 120_000)

    afterAll(() => {
      surco?.close()
    })

    it('writes the AIFF beside the FLAC and points rekordbox at it with its cue', () => {
      const row = rekordboxRow(db, '900001')
      expect(row.path).toBe(join(root, 'Collection', 'Show Me Love.aiff'))
      expect(existsSync(row.path)).toBe(true)
      expect(row.cuesMs).toHaveLength(1)
    })

    it('sends the FLAC no program plays any more to Copias', async () => {
      expect(existsSync(listed)).toBe(false)
      expect((await surco.trash.list()).map((e) => e.originalPath)).toContain(listed)
    })

    it('keeps the FLAC a program with its sync off still plays, and says so', () => {
      expect(existsSync(join(root, 'Collection', 'Kept.aiff'))).toBe(true)
      expect(existsSync(kept)).toBe(true)
      expect(surco.originalsHeld).toEqual(['Kept: traktor'])
    })
  },
)

// The rows came in loose and Convert ran before the editor knew rekordbox lists one, so the
// menu showed the Output folder. Main reads rekordbox itself and writes the copy the menu
// showed: replacing the FLAC the library plays was what the screen never said.
describe.skipIf(process.platform !== 'darwin')(
  'A track the row does not know a library lists is copied, never replaced',
  () => {
    let surco: Scenario
    let root: string
    let db: string
    let listed: string
    let loose: string

    beforeAll(async () => {
      root = scenarioDir('two-buttons-unknown')
      listed = makeTrack(join(root, 'Collection', 'Show Me Love.flac'), {
        title: 'Show Me Love',
        artist: 'Robin S',
        signal: 'kick',
      })
      loose = makeTrack(join(root, 'Downloads', 'Loose.flac'), { title: 'Loose', artist: 'B' })
      db = makeRekordbox(join(root, 'rekordbox'), [
        {
          id: '900001',
          path: listed,
          title: 'Show Me Love',
          artist: 'Robin S',
          fileType: 5,
          cuesMs: [2000],
        },
      ])
      surco = await openSurco({
        settings: {
          outputDir: join(root, 'Surco'),
          outputFormat: 'aiff',
          syncRekordbox: true,
          rekordboxDbPath: db,
          backupPolicy: 'always',
        },
        destination: 'folder',
      })
      await surco.drop(listed, loose)
      await surco.convertAll()
    }, 120_000)

    afterAll(() => {
      surco?.close()
    })

    it('writes both AIFFs into the output folder and leaves both FLACs as they were', () => {
      expect(listFiles(join(root, 'Surco'))).toEqual(['Loose.aiff', 'Show Me Love.aiff'])
      expect(existsSync(listed)).toBe(true)
      expect(existsSync(loose)).toBe(true)
      expect(existsSync(join(root, 'Collection', 'Show Me Love.aiff'))).toBe(false)
    })

    it('keeps rekordbox on the FLAC with its cue, and nothing in Copias', async () => {
      expect(rekordboxRow(db, '900001')).toMatchObject({ path: listed, cuesMs: [2000] })
      expect((await surco.trash.list()).map((e) => e.originalPath)).not.toContain(listed)
      expect(surco.errors).toEqual([])
    })
  },
)

// The output folder kept Traktor on the old file (the study's finding). In the track's own
// folder every program follows it: rekordbox, Traktor, Engine DJ and VirtualDJ, sync on.
describe.skipIf(process.platform !== 'darwin')(
  'Every program follows a library track converted in its own folder',
  () => {
    let surco: Scenario
    let root: string
    let source: string
    let aiff: string
    let db: string
    let nml: string
    let engineDir: string
    let virtualdjDir: string

    beforeAll(async () => {
      root = scenarioDir('two-buttons-follow')
      source = makeTrack(join(root, 'Crate', 'Plastic Dreams.flac'), {
        title: 'Plastic Dreams',
        artist: 'Jaydee',
        signal: 'kick',
      })
      aiff = join(root, 'Crate', 'Plastic Dreams.aiff')
      db = makeRekordbox(join(root, 'rekordbox'), [
        {
          id: '900001',
          path: source,
          title: 'Plastic Dreams',
          artist: 'Jaydee',
          fileType: 5,
          cuesMs: [2000],
        },
      ])
      nml = join(root, 'Traktor', 'collection.nml')
      mkdirSync(join(root, 'Traktor'))
      writeFileSync(nml, traktorCollection(source))
      engineDir = join(root, 'Engine Library')
      writeEngineLibraryFixture(engineDir, {
        tracks: [{ id: 1, path: relative(engineDir, source), title: 'Plastic Dreams' }],
        playlists: [],
        entities: [],
        performance: [analysedTrack(1)],
      }).close()
      const virtualdj = virtualdjLibrary.build(
        { root, home: root },
        [
          {
            format: 'flac',
            path: source,
            title: 'Plastic Dreams',
            artist: 'Jaydee',
            durationSec: 8,
          },
        ],
        'Lista',
      )
      virtualdjDir = virtualdj.virtualdjLibraryDir ?? ''
      surco = await openSurco({
        settings: {
          ...virtualdj,
          addToVirtualdj: false,
          outputDir: join(root, 'Surco'),
          outputFormat: 'aiff',
          syncRekordbox: true,
          rekordboxDbPath: db,
          syncTraktor: true,
          traktorNmlPath: nml,
          syncEngineDj: true,
          engineLibraryDir: engineDir,
        },
        destination: 'folder',
      })
      await surco.drop(source)
      surco.patchTrack('Plastic Dreams.flac', { held: 'listed' })
      await surco.convertAll('confirm', 'aiff', 'library')
    }, 120_000)

    afterAll(() => {
      surco?.close()
    })

    it('points rekordbox at the AIFF with its cue', () => {
      expect(rekordboxRow(db, '900001')).toMatchObject({ path: aiff, cuesMs: [expect.any(Number)] })
    })

    it('points Traktor at the AIFF', () => {
      const [entry] = findEntries(readFileSync(nml, 'utf8'))
      expect(entry?.file).toBe('Plastic Dreams.aiff')
    })

    it('points Engine DJ at the AIFF', () => {
      const engine = new Database(engineDbPath(engineDir), { readonly: true })
      try {
        expect(engine.prepare('SELECT path FROM Track').all()).toEqual([
          { path: relative(engineDir, aiff) },
        ])
      } finally {
        engine.close()
      }
    })

    it('points VirtualDJ at the AIFF', () => {
      const songs = parseVirtualdjDatabase(readFileSync(join(virtualdjDir, 'database.xml'), 'utf8'))
      expect(songs.map((song) => song.path)).toEqual([aiff])
    })

    it('sends the FLAC to Copias, with nothing written to the output folder', async () => {
      expect(existsSync(source)).toBe(false)
      expect((await surco.trash.list()).map((e) => e.originalPath)).toContain(source)
      expect(existsSync(join(root, 'Surco'))).toBe(false)
      expect(surco.errors).toEqual([])
    })
  },
)

// An original a program still uses stays: rekordbox open with its repoint waiting in the
// queue, or a program with its sync off. Nothing retires it later by itself, even once
// rekordbox closes and follows: "Clean up the previous file" offers it, and checks the
// libraries before deleting it.
describe.skipIf(process.platform !== 'darwin')(
  'An original kept while rekordbox was open stays once rekordbox follows, for the clean-up',
  () => {
    let surco: Scenario
    let root: string
    let db: string
    let followed: string
    let kept: string
    let heldWhileOpen: string[]
    let aiffHeldWhileOpen: unknown
    let outputAfterSecondRun: string[]

    beforeAll(async () => {
      root = scenarioDir('two-buttons-open')
      followed = makeTrack(join(root, 'Crate', 'Show Me Love.flac'), {
        title: 'Show Me Love',
        artist: 'Robin S',
      })
      kept = makeTrack(join(root, 'Crate', 'Kept.flac'), { title: 'Kept', artist: 'A' })
      db = makeRekordbox(join(root, 'rekordbox'), [
        { id: '900001', path: followed, title: 'Show Me Love', artist: 'Robin S', fileType: 5 },
        { id: '900002', path: kept, title: 'Kept', artist: 'A', fileType: 5 },
      ])
      const nml = join(root, 'Traktor', 'collection.nml')
      mkdirSync(join(root, 'Traktor'))
      writeFileSync(nml, traktorCollection(kept))
      vi.mocked(isRekordboxRunning).mockResolvedValue(true)
      surco = await openSurco({
        settings: {
          outputDir: join(root, 'Surco'),
          outputFormat: 'aiff',
          syncRekordbox: true,
          rekordboxDbPath: db,
          syncTraktor: false,
          traktorNmlPath: nml,
          backupPolicy: 'always',
        },
        destination: 'folder',
      })
      await surco.drop(followed, kept)
      surco.patchTrack('Show Me Love.flac', { held: 'listed' })
      surco.patchTrack('Kept.flac', { held: 'listed' })
      await surco.convertAll('confirm', 'aiff', 'library')
      heldWhileOpen = [...surco.originalsHeld].sort()
      const aiff = join(root, 'Crate', 'Show Me Love.aiff')
      ;[aiffHeldWhileOpen] = await window.api.libraryHolds([aiff], false)
      // The editor asks again for the row's new path and, with the repoint still queued, the
      // collection on disk does not list it: the row turned loose and the next press copied it.
      surco.patchTrack('Show Me Love.aiff', { programs: undefined, held: false })
      surco.editMeta('Show Me Love.aiff', { album: 'Again' })
      await surco.convertAll()
      outputAfterSecondRun = existsSync(join(root, 'Surco')) ? listFiles(join(root, 'Surco')) : []
      vi.mocked(isRekordboxRunning).mockResolvedValue(false)
      await surco.rekordboxClosed()
    }, 120_000)

    afterAll(() => {
      surco?.close()
      vi.mocked(isRekordboxRunning).mockResolvedValue(false)
    })

    it('keeps both originals while rekordbox is open and its repoints wait', () => {
      expect(heldWhileOpen).toEqual(['Kept: rekordbox, traktor', 'Show Me Love: rekordbox'])
    })

    // The AIFF is where rekordbox goes once it closes: it is a library file from the start.
    it('counts the file a queued repoint goes to as listed, and keeps a second run on it', () => {
      expect(aiffHeldWhileOpen).toBe('listed')
      expect(outputAfterSecondRun).toEqual([])
    })

    it('leaves the original rekordbox followed where it is, for the clean-up to offer', () => {
      expect(rekordboxRow(db, '900001').path).toBe(join(root, 'Crate', 'Show Me Love.aiff'))
      expect(existsSync(followed)).toBe(true)
    })

    it('keeps the original Traktor, with its sync off, still plays', () => {
      expect(existsSync(kept)).toBe(true)
    })
  },
)

// The output folder set in Settings through a symlink names the same folder the download
// already lives in. The name pattern renames it, and the path test, comparing spellings, sent
// a copy under the new name beside it: two files of one track in the DJ's collection.
describe.skipIf(process.platform !== 'darwin')(
  'A file already in the output folder, reached through a symlink, is edited where it is',
  () => {
    let surco: Scenario
    let real: string

    beforeAll(async () => {
      const root = scenarioDir('two-buttons-symlink')
      real = join(root, 'Collection')
      makeTrack(join(real, 'plastic dreams.aiff'), { title: 'Plastic Dreams', artist: 'Jaydee' })
      const link = join(root, 'Linked')
      symlinkSync(real, link)
      surco = await openSurco({
        settings: {
          outputDir: link,
          outputFormat: 'aiff',
          filenameFormat: '{artist} - {title}',
          autoApplyFilename: true,
        },
        destination: 'folder',
      })
      await surco.drop(join(real, 'plastic dreams.aiff'))
      await surco.convertAll()
    }, 120_000)

    afterAll(() => {
      surco?.close()
    })

    it('leaves one file, renamed by the pattern', () => {
      expect(listFiles(real)).toEqual(['Jaydee - Plastic Dreams.aiff'])
    })
  },
)
