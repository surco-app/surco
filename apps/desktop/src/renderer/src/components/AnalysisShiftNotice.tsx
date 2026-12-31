import type React from 'react'
import { useTranslation } from 'react-i18next'
import type { OtherAudioPiece } from '../../../shared/analysisShift'
import { programOf } from '../../../shared/djProgram'
import { formatTime } from '../lib/duration'
import { LIBRARY_NAME } from '../lib/reviewLibraries'
import { shiftLabel } from '../lib/toReview'
import { ACTION } from './BatchRow'
import { Tooltip } from './Tooltip'

export type AnalysisShiftState = 'measuring' | 'measured' | 'relocated' | 'unsure'

// Each piece by the ms its audio moved, from the moment of the old timeline it starts at, which
// is where the DJ hears the cues go off. The ms stay untranslated: they are the measured figure.
function figureOf(
  pieces: OtherAudioPiece[],
  from: (shift: string, time: string) => string,
): string {
  return pieces
    .map((p, i) => {
      const shift = shiftLabel(Math.round(p.shiftMs))
      return i === 0 ? shift : from(shift, formatTime(p.fromMs / 1000))
    })
    .join(' · ')
}

// The program analysed this track's file before it was edited: shaped like the replaced track's
// notice, one line tall, so it shares the full editor's notices row without moving the wave.
// While the measure is on its way it already holds its place and colour, and only gains its
// figure and action when the measure lands. In the folded editor the figure takes the sentence's
// place, which stays the notice's name: cut, it read as a fault. The figure gives way last, as
// a measure of four pieces is wider than that editor.
export function AnalysisShiftNotice({
  state,
  pieces,
  contentId,
  compact,
  busy,
  failed,
  onRelocate,
  onReviewed,
}: {
  state: AnalysisShiftState
  pieces: OtherAudioPiece[]
  contentId: string
  // The folded editor, too narrow for the figure, the sentence and the action on one line.
  compact: boolean
  busy: boolean
  // What did not go through, in the place of what the notice says.
  failed: string | null
  onRelocate: () => void
  onReviewed: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const good = state === 'relocated'
  const line = failed
    ? failed
    : good
      ? tr('editor.cues.analysisShift.relocated')
      : tr('editor.cues.gridBatch.shiftedAudio', { program: LIBRARY_NAME[programOf(contentId)] })
  const figure =
    state === 'measured' && !failed
      ? figureOf(pieces, (shift, time) => tr('editor.cues.analysisShift.from', { shift, time }))
      : null
  // A figure cut short in the folded editor is still read whole, on hover and aloud.
  const name = figure ? `${figure} · ${line}` : line
  return (
    <div
      data-testid="cues-analysis-shift-notice"
      data-state={state}
      role="note"
      aria-label={name}
      aria-busy={state === 'measuring' || undefined}
      className={`flex h-7 shrink-0 items-center gap-2 whitespace-nowrap rounded-md pr-2.5 pl-2.5 text-xs ${
        good ? 'bg-[var(--color-good)]/10' : 'bg-[var(--color-warn)]/10'
      }`}
    >
      <span
        aria-hidden="true"
        className={`h-1.5 w-1.5 shrink-0 rounded-full ${good ? 'bg-good' : 'bg-warn'}`}
      />
      {(figure || failed) && <Tooltip label={name} />}
      {figure && (
        <span
          data-testid="cues-analysis-shift-figure"
          className="min-w-0 truncate font-semibold tabular-nums text-fg"
        >
          {figure}
        </span>
      )}
      {!(compact && figure) && (
        <span
          data-testid="cues-analysis-shift-line"
          className={`min-w-0 truncate ${failed ? 'text-warn' : 'text-fg'}`}
        >
          {line}
        </span>
      )}
      <span className="flex-1" />
      {state === 'measured' && (
        <button
          type="button"
          data-testid="cues-analysis-shift-relocate"
          disabled={busy}
          onClick={onRelocate}
          className={ACTION}
        >
          {tr('editor.cues.analysisShift.relocate')}
        </button>
      )}
      {/* A relocated draft only confirms: saving it answers the track, and a Reviewed on a
          draft not saved yet would outlive a discard or ⌘Z. */}
      {state === 'unsure' && (
        <button
          type="button"
          data-testid="cues-analysis-shift-reviewed"
          disabled={busy}
          onClick={onReviewed}
          className={ACTION}
        >
          {tr('editor.cues.replaced.reviewed')}
        </button>
      )}
    </div>
  )
}
