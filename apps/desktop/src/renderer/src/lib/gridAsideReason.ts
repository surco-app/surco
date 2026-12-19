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
  if (reason.kind === 'editor') return tr('editor.cues.gridBatch.inEditor')
  if (reason.kind === 'split') return tr('editor.cues.gridBatch.split')
  if (reason.kind === 'locked') return tr('editor.cues.gridBatch.locked', { program })
  if (reason.kind === 'unsaved') return tr('editor.cues.gridBatch.unsaved', { program })
  if (reason.kind === 'otherAudio') return tr('editor.cues.gridBatch.otherAudio', { program })
  if (reason.kind === 'shiftedAudio') return tr('editor.cues.gridBatch.shiftedAudio', { program })
  return tr(reason.key)
}
