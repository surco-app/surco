import { describe, expect, it } from 'vitest'
import i18n from '../i18n'
import { fitSentence, signedShift } from './fitSentence'

const tr = i18n.getFixedT('en')

describe('signedShift', () => {
  // The same figure the row shows beside the BPM, so the tooltip and the cell never disagree.
  it('signs the shift and rounds to a tenth in the locale', () => {
    expect(signedShift(-0.74, 'es')).toBe('−0,7')
    expect(signedShift(2.7, 'en')).toBe('+2.7')
    expect(signedShift(0.01, 'en')).toBe('0.0')
  })

  // Past 99 % the tempo is another question (half or double) and the figure would spill.
  it('caps the figure at 99+', () => {
    expect(signedShift(120, 'en')).toBe('+99+')
  })
})

describe('fitSentence', () => {
  it('names a vocal over a base, the key, the tempo and the history in words', () => {
    expect(
      fitSentence(
        tr,
        {
          score: 98,
          vocal: true,
          referenceVocal: false,
          keyFit: 'fits',
          shift: -0.7,
          history: 'saved',
        },
        'en',
      ),
    ).toBe('Vocal over your instrumental · the key fits · −0.7% tempo · saved pair')
  })

  it('names a base for a vocal reference', () => {
    expect(
      fitSentence(
        tr,
        { score: 50, vocal: false, referenceVocal: true, shift: null, keyFit: null },
        'en',
      ),
    ).toBe('Instrumental for your vocal')
  })

  it('names two tracks of the same type', () => {
    expect(
      fitSentence(
        tr,
        { score: 10, vocal: true, referenceVocal: true, shift: null, keyFit: null },
        'en',
      ),
    ).toBe('Same type')
  })

  // A part that cannot be judged is left out, as the score leaves it out.
  it('leaves out what cannot be judged and starts with a capital', () => {
    const text = fitSentence(tr, { score: 40, shift: null, keyFit: 'clashes' }, 'en')
    expect(text).toBe('The key clashes')
  })

  it('is empty when nothing could be judged', () => {
    expect(fitSentence(tr, { score: null, shift: null, keyFit: null }, 'en')).toBe('')
  })
})
