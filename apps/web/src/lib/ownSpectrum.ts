import { fft } from '../../../desktop/src/main/fft'

const WINDOW = 2048
// Averaged per column, so one hit of a drum does not stand for a whole second.
const FRAMES = 4
// The range that shows both a loud bass and the faint top of a real master. What a lossy codec
// removed falls below it.
const FLOOR_DB = -110
const TOP_DB = -30

const text = (bytes: Uint8Array, at: number) => String.fromCharCode(...bytes.subarray(at, at + 4))

// decodeAudioData resamples to its context and never says what the file had, so the rate comes
// from the header.
export function sampleRateOf(bytes: Uint8Array): number | null {
  if (text(bytes, 0) === 'fLaC' && bytes.length > 20)
    return (bytes[18] << 12) | (bytes[19] << 4) | (bytes[20] >> 4) || null
  if (text(bytes, 0) !== 'RIFF' || text(bytes, 8) !== 'WAVE') return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let at = 12; at + 16 <= bytes.length; ) {
    if (text(bytes, at) === 'fmt ') return view.getUint32(at + 12, true) || null
    const size = view.getUint32(at + 4, true)
    at += 8 + size + (size % 2)
  }
  return null
}

// One level from 0 to 255 per cell, row by row from half the sample rate down to 0 Hz. The power
// of the channels is added, since mixing them first could cancel what they share.
export async function spectrogram(channels: Float32Array[], columns: number, rows: number) {
  const levels = new Uint8ClampedArray(columns * rows)
  const bins = WINDOW / 2
  const re = new Float64Array(WINDOW)
  const im = new Float64Array(WINDOW)
  const last = channels[0].length - WINDOW
  if (last < 0) return levels
  for (let x = 0; x < columns; x++) {
    // Lets the page answer while it works through a long track.
    if (x % 40 === 0) await new Promise((done) => setTimeout(done))
    const power = new Float64Array(bins)
    for (let frame = 0; frame < FRAMES; frame++) {
      const start = Math.floor((last * (x + frame / FRAMES)) / columns)
      for (const samples of channels) {
        for (let i = 0; i < WINDOW; i++) {
          re[i] = samples[start + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (WINDOW - 1)))
          im[i] = 0
        }
        fft(re, im)
        for (let bin = 0; bin < bins; bin++)
          power[bin] += (re[bin] ** 2 + im[bin] ** 2) / FRAMES / channels.length
      }
    }
    for (let y = 0; y < rows; y++) {
      const from = Math.floor(((rows - 1 - y) * bins) / rows)
      const to = Math.max(from + 1, Math.floor(((rows - y) * bins) / rows))
      let peak = 0
      for (let bin = from; bin < to; bin++) peak = Math.max(peak, power[bin])
      // A full-scale tone through this window peaks at a quarter of its length.
      const db = 10 * Math.log10(peak / (WINDOW / 4) ** 2 + 1e-20)
      levels[y * columns + x] = (255 * (db - FLOOR_DB)) / (TOP_DB - FLOOR_DB)
    }
  }
  return levels
}
