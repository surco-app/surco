// What ⌘Z can take back besides tags: tracks removed, playlists, Reviewed, trims, Backups.
// Tag steps keep their own stack in useMetaUndo, which knows how to merge and redo them. The
// two share the clock below, so ⌘Z can tell which one holds the DJ's last step, and the queue,
// so that no undo starts while another is still writing.
export const MAX_ACTION_UNDO = 20

let clock = 0

export function nextStepAt(): number {
  clock += 1
  return clock
}

// When the DJ last took a step that lives in neither pile, like a cue placed in the editor.
let elsewhereAt = 0

export function stepElsewhereAt(): number {
  elsewhereAt = nextStepAt()
  return elsewhereAt
}

export const steppedElsewhereSince = (at: number): boolean => elsewhereAt > at

export interface ActionStep {
  // A promise of false when it could not go back and that has been said already.
  undo: () => unknown
  // Lets go of what the step holds. Runs once, however the step ends.
  onSettle?: () => void
  // false for something the DJ did not do: only its button undoes it.
  shortcut?: boolean
}

export interface PushedStep {
  at: number
  run: () => void
  drop: () => void
}

interface Entry extends ActionStep {
  at: number
}

let stack: Entry[] = []
// Off the pile, with their undo still to run.
let taken: Entry[] = []

type Undo = () => void | Promise<void>

let undoing = false
let waiting: { run: Undo; at: number; move: boolean }[] = []
// Changes when everything is cleared: an undo from before must not start one from after.
let round = 0

function begin(run: Undo): void {
  const ours = round
  undoing = true
  const next = (): void => {
    if (ours !== round) return
    undoing = false
    const following = waiting.shift()
    if (following) begin(following.run)
  }
  let pending: void | Promise<void> | null = null
  try {
    pending = run()
  } finally {
    if (!pending) next()
  }
  if (pending) void pending.finally(next)
}

// Runs an undo, or a redo, once those pressed before it have ended, however they end. With
// none pending it runs at once.
export function queueUndo(run: Undo): void {
  if (undoing) waiting.push({ run, at: clock, move: false })
  else begin(run)
}

// A move of the DJ's own, that waits for the undo being written.
export function queueMove(run: Undo): void {
  if (undoing) waiting.push({ run, at: clock, move: true })
  else begin(run)
}

// Whether a press that waits its turn may be for a step taken at `at`. Nothing may join that
// step meanwhile: it would count as newer than the press, which would skip it for an older one.
export const awaited = (at: number): boolean => waiting.some((press) => at <= press.at)

// The same for the undos alone: the next press of a held ⌥⌘↑ goes on with the move before it.
export const awaitedByUndo = (at: number): boolean =>
  waiting.some((press) => !press.move && at <= press.at)

export const undoPending = (): boolean => undoing

function remove(entry: Entry): boolean {
  if (!stack.includes(entry)) return false
  stack = stack.filter((other) => other !== entry)
  return true
}

function spend(entry: Entry): void | Promise<void> {
  let pending: unknown = null
  try {
    pending = entry.undo()
  } finally {
    if (!(pending instanceof Promise)) entry.onSettle?.()
  }
  if (pending instanceof Promise) return pending.finally(() => entry.onSettle?.())
}

function topAction(floor: number, before: number): Entry | undefined {
  return stack.findLast(({ shortcut, at }) => shortcut !== false && at > floor && at < before)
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
    at: entry.at,
    run: () =>
      queueUndo(() => {
        if (remove(entry)) return spend(entry)
      }),
    drop: () => {
      if (remove(entry)) entry.onSettle?.()
    },
  }
}

// With a mark in `before` it looks at the steps taken by then: a press that had to wait is for
// what the DJ had done when they pressed.
export function topActionAt(floor = 0, before = Infinity): number | undefined {
  return topAction(floor, before)?.at
}

// Hands over the undo without running it, for the caller to pass to queueUndo.
export function takeActionUndo(floor = 0, before = Infinity): Undo | null {
  const entry = topAction(floor, before)
  if (!entry) return null
  remove(entry)
  taken.push(entry)
  return () => {
    if (!taken.includes(entry)) return
    taken = taken.filter((other) => other !== entry)
    return spend(entry)
  }
}

export function clearActionUndo(): void {
  round += 1
  undoing = false
  waiting = []
  const held = [...stack, ...taken]
  stack = []
  taken = []
  for (const entry of held) entry.onSettle?.()
}
