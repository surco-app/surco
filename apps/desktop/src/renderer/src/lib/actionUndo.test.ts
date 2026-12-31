import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clearActionUndo,
  MAX_ACTION_UNDO,
  nextStepAt,
  pushActionUndo,
  queueUndo,
  takeActionUndo,
  topActionAt,
} from './actionUndo'

afterEach(clearActionUndo)

describe('actionUndo', () => {
  // ⌘Z is the DJ's reflex for "take back what I just did", pressed again and again until the
  // mistake is gone: each press must reach the step before, whatever kind of action it was.
  it('undoes the newest step first', () => {
    const done: string[] = []
    for (const name of ['first', 'second', 'third'])
      pushActionUndo({ undo: () => void done.push(name) })
    takeActionUndo()?.()
    takeActionUndo()?.()
    takeActionUndo()?.()
    expect(done).toEqual(['third', 'second', 'first'])
    expect(takeActionUndo()).toBeNull()
  })

  // A step holds rows and covers. One that can no longer be undone has to let go of them, or
  // they would stay in memory until the app closes.
  it('drops the oldest past 20 and settles it', () => {
    const settled: number[] = []
    const undone: number[] = []
    for (let i = 0; i <= MAX_ACTION_UNDO; i++)
      pushActionUndo({ undo: () => void undone.push(i), onSettle: () => settled.push(i) })
    expect(MAX_ACTION_UNDO).toBe(20)
    expect(settled).toEqual([0])
    for (let run = takeActionUndo(); run; run = takeActionUndo()) run()
    expect(undone).toHaveLength(MAX_ACTION_UNDO)
    expect(undone).not.toContain(0)
  })

  // The button and ⌘Z are two ways to the same Undo: used twice it would bring back a
  // second time what the DJ has moved on from.
  it('the button and the shortcut spend the same step', () => {
    const undo = vi.fn()
    const onSettle = vi.fn()
    const byButton = pushActionUndo({ undo, onSettle })
    byButton.run()
    byButton.run()
    byButton.drop()
    expect(takeActionUndo()).toBeNull()
    const byKey = pushActionUndo({ undo, onSettle })
    takeActionUndo()?.()
    byKey.run()
    expect(undo).toHaveBeenCalledTimes(2)
    expect(onSettle).toHaveBeenCalledTimes(2)
  })

  it('skips a step the DJ did not take', () => {
    const theirs = vi.fn()
    const automatic = vi.fn()
    pushActionUndo({ undo: theirs })
    const at = topActionAt()
    const cleared = pushActionUndo({ undo: automatic, shortcut: false })
    expect(topActionAt()).toBe(at)
    takeActionUndo()?.()
    expect(theirs).toHaveBeenCalledOnce()
    expect(takeActionUndo()).toBeNull()
    expect(automatic).not.toHaveBeenCalled()
    cleared.run()
    expect(automatic).toHaveBeenCalledOnce()
  })

  // An editor opened since must not bring back tracks removed before the DJ opened it.
  it('stops at the floor', () => {
    const before = vi.fn()
    const since = vi.fn()
    pushActionUndo({ undo: before })
    const floor = nextStepAt()
    expect(topActionAt(floor)).toBeUndefined()
    expect(takeActionUndo(floor)).toBeNull()
    pushActionUndo({ undo: since })
    takeActionUndo(floor)?.()
    expect(since).toHaveBeenCalledOnce()
    expect(takeActionUndo(floor)).toBeNull()
    takeActionUndo()?.()
    expect(before).toHaveBeenCalledOnce()
  })

  // Files come back from Backups in their own time: until they are, the row and its cover are
  // still only held by the step.
  it('settles an undo that takes time once it ends', async () => {
    const order: string[] = []
    let finish = (): void => {}
    pushActionUndo({
      undo: () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }).then(() => void order.push('undone')),
      onSettle: () => order.push('settled'),
    }).run()
    await Promise.resolve()
    expect(order).toEqual([])
    finish()
    await vi.waitFor(() => expect(order).toEqual(['undone', 'settled']))
  })

  it('settles a step whose undo throws, and lets the error out', () => {
    const onSettle = vi.fn()
    const step = pushActionUndo({
      undo: () => {
        throw new Error('no')
      },
      onSettle,
    })
    expect(step.run).toThrow('no')
    expect(onSettle).toHaveBeenCalledOnce()
    expect(topActionAt()).toBeUndefined()
  })

  const deferred = () => {
    let resolve = (): void => {}
    let reject = (_: Error): void => {}
    const promise = new Promise<void>((yes, no) => {
      resolve = yes
      reject = no
    })
    return { promise, resolve, reject }
  }

  // Both write to the same playlist: started before the first ends, the second could reorder
  // or refill what the first is still taking out.
  it('starts an undo only once the one before has ended', async () => {
    const order: string[] = []
    const first = deferred()
    pushActionUndo({ undo: () => void order.push('older') })
    const slow = pushActionUndo({
      undo: () => {
        order.push('slow')
        return first.promise
      },
    })
    const byButton = pushActionUndo({ undo: () => void order.push('newest') })
    slow.run()
    byButton.run()
    byButton.run()
    queueUndo(() => takeActionUndo()?.())
    expect(order).toEqual(['slow'])
    first.resolve()
    await vi.waitFor(() => expect(order).toEqual(['slow', 'newest', 'older']))
  })

  it('goes on to the undo that waited after one that fails, and lets the error out', async () => {
    const listeners = process.listeners('unhandledRejection')
    process.removeAllListeners('unhandledRejection')
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    try {
      const first = deferred()
      const next = vi.fn()
      queueUndo(() => first.promise)
      queueUndo(next)
      first.reject(new Error('locked'))
      await vi.waitFor(() => expect(next).toHaveBeenCalledOnce())
      await vi.waitFor(() => expect(unhandled).toHaveBeenCalledOnce())
      expect(unhandled.mock.calls[0][0]).toEqual(new Error('locked'))
    } finally {
      process.removeAllListeners('unhandledRejection')
      for (const listener of listeners) process.on('unhandledRejection', listener)
    }
  })

  it('runs an undo at once with nothing pending', () => {
    const undo = vi.fn()
    pushActionUndo({ undo })
    queueUndo(() => takeActionUndo()?.())
    expect(undo).toHaveBeenCalledOnce()
  })

  it('goes on after an undo that throws', () => {
    const next = vi.fn()
    expect(() =>
      queueUndo(() => {
        throw new Error('no')
      }),
    ).toThrow('no')
    queueUndo(next)
    expect(next).toHaveBeenCalledOnce()
  })

  // A press that waited is for what the DJ had done when they pressed.
  it('leaves alone the steps taken after the mark it is given', () => {
    const older = vi.fn()
    const newer = vi.fn()
    pushActionUndo({ undo: older })
    const pressedAt = nextStepAt()
    pushActionUndo({ undo: newer })
    expect(topActionAt(0, pressedAt)).toBeLessThan(pressedAt)
    takeActionUndo(0, pressedAt)?.()
    expect(older).toHaveBeenCalledOnce()
    expect(newer).not.toHaveBeenCalled()
  })

  // Closing the app's window drops what waits: it would undo on a list that is gone.
  it('forgets the undos that wait when it is cleared, and lets go of what they hold', async () => {
    const first = deferred()
    const undo = vi.fn()
    const onSettle = vi.fn()
    queueUndo(() => first.promise)
    pushActionUndo({ undo, onSettle })
    const taken = takeActionUndo()
    if (taken) queueUndo(taken)
    clearActionUndo()
    expect(onSettle).toHaveBeenCalledOnce()
    first.resolve()
    await first.promise
    const later = vi.fn()
    queueUndo(later)
    expect(later).toHaveBeenCalledOnce()
    expect(undo).not.toHaveBeenCalled()
  })

  it('settles every step when it is cleared, without undoing any', () => {
    const undo = vi.fn()
    const onSettle = vi.fn()
    pushActionUndo({ undo, onSettle })
    pushActionUndo({ undo, onSettle, shortcut: false }).drop()
    expect(onSettle).toHaveBeenCalledTimes(1)
    clearActionUndo()
    expect(onSettle).toHaveBeenCalledTimes(2)
    expect(undo).not.toHaveBeenCalled()
    expect(takeActionUndo()).toBeNull()
  })
})
