export interface PowerBlocker {
  start: (type: 'prevent-app-suspension') => number
  stop: (id: number) => void
}

export interface KeepAwake {
  begin: (jobId: string) => void
  end: (jobId: string) => void
}

// A batch converts one track after another, so between two tracks no job runs for a moment.
// Letting go right then would hand a Mac idle past its sleep timer the chance to sleep in
// the middle of the batch, so the hold outlives the last job by this long.
const GRACE_MS = 30_000

// A batch of hundreds of tracks used to stop wherever the Mac went to sleep. While a
// conversion runs the system stays awake; the screen may still turn off.
export function createKeepAwake(power: PowerBlocker): KeepAwake {
  const jobs = new Set<string>()
  let hold: number | null = null
  let letGo: ReturnType<typeof setTimeout> | null = null
  return {
    begin: (jobId) => {
      jobs.add(jobId)
      if (letGo) clearTimeout(letGo)
      letGo = null
      if (hold === null) hold = power.start('prevent-app-suspension')
    },
    end: (jobId) => {
      jobs.delete(jobId)
      if (jobs.size > 0) return
      letGo = setTimeout(() => {
        letGo = null
        if (hold !== null) power.stop(hold)
        hold = null
      }, GRACE_MS)
    },
  }
}
