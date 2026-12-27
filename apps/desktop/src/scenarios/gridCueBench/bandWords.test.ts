import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import { afterAll, describe, expect, it } from 'vitest'
import { runCueWaveWords } from '../../main/cueWaveWords'
import { wordsOf } from './bandWords'
import type { Recipe, Section } from './recipe'
import { synthTrack } from './synth'

const FF = ffmpegStatic as unknown as string
const RATE = 44100

const height = (w: number) => (w >> 2) & 31
const low = (w: number) => (w >> 13) & 7
const mid = (w: number) => (w >> 10) & 7
const high = (w: number) => (w >> 7) & 7

const recipe = (sections: Section[]): Recipe => ({
  id: 'band-words',
  bpm: 128,
  firstBeatMs: 250,
  sections,
  programGrid: { kind: 'exact' },
  expect: { before: 'fine', outcome: 'untouched' },
})

const MANUAL: Section[] = [
  { kind: 'silence', bars: 2 },
  { kind: 'kicks', bars: 16 },
  { kind: 'break', bars: 8 },
  { kind: 'build', bars: 4 },
  { kind: 'drop', bars: 16 },
  { kind: 'break', bars: 8 },
  { kind: 'drop', bars: 16 },
  { kind: 'outro', bars: 8 },
]

function wav16(pcm: Float32Array, channels: 1 | 2): Buffer {
  const data = Buffer.alloc(pcm.length * 2 * channels)
  for (let i = 0; i < pcm.length; i++) {
    const value = Math.round(Math.max(-1, Math.min(1, pcm[i])) * 32767)
    for (let c = 0; c < channels; c++) data.writeInt16LE(value, (i * channels + c) * 2)
  }
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + data.length, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(channels, 22)
  header.writeUInt32LE(RATE, 24)
  header.writeUInt32LE(RATE * 2 * channels, 28)
  header.writeUInt16LE(2 * channels, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(data.length, 40)
  return Buffer.concat([header, data])
}

const share = (a: Uint16Array, b: Uint16Array, field: (w: number) => number) => {
  let close = 0
  for (let i = 0; i < a.length; i++) if (Math.abs(field(a[i]) - field(b[i])) <= 1) close++
  return close / a.length
}

const dir = mkdtempSync(join(tmpdir(), 'surco-band-words-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const spread = (words: Uint16Array, field: (w: number) => number) => {
  let min = Infinity
  let max = -Infinity
  for (const w of words) {
    min = Math.min(min, field(w))
    max = Math.max(max, field(w))
  }
  return { min, max }
}

describe('wordsOf', () => {
  it("hears the same wave as the app's ffmpeg graph on the stereo files a DJ has", async () => {
    const track = synthTrack(recipe(MANUAL))
    const file = join(dir, 'stereo.wav')
    writeFileSync(file, wav16(track.pcm, 2))
    const real = await runCueWaveWords(file, FF, RATE, 60_000)
    const twin = wordsOf(track.pcm, RATE)

    for (const field of [low, mid, high]) {
      const { min, max } = spread(real, field)
      expect(min).toBe(0)
      expect(max).toBeGreaterThanOrEqual(5)
    }
    const heights = spread(real, height)
    expect(heights.min).toBe(0)
    expect(heights.max).toBeGreaterThanOrEqual(20)

    expect(Math.abs(twin.length - real.length)).toBeLessThanOrEqual(1)
    const n = Math.min(twin.length, real.length)
    const a = real.subarray(0, n)
    const b = twin.subarray(0, n)
    expect(share(a, b, height)).toBeGreaterThanOrEqual(0.98)
    expect(share(a, b, low)).toBeGreaterThanOrEqual(0.98)
    expect(share(a, b, mid)).toBeGreaterThanOrEqual(0.98)
    expect(share(a, b, high)).toBeGreaterThanOrEqual(0.98)
  })

  it('knows the same audio in a mono file reads lower, so the twin must not copy that', async () => {
    const track = synthTrack(recipe([{ kind: 'drop', bars: 8 }]))
    const stereo = join(dir, 'drop-stereo.wav')
    const mono = join(dir, 'drop-mono.wav')
    writeFileSync(stereo, wav16(track.pcm, 2))
    writeFileSync(mono, wav16(track.pcm, 1))
    const peak = async (file: string) =>
      spread(await runCueWaveWords(file, FF, RATE, 60_000), height).max
    expect(await peak(mono)).toBeLessThan(await peak(stereo))
  })

  it('tells a break from a drop and keeps silence at height zero', () => {
    const track = synthTrack(
      recipe([
        { kind: 'silence', bars: 2 },
        { kind: 'break', bars: 8 },
        { kind: 'drop', bars: 8 },
      ]),
    )
    const words = wordsOf(track.pcm, RATE)
    const barWords = Math.round((4 * 60 * 150) / 128)
    const average = (from: number, field: (w: number) => number) => {
      let sum = 0
      for (let i = from; i < from + 6 * barWords; i++) sum += field(words[i])
      return sum / (6 * barWords)
    }
    const silenceTo = Math.floor(0.2 * 150)
    for (let i = 0; i < silenceTo; i++) expect(height(words[i])).toBe(0)
    const breakFrom = 3 * barWords
    const dropFrom = 11 * barWords
    expect(average(dropFrom, height)).toBeGreaterThan(average(breakFrom, height))
    expect(average(dropFrom, low)).toBeGreaterThan(average(breakFrom, low))
  })
})
