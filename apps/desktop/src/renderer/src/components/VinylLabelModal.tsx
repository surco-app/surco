import { Check, Loader2, Minus, Plus, TriangleAlert, X } from 'lucide-react'
import type React from 'react'
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Settings } from '../../../shared/types'
import {
  beatsOf,
  blockLabel,
  type CountState,
  countReducer,
  EMPTY_COUNT,
  ENOUGH_TAPS,
  keyNameOf,
  MAX_VINYL_PARTS,
  OFF_BAR_BEATS,
  offBar,
  VINYL_BLOCKS,
  type VinylBlock,
  type VinylPart,
  type VinylRow,
} from '../../../shared/vinylCount'
import { useLatest } from '../hooks/useLatest'
import { PRIMARY_BUTTON, SECONDARY_BUTTON, SECONDARY_BUTTON_SMALL } from '../lib/buttons'
import { isTypingTarget, pressesOnSpace } from '../lib/keymap'
import {
  drawLabel,
  LABEL_DOTS,
  loadLabelFont,
  type PrintProblem,
  printLabel,
  printProblem,
} from '../lib/vinylLabelPrint'
import { TONE } from './CuePhraseBand'
import { FailureNote } from './FailureNote'
import { ModalCloseButton, ModalHeader } from './ModalHeader'
import { ModalShell } from './ModalShell'
import { SegmentedControl } from './SegmentedControl'
import { Select } from './Select'
import { Tooltip } from './Tooltip'

const TONES = [TONE.chorus, TONE.up, TONE.down, TONE.intro]
const ICON_BUTTON =
  'press relative flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg disabled:opacity-40'
const KEY_BUTTON =
  'press flex h-10 items-center gap-2 rounded-lg px-3 text-sm whitespace-nowrap disabled:opacity-40'
const KEY_AT_REST = 'bg-[var(--color-strip)] hover:bg-[var(--color-hover)]'
const FIELD =
  'h-8 rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-field-rest)] px-2.5 text-sm focus:border-[var(--color-accent)]'
// The label stands on its short side: 30 mm wide and 50 tall.
const LABEL = { width: 180, height: 300 }

const clock = (ms: number): string => {
  const seconds = Math.floor(ms / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

function lengthOf(row: VinylRow, bpm: number | null, block: VinylBlock): string {
  const beats = beatsOf(row, bpm)
  return beats === null ? clock(row.ms ?? 0) : blockLabel(beats, block)
}

const keptRows = ({ rows, bpm }: CountState): VinylRow[] =>
  rows.map((r) => ({ ...r, beats: beatsOf(r, bpm) }))

// The part that is playing grows on its own clock, so the rows and the fields are not drawn
// again ten times a second.
function Running({
  state,
  block,
  parts,
  idle,
}: {
  state: CountState
  block: VinylBlock
  parts: VinylPart[]
  idle: string
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const { live, rows, bpm } = state
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    if (!live) return
    setNow(performance.now())
    const timer = setInterval(() => setNow(performance.now()), 100)
    return () => clearInterval(timer)
  }, [live])
  const current: VinylRow | null = live && {
    part: live.part,
    ms: Math.max(0, now - live.at),
    beats: null,
  }
  const all = current ? [...rows, current] : rows
  const beats = all.map((r) => beatsOf(r, bpm))
  const known = beats.every((b) => b !== null)
  const sizes = all.map((r, i) => (known ? (beats[i] ?? 0) : (r.ms ?? 0)))
  const total = sizes.reduce((a, b) => a + b, 0)
  const figure = current
    ? lengthOf(current, bpm, block)
    : all.length === 0
      ? '0'
      : known
        ? blockLabel(total, block)
        : clock(total)
  return (
    <>
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs text-fg-dim">
          {current?.part ?? (all.length > 0 ? tr('vinylLabel.total') : idle)}
        </p>
        <p
          data-testid="vinyl-figure"
          className="text-figure leading-[44px] font-semibold whitespace-nowrap tabular-nums"
        >
          {figure}
        </p>
      </div>
      <div aria-hidden="true" className="absolute inset-x-0 top-[76px] flex h-7 gap-0.5">
        {all.map((r, i) => {
          const at = parts.findIndex((p) => p.name === r.part)
          return (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: a row has no name of its own, its place is what it is
              key={i}
              style={{ flexGrow: Math.max(1, sizes[i]), flexBasis: 0 }}
              className={`min-w-0 truncate rounded px-1.5 text-label leading-7 ${TONES[at] ?? TONE.intro}`}
            >
              {r.part}
            </div>
          )
        })}
      </div>
    </>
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

// Counts the parts of a record that plays on the turntable. Surco does not hear it: the DJ
// presses the key of each part as it comes in and taps the beat.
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
  const { rows, live, bpm, taps } = state
  const finished = !live && rows.length > 0
  const [typedBpm, setTypedBpm] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const saveParts = (next: VinylPart[]): void => {
    setParts(next)
    if (next.every((p) => p.name.trim())) onSave({ vinylParts: next })
  }

  const save = useLatest(onSave)
  const opened = useRef(state)
  useEffect(() => {
    if (state.live || state === opened.current) return
    save.current({ vinylLastCount: keptRows(state) })
  }, [state, save])
  const latest = useLatest(state)
  useEffect(
    () => () => {
      if (!latest.current.live) return
      const ended = countReducer(latest.current, { type: 'end', at: performance.now() })
      save.current({ vinylLastCount: keptRows(ended) })
    },
    [latest, save],
  )

  const contentRef = useRef<HTMLDivElement>(null)
  // The focus would start on the close button, and the Space of the beat would press it.
  useLayoutEffect(() => contentRef.current?.focus(), [])
  const onKey = useLatest((e: KeyboardEvent): void => {
    const focused = e.target instanceof Element ? e.target : null
    if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return
    if (finished || (focused instanceof HTMLElement && isTypingTarget(focused))) return
    const part = parts.find((p) => p.key === keyNameOf(e.key))
    const at = e.timeStamp
    if (e.key === ' ') {
      if (!live && pressesOnSpace(focused)) return
      if (!e.repeat) dispatch({ type: 'tap', at })
    } else if (live && e.key === 'Enter') {
      if (!e.repeat) dispatch({ type: 'end', at })
    } else if (live && e.key === 'Backspace') {
      if (!e.repeat) dispatch({ type: 'undo' })
    } else if (part) {
      if (!e.repeat) dispatch({ type: 'mark', part: part.name, at })
    } else return
    e.preventDefault()
  })
  useEffect(() => {
    const listener = (e: KeyboardEvent): void => onKey.current(e)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [onKey])

  const listRef = useRef<HTMLDivElement>(null)
  const count = rows.length
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new row is what moves the list
  useEffect(() => {
    if (live && listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight
  }, [count])

  // On the press and not the click: the release comes a tenth of a second late.
  const pressed =
    (act: (at: number) => void) =>
    (e: React.PointerEvent): void => {
      if (e.button !== 0) return
      e.preventDefault()
      act(e.timeStamp)
    }

  const lines = rows.map((r) => `${lengthOf(r, bpm, block)}. ${r.part.toUpperCase()}`)
  const counted = finished && rows.every((r) => beatsOf(r, bpm) !== null)
  const [printing, setPrinting] = useState<'busy' | 'done' | PrintProblem | null>(null)
  const print = async (): Promise<void> => {
    if (printing === 'busy') return
    setPrinting('busy')
    try {
      await printLabel(lines)
      setPrinting('done')
      setTimeout(() => setPrinting((now) => (now === 'done' ? null : now)), 2000)
    } catch (error) {
      console.error('[vinylLabel] print failed', error)
      setPrinting(await printProblem(error))
    }
  }
  const problem = printing === 'busy' || printing === 'done' ? null : printing
  const freeKey = [...'123456789'].find((k) => parts.every((p) => p.key !== k)) ?? '0'

  const commitBpm = (): void => {
    const value = Number.parseFloat((typedBpm ?? '').replace(',', '.'))
    if (value >= 40 && value <= 250) dispatch({ type: 'bpm', bpm: value })
    setTypedBpm(null)
  }
  const shownBpm = bpm === null ? '' : bpm.toLocaleString(undefined, { maximumFractionDigits: 1 })

  const copy = async (): Promise<void> => {
    await navigator.clipboard.writeText(lines.join('\n'))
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
        className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_224px] gap-8 outline-none focus-visible:shadow-none"
      >
        <div className="flex min-h-0 flex-col">
          <div className="relative flex h-[120px] shrink-0 items-start gap-4">
            <Running state={state} block={block} parts={parts} idle={tr('vinylLabel.waiting')} />
            <label className="w-32 shrink-0 text-right">
              <span className="block text-xs text-fg-dim tabular-nums">
                {taps.length > 0 && taps.length < ENOUGH_TAPS
                  ? `BPM · ${tr('vinylLabel.taps', { count: taps.length, enough: ENOUGH_TAPS })}`
                  : 'BPM'}
              </span>
              <input
                data-testid="vinyl-bpm"
                inputMode="decimal"
                placeholder="–"
                value={typedBpm ?? shownBpm}
                onChange={(e) => setTypedBpm(e.target.value)}
                onBlur={commitBpm}
                onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                className="w-full rounded-md bg-transparent text-right text-figure leading-[44px] font-semibold tabular-nums outline-none placeholder:text-fg-faint"
              />
            </label>
          </div>
          <div className="flex shrink-0 flex-wrap gap-1.5 pb-3">
            {parts.map((p) => (
              <button
                key={p.key}
                type="button"
                disabled={finished}
                onPointerDown={pressed((at) => dispatch({ type: 'mark', part: p.name, at }))}
                className={`${KEY_BUTTON} ${live?.part === p.name ? 'bg-[var(--color-accent-soft)]' : KEY_AT_REST}`}
              >
                <kbd className="font-sans font-semibold text-[var(--color-accent)]">{p.key}</kbd>
                {p.name}
              </button>
            ))}
            <button
              type="button"
              disabled={finished}
              onPointerDown={pressed((at) => dispatch({ type: 'tap', at }))}
              className={`${KEY_BUTTON} ${KEY_AT_REST}`}
            >
              <kbd className="font-sans font-semibold text-[var(--color-accent)]">
                {tr('vinylLabel.space')}
              </kbd>
              {tr('vinylLabel.tap')}
            </button>
            <button
              type="button"
              disabled={!live}
              onPointerDown={pressed(() => dispatch({ type: 'undo' }))}
              className={`${KEY_BUTTON} ${KEY_AT_REST}`}
            >
              <kbd className="font-sans font-semibold text-[var(--color-accent)]">⌫</kbd>
              {tr('vinylLabel.undo')}
            </button>
            <button
              type="button"
              data-testid="vinyl-finish"
              disabled={!live}
              onPointerDown={pressed((at) => dispatch({ type: 'end', at }))}
              className={`${KEY_BUTTON} ${KEY_AT_REST}`}
            >
              <kbd className="font-sans font-semibold text-[var(--color-accent)]">
                {tr('vinylLabel.enter')}
              </kbd>
              {tr('vinylLabel.finish')}
            </button>
          </div>
          <div
            ref={listRef}
            className="min-h-0 flex-1 overflow-y-auto border-t border-[var(--color-line)]"
          >
            {rows.length === 0 && (
              <p className="truncate py-3 text-sm text-fg-dim">
                {tr(live ? 'vinylLabel.next' : 'vinylLabel.first')}
              </p>
            )}
            {rows.map((r, i) => {
              const beats = beatsOf(r, bpm)
              const off = offBar(r, bpm)
              const said = tr('vinylLabel.offBar', {
                beats: off.toLocaleString(undefined, { maximumFractionDigits: 1 }),
              })
              const names = [...new Set([...parts.map((p) => p.name), r.part])]
              return (
                <div
                  // biome-ignore lint/suspicious/noArrayIndexKey: a row has no name of its own, its place is what it is
                  key={i}
                  data-testid="vinyl-row"
                  className="flex h-10 items-center gap-2 border-b border-[var(--color-line)] text-sm"
                >
                  <span className="w-16 shrink-0 font-semibold tabular-nums">
                    {lengthOf(r, bpm, block)}
                  </span>
                  <span className={`min-w-0 flex-1 ${finished ? '-ml-2' : ''}`}>
                    {finished ? (
                      <Select
                        bare
                        portal
                        labelClass="text-sm text-fg"
                        value={r.part}
                        options={names.map((name) => ({ value: name, label: name }))}
                        label={tr('vinylLabel.rowPart', { n: i + 1 })}
                        testid={`vinyl-row-part-${i}`}
                        onChange={(part) => dispatch({ type: 'part', index: i, part })}
                      />
                    ) : (
                      <span className="block truncate">{r.part}</span>
                    )}
                  </span>
                  <span className="relative flex w-4 shrink-0 justify-center">
                    {off > OFF_BAR_BEATS && (
                      <span role="img" aria-label={said} className="text-[var(--color-warn)]">
                        <TriangleAlert className="h-4 w-4" aria-hidden="true" />
                        <Tooltip label={said} />
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    data-testid={`vinyl-less-${i}`}
                    disabled={!finished || beats === null || beats <= 4}
                    onClick={() => dispatch({ type: 'step', index: i, bars: -1 })}
                    aria-label={tr('vinylLabel.barLess')}
                    className={ICON_BUTTON}
                  >
                    <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                    <Tooltip label={tr('vinylLabel.barLess')} />
                  </button>
                  <button
                    type="button"
                    data-testid={`vinyl-more-${i}`}
                    disabled={!finished || beats === null}
                    onClick={() => dispatch({ type: 'step', index: i, bars: 1 })}
                    aria-label={tr('vinylLabel.barMore')}
                    className={ICON_BUTTON}
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <Tooltip label={tr('vinylLabel.barMore')} />
                  </button>
                  <button
                    type="button"
                    data-testid={`vinyl-remove-${i}`}
                    disabled={!finished}
                    onClick={() => dispatch({ type: 'remove', index: i })}
                    aria-label={tr('vinylLabel.removeRow', { n: i + 1 })}
                    className={ICON_BUTTON}
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              )
            })}
          </div>
        </div>
        <div className="flex min-h-0 flex-col overflow-y-auto">
          <section
            aria-label={tr('vinylLabel.preview')}
            className="relative mx-auto mb-4 box-content shrink-0 overflow-hidden rounded-lg border border-[var(--color-line-strong)] bg-white"
            style={{ width: LABEL.width, height: LABEL.height }}
          >
            <LabelPreview lines={lines} />
          </section>
          <p className="mb-1.5 text-xs text-fg-dim">{tr('vinylLabel.block')}</p>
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
          <p className="mb-1.5 text-xs text-fg-dim">{tr('vinylLabel.parts')}</p>
          {parts.map((p, i) => (
            <div key={p.key} className="mb-1.5 flex shrink-0 items-center gap-1.5">
              <input
                data-testid={`vinyl-part-key-${i}`}
                readOnly
                disabled={!!live}
                value={p.key}
                aria-label={tr('vinylLabel.partKey', { name: p.name })}
                onKeyDown={(e) => {
                  const key = keyNameOf(e.key)
                  if (!key || e.metaKey || e.ctrlKey || e.altKey) return
                  e.preventDefault()
                  if (parts.some((other) => other.key === key)) return
                  saveParts(parts.map((old, at) => (at === i ? { ...old, key } : old)))
                }}
                className={`${FIELD} w-9 shrink-0 px-0 text-center font-semibold text-[var(--color-accent)] disabled:opacity-40`}
              />
              <input
                data-testid={`vinyl-part-name-${i}`}
                disabled={!!live}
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
                      parts.map((old, at) =>
                        at === i ? { ...old, name: tr('vinylLabel.newPart', { n: i + 1 }) } : old,
                      ),
                    )
                }}
                className={`${FIELD} min-w-0 flex-1 disabled:opacity-40`}
              />
              <button
                type="button"
                data-testid={`vinyl-part-remove-${i}`}
                disabled={!!live || parts.length === 1}
                onClick={() => saveParts(parts.filter((_, at) => at !== i))}
                aria-label={tr('vinylLabel.removePart', { name: p.name })}
                className={ICON_BUTTON}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ))}
          <button
            type="button"
            data-testid="vinyl-part-add"
            disabled={!!live || parts.length >= MAX_VINYL_PARTS}
            onClick={() =>
              saveParts([
                ...parts,
                { key: freeKey, name: tr('vinylLabel.newPart', { n: parts.length + 1 }) },
              ])
            }
            className={`${SECONDARY_BUTTON_SMALL} -ml-3 self-start`}
          >
            {tr('vinylLabel.addPart')}
          </button>
        </div>
      </div>
      <div className="-mx-6 -mb-3 mt-4 flex shrink-0 items-center gap-2 border-t border-[var(--color-line)] px-6 pt-3">
        <button
          type="button"
          data-testid="vinyl-restart"
          disabled={!finished}
          onClick={() => {
            dispatch({ type: 'restart' })
            setPrinting(null)
            contentRef.current?.focus()
          }}
          className={`${SECONDARY_BUTTON} -ml-3 shrink-0 whitespace-nowrap`}
        >
          {tr('vinylLabel.restart')}
        </button>
        <div role="status" className="flex min-w-0 flex-1 justify-end text-xs">
          {problem && (
            <FailureNote
              testid="vinyl-print-problem"
              text={tr(`vinylLabel.printProblem.${problem}`)}
            />
          )}
        </div>
        <button
          type="button"
          data-testid="vinyl-copy"
          disabled={!finished}
          onClick={() => void copy()}
          className={`${SECONDARY_BUTTON} relative shrink-0 whitespace-nowrap`}
        >
          <span className={copied ? 'opacity-0' : ''}>{tr('vinylLabel.copy')}</span>
          {copied && <Check aria-hidden="true" className="absolute inset-0 m-auto h-4 w-4" />}
        </button>
        <button
          type="button"
          data-testid="vinyl-print"
          disabled={!counted}
          aria-busy={printing === 'busy'}
          onClick={() => void print()}
          className={`${PRIMARY_BUTTON} relative shrink-0 whitespace-nowrap`}
        >
          <span className={printing && !problem ? 'opacity-0' : ''}>{tr('vinylLabel.print')}</span>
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
      </div>
    </ModalShell>
  )
}
