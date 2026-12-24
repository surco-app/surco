import { Info } from 'lucide-react'
import type React from 'react'
import { useTranslation } from 'react-i18next'
import type { LoudnessResult, NormalizeConfig } from '../../../shared/types'
import type { useSkeletonHandoff } from '../hooks/useSkeletonHandoff'
import {
  type ConversionLevels,
  formatDb,
  formatPercent,
  type Grade,
  gradeBalance,
  gradeCrest,
  gradeDcOffset,
  gradeLra,
  gradeLufs,
  gradeNoiseFloor,
  gradeTruePeak,
  hasNoSignal,
  predictNormalized,
} from '../lib/quality'
import { SectionSubhead } from './SectionSubhead'
import { Tooltip } from './Tooltip'

// Per-grade mark, reusing the good/warn/danger tokens (Tokyo Night). Beside a figure only
// warn and bad draw theirs, so the eye lands on what needs a look; the faint round one is
// for the facts under the spectrogram, where it separates one fact from the next. The
// figure itself stays in the normal ink: the verdict is told once, by the mark. Colour is
// never the only carrier: each grade also has its own shape (round, a warning triangle, a
// square), so the verdict survives colour blindness, and its name rides along in text for
// screen readers.
export const GRADE_MARK: Record<Grade, { shape: string; className: string }> = {
  good: { shape: 'circle', className: 'h-1.5 w-1.5 rounded-full bg-fg-faint/50' },
  warn: {
    shape: 'triangle',
    className: 'h-2 w-2 bg-warn [clip-path:polygon(50%_0,100%_100%,0_100%)]',
  },
  bad: { shape: 'square', className: 'h-1.5 w-1.5 rounded-[1px] bg-danger' },
}
export const GRADE_NAME: Record<Grade, string> = {
  good: 'editor.loudnessGradeGood',
  warn: 'editor.loudnessGradeWarn',
  bad: 'editor.loudnessGradeBad',
}

// The frame the figures and their skeleton share. At any one width every line has a fixed
// height, so neither the measurement landing, a silent track, nor a normalization option
// moves what is under it. The editor's content goes from about 206 px to over 548, and each
// step is where the widest text of the 8 languages starts to fit: the subhead with its
// caption on one line at 15rem, two big figures with their estimates at 20rem (the peak's
// words take two lines until 24.5rem), and two and three small figures at 18rem and 27rem.
export const LOUDNESS_FRAME = {
  root: 'mt-3 @container',
  head: 'mb-1.5 flex h-9 flex-wrap content-start items-center gap-x-1 @[15rem]:h-5',
  main: 'grid grid-cols-1 gap-x-6 gap-y-1 @[20rem]:grid-cols-2',
  label: 'flex h-4 items-center gap-1.5',
  figure: 'flex h-7 gap-2',
  note: 'h-4 @[20rem]:h-8 @[24.5rem]:h-4',
  rest: 'mt-2 grid grid-cols-1 grid-rows-[repeat(5,2rem)] gap-x-4 gap-y-2 compact:gap-y-1 @[18rem]:grid-cols-2 @[18rem]:grid-rows-[repeat(3,2rem)] @[27rem]:grid-cols-3 @[27rem]:grid-rows-[repeat(2,2rem)]',
  value: 'flex h-4 gap-1.5',
}

interface Props {
  // Null when the track could not be measured.
  loudness: LoudnessResult | null
  // What the estimates are worked out from, null while it is not known.
  levels: ConversionLevels | null
  normalize: NormalizeConfig
  onShowHelp: () => void
  handoff?: ReturnType<typeof useSkeletonHandoff>
}

interface Figure {
  id: string
  testid: string
  label: string
  value: string
  unit: string
  // Null for a figure that was not measured, which has no verdict.
  grade: Grade | null
  hint: string
  estimate: string | null
}

// The EBU R128 figures: volume and true peak large, the rest small under them. The
// astats-derived checks each appear only when measured (null = mono, a dead channel, or an
// unparseable reading), so an immeasurable one drops out rather than showing "−∞ dB" /
// "NaN%".
export function LoudnessReadout({
  loudness: loud,
  levels,
  normalize,
  onShowHelp,
  handoff,
}: Props): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  // Nothing plays in a silent track: its -70 LUFS and its 0 LU are no fault of a master.
  const silent = hasNoSignal(loud)
  const figure = (
    id: string,
    label: string,
    [value, unit]: [string, string],
    grade: Grade | null,
    hint: string,
    estimate: string | null = null,
    testid = `loudness-pill-${id}`,
  ): Figure => ({
    id,
    testid,
    label,
    value,
    unit,
    grade: silent ? null : grade,
    hint,
    estimate,
  })
  // Where the conversion will land, from the figures already measured — the same
  // prediction the Normalize section draws under its preview wave, so the two readings
  // of the same pending conversion cannot disagree. Null while normalization is off.
  const predicted = predictNormalized(normalize, levels)
  // A constant gain moves every sample alike: it cannot change the spread between the
  // loud and quiet parts (range), the peak-to-RMS distance (dynamics), or the difference
  // between two channels scaled by the same factor (balance). Surco has no compressor to
  // change them either — the help copy already says "not fixable here". A user asked for
  // an estimate on every row; the honest one here is that these do not move, and saying
  // so is worth more than the blank the alternative leaves.
  const unchanged = predicted ? tr('editor.loudnessEstimateSame') : null
  // ...except when peak mode sizes a separate gain per channel, which is exactly what the
  // "normalize channels independently" box asks for. Two different factors DO move the
  // distance between the channels — measured in the field going 0.8 dB → 0.3 dB while this
  // row still read "no change". How far it moves depends on each channel's own peak, which
  // the single-figure measurement here cannot know, so the row drops out rather than
  // printing a claim the converted file contradicts.
  // The limiter is no constant gain either: it pulls the loud passages down while the quiet
  // ones take the full gain, which moves the range, the dynamics and a balance that differs
  // between loud and quiet passages by amounts the figures here cannot size.
  const perChannel = normalize.mode === 'peak' && normalize.peakPerChannel === true
  const limitedEstimate = predicted?.limited ? null : unchanged
  const balanceEstimate = perChannel ? null : limitedEstimate
  const dcEstimate = (dc: number): string | null => {
    if (!predicted) return null
    if (normalize.removeDcOffset) return formatPercent(0, i18n.language)
    if (predicted.gainDb === null || perChannel) return null
    return formatPercent(dc * 10 ** (predicted.gainDb / 20), i18n.language)
  }
  // A silent track reads -Infinity, which the JSON of the disk cache turns into null: read
  // back as null, its peak would be graded as if it were 0.
  const lufs = loud && (loud.integratedLufs ?? -Infinity)
  const peak = loud && (loud.truePeakDb ?? -Infinity)
  const db = (value: number | null): string =>
    value === null ? '–' : formatDb(value, i18n.language)
  const main = [
    figure(
      'lufs',
      tr('editor.loudnessIntegratedLabel'),
      [db(lufs), 'LUFS'],
      lufs === null ? null : gradeLufs(lufs),
      tr('editor.loudnessLufsHint'),
      // No unit on the estimates: it sits beside the measured figure that already carries
      // one, and repeating it pushed the longest label ("Loudness") into an ellipsis.
      predicted ? formatDb(predicted.lufs, i18n.language) : null,
    ),
    figure(
      'peak',
      tr('editor.loudnessPeakLabel'),
      [db(peak), 'dBTP'],
      peak === null ? null : gradeTruePeak(peak),
      tr('editor.loudnessPeakHint'),
      predicted ? formatDb(predicted.truePeakDb, i18n.language) : null,
    ),
  ]
  const rest = loud
    ? [
        figure(
          'range',
          tr('editor.loudnessRangeLabel'),
          [db(loud.lra), 'LU'],
          gradeLra(loud.lra),
          tr('editor.loudnessRangeHint'),
          limitedEstimate,
        ),
        loud.crestDb !== null &&
          figure(
            'crest',
            tr('editor.loudnessCrestLabel'),
            [db(loud.crestDb), 'dB'],
            gradeCrest(loud.crestDb),
            tr('editor.loudnessCrestHint'),
            limitedEstimate,
          ),
        loud.channelBalanceDb !== null &&
          figure(
            'balance',
            tr('editor.loudnessBalanceLabel'),
            [db(loud.channelBalanceDb), 'dB'],
            gradeBalance(loud.channelBalanceDb),
            tr('editor.loudnessBalanceHint'),
            balanceEstimate,
          ),
        loud.channelBalanceDb === null &&
          loud.silentChannel != null &&
          figure(
            'silent-channel',
            tr('editor.loudnessBalanceLabel'),
            [
              tr(
                loud.silentChannel === 'left'
                  ? 'editor.loudnessSilentLeft'
                  : 'editor.loudnessSilentRight',
              ),
              '',
            ],
            'bad',
            tr('editor.loudnessBalanceHint'),
            null,
            'loudness-silent-channel',
          ),
        loud.dcOffset !== null &&
          figure(
            'dc',
            tr('editor.loudnessDcLabel'),
            [formatPercent(loud.dcOffset, i18n.language), ''],
            gradeDcOffset(loud.dcOffset),
            tr('editor.loudnessDcHint'),
            dcEstimate(loud.dcOffset),
          ),
        loud.noiseFloorDb !== null &&
          figure(
            'noise',
            tr('editor.loudnessNoiseLabel'),
            [db(loud.noiseFloorDb), 'dB'],
            gradeNoiseFloor(loud.noiseFloorDb),
            tr('editor.loudnessNoiseHint'),
            // The floor rides the gain, so it only has an estimate while the gain IS one
            // constant. Under the limiter the loud passages are held back while the quiet
            // ones still take the full gain, and no single shift describes the floor.
            predicted?.gainDb != null
              ? formatDb(loud.noiseFloorDb + predicted.gainDb, i18n.language)
              : null,
          ),
      ].filter((f) => f !== false)
    : []
  const draw = (f: Figure, big: boolean): React.JSX.Element => (
    <div
      key={f.id}
      data-testid={f.testid}
      data-grade={f.grade ?? undefined}
      className="group relative whitespace-nowrap"
    >
      <div className={`${LOUDNESS_FRAME.label} text-label text-fg-dim`}>
        <span>{f.label}</span>
        {/* After the label, so a mark that comes with the next track does not push it. */}
        {f.grade && f.grade !== 'good' && (
          <span
            aria-hidden="true"
            data-testid={`loudness-grade-mark-${f.id}`}
            data-shape={GRADE_MARK[f.grade].shape}
            className={`shrink-0 ${GRADE_MARK[f.grade].className}`}
          />
        )}
      </div>
      <div
        className={`${big ? LOUDNESS_FRAME.figure : LOUDNESS_FRAME.value} items-baseline tabular-nums`}
      >
        <span className={`font-medium text-fg ${big ? 'text-xl' : 'text-xs'}`}>
          {f.value}
          {f.unit && (
            <span className={big ? 'text-xs font-normal text-fg-dim' : ''}> {f.unit}</span>
          )}
        </span>
        {f.grade && <span className="sr-only">{tr(GRADE_NAME[f.grade])}</span>}
        {/* The pending conversion's figure: an arrow marks only what the conversion moves,
            and the figures a constant gain cannot move say "=" instead of a shifted number
            the converted file would contradict. Accent rather than grade-coloured: two
            colour verdicts in one cell would compete with the mark. */}
        {f.estimate && (
          <span
            data-testid={`loudness-estimate-${f.id}`}
            className={`${big ? 'text-sm' : 'text-xs'} ${
              f.estimate === unchanged ? 'text-fg-faint' : 'text-[var(--color-accent)]'
            }`}
          >
            {f.estimate === unchanged ? f.estimate : `→ ${f.estimate}`}
          </span>
        )}
      </div>
      {f.id === 'peak' && (
        <div data-testid="loudness-peak-note-line" className={LOUDNESS_FRAME.note}>
          {f.grade === 'bad' && (
            <p
              data-testid="loudness-peak-note"
              className="whitespace-normal text-label leading-4 text-danger"
            >
              {tr('editor.loudnessPeakOver')}
            </p>
          )}
        </div>
      )}
      <Tooltip label={f.hint} />
    </div>
  )
  return (
    <div data-testid="loudness-readout" className={LOUDNESS_FRAME.root} {...handoff}>
      <div data-testid="loudness-head" className={LOUDNESS_FRAME.head}>
        <SectionSubhead>{tr('editor.loudnessGroupLoudness')}</SectionSubhead>
        <button
          type="button"
          data-testid="loudness-help-toggle"
          aria-label={tr('editor.loudnessHelpTitle')}
          onClick={onShowHelp}
          className="press group relative flex h-5 w-5 items-center justify-center rounded-full text-fg-dim after:absolute after:-inset-0.5 after:content-[''] hover:bg-[var(--color-hover)] hover:text-fg"
        >
          <Info className="h-3.5 w-3.5" aria-hidden="true" />
          <Tooltip label={tr('editor.loudnessHelpTitle')} align="start" />
        </button>
        {/* What the arrow beside each figure means, said where the eye starts. */}
        {predicted && (
          <span
            data-testid="loudness-after-header"
            className="ml-auto whitespace-nowrap text-label leading-4 text-fg-muted"
          >
            {tr('editor.loudnessAfterHeader')}
          </span>
        )}
      </div>
      <div data-testid="loudness-main" className={LOUDNESS_FRAME.main}>
        {main.map((f) => draw(f, true))}
      </div>
      <div data-testid="loudness-rest" className={LOUDNESS_FRAME.rest}>
        {loud ? (
          rest.map((f) => draw(f, false))
        ) : (
          <p
            data-testid="loudness-failed"
            className="col-span-full row-span-full text-xs text-fg-dim"
          >
            {tr('editor.loudnessFailed')}
          </p>
        )}
      </div>
    </div>
  )
}
