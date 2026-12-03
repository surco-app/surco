import { describe, expect, it } from 'vitest'
import { keysFit, tempoNear } from './mixable'

describe('keysFit', () => {
  it('accepts the same key and its neighbours on the wheel so the list only offers tracks that blend harmonically', () => {
    expect(keysFit('C#', 'F#')).toBe(true)
    expect(keysFit('8A', '8B')).toBe(true)
    expect(keysFit('8A', '8A')).toBe(true)
  })

  it('rejects keys that clash, whatever notation each program wrote', () => {
    expect(keysFit('C#', 'C#m')).toBe(false)
    expect(keysFit('8A', '3B')).toBe(false)
  })

  it('rejects a track whose key is missing or unreadable instead of promising a mix it cannot check', () => {
    expect(keysFit(undefined, '8A')).toBe(false)
    expect(keysFit('8A', undefined)).toBe(false)
    expect(keysFit('nonsense', '8A')).toBe(false)
  })
})

describe('tempoNear', () => {
  it('accepts tempos within six percent of the seed, the range a pitch fader covers', () => {
    expect(tempoNear(150, 142.7)).toBe(true)
    expect(tempoNear(142.7, 142.7)).toBe(true)
  })

  it('rejects tempos further than six percent from the seed', () => {
    expect(tempoNear(134, 142.7)).toBe(false)
  })

  it('rejects a missing, zero, negative or non finite tempo', () => {
    expect(tempoNear(undefined, 120)).toBe(false)
    expect(tempoNear(120, undefined)).toBe(false)
    expect(tempoNear(0, 120)).toBe(false)
    expect(tempoNear(120, 0)).toBe(false)
    expect(tempoNear(-120, 120)).toBe(false)
    expect(tempoNear(Number.NaN, 120)).toBe(false)
    expect(tempoNear(Number.POSITIVE_INFINITY, 120)).toBe(false)
  })
})
