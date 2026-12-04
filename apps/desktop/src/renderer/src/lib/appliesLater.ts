import type { ApplyAnswer } from '../../../shared/djApi'
import type { CueProgram } from '../../../shared/djProgram'

type Listener = (program: CueProgram) => void

// Serato's and VirtualDJ's quit only waits for the DJ to close them, so a Close now there
// would do nothing.
export const CLOSE_NOW: ReadonlySet<CueProgram> = new Set(['rekordbox', 'traktor', 'engine'])

const listeners = new Set<Listener>()

export function onAppliesLater(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function announceAppliesLater(program: CueProgram): void {
  for (const listener of listeners) listener(program)
}

// Every save to a DJ program goes through here, so an open program always tells the DJ that
// the change waits for it to close, whichever part of the app saved.
export async function askToApply(
  programs: CueProgram[],
): Promise<Partial<Record<CueProgram, ApplyAnswer>>> {
  const answers = await window.api.dj.askToApply(programs)
  for (const program of programs) if (answers[program] === 'later') announceAppliesLater(program)
  return answers
}
