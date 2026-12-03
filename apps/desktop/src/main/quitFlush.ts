interface QuitFlushDeps {
  pending: () => boolean
  flush: () => Promise<void>
  quit: () => void
  limitMs: number
}

// A listener for will-quit, holding the quit only when there is something to write. The quit
// it re-issues goes through untouched: a failed write stays pending, and holding it again would
// never let go. That pass is only for the re-issue itself (Electron emits will-quit inside
// app.quit() once no window is open), so a quit cancelled later by a window opened from the
// Dock still gets its flush the next time.
// Electron drops an app.quit() made while it is still dispatching will-quit, and a promise
// that settles at once runs its callbacks inside that dispatch, so the quit waits a macrotask.
export function holdQuitUntilFlushed(
  deps: QuitFlushDeps,
): (event: { preventDefault: () => void }) => void {
  let flushing = false
  let releasing = false
  return (event) => {
    if (releasing) return
    // Another quit while writing would exit halfway through the write
    if (flushing) {
      event.preventDefault()
      return
    }
    if (!deps.pending()) return
    flushing = true
    event.preventDefault()
    let timer: ReturnType<typeof setTimeout> | undefined
    const giveUp = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, deps.limitMs)
    })
    void Promise.race([deps.flush().catch(() => undefined), giveUp]).finally(() => {
      clearTimeout(timer)
      setImmediate(() => {
        flushing = false
        releasing = true
        try {
          deps.quit()
        } finally {
          releasing = false
        }
      })
    })
  }
}
