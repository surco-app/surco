export interface PowerBlocker {
  start: (type: 'prevent-app-suspension') => number
  stop: (id: number) => void
}

export interface KeepAwake {
  hold: <T>(work: () => Promise<T>) => Promise<T>
  begin: () => () => void
  touch: () => void
  watchGrowth: (size: () => Promise<number | null>) => () => void
}

// A batch converts one track after another, so between two tracks no job runs for a moment.
// Letting go right then would hand a Mac idle past its sleep timer the chance to sleep in
// the middle of the batch, so the hold outlives the last job by this long.
const GRACE_MS = 30_000
// Work that has not moved in this long is waiting on someone (a dialog left open) or hung
// (a read from a NAS that went away); keeping the Mac up for it would drain a laptop overnight.
// Longer than any step that reports nothing: a measuring pass is cut at two minutes, and an
// encode reports through its growing output instead (watchGrowth).
const STALL_MS = 10 * 60_000
const GROWTH_CHECK_MS = 60_000

// A batch of hundreds of tracks used to stop wherever the Mac went to sleep. While a
// conversion moves the system stays awake; the screen may still turn off. Holds are counted,
// not keyed by track, because the same track can be converted twice at once.
export function createKeepAwake(power: PowerBlocker): KeepAwake {
  let holds = 0
  let blocker: number | null = null
  let letGo: ReturnType<typeof setTimeout> | undefined
  const touch = (): void => {
    clearTimeout(letGo)
    if (blocker === null) blocker = power.start('prevent-app-suspension')
    letGo = setTimeout(
      () => {
        if (blocker !== null) power.stop(blocker)
        blocker = null
      },
      holds > 0 ? STALL_MS : GRACE_MS,
    )
  }
  const begin = (): (() => void) => {
    holds++
    touch()
    let released = false
    return () => {
      if (released) return
      released = true
      holds--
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
    // An encode tells nothing while it runs, sometimes for many minutes; the file it writes
    // growing is the sign it still works, and its standing still the sign it hung.
    watchGrowth: (size) => {
      let last: number | null = null
      const check = setInterval(async () => {
        const now = await size()
        if (now === null) return
        const grew = last !== null && now > last
        last = now
        if (grew) touch()
      }, GROWTH_CHECK_MS)
      return () => clearInterval(check)
    },
  }
}
