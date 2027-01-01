import { describe, expect, it } from 'vitest'
import { compareCount } from '../shared/vinylCompare'
import { trackProfile } from './vinylProfile'

const RATE = 11025
const BPM = 128

// A kick all along, with a bass that comes and goes: what a DJ hears as base and breakdown.
function record(parts: { beats: number; bass: boolean }[], silenceSec = 0): Float32Array {
  const beat = (60 / BPM) * RATE
  const total = parts.reduce((sum, p) => sum + p.beats, 0)
  const lead = Math.round(silenceSec * RATE)
  const pcm = new Float32Array(lead + Math.ceil(total * beat))
  let n = 0
  for (const part of parts)
    for (let i = 0; i < part.beats; i++, n++) {
      const from = lead + Math.round(n * beat)
      for (let k = 0; k < beat && from + k < pcm.length; k++) {
        const t = k / RATE
        const kick = 0.5 * Math.exp(-t * 30) * Math.sin(2 * Math.PI * 60 * t)
        const hat = 0.1 * Math.exp(-t * 200) * Math.sin(2 * Math.PI * 4000 * t)
        pcm[from + k] = kick + hat + (part.bass ? 0.4 * Math.sin(2 * Math.PI * 80 * t) : 0)
      }
    }
  return pcm
}

const PARTS = [64, 32, 96, 32, 128, 52, 96, 64].map((beats, i) => ({ beats, bass: i % 2 === 0 }))
const COUNT = PARTS.map((p) => p.beats)

describe('a count against the track it was made from', () => {
  it('is right, with silence before the music or without it', () => {
    for (const silence of [0, 3.1]) {
      const profile = trackProfile(record(PARTS, silence), RATE)
      expect(profile && compareCount(COUNT, profile).kind).toBe('match')
    }
  })

  it('has the line that was miscounted put right', () => {
    const profile = trackProfile(record(PARTS), RATE)
    const wrong = COUNT.map((beats, i) => (i === 4 ? beats - 16 : beats))
    expect(profile && compareCount(wrong, profile)).toMatchObject({ kind: 'differs', beats: COUNT })
  })

  it('has nothing to say of audio with no beat', () => {
    expect(trackProfile(new Float32Array(RATE * 60), RATE)).toBeNull()
  })
})
