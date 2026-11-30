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
import { readTags, toNmlLocation } from '../main/ffmpeg'
import { isRekordboxRunning } from '../main/rekordboxProcess'
import { findEntries } from '../main/traktorNml'
import { bootVolumeName } from '../main/traktorNmlLibrary'
import { parseVirtualdjDatabase } from '../main/virtualdjDatabase'
import type { Api } from '../preload/api'
import type { ProcessResult } from '../shared/types'
import { virtualdjLibrary } from './djPrograms/virtualdj'
import { audioMd5, listFiles, makeTrack, scenarioDir } from './fixtures'
import { bootMain, closeMain, openSurco, type Sabotage, type Scenario } from './harness'
import { makeRekordbox, rekordboxPaths, rekordboxRow } from './rekordboxFixture'

const FF = ffmpegStatic as unknown as string

// audioMd5 hashes the audio as 16-bit PCM, which hides a 32-bit master cut to 24 bits.
const fullMd5 = (path: string): string =>
  execFileSync(FF, [
    '-loglevel',
    'error',
    '-i',
    path,
    '-map',
    '0:a',
    '-c:a',
    'pcm_s32le',
    '-f',
    'md5',
    '-',
  ])
    .toString()
    .trim()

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

// Review Focus 4: "Corrected" in Settings is for files on their way into the collection. A
// track already in it keeps its samples, so its cues and analysis still match.
describe.skipIf(process.platform !== 'darwin')(
  'A library track keeps its depth whatever Settings pin',
  () => {
    let api: Api
    let master: string
    let before: string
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
      before = fullMd5(master)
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

    it('updates it where it is with its audio exactly as it was', () => {
      expect(result.outputPath).toBe(master)
      expect(fullMd5(master)).toBe(before)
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

// A library track has no destination. Converted to another format it is written in its own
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
    let loose: string

    beforeAll(async () => {
      root = scenarioDir('two-buttons-format')
      listed = makeTrack(join(root, 'Collection', 'Show Me Love.flac'), {
        title: 'Show Me Love',
        artist: 'Robin S',
        signal: 'kick',
      })
      kept = makeTrack(join(root, 'Collection', 'Kept.flac'), { title: 'Kept', artist: 'A' })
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
      await surco.drop(listed, kept, loose)
      await surco.convertAll()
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

    it('still converts a loose FLAC into the output folder and leaves it as it was', () => {
      expect(listFiles(join(root, 'Surco'))).toEqual(['Loose.aiff'])
      expect(existsSync(loose)).toBe(true)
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
      await surco.convertAll()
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

// The owner's rule (31/10): a converted original goes once no program remains on it. One kept
// because rekordbox was open, its repoint waiting in the queue, goes once rekordbox closes and
// the repoint is written. One a program with its sync off still plays stays.
describe.skipIf(process.platform !== 'darwin')(
  'An original kept while rekordbox was open goes once rekordbox follows',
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
      await surco.convertAll()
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

    it('retires the original rekordbox followed to Copias and clears its notice', async () => {
      expect(rekordboxRow(db, '900001').path).toBe(join(root, 'Crate', 'Show Me Love.aiff'))
      expect(existsSync(followed)).toBe(false)
      expect((await surco.trash.list()).map((e) => e.originalPath)).toContain(followed)
      expect(surco.originalsFollowed).toEqual(['Show Me Love'])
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

// Under "Never" an original retired once rekordbox followed was held for checks that had
// already answered, and stayed in Copias for good. It goes as an immediate retire would: for
// good when the conversion checked out, to Copias when it did not.
async function convertWhileRekordboxOpenUnderNever(name: string, sabotage?: Sabotage) {
  const root = scenarioDir(name)
  const followed = makeTrack(join(root, 'Crate', 'Show Me Love.flac'), {
    title: 'Show Me Love',
    artist: 'Robin S',
  })
  const db = makeRekordbox(join(root, 'rekordbox'), [
    { id: '900001', path: followed, title: 'Show Me Love', artist: 'Robin S', fileType: 5 },
  ])
  vi.mocked(isRekordboxRunning).mockResolvedValue(true)
  const surco = await openSurco({
    settings: {
      outputDir: join(root, 'Surco'),
      outputFormat: 'aiff',
      syncRekordbox: true,
      rekordboxDbPath: db,
      backupPolicy: 'never',
    },
    destination: 'folder',
    verify: true,
    sabotage,
  })
  await surco.drop(followed)
  await surco.convertAll()
  vi.mocked(isRekordboxRunning).mockResolvedValue(false)
  await surco.rekordboxClosed()
  await surco.settled()
  return { surco, followed }
}

describe.skipIf(process.platform !== 'darwin')(
  'An original kept while rekordbox was open, under Never, once rekordbox follows',
  () => {
    afterAll(() => {
      vi.mocked(isRekordboxRunning).mockResolvedValue(false)
    })

    it('is deleted with nothing kept when the conversion checked out', async () => {
      const { surco, followed } = await convertWhileRekordboxOpenUnderNever('two-buttons-never-ok')
      try {
        expect(existsSync(followed)).toBe(false)
        expect((await surco.trash.list()).map((e) => e.originalPath)).not.toContain(followed)
      } finally {
        surco.close()
      }
    }, 120_000)

    it('stays in Copias when the conversion did not check out', async () => {
      const { surco, followed } = await convertWhileRekordboxOpenUnderNever(
        'two-buttons-never-mismatch',
        { afterConvert: (path) => writeFileSync(path, 'not audio') },
      )
      try {
        expect(existsSync(followed)).toBe(false)
        expect((await surco.trash.list()).map((e) => e.originalPath)).toContain(followed)
      } finally {
        surco.close()
      }
    }, 120_000)
  },
)
