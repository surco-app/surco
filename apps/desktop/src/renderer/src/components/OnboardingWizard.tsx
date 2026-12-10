import { AudioLines, CirclePlus } from 'lucide-react'
import type React from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LIBRARY_PROGRAMS, type LibraryProgram, PROGRAM_CAN } from '../../../shared/djProgram'
import type { Settings } from '../../../shared/types'
import { useScrollAffordance } from '../hooks/useScrollAffordance'
import { useStableCallback } from '../hooks/useStableCallback'
import { type DESTINATIONS, fromDestination, toDestination } from '../lib/destination'
import { type DetectedDjLibrary, detectedDjLibraries } from '../lib/djLibraries'
import { DJ_REACH_SETTINGS, toDjReach } from '../lib/djReach'
import {
  type AudioIntent,
  buildAdoptedPatch,
  buildOnboardingPatch,
  groupingFieldPatch,
  programChoicePatch,
  seedAudioIntents,
  shouldShowOnboarding,
} from '../lib/onboarding'
import { isMacOS } from '../lib/platform'
import { formatKHz } from '../lib/quality'
import { type LocalDraft, pickLocal, pickSynced, type SyncedDraft } from '../lib/settingsDraft'
import { AutoMatchControl } from './AutoMatchControl'
import { DestinationPicker } from './DestinationPicker'
import { DiscogsTokenField } from './DiscogsTokenField'
import { EngineLibraryFields } from './EngineLibraryFields'
import { FormatSettingControl } from './FormatSettingControl'
import { InfoTip } from './InfoTip'
import { MiddleTruncatedPath } from './MiddleTruncated'
import { OutputFolderField } from './OutputFolderField'
import { SearchProvidersControl } from './SearchProvidersControl'
import { Tooltip } from './Tooltip'
import { useFocusTrap } from './useFocusTrap'

// The optional audio intents, in the order they're offered. Correct metadata is the
// product's core, so it's shown as an always-on row above these rather than a choice.
const AUDIO_INTENTS: AudioIntent[] = ['restore', 'level', 'quality']
// Only what shapes the first import (search sources + auto-match, output format +
// destination) plus the two questions that tailor the editor to the DJ: whether they
// group their music, which decides if the grouping field is in the form at all, and what
// they do with the audio. Naming, genre presets and the fields editor are power-user
// tuning that lives in Settings — every extra question here delays the first drop of files.
const AFTER_PROGRAMS = ['grouping', 'format', 'audio', 'search'] as const
type Step = 'mac' | 'thisMac' | 'welcome' | 'djLibraries' | (typeof AFTER_PROGRAMS)[number]

const STEP_TITLES: Record<Exclude<Step, 'mac' | 'thisMac' | 'welcome'>, string> = {
  djLibraries: 'onboarding.djLibrariesTitle',
  grouping: 'onboarding.groupingTitle',
  format: 'onboarding.formatTitle',
  audio: 'onboarding.audioTitle',
  search: 'settings.searchProviders',
}
const PRESELECTED = new Set<DetectedDjLibrary['id']>(['rekordbox', 'traktor'])

const onlyRead = (library: DetectedDjLibrary): boolean => !PROGRAM_CAN[library.id].reach
const WIZARD_DESTINATIONS = ['folder', 'beside', 'appleMusic'] as const
// One height for every step: a body that grew with its content pushed the footer down on
// the longer steps and moved Next under the pointer. A long step scrolls inside it.
const STEP_BODY_HEIGHT = 'min(70vh, 592px)'

interface Props {
  settings: Settings
  onFinish: (patch: Partial<Settings>) => void
  onSettingsReplaced?: (settings: Settings) => void
}

export function OnboardingWizard({
  settings,
  onFinish,
  onSettingsReplaced,
}: Props): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  // Read at render (not module load) like the rest of the tree; Apple Music is the one
  // destination that only exists on macOS.
  const isMac = isMacOS()
  const [step, setStep] = useState(0)
  const [dir, setDir] = useState<'forward' | 'back' | null>(null)
  const [asksMac] = useState(() => shouldShowOnboarding(settings))
  const [otherMac, setOtherMac] = useState(false)
  const [adoptedDir, setAdoptedDir] = useState<string | null>(null)
  const [folderProblem, setFolderProblem] = useState<'empty' | 'failed' | null>(null)
  // The same two staged drafts the Settings modal keeps: every field the wizard offers
  // exists in Settings too, so staging them in the shared shape means the seeding and
  // the save serialization can never diverge between the two surfaces.
  const [synced, setSynced] = useState<SyncedDraft>(() => pickSynced(settings))
  const [local, setLocal] = useState<LocalDraft>(() => pickLocal(settings))
  // Seeded once from the settings the wizard opened with; kept so finish can diff
  // what the DJ actually toggled (a re-run only applies those changes).
  const [seededIntents] = useState<AudioIntent[]>(() => seedAudioIntents(settings))
  const [audioIntents, setAudioIntents] = useState<AudioIntent[]>(seededIntents)
  const dialogRef = useRef<HTMLDivElement>(null)
  const nextRef = useRef<HTMLButtonElement>(null)
  useFocusTrap(dialogRef)
  useEffect(() => {
    nextRef.current?.focus()
  }, [])

  // The collection step only exists for a DJ who actually runs one of these programs, so
  // the wizard's length is decided by what was found rather than fixed — a user with no DJ
  // software still finishes on the last step, with no empty step and no gap in the count.
  const [djLibraries, setDjLibraries] = useState<DetectedDjLibrary[]>([])
  const [firstPick] = useState(() =>
    LIBRARY_PROGRAMS.every(
      (p) => !settings[DJ_REACH_SETTINGS[p].sync] && !settings[DJ_REACH_SETTINGS[p].add],
    ),
  )
  const [tokenOpen, setTokenOpen] = useState(() => settings.discogsToken !== '')
  // The body keeps one height while a step's own choices grow or shrink what is inside
  // it, so those choices recompute the fade along with the step.
  const { ref: bodyRef, moreBelow } = useScrollAffordance([
    step,
    synced,
    local,
    audioIntents,
    tokenOpen,
    otherMac,
    djLibraries,
  ])
  // A detection landing after the user moved on would grow the wizard under them (the
  // count jumps and Finish turns into Next), so from the second step on the length holds.
  const movedOn = useRef(false)
  if (step > (asksMac ? 1 : 0)) movedOn.current = true
  useEffect(() => {
    Promise.all([
      window.api.rekordboxCollection(),
      window.api.dj.available('engine'),
      window.api.detectTraktorNmlPath(),
      window.api.dj.available('serato'),
      window.api.dj.available('virtualdj'),
    ])
      .then(([rekordbox, engine, traktor, serato, virtualdj]) =>
        detectedDjLibraries({
          rekordbox,
          engine: engine ? settings.engineLibraryDir : '',
          traktor: traktor ?? '',
          ...(serato ? { serato: true as const } : {}),
          virtualdj: virtualdj ? settings.virtualdjLibraryDir : '',
        }),
      )
      // A probe that fails only means there is no collections step to offer.
      .catch((): DetectedDjLibrary[] => [])
      .then((found) => {
        if (movedOn.current) return
        setDjLibraries(found)
      })
  }, [settings.engineLibraryDir, settings.virtualdjLibraryDir])
  const STEPS: readonly Step[] =
    adoptedDir !== null
      ? ['welcome', 'mac', 'thisMac']
      : [
          'welcome',
          ...(asksMac ? (['mac'] as const) : []),
          ...(djLibraries.length > 0 ? (['djLibraries'] as const) : []),
          ...AFTER_PROGRAMS,
        ]

  // Each step change lands the focus on the new step's heading: Back hides on the first
  // step and the focus was left on a control nobody can see, and a focused heading is also
  // what makes VoiceOver announce the step. The mount focuses Next instead. The grouping step is
  // one text field named by that heading, so the focus goes to the field: what the DJ
  // types lands in it, and VoiceOver reads the same title.
  const shownStep = useRef(step)
  useEffect(() => {
    if (shownStep.current === step) return
    shownStep.current = step
    const dialog = dialogRef.current
    const target =
      dialog?.querySelector<HTMLElement>('#onboarding-grouping') ??
      dialog?.querySelector<HTMLElement>('#onboarding-step-title')
    target?.focus()
  }, [step])

  const isLast = step === STEPS.length - 1
  const discogsOn = synced.searchProviders.includes('discogs')

  function patch<K extends keyof SyncedDraft>(key: K, value: SyncedDraft[K]): void {
    setSynced((p) => ({ ...p, [key]: value }))
  }
  function patchLocal<K extends keyof LocalDraft>(key: K, value: LocalDraft[K]): void {
    setLocal((p) => ({ ...p, [key]: value }))
  }
  async function pickConfigFolder(): Promise<void> {
    const dir = await window.api.pickConfigDir()
    if (!dir) return
    try {
      if (!(await window.api.configDirHasSettings(dir))) {
        setFolderProblem('empty')
        return
      }
      const adopted = await window.api.setConfigDir(dir)
      onSettingsReplaced?.(adopted)
      setSynced(pickSynced(adopted))
      setLocal(pickLocal(adopted))
      setFolderProblem(null)
      setAdoptedDir(dir)
    } catch {
      setFolderProblem('failed')
    }
  }
  // The welcome and the question about this Mac open the wizard: skipping on either keeps
  // nothing, the folder from another Mac included.
  const lastOpeningStep = Math.max(0, STEPS.indexOf('mac'))
  function finish(): void {
    if (adoptedDir !== null) {
      onFinish(buildAdoptedPatch(local))
      return
    }
    const base = buildOnboardingPatch({ synced, local, audioIntents, seededIntents, settings })
    // An empty answer only counts once the question was on screen: skipping from an
    // earlier step is not saying "I do not group".
    const fields =
      step >= STEPS.indexOf('grouping')
        ? groupingFieldPatch(base.groupingPresets ?? [], settings)
        : {}
    onFinish({
      ...base,
      ...fields,
      // The programs step filters the same list, so it starts from the one the grouping
      // answer left rather than from the settings the wizard opened with.
      ...(djLibraries.length > 0
        ? programChoicePatch(
            djLibraries.filter(reaches).map((l) => l.id),
            { ...settings, ...fields },
          )
        : {}),
    })
  }

  // FLAC can't go to Apple Music, so the destination pins to the output folder while
  // it's the format. chooseDestination maps the single radio back onto the stored booleans.
  const destination = toDestination(
    synced.addToAppleMusic && isMac,
    synced.outputFormat === 'flac',
    synced.overwriteOriginal,
    synced.convertBesideOriginal,
  )
  function chooseDestination(d: (typeof DESTINATIONS)[number]): void {
    const next = fromDestination(d)
    patch('addToAppleMusic', next.addToAppleMusic)
    patch('keepOutputCopy', next.keepOutputCopy)
    patch('overwriteOriginal', next.overwriteOriginal)
    patch('convertBesideOriginal', next.convertBesideOriginal)
  }
  const [readChosen, setReadChosen] = useState<ReadonlySet<LibraryProgram>>(new Set())
  const reachProgram = useStableCallback((library: DetectedDjLibrary, on: boolean): void => {
    if (onlyRead(library)) {
      setReadChosen((was) =>
        on ? new Set([...was, library.id]) : new Set([...was].filter((id) => id !== library.id)),
      )
      return
    }
    patch(DJ_REACH_SETTINGS[library.id].sync, on)
    patch(DJ_REACH_SETTINGS[library.id].add, on)
    if (library.id === 'traktor' && on && !local.traktorNmlPath)
      patchLocal('traktorNmlPath', library.path)
  })
  const fillTraktorPath = useStableCallback((library: DetectedDjLibrary): void => {
    if (!local.traktorNmlPath && reaches(library)) patchLocal('traktorNmlPath', library.path)
  })
  useEffect(() => {
    if (adoptedDir === null) return
    const traktor = djLibraries.find((l) => l.id === 'traktor')
    if (traktor?.path) fillTraktorPath(traktor)
  }, [adoptedDir, djLibraries, fillTraktorPath])
  const preselected = useRef(false)
  useEffect(() => {
    if (preselected.current || !firstPick || djLibraries.length === 0) return
    preselected.current = true
    for (const library of djLibraries) if (PRESELECTED.has(library.id)) reachProgram(library, true)
  }, [djLibraries, firstPick, reachProgram])

  async function changeOutputDir(): Promise<void> {
    const dir = await window.api.pickOutputDir()
    if (dir) patchLocal('outputDir', dir)
  }
  function reaches(library: DetectedDjLibrary): boolean {
    if (onlyRead(library)) return readChosen.has(library.id)
    const keys = DJ_REACH_SETTINGS[library.id]
    return toDjReach(synced[keys.sync], synced[keys.add]) !== 'off'
  }
  const reachesProgram = djLibraries.some(reaches)
  const addingTo = djLibraries.filter(
    (library) => !onlyRead(library) && synced[DJ_REACH_SETTINGS[library.id].add],
  )
  function toggleIntent(intent: AudioIntent, on: boolean): void {
    setAudioIntents((prev) => (on ? [...prev, intent] : prev.filter((i) => i !== intent)))
  }

  return (
    <div
      data-testid="onboarding-backdrop"
      className="animate-overlay fixed inset-0 z-50 flex items-center justify-center bg-scrim/70"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="onboarding-step-title"
        className="animate-pop shadow-modal flex max-h-[calc(100vh-2rem)] w-[560px] flex-col rounded-2xl border border-[var(--color-line-strong)] bg-[var(--color-panel)] p-6"
      >
        <form
          className="contents"
          onSubmit={(e) => {
            e.preventDefault()
            if (isLast) finish()
            else {
              setDir('forward')
              setStep((s) => s + 1)
            }
          }}
        >
          <div
            key={step}
            ref={bodyRef}
            data-testid="onboarding-step-body"
            data-dir={dir ?? undefined}
            style={{ height: STEP_BODY_HEIGHT }}
            className={`-mx-1 overflow-y-auto px-1 ${dir ? 'animate-step-in' : ''}`}
          >
            {STEPS[step] === 'mac' && (
              <>
                <h2
                  id="onboarding-step-title"
                  tabIndex={-1}
                  className="focus-visible:shadow-none mb-1 text-base font-semibold"
                >
                  {tr('onboarding.macTitle')}
                </h2>
                <p className="mb-4 text-sm text-fg-dim">{tr('onboarding.macBody')}</p>
                <div role="radiogroup" className="flex flex-col gap-2">
                  {(['first', 'other'] as const).map((choice) => (
                    <label
                      key={choice}
                      className="flex cursor-pointer items-start gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-field)] px-3 py-2.5 has-[:checked]:border-[var(--color-accent)] has-[:checked]:bg-[var(--color-accent-soft)]"
                    >
                      <input
                        data-testid={`onboarding-mac-${choice}`}
                        type="radio"
                        name="onboarding-mac"
                        checked={(choice === 'other') === otherMac}
                        disabled={adoptedDir !== null}
                        onChange={() => setOtherMac(choice === 'other')}
                        className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-accent)]"
                      />
                      <span className="min-w-0 text-sm font-medium">
                        {tr(`onboarding.mac.${choice}`)}
                        <span className="mt-0.5 block text-xs font-normal text-fg-dim">
                          {tr(`onboarding.mac.${choice}Body`)}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
                {otherMac && (
                  <div className="mt-4 flex flex-col gap-2">
                    {adoptedDir === null ? (
                      <button
                        type="button"
                        data-testid="onboarding-mac-pick"
                        onClick={() => void pickConfigFolder()}
                        className="press self-start rounded-lg border border-[var(--color-line-strong)] px-3 py-2 text-sm text-fg hover:bg-[var(--color-line)]"
                      >
                        {tr('onboarding.macPick')}
                      </button>
                    ) : (
                      <p
                        data-testid="onboarding-mac-picked"
                        className="min-w-0 truncate text-sm text-fg-muted"
                      >
                        <Tooltip label={adoptedDir} />
                        <MiddleTruncatedPath
                          path={adoptedDir}
                          text={tr('onboarding.macPicked', { folder: adoptedDir })}
                        />
                      </p>
                    )}
                    {folderProblem === 'empty' && (
                      <p
                        data-testid="onboarding-mac-empty"
                        role="alert"
                        className="text-sm text-[var(--color-danger)]"
                      >
                        {tr('onboarding.macEmpty')}
                      </p>
                    )}
                    {folderProblem === 'failed' && (
                      <p
                        data-testid="onboarding-mac-failed"
                        role="alert"
                        className="text-sm text-[var(--color-danger)]"
                      >
                        {tr('onboarding.macFailed')}
                      </p>
                    )}
                  </div>
                )}
              </>
            )}

            {STEPS[step] === 'thisMac' && (
              <>
                <h2
                  id="onboarding-step-title"
                  tabIndex={-1}
                  className="focus-visible:shadow-none mb-1 text-base font-semibold"
                >
                  {tr('onboarding.thisMacTitle')}
                </h2>
                <p className="mb-4 text-sm text-fg-dim">{tr('onboarding.thisMacBody')}</p>
                <span className="mb-1.5 block text-sm font-medium text-fg-muted">
                  {tr('settings.outputDir')}
                </span>
                <OutputFolderField
                  value={local.outputDir}
                  onChange={(dir) => patchLocal('outputDir', dir)}
                  testid="onboarding-output"
                />
                {synced.addToEngineDj || synced.syncEngineDj ? (
                  <div className="mt-4">
                    <EngineLibraryFields
                      libraryDir={local.engineLibraryDir}
                      onLibraryDirChange={(dir) => patchLocal('engineLibraryDir', dir)}
                      testidPrefix="onboarding-engine"
                    />
                  </div>
                ) : null}
                {local.traktorNmlPath && (
                  <p
                    data-testid="onboarding-traktor-path"
                    className="mt-4 min-w-0 truncate text-sm text-fg-muted"
                  >
                    <Tooltip label={local.traktorNmlPath} />
                    <MiddleTruncatedPath
                      path={local.traktorNmlPath}
                      text={tr('onboarding.thisMacTraktor', { path: local.traktorNmlPath })}
                    />
                  </p>
                )}
                <p className="mt-4 text-xs text-fg-dim">{tr('onboarding.thisMacNote')}</p>
              </>
            )}

            {STEPS[step] === 'welcome' && (
              <div className="flex min-h-[min(70vh,592px)] flex-col items-center justify-center text-center">
                <AudioLines
                  aria-hidden="true"
                  strokeWidth={1.75}
                  className="mb-5 h-12 w-12 text-[var(--color-accent)]"
                />
                <h2
                  id="onboarding-step-title"
                  tabIndex={-1}
                  className="focus-visible:shadow-none text-base font-semibold text-balance"
                >
                  {tr('onboarding.welcomeTitle')}
                </h2>
                <p className="mt-2 max-w-sm text-sm text-pretty text-fg-dim">
                  {tr('onboarding.welcomeBody')}
                </p>
                <ol
                  data-testid="onboarding-steps"
                  className="mt-5 flex list-decimal flex-col gap-1.5 pl-5 text-left text-sm text-fg-muted marker:text-fg-faint"
                >
                  {STEPS.filter((id) => id !== 'mac' && id !== 'welcome').map((id) => (
                    <li key={id}>
                      {tr(STEP_TITLES[id as Exclude<Step, 'mac' | 'thisMac' | 'welcome'>])}
                    </li>
                  ))}
                </ol>
              </div>
            )}

            {STEPS[step] === 'search' && (
              <>
                <h2
                  id="onboarding-step-title"
                  tabIndex={-1}
                  className="focus-visible:shadow-none mb-1 text-base font-semibold"
                >
                  {tr('settings.searchProviders')}
                </h2>
                <p className="mb-4 text-sm text-fg-dim">{tr('onboarding.searchProvidersIntro')}</p>
                <SearchProvidersControl
                  value={synced.searchProviders}
                  onChange={(value) => {
                    patch('searchProviders', value)
                    patch('autoMatchProviders', value)
                  }}
                  testid="onboarding-search-providers"
                  testidPrefix="onboarding-provider"
                  details={{}}
                  compact
                />

                {discogsOn && (
                  <div className="mt-5 border-t border-[var(--color-line)] pt-4">
                    {tokenOpen ? (
                      <DiscogsTokenField
                        value={local.token}
                        onChange={(value) => patchLocal('token', value)}
                        testid="onboarding-token"
                      />
                    ) : (
                      <p className="text-sm text-fg-dim">
                        {tr('onboarding.tokenOffer')}{' '}
                        <button
                          type="button"
                          data-testid="onboarding-token-add"
                          onClick={() => setTokenOpen(true)}
                          className="press text-[var(--color-accent)] hover:underline"
                        >
                          {tr('onboarding.tokenAdd')}
                        </button>
                      </p>
                    )}
                  </div>
                )}

                <div className="mt-5 border-t border-[var(--color-line)] pt-4">
                  <AutoMatchControl
                    checked={local.autoMatch}
                    onChange={(checked) => patchLocal('autoMatch', checked)}
                    searchProviders={synced.searchProviders}
                    discogsToken={local.token}
                    testid="onboarding-auto-match"
                  />
                </div>
              </>
            )}

            {STEPS[step] === 'grouping' && (
              <>
                <h2
                  id="onboarding-step-title"
                  tabIndex={-1}
                  className="focus-visible:shadow-none mb-1 text-base font-semibold"
                >
                  {tr('onboarding.groupingTitle')}
                </h2>
                <p className="mb-4 text-sm text-fg-dim">{tr('onboarding.groupingBody')}</p>
                <input
                  id="onboarding-grouping"
                  data-testid="onboarding-grouping"
                  aria-labelledby="onboarding-step-title"
                  value={synced.grouping}
                  onChange={(e) => patch('grouping', e.target.value)}
                  placeholder={tr('settings.groupingPlaceholder')}
                  className="w-full rounded-lg border border-[var(--color-input-border)] bg-[var(--color-field)] px-3 py-2 text-sm outline-none focus:border-[var(--color-accent)]"
                />
              </>
            )}
            {STEPS[step] === 'format' && (
              <>
                <h2
                  id="onboarding-step-title"
                  tabIndex={-1}
                  className="focus-visible:shadow-none mb-1 text-base font-semibold"
                >
                  {tr('onboarding.formatTitle')}
                </h2>
                <p className="mb-4 text-sm text-fg-dim">{tr('onboarding.formatBody')}</p>
                <FormatSettingControl
                  value={synced.outputFormat}
                  onChange={(value) => patch('outputFormat', value)}
                  testidPrefix="onboarding-format"
                />
                <p className="mt-3 flex items-center gap-1.5 text-xs text-fg-dim">
                  <span data-testid="onboarding-format-hint">
                    {tr(`settings.formatChoice.${synced.outputFormat}`)}
                  </span>
                  <InfoTip
                    label={tr('settings.outputFormatHint')}
                    testid="onboarding-format-info"
                  />
                </p>

                <div className="mt-5 border-t border-[var(--color-line)] pt-4">
                  <span className="mb-1.5 block text-sm font-medium text-fg-muted">
                    {tr('settings.destination')}
                  </span>
                  <DestinationPicker
                    destinations={WIZARD_DESTINATIONS.filter((d) => isMac || d !== 'appleMusic')}
                    value={destination}
                    onChange={chooseDestination}
                    flacOnly={synced.outputFormat === 'flac'}
                    keepOutputCopy={synced.keepOutputCopy}
                    testidPrefix="onboarding-destination"
                    radioName="onboarding-destination"
                    details={{
                      // WHERE the files land is the first thing a new user looks for
                      // after converting — show it (and let them change it) right
                      // under the choice it applies to, exactly like Settings.
                      folder: (
                        <OutputFolderField
                          value={local.outputDir}
                          onChange={(dir) => patchLocal('outputDir', dir)}
                          testid="onboarding-output"
                        />
                      ),
                    }}
                  />
                  {/* Every destination, Apple Music too, adds the new tracks to the programs
                  ticked a step earlier. A DJ without Apple Music saw no option naming their
                  program and took it that Surco never reaches it, so the line names them, on a
                  tint that keeps it from reading as one more grey hint. */}
                  {addingTo.length > 0 ? (
                    <p
                      data-testid="onboarding-destination-adds"
                      className="mt-3.5 flex items-start gap-2 rounded-lg bg-[var(--color-accent-soft)] px-3 py-2.5 text-sm text-pretty text-fg"
                    >
                      <CirclePlus
                        className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-accent)]"
                        strokeWidth={1.8}
                        aria-hidden="true"
                      />
                      {tr('onboarding.destinationAddsTo', {
                        programs: new Intl.ListFormat(i18n.language, {
                          type: 'conjunction',
                        }).format(addingTo.map((l) => tr(`onboarding.djLibrary.${l.id}`))),
                      })}
                    </p>
                  ) : (
                    <p
                      data-testid="onboarding-destination-note"
                      className="mt-3 text-xs text-fg-dim"
                    >
                      {tr('onboarding.destinationKeepsCollection')}
                    </p>
                  )}
                </div>
              </>
            )}

            {STEPS[step] === 'audio' && (
              <>
                <h2
                  id="onboarding-step-title"
                  tabIndex={-1}
                  className="focus-visible:shadow-none mb-1 text-base font-semibold"
                >
                  {tr('onboarding.audioTitle')}
                </h2>
                <p className="mb-4 text-sm text-fg-dim">{tr('onboarding.audioBody')}</p>
                <div className="flex flex-col gap-3" data-testid="onboarding-audio-intents">
                  {/* Correct metadata is what Surco is for — shown ticked and disabled so
                      the DJ reads it as always-on, not as something they could turn off. */}
                  <label className="flex cursor-not-allowed items-start gap-3 opacity-80">
                    <input
                      type="checkbox"
                      checked
                      disabled
                      className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-accent)]"
                    />
                    <span className="text-sm">
                      {tr('onboarding.intent.metadata')}
                      <span className="mt-0.5 block text-xs text-fg-dim">
                        {tr('onboarding.intent.metadataBody')}
                      </span>
                    </span>
                  </label>
                  {AUDIO_INTENTS.map((intent) => (
                    <label key={intent} className="flex cursor-pointer items-start gap-3">
                      <input
                        data-testid={`onboarding-intent-${intent}`}
                        type="checkbox"
                        checked={audioIntents.includes(intent)}
                        onChange={(e) => toggleIntent(intent, e.target.checked)}
                        className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-accent)]"
                      />
                      <span className="text-sm">
                        {tr(`onboarding.intent.${intent}`)}
                        <span className="mt-0.5 block text-xs text-fg-dim">
                          {tr(`onboarding.intent.${intent}Body`)}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
                {/* The spectrum is the payload of the quality intent — show the same
                    illustration the old spectrum step had, but only once it's opted into. */}
                {audioIntents.includes('quality') && (
                  <div className="mt-4">
                    <SpectrumPreview />
                  </div>
                )}
              </>
            )}

            {STEPS[step] === 'djLibraries' && (
              <>
                <h2
                  id="onboarding-step-title"
                  tabIndex={-1}
                  className="focus-visible:shadow-none mb-1 text-base font-semibold"
                >
                  {tr('onboarding.djLibrariesTitle')}
                </h2>
                <p className="mb-4 text-sm text-fg-dim">{tr('onboarding.djLibrariesBody')}</p>
                <div className="flex flex-col gap-2">
                  {djLibraries.map((library) => (
                    <div
                      key={library.id}
                      className="rounded-lg border border-[var(--color-line)] bg-[var(--color-field)] px-3 py-2.5"
                    >
                      <label className="flex cursor-pointer items-start gap-3">
                        <input
                          data-testid={`onboarding-sync-${library.id}`}
                          type="checkbox"
                          checked={reaches(library)}
                          onChange={(e) => reachProgram(library, e.target.checked)}
                          className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-accent)]"
                        />
                        <span className="min-w-0 flex-1 text-sm font-medium">
                          {tr(`onboarding.djLibrary.${library.id}`)}
                          <span className="mt-0.5 block text-xs font-normal text-fg-dim">
                            {tr(`onboarding.djLibrary.${library.id}Body`)}
                          </span>
                          {/* The path it found, so the DJ can see WHICH collection is about
                              to be written to before switching it on. */}
                          {library.path && (
                            <span
                              data-testid={`onboarding-djlibrary-${library.id}`}
                              className="mt-1 block truncate text-xs text-fg-faint"
                            >
                              <Tooltip label={library.path} />
                              <MiddleTruncatedPath path={library.path} />
                            </span>
                          )}
                        </span>
                      </label>
                      {library.id === 'engine' && reaches(library) && (
                        <div className="mt-3">
                          <EngineLibraryFields
                            libraryDir={local.engineLibraryDir}
                            onLibraryDirChange={(dir) => patchLocal('engineLibraryDir', dir)}
                            testidPrefix="onboarding-engine"
                          />
                        </div>
                      )}
                    </div>
                  ))}
                  <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-field)] px-3 py-2.5">
                    <input
                      data-testid="onboarding-sync-none"
                      type="checkbox"
                      checked={!reachesProgram}
                      onChange={(e) => {
                        if (e.target.checked)
                          for (const library of djLibraries) reachProgram(library, false)
                      }}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-accent)]"
                    />
                    <span className="text-sm font-medium">{tr('onboarding.djLibraryNone')}</span>
                  </label>
                </div>
                {reachesProgram && destination === 'folder' && (
                  <p className="mt-3 flex min-w-0 items-center gap-2 text-sm text-fg-muted">
                    {/* Grows to the row's width rather than to its text: the path is cut to
                        fit the width it measures, and a width taken from the cut text
                        would shrink it again on every pass. */}
                    <span data-testid="onboarding-dj-folder" className="min-w-0 flex-1 truncate">
                      <Tooltip label={local.outputDir} />
                      <MiddleTruncatedPath
                        path={local.outputDir}
                        text={tr('onboarding.djFolder', { folder: local.outputDir })}
                      />
                    </span>
                    <button
                      type="button"
                      data-testid="onboarding-dj-folder-change"
                      onClick={() => void changeOutputDir()}
                      className="press shrink-0 rounded-lg px-2 py-1 text-sm text-fg-muted hover:bg-[var(--color-line)] hover:text-fg"
                    >
                      {tr('onboarding.djFolderChange')}
                    </button>
                  </p>
                )}
                <p className="mt-4 text-xs text-fg-dim">{tr('onboarding.djLibrariesNote')}</p>
              </>
            )}
          </div>
          {/* A sibling over the body's last lines, not a mask on it: a mask would also
              fade the focus ring of a control sitting at the bottom edge. */}
          <div
            aria-hidden="true"
            data-testid="onboarding-scroll-fade"
            hidden={!moreBelow}
            className="pointer-events-none relative -mt-10 h-10 shrink-0 bg-gradient-to-b from-transparent to-[var(--color-panel)]"
          />

          <div className="mt-6 flex shrink-0 items-center justify-between border-t border-[var(--color-line)] pt-4">
            <button
              type="button"
              data-testid="onboarding-skip"
              onClick={() =>
                step > lastOpeningStep ? finish() : onFinish(buildOnboardingPatch(null, settings))
              }
              className="press rounded-lg px-3 py-2 text-sm text-fg-muted hover:text-fg"
            >
              {tr('onboarding.skip')}
            </button>
            <div className="flex items-center gap-3">
              <div data-testid="onboarding-step-dots" className="flex items-center gap-1.5">
                <span className="sr-only">
                  {tr('onboarding.step', { current: step + 1, total: STEPS.length })}
                </span>
                {STEPS.map((id, i) => (
                  <span
                    key={id}
                    aria-hidden="true"
                    data-testid={`onboarding-step-dot-${i}`}
                    data-current={i === step || undefined}
                    className={`h-1.5 w-1.5 rounded-full ${
                      i === step ? 'bg-[var(--color-accent)]' : 'bg-[var(--color-line-strong)]'
                    }`}
                  />
                ))}
              </div>
              {/* The first step keeps Back's place, unseen and out of reach, so the dots
                  do not jump left when it appears on the second. */}
              <button
                type="button"
                data-testid="onboarding-back"
                aria-hidden={step === 0 || undefined}
                tabIndex={step === 0 ? -1 : undefined}
                onClick={() => {
                  setDir('back')
                  setStep((s) => s - 1)
                }}
                className={`press rounded-lg px-4 py-2 text-sm text-fg-muted hover:text-fg ${step === 0 ? 'invisible' : ''}`}
              >
                {tr('onboarding.back')}
              </button>
              {/* Both labels size the slot, so Finish replacing Next on the last step
                  leaves the footer where it was in every language. */}
              <div data-testid="onboarding-next-slot" className="grid">
                {(['next', 'finish'] as const).map((label) => (
                  <span
                    key={label}
                    data-testid="onboarding-next-sizer"
                    aria-hidden="true"
                    className="invisible col-start-1 row-start-1 whitespace-nowrap px-4 py-2 text-center text-sm font-medium"
                  >
                    {tr(`onboarding.${label}`)}
                  </span>
                ))}
                <button
                  ref={nextRef}
                  type="submit"
                  data-testid="onboarding-next"
                  disabled={STEPS[step] === 'mac' && otherMac && adoptedDir === null}
                  className="press col-start-1 row-start-1 whitespace-nowrap rounded-lg bg-[var(--color-accent)] px-4 py-2 text-sm font-medium text-[var(--color-on-accent)] hover:bg-[var(--color-accent-hover)] disabled:opacity-40 disabled:hover:bg-[var(--color-accent)]"
                >
                  {isLast ? tr('onboarding.finish') : tr('onboarding.next')}
                </button>
              </div>
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}

const PREVIEW_NYQUIST = 22050
const PREVIEW_CUTOFF = 16000
const PREVIEW_FREQ_MARKS = [0, 5000, 10000, 15000, 20000]
// Deterministic vertical "transients" so the illustration reads like a real spectrogram
// without bundling an image; index-derived so it's stable across renders.
const PREVIEW_STREAKS = Array.from({ length: 64 }, (_, i) => ({
  x: (i + 0.5) / 64,
  o: 0.05 + ((i * 37) % 9) / 36,
}))

// A faked spectrogram shown in the wizard's spectrum step: it teaches what the real
// analysis looks like (energy fading toward the top, a cutoff line where a re-encoded
// lossy file falls off) before the user has loaded a track. Tokyo Night's blues with its
// yellow at the loud end, like the app's spectrogram; the labels sit on the dark image, so
// it reads in both themes.
function SpectrumPreview(): React.JSX.Element {
  const { t: tr, i18n } = useTranslation()
  const cutoffTop = (1 - PREVIEW_CUTOFF / PREVIEW_NYQUIST) * 100
  return (
    <div
      data-testid="spectrum-preview"
      className="relative w-full overflow-hidden rounded-lg border border-[var(--color-line)]"
    >
      <svg
        viewBox="0 0 320 160"
        preserveAspectRatio="none"
        aria-hidden="true"
        className="block h-40 w-full"
      >
        <defs>
          <linearGradient id="surco-spectrum-preview" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#0c0e14" />
            <stop offset="55%" stopColor="#394b70" />
            <stop offset="100%" stopColor="#3d59a1" />
          </linearGradient>
          {/* Yellow low-frequency energy fading up into the blue, like the app's
              spectrogram (dark at the top, yellow where the energy is loudest). */}
          <linearGradient id="surco-spectrum-energy" x1="0" y1="1" x2="0" y2="0">
            <stop offset="0%" stopColor="#e0af68" stopOpacity="0.9" />
            <stop offset="16%" stopColor="#e0af68" stopOpacity="0.4" />
            <stop offset="40%" stopColor="#e0af68" stopOpacity="0" />
          </linearGradient>
        </defs>
        <rect width="320" height="160" fill="url(#surco-spectrum-preview)" />
        {PREVIEW_STREAKS.map((s) => (
          <line
            key={s.x}
            x1={s.x * 320}
            x2={s.x * 320}
            y1="0"
            y2="160"
            stroke="#c0caf5"
            strokeWidth="1"
            opacity={s.o}
          />
        ))}
        {/* The loudest energy lives in the low frequencies at the bottom. */}
        <rect y="96" width="320" height="64" fill="url(#surco-spectrum-energy)" />
        {/* A lossy file re-encoded as lossless drops off above the cutoff. */}
        <rect width="320" height={(cutoffTop / 100) * 160} fill="#0c0e14" opacity="0.5" />
      </svg>
      {PREVIEW_FREQ_MARKS.map((f) => (
        <span
          key={f}
          style={{ top: `${(1 - f / PREVIEW_NYQUIST) * 100}%` }}
          className={`pointer-events-none absolute left-1 ${f === 0 ? '-mt-0.5 -translate-y-full' : '-translate-y-1/2'} rounded bg-scrim/55 px-1 text-label tabular-nums text-on-scrim`}
        >
          {f / 1000}k
        </span>
      ))}
      <div
        style={{ top: `${cutoffTop}%` }}
        className="pointer-events-none absolute inset-x-0 border-t border-dashed border-on-scrim/70"
      >
        <span className="absolute right-1 top-0.5 rounded bg-scrim/65 px-1 text-label font-medium text-on-scrim">
          {tr('editor.spectrumCutoff', { cutoff: formatKHz(PREVIEW_CUTOFF, i18n.language) })}
        </span>
      </div>
    </div>
  )
}
