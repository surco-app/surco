import { CircleAlert, ImageDown, TriangleAlert } from 'lucide-react'
import type React from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CODEC_WALL_FINE_STEP_DB } from '../../../shared/spectrum'
import type { NormalizeConfig, OutputSampleRate } from '../../../shared/types'
import { useConversionLevels } from '../hooks/useConversionLevels'
import { useDiskCacheSeed } from '../hooks/useDiskCacheSeed'
import { useMaximizedSection } from '../hooks/useEditorSections'
import { useFailureHere } from '../hooks/useFailureHere'
import { useSkeletonHandoff } from '../hooks/useSkeletonHandoff'
import { useSpectrogram } from '../hooks/useSpectrogram'
import { useTrackLoudness } from '../hooks/useTrackLoudness'
import { lineDuration } from '../lib/actionLine'
import { cleanIpcError, errorKeyOf } from '../lib/ipcError'
import {
  awaitsSignal,
  cutoffLabel,
  formatKHz,
  formatSampleRate,
  GOOD_CUTOFF_HZ,
  gradedExt,
  gradeTruePeak,
  hasNoSignal,
  isLossyContainer,
  isTranscode,
  qualityVerdict,
  readableSpectrum,
  type Verdict,
} from '../lib/quality'
import { renderQualityReport } from '../lib/qualityReport'
import type { TrackItem } from '../types'
import { GRADE_MARK, LoudnessReadout } from './LoudnessReadout'
import { LoudnessSkeleton } from './LoudnessSkeleton'
import { MaximizedSection } from './MaximizedSection'
import { SectionBody } from './SectionBody'
import { SectionHeader } from './SectionHeader'
import { SectionPill } from './SectionPill'
import { SECTION_ROOT } from './SectionStrip'
import { Spectrogram } from './Spectrogram'
import { SpectrumLoading } from './SpectrumLoading'
import { Tooltip } from './Tooltip'

// The verdict pill's tone through the shared SectionPill grammar: good is the one place
// green means "clean", warn asks for a look, danger rejects. Red is kept for what is
// measured and serious (a bad cut, and the transcode below); a detector's suspicion is
// amber. (Status facts like library membership stay neutral, so these colours never have
// to compete with a plain fact.)
const qualityBadge: Record<Verdict, { tone: 'good' | 'warn' | 'danger'; label: string }> = {
  good: { tone: 'good', label: 'editor.qualityGood' },
  warn: { tone: 'warn', label: 'editor.qualitySuspect' },
  bad: { tone: 'danger', label: 'editor.qualityBad' },
  // The spectrogram looks full, so the badge names the suspected manipulation rather than
  // calling it dull.
  processed: { tone: 'warn', label: 'editor.qualityProcessed' },
}

// The caption under the spectrogram is where the verdict gets justified: each band
// explains what its cutoff means, so a red badge never stands alone.
const qualityCaption: Record<Verdict, string> = {
  good: 'editor.qualityCaptionGood',
  warn: 'editor.qualityCaptionWarn',
  bad: 'editor.qualityCaptionBad',
  processed: 'editor.qualityCaptionProcessed',
}

type FactTone = 'good' | 'warn' | 'danger' | 'neutral'

// The facts line shares the loudness figures' marks for what needs a look, so the whole
// section speaks one visual language: a suspicion is the amber triangle, a proven problem the
// red square. The quiet dot is its own, for a reassurance or a plain fact.
const FACT_MARK = {
  good: GRADE_MARK.good,
  neutral: GRADE_MARK.good,
  warn: GRADE_MARK.warn,
  danger: GRADE_MARK.bad,
} as const

// The short words for each verdict sentence, whether it came with measured evidence or
// is a cached analysis's older caption. Two sentences for one finding share their words.
const CODEC_FACT: Record<string, { label: string; tone: FactTone }> = {
  'editor.qualityEvidenceGood': { label: 'editor.qualityFactNoCut', tone: 'good' },
  'editor.qualityCaptionGenuine': { label: 'editor.qualityFactNoCut', tone: 'good' },
  'editor.qualityEvidenceTranscode': { label: 'editor.qualityFactCut', tone: 'danger' },
  'editor.qualityCaptionTranscode': { label: 'editor.qualityFactCut', tone: 'danger' },
  'editor.qualityCaptionBad': { label: 'editor.qualityFactCut', tone: 'danger' },
  'editor.qualityEvidenceLossy': { label: 'editor.qualityFactCut', tone: 'neutral' },
  'editor.qualityCaptionLossy': { label: 'editor.qualityFactCut', tone: 'neutral' },
  'editor.qualityEvidenceTeeth': { label: 'editor.qualityFactRegenerated', tone: 'warn' },
  'editor.qualityEvidenceHump': { label: 'editor.qualityFactRegenerated', tone: 'warn' },
  'editor.qualityCaptionProcessed': { label: 'editor.qualityFactRegenerated', tone: 'warn' },
  'editor.qualityEvidenceShelf': { label: 'editor.qualityFactShelf', tone: 'neutral' },
  'editor.qualityCaptionWarn': { label: 'editor.qualityFactShort', tone: 'warn' },
}

const RESOLUTION_FACT = {
  'editor.qualityUpsampled': { label: 'editor.qualityFactUpsampled', tone: 'warn' },
  'editor.qualityHiRes': { label: 'editor.qualityFactHiRes', tone: 'good' },
  'editor.qualityResolutionUnknown': {
    label: 'editor.qualityFactResolutionUnknown',
    tone: 'neutral',
  },
} as const

const RESOLUTION_TESTID = {
  'editor.qualityUpsampled': 'quality-upsampled',
  'editor.qualityHiRes': 'quality-hires',
  'editor.qualityResolutionUnknown': 'quality-resolution-unknown',
} as const

interface Props {
  item: TrackItem
  showSpectrum: boolean
  showLoudness: boolean
  // The pending conversion's settings, so the loudness table can show where each figure
  // will land. Owned by the Normalize section; read here because the figures it predicts
  // are the ones this table measures.
  normalize: NormalizeConfig
  open: boolean
  onToggle: () => void
  onShowLoudnessHelp: () => void
  showHints?: boolean
  // The output sample-rate policy, read so the 'corrected' mode can announce on
  // the verdict itself what the next conversion will do to THIS file.
  outputSampleRate?: OutputSampleRate
}

// The audio-quality section: spectrogram with its lossless-cutoff verdict, and the
// EBU R128 loudness pills. Owns both probes — the hover prefetch and the "analyze
// all" sweep warm the same cache keys, so an already-warmed track shows instantly.
// The editor only mounts this in single-track mode.
export function QualitySection({
  item,
  showSpectrum,
  showLoudness,
  normalize,
  open,
  onToggle,
  onShowLoudnessHelp,
  showHints = true,
  outputSampleRate = 'source',
}: Props): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const { failure, say: sayFailure, clear: clearFailure } = useFailureHere()
  // The figures alone have nothing to grow, so they keep the layout of the column.
  const full = useMaximizedSection().maximized === 'quality' && open && showSpectrum
  // Gated on the feature setting AND the section being open: folding Quality away stops
  // the (heavy) decode until the user reopens it. A failed analysis surfaces as analyzeError.
  useDiskCacheSeed('spectrogram', item.inputPath, showSpectrum && open)
  const spectrumQuery = useSpectrogram(item.inputPath, showSpectrum && open)
  const measured = spectrumQuery.data
  const analyzeFailed = spectrumQuery.isError
  // Show the scanning frame the instant the section opens, not only once the query reports
  // fetching: for the first tick after open the query hasn't started, so `isFetching` is
  // false and the body rendered nothing — an open chevron over an empty gap. Open with no
  // result and no error means it's still analyzing.
  const analyzing = open && showSpectrum && !measured && !analyzeFailed
  // The raw ffmpeg failure (with its temp paths and full command) is no help to a
  // user and is already logged in the main process; keep it only as a hover title
  // so the inline state can be a friendly icon + message instead of a red wall.
  const analyzeErrorDetail = spectrumQuery.error instanceof Error ? spectrumQuery.error.message : ''
  // "Could not analyse the audio" blames the music for what is usually a stale path:
  // the file was moved or renamed and is simply not there. The main process stamps
  // that case with a key, so name the real cause when it is the one that happened.
  const analyzeErrorKey =
    spectrumQuery.error instanceof Error
      ? errorKeyOf(cleanIpcError(spectrumQuery.error.message))
      : null
  // A spectrum that may be of nothing at all needs the loudness to say so, shown or not.
  const blank = !!measured && awaitsSignal(measured)
  const wantsLoudness = open && (showLoudness || (showSpectrum && blank))
  useDiskCacheSeed('loudness', item.inputPath, wantsLoudness)
  const loudnessQuery = useTrackLoudness(item.inputPath, wantsLoudness)
  const loudness = loudnessQuery.data
  const silent = hasNoSignal(loudness)
  // Until that answer lands there is no verdict, so "Good quality" is never said and taken back.
  // One that failed leaves the spectrum as unreadable as a failed cutoff.
  const undecided = blank && loudness === undefined && !loudnessQuery.isError
  const spectrum = measured && readableSpectrum(measured, loudness)
  // The samples cost a decode of the whole file, and only a peak target or a trim needs them.
  const levels = useConversionLevels(
    item.inputPath,
    loudness,
    showLoudness &&
      open &&
      (normalize.mode === 'peak' || (normalize.mode === 'loudness' && !!item.trim)),
    item.trim,
    item.duration,
  )
  const spectrumHandoff = useSkeletonHandoff(
    analyzing,
    open && showSpectrum && !analyzing && !analyzeFailed,
  )
  const loudnessHandoff = useSkeletonHandoff(
    showLoudness && open && loudness === undefined,
    showLoudness && open && !!loudness,
  )
  // The container decides which scale the cutoff is read on, so it is resolved before the
  // verdict: lossy files are exempt (their lowpass is the format), lossless ones are graded.
  const ext = gradedExt(item.inputPath, spectrum?.codec)
  // Resolve the verdict once and reuse it for the badge and the caption.
  const verdict =
    spectrum && spectrum.cutoffHz !== null
      ? qualityVerdict(
          spectrum.cutoffHz,
          spectrum.sampleRateHz,
          spectrum.processed,
          spectrum.hasKnee,
          ext,
        )
      : null
  // A lossless container (.flac/.wav/.aiff) hiding a lossy source: a real codec knee can't
  // occur in genuine lossless, so it's the most damning verdict for a DJ. It outranks the
  // plain "Bad quality" badge/caption — the file lies about its format, which is the headline.
  const transcoded =
    spectrum?.cutoffHz != null &&
    isTranscode(ext, spectrum.cutoffHz, spectrum.hasKnee, spectrum.processed)
  // A lossy file always grades good, so the caption is the only place its ceiling gets
  // reported: silently passing a 128 kbps encode would hide the one fact the user might
  // act on. It states where the encoder cut without calling the file a fake.
  const lossyCut =
    isLossyContainer(ext) &&
    !spectrum?.processed &&
    spectrum?.hasKnee === true &&
    spectrum.cutoffHz !== null &&
    spectrum.cutoffHz < GOOD_CUTOFF_HZ
  const captionKey =
    verdict && spectrum
      ? transcoded
        ? 'editor.qualityCaptionTranscode'
        : lossyCut
          ? 'editor.qualityCaptionLossy'
          : // A knee-free taper graded good but stopping short of the full-quality line is a
            // genuine, gently rolled-off (dark) master, not a lossy cut — its own caption, so
            // "Good quality" doesn't sit over the "reaches the ~20 kHz line" text that a
            // sub-20k extent contradicts.
            spectrum.hasKnee === false &&
              !spectrum.processed &&
              spectrum.cutoffHz !== null &&
              spectrum.cutoffHz < GOOD_CUTOFF_HZ
            ? 'editor.qualityCaptionGenuine'
            : qualityCaption[verdict]
      : null
  // The same verdict, argued with the numbers the detectors decided on. Each
  // processed branch carries its own signature, and the good line cites the measured
  // fine step. A cached analysis without the fields falls back to the un-numbered
  // captions below.
  const evidence = (() => {
    if (!spectrum || spectrum.cutoffHz === null) return null
    const cutoff = formatKHz(spectrum.cutoffHz, i18n.language)
    if (
      spectrum.teethCount !== undefined &&
      spectrum.teethFromHz !== undefined &&
      spectrum.teethToHz !== undefined
    )
      return {
        key: 'editor.qualityEvidenceTeeth',
        tone: 'warn' as const,
        params: {
          teeth: spectrum.teethCount,
          from: formatKHz(spectrum.teethFromHz, i18n.language),
          to: formatKHz(spectrum.teethToHz, i18n.language),
        },
      }
    if (spectrum.humpPeakHz !== undefined)
      return {
        key: 'editor.qualityEvidenceHump',
        tone: 'warn' as const,
        params: { cutoff, peak: formatKHz(spectrum.humpPeakHz, i18n.language) },
      }
    if (spectrum.flatShelf)
      return {
        key: 'editor.qualityEvidenceShelf',
        tone: 'neutral' as const,
        params: {},
      }
    if (spectrum.fineStepDb === undefined) return null
    const drop = Math.round(spectrum.fineStepDb)
    if (transcoded)
      return {
        key: 'editor.qualityEvidenceTranscode',
        tone: 'danger' as const,
        params: { cutoff },
      }
    if (lossyCut)
      return {
        key: 'editor.qualityEvidenceLossy',
        tone: 'neutral' as const,
        params: { cutoff },
      }
    // A knee at or past the good line still reads good but its step is a wall,
    // so the no-cut claim would lie; only a knee-free spectrum whose steepest step
    // stays under the codec-wall size gets the line.
    if (
      spectrum.hasKnee !== true &&
      drop < CODEC_WALL_FINE_STEP_DB &&
      captionKey === 'editor.qualityCaptionGood'
    )
      return {
        key: 'editor.qualityEvidenceGood',
        tone: 'good' as const,
        params: { drop },
      }
    return null
  })()
  // The good line is reassurance, not a finding, so on screen it waits for hints; the
  // shared report always carries it as the verdict's proof.
  const shownEvidence = evidence && (showHints || evidence.tone !== 'good') ? evidence : null
  const caption = evidence
    ? tr(evidence.key, evidence.params)
    : spectrum?.cutoffHz != null && captionKey && captionKey !== 'editor.qualityCaptionGood'
      ? tr(captionKey, { cutoff: formatKHz(spectrum.cutoffHz, i18n.language) })
      : null
  const resolutionKey: keyof typeof RESOLUTION_TESTID | null = !spectrum
    ? null
    : spectrum.upsampled || spectrum.resolution === 'upsampled'
      ? 'editor.qualityUpsampled'
      : spectrum.resolution === 'hires'
        ? 'editor.qualityHiRes'
        : spectrum.resolution === 'unknown'
          ? 'editor.qualityResolutionUnknown'
          : null
  const resolutionText =
    resolutionKey && spectrum
      ? tr(resolutionKey, { rate: formatSampleRate(spectrum.sampleRateHz, i18n.language) })
      : null
  // One line of short facts under the spectrogram: codec, rate, depth. Each keeps the
  // sentence that proves it for its tooltip and for screen readers, and appears under the
  // same conditions the sentence did (findings always, reassurances with hints only).
  const codecKey = shownEvidence ? shownEvidence.key : !evidence && caption ? captionKey : null
  const codecFact = codecKey ? CODEC_FACT[codecKey] : undefined
  const cutoffText = spectrum?.cutoffHz != null ? formatKHz(spectrum.cutoffHz, i18n.language) : ''
  const facts: { testid: string; tone: FactTone; label: string; sentence: string }[] = []
  if (spectrum?.cutoffHz === null && !undecided)
    facts.push({
      testid: silent ? 'quality-silent' : 'quality-no-cutoff',
      tone: 'neutral',
      label: tr(silent ? 'editor.qualityFactSilent' : 'editor.qualityFactNoCutoff'),
      sentence: tr(silent ? 'editor.qualitySilent' : 'editor.qualityNoCutoff'),
    })
  if (codecFact && caption)
    facts.push({
      testid: shownEvidence ? 'quality-evidence' : 'quality-caption',
      tone: shownEvidence ? shownEvidence.tone : codecFact.tone,
      label: tr(codecFact.label, { cutoff: cutoffText }),
      sentence: caption,
    })
  if (resolutionKey && resolutionText && spectrum)
    facts.push({
      testid: RESOLUTION_TESTID[resolutionKey],
      tone: RESOLUTION_FACT[resolutionKey].tone,
      label: tr(RESOLUTION_FACT[resolutionKey].label, {
        rate: formatSampleRate(spectrum.sampleRateHz, i18n.language),
      }),
      sentence: resolutionText,
    })
  if (spectrum?.bitsUsage === 'padded16')
    facts.push({
      testid: 'quality-bits-padded',
      tone: 'neutral',
      label: tr('editor.qualityFactBitsPadded'),
      sentence: [
        tr('editor.qualityBitsPadded'),
        showHints && tr('editor.qualityBitsPaddedWhy'),
        showHints && tr('editor.qualityBitsPaddedNote'),
      ]
        .filter(Boolean)
        .join(' '),
    })
  else if (spectrum?.bitsUsage === 'full' && showHints)
    facts.push({
      testid: 'quality-bits-full',
      tone: 'good',
      label: tr('editor.qualityFactBitsFull'),
      sentence: tr('editor.qualityBitsFull', { pct: spectrum.bitsLowPct ?? 0 }),
    })
  else if (spectrum?.bitsUsage === 'unknown' && showHints)
    facts.push({
      testid: 'quality-bits-unknown',
      tone: 'neutral',
      label: tr('editor.qualityFactBitsUnknown'),
      sentence: tr('editor.qualityBitsUnknown'),
    })
  // The verdict speaks of the spectrum alone, so a good one beside a peak over 0 names it. It
  // waits for the peak, or the green would be said and taken back.
  const cleanSoFar = verdict === 'good' && !transcoded && !silent
  const awaitsPeak =
    open && cleanSoFar && showLoudness && loudness === undefined && !loudnessQuery.isError
  const highPeak =
    cleanSoFar &&
    showLoudness &&
    !!loudness &&
    gradeTruePeak(loudness.truePeakDb ?? -Infinity) === 'bad'
  const verdictLabel = silent
    ? tr('editor.qualityNoAudio')
    : verdict
      ? tr(transcoded ? 'editor.qualityTranscode' : qualityBadge[verdict].label)
      : null
  const badge = spectrum?.damaged
    ? { tone: 'danger' as const, testid: 'quality-damaged', label: tr('editor.qualityDamaged') }
    : verdictLabel && !awaitsPeak
      ? {
          tone: highPeak
            ? 'warn'
            : transcoded
              ? 'danger'
              : verdict
                ? qualityBadge[verdict].tone
                : ('neutral' as const),
          testid: 'quality-badge',
          label: highPeak ? tr('editor.qualityGoodPeakOver') : verdictLabel,
        }
      : null
  const bitsPill = spectrum?.bitsUsage === 'padded16' ? tr('editor.qualityBitsPill') : null
  // Composes the shareable PNG (the verdict's proof for a "is this file fake?" thread)
  // and hands it to the save dialog. Guarded against double-clicks while composing.
  const [savingReport, setSavingReport] = useState(false)
  const saveReport = async (): Promise<void> => {
    if (!spectrum || !verdictLabel || savingReport) return
    setSavingReport(true)
    clearFailure()
    try {
      const heading =
        [item.meta.artist, item.meta.title].filter(Boolean).join(' — ') || item.fileName
      const chip =
        spectrum.cutoffHz !== null
          ? cutoffLabel({ ...spectrum, cutoffHz: spectrum.cutoffHz }, i18n.language)
          : null
      const png = await renderQualityReport({
        spectrum,
        heading,
        facts: `${ext.toUpperCase()} · ${formatSampleRate(spectrum.sampleRateHz, i18n.language)}`,
        verdict: verdict === null ? 'silent' : transcoded ? 'bad' : verdict,
        verdictLabel,
        cutoffLabel: chip ? tr(chip.key, { cutoff: chip.cutoff }) : null,
        caption: silent ? tr('editor.qualitySilent') : (caption ?? ''),
        notes: [
          resolutionText,
          spectrum.bitsUsage === 'padded16' && tr('editor.qualityBitsPadded'),
        ].filter((note): note is string => typeof note === 'string'),
        footer: tr('editor.reportFooter'),
      })
      await window.api.exportQualityReport(png, `${item.fileName} — Surco`)
    } catch (err) {
      // Composition reads an image already on screen, so this is mostly a bug path — but it
      // also crosses IPC to write a file, which fails for ordinary reasons (permissions, a
      // full disk, a bad path). Either way the user pressed a button and watched the spinner
      // finish: staying silent leaves them staring at a folder with no report in it.
      console.error('quality report failed', err)
      sayFailure(tr('errors.qualityReport'))
    } finally {
      setSavingReport(false)
    }
  }
  // What a screen reader hears of the analysis: that it started, then the verdict with
  // the cutoff that decided it. The pill and the image say it only to the eye. The live
  // region is mounted from the first frame and only its text changes, because a region
  // that appears together with its message is not announced.
  const cutoffChip =
    spectrum?.cutoffHz != null
      ? cutoffLabel({ ...spectrum, cutoffHz: spectrum.cutoffHz }, i18n.language)
      : null
  const announcement = analyzing
    ? tr('editor.analyzing')
    : analyzeFailed
      ? tr(analyzeErrorKey ? `errors.${analyzeErrorKey}` : 'editor.analyzeError')
      : verdictLabel && !awaitsPeak
        ? [
            `${tr('editor.qualityTitle')}: ${highPeak ? tr('editor.qualityGoodPeakOver') : verdictLabel}`,
            cutoffChip && tr(cutoffChip.key, { cutoff: cutoffChip.cutoff }),
          ]
            .filter(Boolean)
            .join(', ')
        : ''
  // Drawn under the placeholder too, empty, and one line high whatever it holds, so the volume
  // under it stays put when the analysis lands. The first facts keep their words and the last
  // one gives way.
  const notes = (
    <>
      {/* Only when the verdict needs justifying: a full-band good file is already said twice
          (green badge, cutoff chip), so its caption would be the third telling of the same
          fact. The rate line stays beside a green "good" badge so it doesn't read as a clean
          bill of hi-res, and a file that declares a high rate always gets an answer:
          confirmed, denied, or an honest "couldn't tell". */}
      <div
        data-testid="quality-facts"
        className="flex min-h-4 gap-x-3.5 whitespace-nowrap text-xs text-fg-dim"
      >
        {facts.map((f) => (
          <span
            key={f.testid}
            data-testid={f.testid}
            data-tone={f.tone}
            className="relative inline-flex min-w-0 items-center gap-1.5 rounded last:shrink-[99]"
          >
            <span aria-hidden="true" className={`shrink-0 ${FACT_MARK[f.tone].className}`} />
            <span aria-hidden="true" data-testid="quality-fact-label" className="truncate">
              {f.label}
            </span>
            <span className="sr-only">{f.sentence}</span>
            <Tooltip label={f.sentence} />
          </span>
        ))}
      </div>
      {/* The corrected-rate plan: what the policy will do to THIS file, said before it
          happens and beside the verdict that decided it. One plain line, since it follows
          from that verdict and must not outweigh it, and hints-gated like the other plans. */}
      {showHints && outputSampleRate === 'corrected' && (
        <div data-testid="quality-plan-line" className="mt-2 min-h-4 text-xs text-fg-dim">
          {spectrum?.resolution === 'upsampled' && (
            <p data-testid="quality-convert-plan" className="truncate tabular-nums">
              {tr('editor.qualityConvertRate', {
                from: formatSampleRate(spectrum.sampleRateHz, i18n.language),
                to: formatSampleRate(44100, i18n.language),
              })}
            </p>
          )}
        </div>
      )}
    </>
  )
  const status = (
    <p data-testid="quality-status" role="status" className="sr-only">
      {announcement}
    </p>
  )
  const pills = (
    <>
      {badge && (
        <SectionPill tone={badge.tone} testid={badge.testid}>
          {badge.label}
        </SectionPill>
      )}
      {bitsPill && (
        <SectionPill tone="neutral" testid="quality-bits-pill">
          {bitsPill}
        </SectionPill>
      )}
    </>
  )
  // The words come up by themselves, once and long enough to read; the mark stays.
  const [failureRaised, setFailureRaised] = useState(false)
  useEffect(() => {
    setFailureRaised(failure !== null)
    if (failure === null) return
    const down = setTimeout(() => setFailureRaised(false), lineDuration(failure))
    return () => clearTimeout(down)
  }, [failure])
  const saveLabel = tr('editor.saveQualityReport')
  const saveButton = (
    <button
      type="button"
      data-testid="quality-save-report"
      data-failed={failure !== null || undefined}
      aria-label={failure ? `${failure} ${saveLabel}` : saveLabel}
      onClick={() => void saveReport()}
      disabled={savingReport || !spectrum || !verdictLabel}
      className="press group relative flex h-6 w-6 shrink-0 items-center justify-center rounded text-fg-dim hover:bg-[var(--color-hover)] hover:text-fg disabled:opacity-40"
    >
      {failure ? (
        <CircleAlert className="h-3.5 w-3.5 text-danger" aria-hidden="true" />
      ) : (
        <ImageDown className="h-3.5 w-3.5" aria-hidden="true" />
      )}
      <Tooltip key={String(failureRaised)} label={failure ?? saveLabel} shown={failureRaised} />
    </button>
  )
  const error = (
    <div
      data-testid="quality-error"
      className="relative flex h-28 flex-col items-center justify-center gap-2 text-xs text-fg-dim"
    >
      <TriangleAlert className="h-5 w-5 text-fg-faint" aria-hidden="true" />
      {tr(analyzeErrorKey ? `errors.${analyzeErrorKey}` : 'editor.analyzeError')}
      {analyzeErrorDetail && <Tooltip label={analyzeErrorDetail} />}
    </div>
  )
  // Measuring (undefined): show the placeholders so the figures don't pop into empty space,
  // gated on the same conditions the measure is. A failed measure resolves null, and the
  // readout says so with its figures empty.
  const loudnessTable =
    loudness !== undefined ? (
      <LoudnessReadout
        loudness={loudness}
        levels={levels}
        normalize={normalize}
        onShowHelp={onShowLoudnessHelp}
        handoff={loudnessHandoff}
        row={full}
      />
    ) : (
      open && <LoudnessSkeleton row={full} />
    )
  if (full)
    return (
      <div className="h-full">
        {status}
        <MaximizedSection
          item={item}
          title={tr('editor.qualityTitle')}
          finding={
            <div className="flex items-center gap-4">
              {pills}
              <div className="min-w-0 flex-1" {...spectrumHandoff}>
                {notes}
              </div>
            </div>
          }
          figures={saveButton}
          controls={showLoudness && loudnessTable}
        >
          {analyzing ? (
            <SpectrumLoading fill />
          ) : analyzeFailed ? (
            <div className="flex min-h-0 flex-1 items-center justify-center">{error}</div>
          ) : (
            spectrum && (
              <Spectrogram
                spectrum={spectrum}
                transcoded={transcoded}
                handoff={spectrumHandoff}
                fill
              />
            )
          )}
        </MaximizedSection>
      </div>
    )
  return (
    <div className={`relative ${SECTION_ROOT}`}>
      {status}
      <SectionHeader
        sectionId="quality"
        maximizable
        title={tr('editor.qualityTitle')}
        open={open}
        onToggle={onToggle}
        state={badge || bitsPill ? pills : null}
        stateLabel={[badge?.label, bitsPill].filter(Boolean).join(' · ')}
        // A rare action as a quiet header icon: on its own bordered row it cost a full row of
        // height under an already-tall spectrogram. There from the moment the section opens and
        // off until a verdict exists: popping in when the analysis landed shifted the header
        // under the pointer.
        right={open && showSpectrum && saveButton}
      />
      <SectionBody open={open}>
        <div className="mt-4">
          {showSpectrum &&
            (analyzing ? (
              <>
                <SpectrumLoading />
                <div className="mt-2">{notes}</div>
              </>
            ) : analyzeFailed ? (
              error
            ) : spectrum ? (
              <div data-testid="quality-spectrum">
                <Spectrogram
                  spectrum={spectrum}
                  transcoded={transcoded}
                  handoff={spectrumHandoff}
                />
                <div data-testid="quality-spectrum-notes" className="mt-2" {...spectrumHandoff}>
                  {notes}
                </div>
              </div>
            ) : null)}
          {showLoudness && loudnessTable}
        </div>
      </SectionBody>
    </div>
  )
}
