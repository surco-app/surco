import type React from 'react'
import { useTranslation } from 'react-i18next'
import type { NormalizeConfig } from '../../../shared/types'
import {
  formatDb,
  headroomDb,
  MIN_HEADROOM_DB,
  roundDb,
  SUGGESTED_PEAK_DB,
  WIDEST_DB,
} from '../lib/quality'
import { Tooltip } from './Tooltip'

interface Props {
  // Null while it is not known, or will not be the peak the conversion works from.
  samplePeakDb: number | null
  value: NormalizeConfig
  // Sets the peak target to SUGGESTED_PEAK_DB, with one gain for both channels.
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
export function NormalizeFinding({ samplePeakDb, value, onApply }: Props): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const db = (n: number): string => formatDb(n, i18n.language)
  const headroom = headroomDb(samplePeakDb)
  // Decided on the rounded figure, the one on screen: on the raw one two tracks with the
  // same room could be told different things.
  const gainDb = headroom === null ? null : roundDb(headroom)
  const offered = gainDb !== null && gainDb >= MIN_HEADROOM_DB
  // Whether the channels go together or not, the loudest one ends at the target.
  const applied = offered && value.mode === 'peak' && roundDb(value.peakDb) === SUGGESTED_PEAK_DB
  const widest = db(WIDEST_DB)
  // Where the figure comes from, for whoever asks what the suggestion is. The peak is worked
  // back from the gain on screen, so the three figures always add up.
  const why =
    gainDb === null
      ? ''
      : tr(offered ? 'normalize.finding.roomDetail' : 'normalize.finding.fullDetail', {
          peak: db(SUGGESTED_PEAK_DB - gainDb),
          gain: db(gainDb),
          target: db(SUGGESTED_PEAK_DB),
          min: db(MIN_HEADROOM_DB),
        })
  return (
    <div data-testid="normalize-finding-row" className="relative grid text-xs tabular-nums">
      <div data-testid="normalize-finding-sizer" aria-hidden="true" className={`invisible ${ROW}`}>
        <span>{tr('normalize.finding.room', { gain: widest })}</span>
        <span className={ACTION}>
          <ActionWords gain={widest} applied={false} />
        </span>
      </div>
      <div data-testid="normalize-finding-sizer" aria-hidden="true" className={`invisible ${ROW}`}>
        <span>{tr('normalize.finding.full')}</span>
      </div>
      <div data-testid="normalize-finding" className={ROW}>
        {gainDb !== null && (
          // With nothing to press, the sentence is the stop the keyboard reads the reason from.
          <span className="relative min-w-0 text-fg-muted" tabIndex={offered ? undefined : 0}>
            {offered
              ? tr('normalize.finding.room', { gain: db(gainDb) })
              : tr('normalize.finding.full')}
            <Tooltip label={why} />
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
            className={`press relative ${ACTION} ${
              applied
                ? 'cursor-default text-fg-dim'
                : 'text-[var(--color-accent)] hover:bg-[var(--color-hover)]'
            }`}
          >
            <ActionWords gain={db(gainDb)} applied={applied} />
            <Tooltip label={why} />
          </button>
        )}
      </div>
      <span role="status" className="sr-only">
        {applied && tr('normalize.finding.applied')}
      </span>
    </div>
  )
}
