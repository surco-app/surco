import type React from 'react'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  GridResultIcon,
  GridResultKind,
  GridResultTone,
  GridResultView,
} from '../lib/gridResultView'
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
  'tempo',
  'cueJump',
  'split',
  'unmeasured',
])

// The slot is not read aloud, so each press that comes back with a verdict is announced once.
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

function Glyph({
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

// Where the line beside Cuadrar has no room for the slot's 176 px the slot gives way, never the
// controls around it: it keeps the icon and its tone, 12 px wide, and the sentence stays in the
// tooltip and the description. Decided by the width there is, never by what the slot says.
//
// Full screen reads the window, as the deck line's fine tools do (CueGridControls). The deck
// line is 1,221 px in Japanese, its widest, measured in the app with Auto and the fine tools in
// it, and 73 px narrower than the window; folding the fine tools takes 260 px off it (their
// 288 px for a 28 px button). Auto took 28 px and its word (自動 23.8 px). Compact, with the
// slot's icon alone, Cuadrar drops its glyph too and takes 42 px and its word; with the words,
// 66 px more for the glyph and its gap and 164 for the slot. German's word is the widest
// (Ausrichten 63.8 px, semibold 12 px in the system font) and its line is taken to be as long as
// Japanese's: compact it adds 54 px, with the words 236. So the words fit from a 1,270 px window
// with the fine tools folded and from 1,530 with them in the line, and the fine tools stay in
// the line from 1,362, where the compact line keeps 14 px to spare (GridFitControl.room.test.ts).
export const DECK_LINE = { wordsFolded: 1270, fineFold: 1362, wordsInline: 1530 }

// Folded, the header reads its own width (cues-header-room). The words show only where the
// flow, Auto marcar, Cuadrar and the slot all sit on the title's line, so the header never takes
// a line that main's did not. Widest in Catalan: the flow picker 150 px (Catalan's in
// FLOW_PICKER_WHOLE, whatever the flow; French's 158 and Japanese's 176 leave their lines
// shorter), Marcar automàticament 175, Quadrar 82, the slot 176 and the gaps 24,
// after the title's 50 and its gap of 12, and the help and maximize with their gaps taking 64
// off the right: a 733 px header, and a pixel for the font's rounding (flowPickerRoom.test.ts).
// `glyph`: Cuadrar's own glyph, which goes and comes back with the words. `told`: what gives way
// wherever the slot says it in words, as a notice's line that would say it again. Tailwind reads
// the classes as written, so DECK_LINE's figures are written out here too.
export const SLOT_ROOM = {
  full: {
    slot: 'w-3 min-[1270px]:max-[1362px]:w-[176px] min-[1530px]:w-[176px]',
    words: 'hidden min-[1270px]:max-[1362px]:inline min-[1530px]:inline',
    glyph: 'hidden min-[1270px]:max-[1362px]:block min-[1530px]:block',
    told: 'min-[1270px]:max-[1362px]:hidden min-[1530px]:hidden',
  },
  folded: {
    slot: 'w-3 @[734px]:w-[176px]',
    words: 'hidden @[734px]:inline',
    glyph: 'hidden @[734px]:block',
    told: '@[734px]:hidden',
  },
}

// Cuadrar and the slot beside it that says what came of it, the same in both editors. Neither
// box changes with the result: the button keeps its word and its weight in every state, busy
// it takes no press but is not dimmed (dim says it cannot be used), and the slot keeps its
// width empty or full. The slot is what a sighted DJ reads; the button is named by its word, so
// voice control finds it, and described by the whole sentence the tooltip shows.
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
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const height = folded ? 'h-6' : 'h-7'
  const room = SLOT_ROOM[folded ? 'folded' : 'full']
  const described = useId()
  const announced = useAnnounced(view, answered)
  return (
    <span data-testid={`${testid}-control`} className="flex shrink-0 items-center gap-2">
      {/* On the pair and not in the button: a disabled button takes no pointer, and the words
          beside it are what the sentence explains. */}
      {tooltip && <Tooltip label={label} />}
      <button
        type="button"
        data-testid={testid}
        // Lit says off the beats, which a verdict that the grid is on them answers.
        data-needs-fix={lit && view.kind !== 'on' ? 'true' : undefined}
        aria-busy={busy || undefined}
        aria-describedby={described}
        disabled={disabled || busy}
        onClick={onPress}
        // A bare word at rest, as the mix decks draw their controls; the accent fill is a
        // warning to act on, at the same weight, so the button keeps its width when it lights.
        className={`press relative flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2 text-xs font-semibold text-fg-muted transition-colors enabled:hover:bg-[var(--color-hover)] [&:disabled:not([aria-busy=true])]:opacity-40 data-[needs-fix=true]:bg-[var(--color-accent)] data-[needs-fix=true]:enabled:hover:bg-[var(--color-accent)] data-[needs-fix=true]:text-[var(--color-on-accent)] ${height}`}
      >
        <Glyph icon="grid" testid={`${testid}-glyph`} className={room.glyph} />
        <span data-testid={`${testid}-label`}>{tr('editor.cues.grid.fit')}</span>
      </button>
      <span id={described} className="sr-only">
        {label}
      </span>
      <span data-testid={`${testid}-announce`} role="status" aria-live="polite" className="sr-only">
        {announced}
      </span>
      {/* 176 px holds the longest words in every language with three-digit figures, each kept
          within 152 px in the system font (gridResultWordsLength.test.ts), so the words are kept
          short rather than the slot widened. Held empty at rest so nothing beside it moves. */}
      <span
        data-testid={`${testid}-slot`}
        data-kind={view.kind}
        aria-hidden="true"
        className={`flex shrink-0 items-center overflow-hidden whitespace-nowrap text-xs ${room.slot} ${height}`}
      >
        {view.words && (
          <span
            data-testid={`${testid}-slot-said`}
            data-tone={view.tone}
            className={`flex items-center gap-1.5 ${TONE[view.tone]}`}
          >
            <Glyph icon={view.icon} testid={`${testid}-slot-icon`} />
            <span data-testid={`${testid}-slot-words`} className={`tabular-nums ${room.words}`}>
              {view.words}
            </span>
          </span>
        )}
      </span>
    </span>
  )
}
