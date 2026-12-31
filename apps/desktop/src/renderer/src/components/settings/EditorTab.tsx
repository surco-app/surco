import { Check, RefreshCw } from 'lucide-react'
import type React from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { EMBEDDING_TOTAL_MB } from '../../../../shared/embeddingAssets'
import type { TrackMetadata } from '../../../../shared/types'
import { useSimilarStatus } from '../../hooks/useSimilarStatus'
import { renderTitle } from '../../lib/outputName'
import { downloadMegabytes, similarSweep } from '../../lib/progress'
import type { SyncedDraft } from '../../lib/settingsDraft'
import type { PatchSynced } from '../../lib/settingsTabs'
import { formatCount } from '../../lib/stats'
import { SegmentedControl } from '../SegmentedControl'
import { Tooltip } from '../Tooltip'
import { FormatField, SAMPLE_META } from './FormatField'
import {
  SettingsCheckboxField,
  SettingsField,
  SettingsGroup,
  SettingsSection,
} from './SettingsPrimitives'

interface Props {
  synced: SyncedDraft
  patch: PatchSynced
  similarSound: boolean
  onSimilarSound: () => void
  listening: { done: number; total: number } | null
}

// The last count Settings saw, so reopening it shows the number at once instead of growing
// the line when the answer lands
let lastHeard = 0

const RING_RADIUS = 6
const RING_LENGTH = 2 * Math.PI * RING_RADIUS

// The status line beside it already says the same in words, so a screen reader hears it once
function ProgressRing({ fraction }: { fraction: number }): React.JSX.Element {
  return (
    <svg
      data-testid="settings-similar-progress"
      aria-hidden="true"
      viewBox="0 0 16 16"
      className="h-4 w-4 -rotate-90"
    >
      <circle
        cx="8"
        cy="8"
        r={RING_RADIUS}
        fill="none"
        stroke="var(--color-line-strong)"
        strokeWidth="2"
      />
      <circle
        cx="8"
        cy="8"
        r={RING_RADIUS}
        fill="none"
        stroke="var(--color-accent)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray={RING_LENGTH}
        strokeDashoffset={RING_LENGTH * (1 - fraction)}
        className="transition-[stroke-dashoffset] duration-200 ease-standard motion-reduce:transition-none"
      />
    </svg>
  )
}

export function EditorTab({
  synced,
  patch,
  similarSound,
  onSimilarSound,
  listening,
}: Props): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const similarStatus = useSimilarStatus()
  const similarOn = similarSound || similarStatus.state === 'downloading'
  const ready = similarStatus.state === 'ready'
  const running = listening !== null
  const [heard, setHeard] = useState(lastHeard)
  // Counted again when a listening run ends, so the number includes what it just heard
  useEffect(() => {
    if (!ready) {
      // Switching off deletes every vector: a count kept from before would greet the next download
      lastHeard = 0
      setHeard(0)
      return
    }
    if (running) return
    let live = true
    void window.api.similar
      .heard()
      .then((count) => {
        lastHeard = count
        if (live) setHeard(count)
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [ready, running])
  const sweep = similarSweep(similarStatus, listening)
  const similar = ((): { hint: React.ReactNode; slot: React.ReactNode; explains?: boolean } => {
    if (sweep?.stage === 'download') {
      const { done, total } = downloadMegabytes(sweep)
      const hint = tr('settings.similarSoundDownloading', {
        done: formatCount(done, i18n.language),
        total: formatCount(total, i18n.language),
      })
      return { hint, slot: <ProgressRing fraction={sweep.done / sweep.total} /> }
    }
    if (ready && sweep) {
      const hint = tr('settings.similarSoundListening', {
        count: sweep.total,
        done: formatCount(sweep.done, i18n.language),
        total: formatCount(sweep.total, i18n.language),
      })
      return { hint, slot: <ProgressRing fraction={sweep.done / sweep.total} /> }
    }
    if (ready)
      return {
        hint:
          heard > 0
            ? tr('settings.similarSoundHeard', {
                count: heard,
                formatted: formatCount(heard, i18n.language),
              })
            : tr('settings.similarSoundDownloaded'),
        slot: (
          <Check
            data-testid="settings-similar-ready"
            role="img"
            aria-label={tr('settings.similarSoundReady')}
            className="h-4 w-4 text-[var(--color-good)]"
          />
        ),
      }
    if (similarStatus.state === 'failed')
      return {
        hint: <span className="text-danger">{tr('settings.similarSoundFailed')}</span>,
        // Unticking to try again would delete every vector; the retry only downloads
        slot: similarSound && (
          <button
            type="button"
            data-testid="settings-similar-retry"
            aria-label={tr('settings.similarSoundRetry')}
            onClick={() =>
              void window.api.similar
                .enable()
                .catch(() => undefined)
                .finally(onSimilarSound)
            }
            className="press group relative flex h-7 w-7 items-center justify-center rounded-md text-danger hover:bg-[var(--color-hover)]"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <Tooltip label={tr('settings.similarSoundRetry')} />
          </button>
        ),
      }
    return {
      hint: tr('settings.similarSoundHint', { mb: EMBEDDING_TOTAL_MB }),
      slot: null,
      explains: true,
    }
  })()
  const sample: TrackMetadata = {
    ...SAMPLE_META,
    custom: Object.fromEntries(synced.customFields.map((f) => [f.key, f.label])),
  }
  return (
    <>
      <SettingsSection first eyebrow={tr('settings.editorQuickButtonsTitle')}>
        <div className="flex flex-col gap-5">
          <SettingsField
            label={tr('settings.grouping')}
            searchId="grouping"
            htmlFor="settings-grouping"
            hint={tr('settings.groupingHint')}
          >
            <input
              id="settings-grouping"
              data-testid="settings-grouping"
              value={synced.grouping}
              onChange={(e) => patch('grouping', e.target.value)}
              placeholder={tr('settings.groupingPlaceholder')}
              className="w-full rounded-lg border border-[var(--color-input-border)] bg-[var(--color-field)] px-3 py-2 text-sm outline-none focus:border-[var(--color-accent)]"
            />
          </SettingsField>
          <SettingsField
            label={tr('settings.genre')}
            searchId="genre"
            htmlFor="settings-genre"
            hint={tr('settings.genreHint')}
          >
            <input
              id="settings-genre"
              data-testid="settings-genre"
              value={synced.genre}
              onChange={(e) => patch('genre', e.target.value)}
              placeholder={tr('settings.genrePlaceholder')}
              className="w-full rounded-lg border border-[var(--color-input-border)] bg-[var(--color-field)] px-3 py-2 text-sm outline-none focus:border-[var(--color-accent)]"
            />
          </SettingsField>
          <SettingsField
            label={tr('settings.ignoredGenres')}
            searchId="ignoredGenres"
            htmlFor="settings-ignored-genres"
            hint={tr('settings.ignoredGenresHint')}
          >
            <input
              id="settings-ignored-genres"
              data-testid="settings-ignored-genres"
              value={synced.ignoredGenres}
              onChange={(e) => patch('ignoredGenres', e.target.value)}
              placeholder={tr('settings.ignoredGenresPlaceholder')}
              className="w-full rounded-lg border border-[var(--color-input-border)] bg-[var(--color-field)] px-3 py-2 text-sm outline-none focus:border-[var(--color-accent)]"
            />
          </SettingsField>
        </div>
      </SettingsSection>

      <SettingsSection eyebrow={tr('settings.editorTagsTitle')}>
        <SettingsGroup>
          <div data-search-id="titleFormat">
            <FormatField
              id="settings-title-format"
              label={tr('settings.titleFormat')}
              value={synced.titleFormat}
              placeholder="({trackNumber}) {title} ({year})"
              hint={
                <p className="mt-2 text-xs leading-relaxed text-fg-dim">
                  {tr('settings.titleFormatHint')}
                </p>
              }
              preview={
                synced.titleFormat.trim() !== ''
                  ? renderTitle(synced.titleFormat, sample) || '—'
                  : undefined
              }
              customFields={synced.customFields}
              previewTestId="settings-title-format-preview"
              onChange={(v) => patch('titleFormat', v)}
            />
          </div>
          <SettingsCheckboxField
            testid="settings-full-release-date"
            checked={synced.fullReleaseDate}
            onChange={(v) => patch('fullReleaseDate', v)}
            label={tr('settings.fullReleaseDate')}
            searchId="fullReleaseDate"
            hint={tr('settings.fullReleaseDateHint')}
          />
        </SettingsGroup>
      </SettingsSection>

      <SettingsSection eyebrow={tr('settings.editorAnalysisTitle')}>
        <SettingsGroup>
          <div data-testid="settings-quality-analysis">
            <SettingsCheckboxField
              testid="settings-show-spectrum"
              checked={synced.showSpectrum}
              onChange={(v) => patch('showSpectrum', v)}
              label={tr('settings.showSpectrum')}
              searchId="showSpectrum"
              hint={tr('settings.showSpectrumHint')}
            />
            {/* Only meaningful while the quality analysis above is on — disabled (not hidden)
                when it isn't, so the option stays discoverable. */}
            <div
              data-testid="settings-auto-analyze-nested"
              className="mt-3 ml-2 border-l border-[var(--color-line-strong)] pl-[19px]"
            >
              <SettingsCheckboxField
                testid="settings-auto-analyze"
                checked={synced.autoAnalyze}
                onChange={(v) => patch('autoAnalyze', v)}
                disabled={!synced.showSpectrum}
                label={tr('settings.autoAnalyze')}
                searchId="autoAnalyze"
                hint={tr('settings.autoAnalyzeHint')}
              />
            </div>
          </div>
          <SettingsCheckboxField
            testid="settings-similar-sound"
            checked={similarOn}
            onChange={(on) => {
              const switching = on ? window.api.similar.enable() : window.api.similar.disable()
              // A failed switch has nothing to tell here: the status the main process sends shows it
              void switching.catch(() => undefined).finally(onSimilarSound)
            }}
            label={tr('settings.similarSound')}
            searchId="similarSound"
            hint={similar.hint}
            // The status line is the only place that says the engine finished, so it is not an explanation to hide
            hintAlways={!similar.explains}
            action={
              // Reserved in every state, so the ring, the tick and the retry never resize the row
              <span
                data-testid="settings-similar-slot"
                className="flex h-7 w-7 items-center justify-center"
              >
                {similar.slot}
              </span>
            }
          />
          <SettingsCheckboxField
            testid="settings-show-loudness"
            checked={synced.showLoudness}
            onChange={(v) => patch('showLoudness', v)}
            label={tr('settings.showLoudness')}
            searchId="showLoudness"
            hint={tr('settings.showLoudnessHint')}
          />
          <SettingsCheckboxField
            testid="settings-show-editor-hints"
            checked={synced.showEditorHints}
            onChange={(v) => patch('showEditorHints', v)}
            label={tr('settings.showEditorHints')}
            searchId="showEditorHints"
            hint={tr('settings.showEditorHintsHint')}
            hintAlways
          />
        </SettingsGroup>
      </SettingsSection>

      <SettingsSection eyebrow={tr('settings.editorKeyTitle')}>
        <SettingsGroup>
          <SettingsField
            label={tr('settings.keyNotation')}
            hint={tr('settings.keyNotationHint')}
            searchId="keyNotation"
          >
            <SegmentedControl
              options={['camelot', 'musical'] as const}
              value={synced.keyNotation}
              onChange={(id) => patch('keyNotation', id)}
              testidPrefix="settings-key-notation"
              label={tr('settings.keyNotation')}
              labelFor={(id) => tr(`settings.keyNotations.${id}`)}
            />
          </SettingsField>
        </SettingsGroup>
      </SettingsSection>
    </>
  )
}
