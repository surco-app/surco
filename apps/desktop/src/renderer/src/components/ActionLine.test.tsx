// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '../i18n'
import { type ActionLineStore, createActionLineStore } from '../lib/actionLine'
import { enterModal } from '../lib/modalPresence'
import { ActionLine, ActionLineAnnouncer } from './ActionLine'

let store: ActionLineStore
const copyText = vi.fn()

beforeEach(() => {
  vi.useFakeTimers()
  copyText.mockReset().mockResolvedValue(undefined)
  window.api = { copyText } as unknown as typeof window.api
  store = createActionLineStore()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const pass = (ms: number): void => act(() => void vi.advanceTimersByTime(ms))
const undo = (run = vi.fn()) => ({ label: 'Undo', run })
const shapeIn = (el: HTMLElement): string | undefined =>
  el.querySelector<HTMLElement>('[data-shape]')?.dataset.shape
// A browser says the release of the Tab key to the control it took the focus to.
const tabTo = (el: HTMLElement): void => {
  fireEvent.keyDown(document.activeElement as Element, { key: 'Tab' })
  act(() => el.focus())
  fireEvent.keyUp(el, { key: 'Tab' })
}
// The control keeps the focus of its window while the window has none.
const leaveWindow = (): void => {
  fireEvent.blur(document.activeElement as Element)
  fireEvent.blur(window)
}
const returnToWindow = (): void => {
  fireEvent.focus(window)
  fireEvent.focus(document.activeElement as Element)
}
const press = (el: HTMLElement): void => {
  fireEvent.pointerEnter(el)
  fireEvent.pointerDown(el)
  act(() => el.focus())
  fireEvent.click(el)
}
const openMenu = (): HTMLElement => {
  fireEvent.click(screen.getByTestId('action-line-failure'))
  return screen.getByTestId('action-line-failures')
}

describe('ActionLine', () => {
  // Beside the counts of a run, in a bar full of pills, there is no room for its word.
  it('has an icon for an undo beside counts, and still says what it does', () => {
    const counts = [
      { count: 2, text: '2 failed', grade: 'bad' as const, run: vi.fn(), testid: 'c' },
    ]
    render(<ActionLine store={store} />)
    act(() => {
      store.say({ text: '9 converted', tone: 'done', counts, action: { ...undo(), icon: 'undo' } })
    })
    const button = screen.getByTestId('action-line-action')
    expect(within(button).getByTestId('action-line-undo-icon')).toBeInTheDocument()
    expect(button).toHaveAccessibleName('Undo')
    act(
      () =>
        void store.say({ text: '2 removed', tone: 'done', action: { ...undo(), icon: 'undo' } }),
    )
    expect(screen.queryByTestId('action-line-undo-icon')).toBeNull()
  })

  it('draws nothing with nothing to say, so the bar is as it was', () => {
    const { container } = render(<ActionLine store={store} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('a message without an action leaves after 6 s, 8 s past 60 letters', () => {
    render(<ActionLine store={store} />)
    act(() => void store.say({ text: 'short', tone: 'plain' }))
    pass(5999)
    expect(screen.getByTestId('action-line')).toHaveTextContent('short')
    pass(1)
    expect(screen.queryByTestId('action-line')).toBeNull()
    act(() => void store.say({ text: 'a'.repeat(61), tone: 'plain' }))
    pass(7999)
    expect(screen.getByTestId('action-line')).toBeInTheDocument()
    pass(1)
    expect(screen.queryByTestId('action-line')).toBeNull()
  })

  // The line is drawn again when a section fills the window; what already left must not return.
  it('a message that left is gone from the store too, so another place does not say it again', () => {
    render(<ActionLine store={store} />)
    act(() => void store.say({ text: 'short', tone: 'plain' }))
    expect(store.getState().message).not.toBeNull()
    pass(6000)
    expect(store.getState().message).toBeNull()
  })

  it('a second message gets its whole time, not what was left of the first', () => {
    render(<ActionLine store={store} />)
    act(() => void store.say({ text: 'first', tone: 'plain' }))
    pass(5000)
    act(() => void store.say({ text: 'second', tone: 'plain' }))
    pass(5999)
    expect(screen.getByTestId('action-line')).toHaveTextContent('second')
    pass(1)
    expect(screen.queryByTestId('action-line')).toBeNull()
  })

  it('the clock stops under the pointer and where the Tab key took the focus', () => {
    render(<ActionLine store={store} />)
    act(() => {
      store.fail({ key: 'f', text: 'it broke' })
      store.say({ text: 'short', tone: 'plain' })
    })
    const line = screen.getByTestId('action-line')
    pass(5000)
    fireEvent.pointerEnter(line)
    pass(60_000)
    expect(line).toHaveTextContent('short')
    fireEvent.pointerLeave(line)
    pass(900)
    tabTo(screen.getByTestId('action-line-failure'))
    pass(60_000)
    expect(line).toHaveTextContent('short')
    act(() => screen.getByTestId('action-line-failure').blur())
    pass(100)
    expect(store.getState().message).toBeNull()
  })

  // The button pressed goes away with its message and the browser sends no blur for it.
  it('the clock runs for what comes after an action pressed with the keyboard', () => {
    render(<ActionLine store={store} />)
    act(() => {
      store.fail({ key: 'f', text: 'it broke' })
      store.say({
        text: 'removed',
        tone: 'done',
        action: undo(vi.fn(() => void store.say({ text: 'back', tone: 'plain' }))),
      })
    })
    tabTo(screen.getByTestId('action-line-action'))
    fireEvent.click(screen.getByTestId('action-line-action'))
    expect(screen.getByTestId('action-line')).toHaveTextContent('back')
    pass(6000)
    expect(store.getState().message).toBeNull()
  })

  it('the clock waits while a window covers the bar, or the message would leave unseen', () => {
    const { container } = render(<ActionLine store={store} />)
    act(() => void store.say({ text: 'short', tone: 'plain' }))
    pass(5000)
    container.setAttribute('inert', '')
    let leave = (): void => {}
    act(() => {
      leave = enterModal()
    })
    pass(60_000)
    expect(screen.getByTestId('action-line')).toBeInTheDocument()
    container.removeAttribute('inert')
    act(() => leave())
    pass(1000)
    expect(screen.queryByTestId('action-line')).toBeNull()
  })

  // A section at full window counts as a window, and there the line is drawn inside it.
  it('the clock runs when the line is inside the window that is open', () => {
    render(<ActionLine store={store} />)
    let leave = (): void => {}
    act(() => {
      leave = enterModal()
      store.say({ text: 'short', tone: 'plain' })
    })
    pass(5999)
    expect(screen.getByTestId('action-line')).toHaveTextContent('short')
    pass(1)
    expect(screen.queryByTestId('action-line')).toBeNull()
    act(() => leave())
  })

  // The section at full window was already the open window, so one more says nothing new by
  // itself: what tells is that the line went out of reach.
  it('the clock waits when a window opens over the section the line is drawn in', () => {
    const { container } = render(<ActionLine store={store} />)
    let leaveSection = (): void => {}
    let leaveDialog = (): void => {}
    act(() => {
      leaveSection = enterModal()
      store.say({ text: 'short', tone: 'plain' })
    })
    pass(5000)
    container.setAttribute('inert', '')
    act(() => {
      leaveDialog = enterModal()
    })
    pass(60_000)
    expect(store.getState().message).not.toBeNull()
    container.removeAttribute('inert')
    act(() => leaveDialog())
    pass(999)
    expect(store.getState().message).not.toBeNull()
    pass(1)
    expect(store.getState().message).toBeNull()
    act(() => leaveSection())
  })

  // A save mounts the cue editor anew and every track of a review draws its own heading: a
  // message that began again each time would never leave, and would blink at every step.
  describe('when the line is drawn again in another place', () => {
    const move = (from: { unmount: () => void }): ReturnType<typeof render> => {
      from.unmount()
      return render(<ActionLine store={store} />)
    }
    const arrives = (text: string): boolean => screen.getByText(text).closest('[data-new]') !== null

    it('a message goes on with the time it had left', () => {
      const first = render(<ActionLine store={store} />)
      act(() => void store.say({ text: 'short', tone: 'plain' }))
      pass(4000)
      const second = move(first)
      pass(1000)
      move(second)
      pass(999)
      expect(store.getState().message).not.toBeNull()
      pass(1)
      expect(store.getState().message).toBeNull()
    })

    it('what was already on screen does not arrive again, and what comes next does', () => {
      const first = render(<ActionLine store={store} />)
      act(() => void store.say({ text: 'short', tone: 'plain' }))
      expect(arrives('short')).toBe(true)
      // Passing over it draws the line again and must not cut the arrival short.
      fireEvent.pointerEnter(screen.getByTestId('action-line'))
      expect(arrives('short')).toBe(true)
      const second = move(first)
      expect(arrives('short')).toBe(false)
      act(() => void store.say({ text: 'next', tone: 'plain' }))
      expect(arrives('next')).toBe(true)
      act(() => {
        store.leave(store.getState().message?.id ?? 0)
        store.fail({ key: 'f', text: 'it broke' })
      })
      expect(arrives('it broke')).toBe(true)
      move(second)
      expect(arrives('it broke')).toBe(false)
    })

    it('a count that went down does not make its message arrive again', () => {
      const first = render(<ActionLine store={store} />)
      const count = { count: 2, text: '2 failed', grade: 'bad' as const, run: vi.fn() }
      act(
        () =>
          void store.say({ text: 'run', tone: 'done', counts: [{ ...count, testid: 'failed' }] }),
      )
      const drawn = screen.getByText('run')
      act(() => store.recount('failed', 1, '1 failed'))
      expect(screen.getByText('run')).toBe(drawn)
      move(first)
      expect(arrives('run')).toBe(false)
    })

    it('a warning that comes back once what covered it has gone does not arrive twice', () => {
      render(<ActionLine store={store} />)
      act(() => {
        store.say({ text: 'removed', tone: 'done', action: undo(), onlyWayBack: true })
        store.arrive({ text: 'left out', tone: 'warn' })
        store.leave(store.getState().message?.id ?? 0)
      })
      expect(arrives('left out')).toBe(true)
      act(() => void store.say({ text: 'other', tone: 'plain' }))
      act(() => store.leave(store.getState().message?.id ?? 0))
      expect(arrives('left out')).toBe(false)
    })

    // Tried again with the same end, a still line would read as a button that does nothing.
    it('a failure that happens again arrives again and keeps the focus on its button', () => {
      const first = render(<ActionLine store={store} />)
      const again = (): void =>
        store.fail({ key: 'a', text: 'it broke', action: { label: 'Retry', run: again } })
      act(again)
      move(first)
      expect(arrives('it broke')).toBe(false)
      const retry = screen.getByTestId('action-line-action')
      act(() => retry.focus())
      fireEvent.click(retry)
      expect(arrives('it broke')).toBe(true)
      expect(screen.getByTestId('action-line-action')).toBe(retry)
      expect(retry).toHaveFocus()
    })

    // The mark that starts the animation is already there, so it has to go for it to run again.
    it('a failure that happens twice where it arrived arrives both times', () => {
      render(<ActionLine store={store} />)
      act(() => store.fail({ key: 'a', text: 'it broke' }))
      const seen = new MutationObserver(() => {})
      seen.observe(screen.getByTestId('action-line-failed'), { attributeFilter: ['data-new'] })
      act(() => store.fail({ key: 'a', text: 'it broke' }))
      expect(seen.takeRecords()).toHaveLength(2)
      expect(arrives('it broke')).toBe(true)
      seen.disconnect()
    })

    it('a failure arrives over the one before, and not when a message gives it the line back', () => {
      render(<ActionLine store={store} />)
      act(() => store.fail({ key: 'a', text: 'first broke' }))
      const ground = screen.getByTestId('action-line-failed')
      act(() => store.fail({ key: 'b', text: 'second broke' }))
      expect(screen.getByTestId('action-line-failed')).not.toBe(ground)
      expect(arrives('second broke')).toBe(true)
      const second = screen.getByTestId('action-line-failed')
      act(() => void store.say({ text: 'removed', tone: 'plain' }))
      act(() => store.leave(store.getState().message?.id ?? 0))
      expect(screen.getByTestId('action-line-failed')).toBe(second)
    })
  })

  it('a message with an action never leaves on its own', () => {
    render(<ActionLine store={store} />)
    act(() => void store.say({ text: 'removed', tone: 'done', action: undo() }))
    pass(3_600_000)
    expect(screen.getByTestId('action-line-action')).toBeInTheDocument()
  })

  it('a used action takes its message with it, so one step is not undone twice', () => {
    const run = vi.fn()
    render(<ActionLine store={store} />)
    act(() => void store.say({ text: 'removed', tone: 'done', action: undo(run) }))
    fireEvent.click(screen.getByTestId('action-line-action'))
    expect(run).toHaveBeenCalledOnce()
    expect(screen.queryByTestId('action-line')).toBeNull()
  })

  describe('with counts of what a run left out', () => {
    const skipped = { count: 2, text: '2 skipped', grade: 'warn' as const, testid: 'skipped' }
    const failed = { count: 1, text: '1 failed', grade: 'bad' as const, testid: 'failed' }

    it('each leads to its rows and leaves the message where it was', () => {
      const run = vi.fn()
      render(<ActionLine store={store} />)
      act(() => {
        store.say({ text: '12 converted', tone: 'plain', counts: [{ ...failed, run }] })
      })
      fireEvent.click(screen.getByTestId('failed'))
      expect(run).toHaveBeenCalledTimes(1)
      expect(screen.getByTestId('failed')).toBeInTheDocument()
    })

    it('stays until something else is said, or the way to those rows would go', () => {
      render(<ActionLine store={store} />)
      act(() => {
        store.say({ text: '12 converted', tone: 'plain', counts: [{ ...skipped, run: vi.fn() }] })
      })
      pass(60_000)
      expect(screen.getByTestId('skipped')).toBeInTheDocument()
    })

    // One failed track among fourteen must not make the whole run read as a failure.
    it('keep their grade to themselves, on a message that says what went well', () => {
      render(<ActionLine store={store} />)
      act(() => {
        store.say({
          text: '12 converted',
          tone: 'done',
          testid: 'run',
          counts: [
            { ...skipped, run: vi.fn() },
            { ...failed, run: vi.fn() },
          ],
        })
      })
      const run = screen.getByTestId('run')
      expect(run).toHaveAttribute('data-tone', 'done')
      expect(shapeIn(run)).toBe('check')
      const tint = (id: string) =>
        within(screen.getByTestId(id)).getByTestId('action-line-count').dataset.tone
      expect(tint('skipped')).toBe('warn')
      expect(tint('failed')).toBe('bad')
    })

    it('are told apart by the shape of their mark and read whole when only that is drawn', () => {
      render(<ActionLine store={store} />)
      act(() => {
        store.say({
          text: '12 converted',
          tone: 'plain',
          counts: [
            { ...skipped, run: vi.fn() },
            { ...failed, run: vi.fn() },
          ],
        })
      })
      expect(shapeIn(screen.getByTestId('skipped'))).toBe('triangle')
      expect(shapeIn(screen.getByTestId('failed'))).toBe('circle')
      expect(screen.getByTestId('failed')).toHaveAccessibleName('1 failed')
    })

    it('are read aloud with the message', () => {
      render(<ActionLineAnnouncer store={store} />)
      act(() => {
        store.say({ text: '12 converted', tone: 'plain', counts: [{ ...failed, run: vi.fn() }] })
      })
      expect(screen.getByText('12 converted · 1 failed')).toBeInTheDocument()
    })
  })

  it('a warning without an action stays until it is closed, so what was left out is seen', () => {
    render(<ActionLine store={store} />)
    act(() => void store.say({ text: 'none added', tone: 'warn' }))
    pass(3_600_000)
    expect(screen.getByTestId('action-line')).toHaveTextContent('none added')
    fireEvent.click(screen.getByTestId('action-line-close'))
    expect(screen.queryByTestId('action-line')).toBeNull()
  })

  // Behind a message that never leaves on its own it would wait for ever.
  describe('with a warning waiting for the only way back to leave', () => {
    const waiting = () => {
      render(<ActionLine store={store} />)
      act(() => {
        store.say({ text: 'converted 2', tone: 'done', action: undo(), onlyWayBack: true })
        store.arrive({ text: 'two were left out', tone: 'warn' })
      })
    }
    const line = () => screen.getByTestId('action-line')

    it('takes the line when the button of that message is used', () => {
      waiting()
      fireEvent.click(screen.getByTestId('action-line-action'))
      expect(line()).toHaveTextContent('two were left out')
    })

    it('does not start its time over when one of its counts goes down', () => {
      waiting()
      const count = { count: 2, text: '2', grade: 'bad' as const, run: vi.fn(), testid: 'x' }
      act(() => void store.say({ text: 'converted 1', tone: 'plain', counts: [count] }))
      pass(5000)
      act(() => store.recount('x', 1, '1'))
      pass(999)
      expect(line()).toHaveTextContent('converted 1')
      pass(1)
      expect(line()).toHaveTextContent('two were left out')
    })

    it('leaves that message all the time it needs', () => {
      waiting()
      pass(3_600_000)
      expect(line()).toHaveTextContent('converted 2')
    })

    it.each([
      ['an action', { action: undo() }],
      [
        'counts',
        { counts: [{ count: 1, text: 'x', grade: 'bad' as const, run: vi.fn(), testid: 'x' }] },
      ],
    ])('gives what the DJ did next, with %s, only its own time', (_, over) => {
      waiting()
      act(() => void store.say({ text: 'removed 1', tone: 'done', ...over }))
      pass(5999)
      expect(line()).toHaveTextContent('removed 1')
      pass(1)
      expect(line()).toHaveTextContent('two were left out')
      fireEvent.click(screen.getByTestId('action-line-close'))
      expect(screen.queryByTestId('action-line')).toBeNull()
    })
  })

  // The owner took a warning for one more button of the bar: tone and shape tell it at a glance,
  // and a message that did nothing claims neither.
  it.each([
    ['done', 'check'],
    ['warn', 'triangle'],
    ['plain', undefined],
  ] as const)('a %s message has the ground and the mark of its tone', (tone, shape) => {
    render(<ActionLine store={store} />)
    act(() => void store.say({ text: 'said', tone, testid: 'said' }))
    expect(screen.getByTestId('said')).toHaveAttribute('data-tone', tone)
    expect(shapeIn(screen.getByTestId('said'))).toBe(shape)
  })

  it('a failure keeps its red to itself beside a message that went well', () => {
    render(<ActionLine store={store} />)
    act(() => store.fail({ key: 'f', text: 'it broke' }))
    const ground = screen.getByTestId('action-line-failed')
    expect(ground).toHaveAttribute('data-tone', 'bad')
    expect(shapeIn(ground)).toBe('circle')
    expect(ground).toContainElement(screen.getByTestId('action-line-close'))
    act(() => void store.say({ text: 'removed', tone: 'done', testid: 'said', action: undo() }))
    expect(screen.getByTestId('action-line-failed')).toHaveAttribute('data-tone', 'bad')
    expect(screen.getByTestId('action-line-failed')).not.toContainElement(
      screen.getByTestId('said'),
    )
    expect(screen.getByTestId('said')).toHaveAttribute('data-tone', 'done')
  })

  it('a failure shrinks to its mark and leaves the action pressable', () => {
    const run = vi.fn()
    render(<ActionLine store={store} />)
    act(() => {
      store.fail({ key: 'f', text: 'it broke', detail: 'EPERM /a.wav' })
      store.say({ text: 'removed', tone: 'done', action: undo(run) })
    })
    const mark = screen.getByTestId('action-line-failure')
    expect(mark).toHaveAccessibleName('it broke')
    expect(mark).toHaveTextContent('')
    expect(screen.getByTestId('action-line')).toHaveTextContent('removed')
    const menu = openMenu()
    expect(menu).toHaveTextContent('it broke')
    expect(menu).toHaveTextContent('EPERM /a.wav')
    fireEvent.click(within(menu).getByTestId('action-line-copy'))
    expect(copyText).toHaveBeenCalledWith('it broke\nEPERM /a.wav')
    fireEvent.click(screen.getByTestId('action-line-action'))
    expect(run).toHaveBeenCalledOnce()
    expect(screen.getByTestId('action-line-failure')).toHaveTextContent('it broke')
  })

  it('a failure stays until it is closed or settled', () => {
    const onClose = vi.fn()
    render(<ActionLine store={store} />)
    act(() => store.fail({ key: 'f', text: 'it broke', onClose }))
    pass(3_600_000)
    expect(screen.getByTestId('action-line-failure')).toHaveTextContent('it broke')
    fireEvent.click(screen.getByTestId('action-line-close'))
    expect(onClose).toHaveBeenCalledOnce()
    expect(screen.queryByTestId('action-line')).toBeNull()
    act(() => store.fail({ key: 'f', text: 'it broke', onClose }))
    act(() => store.settle('f'))
    expect(screen.queryByTestId('action-line')).toBeNull()
    expect(onClose).toHaveBeenCalledOnce()
  })

  // Trying again may fail again, and only the operation knows when it went well.
  it('a failure stays while its action is tried again', () => {
    const run = vi.fn()
    render(<ActionLine store={store} />)
    act(() => store.fail({ key: 'f', text: 'it broke', action: { label: 'Retry', run } }))
    fireEvent.click(screen.getByTestId('action-line-action'))
    expect(run).toHaveBeenCalledOnce()
    expect(screen.getByTestId('action-line-failure')).toHaveTextContent('it broke')
  })

  it('two failures share one mark and the menu lists both', () => {
    render(<ActionLine store={store} />)
    act(() => {
      store.fail({ key: 'a', text: 'first broke' })
      store.fail({ key: 'b', text: 'second broke' })
      store.say({ text: 'removed', tone: 'done' })
    })
    expect(screen.getAllByTestId('action-line-failure')).toHaveLength(1)
    expect(screen.getByTestId('action-line-failure')).toHaveAccessibleName(
      i18n.t('header.failures', { count: 2 }),
    )
    const menu = openMenu()
    expect(menu).toHaveTextContent('first broke')
    expect(menu).toHaveTextContent('second broke')
    fireEvent.click(within(menu).getAllByTestId('action-line-close')[0])
    expect(store.getState().failures.map((f) => f.key)).toEqual(['a'])
  })

  // One line says what happened. Why, and what the system said, are for whoever asks.
  it('a failure says what happened in the line and why in its menu, and Copy takes it all', () => {
    render(<ActionLine store={store} />)
    act(() =>
      store.fail({
        key: 'settings',
        text: 'Settings not saved',
        why: 'The disk is full',
        detail: 'ENOSPC',
      }),
    )
    expect(screen.getByTestId('action-line-failed')).toHaveTextContent(/^Settings not saved$/)
    const menu = openMenu()
    expect(within(menu).getByTestId('failure-what')).toHaveTextContent(/^Settings not saved$/)
    expect(within(menu).getByTestId('failure-why')).toHaveTextContent(/^The disk is full$/)
    expect(menu).toHaveTextContent('ENOSPC')
    fireEvent.click(within(menu).getByTestId('action-line-copy'))
    expect(copyText).toHaveBeenCalledWith('Settings not saved\nThe disk is full\nENOSPC')
  })

  // The menu leads to its window; whoever copies it to ask for help needs all of it.
  it('a failure whose action opens its instructions copies them, and does not draw them', () => {
    render(<ActionLine store={store} />)
    act(() => store.fail({ key: 'unknown', text: 'Not saved', whole: '1. Put the copy back' }))
    const menu = openMenu()
    expect(menu).not.toHaveTextContent('Put the copy back')
    fireEvent.click(within(menu).getByTestId('action-line-copy'))
    expect(copyText).toHaveBeenCalledWith('Not saved\n1. Put the copy back')
  })

  it('the menu closes with Escape and with a press outside, like the other menus of the bar', () => {
    render(<ActionLine store={store} />)
    act(() => store.fail({ key: 'f', text: 'it broke' }))
    openMenu()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByTestId('action-line-failures')).toBeNull()
    openMenu()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByTestId('action-line-failures')).toBeNull()
  })

  // The menu hangs inside the line. A browser says neither blur nor leave for what is taken away
  // with the focus or the pointer in it, and the message would stay for good.
  describe('the clock runs again once the failures menu goes with what was in use', () => {
    const openOver = (): HTMLElement => {
      render(<ActionLine store={store} />)
      act(() => {
        store.fail({ key: 'f', text: 'it broke' })
        store.fail({ key: 'g', text: 'it broke too' })
        store.say({ text: 'short', tone: 'plain' })
      })
      return openMenu()
    }
    const expectToLeave = (): void => {
      expect(store.getState().message).not.toBeNull()
      pass(6000)
      expect(store.getState().message).toBeNull()
    }

    it('after Copy and a press outside', () => {
      const [copy] = within(openOver()).getAllByTestId('action-line-copy')
      tabTo(copy)
      fireEvent.click(copy)
      pass(6000)
      fireEvent.pointerDown(document.body)
      expectToLeave()
    })

    it('after Escape with the focus in the menu', () => {
      const [copy] = within(openOver()).getAllByTestId('action-line-copy')
      tabTo(copy)
      pass(6000)
      fireEvent.keyDown(document, { key: 'Escape' })
      expectToLeave()
    })

    it('after Escape with the pointer over the menu', () => {
      const [copy] = within(openOver()).getAllByTestId('action-line-copy')
      fireEvent.pointerEnter(copy)
      pass(6000)
      fireEvent.keyDown(document, { key: 'Escape' })
      expectToLeave()
    })

    it('after closing a failure whose row was under the pointer', () => {
      const [close] = within(openOver()).getAllByTestId('action-line-close')
      fireEvent.pointerEnter(close)
      pass(6000)
      fireEvent.click(close)
      expectToLeave()
    })
  })

  it('the clock runs again when the failure whose mark had the focus is settled', () => {
    render(<ActionLine store={store} />)
    act(() => {
      store.fail({ key: 'f', text: 'it broke' })
      store.say({ text: 'short', tone: 'plain' })
    })
    tabTo(screen.getByTestId('action-line-failure'))
    pass(6000)
    act(() => store.settle('f'))
    expect(store.getState().message).not.toBeNull()
    pass(6000)
    expect(store.getState().message).toBeNull()
  })

  // Only the pointer on the line, or a person who came with the keyboard, is somebody reading.
  describe('the focus stops the clock only when a person brought it with the keyboard', () => {
    let mark: HTMLElement
    const start = (): void => {
      render(<ActionLine store={store} />)
      act(() => {
        store.fail({ key: 'f', text: 'it broke' })
        store.say({ text: 'short', tone: 'plain' })
      })
      mark = screen.getByTestId('action-line-failure')
    }
    const handBackToMark = (): void => {
      const copy = within(openMenu()).getByTestId('action-line-copy')
      act(() => copy.focus())
      fireEvent.keyDown(copy, { key: 'Escape' })
      expect(mark).toHaveFocus()
    }
    const expectStopped = (): void => {
      pass(60_000)
      expect(store.getState().message).not.toBeNull()
    }
    const expectRunning = (): void => {
      expect(store.getState().message).not.toBeNull()
      pass(6000)
      expect(store.getState().message).toBeNull()
    }

    it('so another app and back after a hand-back does not keep the message', () => {
      start()
      handBackToMark()
      leaveWindow()
      returnToWindow()
      expectRunning()
    })

    it('so who tabbed there finds it still stopped after another app and back', () => {
      start()
      tabTo(mark)
      leaveWindow()
      expectStopped()
      returnToWindow()
      expectStopped()
    })

    it('so pressing the mark twice does not keep the message', () => {
      start()
      press(mark)
      press(mark)
      expect(screen.queryByTestId('action-line-failures')).toBeNull()
      fireEvent.pointerLeave(screen.getByTestId('action-line'))
      expectRunning()
    })

    it('so pressing the mark and then Escape does not keep the message', () => {
      start()
      press(mark)
      fireEvent.keyDown(mark, { key: 'Escape' })
      fireEvent.keyUp(mark, { key: 'Escape' })
      fireEvent.pointerLeave(screen.getByTestId('action-line'))
      expectRunning()
    })

    it('so tabbing away from a handed-back mark and back to it stops it', () => {
      start()
      handBackToMark()
      const next = document.body.appendChild(document.createElement('button'))
      tabTo(next)
      pass(5000)
      tabTo(mark)
      expectStopped()
      next.remove()
    })

    it('so a shortcut with Tab on a handed-back mark does not count as coming to it', () => {
      start()
      handBackToMark()
      fireEvent.keyDown(mark, { key: 'Tab', ctrlKey: true })
      fireEvent.keyUp(mark, { key: 'Tab', ctrlKey: true })
      expectRunning()
    })

    it('so letting go of the modifier of that shortcut first does not count either', () => {
      start()
      handBackToMark()
      fireEvent.keyDown(mark, { key: 'Tab', ctrlKey: true })
      fireEvent.keyUp(mark, { key: 'Tab' })
      expectRunning()
    })

    // Alt+Tab or Cmd+Tab with the modifier let go first: the window only sees the Tab go up.
    it('so the Tab that brought the window back does not count, pressed in another app', () => {
      start()
      handBackToMark()
      leaveWindow()
      returnToWindow()
      fireEvent.keyUp(mark, { key: 'Tab' })
      expectRunning()
    })

    it('so a Tab pressed here and released in another app is forgotten', () => {
      start()
      handBackToMark()
      fireEvent.keyDown(mark, { key: 'Tab' })
      leaveWindow()
      returnToWindow()
      fireEvent.keyUp(mark, { key: 'Tab' })
      expectRunning()
    })

    it('so a Tab released outside the line does not count for the next release', () => {
      start()
      const next = document.body.appendChild(document.createElement('button'))
      tabTo(next)
      act(() => mark.focus())
      fireEvent.keyUp(mark, { key: 'Tab' })
      expectRunning()
      next.remove()
    })

    it('and listens to the window only while there is something to say', () => {
      const added = vi.spyOn(window, 'addEventListener')
      const removed = vi.spyOn(window, 'removeEventListener')
      const of = (spy: typeof added | typeof removed): string[] =>
        spy.mock.calls
          .map(([type]) => type as string)
          .filter((type) => ['keydown', 'keyup', 'blur'].includes(type))
          .sort()
      const { unmount } = render(<ActionLine store={store} />)
      expect(of(added)).toEqual([])
      act(() => void store.say({ text: 'short', tone: 'plain' }))
      expect(of(added)).toEqual(['blur', 'keydown', 'keyup'])
      unmount()
      expect(of(removed)).toEqual(['blur', 'keydown', 'keyup'])
      added.mockRestore()
      removed.mockRestore()
    })
  })

  it('the clock stays stopped when the menu closes under a pointer that is still on the mark', () => {
    render(<ActionLine store={store} />)
    act(() => {
      store.fail({ key: 'f', text: 'it broke' })
      store.say({ text: 'short', tone: 'plain' })
    })
    fireEvent.pointerEnter(screen.getByTestId('action-line-failure'))
    openMenu()
    fireEvent.click(screen.getByTestId('action-line-failure'))
    pass(20000)
    expect(store.getState().message).not.toBeNull()
  })

  // Left on the page, the keyboard would start again from the top of the window.
  describe('gives the focus back to the mark, so the keyboard keeps its place', () => {
    const fail = (): void => {
      render(<ActionLine store={store} />)
      act(() => {
        store.fail({ key: 'f', text: 'it broke' })
        store.fail({ key: 'g', text: 'it broke too' })
      })
    }

    it('when Escape closes the menu from inside', () => {
      fail()
      const [copy] = within(openMenu()).getAllByTestId('action-line-copy')
      act(() => copy.focus())
      fireEvent.keyDown(document, { key: 'Escape' })
      expect(screen.getByTestId('action-line-failure')).toHaveFocus()
    })

    it('when a failure is closed in the menu and another is left', () => {
      fail()
      const [close] = within(openMenu()).getAllByTestId('action-line-close')
      act(() => close.focus())
      fireEvent.click(close)
      expect(screen.getByTestId('action-line-failures')).toBeInTheDocument()
      expect(screen.getByTestId('action-line-failure')).toHaveFocus()
    })

    it('when a message takes the place of the button that had it', () => {
      fail()
      act(() => screen.getByTestId('action-line-close').focus())
      act(() => void store.say({ text: 'short', tone: 'plain' }))
      expect(screen.queryByTestId('action-line-close')).toBeNull()
      expect(screen.getByTestId('action-line-failure')).toHaveFocus()
    })

    it('when the button goes while another app is in front', () => {
      fail()
      act(() => screen.getByTestId('action-line-close').focus())
      leaveWindow()
      act(() => void store.say({ text: 'short', tone: 'plain' }))
      expect(screen.getByTestId('action-line-failure')).toHaveFocus()
    })

    it('but not when it had already gone somewhere else', () => {
      fail()
      const [copy] = within(openMenu()).getAllByTestId('action-line-copy')
      const elsewhere = document.body.appendChild(document.createElement('button'))
      act(() => copy.focus())
      act(() => elsewhere.focus())
      fireEvent.keyDown(document, { key: 'Escape' })
      expect(elsewhere).toHaveFocus()
      elsewhere.remove()
    })

    it('but not when a press on an empty place had already taken it', () => {
      fail()
      const [copy] = within(openMenu()).getAllByTestId('action-line-copy')
      act(() => copy.focus())
      act(() => copy.blur())
      fireEvent.keyDown(document, { key: 'Escape' })
      expect(document.body).toHaveFocus()
    })
  })

  it('shows the whole text on hover only when the bar cuts it', () => {
    render(<ActionLine store={store} />)
    act(() => void store.say({ text: 'a long text', tone: 'done', action: undo() }))
    const text = screen.getByText('a long text')
    fireEvent.keyDown(window, { key: 'Tab' })
    act(() => screen.getByTestId('action-line-action').focus())
    expect(screen.queryByRole('tooltip')).toBeNull()
    act(() => screen.getByTestId('action-line-action').blur())
    Object.defineProperty(text, 'scrollWidth', { value: 300 })
    Object.defineProperty(text, 'clientWidth', { value: 100 })
    fireEvent.keyDown(window, { key: 'Tab' })
    act(() => screen.getByTestId('action-line-action').focus())
    expect(screen.getByRole('tooltip')).toHaveTextContent('a long text')
  })
})

describe('ActionLineAnnouncer', () => {
  // The region reads what changes in it, so each row put right would read the summary whole.
  it('does not say a message again when one of its counts goes down or leaves', () => {
    render(<ActionLineAnnouncer store={store} />)
    const count = (testid: string) => ({
      count: 2,
      text: `2 ${testid}`,
      grade: 'bad' as const,
      run: vi.fn(),
      testid,
    })
    act(
      () =>
        void store.say({ text: 'converted 1', tone: 'plain', counts: [count('x'), count('y')] }),
    )
    const said = screen.getByTestId('action-line-live').textContent
    expect(said).toContain('2 x')
    act(() => store.recount('x', 1, '1 x'))
    expect(screen.getByTestId('action-line-live').textContent).toBe(said)
    act(() => store.recount('y', 0, '0 y'))
    expect(screen.getByTestId('action-line-live').textContent).toBe(said)
  })

  it('one live region reads messages, failures and announcements', () => {
    const { container } = render(
      <>
        <ActionLine store={store} />
        <ActionLineAnnouncer store={store} />
      </>,
    )
    const live = screen.getByTestId('action-line-live')
    expect(live).toBeEmptyDOMElement()
    act(() => {
      store.say({ text: 'removed', tone: 'done' })
      store.fail({ key: 'f', text: 'it broke' })
      store.announce('deck A is empty')
      store.announce('deck B is empty')
    })
    for (const said of ['removed', 'it broke', 'deck A is empty', 'deck B is empty'])
      expect(live).toHaveTextContent(said)
    expect(container.querySelectorAll('[aria-live], [role="status"], [role="alert"]')).toHaveLength(
      1,
    )
  })

  it('reads aloud why something failed, which a mark and a menu only show', () => {
    render(<ActionLineAnnouncer store={store} />)
    act(() => store.fail({ key: 'f', text: 'Settings not saved', why: 'The disk is full' }))
    expect(screen.getByTestId('action-line-live')).toHaveTextContent(
      'Settings not saved · The disk is full',
    )
  })

  // A live region reads what is added to it: the same words in the same node are silence.
  it('says the same words again when the same thing happens twice', () => {
    render(<ActionLineAnnouncer store={store} />)
    act(() => void store.say({ text: 'removed', tone: 'done' }))
    const first = screen.getByText('removed')
    act(() => void store.say({ text: 'removed', tone: 'done' }))
    expect(screen.getByText('removed')).not.toBe(first)
  })

  it('forgets old announcements, so the region does not grow all night', () => {
    render(<ActionLineAnnouncer store={store} />)
    act(() => {
      for (let i = 0; i < 20; i++) store.announce(`row ${i}`)
    })
    expect(screen.getByTestId('action-line-live').childElementCount).toBeLessThan(20)
    expect(screen.getByTestId('action-line-live')).toHaveTextContent('row 19')
  })
})
