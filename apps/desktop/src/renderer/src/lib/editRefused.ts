import type { DjProgram } from '../../../shared/djProgram'
import { type BrokenStore, unknownStores } from '../../../shared/recovery'
import type { RekordboxEditRefusal, RekordboxEditResult } from '../../../shared/types'
import { announceAppliesLater } from './appliesLater'

type EditRefusal = Exclude<
  RekordboxEditRefusal,
  'nothing-to-add' | 'cancelled' | 'rekordbox-running' | 'write-unknown'
>

interface Listener {
  refused: (program: DjProgram, reason: EditRefusal, list?: string, name?: string) => void
  saved: (program: DjProgram, list?: string) => void
}

const listeners = new Set<Listener>()

// A write that could be neither saved nor undone.
export interface UnknownWrite {
  broke: BrokenStore[]
  // Whether its queue keeps anything, when who tells it knows.
  waits?: boolean
  // Its queue answers, which does so again each time the program closes while it is on hold.
  queue?: true
  // The DJ asked for it.
  asked?: true
  // What earlier writes of the batch put in.
  text?: string
  why?: string
}

type UnknownListener = (program: DjProgram, write: UnknownWrite) => void

const unknownListeners = new Set<UnknownListener>()

export function onUnknown(listener: UnknownListener): () => void {
  unknownListeners.add(listener)
  return () => {
    unknownListeners.delete(listener)
  }
}

export function announceUnknown(program: DjProgram, write: UnknownWrite): void {
  for (const listener of unknownListeners) listener(program, write)
}

export function onEdits(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

// Every edit of a playlist goes through here once it ends, whichever part of the app made it, so
// a refusal is told the same way from all of them. An add that found nothing to add says so
// itself, and a refusal `told` in the queue's notice has its words there. `list` is the one it was
// of, or the folder a new one goes in, and `name` what the DJ calls it.
export function tellEdit(
  program: DjProgram,
  result: RekordboxEditResult,
  list?: string,
  name?: string,
): void {
  if (result.applied) {
    for (const { saved } of listeners) saved(program, list)
    return
  }
  if ('queued' in result) {
    announceAppliesLater(program)
    return
  }
  const { reason, told, broke = unknownStores(program) } = result
  if (told || reason === 'nothing-to-add') return
  // Its queue keeps the change, which is not a failure.
  if (reason === 'cancelled' || reason === 'rekordbox-running') announceAppliesLater(program)
  else if (reason === 'write-unknown') announceUnknown(program, { broke })
  else for (const { refused } of listeners) refused(program, reason, list, name)
}
