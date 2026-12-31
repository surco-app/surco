import type React from 'react'
import { GRADE_MARK } from './LoudnessReadout'

// The one pill a section header wears — every status the header shows routes through
// here so colour means the SAME thing everywhere. The tone is the severity of what the
// pill reports, never decoration:
//   · neutral — a measured figure or plain status fact (a loudness reading, a click
//     estimate, a detected cut, "not in your library"). Grey, quiet: readable without
//     opening the section, but it isn't asking for anything.
//   · accent  — what converting will do to the track, shown only while the section is folded
//     (open, the control right below says it). No mark: it is a plan, not a severity.
//   · good    — a genuine positive: audio quality is clean, or the track is already in
//     the library it is headed for. Reserved for a real "you're good", so green never
//     cries wolf.
//   · warn    — a verdict that wants a look before converting (quality "Review").
//   · danger  — a problem verdict (a fake-lossless transcode).
//
// Keeping all five in one primitive is what stops the header pills drifting into four
// hand-rolled colour treatments where a plain fact shouts as loud as a warning. The
// testid stays a prop so every existing selector keeps working.
//
// Drawn as a status line, not a filled capsule: a small mark in the tone's colour and the
// words beside it, the way macOS lists mark a state. The tinted backgrounds turned every
// header into a row of chips competing with the real controls around them. Neutral carries
// no mark, since a measured figure has no severity to tell; warn and danger also colour
// their words, so a problem still reads before the eye finds the mark. In the narrowest editor
// the mark is all that is left, so it has the shapes of the loudness grades and not only their
// colours. Good keeps its own green, where a good figure's mark is faint.
const MARKS = {
  accent: null,
  neutral: null,
  good: { shape: 'circle', className: 'h-1.5 w-1.5 rounded-full bg-[var(--color-good)]' },
  warn: GRADE_MARK.warn,
  danger: GRADE_MARK.bad,
} as const

// Only what asks for a look weighs more: a figure here reads like the digest of the next section.
const TEXT = {
  accent: 'text-[var(--color-accent)]',
  neutral: 'text-fg-dim',
  good: 'text-fg-muted',
  warn: 'font-medium text-[var(--color-warn)]',
  danger: 'font-medium text-[var(--color-danger)]',
} as const

const ICON = {
  accent: 'text-[var(--color-accent)]',
  neutral: 'text-fg-dim',
  good: 'text-[var(--color-good)]',
  warn: 'text-[var(--color-warn)]',
  danger: 'text-[var(--color-danger)]',
} as const

// Starts at the few letters worth reading and grows to its words, never past them.
export const STATE_TEXT = 'min-w-0 max-w-max grow basis-10 truncate'
const STATE_WITH_DETAIL =
  'flex h-[1lh] min-w-0 max-w-max grow basis-10 flex-wrap content-start justify-end gap-x-1 overflow-hidden'

// Beside a title that needs the room the pill gives way: its words are cut short, and with less
// than a few letters left they wrap to a second line that is never seen, so only the mark stays.
// They are still there for a screen reader, and the header has them in a tooltip. A pill with
// no mark goes altogether. The mark's box is as wide for every shape, so none moves the words.
export function SectionPill({
  tone,
  testid,
  numeric = false,
  icon,
  detail,
  children,
}: {
  tone: keyof typeof MARKS
  testid: string
  // Figures line up column-wise as they tick (a loudness readout, a BPM) instead of
  // shuffling their own width.
  numeric?: boolean
  // A leading glyph that carries the pill's subject in place of the mark, coloured by the
  // tone — the tone still means severity, the icon means what it's about.
  icon?: React.ReactNode
  // The rest of the words, shown whole or not at all: cut short, a figure says something else.
  detail?: string
  children: React.ReactNode
}): React.JSX.Element {
  const mark = MARKS[tone]
  return (
    <span
      data-testid={testid}
      data-tone={tone}
      className={`group relative inline-flex h-[1lh] flex-wrap content-start justify-end gap-x-1.5 overflow-hidden whitespace-nowrap text-xs ${TEXT[tone]} ${
        mark ? 'min-w-3.5 pl-1.5' : tone === 'accent' ? 'min-w-0' : 'min-w-0 shrink-[9999]'
      } ${numeric ? 'tabular-nums' : ''}`}
    >
      <span
        className={`flex h-[1lh] shrink-0 items-center justify-center ${mark && !icon ? 'w-2' : ''} ${ICON[tone]}`}
      >
        {icon ??
          (mark && (
            <span
              data-testid={`${testid}-mark`}
              data-shape={mark.shape}
              aria-hidden="true"
              className={mark.className}
            />
          ))}
      </span>
      <span data-state-text className={detail ? STATE_WITH_DETAIL : STATE_TEXT}>
        {detail ? (
          <>
            <span data-state-text className="min-w-0 truncate">
              {children}
            </span>{' '}
            <span data-state-text data-testid={`${testid}-detail`} className="shrink-0">
              · {detail}
            </span>
          </>
        ) : (
          children
        )}
      </span>
    </span>
  )
}
