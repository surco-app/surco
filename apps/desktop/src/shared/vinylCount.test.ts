import { describe, expect, it } from 'vitest'
import {
  blockLabel,
  type CountAction,
  type CountState,
  countReducer,
  EMPTY_COUNT,
  keyNameOf,
  normalizeVinylBlock,
  normalizeVinylParts,
  normalizeVinylRows,
  parseBlocks,
  typedBlocks,
} from './vinylCount'

describe('blockLabel', () => {
  it('writes the bars left over as the DJ does by hand', () => {
    expect([192, 84, 72, 76, 4].map((b) => blockLabel(b, 16))).toEqual([
      '12',
      '5⁺¹',
      '4⁺²',
      '4⁺³',
      '⁺¹',
    ])
  })

  // In brackets, as the comment of a track writes its phrases, Vicent could not read them. He
  // tried the beats themselves and came back to bars: ⁺¹ is four beats whatever he counts in.
  it('writes the bars left over a block of 32 as it does over one of 16', () => {
    expect([192, 84, 40, 36, 16].map((b) => blockLabel(b, 32))).toEqual([
      '6',
      '2⁺⁵',
      '1⁺²',
      '1⁺¹',
      '⁺⁴',
    ])
  })

  it('counts bars when a block is one bar', () => {
    expect(blockLabel(84, 4)).toBe('21')
  })
})

describe('parseBlocks', () => {
  it('reads back what it offers to edit, whatever the DJ counts in', () => {
    for (const block of [4, 16, 32] as const)
      for (const beats of [4, 64, 84, 192, 220])
        expect(parseBlocks(typedBlocks(beats, block), block)).toBe(beats)
  })

  it('takes the bars left over after a plus, raised or not', () => {
    expect(['30', ' 5+1 ', '5⁺¹', '0+2'].map((t) => parseBlocks(t, 16))).toEqual([480, 84, 84, 8])
  })

  it('takes up to seven bars over a block of 32, with or without its blocks', () => {
    expect(typedBlocks(48, 32)).toBe('1+4')
    expect(['1+4', '⁺⁴', '2+7', '1+8', '1+16'].map((t) => parseBlocks(t, 32))).toEqual([
      48,
      16,
      92,
      null,
      null,
    ])
  })

  // Lines are joined by typing their total. Read as bars, 14+4 would be 15 without a word.
  it('does not take a sum of blocks for bars', () => {
    expect(['14+4', '14+16'].map((t) => parseBlocks(t, 16))).toEqual([null, null])
  })

  it('takes nothing that leaves the line without beats', () => {
    expect(['', '0', '-3', 'B', '5+'].map((t) => parseBlocks(t, 16))).toEqual(Array(5).fill(null))
  })
})

describe('a line shorter than a block', () => {
  it('is written with its bars alone', () => {
    expect(blockLabel(4, 16)).toBe('⁺¹')
    expect(blockLabel(16, 16)).toBe('1')
  })

  it('goes before the first one, under its own name, and can be undone', () => {
    const counted = { ...EMPTY_COUNT, rows: [{ part: 'Base', beats: 64 }] }
    const led = countReducer(counted, { type: 'lead', part: 'Baja', beats: 4 })
    expect(led.rows).toEqual([
      { part: 'Baja', beats: 4 },
      { part: 'Base', beats: 64 },
    ])
    expect(countReducer(led, { type: 'undo' }).rows).toEqual(counted.rows)
  })
})

describe('countReducer', () => {
  it('joins a line with the one above, which keeps its name', () => {
    const joined = count(B, B, R, { type: 'join', index: 1 })
    expect(joined.rows).toEqual([{ part: 'Base', beats: 48 }])
    expect(countReducer(joined, { type: 'undo' }).rows).toHaveLength(2)
  })

  // Whoever missed a change while counting has two parts in one line.
  it.each([
    [96, 16, [48, 48]],
    [112, 16, [64, 48]],
    [100, 16, [48, 52]],
    [20, 16, [16, 4]],
    [16, 16, [8, 8]],
    [12, 16, [8, 4]],
    [96, 32, [64, 32]],
  ] as const)('splits %i beats in blocks of %i without losing any', (beats, block, halves) => {
    const before = { ...EMPTY_COUNT, rows: [{ part: 'Base', beats }] }
    const split = countReducer(before, { type: 'split', index: 0, block })
    expect(split.rows).toEqual(halves.map((half) => ({ part: 'Base', beats: half })))
    expect(countReducer(split, { type: 'undo' }).rows).toEqual(before.rows)
  })

  it('cannot split a single bar', () => {
    const before = { ...EMPTY_COUNT, rows: [{ part: 'Base', beats: 4 }] }
    expect(countReducer(before, { type: 'split', index: 0, block: 16 })).toBe(before)
  })

  it('moves the cut of a split line, and what one side loses the other takes', () => {
    const split = count(B, B, B, B, B, B, { type: 'split', index: 0, block: 16 })
    const moved = countReducer(split, { type: 'cut', index: 0, beats: 64 })
    expect(moved.rows.map((r) => r.beats)).toEqual([64, 32])
    // More than both hold is no cut: it is that line's own count.
    const more = countReducer(split, { type: 'cut', index: 0, beats: 128 })
    expect(more.rows.map((r) => r.beats)).toEqual([128, 48])
  })

  it('adds a line under another, a block long', () => {
    const added = count(B, R, { type: 'insert', index: 0, block: 16 })
    expect(added.rows).toEqual([
      { part: 'Base', beats: 16 },
      { part: 'Base', beats: 16 },
      { part: 'Rollo', beats: 16 },
    ])
  })

  it('has nothing above the first line to join it with', () => {
    expect(count(B, { type: 'join', index: 0 }).rows).toEqual([{ part: 'Base', beats: 16 }])
  })

  it('puts a line at the count typed, and takes it back with undo', () => {
    const typed = count(B, { type: 'set', index: 0, beats: 480 })
    expect(typed.rows).toEqual([{ part: 'Base', beats: 480 }])
    expect(countReducer(typed, { type: 'undo' }).rows).toEqual([{ part: 'Base', beats: 16 }])
  })

  const B: CountAction = { type: 'stroke', part: 'Base', block: 16 }
  const R: CountAction = { type: 'stroke', part: 'Rollo', block: 16 }
  const count = (...actions: CountAction[]): CountState => actions.reduce(countReducer, EMPTY_COUNT)
  const sheet = (state: CountState): string[] =>
    state.rows.map((r) => `${blockLabel(r.beats, 16)} ${r.part}`)

  it('adds a stroke to the line of the part until another one comes in', () => {
    expect(sheet(count(B, B, B, R, R, B))).toEqual(['3 Base', '2 Rollo', '1 Base'])
  })

  // Two rolls in a row are two lines on the label: the DJ marks where the second one starts.
  it('writes the same part on a line of its own after a line break', () => {
    expect(sheet(count(R, R, { type: 'line' }, { type: 'line' }, R))).toEqual([
      '2 Rollo',
      '1 Rollo',
    ])
  })

  it('adds the bars left over when a part is not whole', () => {
    expect(sheet(count(R, R, { type: 'bar' }))).toEqual(['2⁺¹ Rollo'])
    expect(sheet(count({ type: 'bar' }))).toEqual([])
  })

  it('counts a stroke as the block that DJ counts in', () => {
    expect(count({ ...B, block: 32 }, { ...B, block: 32 }).rows).toEqual([
      { part: 'Base', beats: 64 },
    ])
  })

  it('takes back one thing at a time, starting over included', () => {
    const undo: CountAction = { type: 'undo' }
    expect(sheet(count(B, B, R, undo))).toEqual(['2 Base'])
    expect(sheet(count(B, B, R, undo, undo))).toEqual(['1 Base'])
    expect(sheet(count(B, { type: 'line' }, undo, B))).toEqual(['2 Base'])
    expect(sheet(count(B, R, { type: 'restart' }, undo))).toEqual(['1 Base', '1 Rollo'])
    expect(sheet(count(undo))).toEqual([])
  })

  it('corrects a line by whole bars and by part, and never leaves it with no length', () => {
    const less: CountAction = { type: 'step', index: 0, bars: -1 }
    expect(sheet(count(B, less))).toEqual(['⁺³ Base'])
    expect(count(B, less, less, less, less).rows[0].beats).toBe(4)
    expect(sheet(count(B, R, { type: 'part', index: 0, part: 'Baja' }))[0]).toBe('1 Baja')
    expect(sheet(count(B, R, { type: 'remove', index: 0 }))).toEqual(['1 Rollo'])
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
    expect(
      normalizeVinylRows([
        { part: 'Base', beats: 64 },
        { part: 'Base', ms: 9000, beats: null },
        { part: 3, beats: 64 },
        { part: 'Rollo', beats: 7 },
        null,
      ]),
    ).toEqual([{ part: 'Base', beats: 64 }])
    expect(normalizeVinylRows('x')).toBeUndefined()
  })
})
