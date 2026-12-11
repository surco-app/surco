import { Check } from 'lucide-react'
import type React from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { menuItems, menuStep } from '../lib/menuStep'

export interface ViewMenuItem {
  id: string
  label: string
  checked: boolean
  count?: number
  disabled?: boolean
  separatorBefore?: boolean
  onToggle: (e: React.MouseEvent) => void
}

const RULE = 'my-1 h-px border-0 bg-[var(--color-line)]'

export function ViewMenu({
  x,
  y,
  label,
  items,
  onClose,
  stayOpen = false,
  keyboard = true,
  actions = [],
}: {
  x: number
  y: number
  label: string
  items: ViewMenuItem[]
  onClose: () => void
  // For a menu of marks changed several at a time: a click toggles and the menu stays.
  stayOpen?: boolean
  // A menu opened with the pointer gives the focus back without the ring, which would read as a stray
  // selection; the keyboard's keeps it because that user needs to see where the focus went.
  keyboard?: boolean
  // Commands after the marks, apart from them: a pick runs the command and closes the menu.
  actions?: { id: string; label: string; onPick: () => void }[]
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const firstRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ x, y })

  useLayoutEffect(() => {
    const el = menuRef.current
    if (!el) return
    const { width, height } = el.getBoundingClientRect()
    setPos({
      x: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
      y: Math.max(8, Math.min(y, window.innerHeight - height - 8)),
    })
  }, [x, y])

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    firstRef.current?.focus()
    return () => {
      if (keyboard) opener?.focus?.()
      else opener?.focus?.({ focusVisible: false })
    }
  }, [keyboard])

  return createPortal(
    <div className="fixed inset-0 z-50">
      <button
        type="button"
        data-testid="view-menu-backdrop"
        aria-label={tr('common.close')}
        onClick={onClose}
        onContextMenu={(e) => {
          e.preventDefault()
          onClose()
        }}
        className="absolute inset-0"
      />
      <div
        ref={menuRef}
        role="menu"
        aria-label={label}
        data-testid="view-menu"
        onKeyDown={(e) => {
          if (e.key === 'Escape' || e.key === 'Tab') {
            e.preventDefault()
            e.stopPropagation()
            onClose()
            return
          }
          const items = menuItems(menuRef.current, '[role^="menuitem"]')
          const next = menuStep(
            e.key,
            items.indexOf(document.activeElement as HTMLElement),
            items.length,
          )
          if (next === null || items.length === 0) return
          e.preventDefault()
          e.stopPropagation()
          items[next].focus()
        }}
        style={{ top: pos.y, left: pos.x }}
        className="absolute max-h-[calc(100vh-1rem)] min-w-[200px] overflow-y-auto rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-panel)] p-1 shadow-[var(--shadow-float)]"
      >
        {items.map((item, i) => [
          item.separatorBefore && <hr key={`${item.id}-rule`} className={RULE} />,
          <button
            key={item.id}
            ref={i === 0 ? firstRef : undefined}
            type="button"
            role="menuitemcheckbox"
            aria-checked={item.checked}
            aria-disabled={item.disabled || undefined}
            data-testid={`view-menu-${item.id}`}
            onClick={(e) => {
              if (item.disabled) return
              if (!stayOpen) onClose()
              item.onToggle(e)
            }}
            className="flex w-full items-center gap-2 whitespace-nowrap rounded px-2 py-1.5 text-left text-xs text-fg hover:bg-[var(--color-hover)] aria-disabled:opacity-40 aria-disabled:hover:bg-transparent"
          >
            <Check
              aria-hidden="true"
              className={`size-3 shrink-0 ${item.checked ? '' : 'invisible'}`}
            />
            {item.label}
            {item.count !== undefined && (
              <span
                data-testid={`view-menu-${item.id}-count`}
                className="ml-auto pl-4 tabular-nums text-fg-dim"
              >
                {item.count}
              </span>
            )}
          </button>,
        ])}
        {actions.length > 0 && <hr className={RULE} />}
        {actions.map((action) => (
          <button
            key={action.id}
            type="button"
            role="menuitem"
            data-testid={`view-menu-${action.id}`}
            onClick={() => {
              onClose()
              action.onPick()
            }}
            className="flex w-full items-center gap-2 whitespace-nowrap rounded px-2 py-1.5 pl-7 text-left text-xs text-fg hover:bg-[var(--color-hover)]"
          >
            {action.label}
          </button>
        ))}
      </div>
    </div>,
    document.body,
  )
}
