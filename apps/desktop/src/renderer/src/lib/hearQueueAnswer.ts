import { programOf } from '../../../shared/djProgram'
import type { RekordboxQueueApplied } from '../../../shared/types'

// written: the program has the save. turnedDown: it did not take it, and the save left the queue
// with only a notice. refused: nothing of the queue could be written, and the save waits there.
export type QueueAnswer = 'written' | 'turnedDown' | 'refused'

// The queue tells the window what came of a save before the save settles, in the same words for
// every program. Only the paths it wrote are named, so a save not among them was turned down. Asked
// once the save settled, it stops listening and tells, or null when nothing was said, as with the
// program open. The last word counts until the
// save goes in: one before it may be of an older save.
export function hearQueueAnswer({
  contentId,
  path,
  label,
}: {
  contentId: string
  path: string
  label: string
}): () => QueueAnswer | null {
  let answer: QueueAnswer | null = null
  const names = (applied: RekordboxQueueApplied): boolean =>
    'notices' in applied && applied.notices.some((n) => 'track' in n && n.track === label)
  const stop = window.api.dj.onCueQueueApplied(programOf(contentId), (applied) => {
    if ('cues' in applied && applied.cues?.includes(path)) answer = 'written'
    // What comes after is of other saves, unless one of its notices names the track: then what went
    // in was an older save, and it is this one that was turned down.
    else if (answer === 'written' && !names(applied)) return
    else if ('refused' in applied) answer = 'refused'
    else answer = applied.rest ? 'refused' : 'turnedDown'
  })
  return () => {
    stop()
    return answer
  }
}
