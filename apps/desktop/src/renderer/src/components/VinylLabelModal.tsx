import {
  Check,
  ChevronLeft,
  ChevronRight,
  Disc3,
  ListPlus,
  Loader2,
  Merge,
  Minus,
  Plus,
  Settings as SettingsIcon,
  Split,
  X,
} from 'lucide-react'
import type React from 'react'
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DEFAULT_LABEL_FONT, type LabelFont } from '../../../shared/labelFont'
import {
  DEFAULT_PRINTER,
  type LabelPrinter,
  type LabelSpot,
  MAX_LABEL_COPIES,
  SYSTEM_PRINTER,
  SYSTEM_PRINTER_ID,
} from '../../../shared/labelPrinters'
import type { Settings } from '../../../shared/types'
import {
  compareCount,
  partOfLead,
  type TrackProfile,
  type VinylVerdict,
} from '../../../shared/vinylCompare'
import {
  blockLabel,
  type CountAction,
  countReducer,
  EMPTY_COUNT,
  keyNameOf,
  parseBlocks,
  typedBlocks,
  type VinylBlock,
  type VinylPart,
} from '../../../shared/vinylCount'
import {
  changedLabel,
  DEFAULT_OWN_FORMAT,
  plainLabel,
  VINYL_FORMATS,
  type VinylLabelText,
  vinylLabelText,
} from '../../../shared/vinylFormat'
import { useFailureHere } from '../hooks/useFailureHere'
import { useLatest } from '../hooks/useLatest'
import { useScrollAffordance } from '../hooks/useScrollAffordance'
import { PRIMARY_BUTTON, SECONDARY_BUTTON, SECONDARY_BUTTON_SMALL } from '../lib/buttons'
import { isTypingTarget, pressesOnSpace } from '../lib/keymap'
import {
  drawLabel,
  findPrinter,
  fittingSize,
  hasBluetooth,
  keepInside,
  type LabelBlock,
  type LabelPage,
  type LabelSheets,
  labelBlock,
  labelPages,
  labelSheets,
  loadLabelFont,
  printLabel,
  printProblem,
  UnknownPrinter,
  unitsSpot,
} from '../lib/vinylLabelPrint'
import { WINDOW_SCROLL } from '../lib/windowScroll'
import { isCut } from './ActionLine'
import { CountStepper } from './CountStepper'
import { EmptyDisc } from './EmptyDisc'
import { FailureNote } from './FailureNote'
import { LabelLook } from './LabelLook'
import { LabelPrinterPicker } from './LabelPrinterPicker'
import { ModalCloseButton, ModalHeader } from './ModalHeader'
import { ModalShell } from './ModalShell'
import { ScrollFade } from './ScrollFade'
import { Select } from './Select'
import { Tooltip } from './Tooltip'
import { CompareButton, type ComparedTrack, CompareStrip } from './VinylCompare'
import { sampleRows, VinylFormatPane } from './VinylFormatPane'
import { BAR_BUTTON, ICON_BUTTON, ROW_TOOLS } from './vinylLabelStyles'

const KEY_BUTTON =
  'press flex h-8 items-center gap-2 rounded-lg bg-[var(--color-strip)] px-3 text-sm whitespace-nowrap hover:bg-[var(--color-hover)]'
// As tall as the keys, so the line under them does not move on going into the settings and back.
const BACK_BUTTON =
  'press flex h-8 items-center gap-1.5 rounded-lg px-2 text-sm whitespace-nowrap text-[var(--color-accent)] hover:bg-[var(--color-hover)]'
// Closer together than other bare words, so that four parts, these three and the settings fit in
// one row in every language.
const ACTION_BUTTON =
  'press inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs whitespace-nowrap text-[var(--color-accent)] hover:bg-[var(--color-hover)] disabled:opacity-40 disabled:hover:bg-transparent'
const KEY_NAME = 'font-sans font-semibold text-fg-muted'
const ACTION_KEY = 'font-sans text-label text-fg-faint'
// The room for a label, border included and whatever its shape, so what is under it stays where it is.
const LABEL = { width: 192, height: 319 }
// The row of the arrows under it.
const UNDER_LABEL = 36

// Past this many they no longer fit at their usual width.
const ROOMY = 36
const strokesOf = (beats: number, block: VinylBlock): { whole: number; bars: number } => ({
  whole: Math.floor(beats / block),
  bars: (beats % block) / 4,
})
const fitsRoomy = (beats: number, block: VinylBlock): boolean => {
  const { whole, bars } = strokesOf(beats, block)
  return whole + bars <= ROOMY
}

const inFours = (count: number): number[] =>
  Array.from({ length: Math.ceil(count / 4) }, (_, i) => Math.min(4, count - i * 4))

// The strokes in fours, as the music goes, and the bars left over in groups of their own, short.
// One line too long closes them up in every line, so the longer part is always the longer line.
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
  const blocks = inFours(whole)
  return (
    <span
      aria-hidden="true"
      data-testid="vinyl-strokes"
      data-dense={dense}
      className={`flex h-5 min-w-0 flex-1 items-end overflow-hidden ${dense ? 'gap-[3px]' : 'gap-3'}`}
    >
      {[...blocks, ...inFours(bars)].map((count, g) => (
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
              className={`rounded-full bg-[var(--color-fg)] ${dense ? 'w-px' : 'w-0.5'} ${g < blocks.length ? 'h-5' : 'h-2'}`}
            />
          ))}
        </span>
      ))}
    </span>
  )
}

interface FreshRow {
  index: number
  split: boolean
}

// How many blocks a line has, to type over: two lines are often joined once the record is counted.
function RowCount({
  testid,
  label,
  beats,
  block,
  take,
  onCount,
  onDone,
  onLeave,
}: {
  testid: string
  label: string
  beats: number
  block: VinylBlock
  // Set when the line has just been made, and its number is what comes next.
  take: FreshRow | null
  onCount: (beats: number) => void
  onDone: () => void
  onLeave: () => void
}): React.JSX.Element {
  const field = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    if (take) field.current?.focus()
  }, [take])
  const [draft, setDraft] = useState<string | null>(null)
  const dropped = useRef(false)
  return (
    <input
      ref={field}
      data-testid={testid}
      aria-label={label}
      value={draft ?? blockLabel(beats, block)}
      onFocus={(e) => {
        dropped.current = false
        const field = e.currentTarget
        setDraft(typedBlocks(beats, block))
        // Once the field shows what can be typed.
        requestAnimationFrame(() => document.activeElement === field && field.select())
      }}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return
        e.preventDefault()
        dropped.current = e.key === 'Escape'
        onDone()
      }}
      onBlur={() => {
        const next = dropped.current || draft === null ? null : parseBlocks(draft, block)
        if (next && next !== beats) onCount(next)
        setDraft(null)
        onLeave()
      }}
      className="-ml-2 h-7 w-[72px] shrink-0 rounded-md border border-transparent bg-transparent pb-px pl-[7px] font-semibold tabular-nums group-hover:border-[var(--color-line-strong)] focus:border-[var(--color-accent)] focus:bg-[var(--color-field-rest)]"
    />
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

const PAGER =
  'press flex h-6 w-6 items-center justify-center rounded-md text-fg-dim hover:bg-[var(--color-hover)] hover:text-fg'

function useLabelFontReady(): boolean {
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
  return ready
}

// Drawn with the same hand as the printed ones, so what is seen is what comes out.
function LabelPreview({
  label,
  printer,
  font,
  ready,
  onMove,
}: {
  label: VinylLabelText
  printer: LabelPrinter
  font: LabelFont
  // Whether the font is there to draw with.
  ready: boolean
  // Without a place, the text goes back to the corner.
  onMove: (spot?: LabelSpot) => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const text = plainLabel(label)
  const latest = useLatest(label)
  const blank = (): LabelSheets => ({ page: labelPages(printer)[0], labels: [label] })
  const [{ page, labels }, setSheets] = useState<LabelSheets>(blank)
  const [at, setAt] = useState(0)
  const drawn = useRef<VinylLabelText[]>([])
  // biome-ignore lint/correctness/useExhaustiveDependencies: the text stands for the label, made anew on every render
  useLayoutEffect(() => {
    const ctx = ready ? document.createElement('canvas').getContext('2d') : null
    const next = ctx ? labelSheets(ctx, latest.current, printer, font) : blank()
    setSheets(next)
    const changed = changedLabel(drawn.current, next.labels)
    drawn.current = next.labels
    setAt((now) => changed ?? Math.min(now, next.labels.length - 1))
  }, [text, ready, printer, font])
  // While it is dragged, in every label of the record at once.
  const [held, setHeld] = useState<LabelSpot | null>(null)
  const perUnit = Math.min(
    (LABEL.width - 2) / page.paper.width,
    (LABEL.height - 2) / page.paper.height,
  )
  const total = labels.length
  const shown = Math.min(at, total - 1)
  return (
    // The room of the tallest label and its arrows, so what is under them stays where it is. A
    // short one leaves its spare room after the arrows, which stay against it.
    <section aria-label={tr('vinylLabel.preview')} style={{ height: LABEL.height + UNDER_LABEL }}>
      <Paper
        label={labels[shown]}
        page={page}
        perUnit={perUnit}
        ready={ready}
        font={font}
        spot={held ?? printer.spot}
        onHold={setHeld}
        onMove={onMove}
      />
      <div data-testid="vinyl-label-pager" className="flex h-9 items-center justify-center gap-0.5">
        {total > 1 && (
          <>
            <button
              type="button"
              data-testid="vinyl-label-prev"
              aria-label={tr('vinylLabel.labelPrev')}
              onClick={() => setAt((shown + total - 1) % total)}
              className={PAGER}
            >
              <ChevronLeft className="h-3 w-3" aria-hidden="true" />
            </button>
            <span
              data-testid="vinyl-label-count"
              aria-hidden="true"
              className="text-label tabular-nums text-fg-dim"
            >
              {`${shown + 1}/${total}`}
            </span>
            <span className="sr-only">
              {tr('vinylLabel.labelPosition', { position: shown + 1, total })}
            </span>
            <button
              type="button"
              data-testid="vinyl-label-next"
              aria-label={tr('vinylLabel.labelNext')}
              onClick={() => setAt((shown + 1) % total)}
              className={PAGER}
            >
              <ChevronRight className="h-3 w-3" aria-hidden="true" />
            </button>
          </>
        )}
      </div>
      <pre data-testid="vinyl-preview" className="sr-only">
        {text}
      </pre>
    </section>
  )
}

// What the frame stands out from the text, in pixels.
const FRAME = 2
// Half a millimetre for each press, in units.
const NUDGE: Record<string, [number, number]> = {
  ArrowLeft: [-4, 0],
  ArrowRight: [4, 0],
  ArrowUp: [0, -4],
  ArrowDown: [0, 4],
}

function Paper({
  label,
  page,
  perUnit,
  ready,
  font,
  spot,
  onHold,
  onMove,
}: {
  label: VinylLabelText
  page: LabelPage
  perUnit: number
  ready: boolean
  font: LabelFont
  spot: LabelSpot | undefined
  onHold: (spot: LabelSpot | null) => void
  onMove: (spot?: LabelSpot) => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const canvas = useRef<HTMLCanvasElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const [block, setBlock] = useState<LabelBlock | null>(null)
  const grab = useRef<{ x: number; y: number; from: LabelBlock; to: LabelSpot | null } | null>(null)
  const letGo = (keep: boolean): void => {
    const to = grab.current?.to
    grab.current = null
    onHold(null)
    if (keep && to) onMove(to)
  }
  const sharp = perUnit * window.devicePixelRatio
  useLayoutEffect(() => {
    const ctx = canvas.current?.getContext('2d')
    if (!ctx || !canvas.current || !ready) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.current.width, canvas.current.height)
    ctx.scale(sharp, sharp)
    const next = label.entries.length ? labelBlock(ctx, label, page, font, spot) : null
    if (next) drawLabel(ctx, next, font)
    setBlock(next)
  }, [label, ready, sharp, page, font, spot])
  const left = ((page.paper.width - page.width) / 2) * perUnit
  const top = ((page.paper.height - page.height) / 2) * perUnit
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: dragging is for the pointer, the frame moves with the arrows
    <div
      data-testid="vinyl-paper"
      onPointerDown={(e) => {
        if (!block || e.button !== 0) return
        // The focus is for the frame, which would lose it to the paper.
        e.preventDefault()
        frame.current?.focus()
        e.currentTarget.setPointerCapture(e.pointerId)
        grab.current = { x: e.clientX, y: e.clientY, from: block, to: null }
      }}
      onPointerMove={(e) => {
        const held = grab.current
        if (!held) return
        const [x, y] = [e.clientX - held.x, e.clientY - held.y]
        // A click that shakes is not a move.
        if (!held.to && Math.hypot(x, y) < 3) return
        const { from } = held
        held.to = unitsSpot(
          keepInside({ x: from.x + x / perUnit, y: from.y + y / perUnit }, from, page),
        )
        onHold(held.to)
      }}
      onPointerUp={() => letGo(true)}
      onPointerCancel={() => letGo(false)}
      onDoubleClick={() => onMove()}
      className="group relative box-content shrink-0 touch-none overflow-hidden rounded-lg border border-[var(--color-line-strong)]"
      // The roll is white paper in both themes, so it takes no token that flips.
      style={{
        width: page.paper.width * perUnit,
        height: page.paper.height * perUnit,
        background: '#ffffff',
      }}
    >
      <canvas
        ref={canvas}
        width={Math.round(page.width * sharp)}
        height={Math.round(page.height * sharp)}
        className="absolute"
        style={{
          left,
          top,
          width: page.width * perUnit,
          height: page.height * perUnit,
        }}
      />
      {block && (
        // biome-ignore lint/a11y/useSemanticElements: a button would take the Return of a new line
        <div
          ref={frame}
          role="group"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: it is what the arrows move
          tabIndex={0}
          data-testid="vinyl-frame"
          aria-label={tr('vinylLabel.moveText')}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              letGo(false)
              e.currentTarget.blur()
              return
            }
            const by = NUDGE[e.key]
            if (!by || e.metaKey || e.ctrlKey || e.altKey) return
            e.preventDefault()
            onMove(unitsSpot(keepInside({ x: block.x + by[0], y: block.y + by[1] }, block, page)))
          }}
          className="absolute cursor-move rounded-sm border border-transparent outline-none group-hover:border-[var(--color-line-strong)] focus:border-[var(--color-accent)] focus-visible:shadow-none"
          style={{
            left: left + block.x * perUnit - FRAME,
            top: top + block.y * perUnit - FRAME,
            width: block.width * perUnit + FRAME * 2,
            height: block.height * perUnit + FRAME * 2,
          }}
        >
          <Tooltip label={tr('vinylLabel.moveText')} />
        </div>
      )}
    </div>
  )
}

// The one most DJs have. It gives way to the first one found.
const GUESS: LabelPrinter = { ...DEFAULT_PRINTER, guess: true }

// The label on its way to the printer. It outlives the window, and the printer takes one at a
// time, so a window opened meanwhile follows it instead of sending another.
let onItsWay: { label: Promise<boolean>; printer: LabelPrinter } | null = null
// The search for a printer under way, which outlives the window too.
let looking: Promise<void> | null = null
// The last window to follow it is the one that says how it ended.
let follower = 0

// Counts the parts of a record that plays on the turntable, as on a sheet of paper: a key puts a
// stroke each time a block of beats goes by.
export function VinylLabelModal({
  settings,
  tracks = [],
  library,
  onSave,
  onClose,
}: {
  settings: Settings
  // Those a count may be compared with, the selected one first.
  tracks?: ComparedTrack[]
  library?: () => Promise<ComparedTrack[]>[]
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
  const copies = settings.labelCopies ?? 1
  const font = settings.labelFont ?? DEFAULT_LABEL_FONT
  const format = settings.vinylFormat ?? 'lines'
  const own = settings.vinylOwnFormat ?? DEFAULT_OWN_FORMAT
  const remembered = settings.labelPrinters ?? [GUESS]
  const found = hasBluetooth() ? remembered : remembered.filter((p) => p.id === SYSTEM_PRINTER_ID)
  const printers = found.some((p) => p.id === SYSTEM_PRINTER_ID)
    ? found
    : [...found, SYSTEM_PRINTER]
  const printer = printers.find((p) => p.id === settings.labelPrinter) ?? printers[0]
  const [tab, setTab] = useState<'count' | 'format'>('count')
  const [state, dispatch] = useReducer(countReducer, {
    ...EMPTY_COUNT,
    rows: settings.vinylLastCount ?? [],
  })
  const { rows, newLine, past } = state
  const [copied, setCopied] = useState(false)
  const [compared, setCompared] = useState<ComparedTrack | null>(null)
  // Undefined while the track is being heard, and null when it has no beat to go by.
  const [profile, setProfile] = useState<TrackProfile | null | undefined>()
  const [lit, setLit] = useState<number | null>(null)
  const verdict = useMemo<VinylVerdict | null>(() => {
    if (!compared || profile === undefined) return null
    if (profile === null) return { kind: 'unknown' }
    return compareCount(
      rows.map((r) => r.beats),
      profile,
    )
  }, [compared, profile, rows])
  const inTrack = verdict && 'beats' in verdict ? verdict.beats : null
  const lead = verdict && 'beats' in verdict ? verdict.lead : 0
  const leadPart =
    lead && verdict && profile
      ? partOfLead(
          rows.map((r) => r.part),
          verdict,
          profile,
        )
      : ''

  const saveParts = (next: VinylPart[]): void => {
    setParts(next)
    onSave({ vinylParts: next })
  }

  // Both at once: a part under a name its lines do not have would be another part.
  const rename = (at: number, name: string): void => {
    const action = { type: 'rename', from: parts[at].name, to: name } as const
    const next = parts.map((old, i) => (i === at ? { ...old, name } : old))
    setParts(next)
    dispatch(action)
    onSave({ vinylParts: next, vinylLastCount: countReducer(state, action).rows })
  }

  const save = useLatest(onSave)
  const opened = useRef(rows)
  useEffect(() => {
    if (rows !== opened.current) save.current({ vinylLastCount: rows })
  }, [rows, save])

  const [printing, setPrinting] = useState<'busy' | 'done' | null>(onItsWay && 'busy')
  const { failure, say, clear } = useFailureHere()
  // As they are when a label or a search ends: the roll of one may be changed meanwhile.
  const now = useLatest(printers)
  const follow = useLatest(
    async ({ label, printer }: NonNullable<typeof onItsWay>): Promise<void> => {
      follower += 1
      const me = follower
      try {
        if (!(await label)) {
          setPrinting(null)
          return
        }
        setPrinting('done')
        // No longer a guess: looking for another one must not take its place.
        if (printer.guess)
          onSave({ labelPrinters: now.current.map(({ guess: _, ...sure }) => sure) })
        setTimeout(() => setPrinting((now) => (now === 'done' ? null : now)), 2000)
      } catch (error) {
        if (me !== follower) return
        console.error('[vinylLabel] print failed', error)
        const problem = await printProblem(error)
        setPrinting(null)
        say(
          tr(`vinylLabel.printProblem.${problem}`, { printer: printer.model.replaceAll('_', ' ') }),
        )
      }
    },
  )
  useEffect(() => {
    if (onItsWay) void follow.current(onItsWay)
  }, [follow])

  const [finding, setFinding] = useState(looking !== null)
  useEffect(() => {
    void looking?.finally(() => setFinding(false))
  }, [])
  const find = async (): Promise<void> => {
    const known = (): LabelPrinter[] =>
      now.current.filter((p) => p.id !== SYSTEM_PRINTER_ID && !p.guess)
    try {
      const found = await findPrinter(known())
      // What was set for the guess was for this one, when it was right.
      const guess = now.current.find((p) => p.guess && p.model === found.model)
      const printer = guess ? { ...found, size: guess.size, spot: guess.spot } : found
      const system = now.current.filter((p) => p.id === SYSTEM_PRINTER_ID)
      save.current({ labelPrinters: [...known(), printer, ...system], labelPrinter: printer.id })
    } catch (error) {
      console.error('[vinylLabel] no printer found', error)
      const problem = await printProblem(error)
      say(
        tr(`vinylLabel.printProblem.${problem === 'notFound' ? 'noneFound' : problem}`, {
          printer: error instanceof UnknownPrinter ? error.model.replaceAll('_', ' ') : '',
        }),
      )
    }
  }
  const look = (): void => {
    if (looking || onItsWay) return
    clear()
    setFinding(true)
    looking = find().finally(() => {
      looking = null
      setFinding(false)
    })
  }

  // The sheet follows the pen, and stays where it is when a line further up is put right.
  const writing = useRef(false)
  const write = (action: CountAction): void => {
    writing.current = true
    clear()
    // The size that fits is of one record. It goes with the first stroke of the next and not when
    // the sheet is cleared, which can be undone.
    if (settings.vinylFit && rows.length === 0 && action.type === 'stroke')
      onSave({ vinylFit: false })
    dispatch(action)
  }
  const correct = (action: CountAction): void => {
    writing.current = false
    dispatch(action)
  }

  const [fresh, setFresh] = useState<FreshRow | null>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const asked = useRef<ComparedTrack | null>(null)
  const compare = async (track: ComparedTrack | null): Promise<void> => {
    clear()
    asked.current = track
    setCompared(track)
    setProfile(undefined)
    setLit(null)
    contentRef.current?.focus()
    if (!track) return
    try {
      const heard = await window.api.vinylProfile(track.path)
      if (asked.current === track) setProfile(heard)
    } catch (error) {
      console.error('[vinylLabel] track not heard', error)
      if (asked.current !== track) return
      setCompared(null)
      say(tr('vinylLabel.compare.failed'))
    }
  }
  // The focus would start on the close button, and the Return of a new line would press it.
  useLayoutEffect(() => contentRef.current?.focus(), [])
  const onKey = useLatest((e: KeyboardEvent): void => {
    if (tab !== 'count') return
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

  const { ref: sideRef, moreBelow } = useScrollAffordance([printer, tab])
  const { ref: formatRef, moreBelow: formatBelow } = useScrollAffordance([
    parts.length,
    tab,
    format,
    printer,
  ])

  const listRef = useRef<HTMLDivElement>(null)
  const opening = useRef(true)
  // biome-ignore lint/correctness/useExhaustiveDependencies: what is written is what moves the sheet
  useLayoutEffect(() => {
    const sheet = listRef.current
    if (sheet && (opening.current || writing.current)) sheet.scrollTop = sheet.scrollHeight
    opening.current = false
    writing.current = false
  }, [rows, newLine, tab])

  const dense = rows.some((r) => !fitsRoomy(r.beats, block))
  const written = format === 'own' ? own : VINYL_FORMATS[format]
  const label = vinylLabelText(rows, parts, block, written)
  // With nothing counted yet, there would be nothing to see a format or a font on.
  const preview =
    tab === 'format' && rows.length === 0
      ? vinylLabelText(sampleRows(rows, parts), parts, block, written)
      : label
  const ready = useLabelFontReady()
  const text = plainLabel(label)
  // biome-ignore lint/correctness/useExhaustiveDependencies: the text stands for the label, made anew on every render
  const fitting = useMemo(() => {
    const ctx = ready && text ? document.createElement('canvas').getContext('2d') : null
    return ctx ? fittingSize(ctx, label, printer, font) : null
  }, [text, ready, printer, font])
  const fitted = settings.vinylFit ? fitting : null
  const worn = useMemo(() => (fitted === null ? font : { ...font, size: fitted }), [font, fitted])
  const show = (next: typeof tab): void => {
    clear()
    opening.current = true
    setTab(next)
    contentRef.current?.focus()
  }
  const moveText = (spot?: LabelSpot): void =>
    onSave({
      labelPrinters: printers.map((p) => (p.id === printer.id ? { ...p, spot } : p)),
      labelPrinter: printer.id,
    })
  const print = (): void => {
    if (onItsWay || looking) return
    clear()
    setPrinting('busy')
    onItsWay = {
      printer,
      label: printLabel(label, printer, copies, worn).finally(() => {
        onItsWay = null
      }),
    }
    void follow.current(onItsWay)
  }
  const copy = async (): Promise<void> => {
    await window.api.copyText(plainLabel(label))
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
        {tab === 'format' ? (
          <div className="flex min-h-0 flex-col">
            <div className="flex shrink-0 pb-4">
              <button
                type="button"
                data-testid="vinyl-tab-count"
                onClick={() => show('count')}
                className={`${BACK_BUTTON} -ml-2`}
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                {tr('vinylLabel.tab.count')}
              </button>
            </div>
            <div className="shrink-0 border-t border-[var(--color-line)]" />
            <div ref={formatRef} className={`${WINDOW_SCROLL} flex-1 pt-4 pb-1`}>
              <VinylFormatPane
                rows={rows}
                parts={parts}
                block={block}
                format={format}
                own={own}
                onSave={onSave}
                onParts={saveParts}
                onRename={rename}
                onProblem={(text) => (text ? say(text) : clear())}
              >
                <LabelPrinterPicker
                  printers={printers}
                  printer={printer}
                  busy={printing === 'busy'}
                  finding={finding}
                  onSave={onSave}
                  onFind={look}
                />
              </VinylFormatPane>
            </div>
            <ScrollFade testid="vinyl-format-more" show={formatBelow} />
          </div>
        ) : (
          <div className="flex min-h-0 flex-col">
            <div className="flex shrink-0 items-start gap-2 pb-4">
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                <div className="flex min-w-0 max-w-full gap-2">
                  {parts.map((p) => (
                    <PartButton
                      key={p.key}
                      part={p}
                      onPress={() => write({ type: 'stroke', part: p.name, block })}
                    />
                  ))}
                </div>
                <div className="flex shrink-0 gap-0.5">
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
                    <kbd className={ACTION_KEY}>↵</kbd>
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
              {/* Over the view it changes, and beside the keys it sets. */}
              <button
                type="button"
                data-testid="vinyl-tab-format"
                aria-label={tr('vinylLabel.tab.format')}
                onClick={() => show('format')}
                className={`${ICON_BUTTON} my-0.5`}
              >
                <SettingsIcon className="h-4 w-4" aria-hidden="true" />
                <Tooltip label={tr('vinylLabel.tab.format')} />
              </button>
            </div>
            <div className="shrink-0 border-t border-[var(--color-line)]" />
            <div
              ref={listRef}
              data-testid="vinyl-sheet"
              // The scrollbar goes out into the gap between columns, so the rows end where their
              // top line does. On the left the box of a number needs its room, which the scroll cuts.
              className="-mr-[9px] -ml-3 min-h-0 flex-1 overflow-y-auto pl-3"
            >
              {rows.length === 0 && (
                // The empty state of the list of Surco, with its record: here the record is
                // the one on the platter.
                <div
                  data-testid="vinyl-empty"
                  className="flex h-full flex-col items-center justify-center pb-6 text-center"
                >
                  <span className="mb-4 flex justify-center">
                    <EmptyDisc />
                  </span>
                  <p
                    className="empty-copy-in text-base font-semibold tracking-[-0.01em] text-fg"
                    style={{ animationDelay: '0.10s' }}
                  >
                    {tr('vinylLabel.firstTitle')}
                  </p>
                  <p
                    className="empty-copy-in mt-1.5 text-sm text-fg-dim"
                    style={{ animationDelay: '0.16s' }}
                  >
                    {tr('vinylLabel.first', { beats: block })}
                  </p>
                </div>
              )}
              {rows.map((r, i) => {
                const differs = inTrack !== null && inTrack[i] !== r.beats
                const names = [...new Set([...parts.map((p) => p.name), r.part])]
                return (
                  <div
                    // biome-ignore lint/suspicious/noArrayIndexKey: a row has no name of its own, its place is what it is
                    key={i}
                    data-testid="vinyl-row"
                    data-lit={lit === i || undefined}
                    onPointerEnter={() => inTrack && setLit(i)}
                    onPointerLeave={() => setLit(null)}
                    className="group relative flex h-10 items-center gap-2 border-b border-[var(--color-line)] text-sm data-lit:bg-[var(--color-strip)]"
                  >
                    <RowCount
                      testid={`vinyl-count-${i}`}
                      label={tr('vinylLabel.rowCount', { n: i + 1 })}
                      beats={r.beats}
                      block={block}
                      take={fresh?.index === i ? fresh : null}
                      onCount={(beats) =>
                        correct({
                          type: fresh?.split && fresh.index === i ? 'cut' : 'set',
                          index: i,
                          beats,
                        })
                      }
                      onDone={() => contentRef.current?.focus()}
                      onLeave={() => setFresh(null)}
                    />
                    <span className="w-38 shrink-0">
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
                    {/* Over the end of a long line, which would lose strokes if this took room from them. */}
                    <span className="absolute inset-y-0 right-0 flex">
                      <span
                        className={`${ROW_TOOLS} bg-[var(--color-panel)] pl-2 group-data-lit:bg-[var(--color-strip)]`}
                      >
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
                          data-testid={`vinyl-join-${i}`}
                          disabled={i === 0}
                          onClick={() => correct({ type: 'join', index: i })}
                          aria-label={tr('vinylLabel.joinRow')}
                          className={ICON_BUTTON}
                        >
                          <Merge className="h-3.5 w-3.5" aria-hidden="true" />
                          <Tooltip label={tr('vinylLabel.joinRow')} />
                        </button>
                        <button
                          type="button"
                          data-testid={`vinyl-split-${i}`}
                          disabled={r.beats <= 4}
                          onClick={() => {
                            correct({ type: 'split', index: i, block })
                            setFresh({ index: i, split: true })
                          }}
                          aria-label={tr('vinylLabel.splitRow')}
                          className={ICON_BUTTON}
                        >
                          <Split className="h-3.5 w-3.5" aria-hidden="true" />
                          <Tooltip label={tr('vinylLabel.splitRow')} />
                        </button>
                        <button
                          type="button"
                          data-testid={`vinyl-insert-${i}`}
                          onClick={() => {
                            correct({ type: 'insert', index: i, block })
                            setFresh({ index: i + 1, split: false })
                          }}
                          aria-label={tr('vinylLabel.insertRow')}
                          className={ICON_BUTTON}
                        >
                          <ListPlus className="h-3.5 w-3.5" aria-hidden="true" />
                          <Tooltip label={tr('vinylLabel.insertRow')} />
                        </button>
                        <button
                          type="button"
                          data-testid={`vinyl-remove-${i}`}
                          onClick={() => correct({ type: 'remove', index: i })}
                          aria-label={tr('vinylLabel.removeRow', { n: i + 1 })}
                          className={ICON_BUTTON}
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                          <Tooltip label={tr('vinylLabel.removeRow', { n: i + 1 })} />
                        </button>
                      </span>
                      {(differs || (i === 0 && lead > 0)) && (
                        <span className="flex min-w-24 items-center justify-end bg-[var(--color-panel)] pl-3 group-data-lit:bg-[var(--color-strip)]">
                          {i === 0 && lead > 0 ? (
                            <button
                              type="button"
                              data-testid="vinyl-put-lead"
                              onClick={() => {
                                correct({ type: 'lead', part: leadPart, beats: lead })
                                contentRef.current?.focus()
                              }}
                              className={`${SECONDARY_BUTTON_SMALL} whitespace-nowrap`}
                            >
                              {tr('vinylLabel.compare.before', {
                                n: blockLabel(lead, block),
                                part: leadPart,
                              })}
                            </button>
                          ) : (
                            <button
                              type="button"
                              data-testid={`vinyl-put-${i}`}
                              onClick={() => {
                                correct({ type: 'set', index: i, beats: (inTrack ?? [])[i] })
                                contentRef.current?.focus()
                              }}
                              className={`${SECONDARY_BUTTON_SMALL} whitespace-nowrap`}
                            >
                              {tr('vinylLabel.compare.put', {
                                n: blockLabel((inTrack ?? [])[i], block),
                              })}
                            </button>
                          )}
                        </span>
                      )}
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
            {compared && rows.length > 0 && (
              <CompareStrip
                track={compared}
                profile={profile ?? null}
                verdict={verdict}
                rows={rows.map((r) => r.beats)}
                block={block}
                lit={lit}
                onLit={setLit}
                onClose={() => void compare(null)}
              />
            )}
            {/* Out of the sheet, so a long count does not take them out of sight. Its line falls on the
                one of the last row, or the two read as a thicker one. */}
            <div className="relative -mt-px -mb-2 bg-[var(--color-panel)] flex shrink-0 gap-2 border-t border-[var(--color-line)] pt-2">
              <button
                type="button"
                data-testid="vinyl-restart"
                disabled={rows.length === 0}
                onClick={() => {
                  write({ type: 'restart' })
                  void compare(null)
                }}
                className={`${BAR_BUTTON} -ml-3`}
              >
                <Disc3 className="h-4 w-4" aria-hidden="true" />
                {tr('vinylLabel.restart')}
              </button>
              <CompareButton
                tracks={tracks}
                library={library}
                disabled={rows.length === 0}
                onPick={(track) => void compare(track)}
              />
            </div>
          </div>
        )}
        <div className="flex min-h-0 flex-col">
          <div ref={sideRef} className={`${WINDOW_SCROLL} flex-1 pb-1`}>
            <LabelPreview
              label={preview}
              printer={printer}
              font={worn}
              ready={ready}
              onMove={moveText}
            />
            {tab === 'count' && (
              <LabelLook
                font={font}
                fitted={fitted}
                fit={fitting === null ? null : fitted !== null}
                onSave={onSave}
              />
            )}
          </div>
          <ScrollFade testid="vinyl-side-more" show={moreBelow} />
        </div>
      </div>
      <div className="-mx-6 -mb-3 mt-4 flex shrink-0 items-center gap-2 border-t border-[var(--color-line)] px-6 pt-3">
        {/* Of the printing and not of the type, so beside the button that prints them. */}
        <span className="mr-1 text-xs text-fg-muted">{tr('vinylLabel.copies')}</span>
        <CountStepper
          value={copies}
          shown={String(copies)}
          min={1}
          max={MAX_LABEL_COPIES}
          onChange={(labelCopies) => onSave({ labelCopies })}
          labels={{ fewer: tr('vinylLabel.copyLess'), more: tr('vinylLabel.copyMore') }}
          testids={{
            fewer: 'vinyl-copies-less',
            value: 'vinyl-copies',
            more: 'vinyl-copies-more',
          }}
        />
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
        <button
          type="button"
          data-testid="vinyl-print"
          disabled={rows.length === 0 || finding}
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
      </div>
    </ModalShell>
  )
}
