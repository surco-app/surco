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

  // Past 100 % the figure is the real one, rounded: «+99+ %» on every row told none of them
  // apart from the next. The one decimal stays where it fits the slot (under 99.95).
  it('shows the real rounded percentage without decimals from 100 % on', () => {
    expect(signedShift(152.4, 'en')).toBe('+152')
    expect(signedShift(-99.97, 'es')).toBe('−100')
    expect(signedShift(99.94, 'en')).toBe('+99.9')
    expect(signedShift(400, 'es')).toBe('+400')
  })

  // The BPM column is 4.75 rem wide for «300» and the shift: a figure past 999 % would not
  // fit, so it ends at 999+, as wide as the longest figure under 100 %.
  it('ends at 999+ so the slot keeps its width', () => {
    expect(signedShift(998.6, 'en')).toBe('+999')
    expect(signedShift(1500, 'en')).toBe('+999+')
  })

  it.each(['ca', 'de', 'en', 'es', 'fr', 'it', 'ja', 'pt-BR'])(
    'writes the widest figure in %s no longer than the widest one under 100 %',
    (locale) => {
      const say = (pitch: string) => i18n.getFixedT(locale)('editor.matchingMixPitch', { pitch })
      expect(say(signedShift(1500, locale)).length).toBeLessThanOrEqual(
        say(signedShift(-99.9, locale)).length,
      )
    },
  )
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
