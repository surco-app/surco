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
import { Fact, FactList } from './FactList'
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

// The frame the figures and their skeleton share. The list holds room for its eight rows, the
// seven figures and the words of a peak over 0, so neither the measurement landing, a silent
// track nor the next one moves what is under it. The subhead has its caption on one line
// from 15rem, where the widest of the 8 languages starts to fit.
export const LOUDNESS_FRAME = {
  root: 'mt-3 @container',
  head: 'mb-1 flex h-9 flex-wrap content-start items-center gap-x-1 @[15rem]:h-5',
  figures: 'min-h-74 @[30rem]:min-h-37',
}
// The same at the foot of the whole window: one row, with room for the words of a peak over 0.
export const LOUDNESS_ROW = {
  root: '',
  head: 'mb-1 flex h-5 items-center gap-x-1',
  figures: 'min-h-14',
}

interface Props {
  // Null when the track could not be measured.
  loudness: LoudnessResult | null
  // What the estimates are worked out from, null while it is not known.
  levels: ConversionLevels | null
  normalize: NormalizeConfig
  onShowHelp: () => void
  handoff?: ReturnType<typeof useSkeletonHandoff>
  // One beside the other, at the foot of the whole window.
  row?: boolean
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

// The EBU R128 figures, volume and true peak first, in the same rows as Properties. The
// astats-derived checks each appear only when measured (null = mono, a dead channel, or an
// unparseable reading), so an immeasurable one drops out rather than showing "−∞ dB" /
// "NaN%".
export function LoudnessReadout({
  loudness: loud,
  levels,
  normalize,
  onShowHelp,
  handoff,
  row = false,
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
  // A figure that stays is its own estimate: the row repeats it after the arrow.
  const kept = (value: string): string | null => (predicted && !predicted.limited ? value : null)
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
  const figures = [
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
    ...(loud
      ? [
          figure(
            'range',
            tr('editor.loudnessRangeLabel'),
            [db(loud.lra), 'LU'],
            gradeLra(loud.lra),
            tr('editor.loudnessRangeHint'),
            kept(db(loud.lra)),
          ),
          loud.crestDb !== null &&
            figure(
              'crest',
              tr('editor.loudnessCrestLabel'),
              [db(loud.crestDb), 'dB'],
              gradeCrest(loud.crestDb),
              tr('editor.loudnessCrestHint'),
              kept(db(loud.crestDb)),
            ),
          loud.channelBalanceDb !== null &&
            figure(
              'balance',
              tr('editor.loudnessBalanceLabel'),
              [db(loud.channelBalanceDb), 'dB'],
              gradeBalance(loud.channelBalanceDb),
              tr('editor.loudnessBalanceHint'),
              perChannel ? null : kept(db(loud.channelBalanceDb)),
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
        ]
      : []),
  ].filter((f) => f !== false)
  const peakOver = loud && !silent && peak !== null && gradeTruePeak(peak) === 'bad'
  const frame = row ? LOUDNESS_ROW : LOUDNESS_FRAME
  const odd = figures.length % 2 === 1
  return (
    <div data-testid="loudness-readout" className={frame.root} {...handoff}>
      <div data-testid="loudness-head" className={frame.head}>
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
      <FactList testid="loudness-figures" className={frame.figures} row={row}>
        {figures.map((f, i) => (
          <Fact
            key={f.id}
            testid={f.testid}
            grade={f.grade ?? undefined}
            hint={f.hint}
            wide={odd && i === figures.length - 1}
            wraps={f.id === 'peak' && Boolean(peakOver)}
            label={
              <>
                {f.label}
                {/* After the label, so a mark that comes with the next track does not push it. */}
                {f.grade && f.grade !== 'good' && (
                  <span
                    aria-hidden="true"
                    data-testid={`loudness-grade-mark-${f.id}`}
                    data-shape={GRADE_MARK[f.grade].shape}
                    className={`shrink-0 ${GRADE_MARK[f.grade].className}`}
                  />
                )}
              </>
            }
          >
            {f.value}
            {f.unit && <span className="text-xs font-normal text-fg-dim"> {f.unit}</span>}
            {f.grade && <span className="sr-only">{tr(GRADE_NAME[f.grade])}</span>}
            {/* The pending conversion's figure, read the same on every row: now, an arrow,
                after. One the conversion leaves where it is repeats itself, dim, where a lone
                "=" read as a sum left unfinished. Accent rather than grade-coloured: two colour
                verdicts in one row would compete with the mark. */}
            {f.estimate && (
              <span
                data-testid={`loudness-estimate-${f.id}`}
                data-unchanged={f.estimate === f.value || undefined}
                className={`ml-1.5 text-xs font-normal ${
                  f.estimate === f.value ? 'text-fg-faint' : 'text-[var(--color-accent)]'
                }`}
              >
                {`→ ${f.estimate}`}
              </span>
            )}
            {/* Under the figure it speaks of, so the peak is named once. */}
            {f.id === 'peak' && peakOver && (
              <span
                data-testid="loudness-peak-note"
                className="block text-label leading-4 font-normal text-danger"
              >
                {tr('editor.loudnessPeakOver')}
              </span>
            )}
          </Fact>
        ))}
        {!loud && <Fact testid="loudness-failed" wide wraps label={tr('editor.loudnessFailed')} />}
      </FactList>
    </div>
  )
}
