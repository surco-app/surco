// @vitest-environment jsdom
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', async () => (await import('./electronFake')).electronFake())
vi.mock('../main/rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))

import { readTags, toNmlLocation } from '../main/ffmpeg'
import { bootVolumeName } from '../main/traktorNmlLibrary'
import type { Api } from '../preload/api'
import type { ProcessResult } from '../shared/types'
import { audioMd5, listFiles, makeTrack, scenarioDir } from './fixtures'
import { bootMain, closeMain, openSurco, type Scenario } from './harness'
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

    it('keeps the FLAC a program with its sync off still plays', () => {
      expect(existsSync(join(root, 'Collection', 'Kept.aiff'))).toBe(true)
      expect(existsSync(kept)).toBe(true)
    })

    it('still converts a loose FLAC into the output folder and leaves it as it was', () => {
      expect(listFiles(join(root, 'Surco'))).toEqual(['Loose.aiff'])
      expect(existsSync(loose)).toBe(true)
    })
  },
)
