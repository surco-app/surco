import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() }, nativeImage: {} }))

const COLLECTION = vi.hoisted(() => ({
  findRekordboxTrack: vi.fn(),
  readRekordbox: vi.fn(),
  rekordboxRawKey: vi.fn(async () => 'key'),
}))
vi.mock('./worker', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./worker')>()),
  findRekordboxTrack: COLLECTION.findRekordboxTrack,
  readRekordbox: COLLECTION.readRekordbox,
}))
vi.mock('./rekordboxDb', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./rekordboxDb')>()),
  rekordboxRawKey: COLLECTION.rekordboxRawKey,
}))

import { ipcMain } from 'electron'
import { anlzFile, pwv5Section } from './anlzFixture'
import { MEASURED_LIMIT, type RiseSources, registerRisesIpc, rises } from './risesIpc'

const WORDS_PER_SECOND = 150
const share = '/rb/share'
const dat = `${share}/PIONEER/USBANLZ/p/q/ANLZ0000.DAT`

const full = (count: number) => Array.from({ length: count }, () => ({ h: 28, low: 6 }))
const breakOf = (heights: number[]) => heights.map((h) => ({ h, low: 1 }))
const ramp = (from: number, to: number, count: number) =>
  Array.from({ length: count }, (_, i) => Math.round(from + ((to - from) * i) / (count - 1)))

function risingBars(bpm: number): { low: number; h: number }[] {
  const bars = [...full(40), ...breakOf(ramp(4, 28, 32)), ...full(40)]
  const perBar = (WORDS_PER_SECOND * 4 * 60) / bpm
  const out: { low: number; h: number }[] = []
  for (let i = 0; i < Math.floor(perBar * bars.length); i++)
    out.push(bars[Math.min(bars.length - 1, Math.floor(i / perBar))])
  return out
}

const word = (low: number, height: number): number =>
  (low << 13) | (3 << 10) | (3 << 7) | (height << 2)

const risingWords = (bpm: number): number[] => risingBars(bpm).map((b) => word(b.low, b.h))

const risingExt = (bpm: number): Buffer =>
  anlzFile(pwv5Section(risingBars(bpm).map((b) => ({ r: b.low, g: 3, b: 3, h: b.h }))))

function sources(over: Partial<RiseSources> = {}): RiseSources {
  return {
    share,
    readExt: vi.fn(async () => risingExt(140)),
    extDate: vi.fn(async () => 1),
    analysisOf: vi.fn(async () => null),
    peekWords: vi.fn(async () => null),
    wordsDate: vi.fn(async () => 1),
    ...over,
  }
}

describe('rises', () => {
  it('reads the rise from rekordbox own colour wave', async () => {
    const found = await rises([{ path: '/m/a.wav', analysisPath: dat, bpm: 140 }], sources())
    expect(found[dat]).toBeGreaterThan(0)
  })

  it('falls back to the wave Surco already measured', async () => {
    const s = sources({ peekWords: vi.fn(async () => risingWords(141)) })
    const found = await rises([{ path: '/m/b.wav', bpm: 141 }], s)
    expect(found['/m/b.wav']).toBeGreaterThan(0)
    expect(s.readExt).not.toHaveBeenCalled()
  })

  // The deck track often comes from another playlist, so its request carries no analysis file;
  // rekordbox still knows the file and its wave is there.
  it('finds in rekordbox by its path a track asked without its analysis file', async () => {
    const s = sources({ analysisOf: vi.fn(async () => dat.replace('/p/q/', '/g/g/')) })
    const found = await rises([{ path: '/m/g.wav', bpm: 140 }], s)
    expect(found['/m/g.wav']).toBeGreaterThan(0)
    expect(s.analysisOf).toHaveBeenCalledWith('/m/g.wav')
    expect(s.readExt).toHaveBeenCalledWith(dat.replace('/p/q/', '/g/g/').replace(/\.DAT$/, '.EXT'))
    expect(s.peekWords).not.toHaveBeenCalled()
  })

  it('trusts the analysis file the row brings before looking the path up', async () => {
    const s = sources({ analysisOf: vi.fn(async () => dat) })
    await rises([{ path: '/m/h.wav', analysisPath: dat.replace('/p/q/', '/h/h/'), bpm: 140 }], s)
    expect(s.analysisOf).not.toHaveBeenCalled()
  })

  it('falls back to Surco wave when rekordbox does not know the path', async () => {
    const s = sources({ peekWords: vi.fn(async () => risingWords(140)) })
    const found = await rises([{ path: '/m/i.wav', bpm: 140 }], s)
    expect(s.analysisOf).toHaveBeenCalledWith('/m/i.wav')
    expect(found['/m/i.wav']).toBeGreaterThan(0)
  })

  it('never reads an analysis file found by path outside the share folder', async () => {
    const s = sources({ analysisOf: vi.fn(async () => '/etc/ANLZ0000.DAT') })
    await rises([{ path: '/m/j.wav', bpm: 140 }], s)
    expect(s.readExt).not.toHaveBeenCalled()
  })

  it('leaves a track with no wave unmeasured instead of calling it flat', async () => {
    const found = await rises([{ path: '/m/c.wav', bpm: 140 }], sources())
    expect('/m/c.wav' in found).toBe(false)
  })

  it('reports a track with a wave but no rise as flat', async () => {
    const flat = Array.from({ length: 20000 }, () => word(6, 28))
    const found = await rises(
      [{ path: '/m/d.wav', bpm: 140 }],
      sources({ peekWords: vi.fn(async () => flat) }),
    )
    expect(found['/m/d.wav']).toBe(0)
  })

  it('never reads an analysis file outside the share folder', async () => {
    const s = sources()
    const outside = '/etc/passwd'
    const found = await rises([{ path: '/m/a.wav', analysisPath: outside, bpm: 140 }], s)
    expect(s.readExt).not.toHaveBeenCalled()
    expect(outside in found).toBe(false)
  })

  it('reads each track once for the same tempo', async () => {
    const s = sources()
    const request = { path: '/m/e.wav', analysisPath: dat.replace('/p/q/', '/e/e/'), bpm: 128 }
    await rises([request], s)
    await rises([request], s)
    expect(s.readExt).toHaveBeenCalledTimes(1)
    expect(s.readExt).toHaveBeenCalledWith(request.analysisPath.replace(/\.DAT$/, '.EXT'))
  })

  it('does not remember a track that had no wave, since Surco may measure it later', async () => {
    const s = sources()
    await rises([{ path: '/m/f.wav', bpm: 140 }], s)
    await rises([{ path: '/m/f.wav', bpm: 140 }], s)
    expect(s.peekWords).toHaveBeenCalledTimes(2)
  })

  // rekordbox writes a new analysis into the same file, so only its date tells it changed.
  it('reads the analysis again once rekordbox has rewritten it', async () => {
    let date = 1
    const s = sources({ extDate: vi.fn(async () => date) })
    const request = { path: '/m/k.wav', analysisPath: dat.replace('/p/q/', '/k/k/'), bpm: 128 }
    await rises([request], s)
    date = 2
    await rises([request], s)
    expect(s.readExt).toHaveBeenCalledTimes(2)
    expect(s.extDate).toHaveBeenCalledWith(request.analysisPath.replace(/\.DAT$/, '.EXT'))
  })

  it('reads Surco wave again once the audio file has changed', async () => {
    let date = 1
    const s = sources({
      peekWords: vi.fn(async () => risingWords(140)),
      wordsDate: vi.fn(async () => date),
    })
    await rises([{ path: '/m/l.wav', bpm: 140 }], s)
    await rises([{ path: '/m/l.wav', bpm: 140 }], s)
    date = 2
    await rises([{ path: '/m/l.wav', bpm: 140 }], s)
    expect(s.peekWords).toHaveBeenCalledTimes(2)
    expect(s.wordsDate).toHaveBeenCalledWith('/m/l.wav')
  })

  // A DJ flicks through many playlists in a session; the measures must not grow without end.
  it('forgets the measures least recently used past its bound', async () => {
    const flat = Array.from({ length: 8 }, () => word(6, 28))
    const s = sources({ peekWords: vi.fn(async () => flat) })
    const asked = (n: number) => ({ path: `/m/bound/${n}.wav`, bpm: 140 })
    await rises([asked(0), asked(1)], s)
    const rest = Array.from({ length: MEASURED_LIMIT - 1 }, (_, i) => asked(i + 2))
    await rises([asked(0), ...rest], s)
    vi.mocked(s.peekWords).mockClear()
    await rises([asked(0)], s)
    expect(s.peekWords).not.toHaveBeenCalled()
    await rises([asked(1)], s)
    expect(s.peekWords).toHaveBeenCalledTimes(1)
  })

  it('lets the main process breathe between tracks once measuring has taken a while', async () => {
    let now = 0
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => (now += 5))
    const later = vi.spyOn(globalThis, 'setImmediate')
    const requests = ['y1', 'y2', 'y3', 'y4', 'y5', 'y6'].map((n) => ({
      path: `/m/${n}.wav`,
      bpm: 140,
    }))
    let yields = 0
    try {
      await rises(requests, sources({ peekWords: vi.fn(async () => risingWords(140)) }))
      yields = later.mock.calls.length
    } finally {
      clock.mockRestore()
      later.mockRestore()
    }
    expect(yields).toBeGreaterThanOrEqual(2)
  })
})

describe('list:rises', () => {
  // The deck track loaded from another playlist is asked by its path alone: the collection
  // still finds its analysis, so it gets its rise.
  it('measures a deck track from another playlist from the analysis rekordbox keeps', async () => {
    const root = await mkdtemp(join(tmpdir(), 'surco-rises-'))
    try {
      const anlz = '/PIONEER/USBANLZ/r/r/ANLZ0000.DAT'
      const ext = join(root, 'share', anlz.replace(/\.DAT$/, '.EXT'))
      await mkdir(dirname(ext), { recursive: true })
      await writeFile(ext, risingExt(140))
      COLLECTION.findRekordboxTrack.mockResolvedValue({ id: '7' })
      COLLECTION.readRekordbox.mockResolvedValue([{ contentId: '7', analysisPath: anlz }])
      registerRisesIpc(
        () => join(root, 'master.db'),
        async () => 1,
      )
      const handler = vi.mocked(ipcMain.handle).mock.calls.find((c) => c[0] === 'list:rises')?.[1]
      const found = await handler?.({} as never, [{ path: '/m/deck.wav', bpm: 140 }])
      expect(found['/m/deck.wav']).toBeGreaterThan(0)
      expect(COLLECTION.findRekordboxTrack.mock.calls[0].slice(0, 3)).toEqual([
        join(root, 'master.db'),
        'key',
        '/m/deck.wav',
      ])
      expect(COLLECTION.readRekordbox).toHaveBeenCalledWith(
        join(root, 'master.db'),
        'key',
        'ownAnalysisPaths',
        ['7'],
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('leaves to Surco wave a file the collection holds twice', async () => {
    COLLECTION.findRekordboxTrack.mockResolvedValue({ ambiguous: true })
    COLLECTION.readRekordbox.mockClear()
    registerRisesIpc(
      () => '/rb/none/master.db',
      async () => 1,
    )
    const handler = vi.mocked(ipcMain.handle).mock.calls.findLast((c) => c[0] === 'list:rises')?.[1]
    const found = await handler?.({} as never, [{ path: '/m/twice.wav', bpm: 140 }])
    expect(found).toEqual({})
    expect(COLLECTION.readRekordbox).not.toHaveBeenCalled()
  })
})
