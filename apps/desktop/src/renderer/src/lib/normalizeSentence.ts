import type { TFunction } from 'i18next'
import type { NormalizeConfig } from '../../../shared/types'
import { formatUpTo } from './numberFormat'
import { formatDb } from './quality'

// What a volume setting aims for, in one line. With the loudness measured it says too where the
// track is now.
export function normalizeSentence(
  value: NormalizeConfig,
  tr: TFunction,
  language: string,
  nowLufs?: number,
): string {
  if (value.mode === 'none') return tr('normalize.row.none')
  if (value.mode === 'peak')
    return tr('normalize.row.peak', { db: formatUpTo(value.peakDb, 1, language) })
  const target = formatUpTo(value.targetLufs, 1, language)
  const aim =
    nowLufs === undefined
      ? tr('normalize.row.target', { target })
      : tr('normalize.row.measured', { now: formatDb(nowLufs, language), target })
  return `${aim} · ${formatUpTo(value.truePeakDb, 1, language)} dBTP`
}
