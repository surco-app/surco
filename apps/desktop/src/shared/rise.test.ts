import { describe, expect, it } from 'vitest'
import { LONG_RISE_BARS, riseBars, riseFit } from './rise'

const WORDS_PER_SECOND = 150

const word = (low: number, height: number): number =>
  (low << 13) | (3 << 10) | (3 << 7) | (height << 2)

function wordsOf(bars: { h: number; low: number }[], bpm: number): Uint16Array {
  const perBar = (WORDS_PER_SECOND * 4 * 60) / bpm
  const out = new Uint16Array(Math.floor(perBar * bars.length))
  for (let i = 0; i < out.length; i++) {
    const bar = bars[Math.min(bars.length - 1, Math.floor(i / perBar))]
    out[i] = word(bar.low, bar.h)
  }
  return out
}

const full = (count: number) => Array.from({ length: count }, () => ({ h: 28, low: 6 }))

const breakOf = (heights: number[]) => heights.map((h) => ({ h, low: 1 }))

const ramp = (from: number, to: number, count: number) =>
  Array.from({ length: count }, (_, i) => Math.round(from + ((to - from) * i) / (count - 1)))

describe('riseBars', () => {
  it('measures a straight climb out of a break as a rise as long as the climb', () => {
    const bars = [...full(40), ...breakOf(ramp(4, 28, 32)), ...full(40)]
    const rise = riseBars(wordsOf(bars, 140), 140)
    expect(rise).toBeGreaterThanOrEqual(28)
    expect(rise).toBeLessThanOrEqual(32)
  })

  it('does not take a jump to full height and a plateau for a rise', () => {
    const heights = [...Array(31).fill(5), 23]
    const bars = [...full(40), ...breakOf(heights), ...full(40)]
    expect(riseBars(wordsOf(bars, 140), 140)).toBe(0)
  })

  it('finds no rise in a track that never drops its bass', () => {
    expect(riseBars(wordsOf(full(112), 140), 140)).toBe(0)
  })

  it('finds no rise in a climb that never reaches the track full height', () => {
    const bars = [...full(40), ...breakOf(ramp(4, 14, 32)), ...full(40)]
    expect(riseBars(wordsOf(bars, 140), 140)).toBe(0)
  })

  it('does not take a ramp with one big step in it for a rise', () => {
    const heights = [...Array(16).fill(4), ...Array(16).fill(28)]
    const bars = [...full(40), ...breakOf(heights), ...full(40)]
    expect(riseBars(wordsOf(bars, 140), 140)).toBe(0)
  })

  it('does not take a ramp that sags back on the way for a rise', () => {
    const up = ramp(4, 28, 32)
    const heights = up.map((h, i) =>
      i >= 24 && i < 28 ? h - 3 * (i - 23) : i >= 28 && i < 32 ? h - 3 * (32 - i) : h,
    )
    const bars = [...full(40), ...breakOf(heights), ...full(40)]
    expect(riseBars(wordsOf(bars, 140), 140)).toBe(0)
  })

  it('finds no rise when the bass does not come back after the break', () => {
    const after = Array.from({ length: 40 }, () => ({ h: 28, low: 4.5 }))
    const bars = [...full(40), ...breakOf(ramp(4, 28, 32)), ...after]
    expect(riseBars(wordsOf(bars, 140), 140)).toBe(0)
  })

  it('finds no rise in a break shorter than eight bars', () => {
    const bars = [...full(40), ...breakOf(ramp(4, 28, 7)), ...full(40)]
    expect(riseBars(wordsOf(bars, 140), 140)).toBe(0)
  })

  it('measures nothing when a bar would be shorter than one word', () => {
    const bars = [...full(40), ...breakOf(ramp(4, 28, 32)), ...full(40)]
    expect(riseBars(wordsOf(bars, 140), 1e9)).toBe(0)
  })

  it('measures nothing without a tempo', () => {
    const bars = [...full(40), ...breakOf(ramp(4, 28, 32)), ...full(40)]
    const words = wordsOf(bars, 140)
    expect(riseBars(words, 0)).toBe(0)
    expect(riseBars(words, Number.NaN)).toBe(0)
  })
})

describe('riseFit', () => {
  it('has no rise part when the reference does not climb long enough to ask for one', () => {
    expect(riseFit(10, 30)).toBeUndefined()
    expect(riseFit(null, 30)).toBeUndefined()
    expect(riseFit(undefined, 30)).toBeUndefined()
  })

  it('leaves the part unmeasured when the candidate has no reading yet', () => {
    expect(riseFit(30, undefined)).toBeNull()
    expect(riseFit(30, null)).toBeNull()
  })

  it('scores a candidate without a long rise at nothing', () => {
    expect(riseFit(30, 0)).toBe(0)
    expect(riseFit(30, LONG_RISE_BARS - 1)).toBe(0)
  })

  it('scores how close the two rises are', () => {
    expect(riseFit(30, 60)).toBe(0.5)
    expect(riseFit(60, 30)).toBe(0.5)
    expect(riseFit(30, 30)).toBe(1)
  })
})
