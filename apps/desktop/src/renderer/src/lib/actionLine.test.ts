// @vitest-environment jsdom
import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  type ActionLineStore,
  createActionLineStore,
  type LineCount,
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

  // In the line a repeat takes the place of the one before. Activity is where both times are.
  it('tells each time something failed, so Activity keeps them all', () => {
    const told = vi.fn()
    const store = createActionLineStore(told)
    store.fail({ key: 'save', text: 'not saved', why: 'disk full', detail: 'ENOSPC' })
    store.fail({ key: 'save', text: 'not saved', why: 'disk full', detail: 'ENOSPC' })
    expect(store.getState().failures).toHaveLength(1)
    expect(told.mock.calls.map(([said]) => said)).toEqual([
      { text: 'not saved', why: 'disk full', detail: 'ENOSPC' },
      { text: 'not saved', why: 'disk full', detail: 'ENOSPC' },
    ])
  })

  // One with fewer files left to put back is the same failure.
  it('does not tell again a failure that is only brought up to date', () => {
    const told = vi.fn()
    const store = createActionLineStore(told)
    store.fail({ key: 'undo', text: '2 not back' })
    store.fail({ key: 'undo', text: '1 not back', told: true })
    expect(store.getState().failures.map((f) => f.text)).toEqual(['1 not back'])
    expect(told).toHaveBeenCalledOnce()
  })

  // What failed in a section is drawn there and not in the line.
  it('tells what failed in another place without taking the line', () => {
    const told = vi.fn()
    const store = createActionLineStore(told)
    store.record({ text: 'the report was not saved' })
    expect(told).toHaveBeenCalledWith({ text: 'the report was not saved' })
    expect(store.getState().failures).toEqual([])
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

  // What it offers can still be taken for as long as nothing better is done, whatever is said
  // meanwhile.
  describe('a message that returns', () => {
    const offer = {
      text: '3 recovered',
      tone: 'done',
      action: { label: 'Reopen', run: () => {} },
      onlyWayBack: true,
      returns: true,
    } as const
    const shown = (store: ActionLineStore) => store.getState().message?.text
    const leave = (store: ActionLineStore) => store.leave(store.getState().message?.id ?? 0)

    it('takes the line again after what is said over it', () => {
      const store = createActionLineStore()
      const onGone = vi.fn()
      const takeBack = store.arrive({ ...offer, onGone })
      for (const text of ['removed 1', 'removed 2']) {
        store.say({ text, tone: 'done' })
        expect(shown(store)).toBe(text)
      }
      leave(store)
      expect(shown(store)).toBe('3 recovered')
      expect(onGone).not.toHaveBeenCalled()
      takeBack()
      expect(store.getState().message).toBeNull()
      expect(onGone).toHaveBeenCalledOnce()
    })

    it.each(['warn', 'done'] as const)('waits for the %s message that is there', (tone) => {
      const store = createActionLineStore()
      store.say({ text: 'nothing to open', tone })
      store.arrive(offer)
      expect(shown(store)).toBe('nothing to open')
      leave(store)
      expect(shown(store)).toBe('3 recovered')
    })

    it('lets the warnings go first', () => {
      const store = createActionLineStore()
      store.say({ text: 'standing', tone: 'warn' })
      store.arrive(offer)
      store.arrive({ text: 'two were left out', tone: 'warn' })
      leave(store)
      expect(shown(store)).toBe('two were left out')
      leave(store)
      expect(shown(store)).toBe('3 recovered')
    })

    it('does not come back once it is taken back while it waited', () => {
      const store = createActionLineStore()
      const takeBack = store.arrive(offer)
      store.say({ text: 'removed 1', tone: 'done' })
      takeBack()
      leave(store)
      expect(store.getState().message).toBeNull()
    })
  })

  // ⌘Z skips the clear a batch made, so a passing result would leave its rows with no way back.
  describe('a result that arrives on its own while the only way back is on the line', () => {
    const undo = { label: 'Undo', run: () => {} }
    const withOnlyWayBack = () => {
      const store = createActionLineStore()
      const onGone = vi.fn()
      const takeBack = store.say({
        text: 'converted 2',
        tone: 'done',
        action: undo,
        onlyWayBack: true,
        onGone,
      })
      return { store, onGone, takeBack }
    }
    const shown = (store: ActionLineStore) => store.getState().message?.text

    it.each(['done', 'plain'] as const)('is only read aloud when it is %s', (tone) => {
      const { store, onGone } = withOnlyWayBack()
      store.arrive({ text: 'done in rekordbox', tone })()
      expect(shown(store)).toBe('converted 2')
      expect(onGone).not.toHaveBeenCalled()
      expect(store.getState().announcements.map((a) => a.text)).toEqual(['done in rekordbox'])
    })

    it('waits when it is a warning, and takes the line once that message leaves', () => {
      const { store, takeBack } = withOnlyWayBack()
      store.arrive({ text: 'two were left out', tone: 'warn' })
      expect(shown(store)).toBe('converted 2')
      takeBack()
      expect(shown(store)).toBe('two were left out')
      store.leave(store.getState().message?.id ?? 0)
      expect(store.getState().message).toBeNull()
    })

    // Undoing the clear says «undone» right after its message leaves.
    it('brings the warning back after what is said over it, until it is closed', () => {
      const { store, takeBack } = withOnlyWayBack()
      store.arrive({ text: 'two were left out', tone: 'warn' })
      takeBack()
      const takeUndone = store.say({ text: 'undone', tone: 'plain' })
      expect(shown(store)).toBe('undone')
      takeUndone()
      expect(shown(store)).toBe('two were left out')
      store.leave(store.getState().message?.id ?? 0)
      expect(store.getState().message).toBeNull()
    })

    it('shows every warning that waited, in the order they came', () => {
      const { store, takeBack } = withOnlyWayBack()
      store.arrive({ text: 'first', tone: 'warn' })
      store.arrive({ text: 'second', tone: 'warn' })
      takeBack()
      expect(shown(store)).toBe('first')
      store.leave(store.getState().message?.id ?? 0)
      expect(shown(store)).toBe('second')
    })

    it('brings a warning back also when it lost one of its counts before it was covered', () => {
      const { store, takeBack } = withOnlyWayBack()
      const count = (testid: string): LineCount => ({
        count: 1,
        text: testid,
        grade: 'warn',
        run: () => {},
        testid,
      })
      store.arrive({ text: 'left out', tone: 'warn', counts: [count('one'), count('two')] })
      takeBack()
      store.recount('one', 0, '')
      store.say({ text: 'removed 1', tone: 'plain' })()
      expect(shown(store)).toBe('left out')
      expect(store.getState().message?.counts?.map((c) => c.testid)).toEqual(['two'])
    })

    // Both say what was left out, so neither may take the other away unread.
    it('makes a warning wait its turn behind another one, in order', () => {
      const store = createActionLineStore()
      for (const text of ['first', 'second', 'third']) store.arrive({ text, tone: 'warn' })
      for (const text of ['first', 'second', 'third']) {
        expect(shown(store)).toBe(text)
        store.leave(store.getState().message?.id ?? 0)
      }
      expect(store.getState().message).toBeNull()
    })

    // The one that waits came first, and what the DJ did is still being read.
    it('makes a warning wait behind those that wait, whatever stands on the line', () => {
      const store = createActionLineStore()
      store.arrive({ text: 'first', tone: 'warn' })
      store.arrive({ text: 'second', tone: 'warn' })
      const onGone = vi.fn()
      store.say({ text: 'removed 1', tone: 'plain', onGone })
      store.arrive({ text: 'third', tone: 'warn' })
      expect(onGone).not.toHaveBeenCalled()
      for (const text of ['removed 1', 'second', 'third']) {
        expect(shown(store)).toBe(text)
        store.leave(store.getState().message?.id ?? 0)
      }
      expect(store.getState().message).toBeNull()
    })

    // What its onGone lets go of is still needed when it comes back.
    it('tells the warning it is gone once, when it leaves for good and not when it is covered', () => {
      const { store, takeBack } = withOnlyWayBack()
      const onWarnGone = vi.fn()
      store.arrive({ text: 'two were left out', tone: 'warn', onGone: onWarnGone })
      takeBack()
      store.say({ text: 'removed 1', tone: 'plain' })()
      expect(shown(store)).toBe('two were left out')
      expect(onWarnGone).not.toHaveBeenCalled()
      store.leave(store.getState().message?.id ?? 0)
      expect(onWarnGone).toHaveBeenCalledOnce()
    })

    it('tells a warning it is gone when it is taken back before it had its turn', () => {
      const { store } = withOnlyWayBack()
      const onWarnGone = vi.fn()
      const takeWarnBack = store.arrive({ text: 'left out', tone: 'warn', onGone: onWarnGone })
      takeWarnBack()
      takeWarnBack()
      expect(onWarnGone).toHaveBeenCalledOnce()
    })

    it('takes back a warning that still waits', () => {
      const { store, takeBack } = withOnlyWayBack()
      store.arrive({ text: 'two were left out', tone: 'warn' })()
      takeBack()
      expect(store.getState().message).toBeNull()
    })

    it('leaves with what the DJ does next', () => {
      const { store, onGone } = withOnlyWayBack()
      store.say({ text: 'removed 1', tone: 'done' })
      expect(shown(store)).toBe('removed 1')
      expect(onGone).toHaveBeenCalledOnce()
    })
  })

  // Nobody asked for it at that moment, so the DJ may not have read what was left out.
  it.each(['done', 'plain'] as const)(
    'reads aloud what arrives on its own as %s and leaves a standing warning on the line',
    (tone) => {
      const store = createActionLineStore()
      const onGone = vi.fn()
      store.say({ text: 'two were left out', tone: 'warn', onGone })
      store.arrive({ text: 'done in rekordbox', tone })()
      expect(store.getState().message?.text).toBe('two were left out')
      expect(onGone).not.toHaveBeenCalled()
      expect(store.getState().announcements.map((a) => a.text)).toEqual(['done in rekordbox'])
    },
  )

  it('answers what the DJ does over a standing warning', () => {
    const store = createActionLineStore()
    store.say({ text: 'two were left out', tone: 'warn' })
    store.say({ text: 'removed 1', tone: 'done' })
    expect(store.getState().message?.text).toBe('removed 1')
  })

  it('shows what arrives on its own like any other result when ⌘Z reaches the step as well', () => {
    const store = createActionLineStore()
    store.say({ text: 'removed 1', tone: 'done', action: { label: 'Undo', run: () => {} } })
    store.arrive({ text: 'done in rekordbox', tone: 'done' })
    expect(store.getState().message?.text).toBe('done in rekordbox')
  })

  // Its rows may be gone while the message stays for its Undo.
  it('changes one count of the message, drops it with none left and leaves the message where it is', () => {
    const store = createActionLineStore()
    const onGone = vi.fn()
    const count = (testid: string): LineCount => ({
      count: 1,
      text: testid,
      grade: 'bad',
      run: () => {},
      testid,
    })
    store.say({
      text: 'converted 2',
      tone: 'plain',
      counts: [count('skipped'), count('failed')],
      onGone,
    })
    const id = store.getState().message?.id
    store.recount('skipped', 3, '3 skipped')
    expect(store.getState().message?.counts?.[0]).toMatchObject({ count: 3, text: '3 skipped' })
    store.recount('failed', 0, '')
    expect(store.getState().message?.counts?.map((c) => c.testid)).toEqual(['skipped'])
    // With none left it is a message like any other, which leaves in its time.
    store.recount('skipped', 0, '')
    expect(store.getState().message?.counts).toBeUndefined()
    expect(store.getState().message?.id).toBe(id)
    expect(onGone).not.toHaveBeenCalled()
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
