import type { ApplyAnswer } from '../../../shared/djApi'
import type { CueProgram } from '../../../shared/djProgram'

import { withinAnswerLimit } from './answerLimit'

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

type Answers = Partial<Record<CueProgram, ApplyAnswer>>

// Whether each program can be written now. An answer that does not come counts as not known: main
// looks again before it writes, and an undo waiting here would hold the ones after it.
export function askPrograms(programs: CueProgram[]): Promise<Answers> {
  return withinAnswerLimit<Answers>(window.api.dj.askToApply(programs), () => ({}))
}

// Every save to a DJ program goes through here, so an open program always tells the DJ that
// the change waits for it to close, whichever part of the app saved.
export async function askToApply(programs: CueProgram[]): Promise<Answers> {
  const answers = await askPrograms(programs)
  for (const program of programs) if (answers[program] === 'later') announceAppliesLater(program)
  return answers
}
