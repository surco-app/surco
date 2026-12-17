import { describe, expect, it } from 'vitest'
import { type FitParts, type FitWeights, fitScore } from './fit'

describe('fitScore', () => {
  it('reads 100 when every part is perfect and 0 when every part is the worst', () => {
    expect(fitScore({ complementary: true, keyFits: true, tempoShift: 0, sound: 1 })).toBe(100)
    expect(fitScore({ complementary: false, keyFits: false, tempoShift: 6, sound: 0 })).toBe(0)
  })

  it('lowers the tempo part in a straight line up to the limit and clamps beyond it', () => {
    expect(fitScore({ tempoShift: 3 })).toBe(50)
    expect(fitScore({ tempoShift: -3 })).toBe(50)
    expect(fitScore({ tempoShift: -9 })).toBe(38)
  })

  it('counts a part that cannot be judged as neutral, halfway, so an unknown beats a clash but never a good fit', () => {
    expect(fitScore({ keyFits: true, tempoShift: 0 })).toBe(73)
    expect(fitScore({ keyFits: false, tempoShift: 0 })).toBe(53)
    expect(fitScore({ tempoShift: 0 })).toBeGreaterThan(
      fitScore({ keyFits: false, tempoShift: 0 }) as number,
    )
  })

  it('never ranks a track with parts missing above one whose parts are all good', () => {
    const unanalysed = fitScore({ keyFits: true, tempoShift: 0 }) as number
    const judged = fitScore({
      complementary: true,
      keyFits: true,
      tempoShift: 0,
      sound: 0.9,
    }) as number
    expect(unanalysed).toBeLessThan(judged)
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
    expect(fitScore({ history: 'played', tempoShift: 3.6 })).toBe(74)
  })

  it('counts a tempo shift that is not a number as missing instead of returning NaN', () => {
    expect(fitScore({ tempoShift: Number.NaN })).toBeNull()
    expect(fitScore({ keyFits: true, tempoShift: Number.NaN })).toBe(60)
  })

  it('weighs the parts with the weights it is given so they can be tuned without touching the rule', () => {
    const onlyKey: FitWeights = { type: 0, key: 1, tempo: 0, sound: 0, rise: 0 }
    expect(fitScore({ keyFits: true, tempoShift: 6, complementary: false }, onlyKey)).toBe(100)
    expect(fitScore({ keyFits: false, tempoShift: 0, complementary: true }, onlyKey)).toBe(0)
  })

  it('scores exactly as before when the track on the deck has no long rise', () => {
    const cases: { parts: FitParts; expected: number }[] = [
      { parts: { complementary: true, keyFits: true, tempoShift: 0, sound: 1 }, expected: 100 },
      { parts: { keyFits: true, tempoShift: 0 }, expected: 73 },
      { parts: { tempoShift: 3 }, expected: 50 },
      { parts: { complementary: true, tempoShift: 6 }, expected: 60 },
      { parts: { sound: 0 }, expected: 45 },
    ]
    for (const { parts, expected } of cases) {
      expect(fitScore({ ...parts, rise: undefined })).toBe(expected)
      expect(fitScore(parts)).toBe(expected)
    }
  })

  it('ranks a candidate with a like rise above one without when the deck track has a long rise', () => {
    const parts = { complementary: true, keyFits: true, tempoShift: 0, sound: 0.5 }
    expect(fitScore({ ...parts, rise: 1 }) as number).toBeGreaterThan(
      fitScore({ ...parts, rise: 0 }) as number,
    )
  })

  it('counts a candidate whose rise could not be read as neutral', () => {
    const parts = { complementary: true, keyFits: true, tempoShift: 0, sound: 0.5 }
    const unknown = fitScore({ ...parts, rise: null }) as number
    expect(unknown).toBeGreaterThan(fitScore({ ...parts, rise: 0 }) as number)
    expect(unknown).toBeLessThan(fitScore({ ...parts, rise: 1 }) as number)
  })

  it('scores a candidate whose only judged part is the rise but not one whose rise is unknown', () => {
    expect(fitScore({ rise: 1 })).toBe(60)
    expect(fitScore({ rise: null })).toBeNull()
  })
})
