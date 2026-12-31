import type { TFunction } from 'i18next'
import { CircleAlert, CircleCheck } from 'lucide-react'
import type React from 'react'
import { useTranslation } from 'react-i18next'
import type { GridAside, GridReviewEntry } from '../../../shared/gridReview'
import { Glyph } from './GridFitControl'
import { pillShape } from './ReplacedPill'
import { Tooltip } from './Tooltip'

// Only the figures there are: an arrow with one side empty reads as a figure gone missing.
function figures(beforeMs: number | null, afterMs: number | null): string | null {
  const known = [beforeMs, afterMs].flatMap((ms) => (ms === null ? [] : [Math.round(ms)]))
  return known.length === 0 ? null : `${known.join(' → ')} ms`
}

// The figures stay in ms, untranslated: they are what Surco measured. A grid set aside with
// nothing measured, no tempo at odds and no analysis of another audio gets the mark alone, as
// any word there would be a claim nobody measured.
function asideFigure(reason: GridAside, tr: TFunction): string | null {
  if (reason.kind === 'noBetter' || reason.kind === 'editor') return figures(reason.beforeMs, null)
  if (reason.kind === 'cueJump') return `${Math.round(Math.abs(reason.ms))} ms`
  if (reason.kind === 'otherAudio' || reason.kind === 'shiftedAudio')
    return tr('editor.cues.gridReview.otherAudio')
  return reason.kind === 'tempo' ? tr('editor.cues.gridReview.tempo') : null
}

export const pillFigure = (state: GridReviewEntry['state'], tr: TFunction): string | null =>
  state.kind === 'adjusted' ? figures(state.beforeMs, state.afterMs) : asideFigure(state.reason, tr)

// The list's rows are 16 px lines, so the pill keeps to that height wherever it is drawn.
// `mark`: on a row, a pill whose words push the chips out in every language is its mark alone,
// named by this sentence.
// `said`: in a notice, what its line says, for the pill to carry when the line is out of sight.
// `raised`, it comes up by itself.
// `bare`: its mark alone, where whoever holds it names it (the folded editor's header).
// `warn`: in the warn tone and mark, whatever its state: the way back skipped the track.
export function GridReviewPill({
  state,
  mark,
  said,
  bare,
  warn,
  testid = 'grid-review-pill',
}: {
  state: GridReviewEntry['state']
  mark?: string
  said?: { label: string; hidden: () => boolean; raised: boolean }
  bare?: boolean
  warn?: boolean
  testid?: string
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const good = state.kind === 'adjusted' && !warn
  if (
    mark !== undefined &&
    state.kind === 'aside' &&
    (state.reason.kind === 'otherAudio' || state.reason.kind === 'shiftedAudio')
  )
    return (
      <span
        data-testid={testid}
        data-state={state.kind}
        role="img"
        aria-label={mark}
        className={`group/dot relative ${pillShape(false)} leading-3`}
      >
        <CircleAlert className="h-3 w-3" aria-hidden="true" />
        <Tooltip label={mark} align="end" scope="dot" />
      </span>
    )
  const figure = pillFigure(state, tr)
  // Bare, another audio takes the mark Cuadrar shows for it, or it would read as a grid a few
  // ms off.
  const elsewhere =
    bare &&
    state.kind === 'aside' &&
    (state.reason.kind === 'otherAudio' || state.reason.kind === 'shiftedAudio')
  const drawn = (
    <>
      {good ? (
        <CircleCheck className="h-3 w-3" aria-hidden="true" />
      ) : elsewhere ? (
        <Glyph icon="other" />
      ) : (
        <CircleAlert className="h-3 w-3" aria-hidden="true" />
      )}
      {!bare && figure}
    </>
  )
  return said ? (
    <span
      data-testid={testid}
      data-state={state.kind}
      role="img"
      data-warn={warn || undefined}
      aria-label={[figure, said.label].filter(Boolean).join(' · ')}
      className={`${pillShape(good)} leading-3`}
    >
      <Tooltip
        key={String(said.raised)}
        label={said.label}
        showIf={said.hidden}
        shown={said.raised}
      />
      {drawn}
    </span>
  ) : (
    <span
      data-testid={testid}
      data-state={state.kind}
      data-bare={bare || undefined}
      data-warn={warn || undefined}
      className={`${pillShape(good)} leading-3`}
    >
      {drawn}
    </span>
  )
}
