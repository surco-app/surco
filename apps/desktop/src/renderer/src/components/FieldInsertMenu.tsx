import { Ellipsis } from 'lucide-react'
import type React from 'react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { useKeyedChange } from '../hooks/useKeyedChange'
import type { FieldRestore, InsertSource } from '../lib/fieldSpecs'
import { MENU_SURFACE } from '../lib/floatSurface'
import { stripTitleNumberingLoose } from '../lib/hygiene'
import { LAYER } from '../lib/layers'
import { menuItems, menuStep } from '../lib/menuStep'
import { titleCase } from '../lib/textCase'
import { type MenuPlacement, placeMenu, useCloseOnMove, useKeepInWindow } from './menuPlacement'
import { Tooltip } from './Tooltip'

// Re-exported so Field.tsx keeps importing the shape from here while the definition
// lives in lib alongside the buildFieldSpecs that produces it.
export type { InsertSource }

interface Props {
  fieldName: string
  sources: InsertSource[]
  // The field's current value, for the case transforms and their previews.
  value: string
  // A pre-resolved "without version" result for this field (album: its own value
  // with the mix parenthetical stripped, or the title's when the album is empty).
  // The editor owns the cross-field fallback, so the menu just renders it when set.
  cleanResult?: string
  // The field's value rebuilt from the settings' title format (title only), already
  // resolved and only passed when it changes something — a title already wearing
  // the pattern gets no row, so a second apply can never stack the prefix.
  formatResult?: string
  // What a release or the load-time clean-up replaced in this field. The editor's restore
  // records its own Undo step and writes the value, so the row hands the pick to it instead
  // of onChange.
  restore?: FieldRestore
  inputRef: React.RefObject<HTMLInputElement | HTMLTextAreaElement | null>
  // Held by the field, which opens the menu with ↓ from the end of its box.
  triggerRef: React.RefObject<HTMLButtonElement | null>
  onChange: (value: string) => void
  // Where its button stands in a box of several lines: on the first one, or on top of the box.
  line?: 'first' | 'above'
}

// In-field actions menu: inserts the current value of another metadata field at
// the caret ("add the year to the title" without retyping), and fixes the value's
// case (rip tags often arrive ALL CAPS). It inserts the resolved value — never a
// live {token} — because tags must store final strings; template behaviour stays
// in the filename's RenameModal. Same interaction pattern as Select: backdrop
// click or Escape closes, arrows cycle, focus hands back to the input. The caret
// is captured on the trigger's mousedown, while the input still has focus (the
// click itself blurs it); when the input wasn't focused at all the value appends
// at the end, which matches the common intent.
const BUTTON_LINE = { first: 'top-1.5 compact:top-0.5', above: 'bottom-full' }

export function FieldInsertMenu({
  fieldName,
  sources,
  value,
  cleanResult,
  formatResult,
  restore,
  inputRef,
  triggerRef,
  onChange,
  line,
}: Props): React.JSX.Element | null {
  const { t: tr } = useTranslation()
  const [open, setOpen] = useState(false)
  const keyed = useKeyedChange(open)
  const menuRef = useRef<HTMLDivElement>(null)
  // Portaled out of the field's scrolling pane, which clipped a long menu (Settings >
  // Naming lists 35 fields), and placed in the window under the field, right-aligned to it.
  const [pos, setPos] = useState<MenuPlacement | null>(null)
  useCloseOnMove(open, menuRef, setOpen, () => triggerRef.current?.parentElement)
  useKeepInWindow(open, pos, menuRef, setPos)
  const caretRef = useRef<{ start: number; end: number } | null>(null)
  const fromMouseRef = useRef(false)

  useEffect(() => {
    if (!open) return
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
  }, [open])

  // Only the transforms that change something: offering "UPPERCASE" on an
  // already-uppercase field would be a dead action that makes the menu feel
  // broken. The labels themselves demonstrate each effect, so no preview is
  // redundant with them.
  const transforms = [
    { key: 'case-title', label: tr('editor.caseTitle'), result: titleCase(value) },
    { key: 'case-lower', label: tr('editor.caseLower'), result: value.toLocaleLowerCase() },
    { key: 'case-upper', label: tr('editor.caseUpper'), result: value.toLocaleUpperCase() },
  ].filter((t) => t.result !== value)

  // Only the title carries rip numbering ("01 Label Red"), so the strip row is offered
  // there alone. The loose strip reaches the separator-less bare number the bulk ⌘K
  // command leaves alone — safe in a menu that previews the result on one visible title.
  // Guarded like the case rows: an un-numbered title (result unchanged) gets no dead row.
  const stripped = fieldName === 'title' ? stripTitleNumberingLoose(value) : value
  if (stripped !== value)
    transforms.push({
      key: 'strip-numbering',
      label: tr('editor.stripNumbering'),
      result: stripped,
    })

  // "Base title" sits with the case rows because it too rewrites the field in
  // place; the editor only passes it when stripping actually drops a parenthetical,
  // so unlike the case rows it needs no self-filter.
  if (cleanResult)
    transforms.push({ key: 'clean', label: tr('editor.baseTitle'), result: cleanResult })

  // The title-format rewrite leads the section: it is the row the pattern user came
  // for, and like cleanResult it arrives pre-resolved and only when it changes something.
  if (formatResult)
    transforms.unshift({
      key: 'title-format',
      label: tr('editor.applyTitleFormat'),
      result: formatResult,
    })

  if (!restore && sources.length === 0 && transforms.length === 0) return null

  function captureCaret(): void {
    const el = inputRef.current
    if (!el) return
    caretRef.current =
      document.activeElement === el
        ? { start: el.selectionStart ?? el.value.length, end: el.selectionEnd ?? el.value.length }
        : { start: el.value.length, end: el.value.length }
  }

  function close(): void {
    setOpen(false)
    const el = inputRef.current
    el?.focus()
    const caret = caretRef.current
    if (caret) el?.setSelectionRange(caret.start, caret.end)
  }

  function pick(value: string): void {
    const el = inputRef.current
    if (!el) return
    const caret = caretRef.current ?? { start: el.value.length, end: el.value.length }
    onChange(el.value.slice(0, caret.start) + value + el.value.slice(caret.end))
    setOpen(false)
    const at = caret.start + value.length
    // The controlled value lands on the next render; focus and place the caret
    // after it so the inserted text is not left selected or out of view.
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(at, at)
    })
  }

  // Unlike an insert, a transform replaces the whole value; the caret lands at
  // the end, like after typing.
  function applyTransform(result: string): void {
    onChange(result)
    setOpen(false)
    requestAnimationFrame(() => {
      const el = inputRef.current
      el?.focus()
      el?.setSelectionRange(result.length, result.length)
    })
  }

  // Every key the menu handles stops here, as in TrackContextMenu: the editor's global
  // shortcuts listen on the window, and an arrow meant for the menu must not also step
  // the track list. Tab closes the menu back onto its field instead of walking on through
  // the form with the menu left hanging open.
  function onMenuKeyDown(e: React.KeyboardEvent): void {
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault()
      e.stopPropagation()
      close()
      return
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.stopPropagation()
      return
    }
    const items = menuItems(menuRef.current, '[role="menuitem"]')
    if (items.length === 0) return
    const idx = items.indexOf(document.activeElement as HTMLElement)
    const next = menuStep(e.key, idx, items.length)
    if (next === null) return
    e.preventDefault()
    e.stopPropagation()
    items[next].focus()
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-testid={`field-insert-${fieldName}`}
        data-first-line={line === 'first' ? 'true' : 'false'}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={tr('editor.fieldActions')}
        tabIndex={-1}
        onMouseDown={() => {
          fromMouseRef.current = true
          captureCaret()
        }}
        onClick={() => {
          if (!fromMouseRef.current) captureCaret()
          fromMouseRef.current = false
          if (!open) {
            const r = triggerRef.current?.parentElement?.getBoundingClientRect()
            if (r) setPos(placeMenu(r, 'end'))
          }
          setOpen(!open)
        }}
        className={`absolute right-1.5 ${line ? BUTTON_LINE[line] : 'top-1/2 -translate-y-1/2'} press rounded p-1 text-fg-faint transition-opacity hover:bg-[var(--color-hover)] hover:text-fg focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100 ${
          open ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <Ellipsis className="h-3.5 w-3.5" aria-hidden="true" />
        {/* Only when closed: once the menu is open the tooltip would hover over its own
            items. */}
        {!open && <Tooltip label={tr('editor.fieldActions')} />}
      </button>
      {open &&
        pos &&
        createPortal(
          <>
            <button
              type="button"
              data-testid="field-insert-backdrop"
              aria-label={tr('common.close')}
              // A pointer-only click catcher: keyboard users close with Escape or Tab.
              tabIndex={-1}
              onClick={close}
              className="fixed inset-0 cursor-default"
              style={{ zIndex: LAYER.overlay }}
            />
            <div
              ref={menuRef}
              role="menu"
              data-testid="field-insert-menu"
              aria-label={tr('editor.fieldActions')}
              onKeyDown={onMenuKeyDown}
              data-opens={pos.bottom !== undefined ? 'up' : 'down'}
              data-bare={keyed}
              style={{
                top: pos.top,
                bottom: pos.bottom,
                right: pos.right,
                maxHeight: pos.maxHeight,
              }}
              className={`${MENU_SURFACE} animate-pop-flat fixed z-50 min-w-[220px] overflow-y-auto ${pos.bottom !== undefined ? 'origin-bottom-right' : 'origin-top-right'}`}
            >
              {restore && (
                <button
                  type="button"
                  role="menuitem"
                  data-testid="field-insert-option-restore"
                  onClick={() => {
                    restore.onRestore()
                    close()
                  }}
                  className="flex w-full items-baseline justify-between gap-3 rounded px-2.5 py-1.5 text-left text-xs hover:bg-[var(--color-hover)]"
                >
                  <span className="shrink-0 text-fg">{tr('editor.restoreField')}</span>
                  <span className="max-w-[11rem] truncate text-fg-faint">{restore.value}</span>
                </button>
              )}
              {restore && (sources.length > 0 || transforms.length > 0) && (
                <hr className="my-1 border-t border-[var(--color-line)]" />
              )}
              {sources.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  role="menuitem"
                  data-testid={`field-insert-option-${s.key}`}
                  onClick={() => pick(s.value)}
                  className="flex w-full items-baseline justify-between gap-3 rounded px-2.5 py-1.5 text-left text-xs hover:bg-[var(--color-hover)]"
                >
                  <span className="shrink-0 text-fg">{s.label}</span>
                  <span className="max-w-[11rem] truncate text-fg-faint">{s.value}</span>
                </button>
              ))}
              {sources.length > 0 && transforms.length > 0 && (
                <hr className="my-1 border-t border-[var(--color-line)]" />
              )}
              {transforms.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  role="menuitem"
                  data-testid={`field-insert-option-${t.key}`}
                  onClick={() => applyTransform(t.result)}
                  className="flex w-full items-baseline justify-between gap-3 rounded px-2.5 py-1.5 text-left text-xs hover:bg-[var(--color-hover)]"
                >
                  <span className="shrink-0 text-fg">{t.label}</span>
                  <span className="max-w-[11rem] truncate text-fg-faint">{t.result}</span>
                </button>
              ))}
            </div>
          </>,
          document.body,
        )}
    </>
  )
}
