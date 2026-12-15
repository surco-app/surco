import { createCueWaveWords } from '../../main/cueWaveWords'

const LOW_EDGE = 150
const HIGH_EDGE = 400
const Q = Math.SQRT1_2
// swresample upmixes mono to stereo at -3 dB per side, and the graph's pan then averages the two.
const MONO_UPMIX_GAIN = Math.SQRT1_2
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

class Stage {
  private readonly b0: number
  private readonly b1: number
  private readonly b2: number
  private readonly a1: number
  private readonly a2: number
  private x1 = 0
  private x2 = 0
  private y1 = 0
  private y2 = 0
  constructor(c: Biquad) {
    this.b0 = c.b0
    this.b1 = c.b1
    this.b2 = c.b2
    this.a1 = c.a1
    this.a2 = c.a2
  }
  next(x: number): number {
    const y =
      this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2
    this.x2 = this.x1
    this.x1 = x
    this.y2 = this.y1
    this.y1 = y
    return y
  }
}

// The bench cannot launch ffmpeg for every synthetic track, so this twins the BANDS graph of
// cueWaveWords.ts; the parity test in bandWords.test.ts runs both on the same track.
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
      const x = pcm[from + i] * MONO_UPMIX_GAIN
      chunk[i * 4] = x
      chunk[i * 4 + 1] = lowB.next(lowA.next(x))
      chunk[i * 4 + 2] = midD.next(midC.next(midB.next(midA.next(x))))
      chunk[i * 4 + 3] = highB.next(highA.next(x))
    }
    words.push(chunk.subarray(0, frames * 4))
  }
  return words.finish()
}
