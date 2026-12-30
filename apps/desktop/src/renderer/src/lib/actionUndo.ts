// What ⌘Z can take back besides tags: tracks removed, playlists, Reviewed, trims, Backups.
// Tag steps keep their own stack in useMetaUndo, which knows how to merge and redo them. The
// two share the clock below, so ⌘Z can tell which one holds the DJ's last step.
export const MAX_ACTION_UNDO = 20

let clock = 0

export function nextStepAt(): number {
  clock += 1
  return clock
}

export interface ActionStep {
  undo: () => void | Promise<void>
  // Lets go of what the step holds. Runs once, however the step ends.
  onSettle?: () => void
  // false for something the DJ did not do: only its button undoes it.
  shortcut?: boolean
}

export interface PushedStep {
  run: () => void
  drop: () => void
}

interface Entry extends ActionStep {
  at: number
}

let stack: Entry[] = []

function remove(entry: Entry): boolean {
  if (!stack.includes(entry)) return false
  stack = stack.filter((other) => other !== entry)
  return true
}

function spend(entry: Entry): void {
  let undoing: void | Promise<void> | null = null
  try {
    undoing = entry.undo()
  } finally {
    if (!undoing) entry.onSettle?.()
  }
  if (undoing) void undoing.finally(() => entry.onSettle?.())
}

function topAction(floor: number): Entry | undefined {
  return stack.findLast(({ shortcut, at }) => shortcut !== false && at > floor)
}

export function pushActionUndo(step: ActionStep): PushedStep {
  const entry = { ...step, at: nextStepAt() }
  stack = [...stack, entry]
  if (stack.length > MAX_ACTION_UNDO) {
    const [oldest] = stack
    remove(oldest)
    oldest.onSettle?.()
  }
  return {
    run: () => {
      if (remove(entry)) spend(entry)
    },
    drop: () => {
      if (remove(entry)) entry.onSettle?.()
    },
  }
}

export function topActionAt(floor = 0): number | undefined {
  return topAction(floor)?.at
}

export function takeActionUndo(floor = 0): (() => void) | null {
  const entry = topAction(floor)
  if (!entry) return null
  remove(entry)
  return () => spend(entry)
}

export function clearActionUndo(): void {
  const held = stack
  stack = []
  for (const entry of held) entry.onSettle?.()
}
