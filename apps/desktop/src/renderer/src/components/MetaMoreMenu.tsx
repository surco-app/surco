import { ChevronRight, Ellipsis, type LucideIcon } from 'lucide-react'
import type React from 'react'
import { Fragment, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MENU_SURFACE } from '../lib/floatSurface'
import { ignoreDisabledClick, menuItems, menuStep } from '../lib/menuStep'
import { SPLIT_ITEM, useSplitMenu } from './SplitButton'
import { Tooltip } from './Tooltip'

export interface MetaMenuItem {
  id: string
  testid: string
  label: string
  Icon?: LucideIcon
  onSelect?: () => void
  disabled?: boolean
  separatorBefore?: boolean
  children?: MetaMenuItem[]
}

const MENU = `${MENU_SURFACE} animate-pop-flat absolute right-0 top-full z-50 mt-1 w-64 origin-top-right overflow-hidden`
// The «…» sits at the editor's right edge, so a submenu has room only on the menu's left.
// It hangs beside the menu rather than inside it, which clips what overflows its corners.
const SUBMENU = `${MENU_SURFACE} absolute right-[calc(16rem+4px)] z-50 min-w-[180px]`
const ITEM = `${SPLIT_ITEM} justify-start gap-2 aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-transparent`

export function MetaMoreMenu({ items }: { items: MetaMenuItem[] }): React.JSX.Element | null {
  const { t: tr } = useTranslation()
  const { open, setOpen, ref, toggleRef, menuRef, onMenuKeyDown, keyed } = useSplitMenu()
  const [sub, setSub] = useState<{ id: string; focus: boolean } | null>(null)
  const [subTop, setSubTop] = useState(0)
  const rowRef = useRef<HTMLButtonElement>(null)
  const subRef = useRef<HTMLDivElement>(null)
  const group = sub && items.find((item) => item.id === sub.id)

  useLayoutEffect(() => {
    if (!sub) return
    const menu = menuRef.current
    const row = rowRef.current
    if (menu && row) setSubTop(menu.offsetTop + row.offsetTop - 4)
    if (sub.focus) subRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
  }, [sub, menuRef])

  if (items.length === 0) return null

  const close = (): void => {
    setSub(null)
    setOpen(false)
  }
  const stepBack = (): void => {
    setSub(null)
    rowRef.current?.focus()
  }
  const onSubKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'ArrowLeft' || e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      stepBack()
      return
    }
    const rows = menuItems(subRef.current, '[role="menuitem"]')
    const next = menuStep(e.key, rows.indexOf(document.activeElement as HTMLElement), rows.length)
    if (next === null) return
    e.preventDefault()
    e.stopPropagation()
    rows[next].focus()
  }
  const row = (item: MetaMenuItem, inSub = false): React.JSX.Element => (
    <Fragment key={item.id}>
      {item.separatorBefore && <hr className="my-1 h-px border-0 bg-[var(--color-line)]" />}
      <button
        type="button"
        data-testid={item.testid}
        role="menuitem"
        aria-disabled={item.disabled || undefined}
        onPointerEnter={inSub ? undefined : () => setSub(null)}
        onClick={() => {
          close()
          item.onSelect?.()
        }}
        className={ITEM}
      >
        {item.Icon && <item.Icon className="h-3.5 w-3.5 shrink-0 text-fg-dim" aria-hidden="true" />}
        <span className="min-w-0 truncate">{item.label}</span>
      </button>
    </Fragment>
  )
  const groupRow = (item: MetaMenuItem): React.JSX.Element => {
    const expanded = sub?.id === item.id
    return (
      <Fragment key={item.id}>
        {item.separatorBefore && <hr className="my-1 h-px border-0 bg-[var(--color-line)]" />}
        <button
          type="button"
          ref={expanded ? rowRef : undefined}
          data-testid={item.testid}
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={expanded}
          onPointerEnter={() => setSub({ id: item.id, focus: false })}
          onClick={() => setSub({ id: item.id, focus: false })}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowRight' && e.key !== 'Enter' && e.key !== ' ') return
            e.preventDefault()
            e.stopPropagation()
            setSub({ id: item.id, focus: true })
          }}
          className={`${ITEM} aria-expanded:bg-[var(--color-hover)]`}
        >
          {item.Icon && (
            <item.Icon className="h-3.5 w-3.5 shrink-0 text-fg-dim" aria-hidden="true" />
          )}
          <span className="min-w-0 truncate">{item.label}</span>
          <ChevronRight className="ml-auto h-3.5 w-3.5 shrink-0 text-fg-dim" aria-hidden="true" />
        </button>
      </Fragment>
    )
  }

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        data-testid="meta-more"
        ref={toggleRef}
        aria-label={tr('editor.moreActions')}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          setSub(null)
          setOpen((v) => !v)
        }}
        className="press group relative flex h-7 w-7 items-center justify-center rounded-md text-fg-dim hover:bg-[var(--color-hover)] hover:text-fg aria-expanded:bg-[var(--color-accent-soft)] aria-expanded:text-[var(--color-accent)]"
      >
        <Ellipsis className="h-3.5 w-3.5" aria-hidden="true" />
        <Tooltip label={tr('editor.moreActions')} align="end" />
      </button>
      {open && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={tr('editor.moreActions')}
          onKeyDown={onMenuKeyDown}
          onClickCapture={ignoreDisabledClick}
          data-bare={keyed}
          className={MENU}
        >
          {items.map((item) => (item.children ? groupRow(item) : row(item)))}
        </div>
      )}
      {open && group?.children && (
        <div
          ref={subRef}
          data-testid="meta-more-submenu"
          role="menu"
          aria-label={group.label}
          onKeyDown={onSubKeyDown}
          onClickCapture={ignoreDisabledClick}
          style={{ top: subTop }}
          className={SUBMENU}
        >
          {group.children.map((item) => row(item, true))}
        </div>
      )}
    </div>
  )
}
