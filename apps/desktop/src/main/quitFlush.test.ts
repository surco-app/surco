import { describe, expect, it, vi } from 'vitest'
import { holdQuitUntilFlushed } from './quitFlush'

const settle = () => new Promise((r) => setTimeout(r, 20))

// Electron ignores app.quit() while it is still dispatching will-quit, and the microtasks a
// listener queues run before that dispatch returns. A quit re-issued from a promise that
// settled at once was dropped, and Surco never exited.
function fakeElectron() {
  let dispatching = false
  let exits = 0
  let listener: (event: { preventDefault: () => void }) => void = () => {}
  const willQuit = async () => {
    let prevented = false
    dispatching = true
    listener({ preventDefault: () => (prevented = true) })
    for (let i = 0; i < 20; i++) await Promise.resolve()
    dispatching = false
    if (!prevented) exits++
  }
  let refuseNext = false
  return {
    listen: (fn: typeof listener) => (listener = fn),
    quit: () => {
      if (refuseNext) {
        refuseNext = false
        return
      }
      if (!dispatching) void willQuit()
    },
    // A window opened from the Dock during the hold whose unsaved changes cancel the quit
    refuseNextQuit: () => (refuseNext = true),
    exits: () => exits,
  }
}

function setup(over: { pending?: () => boolean; flush?: () => Promise<void> } = {}) {
  const app = fakeElectron()
  const flush = vi.fn(over.flush ?? (async () => {}))
  app.listen(
    holdQuitUntilFlushed({
      writes: [{ pending: over.pending ?? (() => true), flush, limitMs: 100 }],
      quit: app.quit,
    }),
  )
  return { app, flush }
}

describe('holdQuitUntilFlushed', () => {
  it('lets the quit through untouched when nothing waits to be written', async () => {
    const { app, flush } = setup({ pending: () => false })
    app.quit()
    await settle()
    expect(flush).not.toHaveBeenCalled()
    expect(app.exits()).toBe(1)
  })

  it('quits once the index is on disk even when the write finishes at once', async () => {
    const { app, flush } = setup()
    app.quit()
    await settle()
    expect(flush).toHaveBeenCalledTimes(1)
    expect(app.exits()).toBe(1)
  })

  it('holds the quit until the index is written so hours of indexing are not lost', async () => {
    let written: () => void = () => {}
    const { app } = setup({ flush: () => new Promise<void>((r) => (written = r)) })
    app.quit()
    await settle()
    expect(app.exits()).toBe(0)
    written()
    await settle()
    expect(app.exits()).toBe(1)
  })

  it('gives up on a write that never ends so the app still quits', async () => {
    const { app } = setup({ flush: () => new Promise<void>(() => {}) })
    app.quit()
    await new Promise((r) => setTimeout(r, 150))
    expect(app.exits()).toBe(1)
  })

  // A failed write leaves the index pending, and holding again would loop forever.
  it('holds only once even when the write failed and is still pending', async () => {
    const { app, flush } = setup({ flush: async () => Promise.reject(new Error('disk full')) })
    app.quit()
    await settle()
    expect(flush).toHaveBeenCalledTimes(1)
    expect(app.exits()).toBe(1)
  })

  it('flushes again on the next quit when the re-issued quit was cancelled', async () => {
    const { app, flush } = setup()
    app.quit()
    app.refuseNextQuit()
    await settle()
    expect(app.exits()).toBe(0)

    app.quit()
    await settle()
    expect(flush).toHaveBeenCalledTimes(2)
    expect(app.exits()).toBe(1)
  })

  // A second ⌘Q while the index is being written would otherwise exit halfway through the write
  it('keeps holding a quit that arrives while the write is still running', async () => {
    let written: () => void = () => {}
    const { app, flush } = setup({ flush: () => new Promise<void>((r) => (written = r)) })
    app.quit()
    await settle()
    app.quit()
    await settle()
    expect(app.exits()).toBe(0)
    expect(flush).toHaveBeenCalledTimes(1)
    written()
    await settle()
    expect(app.exits()).toBe(1)
  })

  // With a guard per file, each failed write held again the quit the other one had let go: on a
  // full disk Surco never closed and had to be killed.
  it('quits when two writes fail and both are still pending', async () => {
    const app = fakeElectron()
    const failing = () => vi.fn(async () => Promise.reject(new Error('disk full')))
    const [tags, embeddings] = [failing(), failing()]
    app.listen(
      holdQuitUntilFlushed({
        writes: [tags, embeddings].map((flush) => ({ pending: () => true, flush, limitMs: 100 })),
        quit: app.quit,
      }),
    )
    app.quit()
    await settle()
    expect(app.exits()).toBe(1)
    expect(tags).toHaveBeenCalledTimes(1)
    expect(embeddings).toHaveBeenCalledTimes(1)
  })

  // A comment landing on a slow share is waited for long after a stuck index is given up.
  it('waits for each write up to its own limit, and only for the ones pending', async () => {
    const app = fakeElectron()
    let landed: () => void = () => {}
    const idle = vi.fn(async () => {})
    app.listen(
      holdQuitUntilFlushed({
        writes: [
          { pending: () => true, flush: () => new Promise<void>(() => {}), limitMs: 10 },
          {
            pending: () => true,
            flush: () => new Promise<void>((r) => (landed = r)),
            limitMs: 5000,
          },
          { pending: () => false, flush: idle, limitMs: 10 },
        ],
        quit: app.quit,
      }),
    )
    app.quit()
    await new Promise((r) => setTimeout(r, 60))
    expect(app.exits()).toBe(0)
    landed()
    await settle()
    expect(app.exits()).toBe(1)
    expect(idle).not.toHaveBeenCalled()
  })

  // A comment that lands moves the track's place in the indexes, which were clean when the quit
  // was asked for: picked then, they were left out and the track was indexed again.
  it('writes what the first writes left to write before letting the quit go', async () => {
    const app = fakeElectron()
    let indexPending = false
    const index = vi.fn(async () => {
      indexPending = false
    })
    app.listen(
      holdQuitUntilFlushed({
        writes: [
          {
            pending: () => true,
            flush: async () => {
              indexPending = true
            },
            limitMs: 100,
          },
        ],
        after: [{ pending: () => indexPending, flush: index, limitMs: 100 }],
        quit: app.quit,
      }),
    )
    app.quit()
    await settle()
    expect(index).toHaveBeenCalledTimes(1)
    expect(app.exits()).toBe(1)
  })
})
