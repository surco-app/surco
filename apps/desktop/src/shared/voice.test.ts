import { describe, expect, it } from 'vitest'
import fingerprints from './fixtures/voiceFingerprints.json'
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

  // Fingerprints of two tracks from the hand-sorted folders the probe was trained on: new weights,
  // or a fingerprint computed another way, must still tell them apart.
  it('tells a sung track from an instrumental by their stored fingerprints', () => {
    expect(isVocal(Float32Array.from(fingerprints.sung))).toBe(true)
    expect(isVocal(Float32Array.from(fingerprints.instrumental))).toBe(false)
  })

  it('weighs each of the 1024 YAMNet dimensions', () => {
    expect(VOICE_WEIGHTS).toHaveLength(1024)
  })
})
