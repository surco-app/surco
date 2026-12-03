import { describe, expect, it } from 'vitest'
import { hasDjCues } from './djCues'

const grid = [{ ms: 120 }, { ms: 600 }]

describe('hasDjCues', () => {
  it('an analysed rekordbox track with only its automatic first-beat CALL is not marked by the DJ', () => {
    expect(hasDjCues([{ ms: 140, kind: 0 }], grid)).toBe(false)
  })

  it('a CALL elsewhere counts', () => {
    expect(hasDjCues([{ ms: 9000, kind: 0 }], grid)).toBe(true)
  })

  it('a lone hot cue counts', () => {
    expect(hasDjCues([{ ms: 120, kind: 1 }], grid)).toBe(true)
  })

  it('a CALL at the first beat next to other cues counts, since the automatic one is never alone then', () => {
    expect(
      hasDjCues(
        [
          { ms: 120, kind: 0 },
          { ms: 9000, kind: 1 },
        ],
        grid,
      ),
    ).toBe(true)
  })

  it('loops do not count', () => {
    expect(hasDjCues([{ ms: 9000, kind: 0, loop: true }], grid)).toBe(false)
  })

  it('a CALL with no grid to compare against counts', () => {
    expect(hasDjCues([{ ms: 120, kind: 0 }], [])).toBe(true)
  })

  it('a track with no cues has none of the DJ', () => {
    expect(hasDjCues([], grid)).toBe(false)
  })
})
