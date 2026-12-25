import type React from 'react'
import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CustomField, TrackMetadata } from '../../../shared/types'
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '../lib/buttons'
import { groupOfField, labeledFields } from '../lib/fields'
import { insertToken } from '../lib/insertToken'
import { renderOutputName } from '../lib/outputName'
import { ModalCloseButton, ModalHeader } from './ModalHeader'
import { ModalShell } from './ModalShell'
import { Tooltip } from './Tooltip'

const TOKEN = /\{(\w+)\}/

// The pattern field is a contenteditable line, like Finder's Rename → Format: each {field}
// is an uneditable chip under its localized name and the free text between them is plain
// text. The pattern string stays the source of truth: the DOM is read back into it on every
// edit, and rebuilt from it (with the caret placed by its offset in the string) whenever an
// edit is easier done on the string, such as a chip inserted, removed or typed in braces.
function fill(el: HTMLElement, format: string, labelOf: (key: string) => string): void {
  el.replaceChildren(
    ...format.split(TOKEN).flatMap((part, i): Node[] => {
      if (i % 2 === 0) return part ? [document.createTextNode(part)] : []
      const chip = document.createElement('span')
      chip.contentEditable = 'false'
      chip.dataset.token = part
      chip.dataset.testid = 'rename-chip'
      chip.className =
        'mx-px rounded-md bg-[var(--color-accent-soft)] px-1.5 py-px text-[var(--color-accent)]'
      chip.textContent = labelOf(part)
      return [chip]
    }),
  )
}

function serialize(node: Node): string {
  return Array.from(node.childNodes, read).join('')
}

function read(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? ''
  if (node instanceof HTMLElement && node.dataset.token) return `{${node.dataset.token}}`
  return serialize(node)
}

// Where a DOM point falls in the pattern string: everything before it, read back.
function offsetOf(el: HTMLElement, node: Node, offset: number): number {
  const range = document.createRange()
  range.setStart(el, 0)
  range.setEnd(node, offset)
  return serialize(range.cloneContents()).length
}

function selectionIn(el: HTMLElement): { start: number; end: number } | null {
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0) return null
  const range = selection.getRangeAt(0)
  if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) return null
  return {
    start: offsetOf(el, range.startContainer, range.startOffset),
    end: offsetOf(el, range.endContainer, range.endOffset),
  }
}

function placeCaret(el: HTMLElement, caret: number): void {
  let left = caret
  let at: [Node, number] = [el, el.childNodes.length]
  for (const [i, child] of Array.from(el.childNodes).entries()) {
    const length = read(child).length
    if (left === 0) {
      at = [el, i]
      break
    }
    if (child.nodeType === Node.TEXT_NODE && left <= length) {
      at = [child, left]
      break
    }
    left -= length
  }
  const range = document.createRange()
  range.setStart(...at)
  range.collapse(true)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

type Step = { format: string; caret: number }

interface Props {
  meta: TrackMetadata
  initialFormat: string
  extension: string
  customFields: readonly CustomField[]
  onApply: (outputName: string) => void
  onClose: () => void
}

// A per-track version of the Settings "File name format" editor (Meta's "Rename Files"
// dialog): build a pattern from text + metadata chips, preview it against THIS track, and
// on apply write the rendered name into the output-name field. Editing here is scoped to
// the track — it never touches the global default in Settings.
export function RenameModal({
  meta,
  initialFormat,
  extension,
  customFields,
  onApply,
  onClose,
}: Props): React.JSX.Element {
  const { t: tr } = useTranslation()
  const [format, setFormat] = useState(initialFormat)
  const [moreOpen, setMoreOpen] = useState(false)
  const formatRef = useRef<HTMLDivElement>(null)
  // Where the caret was when the field lost focus, so a field chip clicked below lands there.
  const lastCaret = useRef<{ start: number; end: number } | null>(null)

  const preview = renderOutputName(format, meta)

  const fields = labeledFields(customFields, tr)
  const labelOf = (key: string): string => fields.find((f) => f.key === key)?.label ?? key

  function show(next: string, caret: number): void {
    const el = formatRef.current
    if (!el) return
    fill(el, next, labelOf)
    el.focus()
    placeCaret(el, caret)
    setFormat(next)
  }

  // Rebuilding the field from the pattern wipes the browser's own undo, so the steps are kept
  // here: every edit records the pattern it replaced, and ⌘Z / ⇧⌘Z walk back and forth.
  const history = useRef<{ past: Step[]; future: Step[] }>({ past: [], future: [] })
  function record(): void {
    const el = formatRef.current
    const caret = (el && selectionIn(el)?.end) ?? format.length
    history.current = { past: [...history.current.past, { format, caret }], future: [] }
  }
  function edit(next: string, caret: number): void {
    record()
    show(next, caret)
  }
  function travel(from: 'past' | 'future'): void {
    const el = formatRef.current
    const steps = history.current[from]
    const to = steps.at(-1)
    if (!el || !to) return
    const here = { format, caret: selectionIn(el)?.end ?? format.length }
    const other = from === 'past' ? 'future' : 'past'
    history.current = {
      [from]: steps.slice(0, -1),
      [other]: [...history.current[other], here],
    } as { past: Step[]; future: Step[] }
    show(to.format, Math.min(to.caret, to.format.length))
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: the field is filled once from the saved pattern; later edits rebuild it themselves.
  useLayoutEffect(() => show(initialFormat, initialFormat.length), [])

  function onInput(el: HTMLDivElement): void {
    const next = serialize(el)
    const typedToken = Array.from(el.childNodes).some(
      (child) => child.nodeType === Node.TEXT_NODE && TOKEN.test(child.textContent ?? ''),
    )
    record()
    if (typedToken) show(next, selectionIn(el)?.end ?? next.length)
    else setFormat(next)
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>): void {
    if (e.nativeEvent.isComposing) return
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      travel(e.shiftKey ? 'future' : 'past')
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      e.currentTarget.closest('form')?.requestSubmit()
      return
    }
    if (e.key !== 'Backspace') return
    const el = e.currentTarget
    const at = selectionIn(el)
    if (!at || at.start !== at.end) return
    const chip = format.slice(0, at.start).match(/\{\w+\}$/)
    if (!chip) return
    e.preventDefault()
    const from = at.start - chip[0].length
    edit(format.slice(0, from) + format.slice(at.start), from)
  }
  const customKeys = new Set(customFields.map((f) => f.key))
  const where = (f: { key: string }): string =>
    customKeys.has(f.key) ? 'custom' : (groupOfField(f.key) ?? 'catalog')
  const pick = (id: string): { key: string; label: string }[] =>
    fields.filter((f) => where(f) === id)
  const rare = pick('catalog')
  const sections = [
    { id: 'identity', label: tr('fields.groupIdentity'), fields: pick('identity') },
    { id: 'order', label: tr('fields.groupOrder'), fields: pick('order') },
    { id: 'dj', label: tr('fields.groupDj'), fields: pick('dj') },
    { id: 'custom', label: tr('fields.groupCustom'), fields: pick('custom') },
    ...(moreOpen ? [{ id: 'catalog', label: tr('fields.groupCatalog'), fields: rare }] : []),
  ].filter((section) => section.fields.length > 0)

  function addToken(key: string): void {
    const el = formatRef.current
    const { start, end } = (el && selectionIn(el)) ??
      lastCaret.current ?? { start: format.length, end: format.length }
    const { value, caret } = insertToken(format, start, end, key)
    edit(value, caret)
  }

  function apply(): void {
    if (!preview) return
    onApply(preview)
    onClose()
  }

  return (
    <ModalShell
      onClose={onClose}
      backdropTestId="rename-backdrop"
      labelledBy="rename-title"
      className="flex w-[560px] flex-col rounded-2xl border border-[var(--color-line-strong)] bg-[var(--color-panel)] p-6"
      onSubmit={apply}
    >
      <ModalHeader id="rename-title" title={tr('rename.title')}>
        <ModalCloseButton testid="rename-close" onClose={onClose} />
      </ModalHeader>

      {/* biome-ignore lint/a11y/useSemanticElements: an input holds only text, and the pattern's fields show as chips inside the line */}
      <div
        ref={formatRef}
        data-testid="rename-format"
        role="textbox"
        tabIndex={0}
        aria-multiline="false"
        aria-label={tr('settings.filenameFormat')}
        contentEditable
        suppressContentEditableWarning
        spellCheck={false}
        onInput={(e) => onInput(e.currentTarget)}
        onKeyDown={onKeyDown}
        onBlur={(e) => {
          lastCaret.current = selectionIn(e.currentTarget)
        }}
        onPaste={(e) => {
          e.preventDefault()
          const text = e.clipboardData.getData('text/plain').replace(/\s*\n\s*/g, ' ')
          const { start, end } = selectionIn(e.currentTarget) ?? {
            start: format.length,
            end: format.length,
          }
          edit(format.slice(0, start) + text + format.slice(end), start + text.length)
        }}
        onCopy={(e) => {
          const at = selectionIn(e.currentTarget)
          if (!at || at.start === at.end) return
          e.preventDefault()
          e.clipboardData.setData('text/plain', format.slice(at.start, at.end))
        }}
        onCut={(e) => {
          const at = selectionIn(e.currentTarget)
          if (!at || at.start === at.end) return
          e.preventDefault()
          e.clipboardData.setData('text/plain', format.slice(at.start, at.end))
          edit(format.slice(0, at.start) + format.slice(at.end), at.start)
        }}
        onDrop={(e) => e.preventDefault()}
        className="min-h-[38px] w-full shrink-0 whitespace-pre-wrap break-words rounded-lg border border-[var(--color-input-border)] bg-[var(--color-field)] px-3 py-2 text-sm leading-[1.6] outline-none focus:border-[var(--color-accent)]"
      />
      <p className="mt-2.5 mb-1.5 text-xs text-fg-dim">{tr('settings.insertToken')}</p>
      {/* The padding, taken back by the margins, leaves the focus ring room inside the clip. */}
      <div data-testid="rename-fields" className="-mx-2 -my-1 min-h-0 overflow-y-auto px-2 py-1">
        {sections.map(({ id, label, fields }) => (
          <div key={id}>
            <p
              data-testid={`rename-group-${id}`}
              className="mt-2 mb-1 text-label font-medium text-fg-faint"
            >
              {label}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {fields.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  data-testid={`rename-token-${f.key}`}
                  onClick={() => addToken(f.key)}
                  className="press group relative rounded-full border border-[var(--color-line-strong)] px-2.5 py-0.5 text-label text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg"
                >
                  {f.label}
                  <Tooltip label={`{${f.key}}`} />
                </button>
              ))}
            </div>
          </div>
        ))}
        {rare.length > 0 && (
          <button
            type="button"
            data-testid="rename-more-fields"
            aria-expanded={moreOpen}
            onClick={() => setMoreOpen((v) => !v)}
            className="press mt-2.5 rounded-full border border-dashed border-[var(--color-line-strong)] px-2.5 py-0.5 text-label text-[var(--color-accent)] hover:bg-[var(--color-hover)]"
          >
            {moreOpen ? tr('rename.fewerFields') : tr('rename.moreFields', { count: rare.length })}
          </button>
        )}
      </div>
      <p className="mt-3 text-xs text-fg-dim">
        {tr('settings.preview')}{' '}
        <span data-testid="rename-preview" className="font-mono text-fg-muted">
          {preview || '—'}.{extension}
        </span>
      </p>

      <div className="mt-5 flex justify-end gap-2">
        <button
          type="button"
          data-testid="rename-cancel"
          onClick={onClose}
          className={SECONDARY_BUTTON}
        >
          {tr('common.cancel')}
        </button>
        <button
          type="submit"
          data-testid="rename-apply"
          disabled={!preview}
          className={PRIMARY_BUTTON}
        >
          {tr('rename.apply')}
        </button>
      </div>
    </ModalShell>
  )
}
