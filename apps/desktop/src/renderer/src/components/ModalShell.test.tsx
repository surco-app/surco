// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import { ModalCloseButton, ModalHeader } from './ModalHeader'
import { MODAL_EXIT_MS, ModalExit, ModalShell } from './ModalShell'
import { ToastStack } from './ToastStack'

afterEach(cleanup)

describe('ModalShell scrim', () => {
  // Blurring everything behind a dialog costs a full-window filter pass on every frame the
  // app moves, and djay-style flat surfaces do without it: the dim alone separates the dialog.
  it('dims the app behind without blurring it', () => {
    render(
      <ModalShell onClose={() => {}} backdropTestId="shell-backdrop" className="w-80">
        <p>body</p>
      </ModalShell>,
    )
    expect(screen.getByTestId('shell-backdrop').className).not.toContain('backdrop-blur')
  })
})

describe('ModalShell height', () => {
  // At the smallest window the paste and session dialogs ran past the top and bottom, the
  // title and the buttons out of reach. Every dialog stops short of the window edges, and
  // its body scrolls inside.
  it('caps every dialog to the window height with a margin above and below', () => {
    render(
      <ModalShell onClose={() => {}} backdropTestId="shell-backdrop" className="w-80">
        <p>body</p>
      </ModalShell>,
    )
    expect(screen.getByRole('dialog').style.maxHeight).toBe('calc(100vh - 48px)')
  })

  // Help, What's new and the other reading dialogs stop at a share of the window; the margin
  // cap must not lift them back to nearly full height.
  it("keeps a dialog's own smaller cap alongside the window margin", () => {
    render(
      <ModalShell onClose={() => {}} backdropTestId="shell-backdrop" className="w-80" cap="70vh">
        <p>body</p>
      </ModalShell>,
    )
    expect(screen.getByRole('dialog').style.maxHeight).toBe('min(70vh, calc(100vh - 48px))')
  })

  it('keeps the margin below a dialog that hangs from the top of the window', () => {
    render(
      <ModalShell onClose={() => {}} backdropTestId="shell-backdrop" className="w-80" align="top">
        <p>body</p>
      </ModalShell>,
    )
    expect(screen.getByRole('dialog').style.maxHeight).toBe('calc(92vh - 24px)')
  })
})

describe('ModalShell background', () => {
  // aria-modal alone leaves the app behind reachable to VoiceOver's cursor and to a mouse
  // click through a gap: the rest of the window goes inert while the dialog is up. The
  // toasts stay live (an "Undo" must still be pressable) and so does the shell's own
  // backdrop, which is how a click outside closes it. Closing hands everything back.
  it('makes the rest of the app inert while open, except the toasts, and restores it', () => {
    const shell = (
      <ModalShell onClose={() => {}} backdropTestId="shell-backdrop" className="w-80">
        <button type="button">inside</button>
      </ModalShell>
    )
    const { container, rerender } = render(
      <div>
        <button type="button" data-testid="behind">
          behind
        </button>
        <ToastStack toasts={[]} onExpire={vi.fn()} onClose={vi.fn()} />
        {shell}
      </div>,
    )
    const toasts = container.querySelector('[aria-live]') as HTMLElement
    expect(screen.getByTestId('behind')).toHaveAttribute('inert')
    expect(toasts).not.toHaveAttribute('inert')
    expect(screen.getByTestId('shell-backdrop')).not.toHaveAttribute('inert')
    expect(screen.getByRole('dialog')).not.toHaveAttribute('inert')

    rerender(
      <div>
        <button type="button" data-testid="behind">
          behind
        </button>
        <ToastStack toasts={[]} onExpire={vi.fn()} onClose={vi.fn()} />
      </div>,
    )
    expect(screen.getByTestId('behind')).not.toHaveAttribute('inert')
  })
})

describe('ModalShell', () => {
  it('names the dialog from the heading it wraps', () => {
    render(
      <ModalShell
        onClose={() => {}}
        backdropTestId="shell-backdrop"
        labelledBy="t"
        className="w-80"
      >
        <h2 id="t">Do the thing?</h2>
      </ModalShell>,
    )
    expect(screen.getByRole('dialog')).toHaveAccessibleName('Do the thing?')
  })

  it('dismisses when the backdrop is clicked', () => {
    const onClose = vi.fn()
    render(
      <ModalShell onClose={onClose} backdropTestId="shell-backdrop" className="w-80">
        <p>body</p>
      </ModalShell>,
    )
    fireEvent.click(screen.getByTestId('shell-backdrop'))
    expect(onClose).toHaveBeenCalled()
  })

  // With onSubmit the body becomes a form, so Enter on the primary button submits.
  it('submits the wrapped form when provided an onSubmit', () => {
    const onSubmit = vi.fn()
    render(
      <ModalShell
        onClose={() => {}}
        backdropTestId="shell-backdrop"
        className="w-80"
        onSubmit={onSubmit}
      >
        <button type="submit" data-testid="ok">
          OK
        </button>
      </ModalShell>,
    )
    fireEvent.submit(screen.getByTestId('ok').closest('form') as HTMLFormElement)
    expect(onSubmit).toHaveBeenCalled()
  })

  it('does not wrap a form when no onSubmit is given', () => {
    render(
      <ModalShell onClose={() => {}} backdropTestId="shell-backdrop" className="w-80">
        <button type="button" data-testid="ok">
          OK
        </button>
      </ModalShell>,
    )
    expect(screen.getByTestId('ok').closest('form')).toBeNull()
  })
})

describe('ModalShell entrance', () => {
  function open(): void {
    render(
      <ModalShell onClose={() => {}} backdropTestId="shell-backdrop" className="w-80">
        <p>body</p>
      </ModalShell>,
    )
  }

  // ⌘, ⌘⇧R, ⌥⌘F, ⌘I and ? open their dialogs from the keyboard, and a keystroke expects its
  // answer on the next frame: an entrance there reads as input latency, the same reason the
  // palette opens bare. The pop stays for the click, where it shows where the dialog came from.
  it('opens without the entrance when a key opened it', () => {
    fireEvent.keyDown(window, { key: ',', metaKey: true })
    open()
    expect(screen.getByRole('dialog')).toHaveAttribute('data-bare', 'true')
    expect(screen.getByTestId('shell-backdrop')).toHaveAttribute('data-bare', 'true')
  })

  it('keeps the entrance when a click opened it', () => {
    fireEvent.keyDown(window, { key: ',', metaKey: true })
    fireEvent.pointerDown(window)
    open()
    expect(screen.getByRole('dialog')).toHaveAttribute('data-bare', 'false')
    expect(screen.getByTestId('shell-backdrop')).toHaveAttribute('data-bare', 'false')
  })
})

describe('ModalShell exit', () => {
  afterEach(() => vi.useRealTimers())

  function Harness({ open }: { open: boolean }): React.JSX.Element {
    return (
      <div>
        <button type="button" data-testid="opener">
          open
        </button>
        <ModalExit>
          {open && (
            <ModalShell onClose={() => {}} backdropTestId="shell-backdrop" className="w-80">
              <button type="button">inside</button>
            </ModalShell>
          )}
        </ModalExit>
      </div>
    )
  }

  function openByClick(): ReturnType<typeof render> {
    fireEvent.pointerDown(window)
    screen.queryByTestId('opener')?.focus()
    return render(<Harness open />)
  }

  // A dialog that vanishes in one frame after rising in breaks the path it arrived on: Apple's
  // rule is that what came from somewhere goes back there. A click close keeps it on screen for
  // the exit and only then lets it go.
  it('stays on screen for the exit after a click closes it, then unmounts', () => {
    vi.useFakeTimers()
    const { rerender } = openByClick()
    fireEvent.pointerDown(window)
    rerender(<Harness open={false} />)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(MODAL_EXIT_MS))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  // The exit is decoration, never a wait: the app behind is usable from the first frame of it,
  // and the leaving dialog itself takes no more clicks.
  it('hands the app back the moment the exit starts', () => {
    vi.useFakeTimers()
    const { rerender } = openByClick()
    expect(screen.getByTestId('opener')).toHaveAttribute('inert')
    fireEvent.pointerDown(window)
    rerender(<Harness open={false} />)
    expect(screen.getByTestId('opener')).not.toHaveAttribute('inert')
    expect(screen.getByRole('dialog').closest('[inert]')).not.toBeNull()
  })

  // Escape expects its answer on the next frame, the same reason a keyed open has no entrance.
  it('goes at once when a key closed it', () => {
    vi.useFakeTimers()
    const { rerender } = openByClick()
    fireEvent.keyDown(window, { key: 'Escape' })
    rerender(<Harness open={false} />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})

// The ✕ is the first control of every window, and Enter on it would throw away what the
// window was opened for. The first focus goes to the window's own content instead.
describe('ModalShell first focus', () => {
  it('skips the close button of the header', () => {
    render(
      <ModalShell onClose={vi.fn()} backdropTestId="bd" labelledBy="t" className="p-6">
        <ModalHeader id="t" title="Title">
          <ModalCloseButton testid="x" onClose={vi.fn()} />
        </ModalHeader>
        <button type="button" data-testid="first-option">
          Option
        </button>
      </ModalShell>,
    )
    expect(screen.getByTestId('first-option')).toHaveFocus()
  })

  it('falls back to the close button when it is the only control', () => {
    render(
      <ModalShell onClose={vi.fn()} backdropTestId="bd" labelledBy="t" className="p-6">
        <ModalHeader id="t" title="Title">
          <ModalCloseButton testid="x" onClose={vi.fn()} />
        </ModalHeader>
        <p>Words only</p>
      </ModalShell>,
    )
    expect(screen.getByTestId('x')).toHaveFocus()
  })
})
