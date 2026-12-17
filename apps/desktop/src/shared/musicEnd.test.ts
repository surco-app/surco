import { describe, expect, it } from 'vitest'
import { endOfMusic } from './musicEnd'

// 64 beats of 500 ms, bars of 2 s; a wave of 12 s of sound and 4 s of silence, 150 words a second.
const GRID = Array.from({ length: 64 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 }))
const WORDS = Uint16Array.from([...Array(1800).fill(20 << 2), ...Array(600).fill(0)])

describe('endOfMusic', () => {
  it("takes the program's own reading of the end when it has one", () => {
    expect(endOfMusic({ soundToMs: 9000, musicEndMs: 8000 }, WORDS, GRID)).toEqual({
      soundToMs: 9000,
      musicEndMs: 8000,
    })
  })

  // Only rekordbox tells where the sound ends; for the other programs Surco's own wave does.
  it("reads the end from Surco's own wave when the program tells nothing", () => {
    expect(endOfMusic({}, WORDS, GRID)).toEqual({ soundToMs: 12000, musicEndMs: 12000 })
  })

  it('tells nothing without the wave', () => {
    expect(endOfMusic({}, null, GRID)).toEqual({})
  })
})
