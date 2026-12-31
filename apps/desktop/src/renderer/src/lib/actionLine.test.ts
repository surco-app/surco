// @vitest-environment jsdom
import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  type ActionLineStore,
  createActionLineStore,
  lineDuration,
  useActionLine,
} from './actionLine'

describe('actionLine', () => {
  it('holds one message, the last one, so the line always says the last thing done', () => {
    const store = createActionLineStore()
    store.say({ text: 'removed 1', tone: 'done' })
    store.say({ text: 'removed 2', tone: 'done' })
    expect(store.getState().message?.text).toBe('removed 2')
  })

  // ⌘Z spends the step a message offers, and by then another action may be on the line.
  it('takes back a message only while it is still the one on the line', () => {
    const store = createActionLineStore()
    const takeFirst = store.say({ text: 'first', tone: 'done' })
    const takeSecond = store.say({ text: 'second', tone: 'done' })
    takeFirst()
    expect(store.getState().message?.text).toBe('second')
    takeSecond()
    expect(store.getState().message).toBeNull()
  })

  // What only the message leads to is let go with it, whichever way it leaves.
  it.each([
    ['its time is up', (store: ActionLineStore) => store.leave(store.getState().message?.id ?? 0)],
    [
      'another takes its place',
      (store: ActionLineStore) => void store.say({ text: 'b', tone: 'done' }),
    ],
  ])('tells the message it is gone once when %s', (_, go) => {
    const store = createActionLineStore()
    const onGone = vi.fn()
    const takeBack = store.say({ text: 'a', tone: 'done', onGone })
    expect(onGone).not.toHaveBeenCalled()
    go(store)
    takeBack()
    expect(onGone).toHaveBeenCalledOnce()
  })

  it('replaces a failure raised again under its key, so one broken thing is one entry', () => {
    const store = createActionLineStore()
    store.fail({ key: 'save', text: 'could not save 1' })
    store.fail({ key: 'prepare', text: 'could not prepare' })
    store.fail({ key: 'save', text: 'could not save 2' })
    expect(store.getState().failures.map((f) => f.text)).toEqual([
      'could not prepare',
      'could not save 2',
    ])
  })

  it('keeps a failure when an action goes well, so it is not lost before it is seen', () => {
    const store = createActionLineStore()
    store.fail({ key: 'save', text: 'could not save' })
    store.say({ text: 'removed 1', tone: 'done' })
    expect(store.getState().failures).toHaveLength(1)
    expect(store.getState().message?.text).toBe('removed 1')
  })

  // onClose drops what a retry was holding; when the retry worked, it has used it already.
  it('settles a failure without its onClose, and closes it with it once', () => {
    const store = createActionLineStore()
    const settled = vi.fn()
    const closed = vi.fn()
    store.fail({ key: 'a', text: 'a', onClose: settled })
    store.fail({ key: 'b', text: 'b', onClose: closed })
    store.settle('a')
    expect(settled).not.toHaveBeenCalled()
    store.close('b')
    store.close('b')
    expect(closed).toHaveBeenCalledOnce()
    expect(store.getState().failures).toEqual([])
  })

  // Every operation that goes well settles its key, failed before or not.
  it('wakes nobody when there was nothing to settle', () => {
    const store = createActionLineStore()
    const heard = vi.fn()
    store.subscribe(heard)
    store.settle('never-failed')
    expect(heard).not.toHaveBeenCalled()
    store.fail({ key: 'k', text: 'it broke' })
    store.settle('k')
    expect(heard).toHaveBeenCalledTimes(2)
  })

  it('announces without touching the line, for what is said in a row or a deck', () => {
    const store = createActionLineStore()
    store.announce('this deck is empty')
    expect(store.getState()).toMatchObject({
      message: null,
      failures: [],
      announcements: [{ text: 'this deck is empty' }],
    })
  })

  it('gives a text over 60 letters longer to be read', () => {
    expect(lineDuration('a'.repeat(60))).toBe(6000)
    expect(lineDuration('a'.repeat(61))).toBe(8000)
  })

  it('writes a failure to the console outside the provider, so it is never swallowed', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result } = renderHook(() => useActionLine())
    result.current.fail({ key: 'k', text: 'it broke', detail: 'EPERM' })
    expect(error).toHaveBeenCalledWith('it broke', 'EPERM')
    expect(() => result.current.say({ text: 'x', tone: 'plain' })()).not.toThrow()
    expect(result.current.getState()).toMatchObject({ message: null, failures: [] })
    error.mockRestore()
  })
})
