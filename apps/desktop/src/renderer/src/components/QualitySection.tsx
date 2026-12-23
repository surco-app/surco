import { ImageDown, TriangleAlert } from 'lucide-react'
import type React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CODEC_WALL_FINE_STEP_DB } from '../../../shared/spectrum'
import type { NormalizeConfig, OutputSampleRate } from '../../../shared/types'
import { useConversionLevels } from '../hooks/useConversionLevels'
import { useDiskCacheSeed } from '../hooks/useDiskCacheSeed'
import { useSkeletonHandoff } from '../hooks/useSkeletonHandoff'
import { useSpectrogram } from '../hooks/useSpectrogram'
import { useTrackLoudness } from '../hooks/useTrackLoudness'
import { cleanIpcError, errorKeyOf } from '../lib/ipcError'
import {
  cutoffLabel,
  formatKHz,
  formatSampleRate,
  GOOD_CUTOFF_HZ,
  gradedExt,
  isLossyContainer,
  isTranscode,
  qualityVerdict,
  type Verdict,
} from '../lib/quality'
import { renderQualityReport } from '../lib/qualityReport'
import { useToast } from '../lib/toastContext'
import type { TrackItem } from '../types'
import { GRADE_MARK, LoudnessReadout } from './LoudnessReadout'
import { LoudnessSkeleton } from './LoudnessSkeleton'
import { SectionBody } from './SectionBody'
import { SectionHeader } from './SectionHeader'
import { SectionPill } from './SectionPill'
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

// The facts line shares the loudness rows' marks, so the whole section speaks one visual
// language: a reassurance or a plain fact is the quiet dot, a suspicion the amber triangle,
// a proven problem the red square.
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
  const { reportError } = useToast()
  // Gated on the feature setting AND the section being open: folding Quality away stops
  // the (heavy) decode until the user reopens it. A failed analysis surfaces as analyzeError.
  useDiskCacheSeed('spectrogram', item.inputPath, showSpectrum && open)
  const spectrumQuery = useSpectrogram(item.inputPath, showSpectrum && open)
  const spectrum = spectrumQuery.data
  const analyzeFailed = spectrumQuery.isError
  // Show the scanning frame the instant the section opens, not only once the query reports
  // fetching: for the first tick after open the query hasn't started, so `isFetching` is
  // false and the body rendered nothing — an open chevron over an empty gap. Open with no
  // result and no error means it's still analyzing.
  const analyzing = open && showSpectrum && !spectrum && !analyzeFailed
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
  useDiskCacheSeed('loudness', item.inputPath, showLoudness && open)
  const { data: loudness } = useTrackLoudness(item.inputPath, showLoudness && open)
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
  // Composes the shareable PNG (the verdict's proof for a "is this file fake?" thread)
  // and hands it to the save dialog. Guarded against double-clicks while composing.
  const [savingReport, setSavingReport] = useState(false)
  const saveReport = async (): Promise<void> => {
    if (!spectrum || !verdict || savingReport) return
    setSavingReport(true)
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
        verdict: transcoded ? 'bad' : verdict,
        verdictLabel: tr(transcoded ? 'editor.qualityTranscode' : qualityBadge[verdict].label),
        cutoffLabel: chip ? tr(chip.key, { cutoff: chip.cutoff }) : null,
        caption: caption ?? '',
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
      reportError(tr('errors.qualityReport'))
    } finally {
      setSavingReport(false)
    }
  }
  // What a screen reader hears of the analysis: that it started, then the verdict with
  // the cutoff that decided it. The pill and the image say it only to the eye. The live
  // region is mounted from the first frame and only its text changes, because a region
  // that appears together with its message is not announced.
  const verdictLabel = verdict
    ? tr(transcoded ? 'editor.qualityTranscode' : qualityBadge[verdict].label)
    : null
  const cutoffChip =
    spectrum?.cutoffHz != null
      ? cutoffLabel({ ...spectrum, cutoffHz: spectrum.cutoffHz }, i18n.language)
      : null
  const announcement = analyzing
    ? tr('editor.analyzing')
    : analyzeFailed
      ? tr(analyzeErrorKey ? `errors.${analyzeErrorKey}` : 'editor.analyzeError')
      : verdictLabel
        ? [
            `${tr('editor.qualityTitle')}: ${verdictLabel}`,
            cutoffChip && tr(cutoffChip.key, { cutoff: cutoffChip.cutoff }),
          ]
            .filter(Boolean)
            .join(', ')
        : ''
  return (
    <div className="relative mt-6 border-t border-[var(--color-line)] pt-6 compact:mt-3 compact:pt-3">
      <p data-testid="quality-status" role="status" className="sr-only">
        {announcement}
      </p>
      <SectionHeader
        sectionId="quality"
        maximizable
        title={tr('editor.qualityTitle')}
        open={open}
        onToggle={onToggle}
        right={
          <div className="flex items-center gap-1.5">
            {/* A rare action as a quiet header icon: on its own bordered row it cost
                a full row of height under an already-tall spectrogram. */}
            {/* There from the moment the section opens and off until a verdict exists:
                popping in when the analysis landed shifted the header under the pointer. */}
            {open && showSpectrum && (
              <button
                type="button"
                data-testid="quality-save-report"
                aria-label={tr('editor.saveQualityReport')}
                onClick={() => void saveReport()}
                disabled={savingReport || !spectrum || !verdict}
                className="press group relative flex h-6 w-6 items-center justify-center rounded text-fg-dim hover:bg-[var(--color-hover)] hover:text-fg disabled:opacity-40"
              >
                <ImageDown className="h-3.5 w-3.5" aria-hidden="true" />
                <Tooltip label={tr('editor.saveQualityReport')} align="end" />
              </button>
            )}
            {spectrum?.damaged ? (
              <SectionPill tone="danger" testid="quality-damaged">
                {tr('editor.qualityDamaged')}
              </SectionPill>
            ) : (
              verdict && (
                <SectionPill
                  tone={transcoded ? 'danger' : qualityBadge[verdict].tone}
                  testid="quality-badge"
                >
                  {tr(transcoded ? 'editor.qualityTranscode' : qualityBadge[verdict].label)}
                </SectionPill>
              )
            )}
            {spectrum?.bitsUsage === 'padded16' && (
              <SectionPill tone="neutral" testid="quality-bits-pill">
                {tr('editor.qualityBitsPill')}
              </SectionPill>
            )}
          </div>
        }
      />
      <SectionBody open={open}>
        <div className="mt-4">
          {showSpectrum &&
            (analyzing ? (
              <SpectrumLoading />
            ) : analyzeFailed ? (
              <div
                data-testid="quality-error"
                className="relative flex h-28 flex-col items-center justify-center gap-2 text-xs text-fg-dim"
              >
                <TriangleAlert className="h-5 w-5 text-fg-faint" aria-hidden="true" />
                {tr(analyzeErrorKey ? `errors.${analyzeErrorKey}` : 'editor.analyzeError')}
                {analyzeErrorDetail && <Tooltip label={analyzeErrorDetail} />}
              </div>
            ) : spectrum ? (
              <div data-testid="quality-spectrum">
                <Spectrogram
                  spectrum={spectrum}
                  transcoded={transcoded}
                  handoff={spectrumHandoff}
                />
                <div data-testid="quality-spectrum-notes" {...spectrumHandoff}>
                  {spectrum.cutoffHz === null && (
                    <p data-testid="quality-no-cutoff" className="mt-2 text-xs text-fg-dim">
                      {tr('editor.qualityNoCutoff')}
                    </p>
                  )}
                  {/* Only when the verdict needs justifying: a full-band good file is
                      already said twice (green badge, cutoff chip), so its caption
                      would be the third telling of the same fact. The rate line stays
                      beside a green "good" badge so it doesn't read as a clean bill of
                      hi-res, and a file that declares a high rate always gets an answer:
                      confirmed, denied, or an honest "couldn't tell". */}
                  {facts.length > 0 && (
                    <div
                      data-testid="quality-facts"
                      className="mt-2 flex flex-wrap gap-x-3.5 gap-y-1 text-xs text-fg-dim"
                    >
                      {facts.map((f) => (
                        <span
                          key={f.testid}
                          data-testid={f.testid}
                          data-tone={f.tone}
                          className="relative inline-flex items-center gap-1.5 rounded"
                        >
                          <span
                            aria-hidden="true"
                            className={`shrink-0 ${FACT_MARK[f.tone].className}`}
                          />
                          <span aria-hidden="true" data-testid="quality-fact-label">
                            {f.label}
                          </span>
                          <span className="sr-only">{f.sentence}</span>
                          <Tooltip label={f.sentence} />
                        </span>
                      ))}
                    </div>
                  )}
                  {/* The corrected-rate plan card: what the policy will do to THIS
                      file, said before it happens and beside the verdict that
                      decided it. Same visual family as the normalize and trim plans,
                      and hints-gated like both of them. */}
                  {showHints &&
                    outputSampleRate === 'corrected' &&
                    spectrum.resolution === 'upsampled' && (
                      <div
                        data-testid="quality-convert-plan"
                        className="mt-3 rounded-lg border border-[var(--color-line)] border-l-[3px] border-l-[var(--color-accent)] bg-[var(--color-field)] px-3 py-2.5"
                      >
                        <p className="text-label font-medium text-fg-dim">
                          {tr('editor.qualityConvertHead')}
                        </p>
                        <p className="mt-1 text-xs leading-relaxed text-fg tabular-nums">
                          {tr('editor.qualityConvertRate', {
                            from: formatSampleRate(spectrum.sampleRateHz, i18n.language),
                            to: formatSampleRate(44100, i18n.language),
                          })}
                        </p>
                        <p className="mt-0.5 text-label text-fg-muted">
                          {tr('editor.qualityConvertRateSub')}
                        </p>
                      </div>
                    )}
                </div>
              </div>
            ) : null)}
          {showLoudness &&
            (loudness ? (
              <LoudnessReadout
                loudness={loudness}
                levels={levels}
                normalize={normalize}
                onShowHelp={onShowLoudnessHelp}
                handoff={loudnessHandoff}
              />
            ) : (
              // Measuring (undefined): show the pill placeholders so the figures don't pop
              // into empty space. A failed measure resolves null and says so, rather than
              // leaving an empty gap where the figures were. Gated on the same conditions
              // the measure is, so a closed/multi section shows nothing.
              open &&
              (loudness === undefined ? (
                <LoudnessSkeleton />
              ) : (
                <p data-testid="loudness-failed" className="mt-3 text-xs text-fg-dim">
                  {tr('editor.loudnessFailed')}
                </p>
              ))
            ))}
        </div>
      </SectionBody>
    </div>
  )
}
