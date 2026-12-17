import { execFileSync } from 'node:child_process'
import { mkdtempSync, utimesSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => {
  const { mkdtempSync } = require('node:fs')
  const { tmpdir } = require('node:os')
  const { join } = require('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'surco-analysis-shift-cache-'))
  return { app: { getPath: () => dir } }
})
vi.mock('./worker', async (original) => {
  const real = await original<typeof import('./worker')>()
  return { ...real, runInWorker: vi.fn(real.runInWorker) }
})

vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>()
  return { ...real, readFile: vi.fn(real.readFile) }
})
vi.mock('./rekordboxTimeline', async (original) => {
  const real = await original<typeof import('./rekordboxTimeline')>()
  return {
    ...real,
    m4aMoov: vi.fn(real.m4aMoov),
    rekordboxShiftOfFile: vi.fn(real.rekordboxShiftOfFile),
  }
})

import { measureOtherAudio } from '../shared/analysisShift'
import { analysisShiftOf, fileFormatOf } from './analysisShiftMeasure'
import { anlzFile, pqtzSection, pwv5Section } from './anlzFixture'
import { m4aMoov, rekordboxShiftOfFile } from './rekordboxTimeline'
import { runInWorker } from './worker'

const PER_SECOND = 150

// 50 ms short of its analysis: inside AAC's band and outside the lossless one.
const AMBIGUOUS = { analysisMs: 300_050, fileMs: 300_000 }

// A kick every 400 ms, each as hard as a fixed random draw says, so no bar fits another as well
// as itself and the measure has a single lag to find.
function heights(seconds: number): number[] {
  let seed = 11
  return Array.from({ length: seconds * PER_SECOND }, (_, i) => {
    const ms = (i * 1000) / PER_SECOND
    const t = ms % 400
    if (t === 0 || i % 60 === 0) seed = (seed * 1103515245 + 12345) % 2147483648
    const swell = t < 30 ? t / 30 : Math.exp(-(t - 30) / 60)
    return Math.min(31, Math.round(6 + (seed / 2147483648) * 25 * swell))
  })
}

const word = (h: number): number => h << 2

// rekordbox analysed `old`; today's file has `leadMs` more audio before it.
function track(old: number[], leadMs: number): { file: string; ext: string; today: Uint16Array } {
  const dir = mkdtempSync(join(tmpdir(), 'surco-analysis-shift-'))
  const file = join(dir, 'a.aiff')
  writeFileSync(file, 'audio')
  const ext = join(dir, 'ANLZ0000.EXT')
  writeFileSync(ext, anlzFile(pwv5Section(old.map((h) => ({ r: 0, g: 0, b: 0, h })))))
  const lead = Math.round((leadMs * PER_SECOND) / 1000)
  const today = Uint16Array.from([...Array.from({ length: lead }, () => 6), ...old], word)
  return { file, ext, today }
}

describe('analysisShiftOf', () => {
  it('measures how far today’s file moved its audio from the wave rekordbox analysed, off the main process', async () => {
    const old = heights(60)
    const { file, ext, today } = track(old, 100)
    const words = vi.fn(async () => Uint16Array.from(today))
    vi.mocked(runInWorker).mockClear()
    const shift = await analysisShiftOf({ file, ext, sampleRate: 44100 }, 'high', words)
    expect(shift).toEqual(measureOtherAudio(Uint16Array.from(old, word), today))
    expect(shift?.pieces).toHaveLength(1)
    expect(shift?.pieces[0].shiftMs).toBeGreaterThanOrEqual(97)
    expect(shift?.pieces[0].shiftMs).toBeLessThanOrEqual(103)
    expect(words).toHaveBeenCalledWith(file, 'high')
    expect(runInWorker).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'analysisShift' }),
      expect.any(Array),
    )
  })

  it('answers nothing, and decodes nothing, when the analysis keeps no colour wave to hold the file against', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-analysis-shift-'))
    const file = join(dir, 'a.aiff')
    const ext = join(dir, 'ANLZ0000.EXT')
    writeFileSync(file, 'audio')
    writeFileSync(ext, anlzFile(pqtzSection([0, 500])))
    const words = vi.fn(async () => new Uint16Array(9000))
    expect(await analysisShiftOf({ file, ext, sampleRate: 44100 }, 'high', words)).toBeNull()
    expect(words).not.toHaveBeenCalled()
  })

  it('answers nothing when the file cannot be read, a volume not mounted', async () => {
    const { ext } = track(heights(30), 0)
    const words = vi.fn(async () => null)
    const shift = await analysisShiftOf(
      { file: '/Volumes/Gone/a.aiff', ext, sampleRate: 44100 },
      'renew',
      words,
    )
    expect(shift).toBeNull()
  })

  // The sweep passes over every analysed track of the library: a track already measured must
  // not decode again while neither its file nor its analysis changed.
  it('measures a track once until its file or its analysis changes', async () => {
    const old = heights(60)
    const { file, ext, today } = track(old, 100)
    const words = vi.fn(async () => Uint16Array.from(today))
    const first = await analysisShiftOf({ file, ext, sampleRate: 44100 }, 'high', words)
    expect(await analysisShiftOf({ file, ext, sampleRate: 44100 }, 'renew', words)).toEqual(first)
    expect(words).toHaveBeenCalledTimes(1)

    writeFileSync(ext, anlzFile(pwv5Section([...old, 0].map((h) => ({ r: 0, g: 0, b: 0, h })))))
    await analysisShiftOf({ file, ext, sampleRate: 44100 }, 'high', words)
    expect(words).toHaveBeenCalledTimes(2)
  })

  // rekordbox rewrites an analysis in place, often at the same size: only its date tells.
  it('measures again an analysis rewritten at the same size', async () => {
    const old = heights(60)
    const { file, ext, today } = track(old, 100)
    const words = vi.fn(async () => Uint16Array.from(today))
    await analysisShiftOf({ file, ext, sampleRate: 44100 }, 'high', words)
    utimesSync(ext, new Date(), new Date(Date.now() + 60_000))
    await analysisShiftOf({ file, ext, sampleRate: 44100 }, 'high', words)
    expect(words).toHaveBeenCalledTimes(2)
  })

  it('measures again a file rewritten at the same size', async () => {
    const old = heights(60)
    const { file, ext, today } = track(old, 100)
    const words = vi.fn(async () => Uint16Array.from(today))
    await analysisShiftOf({ file, ext, sampleRate: 44100 }, 'high', words)
    utimesSync(file, new Date(), new Date(Date.now() + 60_000))
    await analysisShiftOf({ file, ext, sampleRate: 44100 }, 'high', words)
    expect(words).toHaveBeenCalledTimes(2)
  })

  // The sweep asks of every track again: a kept answer costs two stats, not a read of the EXT.
  it('reads an analysis once, a measured one or one with no colour wave', async () => {
    const measured = track(heights(60), 100)
    const bare = track(heights(30), 0)
    writeFileSync(bare.ext, anlzFile(pqtzSection([0, 500])))
    const words = vi.fn(async () => Uint16Array.from(measured.today))
    vi.mocked(readFile).mockClear()
    for (let i = 0; i < 2; i++) {
      await analysisShiftOf({ ...measured, sampleRate: 44100 }, 'renew', words)
      expect(await analysisShiftOf({ ...bare, sampleRate: 44100 }, 'renew', words)).toBeNull()
    }
    const extReads = vi.mocked(readFile).mock.calls.filter(([p]) => String(p).endsWith('.EXT'))
    expect(extReads).toHaveLength(2)
    expect(words).toHaveBeenCalledTimes(1)
  })

  // The editor asks for the track the DJ opened while the sweep may be measuring that very one.
  it('lets the sweep join a measure the editor already started', async () => {
    const old = heights(60)
    const { file, ext, today } = track(old, 100)
    let decode = (_: Uint16Array) => {}
    const words = vi.fn(() => new Promise<Uint16Array>((resolve) => (decode = resolve)))
    const editor = analysisShiftOf({ file, ext, sampleRate: 44100 }, 'high', words)
    await vi.waitFor(() => expect(words).toHaveBeenCalled())
    const sweep = analysisShiftOf({ file, ext, sampleRate: 44100 }, 'renew', words)
    decode(Uint16Array.from(today))
    const [a, b] = await Promise.all([editor, sweep])
    expect(a).toEqual(b)
    expect(words).toHaveBeenCalledTimes(1)
  })

  // The sweep's decode waits until every other queue is empty, behind a folder's analysis for
  // minutes: the track the DJ opened is measured on its own at once.
  it('does not keep the editor waiting behind a measure the sweep left in the queue', async () => {
    const old = heights(60)
    const { file, ext, today } = track(old, 100)
    const words = vi.fn((_file: string, priority: string) =>
      priority === 'renew'
        ? new Promise<Uint16Array | null>(() => {})
        : Promise.resolve(Uint16Array.from(today)),
    )
    void analysisShiftOf({ file, ext, sampleRate: 44100 }, 'renew', words)
    await vi.waitFor(() => expect(words).toHaveBeenCalledWith(file, 'renew'))
    const shift = await analysisShiftOf({ file, ext, sampleRate: 44100 }, 'high', words)
    expect(shift?.pieces.map((p) => p.shiftMs)).toEqual([100])
    expect(await analysisShiftOf({ file, ext, sampleRate: 44100 }, 'high', words)).toEqual(shift)
    expect(words).toHaveBeenCalledTimes(2)
  })

  // The editor waits on this answer: a measure that fails must leave it with no notice, not
  // with no cues.
  it('answers nothing, and keeps nothing, when the measure fails', async () => {
    const old = heights(60)
    const { file, ext, today } = track(old, 100)
    const words = vi.fn(async () => Uint16Array.from(today))
    vi.mocked(rekordboxShiftOfFile).mockRejectedValueOnce(new Error('EIO'))
    expect(await analysisShiftOf({ file, ext, sampleRate: 44100 }, 'high', words)).toBeNull()
    vi.mocked(runInWorker).mockRejectedValueOnce(new Error('worker exited (1)'))
    expect(await analysisShiftOf({ file, ext, sampleRate: 44100 }, 'high', words)).toBeNull()
    expect(await analysisShiftOf({ file, ext, sampleRate: 44100 }, 'high', words)).not.toBeNull()
  })
})

describe('fileFormatOf', () => {
  // ALAC carries no priming, so it sits as close to its analysis as a WAV; AAC's priming is
  // tens of ms rekordbox keeps.
  it('tells ALAC from AAC inside an M4A', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-analysis-shift-m4a-'))
    const encode = (codec: string, name: string): string => {
      const out = join(dir, name)
      execFileSync(ffmpegStatic as unknown as string, [
        ...['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=d=1', '-c:a', codec, out],
      ])
      return out
    }
    expect(await fileFormatOf(encode('alac', 'a.m4a'), AMBIGUOUS)).toBe('lossless')
    expect(await fileFormatOf(encode('aac', 'b.m4a'), AMBIGUOUS)).toBe('aac')
    expect(await fileFormatOf('/m/a.mp3', AMBIGUOUS)).toBe('mp3')
    expect(await fileFormatOf('/m/a.aiff', AMBIGUOUS)).toBe('lossless')
  })

  // trackCues runs over a whole crate on the NAS: the moov is read only where ALAC and AAC would
  // judge the track differently, and once per file.
  it('opens an M4A once, and only when its lengths sit where ALAC and AAC part ways', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-analysis-shift-m4a-'))
    const out = join(dir, 'a.m4a')
    execFileSync(ffmpegStatic as unknown as string, [
      ...['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=d=1', '-c:a', 'alac', out],
    ])
    vi.mocked(m4aMoov).mockClear()
    await fileFormatOf(out, { analysisMs: 300_000, fileMs: 300_005 })
    await fileFormatOf(out, { analysisMs: 300_000, fileMs: 299_800 })
    await fileFormatOf(out, {})
    expect(m4aMoov).not.toHaveBeenCalled()
    expect(await fileFormatOf(out, AMBIGUOUS)).toBe('lossless')
    expect(await fileFormatOf(out, AMBIGUOUS)).toBe('lossless')
    expect(m4aMoov).toHaveBeenCalledTimes(1)
  })

  it('takes an M4A whose header cannot be read for AAC, so its read still comes', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'surco-analysis-shift-m4a-')), 'x.m4a')
    writeFileSync(file, 'audio')
    vi.mocked(m4aMoov).mockClear().mockRejectedValueOnce(new Error('EIO'))
    expect(await fileFormatOf(file, AMBIGUOUS)).toBe('aac')
    expect(m4aMoov).toHaveBeenCalledTimes(1)
  })
})
