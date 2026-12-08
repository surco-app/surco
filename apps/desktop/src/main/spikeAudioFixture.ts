import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { anlzSections } from './anlz'

// The synthetic track rekordbox 7 analysed for fixtures/anlz (the spike's gen.mjs): 128 BPM,
// first kick at 0.1 s, 56 bars laid out as intro 8, full 16, break 8, full 16, outro 8. The
// kick is a falling sine on every beat except in the break, the full sections add an off-beat
// hat and bass, and the break and full sections hold an A minor chord. gen.mjs wrote it as
// 16-bit stereo with L = R; this is the same float signal before quantisation, mono.
const BPM = 128
const FIRST = 0.1
const BARS = 56

type Part = 'intro' | 'full' | 'break' | 'outro'

const partOf = (bar: number): Part =>
  bar < 8 ? 'intro' : bar < 24 ? 'full' : bar < 32 ? 'break' : bar < 48 ? 'full' : 'outro'

export const SPIKE_BPM = BPM
export const SPIKE_FIRST_S = FIRST

// gen.mjs's LCG with its seed, so the hat noise is the one rekordbox heard.
export function hatNoise(): () => number {
  let seed = 1
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return (seed / 2 ** 32) * 2 - 1
  }
}

export function addKick(out: Float32Array, at: number, sampleRate: number): void {
  let phase = 0
  for (let i = 0; i < sampleRate * 0.25; i++) {
    const t = i / sampleRate
    phase += (2 * Math.PI * (45 + 140 * Math.exp(-t * 35))) / sampleRate
    out[at + i] += 0.8 * Math.sin(phase) * Math.exp(-t * 14)
  }
}

export function addHat(
  out: Float32Array,
  off: number,
  sampleRate: number,
  rnd: () => number,
): void {
  for (let i = 0; i < sampleRate * 0.05; i++)
    out[off + i] += 0.15 * rnd() * Math.exp((-i / sampleRate) * 90)
}

export function addBass(out: Float32Array, off: number, sampleRate: number): void {
  for (let i = 0; i < sampleRate * 0.2; i++) {
    const t = i / sampleRate
    out[off + i] += 0.3 * Math.sin(2 * Math.PI * 55 * t) * Math.min(1, t * 200) * Math.exp(-t * 8)
  }
}

export function spikeAudio(sampleRate: number): Float32Array {
  const beat = 60 / BPM
  const total = Math.ceil((FIRST + BARS * 4 * beat + 1) * sampleRate)
  const out = new Float32Array(total)
  const rnd = hatNoise()
  for (let b = 0; b < BARS * 4; b++) {
    const part = partOf(Math.floor(b / 4))
    const at = Math.round((FIRST + b * beat) * sampleRate)
    if (part !== 'break') addKick(out, at, sampleRate)
    if (part === 'full') {
      const off = at + Math.round((beat / 2) * sampleRate)
      addHat(out, off, sampleRate, rnd)
      addBass(out, off, sampleRate)
    }
    if (part === 'break' || part === 'full') {
      const gain = part === 'break' ? 0.12 : 0.05
      for (let i = 0; i < beat * sampleRate; i++) {
        const t = (at + i) / sampleRate
        out[at + i] +=
          gain *
          (Math.sin(2 * Math.PI * 220 * t) +
            Math.sin(2 * Math.PI * 261.63 * t) +
            Math.sin(2 * Math.PI * 329.63 * t))
      }
    }
  }
  for (let i = 0; i < total; i++) out[i] = Math.max(-1, Math.min(1, out[i]))
  return out
}

export function anlzFixture(kind: 'wav' | 'mp3' | 'm4a', ext: 'DAT' | 'EXT' | '2EX'): Buffer {
  return readFileSync(join(import.meta.dirname, 'fixtures', 'anlz', kind, `ANLZ0000.${ext}`))
}

export function sectionOf(file: Buffer, tag: string, nth = 0): Buffer {
  const found = anlzSections(file).filter((s) => s.tag === tag)[nth]
  if (!found) throw new Error(`no ${tag} section #${nth}`)
  return file.subarray(found.start, found.start + found.length)
}

export function correlation(a: number[], b: number[]): number {
  if (a.length !== b.length) throw new Error(`series of ${a.length} and ${b.length} values`)
  const n = a.length
  let meanA = 0
  let meanB = 0
  for (let i = 0; i < n; i++) {
    meanA += a[i] / n
    meanB += b[i] / n
  }
  let ab = 0
  let aa = 0
  let bb = 0
  for (let i = 0; i < n; i++) {
    const x = a[i] - meanA
    const y = b[i] - meanB
    ab += x * y
    aa += x * x
    bb += y * y
  }
  return ab / Math.sqrt(aa * bb)
}

export function tags(file: Buffer): string[] {
  return anlzSections(file).map((s) => s.tag)
}
