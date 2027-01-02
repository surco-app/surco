import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ipcMain } from 'electron'
import ffmpegStatic from 'ffmpeg-static'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() },
  BrowserWindow: { fromWebContents: vi.fn(() => 'window') },
}))
vi.mock('./rekordboxDb', async (actual) => {
  const real = await actual<typeof import('./rekordboxDb')>()
  return { ...real, openRekordboxDb: vi.fn(real.openRekordboxDb) }
})

import type { DropInput } from '../shared/autoCue'
import { CALLS_ONLY, MY_FLOW } from '../shared/cueFlows'
import { flowOutcome, HOT_KINDS } from '../shared/cueRules'
import { gridReviewKey } from '../shared/gridReview'
import type { TrackCues } from '../shared/types'
import { anlzFile, pqtzSection, pwv5Section } from './anlzFixture'
import { GRID_DETECTOR } from './beatGrid'
import type { CueSource } from './cueSource'
import { registerCuesIpc } from './cuesIpc'
import { engineCueSource } from './engineCueSource'
import { analysedTrack } from './enginePerformanceFixture'
import { writeEngineLibraryFixture } from './enginePlaylistsFixture'
import { rekordboxCueSource } from './rekordboxCueSource'
import { openRekordboxDb } from './rekordboxDb'
import { ORGANISE_FIXTURE, writeRekordboxPlaylistFixture } from './rekordboxPlaylistsFixture'
import type { RekordboxQueue } from './rekordboxQueue'
import type { CuesOp } from './rekordboxQueueOps'
import { seratoCueSource } from './seratoCueSource'
import { traktorCueSource } from './traktorCueSource'
import { readTraktorTrackCues } from './traktorCues'
import { virtualdjCueSource } from './virtualdjCueSource'

function registerWithSources(host: {
  collection: () => string
  queue: Parameters<typeof rekordboxCueSource>[0]['queue']
  applyQuietly: () => void
  beginMoment?: Parameters<typeof registerCuesIpc>[0]['beginMoment']
  flow: Parameters<typeof registerCuesIpc>[0]['flow']
  beatGrid: Parameters<typeof rekordboxCueSource>[0]['beatGrid']
  gridAudit?: Parameters<typeof rekordboxCueSource>[0]['gridAudit']
  words: Parameters<typeof rekordboxCueSource>[0]['words']
  fine?: Parameters<typeof rekordboxCueSource>[0]['fine']
  fileMs?: Parameters<typeof rekordboxCueSource>[0]['fileMs']
  ownAnalysed?: Parameters<typeof rekordboxCueSource>[0]['ownAnalysed']
  provisional: Parameters<typeof registerCuesIpc>[0]['provisional']
  twins: Parameters<typeof registerCuesIpc>[0]['twins']
  closed?: () => boolean
  writeCommentToFile?: Parameters<typeof registerCuesIpc>[0]['writeCommentToFile']
  engine?: Parameters<typeof engineCueSource>[0]
  traktor?: Omit<Parameters<typeof traktorCueSource>[0], 'fine'>
  serato?: Omit<Parameters<typeof seratoCueSource>[0], 'words' | 'fine'>
  virtualdj?: Omit<Parameters<typeof virtualdjCueSource>[0], 'roots' | 'words' | 'beatGrid'> & {
    dir: string
  }
}): ReturnType<typeof registerCuesIpc> {
  return registerCuesIpc({
    collection: host.collection,
    beginMoment: host.beginMoment,
    flow: host.flow,
    provisional: host.provisional,
    twins: host.twins,
    closed: host.closed,
    writeCommentToFile: host.writeCommentToFile ?? (async () => true),
    sources: {
      rekordbox: rekordboxCueSource({
        ...host,
        gridAudit: host.gridAudit ?? (async () => null),
        ownAnalysed: host.ownAnalysed ?? (() => false),
      }),
      traktor: host.traktor
        ? traktorCueSource(
            { ...host.traktor, fine: host.fine },
            host.collection,
            host.beatGrid,
            host.gridAudit ?? (async () => null),
          )
        : null,
      engine: host.engine
        ? engineCueSource(
            host.engine,
            host.collection,
            host.beatGrid,
            host.gridAudit ?? (async () => null),
          )
        : null,
      serato: host.serato
        ? seratoCueSource({ ...host.serato, words: host.words, fine: host.fine }, host.collection)
        : null,
      virtualdj: host.virtualdj
        ? virtualdjCueSource(
            {
              ...host.virtualdj,
              roots: () => [{ dir: host.virtualdj?.dir ?? '', root: '/' }],
              words: host.words,
              beatGrid: host.beatGrid,
            },
            host.collection,
          )
        : null,
    },
  })
}

function handler(channel: string): (...args: unknown[]) => unknown {
  const call = [...vi.mocked(ipcMain.handle).mock.calls].reverse().find(([n]) => n === channel)
  if (!call) throw new Error(`${channel} not registered`)
  return call[1] as (...args: unknown[]) => unknown
}

const ANLZ = '/PIONEER/USBANLZ/1/a/ANLZ0000.DAT'

function queue(over: Partial<Pick<RekordboxQueue, 'enqueue' | 'cuesOp' | 'drop'>> = {}) {
  return {
    enqueue: vi.fn<RekordboxQueue['enqueue']>(() => true),
    cuesOp: vi.fn<RekordboxQueue['cuesOp']>(() => undefined),
    drop: vi.fn<RekordboxQueue['drop']>(),
    ...over,
  }
}

const quietly = () => vi.fn<() => void>()

const savedOp = (over: Partial<CuesOp> = {}): CuesOp => ({
  id: 'c1',
  kind: 'cues',
  contentId: '103',
  path: '/m/a.wav',
  label: 'a',
  fingerprint: 'F1',
  ...over,
})

async function collectionWithMp3(encoder: 'LAME' | 'Lavc'): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'surco-rblead-'))
  const mp3 = join(dir, 'track.mp3')
  execFileSync(ffmpegStatic as unknown as string, [
    '-y',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:duration=1',
    mp3,
  ])
  const bytes = readFileSync(mp3)
  bytes.write(encoder, bytes.indexOf('Lavc'), 'latin1')
  writeFileSync(mp3, bytes)
  const path = join(dir, 'master.db')
  writeRekordboxPlaylistFixture(path, {
    ...ORGANISE_FIXTURE,
    content: ORGANISE_FIXTURE.content.map((c) => (c.ID === '101' ? { ...c, FolderPath: mp3 } : c)),
  })
  return path
}

async function completableCollection(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'surco-rbcount-'))
  const path = join(dir, 'master.db')
  writeRekordboxPlaylistFixture(path, {
    ...ORGANISE_FIXTURE,
    content: ORGANISE_FIXTURE.content.map((c) =>
      c.ID === '101' ? { ...c, AnalysisDataPath: ANLZ } : c,
    ),
    cueRows: [{ ID: '11', ContentID: '101', InMsec: 128000, Kind: 0, ColorTableIndex: null }],
  })
  mkdirSync(join(dir, 'share/PIONEER/USBANLZ/1/a'), { recursive: true })
  writeFileSync(
    join(dir, 'share', ANLZ),
    anlzFile(pqtzSection(Array.from({ length: 800 }, (_, i) => i * 500))),
  )
  return path
}

const BEATS = Array.from({ length: 800 }, (_, i) => i * 500)

describe('registerCuesIpc', () => {
  async function detailCollection(withWave: boolean): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'surco-rbdetail-'))
    const path = join(dir, 'master.db')
    writeRekordboxPlaylistFixture(path, {
      ...ORGANISE_FIXTURE,
      content: ORGANISE_FIXTURE.content.map((c) =>
        c.ID === '101' ? { ...c, AnalysisDataPath: ANLZ } : c,
      ),
    })
    mkdirSync(join(dir, 'share/PIONEER/USBANLZ/1/a'), { recursive: true })
    writeFileSync(join(dir, 'share', ANLZ), anlzFile(pqtzSection(BEATS)))
    if (withWave)
      writeFileSync(
        join(dir, 'share', ANLZ.replace(/\.DAT$/, '.EXT')),
        anlzFile(
          pwv5Section([
            { r: 7, g: 0, b: 0, h: 31 },
            { r: 0, g: 0, b: 7, h: 16 },
          ]),
        ),
      )
    return path
  }

  it('reads the whole colour wave of a track for the maximized editor and never changes the collection', async () => {
    const path = await detailCollection(true)
    const before = readFileSync(path)
    vi.mocked(openRekordboxDb).mockClear()
    registerWithSources({
      collection: () => path,
      queue: queue(),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    const words = (await handler('cues:waveDetail')({}, '101')) as Uint16Array
    expect([...words]).toEqual([(7 << 13) | (31 << 2), (7 << 7) | (16 << 2)])
    expect(vi.mocked(openRekordboxDb)).toHaveBeenCalled()
    expect(vi.mocked(openRekordboxDb).mock.calls.every(([, o]) => o?.readonly === true)).toBe(true)
    expect(readFileSync(path).equals(before)).toBe(true)
  })

  it('gives the length of the file Surco decoded beside the length rekordbox analysed, so the editor can tell an analysis of another audio', async () => {
    const fileMs = vi.fn(async (_file: string) => 411_340)
    const base = {
      queue: queue(),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
      fileMs,
    }
    const drawn = await detailCollection(true)
    registerWithSources({ ...base, collection: () => drawn })
    const read = (await handler('cues:trackCues')({}, '101')) as TrackCues
    expect(read.fileMs).toBe(411_340)
    expect(read.analysisMs).toBeCloseTo((2 * 1000) / 150, 6)
    expect(fileMs).toHaveBeenCalledWith('/Volumes/NoSuchNAS/Music/Night Train.aiff')

    fileMs.mockClear()
    const bare = await detailCollection(false)
    registerWithSources({ ...base, collection: () => bare })
    expect(await handler('cues:trackCues')({}, '101')).not.toHaveProperty('fileMs')
    expect(fileMs).not.toHaveBeenCalled()
  })

  // A WAV or AIFF and an MP3 sit apart from their analysis by different amounts on the same
  // audio: the read says which the file is, so the editor holds it to its own band.
  it('says the format of the file beside its length, so a few frames off its analysis are told by its own codec', async () => {
    const path = await detailCollection(true)
    registerWithSources({
      collection: () => path,
      queue: queue(),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
      fileMs: async () => 411_340,
    })
    const read = (await handler('cues:trackCues')({}, '101')) as TrackCues
    expect(read.format).toBe('lossless')
  })

  // What Surco does by itself in main reads the lengths alone, and holds them to the file's own
  // band as the editor does.
  it('says the format of the file beside the two lengths it gives for a crate', async () => {
    const path = await detailCollection(true)
    const source = rekordboxCueSource({
      collection: () => path,
      queue: queue(),
      applyQuietly: quietly(),
      beatGrid: async () => null,
      gridAudit: async () => null,
      words: async () => null,
      ownAnalysed: () => false,
      fileMs: async () => 145,
    })
    const lengths = await source.lengthsOf?.(['101'])
    expect(lengths?.['101']).toEqual({
      analysisMs: (2 * 1000) / 150,
      fileMs: 145,
      format: 'lossless',
    })
  })

  // The check of a whole list's grids asks both of every track. Each opening of the collection
  // waits on the main process and writes its shared memory file again beside master.db.
  it('opens the collection once to read a track and check its grid, and again once it changes', async () => {
    const path = await detailCollection(true)
    const source = rekordboxCueSource({
      collection: () => path,
      queue: queue(),
      applyQuietly: quietly(),
      beatGrid: async () => null,
      gridAudit: async () => null,
      words: async () => null,
      ownAnalysed: () => false,
      fileMs: async () => 145,
    })
    vi.mocked(openRekordboxDb).mockClear()
    await source.trackCues('101')
    await source.gridAudit?.('101', BEATS, 'low')
    expect(openRekordboxDb).toHaveBeenCalledTimes(1)
    const later = new Date(Date.now() + 10_000)
    utimesSync(path, later, later)
    await source.gridAudit?.('101', BEATS, 'low')
    expect(openRekordboxDb).toHaveBeenCalledTimes(2)
  })

  it('measures on request how far the audio of a rekordbox track moved from the wave it analysed', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-rbshift-'))
    const path = join(dir, 'master.db')
    const file = join(dir, 'a.aiff')
    writeFileSync(file, 'audio')
    writeRekordboxPlaylistFixture(path, {
      ...ORGANISE_FIXTURE,
      content: ORGANISE_FIXTURE.content.map((c) =>
        c.ID === '101' ? { ...c, FolderPath: file, AnalysisDataPath: ANLZ } : c,
      ),
    })
    mkdirSync(join(dir, 'share/PIONEER/USBANLZ/1/a'), { recursive: true })
    writeFileSync(join(dir, 'share', ANLZ), anlzFile(pqtzSection(BEATS)))
    let seed = 3
    const heights = Array.from({ length: 150 * 40 }, (_, i) => {
      if (i % 60 === 0) seed = (seed * 1103515245 + 12345) % 2147483648
      return 4 + Math.round((seed / 2147483648) * 26 * Math.exp(-(i % 60) / 9))
    })
    writeFileSync(
      join(dir, 'share', ANLZ.replace(/\.DAT$/, '.EXT')),
      anlzFile(pwv5Section(heights.map((h) => ({ r: 0, g: 0, b: 0, h })))),
    )
    const today = Uint16Array.from(
      [...Array.from({ length: 15 }, () => 4), ...heights],
      (h) => h << 2,
    )
    const words = vi.fn(async () => Uint16Array.from(today))
    registerWithSources({
      collection: () => path,
      queue: queue(),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    const shift = (await handler('cues:analysisShift')({}, '101')) as {
      pieces: { fromMs: number; shiftMs: number }[]
    }
    expect(shift.pieces.map((p) => p.shiftMs)).toEqual([100])
    expect(words).toHaveBeenCalledWith(file, 'high')
    expect(await handler('cues:analysisShift')({}, '999')).toBeNull()
    expect(await handler('cues:analysisShift')({}, 'engine:4')).toBeNull()
  })

  // Recolocar writes today's wave under the moved cues; a file whose wave Surco cannot draw (a
  // format the own analysis does not read, past 20 minutes) is told so with the measure, and
  // the editor offers Revisada instead of a relocation its save would refuse.
  it('says a measured track cannot be relocated when its wave cannot be drawn', async () => {
    const measureOf = async (name: string, fileMs: number) => {
      const dir = await mkdtemp(join(tmpdir(), 'surco-rbshift-'))
      const path = join(dir, 'master.db')
      const file = join(dir, name)
      writeFileSync(file, 'audio')
      writeRekordboxPlaylistFixture(path, {
        ...ORGANISE_FIXTURE,
        content: ORGANISE_FIXTURE.content.map((c) =>
          c.ID === '101' ? { ...c, FolderPath: file, AnalysisDataPath: ANLZ } : c,
        ),
      })
      mkdirSync(join(dir, 'share/PIONEER/USBANLZ/1/a'), { recursive: true })
      writeFileSync(join(dir, 'share', ANLZ), anlzFile(pqtzSection(BEATS)))
      let seed = 3
      const heights = Array.from({ length: 150 * 40 }, (_, i) => {
        if (i % 60 === 0) seed = (seed * 1103515245 + 12345) % 2147483648
        return 4 + Math.round((seed / 2147483648) * 26 * Math.exp(-(i % 60) / 9))
      })
      writeFileSync(
        join(dir, 'share', ANLZ.replace(/\.DAT$/, '.EXT')),
        anlzFile(pwv5Section(heights.map((h) => ({ r: 0, g: 0, b: 0, h })))),
      )
      const today = Uint16Array.from(
        [...Array.from({ length: 15 }, () => 4), ...heights],
        (h) => h << 2,
      )
      registerWithSources({
        collection: () => path,
        queue: queue(),
        applyQuietly: quietly(),
        flow: () => MY_FLOW,
        beatGrid: async () => null,
        words: async () => Uint16Array.from(today),
        provisional: { add: vi.fn() },
        twins: async () => ({}),
        fileMs: async () => fileMs,
      })
      return (await handler('cues:analysisShift')({}, '101')) as {
        sure: boolean
        relocatable?: boolean
      }
    }
    expect(await measureOf('a.aiff', 40_100)).not.toHaveProperty('relocatable')
    expect(await measureOf('a.ogg', 40_100)).toMatchObject({ sure: true, relocatable: false })
    expect(await measureOf('b.aiff', 20 * 60_000 + 1)).toMatchObject({
      sure: true,
      relocatable: false,
    })
  })

  // A save of a crate must not open the collection once per track before writing.
  it('opens the collection once to tell which saved tracks rekordbox analysed on another audio', async () => {
    const fileMs = vi.fn(async (_file: string) => 411_340)
    const enqueue = vi.fn<RekordboxQueue['enqueue']>(() => true)
    const path = await detailCollection(true)
    registerWithSources({
      collection: () => path,
      queue: queue({ enqueue }),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
      fileMs,
    })
    vi.mocked(openRekordboxDb).mockClear()
    const asked = ['101', '102', '103'].map((contentId) => ({
      contentId,
      path: `/m/${contentId}.wav`,
      label: contentId,
      wanted: [],
      fingerprint: 'f',
    }))
    const result = await handler('cues:save')({}, asked)
    expect(result).toEqual({ skipped: ['101'] })
    expect(vi.mocked(openRekordboxDb)).toHaveBeenCalledTimes(1)
    expect(fileMs).toHaveBeenCalledTimes(1)
    expect(fileMs).toHaveBeenCalledWith('/Volumes/NoSuchNAS/Music/Night Train.aiff')
  })

  it('reads nothing outside the share folder and survives an unreadable EXT', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-rbescape-'))
    const path = join(dir, 'master.db')
    writeRekordboxPlaylistFixture(path, {
      ...ORGANISE_FIXTURE,
      content: ORGANISE_FIXTURE.content.map((c) =>
        c.ID === '101' ? { ...c, AnalysisDataPath: '/../x.DAT' } : c,
      ),
    })
    mkdirSync(join(dir, 'share'), { recursive: true })
    writeFileSync(join(dir, 'x.EXT'), anlzFile(pwv5Section([{ r: 7, g: 0, b: 0, h: 31 }])))
    registerWithSources({
      collection: () => path,
      queue: queue(),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    expect(await handler('cues:waveDetail')({}, '101')).toBeNull()
  })

  it('has no detail for a track without PWV5, an unknown track or no collection', async () => {
    const path = await detailCollection(false)
    registerWithSources({
      collection: () => path,
      queue: queue(),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    expect(await handler('cues:waveDetail')({}, '101')).toBeNull()
    expect(await handler('cues:waveDetail')({}, '999')).toBeNull()
    registerWithSources({
      collection: () => '',
      queue: queue(),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    expect(await handler('cues:waveDetail')({}, '101')).toBeNull()
  })

  it('counts what the active flow would complete, none with Solo CALL', async () => {
    const path = await completableCollection()
    const host = (flow: () => typeof MY_FLOW) => ({
      collection: () => path,
      queue: queue(),
      applyQuietly: quietly(),
      flow,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    registerWithSources(host(() => MY_FLOW))
    expect(await handler('rekordbox:countCompletable')({})).toBe(1)
    registerWithSources(host(() => CALLS_ONLY))
    expect(await handler('rekordbox:countCompletable')({})).toBe(0)
  })

  // The count says what closing rekordbox will write, and a track analysed on another audio
  // gets nothing written.
  it('counts no track whose analysis is of another audio', async () => {
    const path = await completableCollection()
    writeFileSync(
      join(path, '../share', ANLZ.replace(/\.DAT$/, '.EXT')),
      anlzFile(pwv5Section(Array.from({ length: 150 * 360 }, () => ({ r: 7, g: 0, b: 0, h: 31 })))),
    )
    const host = (fileMs: number) => ({
      collection: () => path,
      queue: queue(),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
      fileMs: async () => fileMs,
    })
    registerWithSources(host(411_340))
    expect(await handler('rekordbox:countCompletable')({})).toBe(0)
    registerWithSources(host(360_000))
    expect(await handler('rekordbox:countCompletable')({})).toBe(1)
  })

  it('queues the cues and applies quietly, since "Guardar en rekordbox" never asks', async () => {
    const enqueue = vi.fn<RekordboxQueue['enqueue']>(() => true)
    const applyQuietly = quietly()
    registerWithSources({
      collection: () => '/c/master.db',
      queue: queue({ enqueue }),
      applyQuietly,
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    const req = {
      contentId: '103',
      path: '/m/a.wav',
      label: 'a',
      wanted: [{ ms: 1000, kind: 0, color: null }],
      fingerprint: 'f',
    }
    await handler('cues:save')({}, [req])
    expect(enqueue).toHaveBeenCalledWith([expect.objectContaining({ kind: 'cues', ...req })])
    expect(applyQuietly).toHaveBeenCalled()
  })

  // rekordbox answers a save it refuses with a notice, after the save has resolved. Asked
  // before the apply ends, the queue still holds the save and it reads as waiting.
  it('holds a settle until the queue of the track’s program is done applying', async () => {
    let done = (): void => {}
    const settle = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          done = resolve
        }),
    )
    registerCuesIpc({
      collection: () => '',
      flow: () => MY_FLOW,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
      writeCommentToFile: async () => true,
      sources: { rekordbox: null, engine: null, traktor: null, serato: null, virtualdj: null },
      settle,
    })
    let settled = false
    const asked = Promise.resolve(handler('cues:settle')({}, 'traktor:/m/a.mp3')).then(() => {
      settled = true
    })
    await Promise.resolve()
    expect(settle).toHaveBeenCalledWith('traktor')
    expect(settled).toBe(false)
    done()
    await asked
    expect(settled).toBe(true)
  })

  it('drops the hearings of a file the review moved past', async () => {
    const stopHearing = vi.fn()
    registerCuesIpc({
      collection: () => '',
      flow: () => MY_FLOW,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
      writeCommentToFile: async () => true,
      sources: { rekordbox: null, engine: null, traktor: null, serato: null, virtualdj: null },
      stopHearing,
    })
    await handler('cues:stopHearing')({}, '/m/a.wav')
    expect(stopHearing).toHaveBeenCalledWith('/m/a.wav')
  })

  // Main waits for the cue writes queued when the DJ confirms quitting; a save the page was
  // still preparing then would start writing as the app exits, so it is turned away.
  it('turns away a cue save once quitting is confirmed, writing nothing', async () => {
    const enqueue = vi.fn<RekordboxQueue['enqueue']>(() => true)
    const applyQuietly = quietly()
    registerWithSources({
      collection: () => '/c/master.db',
      queue: queue({ enqueue }),
      applyQuietly,
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
      closed: () => true,
    })
    const req = {
      contentId: '103',
      path: '/m/a.wav',
      label: 'a',
      wanted: [{ ms: 1000, kind: 0, color: null }],
      fingerprint: 'f',
    }
    await expect(handler('cues:save')({}, [req])).rejects.toThrow()
    expect(enqueue).not.toHaveBeenCalled()
    expect(applyQuietly).not.toHaveBeenCalled()
  })

  it('turns away phrase comments too once quitting is confirmed', async () => {
    const enqueue = vi.fn<RekordboxQueue['enqueue']>(() => true)
    const applyQuietly = quietly()
    const writeCommentToFile = vi.fn(async () => true)
    registerWithSources({
      collection: () => '/c/master.db',
      queue: queue({ enqueue }),
      applyQuietly,
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
      writeCommentToFile,
      closed: () => true,
    })
    const item = { contentId: '103', path: '/m/a.wav', count: '8', mode: 'replace' }
    await expect(handler('cues:saveComments')({}, [item], true)).rejects.toThrow()
    expect(enqueue).not.toHaveBeenCalled()
    expect(writeCommentToFile).not.toHaveBeenCalled()
  })

  it('queues only the phrase count of each rekordbox track as a comment, behind a metadata momento, and applies quietly', async () => {
    const order: string[] = []
    const beginMoment = vi.fn((r: string) => order.push(`begin:${r}`))
    const enqueue = vi.fn<RekordboxQueue['enqueue']>(() => {
      order.push('enqueue')
      return true
    })
    const applyQuietly = quietly()
    registerWithSources({
      collection: () => '/c/master.db',
      queue: queue({ enqueue }),
      applyQuietly,
      beginMoment,
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    const items = [
      { contentId: '103', path: '/m/a.wav', label: 'a', count: '8 - 4', mode: 'prepend' },
      { contentId: '104', path: '/m/b.wav', label: 'b', count: '6', mode: 'replace' },
    ]
    await handler('cues:saveComments')({}, items, false)
    expect(order).toEqual(['begin:review', 'enqueue'])
    expect(beginMoment).toHaveBeenCalledWith('review', ['rekordbox'])
    expect(enqueue).toHaveBeenCalledWith(
      items.map((item) => ({ ...item, id: expect.any(String), kind: 'comment' })),
    )
    expect(applyQuietly).toHaveBeenCalled()
  })

  const fakeEvent = () => {
    const send = vi.fn()
    return { send, event: { sender: { isDestroyed: () => false, send } } }
  }

  const registerWriting = (writeCommentToFile: (path: string) => Promise<boolean>) => {
    const enqueue = vi.fn<RekordboxQueue['enqueue']>(() => true)
    comments = registerWithSources({
      collection: () => '/c/master.db',
      queue: queue({ enqueue }),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
      writeCommentToFile,
    })
    return enqueue
  }

  let comments: ReturnType<typeof registerCuesIpc>

  const commentItems = (...names: string[]) =>
    names.map((name, i) => ({
      contentId: String(103 + i),
      path: `/m/${name}.wav`,
      label: name,
      count: '8',
      mode: 'prepend',
    }))

  it('tells the window how many files are written after each one, so the button can fill', async () => {
    registerWriting(async (path) => path !== '/m/a.wav')
    const { send, event } = fakeEvent()
    await handler('cues:saveComments')(event, commentItems('a', 'b'), true)
    expect(send.mock.calls).toEqual([
      ['cues:commentProgress', { done: 0, total: 2 }],
      ['cues:commentProgress', { done: 1, total: 2 }],
      ['cues:commentProgress', { done: 2, total: 2 }],
    ])
  })

  it('stops after the file in progress when cancelled and hands back the rest, so they stay pending', async () => {
    const release: Array<(ok: boolean) => void> = []
    const writeCommentToFile = vi.fn(() => new Promise<boolean>((resolve) => release.push(resolve)))
    const enqueue = registerWriting(writeCommentToFile)
    const done = handler('cues:saveComments')(fakeEvent().event, commentItems('a', 'b', 'c'), true)
    await vi.waitFor(() => expect(writeCommentToFile).toHaveBeenCalledTimes(1))
    await handler('cues:cancelComments')()
    release[0](true)
    expect(await done).toEqual({ failed: [], unwritten: ['/m/b.wav', '/m/c.wav'] })
    expect(writeCommentToFile).toHaveBeenCalledTimes(1)
    expect(enqueue.mock.calls[0][0]).toHaveLength(3)
  })

  it('a cancel during the last file leaves nothing unwritten, so the pending list empties', async () => {
    const release: Array<(ok: boolean) => void> = []
    const writeCommentToFile = vi.fn(() => new Promise<boolean>((resolve) => release.push(resolve)))
    registerWriting(writeCommentToFile)
    const done = handler('cues:saveComments')(fakeEvent().event, commentItems('a'), true)
    await vi.waitFor(() => expect(writeCommentToFile).toHaveBeenCalledTimes(1))
    await handler('cues:cancelComments')()
    release[0](true)
    expect(await done).toEqual({ failed: [], unwritten: [] })
  })

  // Quitting between the rename and carrying the analysis over would leave that track
  // analysed again on the next launch, so a confirmed quit waits for the file in progress.
  it('on quit, finishes the file in progress and starts no other', async () => {
    const release: Array<(ok: boolean) => void> = []
    const writeCommentToFile = vi.fn(() => new Promise<boolean>((resolve) => release.push(resolve)))
    registerWriting(writeCommentToFile)
    expect(comments.commentsWriting()).toBe(false)
    const done = handler('cues:saveComments')(fakeEvent().event, commentItems('a', 'b'), true)
    await vi.waitFor(() => expect(writeCommentToFile).toHaveBeenCalledTimes(1))
    expect(comments.commentsWriting()).toBe(true)
    let stopped = false
    const stop = comments.stopComments().then(() => {
      stopped = true
    })
    await new Promise((r) => setTimeout(r, 20))
    expect(stopped).toBe(false)
    release[0](true)
    await stop
    expect(writeCommentToFile).toHaveBeenCalledTimes(1)
    expect(comments.commentsWriting()).toBe(false)
    expect(await done).toEqual({ failed: [], unwritten: ['/m/b.wav'] })
  })

  // A window opened from the Dock during the quit can start another batch; the quit must not
  // cut its file in progress either.
  it('on quit, also waits for a batch started while it waits', async () => {
    const release: Array<(ok: boolean) => void> = []
    const writeCommentToFile = vi.fn(() => new Promise<boolean>((resolve) => release.push(resolve)))
    registerWriting(writeCommentToFile)
    void handler('cues:saveComments')(fakeEvent().event, commentItems('a'), true)
    await vi.waitFor(() => expect(writeCommentToFile).toHaveBeenCalledTimes(1))
    let stopped = false
    const stop = comments.stopComments().then(() => {
      stopped = true
    })
    void handler('cues:saveComments')(fakeEvent().event, commentItems('b', 'c'), true)
    await vi.waitFor(() => expect(writeCommentToFile).toHaveBeenCalledTimes(2))
    release[0](true)
    await new Promise((r) => setTimeout(r, 20))
    expect(stopped).toBe(false)
    release[1](true)
    await stop
    expect(writeCommentToFile).toHaveBeenCalledTimes(2)
  })

  it('on quit with nothing being written, does not wait', async () => {
    registerWriting(async () => true)
    await expect(comments.stopComments()).resolves.toBeUndefined()
  })

  it('a cancel from an earlier save does not stop the next one', async () => {
    const writeCommentToFile = vi.fn(async () => true)
    registerWriting(writeCommentToFile)
    await handler('cues:cancelComments')()
    const result = await handler('cues:saveComments')(
      fakeEvent().event,
      commentItems('a', 'b'),
      true,
    )
    expect(writeCommentToFile).toHaveBeenCalledTimes(2)
    expect(result).toEqual({ failed: [], unwritten: [] })
  })

  it('sends no progress when only rekordbox is asked', async () => {
    registerWriting(async () => true)
    const { send, event } = fakeEvent()
    await handler('cues:saveComments')(event, commentItems('a'), false)
    expect(send).not.toHaveBeenCalled()
  })

  it('writes each file after queueing rekordbox and reports the ones that failed, so the window can name them', async () => {
    const enqueue = vi.fn<RekordboxQueue['enqueue']>(() => true)
    const writeCommentToFile = vi.fn(async (path: string) => path !== '/m/b.wav')
    registerWithSources({
      collection: () => '/c/master.db',
      queue: queue({ enqueue }),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
      writeCommentToFile,
    })
    const items = [
      { contentId: '103', path: '/m/a.wav', label: 'a', count: '8 - 4', mode: 'prepend' },
      { contentId: '104', path: '/m/b.wav', label: 'b', count: '6', mode: 'replace' },
    ]
    const result = await handler('cues:saveComments')(fakeEvent().event, items, true)
    expect(enqueue).toHaveBeenCalledWith(
      items.map((item) => ({ ...item, id: expect.any(String), kind: 'comment' })),
    )
    expect(writeCommentToFile).toHaveBeenNthCalledWith(1, '/m/a.wav', '8 - 4', 'prepend')
    expect(writeCommentToFile).toHaveBeenNthCalledWith(2, '/m/b.wav', '6', 'replace')
    expect(result).toEqual({ failed: ['/m/b.wav'], unwritten: [] })
  })

  it('writes the files one at a time, since they sit on a NAS', async () => {
    const release: Array<(ok: boolean) => void> = []
    const writeCommentToFile = vi.fn(() => new Promise<boolean>((resolve) => release.push(resolve)))
    registerWithSources({
      collection: () => '/c/master.db',
      queue: queue({ enqueue: vi.fn(() => true) }),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
      writeCommentToFile,
    })
    const done = handler('cues:saveComments')(
      fakeEvent().event,
      [
        { contentId: '103', path: '/m/a.wav', label: 'a', count: '8', mode: 'prepend' },
        { contentId: '104', path: '/m/b.wav', label: 'b', count: '6', mode: 'prepend' },
      ],
      true,
    )
    await vi.waitFor(() => expect(writeCommentToFile).toHaveBeenCalledTimes(1))
    await new Promise((r) => setTimeout(r, 20))
    expect(writeCommentToFile).toHaveBeenCalledTimes(1)
    release[0](true)
    await vi.waitFor(() => expect(writeCommentToFile).toHaveBeenCalledTimes(2))
    release[1](true)
    expect(await done).toEqual({ failed: [], unwritten: [] })
  })

  it("leaves the files alone when only rekordbox is asked, since the choice is the user's", async () => {
    const writeCommentToFile = vi.fn(async () => true)
    registerWithSources({
      collection: () => '/c/master.db',
      queue: queue({ enqueue: vi.fn(() => true) }),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
      writeCommentToFile,
    })
    const result = await handler('cues:saveComments')(
      {},
      [{ contentId: '103', path: '/m/a.wav', label: 'a', count: '8', mode: 'prepend' }],
      false,
    )
    expect(writeCommentToFile).not.toHaveBeenCalled()
    expect(result).toEqual({ failed: [], unwritten: [] })
  })

  it('never queues a comment for a track of another program, since only rekordbox has the Comments column it fills', async () => {
    const enqueue = vi.fn<RekordboxQueue['enqueue']>(() => true)
    const engineEnqueue = vi.fn<RekordboxQueue['enqueue']>(() => true)
    const beginMoment = vi.fn()
    const applyQuietly = quietly()
    registerWithSources({
      collection: () => '/c/master.db',
      queue: queue({ enqueue }),
      applyQuietly,
      beginMoment,
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
      engine: {
        libraryDir: () => '/e',
        queue: queue({ enqueue: engineEnqueue }),
        applyQuietly: quietly(),
        words: async () => null,
      },
    })
    await handler('cues:saveComments')(
      {},
      [{ contentId: 'engine:4', path: '/m/e.mp3', label: 'e', count: '8', mode: 'prepend' }],
      false,
    )
    expect(enqueue).not.toHaveBeenCalled()
    expect(engineEnqueue).not.toHaveBeenCalled()
    expect(beginMoment).not.toHaveBeenCalled()
    expect(applyQuietly).not.toHaveBeenCalled()
  })

  it('refuses comments when rekordbox has no cue source, so the window says the save failed instead of restoring the form', async () => {
    const beginMoment = vi.fn()
    registerCuesIpc({
      collection: () => '',
      beginMoment,
      flow: () => MY_FLOW,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
      writeCommentToFile: async () => true,
      sources: { rekordbox: null, engine: null, traktor: null, serato: null, virtualdj: null },
    })
    await expect(
      handler('cues:saveComments')(
        {},
        [{ contentId: '103', path: '/m/a.wav', label: 'a', count: '8 - 4', mode: 'prepend' }],
        false,
      ),
    ).rejects.toThrow('rekordbox has no cue source')
    expect(beginMoment).not.toHaveBeenCalled()
  })

  it('saving cues starts a cues momento before anything is queued, so the copy is labelled for the cue save', async () => {
    const order: string[] = []
    const beginMoment = vi.fn((r: string) => order.push(`begin:${r}`))
    const enqueue = vi.fn<RekordboxQueue['enqueue']>(() => {
      order.push('enqueue')
      return true
    })
    registerWithSources({
      collection: () => '/c/master.db',
      queue: queue({ enqueue }),
      applyQuietly: quietly(),
      beginMoment,
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    await handler('cues:save')({}, [
      {
        contentId: '103',
        path: '/m/a.wav',
        label: 'a',
        wanted: [{ ms: 1000, kind: 0, color: null }],
        fingerprint: 'f',
      },
    ])
    expect(order).toEqual(['begin:cues', 'enqueue'])
    expect(beginMoment).toHaveBeenCalledWith('cues', ['rekordbox'])
  })

  it('a cue save starts a momento only in the programs it writes, so the others keep theirs', async () => {
    const beginMoment = vi.fn()
    registerWithSources({
      collection: () => '/c/master.db',
      queue: queue(),
      applyQuietly: quietly(),
      beginMoment,
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
      engine: {
        libraryDir: () => '/e',
        queue: queue(),
        applyQuietly: quietly(),
        words: async () => null,
      },
    })
    await handler('cues:save')({}, [
      {
        contentId: 'engine:4',
        path: '/m/e.mp3',
        label: 'e',
        wanted: [{ ms: 1000, kind: 0, color: null }],
        fingerprint: 'f',
      },
    ])
    expect(beginMoment).toHaveBeenCalledWith('cues', ['engine'])
  })

  it('never queues an Engine track’s cues on rekordbox when Engine is not wired', async () => {
    const enqueue = vi.fn<RekordboxQueue['enqueue']>(() => true)
    const beginMoment = vi.fn()
    registerWithSources({
      collection: () => '/c/master.db',
      queue: queue({ enqueue }),
      applyQuietly: quietly(),
      beginMoment,
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    await expect(
      handler('cues:save')({}, [
        {
          contentId: 'engine:4',
          path: '/m/e.mp3',
          label: 'e',
          wanted: [{ ms: 1000, kind: 0, color: null }],
          fingerprint: 'f',
        },
      ]),
    ).rejects.toThrow('engine has no cue source')
    expect(enqueue).not.toHaveBeenCalled()
    expect(beginMoment).not.toHaveBeenCalled()
  })

  it('never queues a Traktor track’s cues on rekordbox when Traktor is not wired', async () => {
    const enqueue = vi.fn<RekordboxQueue['enqueue']>(() => true)
    const beginMoment = vi.fn()
    registerWithSources({
      collection: () => '/c/master.db',
      queue: queue({ enqueue }),
      applyQuietly: quietly(),
      beginMoment,
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    await expect(
      handler('cues:save')({}, [
        {
          contentId: 'traktor:HD/:Music/:t.aiff',
          path: '/Music/t.aiff',
          label: 't',
          wanted: [{ ms: 1000, kind: 0, color: null }],
          fingerprint: 'f',
        },
      ]),
    ).rejects.toThrow('traktor has no cue source')
    expect(enqueue).not.toHaveBeenCalled()
    expect(beginMoment).not.toHaveBeenCalled()
  })

  it('refuses a save that mixes a program with no cue source and a wired one, so nothing from the call is written', async () => {
    const enqueue = vi.fn<RekordboxQueue['enqueue']>(() => true)
    const applyQuietly = quietly()
    const beginMoment = vi.fn()
    const add = vi.fn()
    registerWithSources({
      collection: () => '/c/master.db',
      queue: queue({ enqueue }),
      applyQuietly,
      beginMoment,
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add },
      twins: async () => ({}),
    })
    const wanted = [{ ms: 1000, kind: 0, color: null }]
    await expect(
      handler('cues:save')({}, [
        {
          contentId: '103',
          path: '/m/a.wav',
          label: 'a',
          wanted,
          fingerprint: 'f',
          provisional: true,
        },
        { contentId: 'engine:4', path: '/m/e.mp3', label: 'e', wanted, fingerprint: 'f' },
      ]),
    ).rejects.toThrow('engine has no cue source')
    expect(enqueue).not.toHaveBeenCalled()
    expect(applyQuietly).not.toHaveBeenCalled()
    expect(beginMoment).not.toHaveBeenCalled()
    expect(add).not.toHaveBeenCalled()
  })

  it('routes a mixed rekordbox and VirtualDJ save to each program’s own queue, and opens the copy moment for both', async () => {
    const enqueue = vi.fn<RekordboxQueue['enqueue']>(() => true)
    const applyQuietly = quietly()
    const vdjEnqueue = vi.fn<RekordboxQueue['enqueue']>(() => true)
    const vdjApply = quietly()
    const beginMoment = vi.fn()
    registerWithSources({
      collection: () => '/c/master.db',
      queue: queue({ enqueue }),
      applyQuietly,
      beginMoment,
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
      virtualdj: {
        dir: join(__dirname, 'virtualdjFixtures'),
        queue: queue({ enqueue: vdjEnqueue }),
        applyQuietly: vdjApply,
      },
    })
    const vdj = 'virtualdj:/Music/VirtualDJ Pruebas/Pray.mp3'
    expect((await handler('cues:trackCues')({}, vdj)) as TrackCues).toMatchObject({
      contentId: vdj,
    })
    const wanted = [{ ms: 1000, kind: HOT_KINDS[0], color: null }]
    await handler('cues:save')({}, [
      { contentId: '103', path: '/m/a.wav', label: 'a', wanted, fingerprint: 'f' },
      { contentId: vdj, path: '/m/v.mp3', label: 'v', wanted, fingerprint: 'f' },
    ])
    expect(vdjEnqueue).toHaveBeenCalledTimes(1)
    expect(vdjEnqueue).toHaveBeenCalledWith([
      expect.objectContaining({ kind: 'cues', contentId: vdj, wanted }),
    ])
    expect(enqueue).toHaveBeenCalledTimes(1)
    expect(enqueue).toHaveBeenCalledWith([
      expect.objectContaining({ kind: 'cues', contentId: '103', wanted }),
    ])
    expect(vdjApply).toHaveBeenCalledTimes(1)
    expect(applyQuietly).toHaveBeenCalledTimes(1)
    expect(beginMoment).toHaveBeenCalledWith('cues', ['rekordbox', 'virtualdj'])
  })

  it('keeps a VirtualDJ save set on Surco’s grid out of the list that moves cues onto rekordbox’s beats, since VirtualDJ shares Surco’s clock', async () => {
    const add = vi.fn()
    const vdjEnqueue = vi.fn<RekordboxQueue['enqueue']>(() => true)
    registerWithSources({
      collection: () => '/c/master.db',
      queue: queue(),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add },
      twins: async () => ({}),
      virtualdj: {
        dir: join(__dirname, 'virtualdjFixtures'),
        queue: queue({ enqueue: vdjEnqueue }),
        applyQuietly: quietly(),
      },
    })
    const wanted = [{ ms: 1000, kind: HOT_KINDS[0], color: null }]
    await handler('cues:save')({}, [
      {
        contentId: 'virtualdj:/Music/VirtualDJ Pruebas/Pray.mp3',
        path: '/m/v.mp3',
        label: 'v',
        wanted,
        fingerprint: 'f',
        provisional: true,
      },
    ])
    expect(vdjEnqueue).toHaveBeenCalledTimes(1)
    expect(add).not.toHaveBeenCalled()
  })

  it('queues several tracks together and applies once, so master.db is written in one batch', async () => {
    const enqueue = vi.fn<RekordboxQueue['enqueue']>(() => true)
    const applyQuietly = quietly()
    registerWithSources({
      collection: () => '/c/master.db',
      queue: queue({ enqueue }),
      applyQuietly,
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    const req = (contentId: string) => ({
      contentId,
      path: `/m/${contentId}.wav`,
      label: contentId,
      wanted: [{ ms: 1000, kind: 0, color: null }],
      fingerprint: 'f',
    })
    await handler('cues:save')({}, [req('103'), req('104')])
    expect(enqueue).toHaveBeenCalledTimes(1)
    const [ops] = enqueue.mock.calls[0]
    expect(ops.map((o) => (o.kind === 'cues' ? o.contentId : null))).toEqual(['103', '104'])
    expect(new Set(ops.map((o) => o.id)).size).toBe(2)
    expect(applyQuietly).toHaveBeenCalledTimes(1)
  })

  it('tells the editor how far rekordbox runs ahead of what it plays on a LAME MP3, so a cue set by ear lands where it was heard', async () => {
    const path = await collectionWithMp3('LAME')
    registerWithSources({
      collection: () => path,
      queue: queue(),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    expect(await handler('cues:auditionLead')({}, '101')).toBeCloseTo((1152 / 44100) * 1000, 3)
  })

  // The fine wave is Surco's own decode of the file, on Surco's clock; rekordbox skips the
  // LAME frames, so the wave has to start that much later or every transient drawn under a
  // rekordbox cue sits 51 ms off what the CDJ plays.
  it('hands the fine wave of a LAME MP3 to the editor starting where rekordbox starts it', async () => {
    const path = await collectionWithMp3('LAME')
    const levels = Uint8Array.from([1, 2, 3])
    const fine = vi.fn(async () => levels)
    registerWithSources({
      collection: () => path,
      queue: queue(),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      fine,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    const out = (await handler('cues:waveFine')({}, '101')) as {
      levels: Uint8Array
      perSecond: number
      startMs: number
    }
    expect(fine).toHaveBeenCalledWith(expect.stringMatching(/track\.mp3$/))
    expect(out.levels).toBe(levels)
    expect(out.perSecond).toBe(1000)
    expect(out.startMs).toBeCloseTo(((1152 + 576 + 529) / 44100) * 1000, 3)
  })

  // The decks play ffmpeg's decode of the file, the one the fine wave is drawn from, so they
  // need the wave's own shift onto rekordbox's timeline, not the editor's lead: with the
  // editor's 26 ms a kick would be heard 25 ms off the beat the waveform shows it on.
  it('leads a deck by exactly the shift the fine wave starts at, for a LAME MP3', async () => {
    const path = await collectionWithMp3('LAME')
    registerWithSources({
      collection: () => path,
      queue: queue(),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      fine: async () => Uint8Array.from([1]),
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    const wave = (await handler('cues:waveFine')({}, '101')) as { startMs: number }
    expect(await handler('cues:deckLead')({}, '101')).toBe(wave.startMs)
    expect(wave.startMs).toBeCloseTo(((1152 + 576 + 529) / 44100) * 1000, 3)
    expect(await handler('cues:deckLead')({}, '999')).toBe(0)
  })

  // No fine wave is better than a wrong one: the editor then falls back to rekordbox's own
  // colour wave instead of drawing a file it could not read.
  it('has no fine wave without a reader, for an unknown track or when the file gives none', async () => {
    const path = await collectionWithMp3('LAME')
    const host = {
      collection: () => path,
      queue: queue(),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    }
    registerWithSources(host)
    expect(await handler('cues:waveFine')({}, '101')).toBeNull()

    const fine = vi.fn(async () => Uint8Array.from([9]))
    registerWithSources({ ...host, fine })
    expect(await handler('cues:waveFine')({}, '999')).toBeNull()
    expect(fine).not.toHaveBeenCalled()

    registerWithSources({ ...host, fine: async () => null })
    expect(await handler('cues:waveFine')({}, '101')).toBeNull()
  })

  it('gives no lead for an MP3 the editor already plays in step with rekordbox', async () => {
    const path = await collectionWithMp3('Lavc')
    registerWithSources({
      collection: () => path,
      queue: queue(),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    expect(await handler('cues:auditionLead')({}, '101')).toBe(0)
  })

  it('gives no lead for a track the collection does not hold', async () => {
    const path = await collectionWithMp3('LAME')
    registerWithSources({
      collection: () => path,
      queue: queue(),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    expect(await handler('cues:auditionLead')({}, '999')).toBe(0)
  })

  it('lays a grid of its own on a track rekordbox has not analysed, in rekordbox time, so the editor can place cues without opening rekordbox', async () => {
    const path = await collectionWithMp3('LAME')
    const beatGrid = vi.fn(async () => ({ bpm: 120, firstMs: 100 }))
    registerWithSources({
      collection: () => path,
      queue: queue(),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid,
      words: async () => Uint16Array.from([7, 8, 9]),
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    const out = (await handler('cues:surcoGrid')({}, '101')) as {
      bpm: number
      grid: { ms: number; beat: number }[]
      words: Uint16Array | null
    }
    expect(beatGrid).toHaveBeenCalledWith(expect.stringMatching(/track\.mp3$/), undefined)
    expect(out.bpm).toBe(120)
    expect(out.grid[0].ms).toBe(Math.round(100 + ((1152 + 576 + 529) / 44100) * 1000 + 2))
    expect(out.grid[1].ms - out.grid[0].ms).toBe(500)
    expect(out.grid.every((b) => b.beat === 0)).toBe(true)
    expect(out.grid.at(-1)?.ms).toBeLessThan(256000)
  })

  it('fits the grid of an analysed WAV on rekordbox time, where the beat sits 2 ms after the rise like the provisional grid', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-rbfit-'))
    const path = join(dir, 'master.db')
    writeRekordboxPlaylistFixture(path, {
      ...ORGANISE_FIXTURE,
      content: ORGANISE_FIXTURE.content.map((c) =>
        c.ID === '101' ? { ...c, FolderPath: join(dir, 'track.wav') } : c,
      ),
    })
    registerWithSources({
      collection: () => path,
      queue: queue(),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => ({ bpm: 150, firstMs: 10, detector: GRID_DETECTOR }),
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    expect(await handler('cues:gridFit')({}, '101')).toEqual({ bpm: 150, firstMs: 12 })
  })

  it('moves the phases measured along the track onto rekordbox time too, so the offset near the playhead is in its clock', async () => {
    const path = await collectionWithMp3('LAME')
    registerWithSources({
      collection: () => path,
      queue: queue(),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => ({ bpm: 120, firstMs: 100, phases: [{ ms: 6000, firstMs: 125 }] }),
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    const out = (await handler('cues:gridFit')({}, '101')) as {
      phases: { ms: number; firstMs: number }[]
    }
    const lead = ((1152 + 576 + 529) / 44100) * 1000 + 2
    expect(out.phases[0].ms).toBeCloseTo(6000 + lead, 3)
    expect(out.phases[0].firstMs).toBeCloseTo(125 + lead, 3)
  })

  it('moves the fit of a LAME MP3 by the frames rekordbox skips, so Auto lands on its beats and not 51 ms early', async () => {
    const path = await collectionWithMp3('LAME')
    registerWithSources({
      collection: () => path,
      queue: queue(),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => ({ bpm: 120, firstMs: 100 }),
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    const out = (await handler('cues:gridFit')({}, '101')) as { bpm: number; firstMs: number }
    expect(out.bpm).toBe(120)
    expect(out.firstMs).toBeCloseTo(100 + ((1152 + 576 + 529) / 44100) * 1000 + 2, 3)
  })

  it('measures for the bad-grid filter behind whatever the DJ opens, and for Auto ahead of it', async () => {
    const path = await completableCollection()
    const beatGrid = vi.fn(async () => ({ bpm: 120, firstMs: 0 }))
    registerWithSources({
      collection: () => path,
      queue: queue(),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    await handler('cues:gridFit')({}, '101', 'low')
    expect(beatGrid).toHaveBeenLastCalledWith(expect.any(String), 'low')
    await handler('cues:gridFit')({}, '101')
    expect(beatGrid).toHaveBeenLastCalledWith(expect.any(String), 'high')
  })

  it("measures a LAME MP3 grid on rekordbox's clock, which runs 51 ms ahead of the decode", async () => {
    const path = await collectionWithMp3('LAME')
    const gridAudit = vi.fn(async () => ({
      windows: [{ ms: 6000, offsetMs: 3 }],
      total: 1,
      heardPerMinute: 30,
    }))
    registerWithSources({
      collection: () => path,
      queue: queue(),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      gridAudit,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    const out = await handler('cues:gridAudit')({}, '101', [1000, 1500, 2000], 'low')
    expect(out).toEqual({
      windows: [{ ms: 6000, offsetMs: 3 }],
      total: 1,
      heardPerMinute: 30,
      periodMs: 500,
    })
    const [, beats, lead, priority] = gridAudit.mock.lastCall as unknown as unknown[]
    expect(beats).toEqual([1000, 1500, 2000])
    expect(lead).toBeCloseTo(((1152 + 576 + 529) / 44100) * 1000, 3)
    expect(priority).toBe('low')
  })

  it('measures no grid for a track that is not in the collection', async () => {
    const path = await collectionWithMp3('LAME')
    const gridAudit = vi.fn(async () => null)
    registerWithSources({
      collection: () => path,
      queue: queue(),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      gridAudit,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    expect(await handler('cues:gridAudit')({}, '999', [0, 500], 'high')).toBeNull()
    expect(gridAudit).not.toHaveBeenCalled()
  })

  it('fits nothing when Surco hears no beat or the track is not in the collection', async () => {
    const path = await collectionWithMp3('LAME')
    const beatGrid = vi.fn(async () => null)
    registerWithSources({
      collection: () => path,
      queue: queue(),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    expect(await handler('cues:gridFit')({}, '101')).toBeNull()
    expect(await handler('cues:gridFit')({}, '999')).toBeNull()
    expect(beatGrid).toHaveBeenCalledTimes(1)
  })

  it('draws the wave Surco measured, moved into rekordbox time so the kick sits on its beat line', async () => {
    const path = await collectionWithMp3('LAME')
    registerWithSources({
      collection: () => path,
      queue: queue(),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => ({ bpm: 120, firstMs: 100 }),
      words: async () => Uint16Array.from([7, 8, 9]),
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    const out = (await handler('cues:surcoGrid')({}, '101')) as { words: Uint16Array }
    const lead = Math.round((((1152 + 576 + 529) / 44100) * 1000 * 150) / 1000)
    expect(Array.from(out.words)).toEqual([...Array(lead).fill(0), 7, 8, 9])
  })

  it('offers no grid for a track Surco hears no beat in', async () => {
    const path = await collectionWithMp3('LAME')
    registerWithSources({
      collection: () => path,
      queue: queue(),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    expect(await handler('cues:surcoGrid')({}, '101')).toBeNull()
  })

  it('offers no grid for a track the collection does not hold, without decoding anything', async () => {
    const path = await collectionWithMp3('LAME')
    const beatGrid = vi.fn(async () => ({ bpm: 120, firstMs: 100 }))
    registerWithSources({
      collection: () => path,
      queue: queue(),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    expect(await handler('cues:surcoGrid')({}, '999')).toBeNull()
    expect(beatGrid).not.toHaveBeenCalled()
  })

  it("remembers a save made on Surco's grid, so the cues can be moved onto rekordbox's once it analyses the track", async () => {
    const add = vi.fn()
    registerWithSources({
      collection: () => '/c/master.db',
      queue: queue({ enqueue: vi.fn(() => true) }),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add },
      twins: async () => ({}),
    })
    const wanted = [{ ms: 1000, kind: 0, color: null }]
    await handler('cues:save')({}, [
      {
        contentId: '103',
        path: '/m/a.wav',
        label: 'a',
        wanted,
        fingerprint: 'F',
        provisional: true,
      },
      { contentId: '104', path: '/m/b.wav', label: 'b', wanted, fingerprint: 'F' },
    ])
    expect(add).toHaveBeenCalledTimes(1)
    expect(add).toHaveBeenCalledWith({ contentId: '103', label: 'a', wanted })
  })

  it('reads nothing without a collection', async () => {
    registerWithSources({
      collection: () => '',
      queue: queue(),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    expect(await handler('cues:trackCues')({}, '103')).toBeNull()
    expect(await handler('rekordbox:countCompletable')({})).toBe(0)
    expect(await handler('cues:auditionLead')({}, '103')).toBe(0)
  })

  it('reports the cues queued for a track with the fingerprint they were built on, or null when nothing waits', () => {
    const wanted = [{ ms: 1000, kind: 0, color: null }]
    const queued = savedOp({ wanted })
    registerWithSources({
      collection: () => '/c/master.db',
      queue: queue({ cuesOp: (id) => (id === '103' ? queued : undefined) }),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    return Promise.all([
      expect(handler('cues:queued')({}, '103')).resolves.toEqual({
        wanted,
        fingerprint: 'F1',
      }),
      expect(handler('cues:queued')({}, '104')).resolves.toBeNull(),
    ])
  })

  it('reports the grid queued with the cues, so the editor shows the grid that will be written', async () => {
    const wanted = [{ ms: 1000, kind: 0, color: null }]
    const grid = { bpm: 120.5, anchorMs: 40 }
    const queued = savedOp({ wanted, grid, gridFingerprint: 'g0' })
    registerWithSources({
      collection: () => '/c/master.db',
      queue: queue({ cuesOp: (id) => (id === '103' ? queued : undefined) }),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    expect(await handler('cues:queued')({}, '103')).toEqual({
      wanted,
      fingerprint: 'F1',
      grid,
      gridFingerprint: 'g0',
    })
  })

  // The editor reads the grid it saved on its own lines so again, reopened over the queue or
  // after a restart, while the program has not taken it yet.
  it('reports the queued grid with the flag it was saved with', async () => {
    const wanted = [{ ms: 1000, kind: 0, color: null }]
    const grid = { bpm: 120.5, anchorMs: 40 }
    const queued = savedOp({ wanted, grid, gridFingerprint: 'g0', ownLines: true })
    registerWithSources({
      collection: () => '/c/master.db',
      queue: queue({ cuesOp: (id) => (id === '103' ? queued : undefined) }),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    expect(await handler('cues:queued')({}, '103')).toEqual({
      wanted,
      fingerprint: 'F1',
      grid,
      gridFingerprint: 'g0',
      ownLines: true,
    })
  })

  it('reports that the queued save was relocated onto today’s audio, so reopening it never offers to relocate again', async () => {
    const wanted = [{ ms: 1000, kind: 0, color: null }]
    const grid = { bpm: 120.5, anchorMs: 40 }
    const relocated = [{ fromMs: 0, shiftMs: -75 }]
    const queued = savedOp({ wanted, grid, gridFingerprint: 'g0', relocated })
    registerWithSources({
      collection: () => '/c/master.db',
      queue: queue({ cuesOp: (id) => (id === '103' ? queued : undefined) }),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    expect(await handler('cues:queued')({}, '103')).toEqual({
      wanted,
      fingerprint: 'F1',
      grid,
      gridFingerprint: 'g0',
      relocated,
    })
  })

  it('shows a save queued before wanted sets as the set it would write, so the section can see and discard it', async () => {
    const path = await completableCollection()
    const host = (cuesOp: RekordboxQueue['cuesOp']) => ({
      collection: () => path,
      queue: queue({ cuesOp }),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    registerWithSources(host(() => undefined))
    const read = (await handler('cues:trackCues')({}, '101')) as TrackCues
    const legacy = savedOp({
      id: 'c2',
      contentId: '101',
      drops: [128000],
      previousDrops: [128000],
      fingerprint: read.fingerprint,
    })
    registerWithSources(host(() => legacy))
    const out = flowOutcome({
      existing: read.cues,
      drops: [128000],
      previousDrops: [128000],
      beats: read.grid.map((b) => b.ms),
      strong: read.strong,
      phrases: read.phrases,
      flow: MY_FLOW,
    })
    if (out.status !== 'plan') throw new Error('the legacy save must plan')
    expect(await handler('cues:queued')({}, '101')).toEqual({
      wanted: out.wanted,
      fingerprint: read.fingerprint,
    })
  })

  it('reports no queued save for an operation with neither a wanted set nor drops, which apply refuses', async () => {
    registerWithSources({
      collection: () => '/c/master.db',
      queue: queue({ cuesOp: () => savedOp() }),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    expect(await handler('cues:queued')({}, '103')).toBeNull()
  })

  it('takes a queued save back by dropping its operation', () => {
    const drop = vi.fn<RekordboxQueue['drop']>()
    registerWithSources({
      collection: () => '/c/master.db',
      queue: queue({ cuesOp: () => savedOp({ drops: [1000] }), drop }),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    handler('cues:undo')({}, '103')
    expect(drop).toHaveBeenCalledWith('c1')
  })

  it('does nothing when no save waits for the track', () => {
    const drop = vi.fn<RekordboxQueue['drop']>()
    registerWithSources({
      collection: () => '/c/master.db',
      queue: queue({ drop }),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
    })
    handler('cues:undo')({}, '103')
    expect(drop).not.toHaveBeenCalled()
  })
})

describe('cues:liveCues', () => {
  async function twoCuedTracks(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'surco-rblive-'))
    const path = join(dir, 'master.db')
    writeRekordboxPlaylistFixture(path, {
      ...ORGANISE_FIXTURE,
      content: ORGANISE_FIXTURE.content.map((c) => (c.ID === '104' ? { ...c, deleted: true } : c)),
      cueRows: [
        { ID: '11', ContentID: '101', InMsec: 128000, Kind: 0, ColorTableIndex: null },
        { ID: '12', ContentID: '101', InMsec: 4000, Kind: 1, ColorTableIndex: 3 },
        { ID: '13', ContentID: '102', InMsec: 9000, Kind: 2, ColorTableIndex: null },
        { ID: '14', ContentID: '104', InMsec: 1000, Kind: 1, ColorTableIndex: null },
      ],
    })
    return path
  }

  const host = (path: string) => ({
    collection: () => path,
    queue: queue(),
    applyQuietly: quietly(),
    flow: () => MY_FLOW,
    beatGrid: async () => null,
    words: async () => null,
    provisional: { add: vi.fn() },
    twins: async () => ({}),
  })

  it('opens the encrypted collection once for all the tracks and gives each the cues and fingerprint the editor reads, so clearing many tracks does not pay the key derivation per track', async () => {
    const path = await twoCuedTracks()
    registerWithSources(host(path))
    const one = (id: string) => handler('cues:trackCues')({}, id) as Promise<TrackCues>
    const [a, b] = [await one('101'), await one('102')]
    vi.mocked(openRekordboxDb).mockClear()

    const live = await handler('cues:liveCues')({}, ['101', '102'])

    expect(vi.mocked(openRekordboxDb)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(openRekordboxDb).mock.calls[0][1]?.readonly).toBe(true)
    expect(live).toEqual({
      '101': { cues: a.cues, fingerprint: a.fingerprint },
      '102': { cues: b.cues, fingerprint: b.fingerprint },
    })
  })

  it('leaves out a deleted or unknown track, as trackCues answers null for it', async () => {
    registerWithSources(host(await twoCuedTracks()))
    const live = (await handler('cues:liveCues')({}, ['101', '104', '999'])) as Record<
      string,
      unknown
    >
    expect(Object.keys(live)).toEqual(['101'])
  })

  it('marks the read of a track Surco analysed itself and no other, since only on it the bar numbering is a guess and cues must snap to beats', async () => {
    registerWithSources({ ...host(await twoCuedTracks()), ownAnalysed: (_at, id) => id === '101' })
    const own = (await handler('cues:trackCues')({}, '101')) as TrackCues
    const other = (await handler('cues:trackCues')({}, '102')) as TrackCues
    expect(own.ownAnalysed).toBe(true)
    expect(other).not.toHaveProperty('ownAnalysed')
  })

  it('asks the list of the collection it read, even when Surco is pointed elsewhere meanwhile', async () => {
    const path = await twoCuedTracks()
    const asked = vi.fn((_at: string, _id: string) => true)
    let calls = 0
    registerWithSources({
      ...host(path),
      collection: () => (calls++ === 0 ? path : '/elsewhere/master.db'),
      ownAnalysed: asked,
    })
    await handler('cues:trackCues')({}, '101')
    expect(asked).toHaveBeenCalledWith(path, '101')
  })

  it('uses the source’s own batch when it has one and falls back to trackCues for a program without it, merging both', async () => {
    const liveCues = vi.fn(async (ids: string[]) =>
      Object.fromEntries(ids.map((id) => [id, { cues: [], fingerprint: 'rb' }])),
    )
    const trackCues = vi.fn(async (id: string) =>
      id === 'engine:4'
        ? ({
            contentId: id,
            cues: [{ id: 'x', ms: 1, kind: 1, color: null }],
            fingerprint: 'en',
          } as TrackCues)
        : null,
    )
    const source = (over: object) => ({ queue: queue(), applyQuietly: quietly(), ...over }) as never
    registerCuesIpc({
      collection: () => '',
      flow: () => MY_FLOW,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
      writeCommentToFile: async () => true,
      sources: {
        rekordbox: source({ trackCues: vi.fn(), liveCues }),
        engine: source({ trackCues }),
        traktor: null,
        serato: null,
        virtualdj: null,
      },
    })

    const live = await handler('cues:liveCues')({}, ['101', 'engine:4', 'engine:5'])

    expect(liveCues).toHaveBeenCalledWith(['101'])
    expect(trackCues).toHaveBeenCalledTimes(2)
    expect(live).toEqual({
      '101': { cues: [], fingerprint: 'rb' },
      'engine:4': { cues: [{ id: 'x', ms: 1, kind: 1, color: null }], fingerprint: 'en' },
    })
  })
})

describe('cues:silentCues', () => {
  it('asks each program that can tell for its own tracks, and names none of a program that cannot', async () => {
    const silentCues = vi.fn(async (ids: string[]) =>
      Object.fromEntries(ids.map((id) => [id, 900])),
    )
    const source = (over: object) => ({ queue: queue(), applyQuietly: quietly(), ...over }) as never
    registerCuesIpc({
      collection: () => '',
      flow: () => MY_FLOW,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
      writeCommentToFile: async () => true,
      sources: {
        rekordbox: source({ trackCues: vi.fn(), silentCues }),
        engine: source({ trackCues: vi.fn() }),
        traktor: null,
        serato: null,
        virtualdj: null,
      },
    })

    const silent = await handler('cues:silentCues')({}, ['101', 'engine:4', 'traktor:/a.mp3'])

    expect(silentCues).toHaveBeenCalledWith(['101'])
    expect(silent).toEqual({ '101': 900 })
  })
})

describe('registerCuesIpc for Engine DJ tracks', () => {
  async function engineLibrary(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'surco-enginecuesipc-'))
    writeEngineLibraryFixture(dir, {
      tracks: [{ id: 4, path: '../Music/e.mp3', title: 'e', length: 60 }],
      playlists: [],
      entities: [],
      performance: [analysedTrack(4, [{ label: 'Cue 1', sample: 44100 * 8, argb: 0xff28e214 }])],
    }).close()
    return dir
  }

  function register(
    dir: string,
    rekordbox = queue(),
    engine = queue(),
    words = vi.fn(async (_file: string) => new Uint16Array([4, 8])),
  ) {
    const applyRekordbox = quietly()
    const applyEngine = quietly()
    registerWithSources({
      collection: () => '/c/master.db',
      queue: rekordbox,
      applyQuietly: applyRekordbox,
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
      engine: { libraryDir: () => dir, queue: engine, applyQuietly: applyEngine, words },
    })
    return { applyRekordbox, applyEngine, words }
  }

  it('reads an Engine row’s cues from the Engine DJ library, so the editor opens on Engine tracks too', async () => {
    register(await engineLibrary())
    const read = (await handler('cues:trackCues')({}, 'engine:4')) as TrackCues
    expect(read.cues).toEqual([{ id: '0', ms: 8000, kind: 1, color: 22 }])
    expect(read.analysed).toBe(true)
  })

  it('has no detailed wave for an Engine track, since Engine keeps only a coarse overview', async () => {
    register(await engineLibrary())
    expect(await handler('cues:waveDetail')({}, 'engine:4')).toBeNull()
  })

  it('gives Auto marcar an Engine track’s structure to detect on, from Surco’s own words when rekordbox lacks the file', async () => {
    const dir = await engineLibrary()
    const { words } = register(dir)
    const input = (await handler('cues:dropInput')({}, 'engine:4')) as DropInput
    expect(words).toHaveBeenCalledWith(join(dir, '../Music/e.mp3'), undefined)
    expect([...input.words]).toEqual([4, 8])
    expect(input.phrases).toEqual([])
  })

  it('has no drop input for a rekordbox track, whose words the editor already reads', async () => {
    const { words } = register(await engineLibrary())
    expect(await handler('cues:dropInput')({}, '103')).toBeNull()
    expect(words).not.toHaveBeenCalled()
  })

  it('queues each save on the library it belongs to and applies each queue, so one Save all reaches both apps', async () => {
    const rekordbox = queue()
    const engine = queue()
    const { applyRekordbox, applyEngine } = register(await engineLibrary(), rekordbox, engine)
    const req = (contentId: string) => ({
      contentId,
      path: `/m/${contentId}.wav`,
      label: contentId,
      wanted: [],
      fingerprint: 'F',
    })
    await handler('cues:save')({}, [req('103'), req('engine:4')])
    expect(
      vi.mocked(rekordbox.enqueue).mock.calls[0][0].map((o) => (o as CuesOp).contentId),
    ).toEqual(['103'])
    expect(vi.mocked(engine.enqueue).mock.calls[0][0].map((o) => (o as CuesOp).contentId)).toEqual([
      'engine:4',
    ])
    expect(applyRekordbox).toHaveBeenCalled()
    expect(applyEngine).toHaveBeenCalled()
  })

  it('shows and takes back an Engine save from the Engine queue', async () => {
    const drop = vi.fn<RekordboxQueue['drop']>()
    const wanted = [{ id: '0', ms: 8000, kind: 1, color: 22 }]
    const engine = queue({
      cuesOp: (id) => (id === 'engine:4' ? savedOp({ contentId: 'engine:4', wanted }) : undefined),
      drop,
    })
    register(await engineLibrary(), queue(), engine)
    expect(await handler('cues:queued')({}, 'engine:4')).toEqual({
      wanted,
      fingerprint: 'F1',
    })
    handler('cues:undo')({}, 'engine:4')
    expect(drop).toHaveBeenCalledWith('c1')
  })
})

describe('registerCuesIpc for Traktor tracks', () => {
  const ID = 'traktor:HD/:Music/:t.aiff'
  const NML = `<NML VERSION="20"><COLLECTION ENTRIES="1"><ENTRY TITLE="t"><LOCATION DIR="/:Music/:" FILE="t.aiff" VOLUME="HD" VOLUMEID="v"></LOCATION><INFO PLAYTIME_FLOAT="60.0"></INFO><CUE_V2 NAME="AutoGrid" TYPE="4" START="0.000000" LEN="0" REPEATS="-1" HOTCUE="-1"><GRID BPM="120.000000"></GRID></CUE_V2><CUE_V2 NAME="n.n." TYPE="0" START="8000.000000" LEN="0" REPEATS="-1" HOTCUE="1"></CUE_V2></ENTRY></COLLECTION></NML>`

  async function collectionFile(): Promise<string> {
    const file = join(await mkdtemp(join(tmpdir(), 'surco-traktorcuesipc-')), 'collection.nml')
    writeFileSync(file, NML)
    return file
  }

  function register(
    nml: string,
    rekordbox = queue(),
    traktor = queue(),
    words = vi.fn(async (_file: string) => new Uint16Array([4, 8])),
  ) {
    const applyTraktor = quietly()
    registerWithSources({
      collection: () => '',
      queue: rekordbox,
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
      traktor: {
        nml: () => nml,
        bootVolume: () => 'HD',
        queue: traktor,
        applyQuietly: applyTraktor,
        words,
      },
    })
    return { applyTraktor, words }
  }

  it('reads a Traktor row’s cues from the collection the tab reads, so the editor opens on Traktor tracks', async () => {
    register(await collectionFile())
    const read = (await handler('cues:trackCues')({}, ID)) as TrackCues
    expect(read.cues).toEqual([{ id: '1', ms: 8000, kind: 1, color: expect.any(Number) }])
    expect(read.analysed).toBe(true)
  })

  it('draws the zoomed wave from the audio of the file, since Traktor keeps none Surco can read', async () => {
    const { words } = register(await collectionFile())
    expect([...((await handler('cues:waveDetail')({}, ID)) as Uint16Array)]).toEqual([4, 8])
    expect(words).toHaveBeenCalledWith('/Music/t.aiff', undefined)
  })

  it('gives Auto mark the Traktor grid and the audio words when rekordbox lacks the file', async () => {
    register(await collectionFile())
    const input = (await handler('cues:dropInput')({}, ID)) as DropInput
    expect(input.phrases).toEqual([])
    expect(input.grid[1]).toEqual({ ms: 500, beat: 2 })
  })

  it('queues a Traktor save on the Traktor queue and applies it there the quiet way, since the DJ already answered before saving', async () => {
    const rekordbox = queue()
    const traktor = queue()
    const { applyTraktor } = register(await collectionFile(), rekordbox, traktor)
    const req = { contentId: ID, path: '/Music/t.aiff', label: 't', wanted: [], fingerprint: 'F' }
    await handler('cues:save')({ sender: {} }, [req])
    expect(vi.mocked(traktor.enqueue).mock.calls[0][0].map((o) => (o as CuesOp).contentId)).toEqual(
      [ID],
    )
    expect(rekordbox.enqueue).not.toHaveBeenCalled()
    expect(applyTraktor).toHaveBeenCalledWith()
  })

  it('shows and takes back a Traktor save from the Traktor queue', async () => {
    const drop = vi.fn<RekordboxQueue['drop']>()
    const wanted = [{ id: '1', ms: 8000, kind: 1, color: 1 }]
    const traktor = queue({
      cuesOp: (id) => (id === ID ? savedOp({ contentId: ID, wanted }) : undefined),
      drop,
    })
    register(await collectionFile(), queue(), traktor)
    expect(await handler('cues:queued')({}, ID)).toEqual({ wanted, fingerprint: 'F1' })
    handler('cues:undo')({}, ID)
    expect(drop).toHaveBeenCalledWith('c1')
  })

  describe('with every program wired, as the app wires them', () => {
    async function registerAll(
      over: {
        rekordbox?: ReturnType<typeof queue>
        engine?: ReturnType<typeof queue>
        traktor?: ReturnType<typeof queue>
        beatGrid?: (file: string) => Promise<{
          bpm: number
          firstMs: number
          phases?: { ms: number; firstMs: number }[]
        } | null>
      } = {},
    ) {
      const nml = await collectionFile()
      const traktorWords = vi.fn(async (_file: string) => new Uint16Array([4, 8]))
      const engineWords = vi.fn(async (_file: string) => new Uint16Array([1, 2]))
      const beatGrid = vi.fn(over.beatGrid ?? (async () => ({ bpm: 120, firstMs: 100 })))
      const gridAudit = vi.fn(async () => ({ windows: [], total: 0, heardPerMinute: 0 }))
      registerWithSources({
        collection: () => '/no/master.db',
        queue: over.rekordbox ?? queue(),
        applyQuietly: quietly(),
        flow: () => MY_FLOW,
        beatGrid,
        gridAudit,
        words: async () => null,
        provisional: { add: vi.fn() },
        twins: async () => ({}),
        engine: {
          libraryDir: () => '/no/engine',
          queue: over.engine ?? queue(),
          applyQuietly: quietly(),
          words: engineWords,
        },
        traktor: {
          nml: () => nml,
          bootVolume: () => 'HD',
          queue: over.traktor ?? queue(),
          applyQuietly: quietly(),
          words: traktorWords,
        },
      })
      return { nml, traktorWords, engineWords, beatGrid, gridAudit }
    }

    it('reads a Traktor track’s cues from the NML, not from rekordbox', async () => {
      const { nml } = await registerAll()
      const read = await handler('cues:trackCues')({}, ID)
      expect(read).not.toBeNull()
      expect(read).toEqual({
        ...readTraktorTrackCues(readFileSync(nml, 'utf8'), ID),
        clockLeadMs: 0,
      })
    })

    it('draws a Traktor track’s detailed wave from its file', async () => {
      const { traktorWords, engineWords } = await registerAll()
      expect([...((await handler('cues:waveDetail')({}, ID)) as Uint16Array)]).toEqual([4, 8])
      expect(traktorWords).toHaveBeenCalledWith('/Music/t.aiff', undefined)
      expect(engineWords).not.toHaveBeenCalled()
    })

    it('gives a rekordbox track no drop input', async () => {
      const { traktorWords, engineWords } = await registerAll()
      expect(await handler('cues:dropInput')({}, '123')).toBeNull()
      expect(traktorWords).not.toHaveBeenCalled()
      expect(engineWords).not.toHaveBeenCalled()
    })

    it('leads no audition for a Traktor or Engine track', async () => {
      await registerAll()
      expect(await handler('cues:auditionLead')({}, ID)).toBe(0)
      expect(await handler('cues:auditionLead')({}, 'engine:4')).toBe(0)
    })

    // Neither source draws a shifted wave for these: the Traktor AIFF and Engine's track sit
    // on ffmpeg's own clock, so a deck plays them unmoved.
    it('leads no deck for a Traktor AIFF or an Engine track', async () => {
      await registerAll()
      expect(await handler('cues:deckLead')({}, ID)).toBe(0)
      expect(await handler('cues:deckLead')({}, 'engine:4')).toBe(0)
    })

    it('fits the grid of an uncompressed Traktor file on the clock Surco draws, as rekordbox does for PCM', async () => {
      const { beatGrid } = await registerAll()
      expect(await handler('cues:gridFit')({}, ID)).toMatchObject({ bpm: 120, firstMs: 102 })
      expect(beatGrid).toHaveBeenLastCalledWith(expect.stringMatching(/t\.aiff$/), 'high')
      expect(await handler('cues:gridFit')({}, 'engine:4')).toBeNull()
    })

    it('fits the grid of an uncompressed Traktor file for the bad-grid filter at low priority', async () => {
      const { beatGrid } = await registerAll()
      await handler('cues:gridFit')({}, ID, 'low')
      expect(beatGrid).toHaveBeenLastCalledWith(expect.stringMatching(/t\.aiff$/), 'low')
    })

    it('measures an uncompressed Traktor grid on the clock Surco decodes, with no lead', async () => {
      const { gridAudit } = await registerAll()
      await handler('cues:gridAudit')({}, ID, [100, 600], 'low')
      expect(gridAudit).toHaveBeenLastCalledWith(
        expect.stringMatching(/t\.aiff$/),
        [100, 600],
        0,
        'low',
        [100, 600],
      )
    })

    it('builds no Surco grid for a Traktor or Engine track', async () => {
      const { beatGrid } = await registerAll()
      expect(await handler('cues:surcoGrid')({}, ID)).toBeNull()
      expect(await handler('cues:surcoGrid')({}, 'engine:4')).toBeNull()
      expect(beatGrid).not.toHaveBeenCalled()
    })

    it('answers a queued Traktor or Engine op without wanted cues with an empty list', async () => {
      const traktor = queue({
        cuesOp: (id) => (id === ID ? savedOp({ contentId: ID, drops: [8000] }) : undefined),
      })
      const engine = queue({
        cuesOp: (id) =>
          id === 'engine:4'
            ? savedOp({ contentId: 'engine:4', drops: [8000], fingerprint: 'F2' })
            : undefined,
      })
      await registerAll({ traktor, engine })
      expect(await handler('cues:queued')({}, ID)).toEqual({
        wanted: [],
        fingerprint: 'F1',
      })
      expect(await handler('cues:queued')({}, 'engine:4')).toEqual({
        wanted: [],
        fingerprint: 'F2',
      })
    })

    it('undoes a Traktor track’s cues on the Traktor queue', async () => {
      const rekordbox = queue({ cuesOp: () => savedOp({ id: 'r1', drops: [1000] }) })
      const engine = queue({ cuesOp: () => savedOp({ id: 'e1', drops: [1000] }) })
      const traktor = queue({
        cuesOp: (id) => (id === ID ? savedOp({ contentId: ID, drops: [1000] }) : undefined),
      })
      await registerAll({ rekordbox, engine, traktor })
      handler('cues:undo')({}, ID)
      expect(traktor.drop).toHaveBeenCalledWith('c1')
      expect(rekordbox.drop).not.toHaveBeenCalled()
      expect(engine.drop).not.toHaveBeenCalled()
    })
  })
})

describe('cues:twins', () => {
  it('answers with the same file in each program the cue editor writes to', async () => {
    const twins = vi.fn(async (_file: string) => ({ rekordbox: '101', traktor: 'traktor:k' }))
    registerWithSources({
      collection: () => '',
      queue: queue(),
      applyQuietly: quietly(),
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words: async () => null,
      provisional: { add: vi.fn() },
      twins,
    })
    expect(await handler('cues:twins')({}, '/m/a.aiff')).toEqual({
      rekordbox: '101',
      traktor: 'traktor:k',
    })
    expect(twins).toHaveBeenCalledWith('/m/a.aiff')
  })
})

describe('registerCuesIpc for Serato tracks', () => {
  const ID = 'serato:/Music/gone/s.mp3'
  const saveOf = (contentId: string) => ({
    contentId,
    path: '/Music/gone/s.mp3',
    label: 's',
    wanted: [{ ms: 1000, kind: 1, color: null }],
    fingerprint: 'f',
  })

  function register(serato = queue()) {
    const order: string[] = []
    const track = (name: string) =>
      vi.fn<RekordboxQueue['enqueue']>(() => {
        order.push(name)
      })
    const queues = {
      rekordbox: queue({ cuesOp: () => savedOp(), enqueue: track('rekordbox') }),
      engine: queue(),
      traktor: queue(),
      serato: { ...serato, enqueue: track('serato') },
    }
    const beginMoment = vi.fn()
    const applySerato = quietly()
    const words = vi.fn(async () => new Uint16Array([5, 6]))
    registerWithSources({
      collection: () => '/c/master.db',
      queue: queues.rekordbox,
      applyQuietly: quietly(),
      beginMoment,
      flow: () => MY_FLOW,
      beatGrid: async () => null,
      words,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
      engine: {
        libraryDir: () => '/e',
        queue: queues.engine,
        applyQuietly: quietly(),
        words: async () => null,
      },
      traktor: {
        nml: () => '',
        bootVolume: () => 'HD',
        queue: queues.traktor,
        applyQuietly: quietly(),
        words: async () => null,
      },
      serato: { queue: queues.serato, applyQuietly: applySerato },
    })
    return { queues, beginMoment, words, applySerato, order }
  }

  it('reads a Serato row from its own file, answering nothing when the file is gone', async () => {
    register()
    expect(await handler('cues:trackCues')({}, ID)).toBeNull()
  })

  it('draws a Serato track’s zoomed wave from the audio of its file', async () => {
    const { words } = register()
    expect([...((await handler('cues:waveDetail')({}, ID)) as Uint16Array)]).toEqual([5, 6])
    expect(words).toHaveBeenCalledWith('/Music/gone/s.mp3')
  })

  it('queues a Serato track’s cues on the Serato queue and writes them quietly', async () => {
    const { queues, applySerato } = register()
    await handler('cues:save')({ sender: {} }, [saveOf(ID)])
    expect(
      vi.mocked(queues.serato.enqueue).mock.calls[0][0].map((o) => (o as CuesOp).contentId),
    ).toEqual([ID])
    for (const q of [queues.rekordbox, queues.engine, queues.traktor])
      expect(q.enqueue).not.toHaveBeenCalled()
    expect(applySerato).toHaveBeenCalled()
  })

  it('opens a Serato copy before Serato cues are saved, so Copias can put the crates back', async () => {
    const { beginMoment } = register()
    await handler('cues:save')({ sender: {} }, [saveOf(ID)])
    expect(beginMoment).toHaveBeenCalledWith('cues', ['serato'])
  })

  it('saves Serato after the other programs in one Save all, and opens the copy moment in each', async () => {
    const { order, beginMoment } = register()
    await handler('cues:save')({ sender: {} }, [saveOf(ID), saveOf('103')])
    expect(order).toEqual(['rekordbox', 'serato'])
    expect(beginMoment).toHaveBeenCalledWith('cues', ['rekordbox', 'serato'])
  })

  it('shows and takes back a Serato save from the Serato queue, and never the rekordbox one', async () => {
    const wanted = [{ id: '0', ms: 8000, kind: 1, color: 22 }]
    const drop = vi.fn<RekordboxQueue['drop']>()
    const { queues } = register(
      queue({
        cuesOp: (id) => (id === ID ? savedOp({ id: 's1', contentId: ID, wanted }) : undefined),
        drop,
      }),
    )
    expect(await handler('cues:queued')({}, ID)).toEqual({ wanted, fingerprint: 'F1' })
    await handler('cues:undo')({}, ID)
    expect(drop).toHaveBeenCalledWith('s1')
    expect(queues.rekordbox.drop).not.toHaveBeenCalled()
  })
})

// Every write to a program passes here, whatever path in the page made it: a track main can
// tell as analysed on another audio is never written into that analysis, as the page's own
// checks could be missed by a path that forgot them.
describe('writes for a track whose program analysed another audio', () => {
  const OTHER = { analysisMs: 389_170, fileMs: 411_340 }
  const SAME = { analysisMs: 389_170, fileMs: 389_200 }
  const setupWrites = () => {
    const enqueue = vi.fn<RekordboxQueue['enqueue']>(() => true)
    const writeCommentToFile = vi.fn(async () => true)
    const reads: Record<string, Partial<TrackCues> | null> = {
      '104': SAME,
      '105': OTHER,
      '106': { analysisMs: 389_170 },
    }
    const lengthsOf = vi.fn(async (ids: string[]) =>
      Object.fromEntries(ids.flatMap((id) => (reads[id] ? [[id, reads[id]]] : []))),
    )
    const trackCues = vi.fn(async () => null)
    const source = {
      trackCues,
      lengthsOf,
      queue: queue({ enqueue }),
      applyQuietly: quietly(),
    } as unknown as CueSource
    const engineEnqueue = vi.fn<RekordboxQueue['enqueue']>(() => true)
    const engineRead = vi.fn(async () => null)
    const engine = {
      trackCues: engineRead,
      lengthsOf: async (ids: string[]) =>
        Object.fromEntries(ids.filter((id) => id === 'engine:5').map((id) => [id, OTHER])),
      queue: queue({ enqueue: engineEnqueue }),
      applyQuietly: quietly(),
    } as unknown as CueSource
    registerCuesIpc({
      collection: () => '/c/master.db',
      flow: () => MY_FLOW,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
      writeCommentToFile,
      sources: { rekordbox: source, engine, traktor: null, serato: null, virtualdj: null },
    })
    return { enqueue, writeCommentToFile, lengthsOf, trackCues, engineEnqueue, engineRead }
  }
  const req = (contentId: string) => ({
    contentId,
    path: `/m/${contentId}.wav`,
    label: contentId,
    wanted: [{ ms: 1000, kind: 0, color: null }],
    fingerprint: 'f',
  })
  const written = (enqueue: ReturnType<typeof vi.fn>) =>
    enqueue.mock.calls.flatMap(([ops]) => (ops as { contentId: string }[]).map((o) => o.contentId))

  it('writes the others and tells the track skipped, its length known or not', async () => {
    const { enqueue } = setupWrites()
    const result = await handler('cues:save')({}, ['104', '105', '106'].map(req))
    expect(written(enqueue)).toEqual(['104', '106'])
    expect(result).toEqual({ skipped: ['105'] })
  })

  // A save is on the DJ's click: the check must not cost a full read of each track.
  it('asks the program only for the two lengths, all its tracks in one call', async () => {
    const { lengthsOf, trackCues } = setupWrites()
    await handler('cues:save')({}, ['104', '105', '106'].map(req))
    expect(lengthsOf).toHaveBeenCalledTimes(1)
    expect(lengthsOf).toHaveBeenCalledWith(['104', '105', '106'])
    expect(trackCues).not.toHaveBeenCalled()
  })

  // Only rekordbox can tell another audio today, so a save to any other program reads nothing.
  it('reads nothing for a program that cannot tell another audio', async () => {
    const { engineEnqueue, engineRead, lengthsOf } = setupWrites()
    const result = await handler('cues:save')({}, ['engine:1', 'engine:2', 'engine:3'].map(req))
    expect(engineRead).not.toHaveBeenCalled()
    expect(lengthsOf).not.toHaveBeenCalled()
    expect(written(engineEnqueue)).toEqual(['engine:1', 'engine:2', 'engine:3'])
    expect(result).toEqual({ skipped: [] })
  })

  // The check waits on reads, and a later save must not overtake an earlier one in the queue:
  // the program would end with the older cues.
  it('queues the saves in the order they were asked, whatever each check takes', async () => {
    const { enqueue, lengthsOf } = setupWrites()
    let release = (): void => {}
    lengthsOf.mockImplementationOnce(() => new Promise((r) => (release = () => r({ '104': SAME }))))
    const first = handler('cues:save')({}, [req('104')])
    const second = handler('cues:save')({}, [req('106')])
    await new Promise((r) => setTimeout(r, 0))
    release()
    await Promise.all([first, second])
    expect(written(enqueue)).toEqual(['104', '106'])
  })

  // Relocated, the draft sits on today's audio and the save writes today's wave under it, so
  // the analysis is of the file again. A save of the DJ's on that analysis without relocating it
  // is still turned away (above).
  it("writes a save relocated onto today's audio", async () => {
    const { enqueue } = setupWrites()
    const relocated = { ...req('105'), relocated: [{ fromMs: 0, shiftMs: 22_170 }] }
    const result = await handler('cues:save')({}, [relocated, req('104')])
    expect(written(enqueue)).toEqual(['105', '104'])
    expect(enqueue.mock.calls[0][0][0]).toMatchObject({ relocated: relocated.relocated })
    expect(result).toEqual({ skipped: [] })
  })

  // Only rekordbox's save writes today's wave under a relocation; relocated by nothing, a save
  // writes none either.
  it('holds to the analysis of another audio a save relocated by nothing, or not into rekordbox', async () => {
    const { enqueue } = setupWrites()
    const result = await handler('cues:save')({}, [{ ...req('105'), relocated: [] }])
    expect(written(enqueue)).toEqual([])
    expect(result).toEqual({ skipped: ['105'] })
    const engine = await handler('cues:save')({}, [
      { ...req('engine:5'), relocated: [{ fromMs: 0, shiftMs: 22_170 }] },
    ])
    expect(engine).toEqual({ skipped: ['engine:5'] })
  })

  // Putting back a grid, or undoing the one Auto saved, writes what the program held before.
  it('writes a grid put back, as it restores what was there', async () => {
    const { enqueue } = setupWrites()
    const result = await handler('cues:save')({}, [req('105')], { restores: true })
    expect(written(enqueue)).toEqual(['105'])
    expect(result).toEqual({ skipped: [] })
  })

  it('writes no phrase count of it, to the program or the file', async () => {
    const { enqueue, writeCommentToFile } = setupWrites()
    const item = (contentId: string) => ({
      contentId,
      path: `/m/${contentId}.wav`,
      label: contentId,
      count: '8',
      mode: 'replace',
    })
    const result = await handler('cues:saveComments')(
      fakeCommentEvent(),
      ['104', '105'].map(item),
      true,
    )
    expect(written(enqueue)).toEqual(['104'])
    expect(writeCommentToFile).toHaveBeenCalledTimes(1)
    expect(writeCommentToFile).toHaveBeenCalledWith('/m/104.wav', '8', 'replace')
    expect(result).toMatchObject({ skipped: ['105'] })
  })
})

const fakeCommentEvent = () => ({ sender: { isDestroyed: () => false, send: vi.fn() } })

// The undo of a relocated save, its discard or its refusal takes back the answer the save gave
// its track (relocatedAnswers.ts): the op carries what the track was answered on before it.
describe('a relocated save remembers what its track was answered on before it', () => {
  const C = '/c/master.db'
  const KEY = gridReviewKey({ collection: C, contentId: '105' })
  const setup = (audioReviewed: Record<string, string>, queued?: CuesOp) => {
    const enqueue = vi.fn<RekordboxQueue['enqueue']>(() => true)
    const reviews = {
      list: () => ({ entries: [], accepted: {}, audioReviewed: { ...audioReviewed } }),
      reviewAudio: () => true,
    }
    const source = {
      trackCues: async () => null,
      lengthsOf: async () => ({}),
      queue: queue({ enqueue, cuesOp: (id) => (id === queued?.contentId ? queued : undefined) }),
      applyQuietly: quietly(),
    } as unknown as CueSource
    registerCuesIpc({
      collection: () => C,
      flow: () => MY_FLOW,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
      writeCommentToFile: async () => true,
      reviews,
      sources: { rekordbox: source, engine: null, traktor: null, serato: null, virtualdj: null },
    })
    return enqueue
  }
  const req = (relocated: boolean) => ({
    contentId: '105',
    path: '/m/105.wav',
    label: '105',
    wanted: [{ ms: 1000, kind: 0, color: null }],
    fingerprint: 'f',
    ...(relocated ? { relocated: [{ fromMs: 0, shiftMs: 132 }] } : {}),
  })
  const sent = (enqueue: ReturnType<typeof setup>, call = 0) =>
    enqueue.mock.calls[call][0][0] as CuesOp

  it('keeps on the queued save the answers its track had', async () => {
    const enqueue = setup({ [KEY]: 'old' })
    await handler('cues:save')({}, [req(true)])
    expect(sent(enqueue).answeredBefore).toEqual({ [KEY]: 'old' })
  })

  // The answer the first save gave is in the store by the second: taken as the track's own,
  // an undo of the second would leave it answered without a relocation.
  it('keeps the answers from before the first of two relocated saves', async () => {
    const first: CuesOp = { ...req(true), id: 'a', kind: 'cues', answeredBefore: {} }
    const enqueue = setup({ [KEY]: 'given-by-first' }, first)
    await handler('cues:save')({}, [req(true)])
    expect(sent(enqueue).answeredBefore).toEqual({})
  })

  it('remembers nothing for a save that was not relocated, or relocated by nothing', async () => {
    const enqueue = setup({ [KEY]: 'old' })
    await handler('cues:save')({}, [req(false)])
    expect(sent(enqueue)).not.toHaveProperty('answeredBefore')
    await handler('cues:save')({}, [{ ...req(true), relocated: [] }])
    expect(sent(enqueue, 1)).not.toHaveProperty('answeredBefore')
  })
})

// The page answers a relocated save once it reads as taken; by then the save may have left the
// queue. Applied, it wrote today's wave and the two lengths agree; refused, there is nothing to
// keep. Kept only while the relocated save still waits, an answer can never outlive it.
describe('the answer a relocated save gives its track', () => {
  const C = '/c/master.db'
  const REF = { collection: C, contentId: '105' }
  const setup = (queued?: Partial<CuesOp>) => {
    const reviewAudio = vi.fn(() => true)
    const changed = vi.fn()
    const op: CuesOp | undefined = queued && {
      id: 'a',
      kind: 'cues',
      contentId: '105',
      path: '/m/105.wav',
      label: '105',
      fingerprint: 'f',
      ...queued,
    }
    const source = {
      trackCues: async () => null,
      queue: queue({ cuesOp: (id) => (id === op?.contentId ? op : undefined) }),
      applyQuietly: quietly(),
    } as unknown as CueSource
    registerCuesIpc({
      collection: () => C,
      flow: () => MY_FLOW,
      provisional: { add: vi.fn() },
      twins: async () => ({}),
      writeCommentToFile: async () => true,
      reviews: { list: () => ({ entries: [], accepted: {} }), reviewAudio },
      reviewsChanged: changed,
      sources: { rekordbox: source, engine: null, traktor: null, serato: null, virtualdj: null },
    })
    return { reviewAudio, changed }
  }

  it('is kept while the relocated save waits in the queue', async () => {
    const { reviewAudio, changed } = setup({ relocated: [{ fromMs: 0, shiftMs: 132 }] })
    expect(await handler('cues:answerRelocated')({}, REF, '389170:389302')).toBe(true)
    expect(reviewAudio).toHaveBeenCalledWith(REF, '389170:389302')
    expect(changed).toHaveBeenCalledOnce()
  })

  it('is not kept once the save left the queue, applied or refused', async () => {
    const { reviewAudio } = setup()
    expect(await handler('cues:answerRelocated')({}, REF, '389170:389302')).toBe(false)
    expect(reviewAudio).not.toHaveBeenCalled()
  })

  it('is not kept for a save waiting that was not relocated', async () => {
    const { reviewAudio } = setup({ relocated: [] })
    expect(await handler('cues:answerRelocated')({}, REF, '389170:389302')).toBe(false)
    expect(reviewAudio).not.toHaveBeenCalled()
  })
})
