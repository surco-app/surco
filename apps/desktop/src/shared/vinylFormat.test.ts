import { describe, expect, it } from 'vitest'
import {
  changedLabel,
  layLabel,
  normalizeVinylFormat,
  normalizeVinylOwnFormat,
  plainLabel,
  splitLabel,
  VINYL_FORMATS,
  type VinylLabelText,
  vinylLabelText,
} from './vinylFormat'

const PARTS = [
  { key: 'B', name: 'Base' },
  { key: '↓', name: 'Baja' },
]
const ROWS = [
  { part: 'Base', beats: 192 },
  { part: 'Baja', beats: 84 },
]
const write = (format: (typeof VINYL_FORMATS)[keyof typeof VINYL_FORMATS]): string =>
  plainLabel(vinylLabelText(ROWS, PARTS, 16, format))

describe('vinylLabelText', () => {
  it('writes each of the ready formats as its DJs do by hand', () => {
    expect(write(VINYL_FORMATS.lines)).toBe('12. BASE\n5⁺¹. BAJA')
    expect(write(VINYL_FORMATS.run)).toBe('12B-5⁺¹↓')
    expect(write(VINYL_FORMATS.partFirst)).toBe('BASE 12\nBAJA 5⁺¹')
  })

  it('writes the name of a part that no longer has a key, so no line loses what it is', () => {
    const rows = [{ part: 'Puente', beats: 64 }]
    expect(plainLabel(vinylLabelText(rows, PARTS, 16, VINYL_FORMATS.run))).toBe('4PUENTE')
  })
})

describe('splitLabel', () => {
  // The roll of the B1 at the type it is printed with.
  const room = { width: 220, height: 379, line: 34 }
  const measure = (text: string) => text.length * 17
  const lines = (n: number, text = '4. BAJA') => ({ entries: Array(n).fill(text), run: false })
  const split = (label: VinylLabelText, line = room.line) =>
    splitLabel(label, measure, { ...room, line }).map((l) => l.entries.length)

  // The size is the DJ's: shrunk to save a label, it was no longer the one they had set.
  it('takes another label at the size chosen, and one again when a smaller one is', () => {
    expect(split(lines(11))).toEqual([11])
    expect(split(lines(12))).toEqual([11, 1])
    const atTen = (34 * 10) / 12
    expect(split(lines(12), atTen)).toEqual([12])
    expect(split(lines(14), atTen)).toEqual([13, 1])
  })

  // At its usual size again, now that there is room, and with what was there where it was.
  it('fills each label before the next', () => {
    expect(split(lines(25))).toEqual([11, 11, 3])
  })

  // Another label does not make a long name any shorter.
  it('does not take another label for a name too long for the width', () => {
    expect(split(lines(14, '12. MELODIA LARGA'))).toEqual([14])
  })

  it('keeps every part, in order, when they go in a run', () => {
    const entries = Array.from({ length: 60 }, (_, i) => `${i}B-`)
    const labels = splitLabel({ entries, run: true }, measure, room)
    expect(labels.length).toBeGreaterThan(1)
    expect(labels.flatMap((l) => l.entries)).toEqual(entries)
  })

  it('leaves an empty count on one label', () => {
    expect(split({ entries: [], run: false })).toEqual([0])
  })
})

describe('layLabel', () => {
  // Every character one dot wide at the type of the label.
  const measure = (text: string): number => text.length * 10
  const room = { width: 60, height: 60, line: 10 }

  it('breaks a label written in a run between parts, never inside one', () => {
    const { lines, scale } = layLabel({ entries: ['12B-', '4S-', '8R'], run: true }, measure, room)
    expect(lines).toEqual(['12B-', '4S-8R'])
    expect(scale).toBe(1)
  })

  it('shrinks a run only as much as it takes to fit', () => {
    const entries = Array.from({ length: 30 }, () => '12B-')
    const { lines, scale } = layLabel({ entries, run: true }, measure, room)
    expect(scale).toBeLessThan(1)
    expect(lines.length * 10 * scale).toBeLessThanOrEqual(60)
    expect(Math.max(...lines.map(measure)) * scale).toBeLessThanOrEqual(60)
    expect(lines.join('')).toBe(entries.join(''))
  })

  it('keeps a line for each part when it is written in lines', () => {
    const { lines } = layLabel({ entries: ['12. BASE', '4. BAJA'], run: false }, measure, room)
    expect(lines).toEqual(['12. BASE', '4. BAJA'])
  })

  it('does not count the space a line ends in, which nobody sees', () => {
    const { lines } = layLabel({ entries: ['12B / ', '4S'], run: true }, measure, {
      ...room,
      width: 50,
    })
    expect(lines).toEqual(['12B / ', '4S'])
  })
})

describe('the format kept in the settings', () => {
  it('reads back what was set and nothing it would not write', () => {
    const own = { first: 'part', by: 'key', between: ': ', lines: false, separator: ' / ' }
    expect(normalizeVinylOwnFormat(own)).toEqual(own)
    expect(normalizeVinylOwnFormat({ ...own, first: 'nobody' })).toBeUndefined()
    expect(normalizeVinylOwnFormat({ ...own, separator: '123456789' })).toEqual({
      ...own,
      separator: '1234',
    })
    expect(normalizeVinylFormat('run')).toBe('run')
    expect(normalizeVinylFormat('own')).toBe('own')
    expect(normalizeVinylFormat('toString')).toBeUndefined()
  })
})

describe('changedLabel', () => {
  const labels = (...entries: string[][]) => entries.map((some) => ({ entries: some, run: true }))

  it('is the one being written, though a full one gets the separator of the new part', () => {
    expect(changedLabel(labels(['4B-', '4R']), labels(['4B-', '4R-'], ['1B']))).toBe(1)
  })

  it('is still that one when a new part shares all of them out again', () => {
    const was = labels(['4B-', '4R-', '4B-'], ['4R-', '1B-', '2R'])
    expect(changedLabel(was, labels(['4B-', '4R-'], ['4B-', '4R-'], ['1B-', '2R-', '1B']))).toBe(2)
  })

  it('is the one whose count is put right', () => {
    expect(changedLabel(labels(['4B-'], ['4R']), labels(['8B-'], ['4R']))).toBe(0)
    expect(changedLabel(labels(['B4-'], ['R4']), labels(['B4-'], ['R48']))).toBe(1)
  })

  it('is the one that loses a part, or the last when it goes with it', () => {
    expect(changedLabel(labels(['4B-', '4R-'], ['9B']), labels(['4B-'], ['9B']))).toBe(0)
    expect(changedLabel(labels(['4B-', '4R-'], ['9B']), labels(['4B-', '4R']))).toBe(0)
  })

  it('is none when only the type or the printer changes', () => {
    expect(changedLabel(labels(['4B-', '4R']), labels(['4B-'], ['4R']))).toBeNull()
  })
})
