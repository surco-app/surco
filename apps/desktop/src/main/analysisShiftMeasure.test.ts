import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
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

import { measureOtherAudio } from '../shared/analysisShift'
import { analysisShiftOf, fileFormatOf } from './analysisShiftMeasure'
import { anlzFile, pqtzSection, pwv5Section } from './anlzFixture'
import { runInWorker } from './worker'

const PER_SECOND = 150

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
    expect(await fileFormatOf(encode('alac', 'a.m4a'))).toBe('lossless')
    expect(await fileFormatOf(encode('aac', 'b.m4a'))).toBe('aac')
    expect(await fileFormatOf('/m/a.mp3')).toBe('mp3')
    expect(await fileFormatOf('/m/a.aiff')).toBe('lossless')
  })
})
