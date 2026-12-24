import type React from 'react'
import { createContext, useContext, useEffect, useMemo, useRef } from 'react'
import { DEFAULT_SEPARATOR } from '../../../shared/csv'
import {
  BUNDLED_FLOWS,
  type CueFlow,
  keepLegacyFlow,
  NEW_INSTALL_CUE_FLOW_ID,
  normalizeCueFlows,
} from '../../../shared/cueFlows'
import {
  type CueGridTolerance,
  DEFAULT_CUE_GRID_TOLERANCE,
  normalizeCueGridTolerance,
} from '../../../shared/cueGrid'
import {
  type CueJumpBars,
  DEFAULT_CUE_JUMP_BARS,
  normalizeCueJumpBars,
} from '../../../shared/cueJump'
import {
  type CueQuantize,
  DEFAULT_CUE_QUANTIZE,
  normalizeCueQuantize,
} from '../../../shared/cueQuantize'
import { DEFAULT_DECLICK, normalizeDeclick } from '../../../shared/declick'
import {
  DEFAULT_DISCOGS_MAX_RESULTS,
  DEFAULT_IMPORT_FIELDS,
  normalizeImportFields,
} from '../../../shared/defaults'
import {
  DEFAULT_EDITOR_SECTIONS,
  type EditorSectionPref,
  normalizeEditorSections,
} from '../../../shared/editorSections'
import { normalizeHiddenSources } from '../../../shared/hiddenSources'
import { normalizeMatchingDismissed } from '../../../shared/matchingSuggestions'
import {
  DEFAULT_SESSION_WIZARD,
  normalizeSessionsMade,
  normalizeSessionWizard,
} from '../../../shared/sessionSettings'
import type { SessionWizardSettings } from '../../../shared/sessionTypes'
import type {
  CustomField,
  DeclickConfig,
  Density,
  FormatSetting,
  KeyNotation,
  MetaTextKey,
  Mp3Quality,
  NormalizeConfig,
  OutputBitDepth,
  OutputSampleRate,
  PlaylistSource,
  SearchProviderId,
  Settings,
} from '../../../shared/types'
import { seedEditorSections } from '../hooks/useEditorSections'
import type { DjAddKey, DjSyncKey } from './djReach'
import { DEFAULT_FIELDS, DEFAULT_REQUIRED_FIELDS, requiredFieldsOf } from './fields'

// The slice of Settings the editor tree reads, resolved: settings arrive null for the
// first frames, so every field carries its default here — in ONE place, instead of a
// `?? fallback` per prop at every consumer (the 17-prop wall App used to pass Editor).
interface ResolvedSettings extends Record<DjAddKey | DjSyncKey, boolean> {
  discogsToken: string
  beatportConnected: boolean
  // Whether the background sweep auto-matches on import. The editor reads it so opening a
  // track only auto-applies a confident match when the user left auto-match on — off means
  // no metadata is written without a deliberate click.
  autoMatch: boolean
  outputFormat: FormatSetting
  keepMp3Sources: boolean
  clearListAfterConvert: boolean
  // Named on the convert button so where the file lands shows before the click.
  outputDir: string
  // With Apple Music, whether the output folder keeps a copy too: without one the file lands
  // only in Music's media folder.
  keepOutputCopy: boolean
  // The quality pins, read by the editor's "re-encode this one" offer: a same-format
  // source that doesn't meet them gets the explicit action instead of a silent re-encode.
  outputBitDepth: OutputBitDepth
  outputSampleRate: OutputSampleRate
  // Named where the editor warns that an MP3 replaces a lossless original.
  mp3Quality: Mp3Quality
  addToAppleMusic: boolean
  overwriteOriginal: boolean
  backupPolicy: NonNullable<Settings['backupPolicy']>
  convertBesideOriginal: boolean
  replaceLowResCover: boolean
  autoApplyFilename: boolean
  filenameFormat: string
  asciiFileNames: boolean
  titleFormat: string
  groupingPresets: string[]
  genrePresets: string[]
  genreSeparator: string
  groupingSeparator: string
  fullReleaseDate: boolean
  visibleFields: string[]
  customFields: CustomField[]
  requiredFields: string[]
  importFields: MetaTextKey[]
  discogsFormats: string[]
  discogsMaxResults: number
  searchProviders: SearchProviderId[]
  searchIgnoreWords: string[]
  searchByAlbumFirst: boolean
  showSpectrum: boolean
  showLoudness: boolean
  showEditorHints: boolean
  keyNotation: KeyNotation
  // The track list sizes the rows it hasn't laid out yet by it.
  density: Density
  normalize: NormalizeConfig
  declick: DeclickConfig
  // Always complete and form-first, whatever an older settings.json stored.
  editorSections: EditorSectionPref[]
  cueFlows: CueFlow[]
  activeCueFlow: string
  cueJumpBars: CueJumpBars
  cueQuantize: CueQuantize
  cueGridTolerance: CueGridTolerance
  cueLettersByTime: boolean
  cueGridMagnet: boolean
  cuePhrasesShown: boolean
  cuePhrasesAuto: boolean
  cueAutoMarkOnOpen: boolean
  cueAutoMarkNew: boolean
  toReviewShown: boolean
  cueFlowToRekordbox: boolean
  cueFlowToTraktor: boolean
  cueFlowToEngine: boolean
  cueFlowToSerato: boolean
  cueFlowToVirtualdj: boolean
  cueLearnFromEdits: boolean
  commentsToFile: boolean
  commentsReplace: boolean
  hiddenSources: PlaylistSource[]
  sessionWizard: SessionWizardSettings
  sessionsMade: string[]
  matchingDismissed: string[]
  // The collection.nml the DJ confirmed, the only one Traktor cues are written to.
  traktorNmlPath: string
  rekordboxDbPath: string
  engineLibraryDir: string
  virtualdjLibraryDir: string
}

// One frozen default per field (not fresh objects per call): the provider memoizes on
// the settings identity, so consumers' memoization only breaks when settings change.
const DEFAULTS: ResolvedSettings = {
  discogsToken: '',
  beatportConnected: false,
  autoMatch: false,
  outputFormat: 'aiff',
  keepMp3Sources: true,
  clearListAfterConvert: false,
  outputDir: '',
  keepOutputCopy: true,
  outputBitDepth: 'source',
  outputSampleRate: 'source',
  mp3Quality: '320',
  addToAppleMusic: false,
  addToEngineDj: false,
  addToRekordbox: false,
  addToTraktor: false,
  addToSerato: false,
  addToVirtualdj: false,
  syncRekordbox: false,
  syncEngineDj: false,
  syncTraktor: false,
  syncSerato: false,
  syncVirtualdj: false,
  overwriteOriginal: false,
  backupPolicy: 'audioChanges',
  convertBesideOriginal: false,
  replaceLowResCover: false,
  autoApplyFilename: false,
  filenameFormat: '{artist} - {title}',
  asciiFileNames: false,
  titleFormat: '',
  groupingPresets: [],
  genrePresets: [],
  genreSeparator: DEFAULT_SEPARATOR,
  groupingSeparator: DEFAULT_SEPARATOR,
  fullReleaseDate: false,
  visibleFields: DEFAULT_FIELDS,
  customFields: [],
  requiredFields: DEFAULT_REQUIRED_FIELDS,
  importFields: DEFAULT_IMPORT_FIELDS,
  discogsFormats: [],
  discogsMaxResults: DEFAULT_DISCOGS_MAX_RESULTS,
  searchProviders: ['discogs'],
  searchIgnoreWords: ['vinyl', 'rip'],
  searchByAlbumFirst: false,
  showSpectrum: true,
  showLoudness: true,
  showEditorHints: true,
  keyNotation: 'camelot',
  density: 'normal',
  normalize: { mode: 'none', targetLufs: -14, truePeakDb: -1, peakDb: -1 },
  declick: DEFAULT_DECLICK,
  editorSections: DEFAULT_EDITOR_SECTIONS,
  cueFlows: BUNDLED_FLOWS,
  activeCueFlow: NEW_INSTALL_CUE_FLOW_ID,
  cueJumpBars: DEFAULT_CUE_JUMP_BARS,
  cueQuantize: DEFAULT_CUE_QUANTIZE,
  cueGridTolerance: DEFAULT_CUE_GRID_TOLERANCE,
  cueLettersByTime: true,
  cueGridMagnet: true,
  cuePhrasesShown: true,
  cuePhrasesAuto: false,
  cueAutoMarkOnOpen: true,
  cueAutoMarkNew: false,
  toReviewShown: true,
  cueFlowToRekordbox: true,
  cueFlowToTraktor: true,
  cueFlowToEngine: true,
  cueFlowToSerato: true,
  cueFlowToVirtualdj: true,
  cueLearnFromEdits: true,
  commentsToFile: true,
  commentsReplace: false,
  hiddenSources: [],
  sessionWizard: DEFAULT_SESSION_WIZARD,
  sessionsMade: [],
  matchingDismissed: [],
  traktorNmlPath: '',
  rekordboxDbPath: '',
  engineLibraryDir: '',
  virtualdjLibraryDir: '',
}

function resolveSettings(settings: Partial<Settings> | null): ResolvedSettings {
  if (!settings) return DEFAULTS
  const activeCueFlow = settings.activeCueFlow ?? DEFAULTS.activeCueFlow
  return {
    discogsToken: settings.discogsToken ?? DEFAULTS.discogsToken,
    beatportConnected: !!settings.beatportUsername,
    autoMatch: settings.autoMatch ?? DEFAULTS.autoMatch,
    outputFormat: settings.outputFormat ?? DEFAULTS.outputFormat,
    keepMp3Sources: settings.keepMp3Sources ?? DEFAULTS.keepMp3Sources,
    clearListAfterConvert: settings.clearListAfterConvert ?? DEFAULTS.clearListAfterConvert,
    outputDir: settings.outputDir ?? DEFAULTS.outputDir,
    keepOutputCopy: settings.keepOutputCopy ?? DEFAULTS.keepOutputCopy,
    outputBitDepth: settings.outputBitDepth ?? DEFAULTS.outputBitDepth,
    outputSampleRate: settings.outputSampleRate ?? DEFAULTS.outputSampleRate,
    mp3Quality: settings.mp3Quality ?? DEFAULTS.mp3Quality,
    addToAppleMusic: settings.addToAppleMusic ?? DEFAULTS.addToAppleMusic,
    addToEngineDj: settings.addToEngineDj ?? DEFAULTS.addToEngineDj,
    addToRekordbox: settings.addToRekordbox ?? DEFAULTS.addToRekordbox,
    addToTraktor: settings.addToTraktor ?? DEFAULTS.addToTraktor,
    addToSerato: settings.addToSerato ?? DEFAULTS.addToSerato,
    addToVirtualdj: settings.addToVirtualdj ?? DEFAULTS.addToVirtualdj,
    syncRekordbox: settings.syncRekordbox ?? DEFAULTS.syncRekordbox,
    syncEngineDj: settings.syncEngineDj ?? DEFAULTS.syncEngineDj,
    syncTraktor: settings.syncTraktor ?? DEFAULTS.syncTraktor,
    syncSerato: settings.syncSerato ?? DEFAULTS.syncSerato,
    syncVirtualdj: settings.syncVirtualdj ?? DEFAULTS.syncVirtualdj,
    overwriteOriginal: settings.overwriteOriginal ?? DEFAULTS.overwriteOriginal,
    backupPolicy: settings.backupPolicy ?? DEFAULTS.backupPolicy,
    convertBesideOriginal: settings.convertBesideOriginal ?? DEFAULTS.convertBesideOriginal,
    replaceLowResCover: settings.replaceLowResCover ?? DEFAULTS.replaceLowResCover,
    autoApplyFilename: settings.autoApplyFilename ?? DEFAULTS.autoApplyFilename,
    filenameFormat: settings.filenameFormat ?? DEFAULTS.filenameFormat,
    asciiFileNames: settings.asciiFileNames ?? DEFAULTS.asciiFileNames,
    titleFormat: settings.titleFormat ?? DEFAULTS.titleFormat,
    groupingPresets: settings.groupingPresets ?? DEFAULTS.groupingPresets,
    genrePresets: settings.genrePresets ?? DEFAULTS.genrePresets,
    genreSeparator: settings.genreSeparator ?? DEFAULTS.genreSeparator,
    groupingSeparator: settings.groupingSeparator ?? DEFAULTS.groupingSeparator,
    fullReleaseDate: settings.fullReleaseDate ?? DEFAULTS.fullReleaseDate,
    visibleFields: settings.visibleFields ?? DEFAULTS.visibleFields,
    customFields: settings.customFields ?? DEFAULTS.customFields,
    requiredFields: requiredFieldsOf(settings),
    importFields: normalizeImportFields(settings.importFields),
    discogsFormats: settings.discogsFormats ?? DEFAULTS.discogsFormats,
    discogsMaxResults: settings.discogsMaxResults ?? DEFAULTS.discogsMaxResults,
    searchProviders: settings.searchProviders ?? DEFAULTS.searchProviders,
    searchIgnoreWords: settings.searchIgnoreWords ?? DEFAULTS.searchIgnoreWords,
    searchByAlbumFirst: settings.searchByAlbumFirst ?? DEFAULTS.searchByAlbumFirst,
    showSpectrum: settings.showSpectrum ?? DEFAULTS.showSpectrum,
    showLoudness: settings.showLoudness ?? DEFAULTS.showLoudness,
    showEditorHints: settings.showEditorHints ?? DEFAULTS.showEditorHints,
    keyNotation: settings.keyNotation ?? DEFAULTS.keyNotation,
    density: settings.density ?? DEFAULTS.density,
    normalize: settings.normalize ?? DEFAULTS.normalize,
    declick: normalizeDeclick(settings.declick),
    editorSections: normalizeEditorSections(settings.editorSections),
    cueFlows: keepLegacyFlow(normalizeCueFlows(settings.cueFlows), activeCueFlow),
    activeCueFlow,
    cueJumpBars: normalizeCueJumpBars(settings.cueJumpBars),
    cueQuantize: normalizeCueQuantize(settings.cueQuantize),
    cueGridTolerance: normalizeCueGridTolerance(settings.cueGridTolerance),
    cueLettersByTime: settings.cueLettersByTime !== false,
    cueGridMagnet: settings.cueGridMagnet !== false,
    cuePhrasesShown: settings.cuePhrasesShown !== false,
    cuePhrasesAuto: settings.cuePhrasesAuto === true,
    cueAutoMarkOnOpen: settings.cueAutoMarkOnOpen !== false,
    cueAutoMarkNew: settings.cueAutoMarkNew === true,
    toReviewShown: settings.toReviewShown !== false,
    cueFlowToRekordbox: settings.cueFlowToRekordbox !== false,
    cueFlowToTraktor: settings.cueFlowToTraktor !== false,
    cueFlowToEngine: settings.cueFlowToEngine !== false,
    cueFlowToSerato: settings.cueFlowToSerato !== false,
    cueFlowToVirtualdj: settings.cueFlowToVirtualdj !== false,
    cueLearnFromEdits: settings.cueLearnFromEdits !== false,
    commentsToFile: settings.commentsToFile !== false,
    commentsReplace: settings.commentsReplace === true,
    hiddenSources: normalizeHiddenSources(settings.hiddenSources),
    sessionWizard: normalizeSessionWizard(settings.sessionWizard),
    sessionsMade: normalizeSessionsMade(settings.sessionsMade),
    matchingDismissed: normalizeMatchingDismissed(settings.matchingDismissed),
    traktorNmlPath: settings.traktorNmlPath ?? DEFAULTS.traktorNmlPath,
    rekordboxDbPath: settings.rekordboxDbPath ?? DEFAULTS.rekordboxDbPath,
    engineLibraryDir: settings.engineLibraryDir ?? DEFAULTS.engineLibraryDir,
    virtualdjLibraryDir: settings.virtualdjLibraryDir ?? DEFAULTS.virtualdjLibraryDir,
  }
}

// Default value = plain defaults, so a component rendered without a provider (tests
// that don't care about settings) still reads sane values instead of throwing.
const SettingsContext = createContext<ResolvedSettings>(DEFAULTS)

// Whether the values are the DJ's own rather than the defaults of the first frames. True with
// no provider, like the defaults a component rendered without one reads.
const SettingsLoadedContext = createContext(true)

// App mounts one provider around its tree; the value is memoized on the settings
// identity so consumers re-render exactly when the settings object App holds changes —
// the same cadence the old per-prop plumbing had.
export function SettingsProvider({
  settings,
  children,
}: {
  settings: Partial<Settings> | null
  children: React.ReactNode
}): React.JSX.Element {
  const value = useMemo(() => resolveSettings(settings), [settings])
  // Push the user's per-section fold defaults into the editor-sections store — for
  // editors already mounted when settings finish loading, and again when the user
  // edits them in Settings. Keyed to the list's content, not the settings identity:
  // every save replaces the whole settings object, and reseeding on unrelated saves
  // would wipe the session's ad-hoc folds.
  const sectionsKey = JSON.stringify(value.editorSections)
  const seeded = useRef<string | null>(null)
  useEffect(() => {
    if (seeded.current === sectionsKey) return
    seeded.current = sectionsKey
    seedEditorSections(value.editorSections)
  }, [sectionsKey, value.editorSections])
  return (
    <SettingsLoadedContext.Provider value={settings !== null}>
      <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>
    </SettingsLoadedContext.Provider>
  )
}

export function useSettingsLoaded(): boolean {
  return useContext(SettingsLoadedContext)
}

export function useAppSettings(): ResolvedSettings {
  return useContext(SettingsContext)
}
