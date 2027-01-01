import { describe, expect, it } from 'vitest'
import {
  layLabel,
  normalizeVinylFormat,
  normalizeVinylOwnFormat,
  plainLabel,
  VINYL_FORMATS,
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
