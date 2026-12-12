import { describe, expect, it, vi } from 'vitest'
import { defaults } from '../../main/settings'
import type { OutputBitDepth, OutputSampleRate, Settings } from '../../shared/types'
import { CELLS, MATRIX_EXEMPT, qualitySettings } from './cells'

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

const effective = (cell: (typeof CELLS)[number]): Settings => ({
  ...defaults,
  ...qualitySettings(cell.quality),
  ...cell.settings,
})

describe('results matrix coverage', () => {
  it('gives every value of a conversion setting a cell or a reason', () => {
    const missing: string[] = []
    const check = (key: 'outputBitDepth' | 'outputSampleRate', values: string[]) => {
      for (const value of values) {
        const covered = CELLS.some((cell) => effective(cell)[key] === value)
        if (!covered && !(`${key}=${value}` in MATRIX_EXEMPT)) missing.push(`${key}=${value}`)
      }
    }
    check('outputBitDepth', Object.keys(BIT_DEPTHS))
    check('outputSampleRate', Object.keys(SAMPLE_RATES))
    expect(missing).toEqual([])
  })
})
