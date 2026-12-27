interface PendingWrite {
  pending: () => boolean
  flush: () => Promise<void>
  limitMs: number
}

interface QuitFlushDeps {
  writes: PendingWrite[]
  // Looked at once those have ended, for what they leave to write.
  after?: PendingWrite[]
  quit: () => void
}

async function flushWithin({ flush, limitMs }: PendingWrite): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const giveUp = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, limitMs)
  })
  await Promise.race([flush().catch(() => undefined), giveUp])
  clearTimeout(timer)
}

const flushPending = (writes: PendingWrite[]) =>
  Promise.all(writes.filter((write) => write.pending()).map(flushWithin))

// A listener for will-quit, holding the quit only when there is something to write. The quit
// it re-issues goes through untouched: a failed write stays pending, and holding it again would
// never let go. That pass is only for the re-issue itself (Electron emits will-quit inside
// app.quit() once no window is open), so a quit cancelled later by a window opened from the
// Dock still gets its flush the next time. One listener holds every write: with one each, two
// failed writes held again the quit the other had let go, and Surco never closed.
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
    const after = deps.after ?? []
    if (![...deps.writes, ...after].some((write) => write.pending())) return
    flushing = true
    event.preventDefault()
    void flushPending(deps.writes)
      .then(() => flushPending(after))
      .then(() => {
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
