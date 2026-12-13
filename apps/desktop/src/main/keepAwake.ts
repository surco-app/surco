export interface PowerBlocker {
  start: (type: 'prevent-app-suspension') => number
  stop: (id: number) => void
}

export interface KeepAwake {
  hold: <T>(work: () => Promise<T>) => Promise<T>
  begin: () => () => void
  touch: () => void
}

// A batch converts one track after another, so between two tracks no job runs for a moment.
// Letting go right then would hand a Mac idle past its sleep timer the chance to sleep in
// the middle of the batch, so the hold outlives the last job by this long.
const GRACE_MS = 30_000
// Work that has not moved in this long is waiting on someone (a dialog left open) or hung
// (a read from a NAS that went away); keeping the Mac up for it would drain a laptop overnight.
// Only a track starting, ending or changing stage counts as moving, and the steps in between
// report nothing: a two-hour mix's encode from a NAS, its measuring passes, a library flush.
// Far longer than all of those together, so only a real stall ever reaches it.
const STALL_MS = 2 * 60 * 60_000

// A batch of hundreds of tracks used to stop wherever the Mac went to sleep. While a
// conversion moves the system stays awake; the screen may still turn off. Each hold is its own
// entry, not keyed by track, because the same track can be converted twice at once.
export function createKeepAwake(power: PowerBlocker): KeepAwake {
  const live = new Set<object>()
  let blocker: number | null = null
  let letGo: ReturnType<typeof setTimeout> | undefined
  const touch = (): void => {
    clearTimeout(letGo)
    if (blocker === null) blocker = power.start('prevent-app-suspension')
    letGo = setTimeout(
      () => {
        if (blocker !== null) power.stop(blocker)
        blocker = null
        // What was still open is given up for dead, so a job that hung for good cannot keep
        // every later conversion's tail at two hours instead of the grace.
        live.clear()
      },
      live.size > 0 ? STALL_MS : GRACE_MS,
    )
  }
  const begin = (): (() => void) => {
    const entry = {}
    live.add(entry)
    touch()
    return () => {
      if (!live.delete(entry)) return
      touch()
    }
  }
  return {
    hold: async (work) => {
      const release = begin()
      try {
        return await work()
      } finally {
        release()
      }
    },
    begin,
    touch,
  }
}
