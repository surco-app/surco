import { X } from 'lucide-react'
import type React from 'react'
import { useTranslation } from 'react-i18next'

export function ModalCloseButton({
  testid,
  onClose,
}: {
  testid: string
  onClose: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  return (
    <button
      type="button"
      data-testid={testid}
      data-modal-close
      onClick={onClose}
      aria-label={tr('common.close')}
      className="press flex h-7 w-7 items-center justify-center rounded-lg text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg"
    >
      <X className="h-4 w-4" aria-hidden="true" />
    </button>
  )
}

// The title of a window with its line from side to side. The window is a ModalShell with p-6,
// which the negative margins undo. The id is the one the shell takes its name from.
export function ModalHeader({
  id,
  title,
  flush = false,
  below,
  children,
}: {
  id: string
  title: string
  // The content brings its own gap from the line.
  flush?: boolean
  // A line of its own under the title: the steps of a wizard, or what the window asks for.
  below?: React.ReactNode
  // What sits at the right end: the close button, or the options of the whole window.
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      className={`-mx-6 -mt-6 border-b border-[var(--color-line)] px-6 pt-5 pb-3 ${flush ? '' : 'mb-4'}`}
    >
      <div className="flex items-center justify-between">
        <h2 id={id} className="text-base font-semibold">
          {title}
        </h2>
        {children}
      </div>
      {below}
    </div>
  )
}
