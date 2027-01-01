import { Check, Loader2, Minus, Plus, X } from 'lucide-react'
import type React from 'react'
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Settings } from '../../../shared/types'
import {
  blockLabel,
  type CountAction,
  countReducer,
  EMPTY_COUNT,
  keyNameOf,
  MAX_VINYL_PARTS,
  VINYL_BLOCKS,
  type VinylBlock,
  type VinylPart,
} from '../../../shared/vinylCount'
import { useFailureHere } from '../hooks/useFailureHere'
import { useLatest } from '../hooks/useLatest'
import { useScrollAffordance } from '../hooks/useScrollAffordance'
import { PRIMARY_BUTTON, SECONDARY_BUTTON, SECONDARY_BUTTON_SMALL } from '../lib/buttons'
import { isTypingTarget, pressesOnSpace } from '../lib/keymap'
import {
  canPrint,
  drawLabel,
  LABEL_DOTS,
  loadLabelFont,
  printLabel,
  printProblem,
} from '../lib/vinylLabelPrint'
import { WINDOW_SCROLL } from '../lib/windowScroll'
import { isCut } from './ActionLine'
import { FailureNote } from './FailureNote'
import { ModalCloseButton, ModalHeader } from './ModalHeader'
import { ModalShell } from './ModalShell'
import { ScrollFade } from './ScrollFade'
import { SegmentedControl } from './SegmentedControl'
import { Select } from './Select'
import { Tooltip } from './Tooltip'

const ICON_BUTTON =
  'press relative flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg disabled:opacity-40'
const KEY_BUTTON =
  'press flex h-8 items-center gap-2 rounded-lg bg-[var(--color-strip)] px-3 text-sm whitespace-nowrap hover:bg-[var(--color-hover)]'
const ACTION_BUTTON = `${SECONDARY_BUTTON_SMALL} h-8 whitespace-nowrap`
const KEY_NAME = 'font-sans font-semibold text-fg-muted'
const ACTION_KEY = 'font-sans text-label text-fg-faint'
// What corrects a row waits for the pointer or the focus, so the count is what is read.
const ROW_TOOLS =
  'flex shrink-0 items-center gap-1 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100'
const FIELD =
  'h-8 rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-field-rest)] px-2.5 text-sm focus:border-[var(--color-accent)]'
// The label stands on its short side: 30 mm wide and 50 tall.
const LABEL = { width: 190, height: 317 }

// Past this many they no longer fit at their usual width.
const ROOMY = 40
const strokesOf = (beats: number, block: VinylBlock): { whole: number; bars: number } => ({
  whole: Math.floor(beats / block),
  bars: (beats % block) / 4,
})
const fitsRoomy = (beats: number, block: VinylBlock): boolean => {
  const { whole, bars } = strokesOf(beats, block)
  return whole + bars <= ROOMY
}

// The strokes as on paper, in fives so they are counted at a glance, and the bars left over in a
// group of their own, short. One line too long closes them up in every line, so the longer part is
// always the longer line.
function Strokes({
  beats,
  block,
  dense,
}: {
  beats: number
  block: VinylBlock
  dense: boolean
}): React.JSX.Element {
  const { whole, bars } = strokesOf(beats, block)
  const fives = Array.from({ length: Math.ceil(whole / 5) }, (_, i) => Math.min(5, whole - i * 5))
  return (
    <span
      aria-hidden="true"
      data-testid="vinyl-strokes"
      data-dense={dense}
      className={`flex h-5 min-w-0 flex-1 items-end overflow-hidden ${dense ? 'gap-[3px]' : 'gap-3'}`}
    >
      {[...fives, ...(bars ? [bars] : [])].map((count, g) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: a group is its place in the line
          key={g}
          data-testid="vinyl-stroke-group"
          className={`flex shrink-0 items-end ${dense ? 'gap-px' : 'gap-1'}`}
        >
          {Array.from({ length: count }, (_, i) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: a stroke is its place in the group
              key={i}
              data-testid="vinyl-stroke"
              className={`rounded-full bg-[var(--color-fg)] ${dense ? 'w-px' : 'w-0.5'} ${g < fives.length ? 'h-5' : 'h-2'}`}
            />
          ))}
        </span>
      ))}
    </span>
  )
}

// A part to press. With many of them the names give way, never the keys.
function PartButton({
  part,
  onPress,
}: {
  part: VinylPart
  onPress: () => void
}): React.JSX.Element {
  const name = useRef<HTMLSpanElement>(null)
  return (
    <button
      type="button"
      data-testid={`vinyl-key-${part.key}`}
      onClick={onPress}
      className={`${KEY_BUTTON} relative min-w-15`}
    >
      <kbd className={KEY_NAME}>{part.key}</kbd>
      <span ref={name} className="truncate">
        {part.name}
      </span>
      <Tooltip label={part.name} showIf={() => isCut(name.current)} />
    </button>
  )
}

// Drawn with the same hand as the printed one, so what is seen is what comes out.
function LabelPreview({ lines }: { lines: string[] }): React.JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null)
  const text = lines.join('\n')
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let here = true
    loadLabelFont().then(
      () => here && setReady(true),
      () => here && setReady(true),
    )
    return () => {
      here = false
    }
  }, [])
  const perDot = LABEL.width / LABEL_DOTS.width
  const sharp = perDot * window.devicePixelRatio
  useLayoutEffect(() => {
    const ctx = canvas.current?.getContext('2d')
    if (!ctx || !canvas.current || !ready) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.current.width, canvas.current.height)
    ctx.scale(sharp, sharp)
    if (text) drawLabel(ctx, text.split('\n'))
  }, [text, ready, sharp])
  return (
    <>
      <canvas
        ref={canvas}
        width={Math.round(LABEL_DOTS.width * sharp)}
        height={Math.round(LABEL_DOTS.height * sharp)}
        className="absolute left-0"
        style={{
          top: ((LABEL_DOTS.paper - LABEL_DOTS.height) / 2) * perDot,
          width: LABEL.width,
          height: LABEL_DOTS.height * perDot,
        }}
      />
      <pre data-testid="vinyl-preview" className="sr-only">
        {text}
      </pre>
    </>
  )
}

// The label on its way to the printer. It outlives the window, and the printer takes one at a
// time, so a window opened meanwhile follows it instead of sending another.
let onItsWay: Promise<void> | null = null
// The last window to follow it is the one that says how it ended.
let follower = 0

// Counts the parts of a record that plays on the turntable, as on a sheet of paper: a key puts a
// stroke each time a block of beats goes by.
export function VinylLabelModal({
  settings,
  onSave,
  onClose,
}: {
  settings: Settings
  onSave: (patch: Partial<Settings>) => void
  onClose: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const [parts, setParts] = useState<VinylPart[]>(
    () =>
      settings.vinylParts ?? [
        { key: 'B', name: tr('vinylLabel.defaults.base') },
        { key: 'R', name: tr('vinylLabel.defaults.roll') },
        { key: '↓', name: tr('vinylLabel.defaults.down') },
      ],
  )
  const block = settings.vinylBlock ?? 16
  const [state, dispatch] = useReducer(countReducer, {
    ...EMPTY_COUNT,
    rows: settings.vinylLastCount ?? [],
  })
  const { rows, newLine, past } = state
  const [copied, setCopied] = useState(false)

  const saveParts = (next: VinylPart[]): void => {
    setParts(next)
    if (next.every((p) => p.name.trim())) onSave({ vinylParts: next })
  }

  const save = useLatest(onSave)
  const opened = useRef(rows)
  useEffect(() => {
    if (rows !== opened.current) save.current({ vinylLastCount: rows })
  }, [rows, save])

  const [printing, setPrinting] = useState<'busy' | 'done' | null>(onItsWay && 'busy')
  const [prints] = useState(canPrint)
  const { failure, say, clear } = useFailureHere()
  const follow = useLatest(async (label: Promise<void>): Promise<void> => {
    follower += 1
    const me = follower
    try {
      await label
      setPrinting('done')
      setTimeout(() => setPrinting((now) => (now === 'done' ? null : now)), 2000)
    } catch (error) {
      if (me !== follower) return
      console.error('[vinylLabel] print failed', error)
      const problem = await printProblem(error)
      setPrinting(null)
      say(tr(`vinylLabel.printProblem.${problem}`))
    }
  })
  useEffect(() => {
    if (onItsWay) void follow.current(onItsWay)
  }, [follow])

  // The sheet follows the pen, and stays where it is when a line further up is put right.
  const writing = useRef(false)
  const write = (action: CountAction): void => {
    writing.current = true
    clear()
    dispatch(action)
  }
  const correct = (action: CountAction): void => {
    writing.current = false
    dispatch(action)
  }

  const contentRef = useRef<HTMLDivElement>(null)
  // The focus would start on the close button, and the Return of a new line would press it.
  useLayoutEffect(() => contentRef.current?.focus(), [])
  const onKey = useLatest((e: KeyboardEvent): void => {
    const focused = e.target instanceof Element ? e.target : null
    if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return
    if (focused instanceof HTMLElement && isTypingTarget(focused)) return
    const part = parts.find((p) => p.key === keyNameOf(e.key))
    if (e.key === 'Enter' && pressesOnSpace(focused)) return
    if (e.repeat && (part || e.key === 'Enter' || e.key === '+')) return
    if (part) write({ type: 'stroke', part: part.name, block })
    else if (e.key === 'Enter') write({ type: 'line' })
    else if (e.key === '+') write({ type: 'bar' })
    else if (e.key === 'Backspace') write({ type: 'undo' })
    else return
    e.preventDefault()
  })
  useEffect(() => {
    const listener = (e: KeyboardEvent): void => onKey.current(e)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [onKey])
  // A button clicked with the mouse would keep the focus and take the next Return for itself: one
  // more bar, or one more label off the roll.
  useEffect(() => {
    const clicked = (e: MouseEvent): void => {
      // Not while the menu of a part is open, which has the focus on its option.
      if (
        e.detail > 0 &&
        document.activeElement?.matches('button:not([aria-expanded="true"], [role])')
      )
        contentRef.current?.focus()
    }
    window.addEventListener('click', clicked)
    return () => window.removeEventListener('click', clicked)
  }, [])

  const { ref: sideRef, moreBelow } = useScrollAffordance([parts.length])

  const listRef = useRef<HTMLDivElement>(null)
  const opening = useRef(true)
  // biome-ignore lint/correctness/useExhaustiveDependencies: what is written is what moves the sheet
  useLayoutEffect(() => {
    const sheet = listRef.current
    if (sheet && (opening.current || writing.current)) sheet.scrollTop = sheet.scrollHeight
    opening.current = false
    writing.current = false
  }, [rows, newLine])

  const lastName = useRef<HTMLInputElement>(null)
  const added = useRef(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: one part more is what there is to name
  useEffect(() => {
    if (added.current) {
      lastName.current?.focus()
      lastName.current?.select()
    }
    added.current = false
  }, [parts.length])

  const dense = rows.some((r) => !fitsRoomy(r.beats, block))
  const lines = rows.map((r) => `${blockLabel(r.beats, block)}. ${r.part.toUpperCase()}`)
  const print = (): void => {
    if (onItsWay) return
    clear()
    setPrinting('busy')
    onItsWay = printLabel(lines).finally(() => {
      onItsWay = null
    })
    void follow.current(onItsWay)
  }
  const freeKey = [...'123456789'].find((k) => parts.every((p) => p.key !== k)) ?? '0'

  // A part is known by its name, so two alike would count as one.
  const freeName = (): string => {
    let n = 1
    while (parts.some((p) => p.name === tr('vinylLabel.newPart', { n }))) n += 1
    return tr('vinylLabel.newPart', { n })
  }

  const copy = async (): Promise<void> => {
    await window.api.copyText(lines.join('\n'))
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <ModalShell
      onClose={onClose}
      backdropTestId="vinyl-backdrop"
      dialogTestId="vinyl-modal"
      labelledBy="vinyl-title"
      className="flex h-[736px] w-[920px] max-w-[94vw] flex-col rounded-2xl bg-[var(--color-panel)] p-6"
    >
      <ModalHeader id="vinyl-title" title={tr('vinylLabel.title')}>
        <ModalCloseButton testid="vinyl-close" onClose={onClose} />
      </ModalHeader>
      <div
        ref={contentRef}
        tabIndex={-1}
        className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_192px] gap-8 outline-none focus-visible:shadow-none"
      >
        <div className="flex min-h-0 flex-col">
          <div className="flex shrink-0 flex-wrap items-center gap-2 pb-4">
            <div className="flex min-w-0 max-w-full gap-2">
              {parts.map((p) => (
                <PartButton
                  key={p.key}
                  part={p}
                  onPress={() => write({ type: 'stroke', part: p.name, block })}
                />
              ))}
            </div>
            <div className="flex shrink-0 gap-2">
              <button
                type="button"
                data-testid="vinyl-key-bar"
                disabled={rows.length === 0 || newLine}
                onClick={() => write({ type: 'bar' })}
                className={ACTION_BUTTON}
              >
                <kbd className={ACTION_KEY}>+</kbd>
                {tr('vinylLabel.bar')}
              </button>
              <button
                type="button"
                data-testid="vinyl-key-line"
                disabled={rows.length === 0 || newLine}
                onClick={() => write({ type: 'line' })}
                className={ACTION_BUTTON}
              >
                <kbd className={ACTION_KEY}>{tr('vinylLabel.enter')}</kbd>
                {tr('vinylLabel.line')}
              </button>
              <button
                type="button"
                data-testid="vinyl-key-undo"
                disabled={past.length === 0}
                onClick={() => write({ type: 'undo' })}
                className={ACTION_BUTTON}
              >
                <kbd className={ACTION_KEY}>⌫</kbd>
                {tr('vinylLabel.undo')}
              </button>
            </div>
          </div>
          <div className="shrink-0 border-t border-[var(--color-line)]" />
          <div
            ref={listRef}
            data-testid="vinyl-sheet"
            // The scrollbar goes out into the gap between columns, so the rows end where their
            // top line does.
            className="-mr-[9px] min-h-0 flex-1 overflow-y-auto"
          >
            {rows.length === 0 && (
              <p className="truncate py-3 text-sm text-fg-dim">
                {tr('vinylLabel.first', { key: parts[0].key, beats: block })}
              </p>
            )}
            {rows.map((r, i) => {
              const names = [...new Set([...parts.map((p) => p.name), r.part])]
              return (
                <div
                  // biome-ignore lint/suspicious/noArrayIndexKey: a row has no name of its own, its place is what it is
                  key={i}
                  data-testid="vinyl-row"
                  className="group flex h-10 items-center gap-2 border-b border-[var(--color-line)] text-sm"
                >
                  <span className="w-16 shrink-0 font-semibold whitespace-nowrap tabular-nums">
                    {blockLabel(r.beats, block)}
                  </span>
                  <span className="-ml-2 w-40 shrink-0">
                    <Select
                      bare
                      portal
                      labelClass="text-sm text-fg"
                      value={r.part}
                      options={names.map((name) => ({ value: name, label: name }))}
                      label={tr('vinylLabel.rowPart', { n: i + 1 })}
                      testid={`vinyl-row-part-${i}`}
                      onChange={(part) => correct({ type: 'part', index: i, part })}
                    />
                  </span>
                  <Strokes beats={r.beats} block={block} dense={dense} />
                  <span className={ROW_TOOLS}>
                    <button
                      type="button"
                      data-testid={`vinyl-less-${i}`}
                      disabled={r.beats <= 4}
                      onClick={() => correct({ type: 'step', index: i, bars: -1 })}
                      aria-label={tr('vinylLabel.barLess')}
                      className={ICON_BUTTON}
                    >
                      <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                      <Tooltip label={tr('vinylLabel.barLess')} />
                    </button>
                    <button
                      type="button"
                      data-testid={`vinyl-more-${i}`}
                      onClick={() => correct({ type: 'step', index: i, bars: 1 })}
                      aria-label={tr('vinylLabel.barMore')}
                      className={ICON_BUTTON}
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      <Tooltip label={tr('vinylLabel.barMore')} />
                    </button>
                    <button
                      type="button"
                      data-testid={`vinyl-remove-${i}`}
                      onClick={() => correct({ type: 'remove', index: i })}
                      aria-label={tr('vinylLabel.removeRow', { n: i + 1 })}
                      className={ICON_BUTTON}
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </span>
                </div>
              )
            })}
            {newLine && (
              <div
                data-testid="vinyl-new-line"
                className="h-10 border-b border-[var(--color-line)]"
              />
            )}
          </div>
        </div>
        <div className="flex min-h-0 flex-col">
          <div ref={sideRef} className={`${WINDOW_SCROLL} flex flex-1 flex-col pb-1`}>
            <section
              aria-label={tr('vinylLabel.preview')}
              className="relative mb-4 box-content shrink-0 overflow-hidden rounded-lg border border-[var(--color-line-strong)]"
              // The roll is white paper in both themes, so it takes no token that flips.
              style={{ width: LABEL.width, height: LABEL.height, background: '#ffffff' }}
            >
              <LabelPreview lines={lines} />
            </section>
            <p className="mb-1.5 text-xs text-fg-muted">{tr('vinylLabel.block')}</p>
            <SegmentedControl
              fill
              options={VINYL_BLOCKS.map(String)}
              value={String(block)}
              onChange={(v) => onSave({ vinylBlock: VINYL_BLOCKS.find((b) => String(b) === v) })}
              testidPrefix="vinyl-block"
              labelFor={(v) => v}
              label={tr('vinylLabel.block')}
              className="mb-4"
            />
            <p className="mb-1.5 text-xs text-fg-muted">{tr('vinylLabel.parts')}</p>
            {parts.map((p, i) => (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: its key and its name are what is edited here
                key={i}
                className="group mb-2 flex shrink-0 items-center gap-2"
              >
                <input
                  data-testid={`vinyl-part-key-${i}`}
                  readOnly
                  value={p.key}
                  aria-label={tr('vinylLabel.partKey', { name: p.name })}
                  onKeyDown={(e) => {
                    const key = keyNameOf(e.key)
                    if (!key || e.metaKey || e.ctrlKey || e.altKey) return
                    e.preventDefault()
                    const owner = parts.find((other) => other.key === key)
                    clear()
                    if (owner) {
                      if (owner !== p) say(tr('vinylLabel.keyTaken', { key, name: owner.name }))
                      return
                    }
                    saveParts(parts.map((old, at) => (at === i ? { ...old, key } : old)))
                  }}
                  className={`${FIELD} w-9 shrink-0 px-0 text-center font-semibold`}
                />
                <span className="relative min-w-0 flex-1">
                  <input
                    ref={i === parts.length - 1 ? lastName : undefined}
                    data-testid={`vinyl-part-name-${i}`}
                    maxLength={16}
                    value={p.name}
                    aria-label={tr('vinylLabel.partName')}
                    onChange={(e) =>
                      saveParts(
                        parts.map((old, at) => (at === i ? { ...old, name: e.target.value } : old)),
                      )
                    }
                    onBlur={() => {
                      if (!p.name.trim())
                        saveParts(
                          parts.map((old, at) => (at === i ? { ...old, name: freeName() } : old)),
                        )
                    }}
                    className={`${FIELD} w-full pr-8`}
                  />
                  <span className={`${ROW_TOOLS} absolute inset-y-0 right-0.5`}>
                    <button
                      type="button"
                      data-testid={`vinyl-part-remove-${i}`}
                      disabled={parts.length === 1}
                      onClick={() => saveParts(parts.filter((_, at) => at !== i))}
                      aria-label={tr('vinylLabel.removePart', { name: p.name })}
                      className={ICON_BUTTON}
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </span>
                </span>
              </div>
            ))}
            <button
              type="button"
              data-testid="vinyl-part-add"
              disabled={parts.length >= MAX_VINYL_PARTS}
              onClick={() => {
                added.current = true
                saveParts([...parts, { key: freeKey, name: freeName() }])
              }}
              className={`${SECONDARY_BUTTON_SMALL} -ml-3 self-start`}
            >
              {tr('vinylLabel.addPart')}
            </button>
          </div>
          <ScrollFade testid="vinyl-side-more" show={moreBelow} />
        </div>
      </div>
      <div className="-mx-6 -mb-3 mt-4 flex shrink-0 items-center gap-2 border-t border-[var(--color-line)] px-6 pt-3">
        <button
          type="button"
          data-testid="vinyl-restart"
          disabled={rows.length === 0}
          onClick={() => {
            dispatch({ type: 'restart' })
            clear()
            contentRef.current?.focus()
          }}
          className={`${SECONDARY_BUTTON} -ml-3 shrink-0 whitespace-nowrap`}
        >
          {tr('vinylLabel.restart')}
        </button>
        <div className="flex min-w-0 flex-1 justify-end text-xs">
          {failure && <FailureNote testid="vinyl-problem" text={failure} />}
        </div>
        <button
          type="button"
          data-testid="vinyl-copy"
          disabled={rows.length === 0}
          onClick={() => void copy()}
          className={`${SECONDARY_BUTTON} relative shrink-0 whitespace-nowrap`}
        >
          <span className={copied ? 'opacity-0' : ''}>{tr('vinylLabel.copy')}</span>
          {copied && <Check aria-hidden="true" className="absolute inset-0 m-auto h-4 w-4" />}
        </button>
        {prints && (
          <button
            type="button"
            data-testid="vinyl-print"
            disabled={rows.length === 0}
            aria-busy={printing === 'busy'}
            onClick={print}
            className={`${PRIMARY_BUTTON} relative shrink-0 whitespace-nowrap`}
          >
            <span className={printing ? 'opacity-0' : ''}>{tr('vinylLabel.print')}</span>
            {printing === 'busy' && (
              <Loader2
                aria-hidden="true"
                className="absolute inset-0 m-auto h-4 w-4 animate-spin motion-reduce:animate-none"
              />
            )}
            {printing === 'done' && (
              <Check aria-hidden="true" className="absolute inset-0 m-auto h-4 w-4" />
            )}
          </button>
        )}
      </div>
    </ModalShell>
  )
}
