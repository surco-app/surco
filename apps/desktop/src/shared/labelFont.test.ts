import { describe, expect, it } from 'vitest'
import { DEFAULT_LABEL_FONT, normalizeLabelFont } from './labelFont'

describe('normalizeLabelFont', () => {
  it('reads back what the window can set', () => {
    const font = { family: 'Futura', size: 14, bold: true, spacing: 0.2 }
    expect(normalizeLabelFont(font)).toEqual(font)
    expect(normalizeLabelFont(DEFAULT_LABEL_FONT)).toEqual(DEFAULT_LABEL_FONT)
  })

  // At size 0 the label would come out blank, and nobody would know why.
  it('takes no type that could not be printed', () => {
    for (const wrong of [{ size: 0 }, { size: '12' }, { spacing: -20 }, { bold: 'yes' }])
      expect(normalizeLabelFont({ ...DEFAULT_LABEL_FONT, ...wrong })).toBeUndefined()
  })
})
