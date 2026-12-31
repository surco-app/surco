// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type React from 'react'
import { useRef, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import { cycleRegion } from '../lib/keymap'
import { Tooltip } from './Tooltip'
import { useFocusTrap } from './useFocusTrap'
import { ViewMenu } from './ViewMenu'

afterEach(cleanup)

// The last input outlives a test, and only a focus that Tab brings raises the tooltip.
beforeEach(() => {
  fireEvent.keyDown(document.body, { key: 'Tab' })
})

function renderTooltip() {
  return render(
    <button type="button" data-testid="trigger">
      Go
      <Tooltip label="Helpful hint" />
    </button>,
  )
}

describe('Tooltip showIf', () => {
  it('stays hidden when its trigger says there is nothing to reveal', () => {
    vi.useFakeTimers()
    try {
      render(
        <button type="button" data-testid="trigger">
          Go
          <Tooltip label="Helpful hint" showIf={() => false} />
        </button>,
      )
      const trigger = screen.getByTestId('trigger')
      fireEvent.pointerEnter(trigger, { clientX: 1, clientY: 1 })
      act(() => {
        vi.advanceTimersByTime(500)
      })
      expect(screen.queryByRole('tooltip')).toBeNull()
      fireEvent.focusIn(trigger)
      expect(screen.queryByRole('tooltip')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('Tooltip pointer listeners', () => {
  // A tooltip costs whatever it binds, times every row on screen. The track list carries
  // seven of them per row, so binding the full cursor-tracking machinery up front cost ~42
  // listeners a row — around 21,000 across a 500-track crate, every one of them idle,
  // because a pointer is only ever over one row at a time. So the resting cost is a single
  // pointerenter, and the tracking listeners are bound on the row the cursor actually
  // reaches. Focus stays bound eagerly: a keyboard user never fires pointerenter, and the
  // unmount-cleanup has to be able to close a tooltip the focus opened.
  it('binds the cursor-tracking listeners only once the pointer arrives', () => {
    // Spy on the prototype so the bindings made inside the mount effect are caught, then
    // keep only the ones aimed at this trigger — jsdom binds plenty of its own elsewhere.
    const add = vi.spyOn(HTMLElement.prototype, 'addEventListener')
    render(
      <button type="button" data-testid="trigger">
        Go
        <Tooltip label="Helpful hint" />
      </button>,
    )
    const trigger = screen.getByTestId('trigger')
    const boundOnTrigger = (): string[] =>
      add.mock.calls
        .filter((_, i) => add.mock.contexts[i] === trigger)
        .map(([type]) => type as string)

    // At rest: nothing follows the cursor, but focus already works — a keyboard user never
    // fires pointerenter, and the tooltip has to surface for them too.
    expect(boundOnTrigger()).not.toContain('pointermove')
    expect(boundOnTrigger()).toContain('focusin')
    expect(boundOnTrigger()).toContain('pointerenter')

    fireEvent.pointerEnter(trigger)

    expect(boundOnTrigger()).toContain('pointermove')
    add.mockRestore()
  })
})

describe('Tooltip', () => {
  // The listeners are the only thing that ever hid the tooltip, so a trigger that
  // disappears while it is up (its section folds, the view switches) used to strand
  // the portal on screen — a hint hanging over unrelated content, belonging to a
  // button that no longer exists.
  it('closes when its trigger unmounts while it is showing', () => {
    const { unmount } = renderTooltip()
    fireEvent.focusIn(screen.getByTestId('trigger'))
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
    unmount()
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  // A hint shown only on hover is invisible to keyboard users; focusing the control
  // must surface the same information (WCAG 1.4.13).
  it('shows nothing for an empty label, as a native title would, so a value left blank never raises an empty bubble', () => {
    render(
      <button type="button" data-testid="trigger">
        Go
        <Tooltip label="" />
      </button>,
    )
    act(() => screen.getByTestId('trigger').focus())
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('appears when the trigger is focused', () => {
    renderTooltip()
    expect(screen.queryByRole('tooltip')).toBeNull()
    fireEvent.focusIn(screen.getByTestId('trigger'))
    expect(screen.getByRole('tooltip')).toHaveTextContent('Helpful hint')
  })

  // Clicking a button focuses it, and the focus reveal used to re-open the tooltip the
  // click's own pointerdown had just hidden — leaving the hint stranded over the control
  // until the pointer moved away (djotas's stuck "Regenerate filename" block). A focus
  // that arrives right after a pointerdown on the trigger is a mouse click, not keyboard
  // navigation, so it must not raise the tooltip; only a keyboard focus does.
  it('does not reappear on the focus a click puts on the trigger', () => {
    renderTooltip()
    const trigger = screen.getByTestId('trigger')
    fireEvent.pointerDown(trigger)
    fireEvent.focusIn(trigger)
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('does not appear when a closing dialog returns the focus to its trigger', async () => {
    function Dialog(): React.JSX.Element {
      const ref = useRef<HTMLDivElement>(null)
      useFocusTrap(ref)
      return (
        <div ref={ref}>
          <button type="button">Inside</button>
        </div>
      )
    }
    function Harness(): React.JSX.Element {
      const [open, setOpen] = useState(false)
      return (
        <>
          <button type="button" data-testid="trigger" onClick={() => setOpen(true)}>
            Settings
            <Tooltip label="Settings ⌘," />
          </button>
          <button type="button" data-testid="close" onClick={() => setOpen(false)}>
            Close
          </button>
          {open && <Dialog />}
        </>
      )
    }
    render(<Harness />)
    const trigger = screen.getByTestId('trigger')
    fireEvent.pointerDown(trigger)
    act(() => trigger.focus())
    fireEvent.click(trigger)
    await act(() => new Promise((r) => setTimeout(r, 0)))
    fireEvent.click(screen.getByTestId('close'))
    expect(document.activeElement).toBe(trigger)
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  // A menu hands the focus back to its button as it closes. The pointer is by then somewhere
  // else, so a tooltip raised by that focus has no pointerleave to take it down and stays
  // over the results until the user clicks another control.
  describe('when a menu closes and gives the focus back to its trigger', () => {
    function renderWithMenu(): HTMLElement {
      function Harness(): React.JSX.Element {
        const [open, setOpen] = useState(false)
        return (
          <>
            <button type="button" data-testid="trigger" onClick={() => setOpen(true)}>
              Formats
              <Tooltip label="Vinyl" />
            </button>
            {open && (
              <ViewMenu
                x={0}
                y={0}
                label="Formats"
                stayOpen
                items={[{ id: 'vinyl', label: 'Vinyl', checked: true, onToggle: () => {} }]}
                onClose={() => setOpen(false)}
              />
            )}
          </>
        )
      }
      render(<Harness />)
      const trigger = screen.getByTestId('trigger')
      fireEvent.pointerDown(trigger)
      act(() => trigger.focus())
      fireEvent.click(trigger)
      return trigger
    }

    it('stays down after a click outside the menu', async () => {
      const trigger = renderWithMenu()
      await act(() => new Promise((r) => setTimeout(r, 0)))
      const backdrop = screen.getByTestId('view-menu-backdrop')
      fireEvent.pointerDown(backdrop)
      fireEvent.click(backdrop)
      expect(document.activeElement).toBe(trigger)
      expect(screen.queryByRole('tooltip')).toBeNull()
    })

    it('stays down after Escape, which closes the menu but does not move to the trigger', async () => {
      const trigger = renderWithMenu()
      await act(() => new Promise((r) => setTimeout(r, 0)))
      fireEvent.keyDown(screen.getByTestId('view-menu-vinyl'), { key: 'Escape' })
      expect(document.activeElement).toBe(trigger)
      expect(screen.queryByRole('tooltip')).toBeNull()
    })

    it('still appears when Tab brings the focus to the trigger afterwards', async () => {
      const trigger = renderWithMenu()
      await act(() => new Promise((r) => setTimeout(r, 0)))
      fireEvent.keyDown(screen.getByTestId('view-menu-vinyl'), { key: 'Escape' })
      act(() => trigger.blur())
      fireEvent.keyDown(document.body, { key: 'Tab' })
      act(() => trigger.focus())
      expect(screen.getByRole('tooltip')).toHaveTextContent('Vinyl')
    })
  })

  // With the rail's names hidden the tooltip is the only thing that says which program the
  // focus landed on, and the shortcut can be rebound to any key.
  it('appears when the region shortcut brings the focus, whatever key it is on', () => {
    render(
      <nav data-testid="source-rail">
        <button type="button">
          <Tooltip label="Traktor" />
        </button>
      </nav>,
    )
    fireEvent.keyDown(document.body, { key: 'g' })
    act(() => cycleRegion(null, -1))
    expect(screen.getByRole('tooltip')).toHaveTextContent('Traktor')
  })

  // A keyboard focus (no preceding pointerdown) still reveals it — that is the whole
  // point of the focus path for keyboard users.
  it('still appears on a keyboard focus with no preceding click', () => {
    renderTooltip()
    fireEvent.focusIn(screen.getByTestId('trigger'))
    expect(screen.getByRole('tooltip')).toHaveTextContent('Helpful hint')
  })

  it('shows at once on a keyboard focus, so tabbing along a toolbar does not wait on a fade at every icon', () => {
    renderTooltip()
    fireEvent.focusIn(screen.getByTestId('trigger'))
    expect(screen.getByRole('tooltip')).toHaveAttribute('data-instant', 'true')
  })

  it('hides again when focus leaves the trigger', () => {
    renderTooltip()
    fireEvent.focusIn(screen.getByTestId('trigger'))
    fireEvent.focusOut(screen.getByTestId('trigger'))
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  // On an editable trigger (a metadata input), surfacing the value-tooltip the instant the
  // field is focused covers the text the user is about to type. hoverOnly opts that trigger
  // out of the focus reveal so the tooltip stays a pure hover hint, never popping mid-edit.
  it('does not appear on focus when hoverOnly is set', () => {
    render(
      <span data-testid="trigger">
        <input />
        <Tooltip label="Helpful hint" hoverOnly />
      </span>,
    )
    fireEvent.focusIn(screen.getByTestId('trigger'))
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  // A hover tooltip that pops up the instant the pointer crosses a control feels cheap
  // and clutters quick passes; like a native help tag it should wait out a short pause.
  // jsdom's synthetic PointerEvent drops clientX/clientY, so drive the listener with a
  // real MouseEvent (which carries them).
  //
  // Enter THEN move, in that order, because that is what a real pointer does — and the
  // tooltip now leans on it: the cursor-tracking listeners are bound lazily on
  // pointerenter, so that event is what arms everything the hover depends on.
  const hover = (trigger: HTMLElement): void => {
    for (const type of ['pointerenter', 'pointermove']) {
      trigger.dispatchEvent(new MouseEvent(type, { clientX: 10, clientY: 10, bubbles: true }))
    }
  }

  it('waits out a short hover before appearing', () => {
    vi.useFakeTimers()
    try {
      renderTooltip()
      const trigger = screen.getByTestId('trigger')
      hover(trigger)
      expect(screen.queryByRole('tooltip')).toBeNull()
      act(() => vi.advanceTimersByTime(400))
      expect(screen.getByRole('tooltip')).toHaveTextContent('Helpful hint')
    } finally {
      vi.useRealTimers()
    }
  })

  it('still fades in after the hover pause, since only keyboard focus skips the fade', () => {
    vi.useFakeTimers()
    try {
      renderTooltip()
      hover(screen.getByTestId('trigger'))
      act(() => vi.advanceTimersByTime(400))
      expect(screen.getByRole('tooltip')).toHaveAttribute('data-instant', 'false')
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not appear if the pointer leaves before the hover delay elapses', () => {
    vi.useFakeTimers()
    try {
      renderTooltip()
      const trigger = screen.getByTestId('trigger')
      hover(trigger)
      fireEvent.pointerLeave(trigger)
      act(() => vi.advanceTimersByTime(400))
      expect(screen.queryByRole('tooltip')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  // A pointerenter can arrive with no coordinates on it (a synthesized event, a
  // pointer type that reports none). Reading them blind put `undefined + OFFSET`
  // into the style as NaN, which the browser drops — stranding the tooltip at the
  // viewport origin instead of next to the control it belongs to.
  it('places itself even when the entering pointer carries no coordinates', () => {
    vi.useFakeTimers()
    try {
      renderTooltip()
      const trigger = screen.getByTestId('trigger')
      trigger.dispatchEvent(new Event('pointerenter', { bubbles: true }))
      act(() => vi.advanceTimersByTime(400))
      const style = screen.getByRole('tooltip').getAttribute('style') ?? ''
      expect(style).not.toContain('NaN')
      expect(style).toContain('left')
      expect(style).toContain('top')
    } finally {
      vi.useRealTimers()
    }
  })

  // 1.4.13 requires the hint be dismissable without moving the pointer or focus.
  it('dismisses on Escape while the trigger keeps focus', () => {
    renderTooltip()
    fireEvent.focusIn(screen.getByTestId('trigger'))
    fireEvent.keyDown(screen.getByTestId('trigger'), { key: 'Escape' })
    expect(screen.queryByRole('tooltip')).toBeNull()
  })
})

describe('Tooltip semantics', () => {
  // A role="tooltip" floating in a body portal is unreachable to a screen reader unless the
  // control points at it: the hint must become the trigger's description while it shows,
  // and stop being one once it hides, or VoiceOver reads a stale id.
  it('describes its trigger while visible and stops once hidden', () => {
    renderTooltip()
    const trigger = screen.getByTestId('trigger')
    fireEvent.focusIn(trigger)
    expect(trigger).toHaveAccessibleDescription('Helpful hint')
    expect(trigger.getAttribute('aria-describedby')).toBe(screen.getByRole('tooltip').id)
    fireEvent.focusOut(trigger)
    expect(trigger).not.toHaveAttribute('aria-describedby')
  })

  // A control can change its own description while the hint is up (a section folds under the
  // focus and its summary joins it); putting the old one back on closing lost the change.
  it('takes only itself out of a description that changed while it was up', () => {
    const control = (described?: string): React.JSX.Element => (
      <button type="button" data-testid="trigger" aria-describedby={described}>
        Go
        <Tooltip label="Helpful hint" />
      </button>
    )
    const { rerender } = render(control('help'))
    const trigger = screen.getByTestId('trigger')
    fireEvent.focusIn(trigger)
    expect(trigger.getAttribute('aria-describedby')).toBe(`help ${screen.getByRole('tooltip').id}`)
    rerender(control('summary help'))
    fireEvent.focusOut(trigger)
    expect(screen.queryByRole('tooltip')).toBeNull()
    expect(trigger.getAttribute('aria-describedby')).toBe('summary help')
    fireEvent.focusIn(trigger)
    rerender(control())
    fireEvent.focusOut(trigger)
    expect(trigger).not.toHaveAttribute('aria-describedby')
  })

  // An icon button often carries the tooltip text as its aria-label too; describing it with
  // the same words would make VoiceOver say "Close, Close".
  it('does not describe a trigger whose name already is the tooltip text', () => {
    render(
      <button type="button" data-testid="named" aria-label="Close">
        <Tooltip label="Close" />
      </button>,
    )
    const trigger = screen.getByTestId('named')
    fireEvent.focusIn(trigger)
    expect(screen.getByRole('tooltip')).toBeInTheDocument()
    expect(trigger).not.toHaveAttribute('aria-describedby')
  })

  // WCAG 1.4.13: a hover-opened hint must be dismissable without moving the pointer, and a
  // hovering user's focus is usually somewhere else entirely, so Escape works from anywhere.
  it('dismisses on Escape pressed anywhere while it shows', () => {
    vi.useFakeTimers()
    try {
      renderTooltip()
      const trigger = screen.getByTestId('trigger')
      trigger.dispatchEvent(new MouseEvent('pointerenter', { clientX: 10, clientY: 10 }))
      act(() => vi.advanceTimersByTime(400))
      expect(screen.getByRole('tooltip')).toBeInTheDocument()
      fireEvent.keyDown(document.body, { key: 'Escape' })
      expect(screen.queryByRole('tooltip')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('Tooltip warm-up', () => {
  const pointer = (el: HTMLElement, type: string): void => {
    el.dispatchEvent(new MouseEvent(type, { clientX: 10, clientY: 10, bubbles: true }))
  }

  function renderPair() {
    return render(
      <>
        <button type="button" data-testid="first">
          One
          <Tooltip label="First hint" />
        </button>
        <button type="button" data-testid="second">
          Two
          <Tooltip label="Second hint" />
        </button>
      </>,
    )
  }

  it('skips the hover delay when the pointer moves straight on from a showing tooltip, so sweeping a toolbar reads every hint without waiting on each', () => {
    vi.useFakeTimers()
    try {
      renderPair()
      const first = screen.getByTestId('first')
      const second = screen.getByTestId('second')
      pointer(first, 'pointerenter')
      act(() => vi.advanceTimersByTime(400))
      expect(screen.getByRole('tooltip')).toHaveTextContent('First hint')
      act(() => pointer(first, 'pointerleave'))
      act(() => pointer(second, 'pointerenter'))
      expect(screen.getByRole('tooltip')).toHaveTextContent('Second hint')
      act(() => pointer(second, 'pointerleave'))
      act(() => vi.advanceTimersByTime(1000))
    } finally {
      vi.useRealTimers()
    }
  })

  it('waits out the hover delay again once the pointer has rested away from any tooltip, so a pass across the window never flashes one', () => {
    vi.useFakeTimers()
    try {
      renderPair()
      const first = screen.getByTestId('first')
      const second = screen.getByTestId('second')
      pointer(first, 'pointerenter')
      act(() => vi.advanceTimersByTime(400))
      act(() => pointer(first, 'pointerleave'))
      act(() => vi.advanceTimersByTime(1000))
      act(() => pointer(second, 'pointerenter'))
      expect(screen.queryByRole('tooltip')).toBeNull()
      act(() => vi.advanceTimersByTime(400))
      expect(screen.getByRole('tooltip')).toHaveTextContent('Second hint')
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('Tooltip flip', () => {
  const hoverAt = (y: number): void => {
    const trigger = screen.getByTestId('trigger')
    act(() => {
      for (const type of ['pointerenter', 'pointermove']) {
        trigger.dispatchEvent(new MouseEvent(type, { clientX: 10, clientY: y, bubbles: true }))
      }
    })
    act(() => vi.advanceTimersByTime(400))
  }

  const withTooltipHeight = (height: number, y: number): string => {
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get: () => height,
    })
    const innerHeight = window.innerHeight
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 600 })
    vi.useFakeTimers()
    try {
      renderTooltip()
      hoverAt(y)
      return screen.getByRole('tooltip').style.transform
    } finally {
      vi.useRealTimers()
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: innerHeight })
      if (original) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', original)
      else Reflect.deleteProperty(HTMLElement.prototype, 'offsetHeight')
    }
  }

  it('flips above the pointer when its measured height would run past the bottom edge', () => {
    expect(withTooltipHeight(120, 500)).toBe('translate(0, -100%)')
  })

  it('stays below the pointer when its measured height still fits', () => {
    expect(withTooltipHeight(120, 400)).toBe('translate(0, 0)')
  })

  it('stays below the pointer near the bottom edge when it is short', () => {
    expect(withTooltipHeight(40, 500)).toBe('translate(0, 0)')
  })

  it('does not measure its height again when the pointer moves and the label is unchanged', () => {
    let reads = 0
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get: () => {
        reads += 1
        return 40
      },
    })
    vi.useFakeTimers()
    try {
      renderTooltip()
      hoverAt(100)
      const afterShow = reads
      expect(afterShow).toBeGreaterThan(0)
      act(() => {
        for (const y of [110, 120, 130]) {
          screen
            .getByTestId('trigger')
            .dispatchEvent(
              new MouseEvent('pointermove', { clientX: 20, clientY: y, bubbles: true }),
            )
        }
      })
      expect(reads).toBe(afterShow)
    } finally {
      vi.useRealTimers()
      if (original) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', original)
      else Reflect.deleteProperty(HTMLElement.prototype, 'offsetHeight')
    }
  })

  it('flips again when its label grows taller while it is up and the pointer is still', () => {
    let height = 40
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get: () => height,
    })
    const innerHeight = window.innerHeight
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 600 })
    vi.useFakeTimers()
    try {
      const view = (label: string) => (
        <button type="button" data-testid="trigger">
          Go
          <Tooltip label={label} />
        </button>
      )
      const { rerender } = render(view('Short'))
      hoverAt(500)
      expect(screen.getByRole('tooltip').style.transform).toBe('translate(0, 0)')
      height = 120
      rerender(view('A much longer title that now wraps over several lines'))
      expect(screen.getByRole('tooltip').style.transform).toBe('translate(0, -100%)')
    } finally {
      vi.useRealTimers()
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: innerHeight })
      if (original) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', original)
      else Reflect.deleteProperty(HTMLElement.prototype, 'offsetHeight')
    }
  })
})

// A confirmation raised with `shown` belongs to the button, not to a pointer: it hangs under
// the button with its right edge on the button's, so a button at the right edge of a dialog
// keeps it inside the dialog whatever the length of the words in each language.
describe('Tooltip shown', () => {
  function Confirmed({ shown }: { shown: boolean }) {
    return (
      <button type="button" data-testid="trigger">
        Go
        <Tooltip label={shown ? 'Link copied' : ''} shown={shown} />
      </button>
    )
  }

  // A mark at the left edge of the window has no room on its left: the words opened outside it
  // and only their end could be read.
  it('hangs from the left edge of a trigger too near the left of the window', () => {
    const { rerender } = render(<Confirmed shown={false} />)
    screen.getByRole('button').getBoundingClientRect = () =>
      ({ left: 36, right: 102, top: 160, bottom: 176, width: 66, height: 16 }) as DOMRect
    rerender(<Confirmed shown />)
    const tip = screen.getByRole('tooltip')
    expect(tip.style.left).toBe('36px')
    expect(tip.style.transform).toBe('translate(0, 0)')
  })

  it('lines its right edge up with the right edge of its button, just under it', () => {
    const { rerender } = render(<Confirmed shown={false} />)
    const trigger = screen.getByTestId('trigger')
    trigger.getBoundingClientRect = () =>
      ({ left: 500, right: 540, top: 12, bottom: 40, width: 40, height: 28 }) as DOMRect
    rerender(<Confirmed shown />)
    const tip = screen.getByRole('tooltip')
    expect(tip.style.left).toBe('540px')
    expect(tip.style.transform).toBe('translate(-100%, 0)')
    expect(Number.parseFloat(tip.style.top)).toBeGreaterThan(40)
  })
})
