import { describe, expect, it } from 'vitest'
import { endOfMusic } from './musicEnd'

// 64 beats of 500 ms, bars of 2 s; a wave of 12 s of sound and 4 s of silence, 150 words a second.
const GRID = Array.from({ length: 64 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 }))
const WORDS = Uint16Array.from([...Array(1800).fill(20 << 2), ...Array(600).fill(0)])
// The same beats as rekordbox stored them, with the 1 on the third beat of each bar.
const ON_BEAT_3 = GRID.map((b, i) => ({ ...b, beat: ((i + 2) % 4) + 1 }))

describe('endOfMusic', () => {
  it("keeps the program's own reading of where the sound ends", () => {
    expect(endOfMusic({ soundToMs: 9000 }, WORDS, GRID, false).soundToMs).toBe(9000)
  })

  // rekordbox measured its end on the bars it stored; once the 1 is put right in the draft, the
  // way out must count from a bar line of the bars the cues are placed on.
  it('measures where the music ends on the grid it is given, not on the one rekordbox stored', () => {
    const read = { soundToMs: 12000, musicEndMs: 11000 }
    expect(endOfMusic(read, WORDS, GRID, false)).toEqual({
      soundToMs: 12000,
      musicEndMs: 12000,
    })
    // On the bars rekordbox stored, the music stops half way through a bar: no end to count from.
    expect(endOfMusic({ soundToMs: 12000 }, WORDS, ON_BEAT_3, false).musicEndMs).toBeUndefined()
  })

  // Only rekordbox tells where the sound ends; for the other programs Surco's own wave does.
  it("reads the end from Surco's own wave when the program tells nothing", () => {
    expect(endOfMusic({}, WORDS, GRID, false)).toEqual({ soundToMs: 12000, musicEndMs: 12000 })
  })

  // Bars Surco only guessed may start on the wrong beat, and a way out counted from them would
  // land off the phrase; in doubt there is none.
  it('tells no end of the music on bars that are only guessed', () => {
    expect(endOfMusic({}, WORDS, GRID, true)).toEqual({ soundToMs: 12000 })
  })

  it('tells nothing of the music without the wave', () => {
    const read = { soundToMs: 12000, musicEndMs: 12000 }
    expect(endOfMusic(read, null, GRID, false)).toEqual({
      soundToMs: 12000,
    })
  })
})
