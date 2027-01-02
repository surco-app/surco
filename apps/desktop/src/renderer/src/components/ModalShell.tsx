import type React from 'react'
import { createContext, useContext, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useExitPresence } from '../hooks/useExitPresence'
import { lastInputWasKeyboard } from '../lib/inputModality'
import { LAYER } from '../lib/layers'
import { useFocusTrap } from './useFocusTrap'

// The fast duration, shorter than the panel-length entrance: leaving needs no ceremony.
// .animate-pop-out in index.css runs for the same time (--duration-fast).
export const MODAL_EXIT_MS = 120

const ModalLeaving = createContext(false)

// Whether the dialog is on its way out, for one whose content changes at that very moment.
export const useModalLeaving = (): boolean => useContext(ModalLeaving)

// Keeps a dialog on screen for its exit after the condition that rendered it goes false, the
// way useExitPresence does for the toasts and the player, so a dialog leaves along the path it
// came in on instead of vanishing in one frame. Wrap the conditional itself:
// <ModalExit>{open && <SomeModal />}</ModalExit>.
export function ModalExit({ children }: { children: React.ReactNode }): React.JSX.Element | null {
  const present = Boolean(children)
  const last = useRef(children)
  if (present) last.current = children
  const { mounted, leaving } = useExitPresence(present, MODAL_EXIT_MS)
  if (!mounted) return null
  return <ModalLeaving value={leaving}>{present ? children : last.current}</ModalLeaving>
}

interface Props {
  onClose: () => void
  // Each dialog keeps its own backdrop testid so existing tests/selectors stay stable.
  backdropTestId: string
  // Optional testid on the dialog box itself, for dialogs that are asserted directly.
  dialogTestId?: string
  // The dialog box classes (width, max-height, flex) — the shell adds animation/stacking.
  className: string
  // id of the heading the caller renders, wired to aria-labelledby so the dialog is named.
  labelledBy?: string
  label?: string
  align?: 'center' | 'top'
  // When set, the body is wrapped in a form so Enter submits via the primary button.
  onSubmit?: () => void
  // Skips the entrance animation (dialog pop and backdrop fade). For surfaces opened
  // many times a day — the command palette — where paying an entrance on every open
  // makes the app feel slower than it is. Card dialogs keep the default, except when a
  // key opened them: a keystroke expects its answer on the next frame.
  instant?: boolean
  // A tighter cap of the dialog's own, like "80vh"; the window margin below still applies.
  cap?: string
  // Off for a question whose every answer does something, so a stray click beside the
  // dialog never answers it for the user.
  backdropCloses?: boolean
  // Painted over the backdrop and under the dialog. It never takes the click that closes.
  behind?: React.ReactNode
  children: React.ReactNode
}

// The shared shell for the app's card dialogs: a click-to-dismiss backdrop (a real
// <button> so it's reachable by keyboard and screen readers), the role="dialog" box with
// aria-modal and focus trapping, and optional form submission. Callers supply the heading
// (passing its id as labelledBy) and the body, so every dialog gets the same a11y wiring
// without repeating the boilerplate — and new dialogs inherit it for free.
export function ModalShell({
  onClose,
  backdropTestId,
  dialogTestId,
  className,
  labelledBy,
  label,
  align = 'center',
  onSubmit,
  instant = false,
  cap,
  backdropCloses = true,
  behind,
  children,
}: Props): React.JSX.Element | null {
  const { t: tr } = useTranslation()
  const dialogRef = useRef<HTMLDivElement>(null)
  const [keyed] = useState(lastInputWasKeyboard)
  const bare = instant || keyed
  const leaving = useModalLeaving()
  // The trap lets go as the exit starts, not when it ends: the app behind is live and focus is
  // back on the trigger from the first frame, so the exit never costs a click or a keystroke.
  useFocusTrap(dialogRef, !leaving)
  const body = onSubmit ? (
    <form
      className="contents"
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit()
      }}
    >
      {children}
    </form>
  ) : (
    children
  )
  const edge = align === 'top' ? 'calc(92vh - 24px)' : 'calc(100vh - 48px)'
  const fade = leaving ? 'animate-overlay-out ' : bare ? '' : 'animate-overlay '
  const backdropClass = `${fade}absolute inset-0 bg-scrim/70`
  // A key closed it, or it is a surface that opens bare: the answer is the next frame.
  if (leaving && (instant || lastInputWasKeyboard())) return null
  return (
    <div
      inert={leaving}
      style={{ zIndex: LAYER.overlay }}
      className={`fixed inset-0 flex justify-center ${
        align === 'top' ? 'items-start pt-[8vh]' : 'items-center'
      }${leaving ? ' pointer-events-none' : ''}`}
    >
      {backdropCloses ? (
        <button
          type="button"
          data-testid={backdropTestId}
          data-bare={bare}
          aria-label={tr('common.close')}
          onClick={onClose}
          className={backdropClass}
        />
      ) : (
        <div data-testid={backdropTestId} data-bare={bare} className={backdropClass} />
      )}
      {behind && <div className={`${fade}pointer-events-none absolute inset-0`}>{behind}</div>}
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        data-testid={dialogTestId}
        data-bare={bare}
        aria-labelledby={labelledBy}
        aria-label={label}
        // 24px clear of the window above and below at any size: at the 1080x620 minimum
        // the taller dialogs ran past both edges, title and buttons out of reach. A dialog
        // that can grow lays itself out as a column whose body scrolls inside this cap.
        style={{ maxHeight: cap ? `min(${cap}, ${edge})` : edge }}
        className={`${leaving ? 'animate-pop-out ' : bare ? '' : 'animate-pop '}relative z-10 shadow-modal ${className}`}
      >
        {body}
      </div>
    </div>
  )
}
