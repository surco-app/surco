import { describe, expect, it } from 'vitest'
import { firstSounding, pairsOf, preferredInput, type RecorderInput } from './recorder'

const input = (id: string, channels: number, name = id): RecorderInput => ({
  id,
  name,
  channels,
  rate: 48_000,
  rates: [48_000],
  default: false,
})

describe('pairsOf', () => {
  it('names the pairs of a mixer as its channels are numbered', () => {
    expect(pairsOf(12)).toEqual(['1/2', '3/4', '5/6', '7/8', '9/10', '11/12'])
  })

  // surco-rec records an odd last channel on both sides, so it can be chosen like any pair.
  it('leaves an odd last channel on its own', () => {
    expect(pairsOf(1)).toEqual(['1'])
    expect(pairsOf(3)).toEqual(['1/2', '3'])
  })
})

describe('firstSounding', () => {
  // A DJM-V10 sends the same mix, sample by sample, on several pairs.
  it('takes the first of the pairs that bring the same', () => {
    expect(firstSounding([0.2, 0.2, 0, 0, 0, 0.2])).toBe(0)
  })

  it('takes the loudest when they differ', () => {
    expect(firstSounding([0.01, 0, 0.6, 0.6])).toBe(2)
  })

  it('stays on the first pair in silence', () => {
    expect(firstSounding([0, 0, 0])).toBe(0)
    expect(firstSounding([])).toBe(0)
  })
})

describe('preferredInput', () => {
  // Two inputs can share a name, as the two of a webcam do, so only the id tells them apart.
  it('takes the input used last by its id', () => {
    const inputs = [input('a', 1, 'Webcam'), input('b', 1, 'Webcam'), input('mixer', 12)]
    expect(preferredInput(inputs, 'b')?.id).toBe('b')
  })

  it('takes the one with most channels when the saved one is not connected', () => {
    const inputs = [input('mic', 1), input('mixer', 12), input('card', 2)]
    expect(preferredInput(inputs, 'gone')?.id).toBe('mixer')
    expect(preferredInput(inputs)?.id).toBe('mixer')
  })

  it('has none to take when nothing is connected', () => {
    expect(preferredInput([], 'mixer')).toBeNull()
  })
})
