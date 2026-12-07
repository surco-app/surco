import type { TFunction } from 'i18next'
import type { RowFit } from '../hooks/useFitScores'
import { formatFixed } from './numberFormat'

// The widest tempo shift shown with a decimal: 99.95 would round to 100.0.
const MAX_SHOWN_SHIFT = 99.95
// Past this the figure would not fit the BPM column, which is as wide as «300 −99,9 %».
const MAX_ROUNDED_SHIFT = 999.5

export function signedShift(shift: number, language: string): string {
  const sign = shift >= 0.05 ? '+' : shift <= -0.05 ? '−' : ''
  const size = Math.abs(shift)
  if (size < MAX_SHOWN_SHIFT) return `${sign}${formatFixed(size, 1, language)}`
  return `${sign}${size >= MAX_ROUNDED_SHIFT ? '999+' : Math.round(size)}`
}

// What the score is made of, in words and in the order of the weights. A part that could not be
// judged is left out, as the score leaves it out.
export function fitSentence(tr: TFunction, fit: RowFit, language: string): string {
  const parts: string[] = []
  if (fit.vocal !== undefined && fit.referenceVocal !== undefined) {
    parts.push(
      tr(
        fit.vocal === fit.referenceVocal
          ? 'trackList.fit.typeSame'
          : fit.vocal
            ? 'trackList.fit.typeVocalOnBase'
            : 'trackList.fit.typeBaseForVocal',
      ),
    )
  }
  if (fit.keyFit)
    parts.push(tr(fit.keyFit === 'fits' ? 'trackList.fit.keyFits' : 'trackList.fit.keyClashes'))
  if (fit.shift !== null)
    parts.push(tr('trackList.fit.tempo', { pitch: signedShift(fit.shift, language) }))
  if (fit.history) {
    parts.push(
      tr(fit.history === 'saved' ? 'trackList.fit.historySaved' : 'trackList.fit.historyPlayed'),
    )
  }
  const sentence = parts.join(' · ')
  return sentence.charAt(0).toLocaleUpperCase(language) + sentence.slice(1)
}
