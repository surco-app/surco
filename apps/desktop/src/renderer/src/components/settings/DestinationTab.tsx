import { AlertTriangle } from 'lucide-react'
import type React from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BACKUP_POLICIES, type BackupPolicy } from '../../../../shared/backupPolicy'
import { type DjProgram, type LibraryProgram, programsInOrder } from '../../../../shared/djProgram'
import { DESTINATIONS, fromDestination, settingsDestination } from '../../lib/destination'
import { DJ_REACH_SETTINGS, type DjReach, fromDjReach, toDjReach } from '../../lib/djReach'
import { isMacOS, isWindows, offeredHere } from '../../lib/platform'
import { LIBRARY_NAME } from '../../lib/reviewLibraries'
import type { LocalDraft, SyncedDraft } from '../../lib/settingsDraft'
import { PROGRAM_OF_ANCHOR } from '../../lib/settingsSearchIndex'
import type { PatchSynced } from '../../lib/settingsTabs'
import { DestinationPicker } from '../DestinationPicker'
import { EngineLibraryFields } from '../EngineLibraryFields'
import { MiddleTruncatedPath } from '../MiddleTruncated'
import { OutputFolderField } from '../OutputFolderField'
import { PathField } from '../PathField'
import { SegmentedControl } from '../SegmentedControl'
import { Tooltip } from '../Tooltip'
import { CheckboxRow } from './CheckboxRow'
import {
  SETTINGS_ACTION,
  SETTINGS_ICON_ACTION,
  SettingsCheckboxField,
  SettingsField,
  SettingsGroup,
  SettingsHint,
  SettingsLabel,
  SettingsSection,
} from './SettingsPrimitives'

// The grey line states what each level DOES, in one register. 'never' gets a line of
// its own rather than reusing its warning text: the amber box below already carries the
// risk, and printing the same sentence twice, stacked, read as a rendering fault.
const POLICY_HINT: Record<BackupPolicy, string> = {
  always: 'settings.originalBackupAlwaysHint',
  audioChanges: 'settings.originalBackupAudioChangesHint',
  never: 'settings.originalBackupNeverLine',
}

// Half a beat at 128 BPM (234 ms) is where this stops being a cue adjustment: past it the
// cue is nearer the next beat than its own. The slider reaches further than the presets
// so a value like the reporter's 51 ms is not the edge of the range.
const CUE_MAX_MS = 120

// What the correction defaults to the moment a DJ says his cues are off. The reporter
// arrived at 51 by ear over a long session (09/09/2026); starting anywhere else would
// make the common case a hunt through the stepper.
const CUE_DEFAULT_MS = 51

// The three answers to "where do your cues land?", in the DJ's own words. The stored
// setting is still one signed number: the sign is derived here and never typed, which is
// the whole point. He got it backwards when the UI showed him a sign to reason about
// ("you put it the other way round"), so nothing in this section names one.
//
// Measured end to end through a real conversion: a cue stored at 10000 ms comes out at
// 9949 under -51 — nearer the start, so it fires EARLIER — and at 10051 under +51. So a
// DJ reporting cues that come in EARLY needs them pushed LATER, which is the positive
// sign. The mapping below reads the opposite way round to first instinct, and that
// inversion is exactly what this control exists to hide.
type CueDirection = 'none' | 'early' | 'late'

// "Mis cues entran pronto" means they need moving later: positive.
const CUE_SIGN: Record<Exclude<CueDirection, 'none'>, number> = { early: 1, late: -1 }

const CUE_CHOICES: { id: CueDirection; labelKey: string; noteKey: string }[] = [
  { id: 'none', labelKey: 'settings.traktorCueStay', noteKey: 'settings.traktorCueStayNote' },
  { id: 'early', labelKey: 'settings.traktorCueEarly', noteKey: 'settings.traktorCueEarlyNote' },
  { id: 'late', labelKey: 'settings.traktorCueLate', noteKey: 'settings.traktorCueLateNote' },
]

// A stored POSITIVE offset is the correction for cues that came in early (it pushes them
// later), so it is the 'early' answer that reads as chosen. See CUE_SIGN above.
function cueDirection(ms: number): CueDirection {
  if (!Number.isFinite(ms) || ms === 0) return 'none'
  return ms > 0 ? 'early' : 'late'
}

interface Props {
  synced: SyncedDraft
  local: LocalDraft
  patch: PatchSynced
  onOutputDirChange: (dir: string) => void
  // Takes the folder the shared field's own picker returned; the dialog lives there so
  // neither surface reimplements the round-trip.
  onChangeEngineDir: (dir: string) => void
  onChangeTraktorNmlPath: () => void
  // A candidate collection.nml autodetection found while none is set, or, once one is,
  // the collection Traktor uses when it is another (see SettingsModal); null otherwise.
  // Never applied on its own; the user accepts it explicitly via onAcceptDetectedNmlPath.
  detectedNmlPath: string | null
  onAcceptDetectedNmlPath: () => void
  searchAnchor?: string
  initialProgram?: DjProgram
  // Where rekordbox keeps its collection on this machine, or '' when none was found.
  // Detected rather than chosen, but still changeable: a DJ whose collection lives
  // somewhere else had no way to say so.
  rekordboxCollection: string
  onChangeRekordboxDbPath: () => void
  onChangeVirtualdjDir: () => void
}

// Where a conversion ends up: the output folder, the destination radio (folder /
// Apple Music / beside the original / overwrite) and how far each DJ program is
// reached. Split from the Conversion tab, which keeps everything that defines the file
// itself — the format chosen there still gates the choices here (FLAC pins the folder).
export function DestinationTab(props: Props): React.JSX.Element {
  return <OutputSettings {...props} part="output" />
}

export function ProgramsTab(props: Props): React.JSX.Element {
  return <OutputSettings {...props} part="programs" />
}

function OutputSettings({
  part,
  synced,
  local,
  patch,
  onOutputDirChange,
  onChangeEngineDir,
  onChangeTraktorNmlPath,
  detectedNmlPath,
  onAcceptDetectedNmlPath,
  rekordboxCollection,
  onChangeRekordboxDbPath,
  onChangeVirtualdjDir,
  searchAnchor,
  initialProgram,
}: Props & { part: 'output' | 'programs' }): React.JSX.Element {
  const { t: tr } = useTranslation()
  const [program, setProgram] = useState<DjProgram>(
    () =>
      ((searchAnchor && PROGRAM_OF_ANCHOR[searchAnchor]) ||
        initialProgram ||
        PROGRAM_TABS.find((p) => {
          const keys = DJ_REACH_SETTINGS[p]
          return synced[keys.sync] || synced[keys.add]
        })) ??
      PROGRAM_TABS[0],
  )
  const [seenAnchor, setSeenAnchor] = useState(searchAnchor)
  if (searchAnchor !== seenAnchor) {
    setSeenAnchor(searchAnchor)
    const found = searchAnchor && PROGRAM_OF_ANCHOR[searchAnchor]
    if (found) setProgram(found)
  }
  const panel = (p: DjProgram) => ({
    'data-testid': `settings-program-${p}`,
    hidden: program !== p,
  })
  const [completeCount, setCompleteCount] = useState<number | null>(null)
  const [completeCountFailed, setCompleteCountFailed] = useState(false)
  // One signed number still drives the whole section, clamped so a value from an older
  // build cannot step out of range. The DJ never sees this sign: the choice below carries
  // the direction and the stepper only ever shows its magnitude.
  const stored = Math.max(
    -CUE_MAX_MS,
    Math.min(CUE_MAX_MS, Math.round(Number(synced.traktorCueOffsetMs)) || 0),
  )
  const direction = cueDirection(stored)
  const magnitude = Math.abs(stored)
  // 'never' dims the limits rather than hiding them: they still govern what is already
  // stored, and a control that vanishes reads as having discarded it.
  const backupOff = synced.backupPolicy === 'never'
  // FLAC can't go to Apple Music, so the destination is pinned to the output folder
  // while it's the format. Otherwise the stored booleans map onto the single radio choice.
  // Main reads the same choice, so the options greyed out under it do not act either.
  const flacOnly = synced.outputFormat === 'flac'
  const destination = settingsDestination(synced, isMacOS())
  function chooseDestination(d: (typeof DESTINATIONS)[number]): void {
    const next = fromDestination(d)
    patch('addToAppleMusic', next.addToAppleMusic)
    patch('keepOutputCopy', next.keepOutputCopy)
    patch('overwriteOriginal', next.overwriteOriginal)
    patch('convertBesideOriginal', next.convertBesideOriginal)
  }
  // The folder is a detail OF the "Output folder" choice, so it renders under that
  // radio (via the picker's details slot) instead of floating above the group like an
  // unrelated global path — under Apple Music or overwrite there is no folder copy for
  // it to describe.
  const folderDetail = (
    <OutputFolderField
      value={local.outputDir}
      onChange={onOutputDirChange}
      testid="settings-output"
    />
  )

  return (
    <>
      {part === 'output' && (
        <SettingsField label={tr('settings.destination')} searchId="destination">
          <DestinationPicker
            destinations={DESTINATIONS.filter((d) => isMacOS() || d !== 'appleMusic')}
            value={destination}
            onChange={chooseDestination}
            flacOnly={flacOnly}
            keepOutputCopy={synced.keepOutputCopy}
            testidPrefix="settings-destination"
            radioName="destination"
            details={{ folder: folderDetail }}
          />
        </SettingsField>
      )}
      {part === 'output' && (
        <SettingsSection>
          <SettingsGroup>
            <SettingsCheckboxField
              testid="settings-clear-list-after-convert"
              checked={synced.clearListAfterConvert}
              onChange={(v) => patch('clearListAfterConvert', v)}
              label={tr('settings.clearListAfterConvert')}
              hint={tr('settings.clearListAfterConvertHint')}
              searchId="clearListAfterConvert"
            />
            <SettingsCheckboxField
              testid="settings-remove-source"
              checked={synced.removeSourceAfterOutput}
              onChange={(v) => patch('removeSourceAfterOutput', v)}
              label={tr('settings.removeSourceAfterOutput')}
              hint={tr(
                backupOff
                  ? 'settings.removeSourceAfterOutputNeverHint'
                  : isWindows()
                    ? 'settings.removeSourceAfterOutputHintWin'
                    : 'settings.removeSourceAfterOutputHint',
              )}
              hintAlways={backupOff}
              disabled={destination !== 'folder'}
              searchId="removeSourceAfterOutput"
            />
          </SettingsGroup>
        </SettingsSection>
      )}
      {part === 'programs' && (
        <>
          {/* Independent of the destination radio above: Traktor sync patches cue points
          into collection.nml as a side effect of conversion, wherever the file ends up —
          it isn't itself a place the converted file goes. Empty path means the feature
          is off (see settings.ts), so this is the only control that turns it on. */}
          <SegmentedControl
            options={PROGRAM_TABS.filter(offeredHere)}
            value={program}
            onChange={setProgram}
            testidPrefix="settings-programs"
            labelFor={(p) => LIBRARY_NAME[p]}
            label={tr('settings.tabs.programs')}
            className="mb-5"
            fill
          />
          <div {...panel('traktor')}>
            <SettingsSection eyebrow={tr('settings.traktorSync')} searchId="traktorSync" first>
              {/* No htmlFor: the value below is a read-only display, not a form control, so
            there is nothing for a label to focus. */}
              <SettingsLabel searchId="traktorNmlPath">
                {tr('settings.traktorNmlPath')}
              </SettingsLabel>
              <div className="mt-2">
                <PathField
                  value={local.traktorNmlPath}
                  onChange={onChangeTraktorNmlPath}
                  testid="settings-traktor-nml"
                  emptyLabel={tr('settings.traktorNmlPathEmpty')}
                />
              </div>
              <SettingsHint className="mt-2">{tr('settings.traktorNmlPathHint')}</SettingsHint>
              {/* Never applied without this explicit click — autodetection only proposes,
            it must never silently pick a version folder or write to it. */}
              {!local.traktorNmlPath && detectedNmlPath && (
                <div
                  data-testid="settings-traktor-nml-detected"
                  className="mt-3 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0 flex-1">
                    <p
                      data-testid="settings-traktor-nml-detected-path"
                      className="truncate text-sm"
                    >
                      <Tooltip label={detectedNmlPath} />
                      <MiddleTruncatedPath path={detectedNmlPath} />
                    </p>
                    <SettingsHint always>{tr('settings.traktorNmlPathDetectedHint')}</SettingsHint>
                  </div>
                  <button
                    type="button"
                    data-testid="settings-traktor-nml-use-detected"
                    onClick={onAcceptDetectedNmlPath}
                    className={`${SETTINGS_ACTION} shrink-0`}
                  >
                    {tr('settings.traktorNmlPathUseDetected')}
                  </button>
                </div>
              )}
              {local.traktorNmlPath &&
                detectedNmlPath &&
                detectedNmlPath !== local.traktorNmlPath && (
                  <div
                    data-testid="settings-traktor-nml-mismatch"
                    className="mt-3 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-1.5 text-sm text-warn">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        {tr('settings.traktorNmlPathOther')}
                      </p>
                      <p className="truncate text-sm">
                        <Tooltip label={detectedNmlPath} />
                        <MiddleTruncatedPath path={detectedNmlPath} />
                      </p>
                    </div>
                    <button
                      type="button"
                      data-testid="settings-traktor-nml-use-traktor"
                      onClick={onAcceptDetectedNmlPath}
                      className={`${SETTINGS_ACTION} shrink-0`}
                    >
                      {tr('settings.traktorNmlPathUseTraktor')}
                    </button>
                  </div>
                )}
              {/* One three-state control per program, and the only thing that turns it on or
            off: leave the collection alone, update it, or update it and add new tracks.
            Emptying the path used to be what turned the sync off — an invisible side
            effect nobody guesses, and the opposite of how the rest of this screen works.
            Disabled rather than hidden while no collection is set, so the feature never
            looks like it does not exist; the hint below says what is missing. It sits under
            the collection that enables it, so the DJ never meets a dead control first. */}
              <div className="mt-5">
                <DjReachRow
                  program="traktor"
                  label={tr('settings.syncTraktor')}
                  synced={synced}
                  patch={patch}
                  disabled={!local.traktorNmlPath}
                />
                <SettingsHint className="mt-2" always={!local.traktorNmlPath}>
                  {local.traktorNmlPath
                    ? tr('settings.syncTraktorHint')
                    : tr('settings.syncTraktorIdle')}
                </SettingsHint>
              </div>
              {/* One signed row, not a question plus a size. Splitting the sign from the
            magnitude cost four controls for one number — a question to pick the
            direction, an unsigned row to pick the size, a slider, and a sentence to read
            the result back — and made the least-used setting in Output the largest. A
            button labelled "-25 ms" carries the whole decision, and "No adjustment" is
            the middle of the row rather than an answer of its own.

            Always rendered, never conditionally mounted: a control that appears and
            disappears leaves the user unable to tell whether the setting exists at all.
            Without a collection it is disabled and the hint says what is missing. */}
              <div className="mt-6">
                <SettingsLabel searchId="traktorCueOffset">
                  {tr('settings.traktorCueOffset')}
                </SettingsLabel>
                <p className="mt-1 text-sm text-fg-muted">{tr('settings.traktorCueQuestion')}</p>

                {/* Radios, not a row of signed buttons: the DJ answers what he HEARS and Surco
              derives the sign. The previous row asked him to know which way a negative
              number moves a cue, and he guessed wrong. */}
                <div className="mt-3 flex flex-col gap-0.5">
                  {CUE_CHOICES.map(({ id, labelKey, noteKey }) => {
                    const chosen = direction === id
                    return (
                      // A real radio input rather than a button wearing the role: it brings
                      // arrow-key navigation and the group semantics for free, and the visible
                      // dot is drawn beside it with the input itself kept off-screen but
                      // focusable, so the ring still follows the keyboard.
                      <label
                        key={id}
                        className="flex cursor-pointer items-center gap-2.5 rounded-lg px-1 py-1.5 hover:bg-[var(--color-hover)]/30 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--color-accent)]"
                      >
                        <input
                          type="radio"
                          name="settings-cue-direction"
                          data-testid={`settings-cue-dir-${id}`}
                          checked={chosen}
                          onChange={() =>
                            patch(
                              'traktorCueOffsetMs',
                              id === 'none'
                                ? '0'
                                : String(CUE_SIGN[id] * (magnitude || CUE_DEFAULT_MS)),
                            )
                          }
                          className="peer sr-only"
                        />
                        <span
                          aria-hidden="true"
                          className={`size-[15px] shrink-0 rounded-full border ${
                            chosen
                              ? 'border-[5px] border-[var(--color-accent)]'
                              : 'border-[1.5px] border-[var(--color-line-strong)]'
                          }`}
                        />
                        <span className="text-sm text-fg">
                          {tr(labelKey)}
                          <span className="text-fg-muted"> · {tr(noteKey)}</span>
                        </span>
                      </label>
                    )
                  })}
                </div>

                {/* Always the magnitude, never the stored sign: a "-51" beside a choice that
              already says "early" is the double negative this redesign removes. Stepping
              keeps the chosen direction, so the amount can never cross zero and flip it
              under a DJ who was only making the correction smaller. */}
                <div className="mt-3 flex items-center gap-2 border-t border-[var(--color-line)] pt-3">
                  <span className="mr-2 text-sm text-fg-muted">
                    {tr('settings.traktorCueAmount')}
                  </span>
                  <button
                    type="button"
                    data-testid="settings-cue-amount-down"
                    aria-label={tr('settings.traktorCueAmountDown')}
                    disabled={direction === 'none' || magnitude <= 1}
                    onClick={() => patch('traktorCueOffsetMs', String(stored - Math.sign(stored)))}
                    className={SETTINGS_ICON_ACTION}
                  >
                    −
                  </button>
                  <span
                    data-testid="settings-cue-amount"
                    className="min-w-14 text-center text-sm tabular-nums text-fg"
                  >
                    {magnitude} ms
                  </span>
                  <button
                    type="button"
                    data-testid="settings-cue-amount-up"
                    aria-label={tr('settings.traktorCueAmountUp')}
                    disabled={direction === 'none' || magnitude >= CUE_MAX_MS}
                    onClick={() => patch('traktorCueOffsetMs', String(stored + Math.sign(stored)))}
                    className={SETTINGS_ICON_ACTION}
                  >
                    +
                  </button>
                </div>

                <SettingsHint className="mt-2">{tr('settings.traktorCueOffsetHint')}</SettingsHint>
              </div>
            </SettingsSection>
            {/* rekordbox keeps its collection in one fixed place per platform, so there is
          nothing to point at and the three-state control is the whole setup — the path
          below is shown only so the user can see which collection is being written to. */}
          </div>
          <div {...panel('rekordbox')}>
            <SettingsSection eyebrow={tr('settings.rekordboxSync')} searchId="rekordboxSync" first>
              <SettingsLabel searchId="rekordboxDbPath">
                {tr('settings.rekordboxDbPath')}
              </SettingsLabel>
              <div className="mt-2">
                <PathField
                  value={rekordboxCollection}
                  onChange={onChangeRekordboxDbPath}
                  testid="settings-rekordbox-db"
                  emptyLabel={tr('settings.traktorNmlPathEmpty')}
                />
              </div>
              <SettingsHint className="mt-2">{tr('settings.rekordboxDbPathHint')}</SettingsHint>
              <div className="mt-5">
                <DjReachRow
                  program="rekordbox"
                  label={tr('settings.syncRekordbox')}
                  synced={synced}
                  patch={patch}
                  disabled={!rekordboxCollection}
                />
                <SettingsHint className="mt-2" always={!rekordboxCollection}>
                  {rekordboxCollection
                    ? tr('settings.syncRekordboxHint')
                    : tr('settings.syncRekordboxIdle')}
                </SettingsHint>
              </div>
              <CheckboxRow
                testid="settings-complete-cues"
                className="mt-4"
                checked={synced.completeCuesOnClose}
                disabled={!rekordboxCollection && !synced.completeCuesOnClose}
                onChange={(v) => {
                  setCompleteCountFailed(false)
                  if (!v) {
                    setCompleteCount(null)
                    patch('completeCuesOnClose', false)
                    return
                  }
                  void window.api
                    .rekordboxCountCompletable()
                    .then(setCompleteCount)
                    .catch((e: unknown) => {
                      window.api.logError(
                        `rekordbox cues: completable count failed (${e instanceof Error ? e.message : String(e)})`,
                      )
                      setCompleteCountFailed(true)
                    })
                }}
                label={tr('settings.completeCues')}
              />
              {completeCountFailed && (
                <p data-testid="settings-complete-cues-failed" className="mt-2 text-xs text-warn">
                  {tr('settings.completeCuesFailed')}
                </p>
              )}
              {completeCount !== null && (
                <div data-testid="settings-complete-cues-confirm" className="mt-2 text-xs">
                  <p className="text-fg">
                    {tr('settings.completeCuesCount', { count: completeCount })}
                  </p>
                  <div className="mt-2 flex justify-end gap-4">
                    <button
                      type="button"
                      data-testid="settings-complete-cues-no"
                      onClick={() => setCompleteCount(null)}
                      className="press rounded px-2 py-1 text-fg-muted hover:bg-[var(--color-hover)]"
                    >
                      {tr('settings.completeCuesNo')}
                    </button>
                    <button
                      type="button"
                      data-testid="settings-complete-cues-yes"
                      onClick={() => {
                        patch('completeCuesOnClose', true)
                        setCompleteCount(null)
                      }}
                      className={SETTINGS_ACTION}
                    >
                      {tr('settings.completeCuesYes')}
                    </button>
                  </div>
                </div>
              )}
              <SettingsHint className="mt-2">{tr('settings.completeCuesHint')}</SettingsHint>
            </SettingsSection>
            {/* The library folder says which Engine database Surco reads and
          writes; the three-state control decides whether rows that point at a converted
          file's original move onto the new file, and whether new tracks are added too. */}
          </div>
          <div {...panel('engine')}>
            <SettingsSection eyebrow={tr('settings.engineSync')} searchId="engineSync" first>
              <div className="mb-4">
                <EngineLibraryFields
                  libraryDir={local.engineLibraryDir}
                  onLibraryDirChange={onChangeEngineDir}
                  testidPrefix="settings-engine"
                />
              </div>
              <DjReachRow
                program="engine"
                label={tr('settings.syncEngineDj')}
                synced={synced}
                patch={patch}
              />
              <SettingsHint className="mt-2">{tr('settings.syncEngineDjHint')}</SettingsHint>
            </SettingsSection>
          </div>
          <div {...panel('serato')}>
            <SeratoSection synced={synced} patch={patch} />
          </div>
          {offeredHere('virtualdj') && (
            <div {...panel('virtualdj')}>
              <SettingsSection
                eyebrow={tr('settings.virtualdjLibrary')}
                searchId="virtualdjLibrary"
                first
              >
                <SettingsLabel searchId="virtualdjLibraryDir">
                  {tr('settings.virtualdjLibraryDir')}
                </SettingsLabel>
                <div className="mt-2">
                  <PathField
                    value={local.virtualdjLibraryDir}
                    onChange={onChangeVirtualdjDir}
                    testid="settings-virtualdj-dir"
                    emptyLabel={tr('settings.virtualdjLibraryDirEmpty')}
                  />
                </div>
                <SettingsHint className="mt-2">
                  {tr('settings.virtualdjLibraryDirHint')}
                </SettingsHint>
                <VirtualdjReach synced={synced} patch={patch} />
              </SettingsSection>
            </div>
          )}
        </>
      )}
      {part === 'output' && (
        <>
          {/* Not a detail of the overwrite radio, which is where this started: Originals also
          fills from a format change and from a delete on a volume with no OS Trash, and
          hanging the setting off one destination left the other two paths ignoring it
          while the control was not even on screen. Its own section, always reachable. */}
          <SettingsSection eyebrow={tr('settings.originals')} searchId="originals">
            <SettingsHint className="-mt-1 mb-3">{tr('settings.originalsHint')}</SettingsHint>
            <SettingsLabel className="mb-2" searchId="originalBackup">
              {tr('settings.originalBackup')}
            </SettingsLabel>
            <SegmentedControl
              options={BACKUP_POLICIES}
              value={synced.backupPolicy}
              onChange={(id) => patch('backupPolicy', id)}
              testidPrefix="settings-backup"
              label={tr('settings.originalBackup')}
              labelFor={(id) => tr(`settings.originalBackupPolicies.${id}`)}
            />
            {/* What this level costs, rather than one sentence covering all three: the choice
            IS the trade-off, so the line has to move with it. */}
            <SettingsHint className="mt-2.5" data-testid="settings-backup-hint">
              {tr(POLICY_HINT[synced.backupPolicy])}
            </SettingsHint>
            {/* Only 'never' can cost a file, and the word alone doesn't say so — least of all
            for the NAS delete, the one case where nothing else would have kept a copy.
            Amber, not danger red: switching it off is a legitimate choice, not a mistake. */}
            {synced.backupPolicy === 'never' && (
              <div
                data-testid="settings-backup-warning"
                className="mt-2.5 flex items-start gap-2 rounded-lg border border-[color-mix(in_srgb,var(--color-warn)_22%,transparent)] bg-[color-mix(in_srgb,var(--color-warn)_10%,transparent)] px-2.5 py-2"
              >
                <AlertTriangle
                  className="mt-px h-3.5 w-3.5 shrink-0 text-warn"
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
                <p className="text-xs leading-relaxed text-warn">
                  {tr('settings.originalBackupNeverHint')}
                </p>
              </div>
            )}

            {/* Disabled rather than hidden under 'never' (Settings' own rule), and for a
            reason the hint states: they still govern the copies already stored. Turning
            the feature off must never read as having discarded them. */}
            <div className="mt-5 flex gap-4">
              <div className="flex-1">
                <SettingsLabel htmlFor="backup-days" className="mb-2">
                  {tr('settings.originalBackupDays')}
                </SettingsLabel>
                <div className="flex items-center gap-2">
                  <LimitInput
                    id="backup-days"
                    data-testid="settings-backup-days"
                    min={1}
                    max={365}
                    value={synced.backupRetentionDays}
                    disabled={backupOff}
                    onCommit={(n) => patch('backupRetentionDays', n)}
                    className="w-20 rounded-lg border border-[var(--color-line)] bg-[var(--color-field)] px-2.5 py-1.5 text-sm text-fg tabular-nums disabled:opacity-40"
                  />
                  <span className="text-xs text-fg-dim">
                    {tr('settings.originalBackupDaysUnit')}
                  </span>
                </div>
              </div>
              <div className="flex-1">
                <SettingsLabel htmlFor="backup-gb" className="mb-2">
                  {tr('settings.originalBackupSize')}
                </SettingsLabel>
                <div className="flex items-center gap-2">
                  <LimitInput
                    id="backup-gb"
                    data-testid="settings-backup-gb"
                    min={0.1}
                    max={1024}
                    // "any", not a step: with min=0.1 a step of 0.5 makes the valid values
                    // 0.1, 0.6, 1.1 … so the default of 10 failed the browser's own
                    // constraint check and silently blocked the form from submitting —
                    // Save did nothing at all, on a field the user had not even touched.
                    step="any"
                    value={synced.backupMaxGb}
                    disabled={backupOff}
                    onCommit={(n) => patch('backupMaxGb', n)}
                    className="w-20 rounded-lg border border-[var(--color-line)] bg-[var(--color-field)] px-2.5 py-1.5 text-sm text-fg tabular-nums disabled:opacity-40"
                  />
                  <span className="text-xs text-fg-dim">GB</span>
                </div>
              </div>
            </div>
            <SettingsHint className="mt-2.5" always={backupOff}>
              {backupOff
                ? tr('settings.originalBackupLimitsKept')
                : tr('settings.originalBackupLimitsHint')}
            </SettingsHint>
          </SettingsSection>
        </>
      )}
    </>
  )
}

function SeratoSection({
  synced,
  patch,
}: {
  synced: SyncedDraft
  patch: PatchSynced
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const [found, setFound] = useState(false)
  useEffect(() => {
    void window.api.dj.available('serato').then(setFound, () => {})
  }, [])
  return (
    <SettingsSection eyebrow={tr('settings.seratoSync')} searchId="seratoSync" first>
      <DjReachRow
        program="serato"
        label={tr('settings.syncSerato')}
        synced={synced}
        patch={patch}
        disabled={!found && !synced.syncSerato && !synced.addToSerato}
      />
      <SettingsHint className="mt-2" always={!found}>
        {found ? tr('settings.syncSeratoHint') : tr('settings.syncSeratoIdle')}
      </SettingsHint>
    </SettingsSection>
  )
}

function VirtualdjReach({
  synced,
  patch,
}: {
  synced: SyncedDraft
  patch: PatchSynced
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const [found, setFound] = useState(false)
  useEffect(() => {
    void window.api.dj.available('virtualdj').then(setFound, () => {})
  }, [])
  return (
    <div className="mt-4">
      <DjReachRow
        program="virtualdj"
        label={tr('settings.syncVirtualdj')}
        synced={synced}
        patch={patch}
        disabled={!found && !synced.syncVirtualdj && !synced.addToVirtualdj}
      />
      <SettingsHint className="mt-2" always={!found}>
        {found ? tr('settings.syncVirtualdjHint') : tr('settings.syncVirtualdjIdle')}
      </SettingsHint>
    </div>
  )
}

const DJ_REACHES: readonly DjReach[] = ['off', 'update', 'add']

const PROGRAM_TABS = programsInOrder(['traktor', 'rekordbox', 'engine', 'serato', 'virtualdj'])

function DjReachRow({
  program,
  label,
  synced,
  patch,
  disabled = false,
}: {
  program: LibraryProgram
  label: string
  synced: SyncedDraft
  patch: PatchSynced
  disabled?: boolean
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const keys = DJ_REACH_SETTINGS[program]
  const value = toDjReach(synced[keys.sync], synced[keys.add])
  return (
    <fieldset
      data-testid={`settings-reach-${program}`}
      disabled={disabled}
      className="min-w-0 disabled:cursor-not-allowed disabled:opacity-40"
    >
      <SettingsLabel className="mb-2">{label}</SettingsLabel>
      <SegmentedControl
        options={DJ_REACHES}
        value={value}
        onChange={(reach) => {
          const next = fromDjReach(reach)
          patch(keys.sync, next.sync)
          patch(keys.add, next.add)
        }}
        testidPrefix={`settings-reach-${program}`}
        label={label}
        labelFor={(reach) => tr(`settings.djReach.${reach}`)}
      />
      {value === 'add' && (
        <SettingsHint className="mt-2" data-testid={`settings-reach-${program}-add-hint`} always>
          {tr('settings.djReachAddHint')}
        </SettingsHint>
      )}
    </fieldset>
  )
}

// A backup limit typed by hand. Clearing the field to type a new number must not stage
// 0: the save clamps it to the floor (one day, 0.1 GB) and the next sweep deletes every
// older backup. Only a real number is staged; an empty field shows the value back on blur.
function LimitInput({
  value,
  onCommit,
  ...rest
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> & {
  value: number
  onCommit: (n: number) => void
}): React.JSX.Element {
  const [text, setText] = useState<string | null>(null)
  return (
    <input
      {...rest}
      type="number"
      value={text ?? value}
      onChange={(e) => {
        const v = e.target.value
        setText(v)
        if (v.trim() !== '' && Number.isFinite(Number(v))) onCommit(Number(v))
      }}
      onBlur={() => setText(null)}
    />
  )
}
