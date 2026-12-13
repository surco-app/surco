export interface PowerBlocker {
  start: (type: 'prevent-app-suspension') => number
  stop: (id: number) => void
}

export interface KeepAwake {
  hold: <T>(work: (moved: () => void) => Promise<T>) => Promise<T>
  begin: () => () => void
}

// A batch converts one track after another, so between two tracks no job runs for a moment.
// Letting go right then would hand a Mac idle past its sleep timer the chance to sleep in
// the middle of the batch, so the hold outlives the last job by this long.
const GRACE_MS = 30_000
// A hold that has not moved in this long is waiting on someone (a dialog left open) or hung
// (a read from a NAS that went away); keeping the Mac up for it would drain a laptop overnight.
// A job moves when it starts and at each stage, and the steps in between report nothing: a
// two-hour mix's encode from a NAS, its measuring passes, a library flush. Far longer than all
// of those together, so only a real stall ever reaches it.
const STALL_MS = 2 * 60 * 60_000

// A batch of hundreds of tracks used to stop wherever the Mac went to sleep. While a
// conversion moves the system stays awake; the screen may still turn off. Every hold keeps
// its own clock: a job that hung must not live on through the moves of another, and one that
// moves again after hours (a dialog answered late) must hold as long as before.
export function createKeepAwake(power: PowerBlocker): KeepAwake {
  const lastMoved = new Map<object, number>()
  // A batch's hold is alive while its tracks keep ending, as the waits between them report
  // nothing of their own.
  const batches = new Set<object>()
  let graceUntil = 0
  let blocker: number | null = null
  let recheck: ReturnType<typeof setTimeout> | undefined
  const settle = (): void => {
    clearTimeout(recheck)
    const now = Date.now()
    let until = graceUntil
    for (const at of lastMoved.values()) until = Math.max(until, at + STALL_MS)
    if (until <= now) {
      if (blocker !== null) power.stop(blocker)
      blocker = null
      return
    }
    if (blocker === null) blocker = power.start('prevent-app-suspension')
    recheck = setTimeout(settle, until - now)
  }
  const open = (): { moved: () => void; release: () => void; entry: object } => {
    const entry = {}
    lastMoved.set(entry, Date.now())
    settle()
    return {
      entry,
      moved: () => {
        lastMoved.set(entry, Date.now())
        settle()
      },
      release: () => {
        lastMoved.delete(entry)
        batches.delete(entry)
        for (const batch of batches) lastMoved.set(batch, Date.now())
        graceUntil = Date.now() + GRACE_MS
        settle()
      },
    }
  }
  return {
    hold: async (work) => {
      const { moved, release } = open()
      try {
        return await work(moved)
      } finally {
        release()
      }
    },
    begin: () => {
      const { entry, release } = open()
      batches.add(entry)
      return release
    },
  }
}
