import type React from 'react'
import { useTranslation } from 'react-i18next'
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
  // Null while there is nothing to say: not measured yet, not the peak the conversion works
  // from, or an option already picked.
  samplePeakDb: number | null
  // Sets the peak target to SUGGESTED_PEAK_DB, with one gain for both channels.
  onApply: () => void
}

const ROW = 'col-start-1 row-start-1 flex items-baseline gap-x-2'
// Its padding is taken back so the sentence sits where the outcome's does.
const ACTION = '-my-1 shrink-0 whitespace-nowrap rounded-md px-2 py-1'

// What the measured peaks leave to raise, and the one press that takes it. It shares its cell
// with the outcome and holds the room of its longest text from the start, so the measurement
// landing moves nothing under it.
export function NormalizeFinding({ samplePeakDb, onApply }: Props): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const db = (n: number): string => formatDb(n, i18n.language)
  const headroom = headroomDb(samplePeakDb)
  // Decided on the rounded figure, the one on screen: on the raw one two tracks with the
  // same room could be told different things.
  const gainDb = headroom === null ? null : roundDb(headroom)
  const offered = gainDb !== null && gainDb >= MIN_HEADROOM_DB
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
    <>
      <div data-testid="normalize-finding-sizer" aria-hidden="true" className={`invisible ${ROW}`}>
        <span>{tr('normalize.finding.room', { gain: widest })}</span>
        <span className={ACTION}>{tr('normalize.finding.apply', { gain: widest })}</span>
      </div>
      <div data-testid="normalize-finding-sizer" aria-hidden="true" className={`invisible ${ROW}`}>
        <span>{tr('normalize.finding.full')}</span>
      </div>
      <div data-testid="normalize-finding" className={ROW}>
        {gainDb !== null && (
          // With nothing to press, the sentence is the stop the keyboard reads the reason from.
          <span className="relative min-w-0" tabIndex={offered ? undefined : 0}>
            {offered
              ? tr('normalize.finding.room', { gain: db(gainDb) })
              : tr('normalize.finding.full')}
            <Tooltip label={why} />
          </span>
        )}
        {offered && (
          <button
            type="button"
            data-testid="normalize-suggest"
            onClick={onApply}
            className={`press relative ${ACTION} text-[var(--color-accent)] hover:bg-[var(--color-hover)]`}
          >
            {tr('normalize.finding.apply', { gain: db(gainDb) })}
            <Tooltip label={why} />
          </button>
        )}
      </div>
    </>
  )
}
