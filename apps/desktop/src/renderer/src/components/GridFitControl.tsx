import type React from 'react'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  GridResultIcon,
  GridResultKind,
  GridResultTone,
  GridResultView,
} from '../lib/gridResultView'
import { pointerOn, watchPointer } from '../lib/pointerSpot'
import { Tooltip } from './Tooltip'

const TONE: Record<GridResultTone, string> = {
  muted: 'text-fg-muted',
  warn: 'text-warn',
  faint: 'text-fg-faint',
  good: 'text-good',
  accent: 'text-[var(--color-accent)]',
}

const STROKE = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.4,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const

const PATHS: Record<GridResultIcon, React.ReactNode> = {
  grid: <path d="M3 2v8M6 2v8M9 2v8" {...STROKE} />,
  dot: <circle cx="6" cy="6" r="3" fill="currentColor" />,
  // Three bars, as the grid it measures; they breathe while it measures, and reduced motion
  // leaves them still (.auto-working, index.css).
  working: (
    <g className="auto-working" fill="currentColor">
      <rect x="2" y="2" width="1.6" height="8" rx=".8" />
      <rect x="5.2" y="2" width="1.6" height="8" rx=".8" />
      <rect x="8.4" y="2" width="1.6" height="8" rx=".8" />
    </g>
  ),
  check: <path d="M2.5 6.4l2.4 2.4 4.6-5" {...STROKE} />,
  equal: <path d="M2.5 4.6h7M2.5 7.6h7" {...STROKE} />,
  notEqual: <path d="M2.5 4.6h7M2.5 7.6h7M8 2l-4 8" {...STROKE} />,
  cue: <path d="M1.8 6h7.4M7 3.6L9.4 6 7 8.4" {...STROKE} />,
  split: (
    <>
      <path d="M2.5 3v6M9.5 3v6" {...STROKE} />
      <path d="M6 1.5v9" strokeDasharray="1.5 1.5" {...STROKE} />
    </>
  ),
  ring: <circle cx="6" cy="6" r="3.4" {...STROKE} />,
  other: (
    <>
      <path d="M1 4.5q1.25-2.5 2.5 0t2.5 0 2.5 0 2.5 0" {...STROKE} />
      <path d="M1 8.5q1.25-2.5 2.5 0t2.5 0 2.5 0 2.5 0" opacity=".55" {...STROKE} />
    </>
  ),
  lock: (
    <>
      <rect x="2.6" y="5.4" width="6.8" height="4.8" rx="1" {...STROKE} />
      <path d="M4.2 5.4V4a1.8 1.8 0 0 1 3.6 0v1.4" {...STROKE} />
    </>
  ),
}

// What a press can answer, as against a reading on opening or a reason the button is off.
const VERDICTS: ReadonlySet<GridResultKind> = new Set([
  'on',
  'adjusted',
  'unsaved',
  'noBetter',
  'editor',
  'tempo',
  'cueJump',
  'split',
  'unmeasured',
])

// What the button says inside is not read aloud, so each press that comes back with a verdict is announced once.
// It keys on the presses answered and not on a «Midiendo» shown first: a fit already read on
// opening answers in a frame, and fourteen presses in the app announced nothing that way. A
// track opened, or the editor opening again on what it said, is not news. The same sentence
// twice in a row is said again with a different invisible end, as a live region reads changes.
function useAnnounced(view: GridResultView, answered: number): string {
  const [said, setSaid] = useState('')
  const heard = useRef(answered)
  useEffect(() => {
    if (view.kind === 'measuring') {
      setSaid('')
      return
    }
    if (heard.current === answered || !VERDICTS.has(view.kind)) return
    heard.current = answered
    setSaid(view.sentence + (answered % 2 ? '' : '\u00a0'))
  }, [view.kind, view.sentence, answered])
  return said
}

export function Glyph({
  icon,
  testid,
  className = '',
}: {
  icon: GridResultIcon
  testid?: string
  className?: string
}): React.JSX.Element {
  return (
    <svg
      data-testid={testid}
      data-icon={icon}
      width="12"
      height="12"
      viewBox="0 0 12 12"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      {PATHS[icon]}
    </svg>
  )
}

// Cuadrar is always its compact form: the state's icon, in its tone, beside its word, in every
// width and in both editors. The state's words stay in the tooltip and the description: written
// in the button they made it 192 px wide wherever there was room.
//
// Full screen reads the window, as the deck line's fine tools do (CueGridControls). The deck
// line is 1,221 px in Japanese, its widest, measured in the app with Auto and the fine tools in
// it, and 73 px narrower than the window; folding the fine tools takes 260 px off it (their
// 288 px for a 28 px button). Auto took 28 px and its word (自動 23.8 px). Cuadrar takes 36 px
// and its word, its padding, icon and gap. German's word is the widest (Ausrichten 63.8 px,
// semibold 12 px in the system font) and its line is taken to be as long as Japanese's, so the
// line keeps 14 px to spare where the fine tools come in (GridFitControl.room.test.ts).
export const DECK_LINE = { fineFold: 1362 }

// Rest and a grid off the beats ask for the press: the bars of the grid, in the button's own
// ink. Every other state tells what happened by its icon's tone instead.
const ASKS: ReadonlySet<GridResultKind> = new Set(['idle', 'off', 'offTempo'])

// Cuadrar, which shows inside itself what came of it by the icon's tone, the same in both editors.
// Its box never changes with the result: it keeps one width in every state, busy it takes no press but is not
// dimmed (dim says it cannot be used), and off only its word dims. The button is named by its word, so voice control finds it, and described
// by the whole sentence the tooltip shows. A verdict stays under the pointer that pressed; a
// pointer that comes back sees the press it offers again, as a button that answered still
// takes one.
export function GridFitControl({
  testid,
  view,
  folded,
  lit,
  busy,
  disabled,
  label,
  tooltip = true,
  answered,
  onPress,
  onPoint,
}: {
  testid: string
  view: GridResultView
  folded: boolean
  lit: boolean
  busy: boolean
  disabled: boolean
  label: string
  // Off where the button sits in a group whose own tooltip already says why it is off.
  tooltip?: boolean
  // How many presses have come back with a verdict on this editor. Each new one is announced.
  answered: number
  onPress: () => void
  // The pointer or a keyboard focus came onto the button or left it.
  onPoint?: (by: 'hover' | 'focus', on: boolean) => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const height = folded ? 'h-6' : 'h-7'
  const described = useId()
  const announced = useAnnounced(view, answered)
  // The verdict the pointer came over: one that lands after it came, under the pointer that
  // pressed, is not peeked behind until the pointer leaves and comes back.
  const shownNow = `${answered}|${view.kind}`
  const [peek, setPeek] = useState<string | null>(null)
  const peeking = peek === shownNow && VERDICTS.has(view.kind) && !busy && !disabled
  const asks = peeking || ASKS.has(view.kind)
  const kind = peeking ? 'idle' : view.kind
  const icon = peeking || view.kind === 'idle' || view.kind === 'off' ? 'grid' : view.icon
  // Lit says off the beats, which a verdict that the grid is on them answers. Lit, what the
  // button says is drawn in the fill's ink: a state's tone over the accent all but vanished.
  const lights = lit && view.kind !== 'on'
  const tone = asks || lights ? '' : TONE[view.tone]
  const buttonRef = useRef<HTMLButtonElement>(null)
  const told = useRef({ hover: false, focus: false })
  const tell = (by: 'hover' | 'focus', on: boolean) => {
    told.current[by] = on
    onPoint?.(by, on)
  }
  // A button that comes in under a still pointer, as the editor mounts anew on Cuadrar's own
  // save, hears no pointerenter, and Chromium reads :hover false on it until the pointer moves:
  // it reads where the pointer last moved as it comes in, as it turns on or off, and again once
  // painted, laid out where it stays. One the pointer left unheard says the pointing is over.
  const off = disabled || busy
  const toldLatest = useRef(tell)
  toldLatest.current = tell
  const comeIn = () => {
    const button = buttonRef.current
    if (button && !told.current.hover && pointerOn(button)) toldLatest.current('hover', true)
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: turning on or off is when Chromium leaves the hover unread, so it is read again then.
  useLayoutEffect(comeIn, [off])
  // biome-ignore lint/correctness/useExhaustiveDependencies: as above, once painted.
  useEffect(() => {
    comeIn()
    return watchPointer(() => {
      const button = buttonRef.current
      if (button && told.current.hover && !pointerOn(button)) toldLatest.current('hover', false)
    })
  }, [off])
  // Said as it goes, before the button that takes its place reads the pointer on itself.
  useLayoutEffect(
    () => () => {
      if (told.current.hover) toldLatest.current('hover', false)
    },
    [],
  )
  // Chromium sends no blur to a focused button that turns disabled, so busy or off the focus is
  // over, and it is read again once the button takes a press.
  useEffect(() => {
    if (!off && buttonRef.current?.matches(':focus-visible')) {
      told.current.focus = true
      onPoint?.('focus', true)
    }
    return () => {
      if (!told.current.focus) return
      told.current.focus = false
      onPoint?.('focus', false)
    }
  }, [onPoint, off])
  return (
    <span data-testid={`${testid}-control`} className="flex shrink-0 items-center">
      {/* On the pair and not in the button: a disabled button takes no pointer. */}
      {tooltip && <Tooltip label={label} />}
      <button
        ref={buttonRef}
        type="button"
        data-testid={testid}
        data-needs-fix={lights ? 'true' : undefined}
        aria-busy={busy || undefined}
        aria-label={tr('editor.cues.grid.fit')}
        aria-describedby={described}
        disabled={off}
        onClick={onPress}
        onPointerEnter={() => {
          setPeek(shownNow)
          tell('hover', true)
        }}
        onPointerLeave={() => {
          setPeek(null)
          tell('hover', false)
        }}
        onFocus={(e) => tell('focus', e.currentTarget.matches(':focus-visible'))}
        onBlur={() => tell('focus', false)}
        // A bare word at rest, as the mix decks draw their controls; the accent fill is a
        // warning to act on, at the same weight, so the button keeps its width when it lights.
        className={`press relative flex shrink-0 items-center overflow-hidden whitespace-nowrap rounded-md px-2 text-xs font-semibold text-fg-muted transition-colors enabled:hover:bg-[var(--color-hover)] data-[needs-fix=true]:bg-[var(--color-accent)] data-[needs-fix=true]:enabled:hover:bg-[var(--color-accent)] data-[needs-fix=true]:text-[var(--color-on-accent)] ${height}`}
      >
        <span
          data-testid={`${testid}-slot`}
          data-kind={kind}
          data-tone={view.tone}
          aria-hidden="true"
          // 8 px between the icon and the word, the width the header's lines were measured with.
          className="flex items-center gap-2"
        >
          <Glyph icon={icon} testid={`${testid}-slot-icon`} className={tone} />
          <span
            data-testid={`${testid}-label`}
            className={disabled && !busy ? 'opacity-40' : undefined}
          >
            {tr('editor.cues.grid.fit')}
          </span>
        </span>
      </button>
      <span id={described} className="sr-only">
        {label}
      </span>
      <span data-testid={`${testid}-announce`} role="status" aria-live="polite" className="sr-only">
        {announced}
      </span>
    </span>
  )
}
