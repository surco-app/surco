import { Check, ChevronDown, type LucideIcon } from 'lucide-react'
import type React from 'react'
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { useKeyedChange } from '../hooks/useKeyedChange'
import { MENU_SURFACE } from '../lib/floatSurface'
import { LAYER } from '../lib/layers'
import { ignoreDisabledClick, menuItems, menuStep } from '../lib/menuStep'
import { type MenuPlacement, placeMenu, useCloseOnMove } from './menuPlacement'

export interface SelectOption {
  value: string
  label: string
  // Optional leading glyph, so a menu (e.g. the track sort) reads at a glance like the
  // quality filter's buckets. Options without one stay text-only.
  icon?: LucideIcon
  // Optional example shown after the label in the menu only, such as what a separator
  // writes ("Pop; House"), so a terse label still says what picking it does.
  hint?: string
  // What the trigger shows instead of the label, for a menu in a row too narrow for it;
  // empty leaves the chevron alone. The accessible name keeps the full label.
  short?: string
  // What the trigger shows after the label and never cuts, such as the channels of a device whose
  // name can be any length. The label still says it, for the accessible name.
  tail?: string
  count?: number
  // Why the option is dimmed, said after its label in the menu and read out with it.
  note?: string
  // Over `value` for the mark, in a menu where a second option narrows the one chosen.
  checked?: boolean
  // Picking it leaves the menu open, for options that add up and are picked several at a time.
  stays?: boolean
  divided?: boolean
  // Over the first option of a group, such as the device its channels are of.
  title?: string
  disabled?: boolean
  // A row the caller draws in place of the label, icon, note and count, for options that show
  // more than a name (a cue flow with what it places). Drawn only while the menu is open, since
  // it may cost a plan to build. The trigger still shows the label; the row names itself, as
  // its drawing is not for reading out.
  row?: () => SelectRow
}

interface SelectRow {
  node: React.ReactNode
  label: string
  note?: string
}

interface Props {
  value: string
  options: SelectOption[]
  onChange: (value: string) => void
  label: string
  testid: string
  // Stretch the trigger to fill its container (and truncate a long label) instead of
  // sizing to content — for a field-like use such as the album-match track picker. In this
  // mode the menu is portaled to the body so it can grow to its widest option without being
  // clipped by a scrolling ancestor (the Discogs column), rather than cramped to the field.
  fullWidth?: boolean
  // A trigger the height of a line of text, for a menu that sits inside a list row
  // without making the row taller.
  compact?: boolean
  labelClass?: string
  // Repeats the label as a title at the top of the open menu, for a menu whose options
  // are too terse to say what they choose.
  heading?: boolean
  // Text and a chevron with no box, for a filter or sort in a column header, where the
  // header is chrome around the list rather than a form. The hover tint shows it is a control.
  bare?: boolean
  // Portal the menu and its backdrop to the body like a full-width one, without stretching
  // the trigger, for a select inside a layered container (the track list's sticky header)
  // that would otherwise trap both below the controls around it.
  portal?: boolean
  // Only the value, filling the box it sits in, with no chevron or padding of its own: a number
  // between two arrows, as a group of transport buttons draws it.
  plain?: boolean
  // The label keeps room for the longest option, so picking another does not move what sits
  // beside the trigger.
  steady?: boolean
  // What the trigger says, on screen and out loud, instead of the chosen option.
  shown?: string
  // A text no option holds that `steady` keeps room for too, one the trigger may say later.
  room?: string
  lead?: string
  onClosed?: () => void
  disabled?: boolean
  // The shown option's text, for a caller that asks whether the trigger cuts it.
  labelRef?: React.Ref<HTMLSpanElement>
}

// A themed replacement for the native <select>, whose dropdown is drawn by the OS
// and ignores the app's palette. Same interaction pattern as TrackContextMenu:
// focus lands on the current option when it opens (so arrows continue from the
// choice, like a native select), Escape or a click outside closes without picking,
// and focus hands back to the trigger.
export function Select({
  value,
  options,
  onChange,
  label,
  testid,
  fullWidth = false,
  compact = false,
  labelClass = '',
  heading = false,
  bare = false,
  portal = false,
  plain = false,
  steady = false,
  shown,
  room,
  lead,
  onClosed,
  disabled,
  labelRef,
}: Props): React.JSX.Element {
  const { t: tr } = useTranslation()
  const [open, setOpen] = useState(false)
  const keyed = useKeyedChange(open)
  const [byPointer, setByPointer] = useState(false)
  // Where the portaled (full-width) menu sits, measured from the trigger when it opens.
  const [pos, setPos] = useState<MenuPlacement | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const backdropRef = useRef<HTMLButtonElement>(null)
  const openIndex = useRef(0)
  const selected = options.find((o) => o.value === value)
  const text = shown ?? selected?.short ?? selected?.label
  // In a menu with examples, an option without one sets its label like them, in their
  // column and type, instead of starting in the narrow label column, so it reads as part of
  // the same list.
  const hinted = options.some((o) => o.hint)
  const portaled = fullWidth || portal
  // Marks of the caller's own narrow the option chosen only beside options that have none.
  const narrows = options.some((o) => o.checked === undefined)
  const look = bare
    ? 'rounded-md text-fg-dim hover:bg-[var(--color-hover)] hover:text-fg'
    : 'rounded-md border border-[var(--color-line)] bg-[var(--color-field)] text-fg-dim focus:border-[var(--color-accent)]'

  // The focus lands on the chosen option once, when the menu opens: callers rebuild their
  // options on every render, and following them would yank the focus, and the list, back
  // to the chosen one while the user scrolls away from it.
  useEffect(() => {
    if (!open) return
    const items = listRef.current?.querySelectorAll<HTMLElement>('[role="option"]')
    const item = items?.[openIndex.current]
    const list = listRef.current
    if (!list || !item) return
    showOption(list, item)
    // The options that narrow the chosen one come after it, and a short window showed none of
    // them: the list scrolls towards the last, never past the chosen one, except to reach a
    // checked one further down still.
    const narrowing = [...list.querySelectorAll<HTMLElement>('[data-narrows]')]
    const last = narrowing.at(-1)
    if (!last) return
    const past = (el: HTMLElement): number => el.offsetTop + el.offsetHeight - list.clientHeight
    const checked = narrowing.find((el) => el.getAttribute('aria-selected') === 'true')
    list.scrollTop = Math.max(
      list.scrollTop,
      Math.min(item.offsetTop, past(last)),
      checked ? past(checked) : 0,
    )
  }, [open])

  useLayoutEffect(() => {
    if (!open || !pos || pos.left === undefined || !listRef.current) return
    const left = Math.max(
      8,
      Math.min(pos.left, window.innerWidth - listRef.current.offsetWidth - 8),
    )
    if (left !== pos.left) setPos({ ...pos, left })
  }, [open, pos])

  // An inline menu hangs from its trigger and moves with it, so it has nothing to dismiss.
  useCloseOnMove(open && portaled, listRef, setOpen, () => triggerRef.current)

  function toggle(): void {
    if (open) {
      close()
      return
    }
    // Anchor the portaled menu against the trigger before it opens, so it renders in place
    // with no first-frame jump.
    openIndex.current = Math.max(
      options.findIndex((o) => o.value === value),
      0,
    )
    if (portaled) {
      const r = triggerRef.current?.getBoundingClientRect()
      if (r) setPos(placeMenu(r))
    }
    setOpen(true)
  }

  function close(): void {
    setOpen(false)
    if (onClosed) onClosed()
    else triggerRef.current?.focus()
  }

  function choose(o: SelectOption): void {
    onChange(o.value)
    if (!o.stays) close()
  }

  // The open dropdown owns its keys: each handled press stops propagating so the
  // window-level shortcut handler can't also move the track selection (or close an
  // outer modal) behind the popover.
  function onListKeyDown(e: React.KeyboardEvent): void {
    // Tab is the next control, not the next option: the menu closes and the browser's own
    // Tab carries on from the trigger, wherever the list sits in the page. It is left to
    // bubble so a dialog's focus trap around the select still sees it.
    if (e.key === 'Tab') {
      triggerRef.current?.focus()
      setOpen(false)
      return
    }
    if (e.key === 'Escape') {
      e.stopPropagation()
      close()
      return
    }
    if (e.key === 'Enter' || e.key === ' ') {
      // Let the focused option's own activation run; just keep the press contained.
      e.stopPropagation()
      return
    }
    const items = menuItems(listRef.current, '[role="option"]')
    if (items.length === 0) return
    const idx = items.indexOf(document.activeElement as HTMLElement)
    const next = menuStep(e.key, idx, items.length)
    // Every other key stays in the menu too: j/k and friends would otherwise reach the
    // global shortcuts and move the track list behind it.
    e.stopPropagation()
    if (next === null) return
    e.preventDefault()
    showOption(listRef.current, items[next])
  }

  const optionRow = (o: SelectOption) => {
    const row = o.row?.()
    const checked = o.checked ?? o.value === value
    return (
      <Fragment key={o.value}>
        {o.divided && (
          <hr
            data-testid={`${testid}-separator`}
            className="my-1 h-px border-0 bg-[var(--color-line)]"
          />
        )}
        {o.title && <MenuTitle>{o.title}</MenuTitle>}
        <button
          type="button"
          role="option"
          aria-selected={checked}
          aria-disabled={o.disabled || undefined}
          aria-description={row ? row.note : o.note}
          aria-label={row?.label}
          data-quiet-focus={row ? true : undefined}
          data-narrows={(narrows && o.checked !== undefined) || undefined}
          data-testid={`${testid}-option-${o.value}`}
          onClick={(e) => {
            setByPointer(e.detail > 0)
            choose(o)
          }}
          className={`flex w-full items-center gap-2 whitespace-nowrap rounded-md px-2 text-left text-xs text-fg hover:bg-[var(--color-hover)] aria-disabled:opacity-40 aria-disabled:hover:bg-transparent ${row ? 'py-1' : 'py-1.5'}`}
        >
          {row ? (
            row.node
          ) : (
            <>
              {o.icon && <o.icon aria-hidden="true" className="h-4 w-4 shrink-0" />}
              {hinted ? (
                <>
                  <span className="w-3 shrink-0">{o.hint && o.label}</span>
                  <span className="flex-1 font-mono text-fg-faint">{o.hint ?? o.label}</span>
                </>
              ) : (
                <span className="flex-1">{o.label}</span>
              )}
              {o.note && <span className="text-fg-faint">{o.note}</span>}
              {o.count !== undefined && (
                <span
                  data-testid={`${testid}-option-${o.value}-count`}
                  className="tabular-nums text-fg-dim"
                >
                  {o.count}
                </span>
              )}
            </>
          )}
          <Check aria-hidden="true" className={`size-3 shrink-0 ${checked ? '' : 'invisible'}`} />
        </button>
      </Fragment>
    )
  }

  // Built only while open, since a row may cost a plan to draw.
  const list = () => (
    <div
      ref={listRef}
      role="listbox"
      data-menu
      data-testid={`${testid}-listbox`}
      aria-label={label}
      aria-multiselectable={options.some((o) => o.stays) || undefined}
      onKeyDown={onListKeyDown}
      data-bare={keyed}
      onClickCapture={ignoreDisabledClick}
      // Focus that leaves for another control (a click elsewhere) closes the menu, like a
      // native select. The trigger and the backdrop are left to their own clicks, which close
      // and hand the focus back to the trigger.
      onBlur={(e) => {
        const to = e.relatedTarget
        if (!to || e.currentTarget.contains(to)) return
        if (to === triggerRef.current || to === backdropRef.current) return
        setOpen(false)
      }}
      // Portaled: fixed and in the body, sized to content (min the trigger width) and
      // capped to the room on the side it opens toward so a long tracklist scrolls.
      // Otherwise: absolute, right-aligned and at least the trigger width.
      className={`${MENU_SURFACE} animate-pop-flat z-50 ${
        portaled
          ? `fixed max-w-[calc(100vw-1rem)] overflow-auto ${pos?.bottom !== undefined ? 'origin-bottom-left' : 'origin-top-left'}`
          : 'absolute right-0 mt-1 min-w-full origin-top-right'
      }`}
      style={
        portaled && pos
          ? {
              top: pos.top,
              bottom: pos.bottom,
              left: pos.left,
              minWidth: pos.minWidth,
              maxHeight: pos.maxHeight,
            }
          : undefined
      }
    >
      {heading && <MenuTitle>{label}</MenuTitle>}
      {options.map((o, i) => {
        if (!narrows || o.checked === undefined) return optionRow(o)
        if (options[i - 1]?.checked !== undefined) return null
        return (
          // Read alone, an option that narrows says nothing of what it narrows.
          // biome-ignore lint/a11y/useSemanticElements: a listbox groups its options with role group; a fieldset groups form controls
          <div key={o.value} role="group" aria-label={selected?.label}>
            {options.filter((n) => n.checked !== undefined).map(optionRow)}
          </div>
        )
      })}
    </div>
  )

  // Out of the Tab order: a Shift+Tab from the first option landed on this invisible
  // full-window button and kept the menu open behind it. In the body it sits beside any
  // open dialog, so it takes the menu's own layer to stay over the dialog's overlay.
  const backdrop = (
    <button
      ref={backdropRef}
      type="button"
      tabIndex={-1}
      data-testid={`${testid}-backdrop`}
      aria-label={tr('common.close')}
      onClick={close}
      className="fixed inset-0 cursor-default"
      style={{ zIndex: portaled ? LAYER.overlay : LAYER.clickCatcher }}
    />
  )

  return (
    <div className={`relative min-w-0 ${fullWidth ? 'w-full' : ''}`}>
      <button
        ref={triggerRef}
        type="button"
        data-testid={testid}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        // The label alone hid the visible value from VoiceOver; a native select announces
        // both, so this one does too.
        aria-label={
          selected
            ? `${label}: ${shown ?? selected.label}${selected.count !== undefined ? ` ${selected.count}` : ''}`
            : label
        }
        data-by-pointer={byPointer || undefined}
        data-plain={plain || undefined}
        onBlur={() => {
          if (byPointer) setByPointer(false)
        }}
        onClick={toggle}
        // ↑/↓ open a closed select like a native one, and stay here: left to bubble, they
        // drove the keyboard roving of whatever list the select sits in.
        onKeyDown={(e) => {
          if (byPointer) setByPointer(false)
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
          e.preventDefault()
          e.stopPropagation()
          if (!open && !disabled) toggle()
        }}
        className={
          plain
            ? `press flex h-7 w-7 items-center justify-center rounded-lg text-xs font-medium text-fg tabular-nums outline-none hover:bg-[var(--color-hover)] data-[by-pointer=true]:focus-visible:shadow-none ${labelClass}`
            : `flex min-w-0 max-w-full items-center gap-1.5 pr-1.5 pl-2 text-xs outline-none disabled:opacity-40 ${look} ${compact ? 'h-6' : 'h-8'} ${fullWidth ? 'w-full' : ''}`
        }
      >
        {selected?.icon && !plain && (
          <selected.icon aria-hidden="true" className="size-3.5 shrink-0" />
        )}
        {lead && <span className="shrink-0 text-fg-dim">{lead}</span>}
        {(text || fullWidth) && (
          <span
            ref={labelRef}
            data-testid={`${testid}-label`}
            data-align={plain ? 'center' : 'left'}
            className={`min-w-0 truncate ${selected?.tail ? '' : 'flex-1'} data-[align=center]:text-center data-[align=left]:text-left ${lead ? 'font-semibold text-fg' : ''} ${labelClass}`}
          >
            {steady ? (
              // Every option stacked in one grid cell, each one's text drawn by its pseudo
              // element so it is measured but never read: the cell is as wide as the widest.
              <span className="inline-grid">
                <span className="col-start-1 row-start-1">{text}</span>
                {[
                  ...options.map((o) => ({ key: o.value, sizer: o.short ?? o.label })),
                  ...(room ? [{ key: 'room', sizer: room }] : []),
                ].map(({ key, sizer }) => (
                  <span
                    key={key}
                    aria-hidden="true"
                    data-sizer={sizer}
                    className="invisible col-start-1 row-start-1 h-0 overflow-hidden after:content-[attr(data-sizer)]"
                  />
                ))}
              </span>
            ) : (
              text
            )}
          </span>
        )}
        {selected?.tail && (
          // It reads on from the text, so a plain space stands in for the gap of the button.
          <span
            data-testid={`${testid}-tail`}
            className="-ml-1.5 grow shrink-0 whitespace-pre text-left tabular-nums"
          >
            {` ${selected.tail}`}
          </span>
        )}
        {selected?.count !== undefined && (
          <span data-testid={`${testid}-count`} className="shrink-0 tabular-nums">
            {selected.count}
          </span>
        )}
        {!plain && <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />}
      </button>
      {open &&
        (portaled ? (
          pos &&
          createPortal(
            <>
              {backdrop}
              {list()}
            </>,
            document.body,
          )
        ) : (
          <>
            {backdrop}
            {list()}
          </>
        ))}
    </div>
  )
}

// Left out of what is read: the options say on their own what they belong to.
function MenuTitle({ children }: { children: string }): React.JSX.Element {
  return (
    <div aria-hidden="true" className="whitespace-nowrap px-2 pt-1 pb-1.5 text-label text-fg-faint">
      {children}
    </div>
  )
}

// A plain focus scrolls every ancestor to show the option, and an ancestor's scroll closes
// the menu; only the list itself is scrolled, which leaves it open.
export function showOption(list: HTMLElement | null, item: HTMLElement): void {
  item.focus({ preventScroll: true })
  if (!list) return
  const top = item.offsetTop
  const bottom = top + item.offsetHeight
  if (top < list.scrollTop) list.scrollTop = top
  else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight
}
