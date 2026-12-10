import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { QueueApply } from './rekordboxQueue'
import { stillWaiting, type WatchDeps, watchRekordboxQueue } from './rekordboxQueueWatch'

const APPLIED: QueueApply = {
  status: 'applied',
  tracks: 1,
  changes: 0,
  notices: [],
  written: [],
  outcomes: [],
}

function setup(
  running: boolean[],
  results: QueueApply[] = [APPLIED],
  collection = '/rekordbox/master.db',
) {
  let empty = false
  const deps = {
    queue: {
      isEmpty: () => empty,
      apply: vi.fn<WatchDeps['queue']['apply']>(async (ensureClosed) => {
        const result = results.shift() ?? APPLIED
        if (result.status === 'applied') empty = true
        expect(await ensureClosed()).toBe(true)
        return result
      }),
    },
    collection: () => collection,
    isRunning: vi.fn(async () => running.shift() ?? false),
    onApplied: vi.fn<WatchDeps['onApplied']>(),
  }
  return { deps, setEmpty: (v: boolean) => (empty = v) }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('watchRekordboxQueue', () => {
  it('applies once rekordbox is seen closed, with nobody pressing anything', async () => {
    const { deps } = setup([true, true, false, false])
    const watch = watchRekordboxQueue(deps)
    watch.poke()
    await vi.advanceTimersByTimeAsync(0)
    expect(deps.queue.apply).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(5000)
    expect(deps.queue.apply).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(5000)
    expect(deps.queue.apply).toHaveBeenCalledTimes(1)
    expect(deps.onApplied).toHaveBeenCalledWith(APPLIED)
    watch.stop()
  })

  it('stops polling once the queue is empty because polling costs a process listing every 5 s', async () => {
    const { deps } = setup([false, false])
    const watch = watchRekordboxQueue(deps)
    watch.poke()
    await vi.advanceTimersByTimeAsync(0)
    const checks = deps.isRunning.mock.calls.length
    await vi.advanceTimersByTimeAsync(30000)
    expect(deps.isRunning.mock.calls.length).toBe(checks)
  })

  it('waits for the next close after a failure that is not rekordbox so a full disk does not retry every 5 s', async () => {
    const { deps } = setup(
      [false, false, false, true, false, false],
      [{ status: 'refused', reason: 'backup-failed' }, APPLIED],
    )
    const watch = watchRekordboxQueue(deps)
    watch.poke()
    await vi.advanceTimersByTimeAsync(0)
    expect(deps.onApplied).toHaveBeenCalledWith({ status: 'refused', reason: 'backup-failed' })
    await vi.advanceTimersByTimeAsync(10000)
    expect(deps.queue.apply).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(10000)
    expect(deps.queue.apply).toHaveBeenCalledTimes(2)
    watch.stop()
  })

  // Waiting for the program to open again left a failed write queued for good when it
  // never did: with Engine DJ uninstalled, the pill said the changes wait for it to close
  // and nothing ever tried them again. A failure is retried after a while instead.
  it('tries a failed write again after a while, even if the program is never seen open', async () => {
    const { deps } = setup([], [{ status: 'refused', reason: 'write-failed' }, APPLIED])
    const watch = watchRekordboxQueue(deps)
    watch.poke()
    await vi.advanceTimersByTimeAsync(0)
    expect(deps.queue.apply).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(deps.queue.apply).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(5 * 60_000 + 5000)
    expect(deps.queue.apply).toHaveBeenCalledTimes(2)
    expect(deps.onApplied).toHaveBeenLastCalledWith(APPLIED)
    watch.stop()
  })

  // A lasting failure (a disk that stays full) must not toast again every retry, nor take
  // a dated copy of the collection every ten minutes: told once, retried ever further apart.
  it('tells a failure that lasts once and retries it ever further apart', async () => {
    const failed: QueueApply = { status: 'refused', reason: 'write-failed' }
    const { deps } = setup([], [failed, failed, failed, APPLIED])
    const watch = watchRekordboxQueue(deps)
    watch.poke()
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(10 * 60_000 + 5000)
    expect(deps.queue.apply).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(10 * 60_000 + 5000)
    expect(deps.queue.apply).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(deps.queue.apply).toHaveBeenCalledTimes(3)
    expect(deps.onApplied).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(40 * 60_000 + 5000)
    expect(deps.queue.apply).toHaveBeenCalledTimes(4)
    expect(deps.onApplied).toHaveBeenLastCalledWith(APPLIED)
    watch.stop()
  })

  // A halted queue refuses every automatic apply until the DJ chooses Apply now or
  // Discard, so retrying it would only show the same notice again.
  it('never retries a halted queue on its own', async () => {
    const { deps } = setup([], [{ status: 'refused', reason: 'write-unknown' }, APPLIED])
    const watch = watchRekordboxQueue(deps)
    watch.poke()
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(24 * 60 * 60_000)
    expect(deps.queue.apply).toHaveBeenCalledTimes(1)
    watch.stop()
  })

  it('keeps polling silently when rekordbox reopened between the check and the write', async () => {
    const { deps } = setup(
      [false, false, false, false],
      [{ status: 'refused', reason: 'rekordbox-running' }, APPLIED],
    )
    const watch = watchRekordboxQueue(deps)
    watch.poke()
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(5000)
    expect(deps.queue.apply).toHaveBeenCalledTimes(2)
    expect(deps.onApplied).toHaveBeenCalledTimes(1)
    expect(deps.onApplied).toHaveBeenCalledWith(APPLIED)
    watch.stop()
  })

  it('does nothing at startup with an empty queue', async () => {
    const { deps, setEmpty } = setup([])
    setEmpty(true)
    watchRekordboxQueue(deps).poke()
    await vi.advanceTimersByTimeAsync(5000)
    expect(deps.isRunning).not.toHaveBeenCalled()
  })

  it('keeps the queue silently when no rekordbox collection is configured', async () => {
    const { deps } = setup([false, false, false], [APPLIED], '')
    const watch = watchRekordboxQueue(deps)
    watch.poke()
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(5000)
    expect(deps.queue.apply).not.toHaveBeenCalled()
    expect(deps.onApplied).not.toHaveBeenCalled()
    watch.stop()
  })

  it('disarms and reports a write failure when apply throws, so a broken write is not retried every 5 s', async () => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    const { deps } = setup([false, false, false, true, false, false])
    deps.queue.apply.mockRejectedValueOnce(new Error('disk gone'))
    const watch = watchRekordboxQueue(deps)
    watch.poke()
    await vi.advanceTimersByTimeAsync(0)
    expect(deps.onApplied).toHaveBeenCalledWith({ status: 'refused', reason: 'write-failed' })
    await vi.advanceTimersByTimeAsync(10000)
    expect(deps.queue.apply).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(10000)
    expect(deps.queue.apply).toHaveBeenCalledTimes(2)
    expect(unhandled).not.toHaveBeenCalled()
    process.off('unhandledRejection', unhandled)
    watch.stop()
  })

  it('stays armed and tries again at the next tick when the running check throws', async () => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    const { deps } = setup([false, false])
    deps.isRunning.mockRejectedValueOnce(new Error('ps failed'))
    const watch = watchRekordboxQueue(deps)
    watch.poke()
    await vi.advanceTimersByTimeAsync(0)
    expect(deps.queue.apply).not.toHaveBeenCalled()
    expect(deps.onApplied).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(5000)
    expect(deps.queue.apply).toHaveBeenCalledTimes(1)
    expect(deps.onApplied).toHaveBeenCalledWith(APPLIED)
    expect(unhandled).not.toHaveBeenCalled()
    process.off('unhandledRejection', unhandled)
    watch.stop()
  })

  it('reports nothing when the queue turned out to be empty', async () => {
    const { deps } = setup([false, false], [{ status: 'empty' }])
    const watch = watchRekordboxQueue(deps)
    watch.poke()
    await vi.advanceTimersByTimeAsync(0)
    expect(deps.queue.apply).toHaveBeenCalledTimes(1)
    expect(deps.onApplied).not.toHaveBeenCalled()
    watch.stop()
  })
})

describe('stillWaiting', () => {
  it('is true only for work that waits for rekordbox to close', () => {
    expect(stillWaiting({ status: 'refused', reason: 'cancelled' })).toBe(true)
    expect(stillWaiting({ status: 'refused', reason: 'rekordbox-running' })).toBe(true)
    expect(stillWaiting({ status: 'refused', reason: 'backup-failed' })).toBe(false)
    expect(stillWaiting(APPLIED)).toBe(false)
    expect(stillWaiting({ status: 'empty' })).toBe(false)
  })
})

describe('watchRekordboxQueue on close', () => {
  it('sees rekordbox close with nothing queued yet, because complete on close fills the queue at that moment', async () => {
    const { deps, setEmpty } = setup([true, false, false])
    setEmpty(true)
    const onClosed = vi.fn(() => setEmpty(false))
    const watch = watchRekordboxQueue({ ...deps, alwaysWatch: () => true, onClosed })
    watch.poke()
    await vi.advanceTimersByTimeAsync(0)
    expect(onClosed).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(5000)
    expect(onClosed).toHaveBeenCalledTimes(1)
    expect(deps.queue.apply).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(5000)
    expect(onClosed).toHaveBeenCalledTimes(1)
    watch.stop()
  })

  it('never calls onClosed when rekordbox was not seen open, so starting Surco is not a close', async () => {
    const { deps, setEmpty } = setup([false, false])
    setEmpty(true)
    const onClosed = vi.fn()
    const watch = watchRekordboxQueue({ ...deps, alwaysWatch: () => true, onClosed })
    watch.poke()
    await vi.advanceTimersByTimeAsync(5000)
    expect(onClosed).not.toHaveBeenCalled()
    expect(deps.queue.apply).not.toHaveBeenCalled()
    watch.stop()
  })

  it('tells every tick that finds rekordbox still closed after its close, not the close itself nor a tick while it runs', async () => {
    const { deps, setEmpty } = setup([true, false, false, true, false])
    setEmpty(true)
    const order: string[] = []
    const watch = watchRekordboxQueue({
      ...deps,
      alwaysWatch: () => true,
      onClosed: () => order.push('closed'),
      onStillClosed: () => order.push('still'),
    })
    watch.poke()
    await vi.advanceTimersByTimeAsync(20000)
    expect(order).toEqual(['closed', 'still', 'closed'])
    watch.stop()
  })

  it('stops polling an empty queue once the option is turned off', async () => {
    const { deps, setEmpty } = setup([])
    setEmpty(true)
    let on = true
    const watch = watchRekordboxQueue({ ...deps, alwaysWatch: () => on })
    watch.poke()
    await vi.advanceTimersByTimeAsync(0)
    on = false
    await vi.advanceTimersByTimeAsync(5000)
    const checks = deps.isRunning.mock.calls.length
    await vi.advanceTimersByTimeAsync(30000)
    expect(checks).toBeGreaterThan(0)
    expect(deps.isRunning.mock.calls.length).toBe(checks)
  })

  it('still applies what is queued when onClosed throws', async () => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    const { deps } = setup([true, false, false])
    const onClosed = vi.fn(() => {
      throw new Error('collection unreadable')
    })
    const watch = watchRekordboxQueue({ ...deps, onClosed })
    watch.poke()
    await vi.advanceTimersByTimeAsync(5000)
    expect(onClosed).toHaveBeenCalledTimes(1)
    expect(deps.queue.apply).toHaveBeenCalledTimes(1)
    expect(unhandled).not.toHaveBeenCalled()
    process.off('unhandledRejection', unhandled)
    watch.stop()
  })
})
