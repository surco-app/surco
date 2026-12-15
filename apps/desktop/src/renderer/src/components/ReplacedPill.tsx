import { CircleAlert, CircleCheck } from 'lucide-react'
import type React from 'react'
import { useTranslation } from 'react-i18next'
import type { ReplaceShift } from '../../../shared/replaceShift'
import { shiftLabel } from '../lib/toReview'

type ShiftState = 'moved' | 'lined' | 'offBy' | 'unmoved'

function stateOf(shift: ReplaceShift): ShiftState {
  if ('moved' in shift) return 'moved'
  if ('lined' in shift) return 'lined'
  if ('offBy' in shift) return 'offBy'
  return 'unmoved'
}

// Green means nothing to check: the cues moved with the audio, or the audio already lined up.
const isGood = (state: ShiftState): boolean => state === 'moved' || state === 'lined'

function offByReasonKey(offBy: number): string {
  return offBy > 0 ? 'editor.cues.replaced.offByLater' : 'editor.cues.replaced.offByEarlier'
}

export const pillShape = (good: boolean): string =>
  `flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-label font-semibold tabular-nums ${
    good
      ? 'bg-[color-mix(in_srgb,var(--color-good)_14%,transparent)] text-good'
      : 'bg-[color-mix(in_srgb,var(--color-warn)_14%,transparent)] text-warn'
  }`

// Shaped like the cue section's other marks (the provisional grid's chip), so a replaced
// track reads as one more state of the section. The shift stays in ms, untranslated: it is
// the measured figure. For a moved track its sign says which way the cues went; for an
// offBy track it says how the new audio sits against the old one, as the cues never moved.
export function ReplacedPill({ shift }: { shift: ReplaceShift }): React.JSX.Element {
  const { t: tr } = useTranslation()
  const state = stateOf(shift)
  const good = isGood(state)
  return (
    <span data-testid="cues-replaced-pill" data-state={state} className={pillShape(good)}>
      {good ? (
        <CircleCheck className="h-3 w-3" aria-hidden="true" />
      ) : (
        <CircleAlert className="h-3 w-3" aria-hidden="true" />
      )}
      {'moved' in shift && shiftLabel(shift.moved)}
      {'lined' in shift && tr('editor.cues.replaced.lined')}
      {'offBy' in shift && shiftLabel(shift.offBy)}
      {'unmoved' in shift && tr('editor.cues.replaced.notMoved')}
    </span>
  )
}

// Only an amber pill needs a why: the DJ checks those cues by ear, and the sentence says
// what Surco could not measure, or how far off the measured audio is, without moving cues.
export function ReplacedReason({ shift }: { shift: ReplaceShift }): React.JSX.Element | null {
  const { t: tr } = useTranslation()
  if (!('unmoved' in shift) && !('offBy' in shift)) return null
  return (
    <p data-testid="cues-replaced-reason" className="text-xs text-fg-dim">
      {'unmoved' in shift
        ? tr(`editor.cues.replaced.${shift.unmoved}`)
        : tr(offByReasonKey(shift.offBy), { ms: Math.abs(shift.offBy) })}
    </p>
  )
}

// The maximized editor has no section header for the pill, so the state goes in its notices,
// shaped like the off-grid one: a warning reads as a warning, and Reviewed is its action. A
// moved track gets the same notice, so Reviewed is always in the same place.
export function ReplacedNotice({
  shift,
  children,
}: {
  shift: ReplaceShift
  children: React.ReactNode
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const state = stateOf(shift)
  const good = isGood(state)
  return (
    <div
      data-testid="cues-replaced-notice"
      data-state={state}
      className={`flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-md pr-1 pl-2.5 text-xs ${
        good ? 'bg-[var(--color-good)]/10' : 'bg-[var(--color-warn)]/10'
      }`}
    >
      <span
        aria-hidden="true"
        className={`mr-1 h-1.5 w-1.5 shrink-0 rounded-full ${good ? 'bg-good' : 'bg-warn'}`}
      />
      {'moved' in shift && (
        <span className="mr-1 shrink-0 font-semibold tabular-nums text-fg">
          {shiftLabel(shift.moved)}
        </span>
      )}
      {'offBy' in shift && (
        <span className="mr-1 shrink-0 font-semibold tabular-nums text-fg">
          {shiftLabel(shift.offBy)}
        </span>
      )}
      <span className="min-w-0 truncate text-fg">
        {'moved' in shift && tr('editor.cues.replaced.moved')}
        {'lined' in shift && tr('editor.cues.replaced.linedNotice')}
        {'offBy' in shift && tr(offByReasonKey(shift.offBy), { ms: Math.abs(shift.offBy) })}
        {'unmoved' in shift && tr(`editor.cues.replaced.${shift.unmoved}`)}
      </span>
      <span className="flex-1" />
      {children}
    </div>
  )
}
