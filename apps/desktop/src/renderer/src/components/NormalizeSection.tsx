import { TriangleAlert } from 'lucide-react'
import type React from 'react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DEFAULT_DECLICK, declickFilter } from '../../../shared/declick'
import { losesTraktorCues } from '../../../shared/outputFormats'
import type { DeclickConfig, NormalizeConfig, OutputFormat } from '../../../shared/types'
import { useConversionLevels } from '../hooks/useConversionLevels'
import { useDiskCacheSeed } from '../hooks/useDiskCacheSeed'
import { useMaximizedSection } from '../hooks/useEditorSections'
import { useTrackLoudness } from '../hooks/useTrackLoudness'
import { useWaveform } from '../hooks/useWaveform'
import { normalizeChanged } from '../lib/dirty'
import { normalizeAim, normalizeCeiling } from '../lib/normalizeSentence'
import {
  type ConversionLevels,
  formatDb,
  headroomDb,
  predictNormalized,
  roundDb,
  SUGGESTED_PEAK_DB,
  WIDEST_DB,
} from '../lib/quality'
import type { TrackItem } from '../types'
import { FollowSide, type SideFollow } from './FollowSide'
import { MaximizedSection } from './MaximizedSection'
import { NormalizeFinding } from './NormalizeFinding'
import { NormalizePicker } from './NormalizePicker'
import { SectionBody } from './SectionBody'
import { SectionHeader } from './SectionHeader'
import { SECTION_ROOT } from './SectionStrip'
import { SectionVerdict } from './SectionVerdict'
import { Tooltip } from './Tooltip'
import { type CompareView, WaveformCompare, WaveformSolo } from './WaveformCompare'

interface Props {
  value: NormalizeConfig
  open: boolean
  onToggle: () => void
  // `tuned` holds what was set by hand, absent for a one-click option (see NormalizePicker).
  onChange: (config: NormalizeConfig, tuned?: Partial<NormalizeConfig>) => void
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
  // The click repair and noise reduction the track will be converted with.
  declick?: DeclickConfig
  showHints?: boolean
  // Given for a song cut from a vinyl side.
  ofSide?: SideFollow
}

// Up to this much the limiter only shaves the tips of the sharpest transients, which no ear
// picks out. Past it the loudest hits lose punch, and the sentence warns of it.
const LIGHT_LIMITING_DB = 3

const OUTCOME_MARK = 'mr-1.5 inline h-3 w-3 align-[-1.5px] text-warn'

// One sentence with what the option will do to this track, past the figures over it, which
// already say the gain. Every wording it can take is laid
// out unseen in its cell, so picking another option never changes its height.
function Outcome({
  value,
  levels,
  silent,
}: {
  value: NormalizeConfig
  levels: ConversionLevels | null
  // The finding is speaking in the cell they share.
  silent: boolean
}): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const widest = {
    peak: formatDb(-WIDEST_DB, i18n.language),
    over: formatDb(WIDEST_DB, i18n.language),
  }
  const forecast = ((): {
    plan: 'none' | 'gain' | 'limited'
    text: string
    detail?: string
    heavy?: boolean
  } | null => {
    if (silent) return null
    if (value.mode === 'none') return { plan: 'none', text: tr('normalize.outcome.none') }
    const predicted = predictNormalized(value, levels)
    if (!levels || !predicted) return null
    // Each channel gets the gain its own peak needs, so no single figure moves the track.
    if (value.mode === 'peak' && value.peakPerChannel)
      return {
        plan: 'gain',
        text: tr('normalize.outcome.perChannel', { peak: formatDb(value.peakDb, i18n.language) }),
      }
    // gainDb is null once the limiter engages, though the conversion still applies the full
    // gain before holding the peaks.
    const gainDb = predicted.gainDb ?? predicted.lufs - levels.integratedLufs
    if (!predicted.limited) return { plan: 'gain', text: tr('normalize.outcome.gain') }
    const over = roundDb(levels.truePeakDb + gainDb - predicted.truePeakDb)
    // The mechanism the sentence leaves out, one hover away: where the peaks end, and why the
    // file can land under its target.
    const mechanism = {
      over: formatDb(over, i18n.language),
      peak: formatDb(predicted.truePeakDb, i18n.language),
      lufs: formatDb(predicted.lufs, i18n.language),
    }
    if (over === 0)
      return {
        plan: 'limited',
        text: tr('normalize.outcome.limitedTouch'),
        detail: tr('normalize.outcome.detailTouch', mechanism),
      }
    const heavy = over > LIGHT_LIMITING_DB
    return {
      plan: 'limited',
      heavy,
      text: tr(heavy ? 'normalize.outcome.limited' : 'normalize.outcome.limitedLight', {
        over: mechanism.over,
      }),
      detail: tr('normalize.outcome.detail', mechanism),
    }
  })()
  return (
    <>
      {(['none', 'gain', 'perChannel', 'limited', 'limitedLight', 'limitedTouch'] as const).map(
        (key) => (
          <span
            key={key}
            data-testid="normalize-outcome-sizer"
            aria-hidden="true"
            className="invisible col-start-1 row-start-1"
          >
            {key === 'limited' && <TriangleAlert className={OUTCOME_MARK} />}
            {tr(`normalize.outcome.${key}`, widest)}
          </span>
        ),
      )}
      <p
        data-testid="normalize-outcome"
        data-plan={forecast?.plan}
        // A stop of its own only when there is more to tell, or the keyboard never reaches it.
        tabIndex={forecast?.detail ? 0 : undefined}
        className="relative col-start-1 row-start-1 justify-self-start"
      >
        {forecast?.heavy && (
          <TriangleAlert
            data-testid="normalize-outcome-mark"
            aria-hidden="true"
            className={OUTCOME_MARK}
          />
        )}
        {forecast?.text}
        {forecast?.detail && <Tooltip label={forecast.detail} />}
      </p>
    </>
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
  declick = DEFAULT_DECLICK,
  showHints = true,
  ofSide,
}: Props): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const isMulti = selectedCount > 1
  // A selection has no wave to give the window to, so it keeps the layout of the column.
  const full = useMaximizedSection().maximized === 'normalize' && open && !isMulti
  // The before/after pair needs an after: never for an in-place export (the rewritten
  // source leaves no honest "before" to draw), and never in multi-select, where `item` is
  // just the anchor of the selection. Nor for a file made with other settings, which would
  // pass off the old result as that of the option now picked.
  const compare =
    !isMulti &&
    item.outputPath &&
    item.outputPath !== item.inputPath &&
    !normalizeChanged(item, value)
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
  const single = !isMulti && open
  const levels = useConversionLevels(item.inputPath, loudness, single, item.trim, item.duration)
  // Read here as well as in the strips: a pick swaps the pair for the preview, and with nobody
  // reading the source in between its wave would be cancelled, which stops every other read of
  // the file and leaves its loudness empty for the session.
  useWaveform(item.inputPath, single)
  // Both change the peaks before the gain is sized, by an amount nothing here has measured, so
  // there is no room to promise.
  const peaksWillMove =
    declickFilter(declick) !== null ||
    ((value.removeDcOffset === true || value.peakRemoveDc === true) &&
      roundDb((loudness?.dcOffset ?? 0) * 100) !== 0)
  // Raised by its own room, a song would leave the gain its whole side shares.
  const roomPeakDb =
    value.mode !== 'none' || peaksWillMove || value.wholeSide
      ? null
      : (levels?.samplePeakDb ?? null)
  const optionsRef = useRef<HTMLDivElement>(null)
  const applyRoom = (): void => {
    // The button goes with the press, so the focus moves to the option it lights instead of
    // falling to the page.
    optionsRef.current
      ?.querySelector<HTMLElement>('[data-testid="normalize-option-peak"]')
      ?.focus({ preventScroll: true })
    onChange({ ...value, mode: 'peak', peakDb: SUGGESTED_PEAK_DB, peakPerChannel: false })
  }
  // Shared by the preview and the pair so swapping one for the other keeps the wave's height.
  const waveSplit = useState(false)
  const compareView = useState<CompareView>('side')
  const [toolsSlot, setToolsSlot] = useState<HTMLElement | null>(null)
  const [fadeSlot, setFadeSlot] = useState<HTMLElement | null>(null)
  const [figuresSlot, setFiguresSlot] = useState<HTMLElement | null>(null)
  // The overlaid pair puts its fade where the sentence goes, which by then only repeats what
  // the figures measured.
  const fading = compare !== null && compareView[0] === 'overlay'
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
  // Beside a peak target the loudness would be another scale.
  const found =
    !isMulti && !mixed && value.mode !== 'peak' && loudness?.integratedLufs != null
      ? `${formatDb(loudness.integratedLufs, i18n.language)} LUFS`
      : undefined
  // Settings that differ change at least one of the tracks.
  const plan = mixed
    ? tr('normalize.row.mixed')
    : value.mode === 'none'
      ? undefined
      : normalizeAim(value, tr, i18n.language)
  const ceiling = mixed ? undefined : normalizeCeiling(value, i18n.language)
  const fullWindow = full ? { figuresSlot } : undefined
  const wave = compare ? (
    <WaveformCompare
      inputPath={item.inputPath}
      outputPath={compare}
      enabled
      clipDb={clipDb}
      splitState={waveSplit}
      viewState={compareView}
      toolsSlot={toolsSlot}
      full={fullWindow}
      fadeSlot={fadeSlot}
    />
  ) : (
    <WaveformSolo
      inputPath={item.inputPath}
      enabled
      clipDb={clipDb}
      normalize={value}
      trimShade={trimShade}
      trim={item.trim}
      durationSec={item.duration}
      splitState={waveSplit}
      toolsSlot={toolsSlot}
      full={fullWindow}
    />
  )
  // One sentence at a time in one cell: what the track allows while nothing is picked, and then
  // what the pick will do.
  const verdict = (
    <div
      data-testid="normalize-verdict"
      className={`grid text-xs text-fg-muted tabular-nums ${full ? 'items-center' : ''}`}
    >
      {/* Raised only while it holds the fade: the emptied sentences lie over it, and an
      empty slot over them would take the clicks of the suggestion. */}
      <div
        ref={setFadeSlot}
        className={`col-start-1 row-start-1 ${fading ? 'relative z-10' : ''}`}
      />
      <NormalizeFinding samplePeakDb={fading ? null : roomPeakDb} onApply={applyRoom} />
      {showHints && (
        <Outcome
          value={value}
          levels={levels}
          silent={fading || (value.mode === 'none' && headroomDb(roomPeakDb) !== null)}
        />
      )}
    </div>
  )
  if (full)
    return (
      <div data-testid="editor-normalize" className="h-full">
        <MaximizedSection
          item={item}
          title={tr('normalize.title')}
          help={tr('normalize.editorHint')}
          finding={verdict}
          figures={<div ref={setFiguresSlot} className="shrink-0" />}
          controls={
            <>
              <div className="flex items-end gap-6">
                <div ref={optionsRef} className="min-w-0 flex-1">
                  <NormalizePicker
                    value={value}
                    onChange={onChange}
                    inSide={ofSide !== undefined}
                    inline
                  />
                </div>
                <span
                  ref={setToolsSlot}
                  data-testid="normalize-tools"
                  className="flex h-8 shrink-0 items-center gap-2"
                />
              </div>
              {ofSide && <FollowSide {...ofSide} testid="follow-side-normalize" />}
              {losesTraktorCues(format) && cueWarning}
            </>
          }
        >
          {wave}
        </MaximizedSection>
      </div>
    )
  return (
    <div data-testid="editor-normalize" className={SECTION_ROOT}>
      <SectionHeader
        title={tr('normalize.title')}
        open={open}
        onToggle={onToggle}
        // A wave-work section, so it earns the maximize toggle like Trim: the
        // before/after preview is worth the whole window when tuning the target.
        sectionId="normalize"
        maximizable
        help={tr('normalize.editorHint')}
        summary={found || plan ? undefined : tr('normalize.row.none')}
        summaryTestId="normalize-row-sentence"
        summaryTone="muted"
        state={
          !open && (found || plan) ? (
            <SectionVerdict
              found={found}
              foundTestid="normalize-found-pill"
              plan={plan}
              planDetail={ceiling}
              planTestid="normalize-row-sentence"
            />
          ) : null
        }
        stateLabel={[found, plan, ceiling].filter(Boolean).join(' · ')}
        right={
          single && (
            <span
              ref={setToolsSlot}
              data-testid="normalize-tools"
              className="flex shrink-0 items-center gap-2"
            />
          )
        }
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
            <NormalizePicker value={value} onChange={onChange} />
            {cueWarning}
          </div>
        ) : (
          // The section closes a scrolling editor, so its height may not depend on the option
          // or the measurement: getting shorter would clamp the scroll and move the wave.
          <div className="mt-4">
            {wave}
            <div className="mt-2">{verdict}</div>
            <div ref={optionsRef} className="mt-3">
              <NormalizePicker value={value} onChange={onChange} inSide={ofSide !== undefined} />
              {ofSide && <FollowSide {...ofSide} testid="follow-side-normalize" />}
            </div>
            {cueWarning}
          </div>
        )}
      </SectionBody>
    </div>
  )
}
