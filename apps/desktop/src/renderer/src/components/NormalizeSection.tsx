import { TriangleAlert } from 'lucide-react'
import type React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { losesTraktorCues } from '../../../shared/outputFormats'
import type { LoudnessResult, NormalizeConfig, OutputFormat } from '../../../shared/types'
import { useDiskCacheSeed } from '../hooks/useDiskCacheSeed'
import { useSamplePeak } from '../hooks/useSamplePeak'
import { useTrackLoudness } from '../hooks/useTrackLoudness'
import { isNormalizeStale } from '../lib/dirty'
import { formatUpTo } from '../lib/numberFormat'
import {
  formatDb,
  formatGain,
  predictNormalized,
  roundDb,
  SUGGESTED_PEAK_DB,
  WIDEST_DB,
} from '../lib/quality'
import type { TrackItem } from '../types'
import { NormalizeFinding } from './NormalizeFinding'
import { NormalizePicker } from './NormalizePicker'
import { SectionBody } from './SectionBody'
import { SectionHeader } from './SectionHeader'
import { Tooltip } from './Tooltip'
import { WaveformCompare, WaveformSolo } from './WaveformCompare'

interface Props {
  value: NormalizeConfig
  open: boolean
  onToggle: () => void
  onChange: (config: NormalizeConfig) => void
  item: TrackItem
  // How many tracks the dials below will apply to. The batch passes ONE override to
  // every selected track (see normalizeForJob), so with a selection open these controls
  // are not this track's loudness — they are all of them at once, and the section has to
  // say so. A count rather than a boolean because the number is the warning.
  selectedCount: number
  // The selected tracks carry different settings, so the header cannot state one of them
  // as if it were all; the dials keep showing the anchor's value.
  mixed?: boolean
  format: OutputFormat
  showHints?: boolean
}

// One sentence with what the option will do to this track. Every wording it can take is laid
// out unseen in its cell, so picking another option never changes its height.
function Outcome({
  value,
  loudness,
  samplePeakDb,
}: {
  value: NormalizeConfig
  loudness: LoudnessResult | null | undefined
  samplePeakDb: number | null
}): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const widest = {
    peak: formatDb(-WIDEST_DB, i18n.language),
    gain: formatGain(WIDEST_DB, i18n.language),
    over: formatDb(WIDEST_DB, i18n.language),
  }
  const forecast = ((): { plan: 'none' | 'gain' | 'limited'; text: string } | null => {
    if (value.mode === 'none') return { plan: 'none', text: tr('normalize.outcome.none') }
    const predicted = loudness ? predictNormalized(value, { ...loudness, samplePeakDb }) : null
    if (!loudness || !predicted) return null
    // Each channel gets the gain its own peak needs, so no single figure moves the track.
    if (value.mode === 'peak' && value.peakPerChannel)
      return {
        plan: 'gain',
        text: tr('normalize.outcome.perChannel', { peak: formatDb(value.peakDb, i18n.language) }),
      }
    // gainDb is null once the limiter engages, though the conversion still applies the full
    // gain before holding the peaks.
    const gainDb = predicted.gainDb ?? predicted.lufs - loudness.integratedLufs
    const gain = formatGain(gainDb, i18n.language)
    if (!predicted.limited) return { plan: 'gain', text: tr('normalize.outcome.gain', { gain }) }
    const over = roundDb(loudness.truePeakDb + gainDb - predicted.truePeakDb)
    return {
      plan: 'limited',
      text:
        over === 0
          ? tr('normalize.outcome.limitedTouch', { gain })
          : tr('normalize.outcome.limited', { gain, over: formatDb(over, i18n.language) }),
    }
  })()
  return (
    <div className="mt-2 grid text-xs text-fg-muted tabular-nums">
      {(['none', 'gain', 'perChannel', 'limited', 'limitedTouch'] as const).map((key) => (
        <span
          key={key}
          data-testid="normalize-outcome-sizer"
          aria-hidden="true"
          className="invisible col-start-1 row-start-1"
        >
          {tr(`normalize.outcome.${key}`, widest)}
        </span>
      ))}
      <p
        data-testid="normalize-outcome"
        data-plan={forecast?.plan}
        className="col-start-1 row-start-1"
      >
        {forecast?.text}
      </p>
    </div>
  )
}

// The per-track normalization override, with what it will do stated on the header so
// a folded section still shows that the convert will normalize.
export function NormalizeSection({
  value,
  open,
  onToggle,
  onChange,
  item,
  selectedCount,
  mixed = false,
  format,
  showHints = true,
}: Props): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const isMulti = selectedCount > 1
  // Set by any pick made here: the pair then measures a file made with other settings, so the
  // preview takes its place until a conversion makes a new one.
  const [retuned, setRetuned] = useState(false)
  const [lastRun, setLastRun] = useState({ outputPath: item.outputPath, status: item.status })
  if (item.outputPath !== lastRun.outputPath || item.status !== lastRun.status) {
    setLastRun({ outputPath: item.outputPath, status: item.status })
    if (item.outputPath !== lastRun.outputPath || item.status === 'done') setRetuned(false)
  }
  const change = (next: NormalizeConfig): void => {
    setRetuned(true)
    onChange(next)
  }
  // The before/after pair needs an after: never for an in-place export (the rewritten
  // source leaves no honest "before" to draw), and never in multi-select, where `item` is
  // just the anchor of the selection. The stale check covers the picks made before this
  // mounted, since the editor mounts anew per track.
  const compare =
    !isMulti &&
    item.outputPath &&
    item.outputPath !== item.inputPath &&
    !retuned &&
    !isNormalizeStale(item, value)
      ? item.outputPath
      : null
  useDiskCacheSeed('waveform', item.inputPath, open && !isMulti && !compare)
  useDiskCacheSeed('loudness', item.inputPath, open && !isMulti)
  // The staged trim as head/tail fractions, to dim the dropped audio over the
  // wave. Off item.duration (the read-once track length) — WaveformSolo decodes
  // its own wave, so there is no strip duration to reach here.
  const trimShade =
    item.trim && item.duration
      ? {
          startFrac: Math.max(0, (item.trim.startSec ?? 0) / item.duration),
          endFrac: Math.max(
            0,
            (item.duration - (item.trim.endSec ?? item.duration)) / item.duration,
          ),
        }
      : undefined
  // The dB line the strips mark in red: the active mode's own ceiling, so the marks
  // show exactly where the conversion will limit. With normalization off there is no
  // line at all — the strips fall back to the decoder's true-clipping flags, the
  // per-sample scan that matches Audacity's marks (an envelope threshold cannot:
  // hot masters ride the ceiling for whole sections without ever clipping).
  const clipDb =
    value.mode === 'loudness' ? value.truePeakDb : value.mode === 'peak' ? value.peakDb : undefined
  // The finding, the outcome and the folded header read the same measurement the figures
  // under the wave use (one shared query, so no second decode) and only for a single selected
  // track: in multi the anchor's figures would masquerade as the batch's.
  const { data: loudness } = useTrackLoudness(
    item.inputPath,
    !isMulti && (open || value.mode !== 'none'),
  )
  const samplePeakDb = useSamplePeak(item.inputPath, loudness, !isMulti && open)
  // Shared by the preview and the pair so swapping one for the other keeps the wave's height.
  const waveSplit = useState(false)
  // Its row stays when it does not apply, so an option never changes the section's height.
  const cueWarning = (
    <p
      data-testid="normalize-cue-warning"
      className={`relative mt-2 flex w-fit items-center gap-1.5 text-label text-warn ${
        value.mode !== 'none' && losesTraktorCues(format) ? '' : 'invisible'
      }`}
    >
      <TriangleAlert className="h-3 w-3 shrink-0" aria-hidden="true" />
      {tr('normalize.cueWarningShort')}
      <Tooltip label={tr('normalize.cueWarning')} />
    </p>
  )
  return (
    <div
      data-testid="editor-normalize"
      className="mt-6 border-t border-[var(--color-line)] pt-6 compact:mt-3 compact:pt-3"
    >
      <SectionHeader
        title={tr('normalize.title')}
        open={open}
        onToggle={onToggle}
        // A wave-work section, so it earns the maximize toggle like Trim: the
        // before/after preview is worth the whole window when tuning the target.
        sectionId="normalize"
        maximizable
        help={tr('normalize.editorHint')}
        summary={
          mixed
            ? tr('normalize.row.mixed')
            : value.mode === 'loudness'
              ? `${
                  !isMulti && loudness
                    ? tr('normalize.row.measured', {
                        now: formatDb(loudness.integratedLufs, i18n.language),
                        target: formatUpTo(value.targetLufs, 1, i18n.language),
                      })
                    : tr('normalize.row.target', {
                        target: formatUpTo(value.targetLufs, 1, i18n.language),
                      })
                } · ${formatUpTo(value.truePeakDb, 1, i18n.language)} dBTP`
              : value.mode === 'peak'
                ? tr('normalize.row.peak', { db: formatUpTo(value.peakDb, 1, i18n.language) })
                : tr('normalize.row.none')
        }
        summaryTestId="normalize-row-sentence"
        summaryMuted={mixed || value.mode === 'none'}
      />
      <SectionBody open={open}>
        {isMulti ? (
          <div className="mt-4">
            {/* Above the options, not below: the point is to be read BEFORE they are
                touched. Without it they look identical to the single-track case while the
                batch applies one shared value to every selected track. */}
            <p data-testid="normalize-scope" className="mb-3 text-xs text-fg-dim">
              {tr('normalize.appliesToSelection')}
            </p>
            <NormalizePicker value={value} onChange={change} />
            {cueWarning}
          </div>
        ) : (
          // The section closes a scrolling editor, so its height may not depend on the option
          // or the measurement: getting shorter would clamp the scroll and move the wave.
          <div className="mt-4">
            <NormalizeFinding
              samplePeakDb={samplePeakDb}
              value={value}
              onApply={() => change({ ...value, mode: 'peak', peakDb: SUGGESTED_PEAK_DB })}
            />
            {compare ? (
              <WaveformCompare
                inputPath={item.inputPath}
                outputPath={compare}
                enabled
                clipDb={clipDb}
                splitState={waveSplit}
              />
            ) : (
              <WaveformSolo
                inputPath={item.inputPath}
                enabled
                clipDb={clipDb}
                normalize={value}
                trimShade={trimShade}
                splitState={waveSplit}
              />
            )}
            {showHints && <Outcome value={value} loudness={loudness} samplePeakDb={samplePeakDb} />}
            <div className="mt-3">
              <NormalizePicker value={value} onChange={change} />
            </div>
            {cueWarning}
          </div>
        )}
      </SectionBody>
    </div>
  )
}
