import type { DjProgram } from '../../../shared/djProgram'
import type { RekordboxEditRefusal, RekordboxEditResult } from '../../../shared/types'
import { announceAppliesLater } from './appliesLater'

type EditRefusal = Exclude<
  RekordboxEditRefusal,
  'nothing-to-add' | 'cancelled' | 'rekordbox-running'
>

interface Listener {
  refused: (program: DjProgram, reason: EditRefusal) => void
  saved: (program: DjProgram) => void
}

const listeners = new Set<Listener>()

export function onEdits(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

// Every edit of a playlist goes through here once it ends, whichever part of the app made it, so
// a refusal is told the same way from all of them. An add that found nothing to add says so
// itself, and a refusal `told` in the queue's notice has its words there.
export function tellEdit(program: DjProgram, result: RekordboxEditResult): void {
  if (result.applied) {
    for (const { saved } of listeners) saved(program)
    return
  }
  if ('queued' in result) {
    announceAppliesLater(program)
    return
  }
  const { reason, told } = result
  if (told || reason === 'nothing-to-add') return
  // Its queue keeps the change, which is not a failure.
  if (reason === 'cancelled' || reason === 'rekordbox-running') announceAppliesLater(program)
  else for (const { refused } of listeners) refused(program, reason)
}
