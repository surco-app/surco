import { Braces, ChevronDown, Lock, Undo2 } from 'lucide-react'
import type React from 'react'
import { memo, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { csvHas, toggleCsv } from '../../../shared/csv'
import { useKeyedChange } from '../hooks/useKeyedChange'
import { useLatest } from '../hooks/useLatest'
import { useSkeletonHandoff } from '../hooks/useSkeletonHandoff'
import type { TagList } from '../lib/bulkEdit'
import type { FieldFormatAction, FieldRestore } from '../lib/fieldSpecs'
import type { FieldWidth } from '../lib/fields'
import { MENU_SURFACE } from '../lib/floatSurface'
import { caretAtEdge } from '../lib/keymap'
import { menuItems, menuStep } from '../lib/menuStep'
import { holdPendingEdit } from '../lib/pendingEdits'
import { FieldInsertMenu, type InsertSource } from './FieldInsertMenu'
import { showOption } from './Select'
import { ChipSlot, SuggestionChips } from './SuggestionChips'
import { Tooltip } from './Tooltip'

// How long typing pauses before the edit is committed to the global track array. Each
// keystroke that reaches that array re-runs an O(number of tracks) derived pipeline
// (duplicate scan, quality/format tallies, filter+sort), so on a big crate committing
// per keystroke is what made typing lag. Buffering here and committing on a pause keeps
// the field instant and runs that walk once per edit instead of once per keypress.
const COMMIT_DEBOUNCE_MS = 200

// Sized for the longest value each tag holds: "128.5" in a short box, "C# minor" in a word
// one, a hyphenated ISRC in a medium one.
const WIDTH_CLASS: Record<FieldWidth, string> = {
  short: 'w-20',
  word: 'w-28',
  medium: 'w-40',
}

// The box grows its right padding with the buttons inside it, never its width.
const BUTTON_SLOT = ['right-1.5', 'right-7', 'right-12.5']
const BUTTON_PADDING = ['', 'pr-7', 'pr-14', 'pr-20']
// The lock is narrower than a button: with a button's room "empty" was cut in a short box.
const LOCK_PADDING = 'pr-6'

// The colour of the text is not eased: a cut text changes hands with the one drawn over it at once.
// The app's focus ring is left out: around a box it would reach the next one in the compact form.
const BOX_CLASS =
  'block w-full border outline-none transition-[background-color,border-color] placeholder:text-fg-faint focus:border-[var(--color-accent)] focus-visible:shadow-none'

// Every field shows its box at rest, so an empty one reads as a place to write.
const FIELD_BOX_BASE_CLASS = `${BOX_CLASS} rounded-lg border-[var(--color-line-strong)] bg-[var(--color-field-rest)] px-2.5 py-[5px] text-sm compact:py-1`
const FIELD_HOVER_CLASS = 'hover:bg-[var(--color-hover)]/50 focus:bg-[var(--color-field)]'
export const FIELD_BOX_CLASS = `${FIELD_BOX_BASE_CLASS} ${FIELD_HOVER_CLASS}`

// The title and the artist read as the name of the track, so their box waits, already taking its
// place, until the pointer is on them or the caret in them.
const HEADING_BOX_CLASS = `${BOX_CLASS} rounded-md border-transparent px-2 group-hover:border-[var(--color-line-strong)]`
const HEADING_HOVER_CLASS = 'group-hover:bg-[var(--color-field-rest)] focus:bg-[var(--color-field)]'

const HEADING_TYPE_CLASS = {
  title: 'text-xl leading-6 compact:text-base compact:leading-[22px]',
  artist: 'text-base leading-6 compact:text-sm compact:leading-5',
}
const HEADING_TEXT_CLASS = {
  title: `max-h-[calc(2lh+6px)] resize-none overflow-y-auto py-0.5 font-semibold placeholder:font-normal [field-sizing:content] [scrollbar-width:none] ${HEADING_TYPE_CLASS.title}`,
  artist: `truncate py-0.5 text-fg-muted ${HEADING_TYPE_CLASS.artist}`,
}

// Seven whole lines at most. Its bottom padding is the gap a line leaves above its letters, so
// scrolled to the top nothing of the eighth shows in it. A scroll bar would take width from the
// text and break its lines elsewhere than at rest.
const COMMENT_BOX_CLASS =
  'field-sizing-content max-h-[calc(7lh+10px)] min-h-8 resize-none pb-1 compact:max-h-[calc(7lh+10px)] compact:min-h-0 [scrollbar-width:none]'

// The gap between fields, wider where a label sits above its box, so it reads with that box and
// not with the one before it.
export const FIELD_GAP_CLASS = 'gap-y-4 beside:gap-y-2 compact:gap-y-2 compact:beside:gap-y-1'

// The two tracks of the form's list, taken by each row so every label shares one and every box
// the other. Below 24rem the label goes above its box.
export const FIELD_ROW_CLASS = 'beside:col-span-2 beside:grid beside:grid-cols-subgrid'

export const FIELD_LABEL_CLASS =
  'flex min-w-0 items-center gap-1.5 text-xs font-medium text-fg-dim beside:min-h-8 compact:beside:min-h-[30px] beside:max-w-32 beside:self-start'
export const FIELD_STACKED_LABEL_CLASS = `${FIELD_LABEL_CLASS} mb-1.5 compact:mb-0.5 beside:mb-0`

// The chips bring their own gap from the box; the one after them is wider than between fields,
// so they read with the box above.
export const FIELD_CHIPS_CLASS = 'pb-1'

// A title is one line however it is drawn: a break inside it is a space, and one at an end,
// which copying a whole line brings along, is nothing.
const LINE_BREAK = /[\r\n\u2028\u2029]/
function oneLine(text: string): string {
  return text
    .replace(/^\s*[\r\n\u2028\u2029]\s*|\s*[\r\n\u2028\u2029]\s*$/g, '')
    .replace(/\s*[\r\n\u2028\u2029]\s*/g, ' ')
}

const TEXT_BOXES = 'input[data-testid^="field-"]:not([type]), textarea[data-testid^="field-"]'

// The field-* text boxes in DOM order are the set Enter steps through. Field draws its input
// with no type; a checkbox such as Compilation, or any other control, takes no text, so a
// Return that landed on it would stop the walk there.
export function focusFieldBeside(from: HTMLElement, step: 1 | -1): void {
  const fields = Array.from(document.querySelectorAll<HTMLElement>(TEXT_BOXES))
  fields[fields.indexOf(from) + step]?.focus()
}

// A click that misses the box, on its label or between its chips, writes in it. The row a field
// shares answers for the one under the pointer, and what a menu draws outside it is not its own.
export function focusRowField(e: React.MouseEvent<HTMLElement>): void {
  const row = e.currentTarget
  const at = e.target as HTMLElement
  if (e.button !== 0 || !row.contains(at) || at.closest('[data-field-row]') !== row) return
  if (at.closest('button, input, textarea, [data-menu]')) return
  const box = row.querySelector<HTMLInputElement | HTMLTextAreaElement>(TEXT_BOXES)
  if (!box) return
  e.preventDefault()
  box.focus()
  box.setSelectionRange(box.value.length, box.value.length)
}

interface FieldProps {
  name: string
  label: string
  value: string
  onChange: (v: string) => void
  // A mixed field typed into and emptied again takes back what it wrote to the selection;
  // false when there was nothing of its own left to take back.
  onRevert?: () => boolean
  width?: FieldWidth
  multiline?: boolean
  // Drawn beside the cover, large and under no label: its name shows in grey while it is empty.
  heading?: 'title' | 'artist'
  // Joined onto a row after another bounded field: the label sits beside the box instead of
  // in the form's label column.
  inline?: boolean
  // The bounded fields that follow this one on its row.
  trailing?: React.ReactNode
  required?: boolean
  // Required and still empty: drawn as the amber dot, read out as a description.
  invalid?: boolean
  // The selection's tracks disagree: described in words, since the placeholder saying so
  // is dropped by screen readers once the field has focus.
  mixed?: boolean
  mixedValues?: { value: string; count: number }[]
  placeholder?: string
  placeholderTooltip?: boolean
  placeholderHint?: string
  suggestions?: string[]
  tagList?: TagList
  // An audio-derived suggestion (BPM/Key) is still being detected — show a placeholder
  // chip until the real one lands, so it doesn't pop into empty space.
  suggesting?: boolean
  audioDerived?: boolean
  // Suggestions may land seconds after the track opens (a release's genres): their line is
  // kept from the start.
  reserveSuggestions?: boolean
  insertSources?: InsertSource[]
  cleanResult?: string
  formatResult?: string
  formatAction?: FieldFormatAction
  restore?: FieldRestore
  // Filled by Surco from the analysis (Quality with its Auto on): shown, not typed into.
  readOnly?: boolean
  // What a screen reader hears for a read-only field; Quality's own note when absent.
  readOnlyNote?: string
}

// Memoized so a keystroke in one field doesn't re-render every other visible field:
// the editor hands each Field a stable onChange (setField is identity-stable) and a
// primitive value, so only the field whose value changed re-renders.
export const Field = memo(function Field({
  name,
  label,
  value,
  onChange,
  onRevert,
  width,
  multiline,
  heading,
  inline,
  trailing,
  required,
  invalid,
  mixed,
  mixedValues,
  placeholder,
  placeholderTooltip,
  placeholderHint,
  suggestions,
  tagList,
  suggesting,
  audioDerived,
  reserveSuggestions,
  insertSources,
  cleanResult,
  formatResult,
  formatAction,
  restore,
  readOnly,
  readOnlyNote,
}: FieldProps): React.JSX.Element {
  const inputRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null)
  const { t: tr } = useTranslation()
  const inputId = useId()
  const requiredNoteId = useId()
  const mixedNoteId = useId()
  const readOnlyNoteId = useId()
  const restoreNoteId = useId()
  const describedBy =
    [invalid && requiredNoteId, mixed && mixedNoteId, readOnly && readOnlyNoteId]
      .filter(Boolean)
      .join(' ') || undefined
  // The text the input shows while the user types, kept local so a keystroke doesn't
  // touch the global track array (and its O(n) pipeline) until they pause or leave.
  const [draft, setDraft] = useState(value)
  const [valuesOpen, setValuesOpen] = useState(false)
  const valuesKeyed = useKeyedChange(valuesOpen)
  const [valueCut, setValueCut] = useState(false)
  const wraps = heading === 'title'
  const shownPlaceholder =
    heading && !placeholderTooltip ? [label, placeholder].filter(Boolean).join(' · ') : placeholder
  const [suggestionsLate] = useState(!!reserveSuggestions && !suggestions?.length)
  const suggestionsHandoff = useSkeletonHandoff(
    !!suggesting && !(suggestions && suggestions.length > 0),
    !!suggestions && suggestions.length > 0,
  )
  const valuesRef = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!valuesOpen) return
    const close = (e: MouseEvent) => {
      if (!valuesRef.current?.contains(e.target as Node)) setValuesOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [valuesOpen])
  const valuesListRef = useRef<HTMLDivElement>(null)
  // Whether the box keeps what it knew at its last focus when the list hands the focus back:
  // yes when the list opened from the box or a value was picked there, no when a click on
  // the chevron opened it, since the box may never have had the focus before.
  const keepMixedAtFocus = useRef(false)
  // The list takes the focus on its first value so the keyboard can reach it, and hands it
  // back to the text box when it closes with nothing else holding it: the chevron is out of
  // the tab order, so a focus left there is a ring the user never sees.
  useEffect(() => {
    if (!valuesOpen) return
    const first = menuItems(valuesListRef.current, '[role="option"]')[0]
    if (first) showOption(valuesListRef.current, first)
    return () => {
      const at = document.activeElement
      if (at && at !== document.body) return
      const atFocus = mixedAtFocus.current
      inputRef.current?.focus()
      if (keepMixedAtFocus.current) mixedAtFocus.current = atFocus
    }
  }, [valuesOpen])
  // Tab is the next control, not the next value: closing hands the focus back to the
  // text box (the effect above) before the browser's own Tab runs, so it carries on from it.
  const onValuesKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      setValuesOpen(false)
      return
    }
    if (e.key === 'Tab') {
      setValuesOpen(false)
      return
    }
    const items = menuItems(valuesListRef.current, '[role="option"]')
    const next = menuStep(e.key, items.indexOf(document.activeElement as HTMLElement), items.length)
    if (next === null || items.length === 0) return
    e.preventDefault()
    e.stopPropagation()
    showOption(valuesListRef.current, items[next])
  }
  const listsValues = mixed === true && (mixedValues?.length ?? 0) > 0
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  // Whether the user has an edit in flight the global state hasn't caught up to yet
  // (typed but the debounce hasn't fired). The Editor remounts per track (key={track.id}),
  // so a new track selected arrives as a fresh mount, not a `value` prop change — which
  // leaves exactly one reason `value` changes under a mounted field: the state moved on
  // its own (an undo, a landed auto-match, an applied Discogs release). We adopt that only
  // when the field is clean; if the user is mid-edit their words win, so a match landing on
  // the very row they're typing into can't silently revert it a few seconds later.
  const dirty = useRef(false)
  useEffect(() => {
    if (!dirty.current) setDraft(value)
  }, [value])
  // Commit now: flush any pending debounce and push the buffered text up. Used by the
  // debounce, by blur, and by the chips/menu so every path funnels through one place.
  function commit(text: string): void {
    const next = wraps ? oneLine(text) : text
    clearTimeout(timer.current)
    dirty.current = false
    setDraft(next)
    onChange(next)
  }
  // Typed text written on a pause, Enter, blur or flush. Text typed back to what the field
  // held writes nothing, so it leaves no ⌘Z step and keeps the redo. A field that was mixed
  // when it took the focus shows blank over values that differ: once a pause wrote one value
  // over the selection, emptying it again takes that write back rather than blanking every
  // track. Picking from the chips or the values list is a choice the DJ made, so it writes
  // as asked and the field stops counting as mixed.
  const mixedAtFocus = useRef(false)
  function commitTyped(next: string): void {
    const takeBack = mixedAtFocus.current && next === ''
    if (!takeBack && next !== value) {
      commit(next)
      return
    }
    clearTimeout(timer.current)
    dirty.current = false
    if (takeBack && !onRevert?.()) setDraft(value)
    else setDraft(next)
  }
  function pick(next: string): void {
    mixedAtFocus.current = false
    keepMixedAtFocus.current = true
    commit(next)
  }
  // The title keeps two lines and a comment grows to seven, and a longer one says it goes on.
  const lines = wraps || !!multiline
  const [textCut, setTextCut] = useState(false)
  const [writing, setWriting] = useState(false)
  const drawnCut = textCut && !writing
  // biome-ignore lint/correctness/useExhaustiveDependencies: the text shown is the trigger to measure again, not a value read in the body.
  useLayoutEffect(() => {
    const box = inputRef.current
    if (!lines || !box) return
    const measure = () => setTextCut(box.scrollHeight > box.clientHeight + 1)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(box)
    return () => ro.disconnect()
  }, [lines, draft, shownPlaceholder])
  const typed = useRef(value)
  function onType(text: string): void {
    const next = wraps ? oneLine(text) : text
    dirty.current = true
    typed.current = next
    setDraft(next)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => commitTyped(next), COMMIT_DEBOUNCE_MS)
  }
  // Breaks are kept out before they get in, whichever keys or paste bring them: text changed
  // after it lands would lose the caret and the browser's own ⌘Z.
  useEffect(() => {
    const box = inputRef.current
    if (!wraps || !box) return
    const onBeforeInput = (e: InputEvent) => {
      const text = e.data ?? ''
      if (/^insert(LineBreak|Paragraph)$/.test(e.inputType)) e.preventDefault()
      else if (LINE_BREAK.test(text)) {
        e.preventDefault()
        const line = oneLine(text)
        if (line) document.execCommand('insertText', false, line)
      }
    }
    box.addEventListener('beforeinput', onBeforeInput)
    return () => box.removeEventListener('beforeinput', onBeforeInput)
  }, [wraps])
  const insertTriggerRef = useRef<HTMLButtonElement>(null)
  const restoreRef = useRef<HTMLButtonElement>(null)
  // The buttons inside the box are out of the tab order, so ↓ with the caret at the end of
  // the text opens the field's menu or its values list, as a macOS combo box opens its list,
  // and on a field with neither it moves to the restore arrow. ⌥↓ stays the step to the next
  // track, mid-text ↓ stays the caret's, and with nothing to open the key is left alone. The
  // values list and the arrow take the focus, and the blur that follows would write the
  // half-typed text, over every track or over the value the arrow restores, so they wait
  // until that text is written.
  function openFromKeyboard(): boolean {
    if (insertTriggerRef.current) {
      insertTriggerRef.current.click()
      return true
    }
    if (dirty.current) return false
    if (listsValues) {
      keepMixedAtFocus.current = true
      setValuesOpen(true)
      return true
    }
    if (restoreRef.current) {
      restoreRef.current.focus()
      return true
    }
    return false
  }
  // The form is keyboard-first, so Enter commits what's typed at once (no waiting on the
  // pause-debounce) and moves to the next field — type→Enter→type walks a whole release
  // in without the mouse. The "next field" is the following field-* text box in DOM order;
  // the last field just commits with nowhere to advance. Any modifier (⌘/Ctrl/Alt/Shift, and
  // the IME composition Enter) is left alone so it can't steal ⌘⏎ (convert) or an
  // insert-menu selection.
  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>): void {
    if (
      e.key === 'ArrowDown' &&
      !e.altKey &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.shiftKey &&
      !e.nativeEvent.isComposing &&
      caretAtEdge(e.currentTarget, 'end')
    ) {
      if (openFromKeyboard()) e.preventDefault()
      return
    }
    if (
      e.key !== 'Enter' ||
      multiline ||
      e.metaKey ||
      e.ctrlKey ||
      e.altKey ||
      e.shiftKey ||
      e.nativeEvent.isComposing
    )
      return
    e.preventDefault()
    if (dirty.current) commitTyped(draft)
    focusFieldBeside(e.currentTarget, 1)
  }
  // Text still in its pause is committed when a command or a selection change asks for it,
  // and when the field goes away. The selection flushes before it moves, so by the time a
  // track switch unmounts the field it is clean and nothing lands on the next track.
  const latestCommit = useLatest(commitTyped)
  useEffect(() => {
    const flush = () => {
      if (dirty.current) latestCommit.current(typed.current)
    }
    const release = holdPendingEdit(flush)
    return () => {
      release()
      flush()
    }
  }, [latestCommit])
  // A field never offers itself, and an empty field has nothing to insert.
  const insertable = (insertSources ?? [])
    .filter((s) => s.key !== name && s.value.trim() !== '')
    .map((s) => (wraps ? { ...s, value: oneLine(s.value) } : s))
  // The menu also formats the field's own text and can offer a "without version"
  // result, so on fields that host it (insertSources provided) it appears whenever
  // there is something to insert, text to format, a clean-up to apply, OR a value to
  // restore (a release may have emptied the field, leaving nothing else in it).
  const hasMenu =
    insertSources !== undefined &&
    (insertable.length > 0 || draft.trim() !== '' || !!cleanResult || !!formatResult || !!restore)
  // The buttons inside the box fill slots from the right: the menu, the mixed-values chevron
  // or the lock (one needs a single track, the others several), then the format braces, then
  // the restore arrow, so the ones already there keep their place when another appears. Over
  // the title they stand on top of the box, where they take no room from its two lines.
  const edgeButton = hasMenu || listsValues || !!readOnly
  const buttonCount = [edgeButton, !!formatAction, !!restore].filter(Boolean).length
  const boxButtons = wraps ? Number(!!readOnly) : buttonCount
  const boxPadding = readOnly && boxButtons === 1 ? LOCK_PADDING : BUTTON_PADDING[boxButtons]
  const buttonLine = wraps
    ? 'bottom-full'
    : multiline
      ? 'top-1.5 compact:top-1'
      : 'top-1/2 -translate-y-1/2'
  const requiredDot = invalid && (
    <span
      data-testid={`field-required-${name}`}
      aria-hidden="true"
      className={`h-1.5 w-1.5 rounded-full bg-warn ${
        heading ? 'pointer-events-none absolute top-1/2 -left-2 -translate-y-1/2' : 'shrink-0'
      }`}
    />
  )
  const labelEl = heading ? (
    <label htmlFor={inputId} className="sr-only">
      {label}
    </label>
  ) : (
    <label
      htmlFor={inputId}
      className={`${width ? FIELD_LABEL_CLASS : FIELD_STACKED_LABEL_CLASS} ${
        readOnly ? '' : 'cursor-text'
      } ${width ? 'min-h-8 whitespace-nowrap compact:min-h-[30px]' : ''} ${
        width && !inline ? 'beside:whitespace-normal' : ''
      }`}
    >
      {label}
      {/* A required field that's still empty isn't an error the user made — it's a
            calm "you'll need this before converting" cue. Reserve danger-red for true
            mistakes and mark the gap with an amber dot, the app's own attention colour. */}
      {requiredDot}
    </label>
  )
  const restoreButton = restore && (
    <button
      type="button"
      data-testid={`field-restore-${name}`}
      aria-label={`${tr('editor.restoreField')} · ${restore.value}`}
      aria-describedby={restore.reasons ? restoreNoteId : undefined}
      tabIndex={-1}
      ref={restoreRef}
      // A blur would commit what is typed, the field would stop holding what was
      // written and the arrow would unmount before its click.
      onMouseDown={(e) => e.preventDefault()}
      // Reached with ↓ from the box, so Escape and ↑ go back to it; Escape stops there
      // rather than reach the app's own, which would clear the selection.
      onKeyDown={(e) => {
        if (e.key !== 'Escape' && e.key !== 'ArrowUp') return
        e.preventDefault()
        e.stopPropagation()
        inputRef.current?.focus()
      }}
      onClick={() => {
        clearTimeout(timer.current)
        dirty.current = false
        restore.onRestore()
        inputRef.current?.focus()
      }}
      className={`press rounded p-1 text-fg-faint opacity-0 transition-opacity hover:bg-[var(--color-hover)] hover:text-fg focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100 absolute ${buttonLine} ${
        BUTTON_SLOT[Number(edgeButton) + Number(!!formatAction)]
      }`}
    >
      <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
      <Tooltip label={`${tr('editor.restoreField')} · ${restore.value}`} hint={restore.reasons} />
      {restore.reasons && (
        <span id={restoreNoteId} className="sr-only">
          {restore.reasons}
        </span>
      )}
    </button>
  )
  const boxProps = {
    ref: inputRef,
    id: inputId,
    'data-testid': `field-${name}`,
    // Empty-but-required is not a wrong entry, so it isn't aria-invalid: the field
    // says it is required and, while empty, describes why the dot is there.
    'aria-required': required || undefined,
    'aria-describedby': describedBy,
    value: draft,
    dir: 'auto',
    spellCheck: width || name === 'catalogNumber' || name === 'isrc' ? false : undefined,
    readOnly,
    placeholder: shownPlaceholder,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      onType(e.target.value),
    onKeyDown,
    onFocus: () => {
      mixedAtFocus.current = !!mixed
      if (lines) setWriting(true)
    },
    onBlur: () => {
      // Another app in front blurs the box too, but it stays the one being written in.
      if (lines && inputRef.current !== document.activeElement) {
        setWriting(false)
        if (inputRef.current) inputRef.current.scrollTop = 0
      }
      if (dirty.current) commitTyped(draft)
    },
  }
  const boxClass = `${
    heading
      ? `${HEADING_BOX_CLASS} ${HEADING_TEXT_CLASS[heading]} ${
          readOnly ? 'cursor-default group-hover:border-dashed' : HEADING_HOVER_CLASS
        }`
      : `${FIELD_BOX_BASE_CLASS} ${readOnly ? 'cursor-default border-dashed' : FIELD_HOVER_CLASS}`
  } ${boxPadding}`
  const control = (
    <>
      <span
        ref={valuesRef}
        className={`relative block ${width ? WIDTH_CLASS[width] : ''}`}
        onPointerEnter={() => {
          const input = inputRef.current
          setValueCut(!!input && ((wraps && textCut) || input.scrollWidth > input.clientWidth))
        }}
      >
        {lines ? (
          <textarea
            rows={1}
            {...boxProps}
            className={`${boxClass} ${multiline ? COMMENT_BOX_CLASS : ''} ${
              drawnCut ? 'overflow-y-hidden text-transparent placeholder:text-transparent' : ''
            }`}
          />
        ) : (
          <input {...boxProps} className={`truncate ${boxClass}`} />
        )}
        {heading && requiredDot}
        {/* A text box cannot end in an ellipsis, so while it is not being written in the same
            text is drawn over it cut to its lines, broken where the box breaks it. */}
        {drawnCut && (
          <span
            data-testid={`field-cut-${name}`}
            aria-hidden="true"
            dir="auto"
            className={`pointer-events-none absolute inset-x-px top-px break-words whitespace-pre-wrap tabular-nums ${
              wraps
                ? `my-0.5 line-clamp-2 px-2 ${HEADING_TYPE_CLASS.title} ${draft === '' ? '' : 'font-semibold'}`
                : 'mt-1.5 line-clamp-7 px-2.5 text-sm compact:mt-1'
            } ${draft === '' ? 'text-fg-faint' : ''} ${boxPadding}`}
          >
            {draft || shownPlaceholder}
          </span>
        )}
        {readOnly && (
          <Lock
            data-testid={`field-locked-${name}`}
            className="pointer-events-none absolute top-1/2 right-2 h-3 w-3 -translate-y-1/2 text-fg-faint"
            aria-hidden="true"
          />
        )}
        {/* The placeholder is cut with an ellipsis in a narrow form; the tooltip keeps it whole. */}
        {(mixed || readOnly) && placeholderTooltip && placeholder && (
          <Tooltip label={placeholderHint ?? placeholder} hoverOnly />
        )}
        {draft !== '' && <Tooltip label={valueCut ? draft : ''} hoverOnly />}
        {listsValues && (
          <>
            <button
              type="button"
              data-testid={`field-values-${name}`}
              aria-label={`${label}: ${placeholderHint ?? placeholder ?? ''}`}
              aria-haspopup="listbox"
              aria-expanded={valuesOpen}
              tabIndex={-1}
              onClick={() => {
                keepMixedAtFocus.current = false
                setValuesOpen((o) => !o)
              }}
              className="press absolute top-1/2 right-1 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-fg-faint hover:bg-[var(--color-hover)] hover:text-fg"
            >
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            {valuesOpen && (
              <div
                role="listbox"
                data-menu
                data-testid={`field-values-${name}-listbox`}
                aria-label={label}
                ref={valuesListRef}
                onKeyDown={onValuesKeyDown}
                data-bare={valuesKeyed}
                className={`${MENU_SURFACE} animate-pop-flat absolute top-full right-0 left-0 z-30 mt-1 max-h-64 origin-top-right overflow-y-auto`}
              >
                {mixedValues?.map(({ value: v, count }, i) => (
                  <button
                    key={v}
                    type="button"
                    role="option"
                    aria-selected={false}
                    data-testid={`field-values-${name}-option-${i}`}
                    onClick={() => {
                      setValuesOpen(false)
                      pick(v)
                    }}
                    className="flex w-full items-center gap-3 rounded px-2 py-1.5 text-left text-sm hover:bg-[var(--color-hover)]"
                  >
                    <span className="min-w-0 flex-1 truncate">{v}</span>
                    <span className="shrink-0 text-xs tabular-nums text-fg-faint">{count}</span>
                  </button>
                ))}
                <hr
                  role="presentation"
                  className="my-1 border-0 border-t border-[var(--color-line)]"
                />
                <button
                  type="button"
                  role="option"
                  aria-selected={false}
                  data-testid={`field-values-clear-${name}`}
                  onClick={() => {
                    setValuesOpen(false)
                    pick('')
                  }}
                  className="flex w-full items-center rounded px-2 py-1.5 text-left text-sm text-fg-muted hover:bg-[var(--color-hover)]"
                >
                  {tr('editor.clearInAll')}
                </button>
              </div>
            )}
          </>
        )}
        {restoreButton}
        {formatAction && (
          <button
            type="button"
            data-testid={`field-format-${name}`}
            aria-label={tr('editor.applyTitleFormatHint')}
            aria-disabled={formatAction.disabled || undefined}
            tabIndex={-1}
            onClick={formatAction.disabled ? undefined : formatAction.onApply}
            className={`press absolute ${buttonLine} rounded p-1 text-fg-faint opacity-0 transition-opacity focus-visible:opacity-100 ${
              formatAction.disabled
                ? 'cursor-not-allowed group-focus-within:opacity-40 group-hover:opacity-40'
                : 'hover:bg-[var(--color-hover)] hover:text-fg group-focus-within:opacity-100 group-hover:opacity-100'
            } ${BUTTON_SLOT[Number(edgeButton)]}`}
          >
            <Braces className="h-3.5 w-3.5" aria-hidden="true" />
            <Tooltip
              label={
                formatAction.disabled && formatAction.disabledReason
                  ? formatAction.disabledReason
                  : tr('editor.applyTitleFormatHint')
              }
            />
          </button>
        )}
        {hasMenu && (
          <FieldInsertMenu
            fieldName={name}
            sources={insertable}
            value={draft}
            cleanResult={cleanResult}
            formatResult={formatResult}
            restore={restore}
            inputRef={inputRef}
            triggerRef={insertTriggerRef}
            onChange={commit}
            line={wraps ? 'above' : multiline ? 'first' : undefined}
          />
        )}
      </span>
      {invalid && (
        <span id={requiredNoteId} className="sr-only">
          {tr('editor.requiredEmpty')}
        </span>
      )}
      {mixed && (
        <span id={mixedNoteId} className="sr-only">
          {tr('editor.multipleValues')}
        </span>
      )}
      {readOnly && (
        <span id={readOnlyNoteId} className="sr-only">
          {readOnlyNote ?? tr('fields.qualityFromAnalysis')}
        </span>
      )}
      {/* Detecting the audio suggestion (BPM/Key): a placeholder chip in the exact shape
          of the real one, so the detected value swaps in without popping into empty space.
          Drops out the moment a real suggestion arrives (or the probe fails → no chip). */}
      {(suggesting || audioDerived || reserveSuggestions) &&
        !(suggestions && suggestions.length > 0) && (
          <div data-chip-line className={FIELD_CHIPS_CLASS}>
            <ChipSlot
              testId={`suggestion-${suggesting ? 'loading' : 'slot'}-${name}`}
              loading={suggesting}
            />
          </div>
        )}
      {suggestions && suggestions.length > 0 && (
        <div
          data-testid={`suggestions-${name}`}
          className={FIELD_CHIPS_CLASS}
          {...suggestionsHandoff}
        >
          <SuggestionChips
            suggestions={suggestions}
            foldKey={name}
            isOn={(s) =>
              tagList ? csvHas(draft, s, tagList.whole, tagList.separator) : draft === s
            }
            audioDerived={audioDerived}
            late={suggestionsLate}
            onPick={(s) =>
              !(audioDerived && draft === s) &&
              pick(
                tagList
                  ? toggleCsv(draft, s, tagList.whole, tagList.separator)
                  : draft === s
                    ? ''
                    : s,
              )
            }
          />
        </div>
      )}
    </>
  )
  if (heading) {
    return (
      // biome-ignore lint/a11y/noStaticElementInteractions: a pointer-only reach to the box inside, which the keyboard has of its own
      <div
        data-field-row
        data-heading={heading}
        onMouseDown={focusRowField}
        className={`group ${readOnly ? '' : 'cursor-text'} ${
          wraps ? 'flex min-h-[78px] flex-col justify-end pt-6 compact:min-h-[74px]' : ''
        }`}
      >
        {labelEl}
        {control}
      </div>
    )
  }
  if (!width) {
    return (
      // A wrapping <label> would fold the { } menu button and every chip into the input's
      // accessible name, so the label points at the input by id and the rest sits beside it.
      // biome-ignore lint/a11y/noStaticElementInteractions: a pointer-only reach to the box inside, which the keyboard has of its own
      <div
        data-field-row
        onMouseDown={focusRowField}
        className={`group ${readOnly ? '' : 'cursor-text'} ${FIELD_ROW_CLASS}`}
      >
        {labelEl}
        <div className="min-w-0">{control}</div>
      </div>
    )
  }
  // A bounded field keeps its box and chips in one column of its own width, so a detected
  // BPM chip stays under the BPM box when other short fields follow it on the row.
  const column = (
    <div data-testid={`field-column-${name}`} className="relative flex w-min max-w-full flex-col">
      {control}
    </div>
  )
  if (inline) {
    return (
      // biome-ignore lint/a11y/noStaticElementInteractions: a pointer-only reach to the box inside, which the keyboard has of its own
      <div
        data-field-row
        onMouseDown={focusRowField}
        className="group flex max-w-full flex-wrap items-start gap-x-2"
      >
        {labelEl}
        {column}
      </div>
    )
  }
  // The first field of a row: its label takes the form's label column and the fields that
  // follow it (trailing) line up beside its box, wrapping when the column runs out. With no
  // label column they wrap from the start of the row.
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a pointer-only reach to the box inside, which the keyboard has of its own
    <div
      data-field-row
      onMouseDown={focusRowField}
      className={`group flex flex-wrap items-start gap-x-2 gap-y-2 compact:gap-y-1 ${readOnly ? '' : 'cursor-text'} ${FIELD_ROW_CLASS}`}
    >
      {labelEl}
      <div className="contents beside:flex beside:min-w-0 beside:flex-wrap beside:items-start beside:gap-x-3 beside:gap-y-2 compact:beside:gap-y-1">
        {column}
        {trailing}
      </div>
    </div>
  )
})
