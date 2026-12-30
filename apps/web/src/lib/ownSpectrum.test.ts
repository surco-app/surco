import { describe, expect, it } from 'vitest'
import { sampleRateOf, spectrogram } from './ownSpectrum'

const RATE = 44100

const flacHeader = (rate: number) => {
  const bytes = new Uint8Array(42)
  bytes.set([0x66, 0x4c, 0x61, 0x43])
  bytes.set([rate >> 12, (rate >> 4) & 0xff, (rate & 0xf) << 4], 18)
  return bytes
}

const wavHeader = (rate: number) => {
  const view = new DataView(new ArrayBuffer(80))
  const write = (at: number, text: string) =>
    [...text].forEach((char, i) => {
      view.setUint8(at + i, char.charCodeAt(0))
    })
  write(0, 'RIFF')
  write(8, 'WAVE')
  // A chunk of odd length before the format one, as some recorders write.
  write(12, 'LIST')
  view.setUint32(16, 3, true)
  write(24, 'fmt ')
  view.setUint32(28, 16, true)
  view.setUint32(36, rate, true)
  return new Uint8Array(view.buffer)
}

// The browser resamples to the rate it is asked for. Asked for the wrong one, it would draw a
// ceiling that is not in the file, or hide the one that is.
describe('the sample rate the file was written at', () => {
  it.each([44100, 48000, 96000, 192000])('is read from the header at %i Hz', (rate) => {
    expect(sampleRateOf(flacHeader(rate))).toBe(rate)
    expect(sampleRateOf(wavHeader(rate))).toBe(rate)
  })

  it('is unknown for anything else', () => {
    expect(sampleRateOf(new Uint8Array(64))).toBeNull()
    expect(sampleRateOf(new Uint8Array(3))).toBeNull()
  })
})

describe('the drawing', () => {
  it('goes dark above the frequency where the sound stops', async () => {
    const tones = Array.from({ length: 160 }, (_, i) => (i + 1) * 100)
    const samples = Float32Array.from({ length: RATE }, (_, i) =>
      tones.reduce((sum, hz) => sum + Math.sin((2 * Math.PI * hz * i) / RATE) / 160, 0),
    )
    const rows = 100
    const levels = await spectrogram([samples], 10, rows)
    // Row 0 is the top of the picture, half the sample rate.
    const rowOf = (hz: number) => Math.floor(rows * (1 - hz / (RATE / 2)))
    const middle = (row: number) => levels[row * 10 + 5]
    expect(middle(rowOf(18000))).toBe(0)
    expect(middle(rowOf(15000))).toBeGreaterThan(100)
    expect(middle(rowOf(1000))).toBeGreaterThan(100)
  })

  it('stays dark for silence and for a file shorter than one window', async () => {
    expect(Math.max(...(await spectrogram([new Float32Array(RATE)], 10, 20)))).toBe(0)
    expect(Math.max(...(await spectrogram([new Float32Array(10)], 10, 20)))).toBe(0)
  })

  it('hears the music that only one of the channels carries', async () => {
    const tone = Float32Array.from({ length: RATE }, (_, i) =>
      Math.sin((2 * Math.PI * 1000 * i) / RATE),
    )
    const levels = await spectrogram([new Float32Array(RATE), tone], 10, 20)
    expect(Math.max(...levels)).toBeGreaterThan(100)
  })
})
