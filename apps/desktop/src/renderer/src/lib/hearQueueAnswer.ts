import { programOf } from '../../../shared/djProgram'

// written: the program has the save. turnedDown: it did not take it, and the save left the queue
// with only a notice. refused: nothing of the queue could be written, and the save waits there.
export type QueueAnswer = 'written' | 'turnedDown' | 'refused'

// The queue tells the window what came of a save before the save settles, in the same words for
// every program. Only the paths it wrote are named, so a save not among them was turned down. Asked
// once the save settled, it stops listening and tells, or null when nothing was said, as with the
// program open. The last word counts: one before it may be of an older save.
export function hearQueueAnswer(contentId: string, path: string): () => QueueAnswer | null {
  let answer: QueueAnswer | null = null
  const stop = window.api.dj.onCueQueueApplied(programOf(contentId), (applied) => {
    if ('refused' in applied) answer = 'refused'
    else if (applied.cues?.includes(path)) answer = 'written'
    else answer = applied.rest ? 'refused' : 'turnedDown'
  })
  return () => {
    stop()
    return answer
  }
}
