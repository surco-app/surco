import { describe, expect, it } from 'vitest'
import {
  beatsOf,
  blockLabel,
  type CountState,
  countReducer,
  EMPTY_COUNT,
  keyNameOf,
  normalizeVinylBlock,
  normalizeVinylParts,
  normalizeVinylRows,
  offBar,
  tempoOf,
} from './vinylCount'

const BEAT = 60000 / 128

describe('tempoOf', () => {
  it('reads the tempo of a run of taps a hand leaves uneven', () => {
    const late = [12, -9, 20, -15, 4, -22, 18, 0, -7, 11, -19, 6, 15, -3, -12, 9]
    const bpm = tempoOf(late.map((off, i) => i * BEAT + off))
    expect(Math.abs((bpm ?? 0) - 128)).toBeLessThan(0.5)
  })

  // Counted as one beat, a tap the hand skips would stretch every part that follows.
  it('keeps the tempo when a beat in the middle goes without its tap', () => {
    const taps = Array.from({ length: 17 }, (_, i) => i * BEAT).filter((_, i) => i !== 8)
    expect(tempoOf(taps)).toBeCloseTo(128, 5)
  })

  it('leaves out a key that bounced', () => {
    const taps = Array.from({ length: 16 }, (_, i) => i * BEAT)
    taps.splice(6, 0, 5 * BEAT + 40)
    expect(tempoOf(taps)).toBeCloseTo(128, 1)
  })

  it('says nothing before eight taps', () => {
    expect(tempoOf(Array.from({ length: 7 }, (_, i) => i * BEAT))).toBeNull()
  })
})

describe('blockLabel', () => {
  it('writes the bars left over as the DJ does by hand', () => {
    expect([192, 84, 72, 76, 4].map((b) => blockLabel(b, 16))).toEqual([
      '12',
      '5⁺¹',
      '4⁺²',
      '4⁺³',
      '0⁺¹',
    ])
  })

  it('writes phrases of 32 as the comment already does', () => {
    expect([192, 84, 40].map((b) => blockLabel(b, 32))).toEqual(['6', '3 (-12)', '1 (8)'])
  })

  it('counts bars when a block is one bar', () => {
    expect(blockLabel(84, 4)).toBe('21')
  })
})

describe('beatsOf', () => {
  const row = (beats: number) => ({ part: 'Base', ms: beats * BEAT, beats: null })

  it('rounds a change pressed early or late to its bar', () => {
    expect([190.6, 193.4].map((b) => beatsOf(row(b), 128))).toEqual([192, 192])
  })

  it('never leaves a part with no length', () => {
    expect(beatsOf(row(0.5), 128)).toBe(4)
  })

  it('knows nothing of a part without a tempo', () => {
    expect(beatsOf(row(192), null)).toBeNull()
  })

  it('keeps a length put by hand whatever the tempo', () => {
    expect(beatsOf({ part: 'Base', ms: 1000, beats: 64 }, 90)).toBe(64)
  })

  it('tells how far from the bar a change was pressed', () => {
    expect(offBar(row(190), 128)).toBeCloseTo(2, 5)
    expect(offBar({ part: 'Base', ms: 190 * BEAT, beats: 192 }, 128)).toBe(0)
  })
})

describe('countReducer', () => {
  const run = (...actions: Parameters<typeof countReducer>[1][]): CountState =>
    actions.reduce(countReducer, EMPTY_COUNT)
  const mark = (part: string, beat: number) => ({ type: 'mark', part, at: beat * BEAT }) as const
  const taps = (from: number, count: number) =>
    Array.from({ length: count }, (_, i) => ({ type: 'tap', at: (from + i) * BEAT }) as const)
  const lengths = (s: CountState) => s.rows.map((r) => [r.part, beatsOf(r, s.bpm)])

  it('counts a record whose tempo is tapped once it is already playing', () => {
    const s = run(mark('Base', 0), mark('Baja', 64), ...taps(70, 16), mark('Rollo', 128), {
      type: 'end',
      at: 212 * BEAT,
    })
    expect(lengths(s)).toEqual([
      ['Base', 64],
      ['Baja', 64],
      ['Rollo', 84],
    ])
    expect(s.live).toBeNull()
  })

  it('opens a row of its own when the same part is pressed again', () => {
    const s = run(mark('Rollo', 0), mark('Rollo', 128), { type: 'end', at: 256 * BEAT })
    expect(s.rows).toHaveLength(2)
  })

  it('gives the time of an undone change back to the part before it', () => {
    const s = run(
      ...taps(0, 16),
      mark('Base', 16),
      mark('Baja', 50),
      { type: 'undo' },
      { type: 'end', at: 208 * BEAT },
    )
    expect(lengths(s)).toEqual([['Base', 192]])
  })

  it('goes back to the start when the first part is undone', () => {
    expect(run(mark('Base', 0), { type: 'undo' }).live).toBeNull()
  })

  // A B pressed by habit after the record ends would otherwise wipe the whole count.
  it('does not start over a finished count', () => {
    const done = run(mark('Base', 0), { type: 'end', at: 64 * BEAT })
    expect(countReducer(done, mark('Baja', 80))).toBe(done)
    expect(countReducer(done, { type: 'tap', at: 80 * BEAT })).toBe(done)
  })

  it('keeps the tempo of the longest run, and a pause starts another', () => {
    const slow = Array.from(
      { length: 9 },
      (_, i) => ({ type: 'tap', at: 60000 + i * 600 }) as const,
    )
    const s = run(mark('Base', 0), ...taps(1, 24), ...slow)
    expect(s.bpm).toBeCloseTo(128, 5)
    expect(s.taps).toHaveLength(9)
  })

  it('takes new taps over a tempo that was typed', () => {
    const s = run(mark('Base', 0), { type: 'bpm', bpm: 100 }, ...taps(1, 8))
    expect(s.bpm).toBeCloseTo(128, 5)
  })

  it('corrects a row by whole bars and by part', () => {
    const s = run(
      ...taps(0, 16),
      mark('Base', 16),
      { type: 'end', at: 80 * BEAT },
      { type: 'step', index: 0, bars: 1 },
      { type: 'part', index: 0, part: 'Rollo' },
    )
    expect(lengths(s)).toEqual([['Rollo', 68]])
    expect(countReducer(s, { type: 'remove', index: 0 }).rows).toEqual([])
  })
})

describe('the way a DJ counts, as it is kept', () => {
  it('names arrows by their drawing and letters in capitals', () => {
    expect(['ArrowDown', 'b', '4'].map(keyNameOf)).toEqual(['↓', 'B', '4'])
    expect(['Enter', ' ', 'Backspace', 'Shift'].map(keyNameOf)).toEqual([null, null, null, null])
  })

  it('drops what a settings file cannot mean', () => {
    expect(
      normalizeVinylParts([
        { key: 'B', name: ' Base ' },
        { key: 'B', name: 'Twice' },
        { key: 'x!', name: 'Bad key' },
        { key: 'R', name: '' },
        null,
        { key: '↓', name: 'Baja' },
      ]),
    ).toEqual([
      { key: 'B', name: 'Base' },
      { key: '↓', name: 'Baja' },
    ])
    expect(normalizeVinylParts([])).toBeUndefined()
    expect(normalizeVinylParts('x')).toBeUndefined()
  })

  it('takes only the blocks the window offers', () => {
    expect([4, 16, 32, 8, '16'].map(normalizeVinylBlock)).toEqual([4, 16, 32, undefined, undefined])
  })

  it('keeps the rows of the last count that can be read', () => {
    const good = { part: 'Base', ms: null, beats: 64 }
    expect(normalizeVinylRows([good, { part: 'Baja', ms: null, beats: null }, 3])).toEqual([good])
    expect(normalizeVinylRows(undefined)).toBeUndefined()
  })
})
