// Saves Surco sent for a grid it laid itself, which the program may still turn down, and a Leave of
// the quick review still being written. at is when the grid was laid or D pressed, on the clock of
// actionUndo: ⌘Z counts it from then on, whatever the DJ does before the answer.
export interface UnansweredSave {
  at: number
  answered: Promise<void>
  // An undo waited for the answer as long as it may: the next ones do not wait again.
  ranOut?: boolean
}

const unanswered = new Map<string, UnansweredSave>()

export const unansweredSave = (contentId: string): UnansweredSave | undefined =>
  unanswered.get(contentId)

// save ends once what came of it is told, so that whoever waits for the answer finds it.
export function keepUnanswered(contentId: string, at: number, save: Promise<void>): Promise<void> {
  const answered = save.finally(() => {
    // A later save of the track may have taken its place.
    if (unanswered.get(contentId)?.answered === answered) unanswered.delete(contentId)
  })
  unanswered.set(contentId, { at, answered })
  return answered
}
