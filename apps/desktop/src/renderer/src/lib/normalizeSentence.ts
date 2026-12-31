import type { TFunction } from 'i18next'
import type { NormalizeConfig } from '../../../shared/types'
import { formatUpTo } from './numberFormat'

// The true-peak ceiling of a loudness target, apart from it for whoever has no room for both.
export function normalizeCeiling(value: NormalizeConfig, language: string): string | undefined {
  return value.mode === 'loudness' ? `${formatUpTo(value.truePeakDb, 1, language)} dBTP` : undefined
}

export function normalizeAim(value: NormalizeConfig, tr: TFunction, language: string): string {
  if (value.mode === 'none') return tr('normalize.row.none')
  if (value.mode === 'peak')
    return tr('normalize.row.peak', { db: formatUpTo(value.peakDb, 1, language) })
  return tr('normalize.row.target', { target: formatUpTo(value.targetLufs, 1, language) })
}

// What a volume setting aims for, in one line.
export function normalizeSentence(value: NormalizeConfig, tr: TFunction, language: string): string {
  return [normalizeAim(value, tr, language), normalizeCeiling(value, language)]
    .filter(Boolean)
    .join(' · ')
}
