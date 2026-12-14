import { Unplug } from 'lucide-react'
import type React from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { type DjProgram, RAIL_PROGRAMS } from '../../../../shared/djProgram'
import type { Density, LanguagePref, PlaylistSource, ThemePref } from '../../../../shared/types'
import { outputChannels, useOutputDevices, useSharesRoom } from '../../lib/audioOutput'
import { isMacOS, isStoreBuild, offeredHere } from '../../lib/platform'
import type { LocalDraft, SyncedDraft } from '../../lib/settingsDraft'
import type { PatchLocal, PatchSynced } from '../../lib/settingsTabs'
import { SOURCE_READ } from '../../lib/sourcePrograms'
import { SegmentedControl } from '../SegmentedControl'
import { Select } from '../Select'
import { CheckboxRow } from './CheckboxRow'
import {
  SETTINGS_ACTION,
  SettingsCheckboxField,
  SettingsField,
  SettingsHint,
  SettingsSection,
} from './SettingsPrimitives'

const THEMES: ThemePref[] = ['system', 'light', 'dark']
const DENSITIES: Density[] = ['normal', 'compact']
const LANGUAGES: LanguagePref[] = ['system', 'en', 'es', 'de', 'fr', 'pt-BR', 'ja', 'ca', 'it']
const SOURCES: PlaylistSource[] = ['appleMusic', ...RAIL_PROGRAMS]

interface Props {
  synced: SyncedDraft
  patch: PatchSynced
  local: LocalDraft
  patchLocal: PatchLocal
  onPreviewTheme: (theme: ThemePref) => void
}

export function GeneralTab({
  synced,
  patch,
  local,
  patchLocal,
  onPreviewTheme,
}: Props): React.JSX.Element {
  const { t: tr } = useTranslation()

  const outputs = useOutputDevices()
  const saved = local.audioOutput
  // Until the first list answers, the saved device stands in as connected, so the trigger shows
  // its name from the first frame and does not change width when the list arrives.
  const devices = outputs ?? (saved ? [saved] : [])
  const away = outputs && saved && !outputs.some((d) => d.id === saved.id) ? saved : null
  const outputOptions = [
    { value: '', label: tr('settings.audioOutputSystem') },
    ...devices.map((d, i) => ({ value: d.id, label: d.label, divided: i === 0 })),
    ...(away
      ? [
          {
            value: away.id,
            label: away.label,
            icon: Unplug,
            note: tr('settings.audioOutputAway'),
            divided: devices.length === 0,
          },
        ]
      : []),
  ]

  const [roomChannels, setRoomChannels] = useState<number | null>(null)
  const roomId = saved?.id ?? ''
  // A saved device that is unplugged leaves the room on the system output, which is what has
  // to be probed: opening a context on a missing device would answer stereo.
  const probeId = away ? '' : roomId
  // biome-ignore lint/correctness/useExhaustiveDependencies: a device change (outputs) may have moved the system output onto another interface, so the probe is asked again.
  useEffect(() => {
    let alive = true
    void outputChannels(probeId).then((n) => {
      if (alive) setRoomChannels(n)
    })
    return () => {
      alive = false
    }
  }, [probeId, outputs])
  const headphones = local.headphones
  const sharesRoom = useSharesRoom(roomId)
  // Until the first list answers, the saved device stands in as connected, as in the audio output.
  const standIn =
    headphones?.kind === 'device' ? [{ id: headphones.id, label: headphones.label }] : []
  const headphoneDevices = (outputs ?? standIn).filter((d) => d.id !== saved?.id)
  const headphonesOnRoom =
    headphones?.kind === 'device' && headphones.id === saved?.id ? headphones : null
  const headphonesAway =
    outputs &&
    headphones?.kind === 'device' &&
    !headphonesOnRoom &&
    !outputs.some((d) => d.id === headphones.id)
      ? headphones
      : null
  const headphonesValue =
    headphones?.kind === 'device' ? `device:${headphones.id}` : (headphones?.kind ?? '')
  const headphonesOptions = [
    { value: '', label: tr('settings.headphonesNone') },
    {
      value: 'channels',
      label: tr('settings.headphonesChannels'),
      divided: true,
      disabled: roomChannels !== null && roomChannels < 4,
    },
    { value: 'split', label: tr('settings.headphonesSplit') },
    ...headphoneDevices.map((d, i) => ({
      value: `device:${d.id}`,
      label: d.label,
      note: sharesRoom(d.id) ? tr('settings.headphonesIsRoom') : undefined,
      divided: i === 0,
    })),
    ...(headphonesOnRoom
      ? [
          {
            value: `device:${headphonesOnRoom.id}`,
            label: headphonesOnRoom.label,
            note: tr('settings.headphonesIsRoom'),
            divided: headphoneDevices.length === 0,
          },
        ]
      : []),
    ...(headphonesAway
      ? [
          {
            value: `device:${headphonesAway.id}`,
            label: headphonesAway.label,
            icon: Unplug,
            note: tr('settings.audioOutputAway'),
            divided: headphoneDevices.length === 0,
          },
        ]
      : []),
  ]
  const chooseHeadphones = (value: string): void => {
    const id = value.slice('device:'.length)
    const device = [
      ...headphoneDevices,
      ...(headphonesAway ? [headphonesAway] : []),
      ...(headphonesOnRoom ? [headphonesOnRoom] : []),
    ].find((d) => d.id === id)
    if (value === 'channels' || value === 'split') patchLocal('headphones', { kind: value })
    else if (value.startsWith('device:') && device)
      patchLocal('headphones', { kind: 'device', id, label: device.label })
    else patchLocal('headphones', null)
  }

  const [found, setFound] = useState<Partial<Record<DjProgram, boolean>>>({})
  useEffect(() => {
    for (const p of RAIL_PROGRAMS)
      SOURCE_READ[p].available().then((ok) => setFound((was) => ({ ...was, [p]: ok })))
  }, [])
  const unavailable: Record<PlaylistSource, boolean> = {
    appleMusic: !isMacOS(),
    rekordbox: found.rekordbox !== true,
    engine: found.engine !== true,
    traktor: found.traktor !== true,
    serato: found.serato !== true,
    virtualdj: found.virtualdj !== true,
  }
  const reason: Record<PlaylistSource, string | undefined> = {
    appleMusic: unavailable.appleMusic ? tr('settings.sourceAppleMusicUnavailable') : undefined,
    rekordbox: found.rekordbox === false ? tr('settings.sourceRekordboxUnavailable') : undefined,
    engine: found.engine === false ? tr('settings.sourceEngineUnavailable') : undefined,
    traktor: found.traktor === false ? tr('settings.sourceTraktorUnavailable') : undefined,
    serato: found.serato === false ? tr('settings.sourceSeratoUnavailable') : undefined,
    virtualdj: found.virtualdj === false ? tr('settings.sourceVirtualdjUnavailable') : undefined,
  }

  return (
    <>
      <SettingsSection first>
        <div className="flex flex-col gap-5">
          <SettingsField label={tr('settings.theme')} searchId="theme">
            <SegmentedControl
              options={THEMES}
              value={synced.theme}
              onChange={(id) => {
                patch('theme', id)
                onPreviewTheme(id)
              }}
              testidPrefix="settings-theme"
              compact
              label={tr('settings.theme')}
              labelFor={(id) => tr(`settings.themes.${id}`)}
            />
          </SettingsField>

          <SettingsField
            label={tr('settings.density')}
            hint={tr('settings.densityHint')}
            searchId="density"
          >
            <SegmentedControl
              options={DENSITIES}
              value={synced.density}
              onChange={(id) => patch('density', id)}
              testidPrefix="settings-density"
              compact
              label={tr('settings.density')}
              labelFor={(id) => tr(`settings.densities.${id}`)}
            />
          </SettingsField>

          <SettingsField label={tr('settings.language')} searchId="language">
            <Select
              testid="settings-language"
              portal
              label={tr('settings.language')}
              value={synced.language}
              onChange={(id) => patch('language', id as LanguagePref)}
              options={LANGUAGES.map((id) => ({
                value: id,
                label: id === 'ja' ? '日本語' : tr(`settings.languages.${id}`),
              }))}
            />
          </SettingsField>

          <SettingsField label={tr('settings.audioOutput')} searchId="audioOutput">
            <Select
              testid="settings-audio-output"
              portal
              label={tr('settings.audioOutput')}
              value={saved?.id ?? ''}
              onChange={(id) => {
                const device = [...devices, ...(away ? [away] : [])].find((d) => d.id === id)
                patchLocal('audioOutput', id === '' || !device ? null : { id, label: device.label })
              }}
              options={outputOptions}
            />
          </SettingsField>

          <SettingsField label={tr('settings.headphones')} searchId="headphones">
            <Select
              testid="settings-headphones"
              portal
              label={tr('settings.headphones')}
              value={headphonesValue}
              onChange={chooseHeadphones}
              options={headphonesOptions}
            />
          </SettingsField>
        </div>
      </SettingsSection>

      {/* Its own section, with the rule and eyebrow every other block on this tab has:
        dropped in bare it sat under the settings-folder hint and read as an option OF
        that folder, when it is about which builds this machine installs. Machine-bound
        (see settings.ts), so it stages through patchLocal — a synced flag would drag a
        tester's laptop channel onto the machine he plays gigs from. */}
      <SettingsSection eyebrow={tr('settings.sourcesTitle')} searchId="sourcesTitle">
        <div className="flex flex-col gap-3">
          {SOURCES.filter((s) => s === 'appleMusic' || offeredHere(s)).map((source) => (
            <CheckboxRow
              key={source}
              testid={`settings-source-${source}`}
              checked={!synced.hiddenSources.includes(source) && !reason[source]}
              onChange={(shown) =>
                patch(
                  'hiddenSources',
                  shown
                    ? synced.hiddenSources.filter((s) => s !== source)
                    : [...synced.hiddenSources, source],
                )
              }
              label={tr(`settings.source.${source}`)}
              note={reason[source]}
              disabled={unavailable[source]}
            />
          ))}
          <SettingsHint data-testid="settings-sources-hint">
            {tr('settings.sourcesHint')}
          </SettingsHint>
        </div>
      </SettingsSection>

      <SettingsSection eyebrow={tr('settings.updates')} searchId="updates">
        <div className="flex flex-col gap-3">
          <SettingsCheckboxField
            testid="settings-auto-updates"
            checked={local.autoUpdates}
            onChange={(v) => patchLocal('autoUpdates', v)}
            label={tr('settings.autoUpdates')}
            searchId="autoUpdates"
            hint={tr(isStoreBuild() ? 'settings.autoUpdatesStoreHint' : 'settings.autoUpdatesHint')}
            hintAlways={isStoreBuild()}
            disabled={isStoreBuild()}
          />
          <button
            type="button"
            data-testid="settings-check-updates"
            onClick={() => void window.api.checkForUpdates()}
            disabled={isStoreBuild()}
            className={`${SETTINGS_ACTION} ml-5 self-start`}
          >
            {tr('settings.checkUpdates')}
          </button>
          <SettingsCheckboxField
            testid="settings-beta-updates"
            checked={local.betaUpdates}
            onChange={(v) => patchLocal('betaUpdates', v)}
            label={tr('settings.betaUpdates')}
            searchId="betaUpdates"
            hint={tr(isStoreBuild() ? 'settings.betaUpdatesStoreHint' : 'settings.betaUpdatesHint')}
            hintAlways={isStoreBuild()}
            disabled={isStoreBuild()}
          />
        </div>
      </SettingsSection>
    </>
  )
}
