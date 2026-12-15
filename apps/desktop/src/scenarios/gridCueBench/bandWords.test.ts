import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import { describe, expect, it } from 'vitest'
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
  { kind: 'kicks', bars: 16 },
  { kind: 'break', bars: 8 },
  { kind: 'build', bars: 4 },
  { kind: 'drop', bars: 16 },
  { kind: 'break', bars: 8 },
  { kind: 'drop', bars: 16 },
  { kind: 'outro', bars: 8 },
]

function wavMono16(pcm: Float32Array): Buffer {
  const data = Buffer.alloc(pcm.length * 2)
  for (let i = 0; i < pcm.length; i++) {
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, pcm[i])) * 32767), i * 2)
  }
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + data.length, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(RATE, 24)
  header.writeUInt32LE(RATE * 2, 28)
  header.writeUInt16LE(2, 32)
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

describe('wordsOf', () => {
  it("hears the same wave as the app's ffmpeg graph", async () => {
    const track = synthTrack(recipe(MANUAL))
    const file = join(mkdtempSync(join(tmpdir(), 'surco-band-words-')), 'track.wav')
    writeFileSync(file, wavMono16(track.pcm))
    const real = await runCueWaveWords(file, FF, RATE, 120_000)
    const twin = wordsOf(track.pcm, RATE)
    expect(Math.abs(twin.length - real.length)).toBeLessThanOrEqual(1)
    const n = Math.min(twin.length, real.length)
    const a = real.subarray(0, n)
    const b = twin.subarray(0, n)
    expect(share(a, b, height)).toBeGreaterThanOrEqual(0.98)
    expect(share(a, b, low)).toBeGreaterThanOrEqual(0.98)
    expect(share(a, b, mid)).toBeGreaterThanOrEqual(0.98)
    expect(share(a, b, high)).toBeGreaterThanOrEqual(0.98)
  })

  it('tells a break from a drop', () => {
    const track = synthTrack(
      recipe([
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
    const breakFrom = barWords
    const dropFrom = 9 * barWords
    expect(average(dropFrom, height)).toBeGreaterThan(average(breakFrom, height))
    expect(average(dropFrom, low)).toBeGreaterThan(average(breakFrom, low))
  })
})
