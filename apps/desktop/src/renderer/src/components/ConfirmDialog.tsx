import type React from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ModalShell } from './ModalShell'

interface Props {
  title: string
  message: string
  items?: string[]
  confirmLabel: string
  cancelLabel?: string
  confirmDisabled?: boolean
  // Paints the confirm button red for irreversible actions (delete, clear), the macOS
  // convention that warns before the user commits.
  destructive?: boolean
  dontAskAgainLabel?: string
  backdropCloses?: boolean
  onConfirm: (dontAskAgain: boolean) => void
  // A second answer in the cancel slot (e.g. "add anyway"). Only the button runs it; Esc and
  // the backdrop dismiss without choosing.
  onCancel?: () => void
  onClose: () => void
}

// The confirmation chrome, shared with the other sheets that ask before writing.
export const DIALOG_CHROME =
  'rounded-2xl border border-[var(--color-line-strong)] bg-[var(--color-panel)] p-6'
export const DIALOG_PANEL = `w-[440px] ${DIALOG_CHROME}`
export const DIALOG_CANCEL =
  'press rounded-lg border border-[var(--color-line-strong)] px-4 py-2 text-sm font-medium hover:bg-[var(--color-hover)]'
export const DIALOG_BUTTON =
  'press rounded-lg px-4 py-2 text-sm font-medium text-[var(--color-on-accent)] disabled:opacity-40'
export const DIALOG_OK = 'bg-[var(--color-accent)] hover:bg-[var(--color-accent-hover)]'

// A plain confirm/cancel dialog for consequential bulk actions (e.g. overwriting tags
// across the whole list). Caller supplies the copy so the same shell explains whatever it
// is about to do; confirming runs the action and closes.
export function ConfirmDialog({
  title,
  message,
  items,
  confirmLabel,
  cancelLabel,
  confirmDisabled,
  destructive,
  dontAskAgainLabel,
  backdropCloses,
  onConfirm,
  onCancel,
  onClose,
}: Props): React.JSX.Element {
  const { t: tr } = useTranslation()
  const confirmRef = useRef<HTMLButtonElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const [dontAskAgain, setDontAskAgain] = useState(false)
  // Focus the default button so Enter confirms immediately and the keyboard default
  // matches the native macOS dialog convention (runs after the shell's focus trap).
  // For a destructive action the convention inverts — NSAlert puts the default on
  // Cancel — and so does this: these dialogs open from ⌘K, mid keyboard flow, where a
  // reflex Enter is exactly what happens, and what it would run ("overwrite the
  // originals", "move 40 files to the Trash") cannot be undone.
  useEffect(() => {
    const target = destructive ? cancelRef.current : confirmRef.current
    target?.focus()
  }, [destructive])
  return (
    <ModalShell
      onClose={onClose}
      backdropTestId="confirm-backdrop"
      backdropCloses={backdropCloses}
      labelledBy="confirm-title"
      className={DIALOG_PANEL}
      onSubmit={() => {
        onConfirm(dontAskAgain)
        onClose()
      }}
    >
      <h2 id="confirm-title" className="break-words text-base font-semibold">
        {title}
      </h2>
      {message && (
        <p data-testid="confirm-message" className="mt-2 break-words text-sm text-fg-dim">
          {message}
        </p>
      )}
      {items && items.length > 0 && (
        <ul data-testid="confirm-items" className="mt-3 space-y-1 text-sm">
          {items.map((line) => (
            <li key={line} className="break-words">
              {line}
            </li>
          ))}
        </ul>
      )}
      {dontAskAgainLabel && (
        <label className="mt-4 flex cursor-pointer items-center gap-2 text-xs text-fg-dim">
          <input
            data-testid="confirm-dont-ask-again"
            type="checkbox"
            checked={dontAskAgain}
            onChange={(e) => setDontAskAgain(e.target.checked)}
            className="h-4 w-4 shrink-0 accent-[var(--color-accent)]"
          />
          {dontAskAgainLabel}
        </label>
      )}
      <div className="mt-6 flex justify-end gap-2">
        <button
          ref={cancelRef}
          type="button"
          data-testid="confirm-cancel"
          onClick={() => {
            onCancel?.()
            onClose()
          }}
          className={DIALOG_CANCEL}
        >
          {cancelLabel ?? tr('common.cancel')}
        </button>
        <button
          ref={confirmRef}
          type="submit"
          data-testid="confirm-ok"
          data-destructive={!!destructive}
          disabled={confirmDisabled}
          className={`${DIALOG_BUTTON} ${destructive ? 'bg-[var(--color-danger)] hover:brightness-110' : DIALOG_OK}`}
        >
          {confirmLabel}
        </button>
      </div>
    </ModalShell>
  )
}
