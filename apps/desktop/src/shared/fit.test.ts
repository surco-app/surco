import { describe, expect, it } from 'vitest'
import { fitScore, type FitWeights } from './fit'

describe('fitScore', () => {
  it('reads 100 when every part is perfect and 0 when every part is the worst', () => {
    expect(fitScore({ complementary: true, keyFits: true, tempoShift: 0, sound: 1 })).toBe(100)
    expect(fitScore({ complementary: false, keyFits: false, tempoShift: 6, sound: 0 })).toBe(0)
  })

  it('lowers the tempo part in a straight line up to the limit and clamps beyond it', () => {
    expect(fitScore({ tempoShift: 3 })).toBe(50)
    expect(fitScore({ tempoShift: -3 })).toBe(50)
    expect(fitScore({ tempoShift: -9 })).toBe(0)
  })

  it('leaves out a missing part and rescales the rest so a track without a key is not punished', () => {
    expect(fitScore({ keyFits: true, tempoShift: 0 })).toBe(100)
    expect(fitScore({ keyFits: false, tempoShift: 0 })).toBe(Math.round((100 * 0.25) / 0.45))
  })

  it('has no score when nothing can be compared, even for a track already played', () => {
    expect(fitScore({})).toBeNull()
    expect(fitScore({ history: 'played' })).toBeNull()
  })

  it('gives 100 to a track saved with the one on the deck whatever the parts say', () => {
    expect(fitScore({ history: 'saved', keyFits: false, tempoShift: 6 })).toBe(100)
    expect(fitScore({ history: 'saved' })).toBe(100)
  })

  it('lifts a track already played with it halfway to 100', () => {
    expect(fitScore({ history: 'played', tempoShift: 3.6 })).toBe(70)
  })

  it('counts a tempo shift that is not a number as missing instead of returning NaN', () => {
    expect(fitScore({ tempoShift: Number.NaN })).toBeNull()
    expect(fitScore({ keyFits: true, tempoShift: Number.NaN })).toBe(100)
  })

  it('weighs the parts with the weights it is given so they can be tuned without touching the rule', () => {
    const onlyKey: FitWeights = { type: 0, key: 1, tempo: 0, sound: 0 }
    expect(fitScore({ keyFits: true, tempoShift: 6, complementary: false }, onlyKey)).toBe(100)
    expect(fitScore({ keyFits: false, tempoShift: 0, complementary: true }, onlyKey)).toBe(0)
  })
})
