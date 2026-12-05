import { describe, expect, it } from 'vitest'
import { keysFit } from './mixable'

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
