// Cuadrar saves what it lays at once, so the grid it replaced is no draft waiting for an answer:
// drawn for good under the new one it read as a grid twice over. It is shown for a moment when a
// press lays a fit, and again only while the DJ points at Cuadrar.
export const GRID_BEFORE_HOLD_MS = 2000

// The motion a laid fit set going on the new lines. Kept with the track and not with the wave:
// the press's own save mounts the editor anew a moment into it, and the new wave goes on from
// where it is. lines: the grid it moves. fromMs: how far from their place
// the lines started, in the track's time, as another zoom draws it at another width. at and
// endsAt: when it started and when it is over, by Date.now().
export type GridLaidRun = {
  lines: { ms: number }[]
  fromMs: number
  opacity: number
  at: number
  endsAt: number
}

export type GridBeforeShown = {
  get: () => boolean
  subscribe: (listener: () => void) => () => void
  // Each time an action lays the fit, for the new lines to move into place.
  onLaid: (listener: () => void) => () => void
  laid: () => GridLaidRun | null
  keepLaid: (run: GridLaidRun | null) => void
}

export function gridBeforeShown(): GridBeforeShown & {
  flash: () => void
  point: (by: 'hover' | 'focus', on: boolean) => void
} {
  let until = 0
  const pointed = { hover: false, focus: false }
  const listeners = new Set<() => void>()
  const laid = new Set<() => void>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let run: GridLaidRun | null = null
  const notify = () => {
    for (const listener of listeners) listener()
  }
  const arm = () => {
    clearTimeout(timer)
    timer = undefined
    const left = until - Date.now()
    if (left <= 0 || listeners.size === 0) return
    timer = setTimeout(() => {
      timer = undefined
      if (Date.now() < until) arm()
      else notify()
    }, left)
  }
  return {
    get: () => pointed.hover || pointed.focus || Date.now() < until,
    subscribe: (listener) => {
      listeners.add(listener)
      arm()
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) arm()
      }
    },
    onLaid: (listener) => {
      laid.add(listener)
      return () => laid.delete(listener)
    },
    laid: () => (run && Date.now() < run.endsAt ? run : null),
    keepLaid: (next) => {
      run = next
    },
    flash: () => {
      until = Date.now() + GRID_BEFORE_HOLD_MS
      arm()
      notify()
      for (const listener of laid) listener()
    },
    point: (by, on) => {
      if (pointed[by] === on) return
      pointed[by] = on
      notify()
    },
  }
}
