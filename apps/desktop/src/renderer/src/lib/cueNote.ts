import type { TFunction } from 'i18next'
import type { SourcePreview } from '../../../shared/types'
import type { GridNote } from './gridNote'
import { formatUpTo } from './numberFormat'

// Why a row is in the Cues mal filter, a note per reason. What the DJ hears at the decks (a cue
// in the silence, a cue off the beat) reads as a warning; a cue off the 1 of the bar depends
// on the program having counted the bar right, and reads quieter.
export function cueNotes(
  preview: Pick<SourcePreview, 'gridDriftMs' | 'cueOffBar'> | undefined,
  silenceMs: number | undefined,
  toleranceMs: number,
  tr: TFunction,
  language: string,
): GridNote[] {
  const notes: GridNote[] = []
  if (silenceMs)
    notes.push({
      text: tr('trackList.cueSilenceShort'),
      title: tr('trackList.cueSilence', { seconds: formatUpTo(silenceMs / 1000, 1, language) }),
    })
  const drift = preview?.gridDriftMs
  if (drift !== undefined && drift > toleranceMs) {
    const ms = Math.round(drift)
    notes.push({ text: `${ms} ms`, title: tr('trackList.cueOffBeat', { ms }) })
  }
  if (preview?.cueOffBar)
    notes.push({
      text: tr('trackList.cueOffBarShort'),
      title: tr(preview.cueOffBar === 'all' ? 'trackList.cueOffBarAll' : 'trackList.cueOffBarSome'),
      soft: true,
    })
  return notes
}
