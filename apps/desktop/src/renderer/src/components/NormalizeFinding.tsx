import type React from 'react'
import { useTranslation } from 'react-i18next'
import type { LoudnessResult, NormalizeConfig } from '../../../shared/types'
import {
  formatDb,
  headroomDb,
  MIN_HEADROOM_DB,
  roundDb,
  SUGGESTED_PEAK_DB,
  WIDEST_DB,
} from '../lib/quality'

interface Props {
  loudness: LoudnessResult | null | undefined
  value: NormalizeConfig
  // Sets the peak target to SUGGESTED_PEAK_DB.
  onApply: () => void
}

const ROW = 'col-start-1 row-start-1 flex items-center gap-x-2'
const ACTION = 'shrink-0 whitespace-nowrap rounded-md px-2 py-1'

// Both words share one cell, so the action is as wide before being applied as after.
function ActionWords({ gain, applied }: { gain: string; applied: boolean }): React.JSX.Element {
  const { t: tr } = useTranslation()
  const word = (text: string, shown: boolean): React.JSX.Element => (
    <span
      aria-hidden={!shown || undefined}
      className={`col-start-1 row-start-1 ${shown ? '' : 'invisible'}`}
    >
      {text}
    </span>
  )
  return (
    <span className="grid text-center">
      {word(tr('normalize.finding.apply', { gain }), !applied)}
      {word(tr('normalize.finding.applied'), applied)}
    </span>
  )
}

// What the measured peaks leave to raise, and the one press that takes it. Its room is that
// of its longest text from the start, so neither the measurement landing nor being applied
// moves the wave under it.
export function NormalizeFinding({ loudness, value, onApply }: Props): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const db = (n: number): string => formatDb(n, i18n.language)
  const headroom = loudness ? headroomDb(loudness) : null
  // Decided on the rounded figure, the one on screen: on the raw one two tracks showing the
  // same peak could be told different things.
  const gainDb = headroom === null ? null : roundDb(headroom)
  const offered = gainDb !== null && gainDb >= MIN_HEADROOM_DB
  const applied = offered && value.mode === 'peak' && roundDb(value.peakDb) === SUGGESTED_PEAK_DB
  const widest = { peak: db(-WIDEST_DB), gain: db(WIDEST_DB) }
  return (
    <div data-testid="normalize-finding-row" className="relative grid text-xs tabular-nums">
      <div data-testid="normalize-finding-sizer" aria-hidden="true" className={`invisible ${ROW}`}>
        <span>{tr('normalize.finding.room', widest)}</span>
        <span className={ACTION}>
          <ActionWords gain={widest.gain} applied={false} />
        </span>
      </div>
      <div data-testid="normalize-finding-sizer" aria-hidden="true" className={`invisible ${ROW}`}>
        <span>{tr('normalize.finding.full', widest)}</span>
      </div>
      <div data-testid="normalize-finding" className={ROW}>
        {loudness && gainDb !== null && (
          <span className="min-w-0 text-fg-muted">
            {tr(offered ? 'normalize.finding.room' : 'normalize.finding.full', {
              peak: db(loudness.truePeakDb),
              gain: db(gainDb),
            })}
          </span>
        )}
        {offered && (
          // Only aria-disabled once applied: a native disabled would drop the focus that is
          // on it from the press that applied it.
          <button
            type="button"
            data-testid="normalize-suggest"
            aria-disabled={applied || undefined}
            onClick={applied ? undefined : onApply}
            className={`press ${ACTION} ${
              applied
                ? 'cursor-default text-fg-dim'
                : 'text-[var(--color-accent)] hover:bg-[var(--color-hover)]'
            }`}
          >
            <ActionWords gain={db(gainDb)} applied={applied} />
          </button>
        )}
      </div>
      <span role="status" className="sr-only">
        {applied && tr('normalize.finding.applied')}
      </span>
    </div>
  )
}
