// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import { ConfirmDialog } from './ConfirmDialog'

afterEach(cleanup)

function renderDialog(over: Partial<Parameters<typeof ConfirmDialog>[0]> = {}) {
  const onConfirm = vi.fn()
  const onClose = vi.fn()
  render(
    <ConfirmDialog
      title="Clear the list?"
      message="This removes all 4 tracks."
      confirmLabel="Clear"
      onConfirm={onConfirm}
      onClose={onClose}
      {...over}
    />,
  )
  return { onConfirm, onClose }
}

describe('ConfirmDialog', () => {
  it('shows the title and message so the user knows what will happen', () => {
    renderDialog()
    expect(screen.getByText('Clear the list?')).toBeInTheDocument()
    expect(screen.getByText('This removes all 4 tracks.')).toBeInTheDocument()
  })

  // A dialog that moves several things at once must name each one: the user can only
  // catch a wrong file (or a wrong library match) if it is written out before confirming.
  it('lists every item the action will touch', () => {
    renderDialog({ items: ['Original: “a.wav”', 'Replaced file: “a.mp3”'] })
    expect(screen.getByTestId('confirm-items')).toHaveTextContent('a.wav')
    expect(screen.getByTestId('confirm-items')).toHaveTextContent('a.mp3')
  })

  // A screen reader announces a dialog by its accessible name; without one it just
  // says "dialog", leaving the user unsure what they're confirming.
  it('names the dialog after its title for screen readers', () => {
    renderDialog()
    expect(screen.getByRole('dialog')).toHaveAccessibleName('Clear the list?')
  })

  // The default action must be reachable from the keyboard the instant the dialog
  // opens: macOS focuses the default button, and that focus is what makes Enter fire it.
  it('focuses the default confirm button on open', () => {
    renderDialog()
    expect(screen.getByTestId('confirm-ok')).toHaveFocus()
  })

  // The exception, and the reason the rule above is not universal: for a destructive
  // action macOS puts the default on Cancel (NSAlert does this too). These dialogs are
  // reached from ⌘K, mid keyboard flow, where a reflex Enter is exactly what happens —
  // and the action on the other side is "overwrite the originals" or "move 40 files to
  // the Trash", neither of which can be undone.
  it('focuses cancel when the action is destructive', () => {
    renderDialog({ destructive: true, confirmLabel: 'Overwrite' })
    expect(screen.getByTestId('confirm-cancel')).toHaveFocus()
    expect(screen.getByTestId('confirm-ok')).not.toHaveFocus()
  })

  // A reflex Enter on a destructive dialog must not run it. The form still submits on
  // Enter, but with the focus on Cancel that Enter closes instead of confirming.
  it('does not confirm on a keypress the user did not aim at the action', () => {
    const { onConfirm, onClose } = renderDialog({ destructive: true })
    fireEvent.click(document.activeElement as HTMLElement)
    expect(onConfirm).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  // The red button is the only visual difference between "clear the list" and "delete
  // the originals". Nothing asserted it, so the styling could be dropped silently.
  it('paints the confirm button as dangerous when the action is destructive', () => {
    renderDialog({ destructive: true })
    expect(screen.getByTestId('confirm-ok')).toHaveAttribute('data-destructive', 'true')
  })

  it('paints the confirm button as ordinary when the action is not destructive', () => {
    renderDialog()
    expect(screen.getByTestId('confirm-ok')).toHaveAttribute('data-destructive', 'false')
  })

  // Pressing Enter submits the dialog's form; without form wiring it did nothing.
  it('confirms when the form is submitted (Enter)', () => {
    const { onConfirm, onClose } = renderDialog()
    fireEvent.submit(screen.getByTestId('confirm-ok').closest('form') as HTMLFormElement)
    expect(onConfirm).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  it('runs the action and closes on confirm', () => {
    const { onConfirm, onClose } = renderDialog()
    fireEvent.click(screen.getByTestId('confirm-ok'))
    expect(onConfirm).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  it('closes without acting on cancel', () => {
    const { onConfirm, onClose } = renderDialog()
    fireEvent.click(screen.getByTestId('confirm-cancel'))
    expect(onConfirm).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  it('disables confirm when there is nothing to do', () => {
    const { onConfirm } = renderDialog({ confirmDisabled: true })
    fireEvent.click(screen.getByTestId('confirm-ok'))
    expect(screen.getByTestId('confirm-ok')).toBeDisabled()
    expect(onConfirm).not.toHaveBeenCalled()
  })
})

describe('ConfirmDialog do not ask again', () => {
  // Every other warning must stay exactly as it was: only the two convert warnings offer
  // to be silenced.
  it('shows no checkbox unless the caller offers one', () => {
    renderDialog()
    expect(screen.queryByTestId('confirm-dont-ask-again')).not.toBeInTheDocument()
  })

  // Silencing a warning is a decision taken together with confirming it, never on its own.
  it('hands the ticked box to onConfirm', () => {
    const { onConfirm } = renderDialog({ dontAskAgainLabel: "Don't ask again" })
    fireEvent.click(screen.getByTestId('confirm-dont-ask-again'))
    fireEvent.click(screen.getByTestId('confirm-ok'))
    expect(onConfirm).toHaveBeenCalledWith(true)
  })

  it('confirms with the box unticked by default', () => {
    const { onConfirm } = renderDialog({ dontAskAgainLabel: "Don't ask again" })
    fireEvent.click(screen.getByTestId('confirm-ok'))
    expect(onConfirm).toHaveBeenCalledWith(false)
  })

  // Backing out with the box ticked must not silence anything.
  it('does not confirm when cancelled with the box ticked', () => {
    const { onConfirm, onClose } = renderDialog({ dontAskAgainLabel: "Don't ask again" })
    fireEvent.click(screen.getByTestId('confirm-dont-ask-again'))
    fireEvent.click(screen.getByTestId('confirm-cancel'))
    expect(onConfirm).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })
})

// A dialog whose title says everything leaves no empty paragraph under it.
describe('ConfirmDialog with no message', () => {
  it('leaves the message out', () => {
    renderDialog({ message: '' })
    expect(screen.queryByTestId('confirm-message')).toBeNull()
  })

  // "Ahora no" says what declining means; the generic Cancel would read as aborting.
  it('labels the dismiss button with the caller text when one is given', () => {
    renderDialog({ cancelLabel: 'Not now' })
    expect(screen.getByTestId('confirm-cancel')).toHaveTextContent('Not now')
  })

  it('keeps the generic Cancel label when none is given', () => {
    renderDialog()
    expect(screen.getByTestId('confirm-cancel')).toHaveTextContent('Cancel')
  })
})

// "Añadir igualmente" sits in the cancel slot but is an answer of its own: it must run its
// action, while Esc and the backdrop stay a plain "do nothing".
describe('ConfirmDialog with a cancel action', () => {
  it('runs the cancel action and closes when the cancel button is pressed', () => {
    const onCancel = vi.fn()
    const { onClose, onConfirm } = renderDialog({ onCancel })
    fireEvent.click(screen.getByTestId('confirm-cancel'))
    expect(onCancel).toHaveBeenCalledOnce()
    expect(onClose).toHaveBeenCalledOnce()
    expect(onConfirm).not.toHaveBeenCalled()
  })

  // Esc is handled by App's global chain, which closes the overlay without reaching the
  // dialog, so the backdrop is the dismissal the dialog itself can see.
  it('closes without running the cancel action when dismissed from the backdrop', () => {
    const onCancel = vi.fn()
    const { onClose } = renderDialog({ onCancel, backdropCloses: true })
    fireEvent.click(screen.getByTestId('confirm-backdrop'))
    expect(onClose).toHaveBeenCalled()
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('confirms on Enter and leaves the cancel action alone', () => {
    const onCancel = vi.fn()
    const { onConfirm } = renderDialog({ onCancel })
    fireEvent.submit(screen.getByTestId('confirm-ok').closest('form') as HTMLFormElement)
    expect(onConfirm).toHaveBeenCalledOnce()
    expect(onCancel).not.toHaveBeenCalled()
  })
})
