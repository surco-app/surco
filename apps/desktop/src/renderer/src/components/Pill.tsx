import { X } from 'lucide-react'
import type React from 'react'
import { usePillMenu } from '../hooks/usePillMenu'
import { FLOAT_SURFACE } from '../lib/floatSurface'
import { Tooltip } from './Tooltip'

// The one thing a pill offers, at hand beside it while the bar has room. Below that it is only
// in its menu.
export const PILL_ACTION =
  'press rounded-full px-2 py-1 text-xs font-medium whitespace-nowrap text-[var(--color-accent)] hover:bg-[var(--color-hover)] @max-[74rem]:hidden'

// At the foot of its menu.
export const PILL_MENU_MAIN =
  'press rounded bg-[var(--color-accent-soft)] px-2 py-1 text-fg hover:bg-[var(--color-hover)]'
export const PILL_MENU_SECOND =
  'press rounded px-2 py-1 text-fg-muted hover:bg-[var(--color-hover)]'

// The cross that puts it away, in the menu as a word below the width of PILL_ACTION.
export function PillClose({
  testid,
  label,
  onClose,
}: {
  testid: string
  label: string
  onClose: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      data-testid={testid}
      aria-label={label}
      onClick={onClose}
      className="press mr-0.5 flex h-5 w-5 items-center justify-center rounded-full text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg @max-[74rem]:hidden"
    >
      <X className="h-3 w-3" aria-hidden="true" />
      <Tooltip label={label} />
    </button>
  )
}

// Something pending that the DJ answers when he wants: a mark, at most a figure, and a menu that
// says it whole. What it says is also its name and its tooltip.
export function Pill({
  testid,
  tone,
  said,
  hidden = false,
  actions,
  menu,
  onPress,
  children,
}: {
  testid: string
  tone?: 'warn' | 'bad'
  said: string
  hidden?: boolean
  // Beside the face, inside the same edge.
  actions?: React.ReactNode
  menu?: (close: () => void) => React.ReactNode
  // In place of the menu, for what opens a window of its own.
  onPress?: () => void
  children: React.ReactNode
}): React.JSX.Element | null {
  const { open, setOpen, keyed, rootRef } = usePillMenu(hidden)
  if (hidden) return null
  return (
    <div ref={rootRef} className="relative">
      <div
        data-testid={testid}
        data-tone={tone}
        className={`flex items-center rounded-full border ${
          tone ? 'line-surface border-transparent' : 'border-[var(--color-line-strong)]'
        }`}
      >
        <button
          type="button"
          data-testid={`${testid}-face`}
          aria-expanded={menu ? open : undefined}
          aria-label={said}
          onClick={onPress ?? (() => setOpen((v) => !v))}
          className={`press flex items-center justify-center gap-1.5 rounded-full px-2.5 py-1 text-xs whitespace-nowrap hover:bg-[var(--color-hover)] ${
            tone ? 'text-fg' : 'text-fg-muted hover:text-fg'
          }`}
        >
          {children}
          <Tooltip label={open ? '' : said} />
        </button>
        {actions}
      </div>
      {open && menu && (
        <div
          data-testid={`${testid}-menu`}
          data-bare={keyed}
          className={`${FLOAT_SURFACE} animate-pop-flat absolute top-full right-0 z-30 mt-1.5 w-80 origin-top-right divide-y divide-[var(--color-line)] p-2 text-xs`}
        >
          {menu(() => setOpen(false))}
        </div>
      )}
    </div>
  )
}
