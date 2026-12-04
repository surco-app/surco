import { describe, expect, it } from 'vitest'
import { isVocal, VOICE_WEIGHTS } from './voice'

describe('isVocal', () => {
  // A track the probe reads nothing from is taken for an instrumental: the reorder then puts
  // sung tracks first, which for a base is what the DJ wants anyway.
  it('reads a silent fingerprint as an instrumental', () => {
    expect(isVocal(new Float32Array(1024))).toBe(false)
  })

  it('reads a fingerprint leaning along the voice direction as sung', () => {
    expect(isVocal(Float32Array.from(VOICE_WEIGHTS))).toBe(true)
  })

  it('reads one leaning away from it as an instrumental', () => {
    expect(isVocal(Float32Array.from(VOICE_WEIGHTS, (w) => -w))).toBe(false)
  })

  it('weighs each of the 1024 YAMNet dimensions', () => {
    expect(VOICE_WEIGHTS).toHaveLength(1024)
  })
})
