import type { TFunction } from 'i18next'
import type { SilentEnds } from '../../../shared/types'
import type { GridNote } from './gridNote'
import { formatFixed } from './numberFormat'

// What cutting the silence takes from a row in the Silence to trim filter, a note per end. Quiet,
// since it is a suggestion and nothing is wrong with the track. The space never breaks, so a
// figure keeps its unit.
export function silenceNotes(
  ends: SilentEnds | undefined,
  tr: TFunction,
  language: string,
): GridNote[] {
  const seconds = (value: number): string => `${formatFixed(value, 1, language)}\u00a0s`
  const notes: GridNote[] = []
  if (ends?.start) {
    const start = seconds(ends.start)
    notes.push({
      text: start,
      title: tr('trim.row.foundStart', { start }),
      side: 'start',
      soft: true,
    })
  }
  if (ends?.end) {
    const end = seconds(ends.end)
    notes.push({ text: end, title: tr('trim.row.foundEnd', { end }), side: 'end', soft: true })
  }
  return notes
}
