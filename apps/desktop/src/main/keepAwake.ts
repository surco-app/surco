export interface PowerBlocker {
  start: (type: 'prevent-app-suspension') => number
  stop: (id: number) => void
}

export interface KeepAwake {
  hold: <T>(work: () => Promise<T>) => Promise<T>
}

// A batch converts one track after another, so between two tracks no job runs for a moment.
// Letting go right then would hand a Mac idle past its sleep timer the chance to sleep in
// the middle of the batch, so the hold outlives the last job by this long.
const GRACE_MS = 30_000

// A batch of hundreds of tracks used to stop wherever the Mac went to sleep. While a
// conversion runs the system stays awake; the screen may still turn off. Holds are counted,
// not keyed by track, because the same track can be converted twice at once.
export function createKeepAwake(power: PowerBlocker): KeepAwake {
  let holds = 0
  let blocker: number | null = null
  let letGo: ReturnType<typeof setTimeout> | undefined
  return {
    hold: async (work) => {
      holds++
      clearTimeout(letGo)
      if (blocker === null) blocker = power.start('prevent-app-suspension')
      try {
        return await work()
      } finally {
        holds--
        if (holds === 0) {
          letGo = setTimeout(() => {
            if (blocker !== null) power.stop(blocker)
            blocker = null
          }, GRACE_MS)
        }
      }
    },
  }
}
