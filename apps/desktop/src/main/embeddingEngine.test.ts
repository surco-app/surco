import { describe, expect, it } from 'vitest'
import { meanRows, windowsOf } from './embeddingEngine'

const WINDOW = 32000

describe('windowsOf', () => {
  it('cuts 32 windows of two seconds so a long track is sampled end to end, not just its opening', () => {
    const pcm = Float32Array.from({ length: 200000 }, (_, i) => i)
    const out = windowsOf(pcm)
    expect(out.length).toBe(32 * WINDOW)
  })

  it('starts the first window at the first sample and ends the last one at the last sample', () => {
    const pcm = Float32Array.from({ length: 200000 }, (_, i) => i)
    const out = windowsOf(pcm)
    expect(out[0]).toBe(0)
    expect(out[out.length - 1]).toBe(199999)
  })

  it('spreads the window starts with the rounded linear formula so two builds embed the same audio', () => {
    const len = 200000
    const pcm = Float32Array.from({ length: len }, (_, i) => i)
    const out = windowsOf(pcm)
    for (const i of [1, 7, 16, 30]) {
      expect(out[i * WINDOW]).toBe(Math.round((i * (len - WINDOW)) / 31))
    }
  })

  it('pads a track shorter than two seconds with zeros into one window so short samples still get a vector', () => {
    const pcm = new Float32Array(16000).fill(0.5)
    const out = windowsOf(pcm)
    expect(out.length).toBe(WINDOW)
    expect(out[15999]).toBe(0.5)
    expect(out[16000]).toBe(0)
    expect(out[WINDOW - 1]).toBe(0)
  })
})

describe('meanRows', () => {
  it('averages the model frames into one vector so every track has the same size whatever its length', () => {
    const data = Float32Array.from([1, 2, 3, 4, 5, 6])
    expect(Array.from(meanRows(data, 3, 2))).toEqual([3, 4])
  })
})
