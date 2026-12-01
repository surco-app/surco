// An error episode ends only once the track has really moved on from where it first failed,
// never on the element's `playing`. Chromium reads ahead, so an element reloaded just before a
// damaged spot sounds for an instant from what it buffered and fails there again: ending the
// episode on that instant gave every failure another reload, hundreds a second in the app,
// and once 14,576 queued requests with the main process at 9.5 GB. Five seconds of progress
// is far beyond that instant, and short enough that a later, unrelated failure of the same
// track still gets its own reload.
export const EPISODE_MOVED_ON_SECONDS = 5

// The backstop under the episode rule, so no mistake in it can ever loop again: an element
// reloaded by errors this many times within the window comes to rest until the DJ acts. An
// episode spends at most two (the plain reload and the recovery), so three leaves room for
// one more failure far along the track and still stops a loop at its fourth turn.
export const MAX_ERROR_RELOADS = 3
export const ERROR_RELOAD_WINDOW_MS = 60_000

export interface ReloadBudget {
  // Whether one more error-driven reload is allowed now, counting it if so.
  spend: () => boolean
  reset: () => void
}

export function reloadBudget(): ReloadBudget {
  let spent: number[] = []
  return {
    spend: () => {
      const now = Date.now()
      spent = spent.filter((at) => now - at < ERROR_RELOAD_WINDOW_MS)
      if (spent.length >= MAX_ERROR_RELOADS) return false
      spent.push(now)
      return true
    },
    reset: () => {
      spent = []
    },
  }
}
