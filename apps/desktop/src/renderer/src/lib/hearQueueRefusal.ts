import { programOf } from '../../../shared/djProgram'

// The queue tells its refusal to the window before the save settles, and only while a save is
// under way is it about that one. Asked once the save settled, it stops listening and tells.
export function hearQueueRefusal(contentId: string, path: string): () => boolean {
  let refused = false
  const stop = window.api.dj.onCueQueueApplied(programOf(contentId), (applied) => {
    if ('refused' in applied) refused = true
    else if (applied.cues?.includes(path)) refused = false
    else if (applied.rest) refused = true
  })
  return () => {
    stop()
    return refused
  }
}
