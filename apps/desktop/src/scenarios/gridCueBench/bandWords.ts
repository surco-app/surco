import { createCueWaveWords } from '../../main/cueWaveWords'

const LOW_EDGE = 150
const HIGH_EDGE = 400
const Q = Math.SQRT1_2
// ffmpeg's biquads work on the integer samples of a 16-bit file: each stage truncates its output
// to a step while its state stays exact, so a ring-out ends in exact zero a few hundred samples
// after the sound; in doubles it lingers and the loudest-band rule scales it up to full colour.
const WAV_WRITE_SCALE = 32767
const STEP_SCALE = 32768
const CHUNK_FRAMES = 1 << 14

interface Biquad {
  b0: number
  b1: number
  b2: number
  a1: number
  a2: number
}

// Same coefficients as ffmpeg's lowpass and highpass filters (2 poles, Q 0.707, RBJ cookbook).
function biquad(kind: 'low' | 'high', frequency: number, sampleRate: number): Biquad {
  const w0 = (2 * Math.PI * frequency) / sampleRate
  const cos = Math.cos(w0)
  const alpha = Math.sin(w0) / (2 * Q)
  const a0 = 1 + alpha
  const edge = kind === 'low' ? 1 - cos : 1 + cos
  return {
    b0: edge / 2 / a0,
    b1: (kind === 'low' ? edge : -edge) / a0,
    b2: edge / 2 / a0,
    a1: (-2 * cos) / a0,
    a2: (1 - alpha) / a0,
  }
}

const toStep = (v: number): number => {
  const step = (v * STEP_SCALE) | 0
  if (step > STEP_SCALE - 1) return (STEP_SCALE - 1) / STEP_SCALE
  if (step < -STEP_SCALE) return -1
  return step / STEP_SCALE
}

class Stage {
  private readonly b0: number
  private readonly b1: number
  private readonly b2: number
  private readonly a1: number
  private readonly a2: number
  private w1 = 0
  private w2 = 0
  constructor(c: Biquad) {
    this.b0 = c.b0
    this.b1 = c.b1
    this.b2 = c.b2
    this.a1 = c.a1
    this.a2 = c.a2
  }
  next(x: number): number {
    const y = this.b0 * x + this.w1
    const stepped = toStep(y)
    this.w1 = this.b1 * x - this.a1 * y + this.w2
    this.w2 = this.b2 * x - this.a2 * y
    return stepped
  }
}

// The bench cannot launch ffmpeg for every synthetic track, so this twins the BANDS graph of
// cueWaveWords.ts; the parity test in bandWords.test.ts runs both on the same track.
//
// The tracks the app reads are stereo, where the graph's pan returns the signal at gain 1, so the
// mono pcm is modelled as a stereo file with L = R (a mono file would read 3 dB low).
export function wordsOf(pcm: Float32Array, sampleRate: number): Uint16Array {
  const low = biquad('low', LOW_EDGE, sampleRate)
  const high = biquad('high', LOW_EDGE, sampleRate)
  const midLow = biquad('low', HIGH_EDGE, sampleRate)
  const midHigh = biquad('high', HIGH_EDGE, sampleRate)
  const lowA = new Stage(low)
  const lowB = new Stage(low)
  const midA = new Stage(high)
  const midB = new Stage(high)
  const midC = new Stage(midLow)
  const midD = new Stage(midLow)
  const highA = new Stage(midHigh)
  const highB = new Stage(midHigh)

  const words = createCueWaveWords(sampleRate)
  const chunk = new Float32Array(CHUNK_FRAMES * 4)
  for (let from = 0; from < pcm.length; from += CHUNK_FRAMES) {
    const frames = Math.min(CHUNK_FRAMES, pcm.length - from)
    for (let i = 0; i < frames; i++) {
      const x = Math.round(pcm[from + i] * WAV_WRITE_SCALE) / STEP_SCALE
      chunk[i * 4] = x
      chunk[i * 4 + 1] = lowB.next(lowA.next(x))
      chunk[i * 4 + 2] = midD.next(midC.next(midB.next(midA.next(x))))
      chunk[i * 4 + 3] = highB.next(highA.next(x))
    }
    words.push(chunk.subarray(0, frames * 4))
  }
  return words.finish()
}
