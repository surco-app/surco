import type { TFunction } from 'i18next'
import { programOf } from '../../../shared/djProgram'
import type { GridAside } from '../../../shared/gridReview'
import { formatUpTo } from './numberFormat'
import { LIBRARY_NAME } from './reviewLibraries'

export function gridAsideReason(
  tr: TFunction,
  language: string,
  contentId: string,
  reason: GridAside,
): string {
  const program = LIBRARY_NAME[programOf(contentId)]
  if (reason.kind === 'tempo')
    return tr('editor.cues.gridBatch.tempo', {
      heard: formatUpTo(reason.heardBpm, 1, language),
      program,
      bpm: formatUpTo(reason.programBpm, 1, language),
    })
  if (reason.kind === 'cueJump')
    return tr('editor.cues.gridBatch.cueJump', { ms: Math.round(Math.abs(reason.ms)) })
  if (reason.kind === 'noBetter') return tr('editor.cues.gridBatch.noBetter')
  // A grid Cuadrar would split asks the DJ for the same thing: how Surco lays it is not theirs to read.
  if (reason.kind === 'editor' || reason.kind === 'split')
    return tr('editor.cues.gridBatch.inEditor')
  if (reason.kind === 'locked') return tr('editor.cues.gridBatch.locked', { program })
  if (reason.kind === 'unsaved') return tr('editor.cues.gridBatch.unsaved', { program })
  if (reason.kind === 'otherAudio') return tr('editor.cues.gridBatch.otherAudio', { program })
  if (reason.kind === 'shiftedAudio') return tr('editor.cues.gridBatch.shiftedAudio', { program })
  return tr(reason.key)
}

// The reason split where its figure stands, the figure with what follows it in the sentence:
// where the room runs out the words before it are cut and the figure is kept whole. The figure
// closes the sentence of «another tempo» in every language and comes before «ms» in that of a cue
// that would move. Null where the words of the reason carry no figure.
const FIGURE = '\u2063'
export function gridAsideReasonParts(
  tr: TFunction,
  language: string,
  contentId: string,
  reason: GridAside,
): { words: string; figure: string } | null {
  if (reason.kind !== 'tempo' && reason.kind !== 'cueJump') return null
  const marked =
    reason.kind === 'tempo'
      ? tr('editor.cues.gridBatch.tempo', {
          heard: formatUpTo(reason.heardBpm, 1, language),
          program: LIBRARY_NAME[programOf(contentId)],
          bpm: FIGURE,
        })
      : tr('editor.cues.gridBatch.cueJump', { ms: FIGURE })
  const [before, after] = marked.split(FIGURE)
  if (after === undefined) return null
  const figure =
    reason.kind === 'tempo'
      ? formatUpTo(reason.programBpm, 1, language)
      : String(Math.round(Math.abs(reason.ms)))
  const words = before.trimEnd()
  return { words, figure: `${before.slice(words.length)}${figure}${after}` }
}
