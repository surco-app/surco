import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() }, nativeImage: {} }))

import { anlzFile, pwv5Section } from './anlzFixture'
import { type RiseSources, rises } from './risesIpc'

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
    peekWords: vi.fn(async () => null),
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
