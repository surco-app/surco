interface QuitFlushDeps {
  pending: () => boolean
  flush: () => Promise<void>
  quit: () => void
  limitMs: number
}

// A listener for will-quit. The quit is held once, and only when there is something to write:
// a failed write stays pending, and holding the re-issued quit again would never let go.
// Electron drops an app.quit() made while it is still dispatching will-quit, and a promise
// that settles at once runs its callbacks inside that dispatch, so the quit waits a macrotask.
export function holdQuitUntilFlushed(
  deps: QuitFlushDeps,
): (event: { preventDefault: () => void }) => void {
  let held = false
  return (event) => {
    if (held || !deps.pending()) return
    held = true
    event.preventDefault()
    let timer: ReturnType<typeof setTimeout> | undefined
    const giveUp = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, deps.limitMs)
    })
    void Promise.race([deps.flush().catch(() => undefined), giveUp]).finally(() => {
      clearTimeout(timer)
      setImmediate(deps.quit)
    })
  }
}
