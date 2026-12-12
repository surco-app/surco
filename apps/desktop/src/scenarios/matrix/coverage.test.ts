import { describe, expect, it, vi } from 'vitest'
import { defaults } from '../../main/settings'
import type { OutputBitDepth, OutputSampleRate } from '../../shared/types'
import { CELLS, type Cell, cellSettings, MATRIX_EXEMPT } from './cells'
import { expectedFormat, type Probe } from './oracle'
import { sourceFacts } from './sources'

vi.mock('electron', () => ({ app: { getPath: () => '/nonexistent-surco-matrix-coverage' } }))

const BIT_DEPTHS: Record<OutputBitDepth, true> = {
  source: true,
  '16': true,
  '24': true,
  corrected: true,
}
const SAMPLE_RATES: Record<OutputSampleRate, true> = {
  source: true,
  '44100': true,
  '48000': true,
  corrected: true,
}

type Key = 'outputBitDepth' | 'outputSampleRate'

// Un valor puesto en una celda no prueba nada si coincide con el que ya tiene el original:
// un 16 fijo sobre un WAV de 16 bits da lo mismo con o sin el ajuste. Por eso «cubierto» es
// que alguna celda espera una salida distinta con ese valor que con otro.
const ALTERNATIVE: Record<Key, (value: string) => string> = {
  outputBitDepth: (value) => (value === 'corrected' ? 'source' : 'corrected'),
  outputSampleRate: (value) => (value === 'source' ? '44100' : 'source'),
}

const source = (cell: Cell): Probe => ({
  container: '',
  channels: 2,
  tags: {},
  ...sourceFacts(cell.origin),
})

const changesResult = (cell: Cell, key: Key, value: string): boolean => {
  const facts = source(cell)
  const own = expectedFormat(cell, facts, { [key]: value })
  const other = expectedFormat(cell, facts, { [key]: ALTERNATIVE[key](value) })
  return own.rate !== other.rate || own.bits !== other.bits || own.float !== other.float
}

const covered = (key: Key, value: string): boolean =>
  CELLS.some((cell) => {
    const effective = { ...defaults, ...cellSettings(cell) }
    return effective[key] === value && changesResult(cell, key, value)
  })

describe('results matrix coverage', () => {
  it('gives every value of a conversion setting a cell or a reason', () => {
    const missing: string[] = []
    const check = (key: Key, values: string[]) => {
      for (const value of values) {
        const reason = MATRIX_EXEMPT[`${key}=${value}`]
        if (!covered(key, value) && !reason?.trim()) missing.push(`${key}=${value}`)
      }
    }
    check('outputBitDepth', Object.keys(BIT_DEPTHS))
    check('outputSampleRate', Object.keys(SAMPLE_RATES))
    expect(missing).toEqual([])
  })

  it('does not take an empty reason as an exemption', () => {
    expect(Object.values(MATRIX_EXEMPT).every((reason) => reason.trim().length > 0)).toBe(true)
  })
})
