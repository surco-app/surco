import { X } from 'lucide-react'
import type React from 'react'
import { useRef } from 'react'
import { usePillMenu } from '../hooks/usePillMenu'
import { FLOAT_SURFACE } from '../lib/floatSurface'
import { isCut } from './ActionLine'
import { Tooltip } from './Tooltip'

// The words of a pill go where the bar is narrow, and at any width once another pill stands at
// its right: all of them with their words leave the line no room on any laptop. It is always
// the one at the left that gives way, so a pill that appears moves nothing at its right.
export const PILL_WORDS = '@max-[77rem]:hidden group-[:has(~[data-pill])]/pill:hidden'
// The figure left in their place.
export const PILL_FIGURE = 'hidden @max-[77rem]:inline group-[:has(~[data-pill])]/pill:inline'

// The one thing a pill offers, at hand beside it. Without its words it is only in its menu.
export const PILL_ACTION = `${PILL_WORDS} press rounded-full px-2 py-1 text-xs font-medium whitespace-nowrap text-[var(--color-accent)] hover:bg-[var(--color-hover)]`

// At the foot of its menu.
export const PILL_MENU_MAIN =
  'press rounded bg-[var(--color-accent-soft)] px-2 py-1 text-fg hover:bg-[var(--color-hover)]'
export const PILL_MENU_SECOND =
  'press rounded px-2 py-1 text-fg-muted hover:bg-[var(--color-hover)]'

// The cross that puts it away, which goes with the words.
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
      className={`${PILL_WORDS} press mr-0.5 flex h-5 w-5 items-center justify-center rounded-full text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg`}
    >
      <X className="h-3 w-3" aria-hidden="true" />
      <Tooltip label={label} />
    </button>
  )
}

// What its menu says, in one line and whole in its tooltip.
export function PillSentence({ text }: { text: string }): React.JSX.Element {
  const ref = useRef<HTMLParagraphElement>(null)
  return (
    <p ref={ref} className="truncate px-1.5 py-0.5 font-semibold text-fg">
      {text}
      <Tooltip label={text} showIf={() => isCut(ref.current)} />
    </p>
  )
}

// Something pending that the DJ answers when he wants: a mark, at most a figure, and a menu that
// says it whole. What it says is also its name and its tooltip.
export function Pill({
  testid,
  tone,
  live = false,
  said,
  hidden = false,
  actions,
  menu,
  onPress,
  children,
}: {
  testid: string
  tone?: 'warn' | 'bad'
  // Something going on, in the accent and with no edge, as the jobs beside it.
  live?: boolean
  said: string
  hidden?: boolean
  // Beside the face, inside the same edge.
  actions?: React.ReactNode
  menu?: (close: () => void) => React.ReactNode
  // In place of the menu, for what opens a window of its own.
  onPress?: () => void
  children: React.ReactNode
}): React.JSX.Element | null {
  // Without a menu there is nothing to open either: left open, it came back with the next one.
  const { open, setOpen, keyed, rootRef, faceRef, focus } = usePillMenu(hidden || !menu)
  if (hidden) return null
  return (
    <div ref={rootRef} data-pill="" {...focus} className="group/pill relative">
      <div
        data-testid={testid}
        data-tone={tone}
        className={`flex items-center rounded-full border ${
          tone
            ? 'line-surface border-transparent'
            : live
              ? 'border-transparent'
              : 'border-[var(--color-line-strong)]'
        }`}
      >
        <button
          ref={faceRef}
          type="button"
          data-testid={`${testid}-face`}
          aria-expanded={menu ? open : undefined}
          aria-label={said}
          onClick={onPress ?? (() => setOpen((v) => !v))}
          className={`press flex items-center justify-center gap-1.5 rounded-full px-2.5 py-1 text-xs whitespace-nowrap @max-[90rem]:px-2 hover:bg-[var(--color-hover)] ${
            tone ? 'text-fg' : live ? 'text-[var(--color-accent)]' : 'text-fg-muted hover:text-fg'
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
