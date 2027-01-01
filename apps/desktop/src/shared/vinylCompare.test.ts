import { describe, expect, it } from 'vitest'
import { compareCount, partOfLead, type TrackProfile } from './vinylCompare'

const LINES = [64, 32, 96, 32, 128, 52, 96, 64]
// Lows that come and go every line, then the tail that follows the last one.
const track = (tail: number[] = []): TrackProfile => ({
  bands: [0, 1, 1].map((steady) => [
    ...LINES.flatMap((beats, i) => Array<number>(beats).fill(!steady && i % 2 ? 0.0001 : 1)),
    ...tail,
  ]),
})
const counted = (line: number, by: number): number[] =>
  LINES.map((beats, i) => (i === line ? beats + by : beats))

describe('compareCount', () => {
  it('matches the count of the track', () => {
    expect(compareCount(LINES, track()).kind).toBe('match')
  })

  it.each([0, 3, 5, 7])('says what line %i lasts when it was miscounted by a stroke', (line) => {
    for (const by of [-16, 16])
      expect(compareCount(counted(line, by), track())).toMatchObject({
        kind: 'differs',
        beats: LINES,
      })
  })

  // Vicent skips a bar of breakdown before the first base. Laid on the first line it read 4⁺¹,
  // which is not what the record does.
  describe('with a bar the count skips before its first line', () => {
    const skipped: TrackProfile = {
      bands: track().bands.map((band, i) => [...Array<number>(4).fill(i ? 1 : 0.0001), ...band]),
    }

    it('says a line is missing before the first, which lasts what was counted', () => {
      expect(compareCount(LINES, skipped)).toMatchObject({
        kind: 'differs',
        beats: LINES,
        lead: 4,
      })
    })

    it('names it as the lines that sound like it', () => {
      const verdict = compareCount(LINES, skipped)
      const parts = LINES.map((_, i) => (i % 2 ? 'Baja' : 'Base'))
      expect(partOfLead(parts, verdict, skipped)).toBe('Baja')
    })

    it('matches once that line is counted', () => {
      expect(compareCount([4, ...LINES], skipped)).toMatchObject({ kind: 'match', lead: 0 })
    })
  })

  it('blames the last line, and no other, for music that goes on after the count', () => {
    expect(compareCount(counted(7, -32), track())).toMatchObject({ kind: 'differs', beats: LINES })
  })

  // Nobody can say on which beat a fade is over.
  it('leaves the last line alone when the record ends in a fade or in silence', () => {
    const fade = Array.from({ length: 48 }, (_, i) => 10 ** (-i / 16))
    expect(compareCount(LINES, track(fade)).kind).toBe('match')
    expect(compareCount(counted(7, 16), track(fade)).kind).toBe('match')
    expect(compareCount(LINES, track(Array<number>(40).fill(0))).kind).toBe('match')
  })

  it('takes another song for what it is', () => {
    expect(compareCount([...LINES].reverse(), track()).kind).toBe('other')
  })

  it('does not judge music that never changes, nor a count of a few lines', () => {
    const flat = { bands: [0, 1, 2].map(() => Array<number>(600).fill(1)) }
    expect(compareCount(LINES, flat).kind).toBe('unknown')
    expect(compareCount(LINES.slice(0, 3), track()).kind).toBe('unknown')
  })
})
