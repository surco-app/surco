import { autoMatchAvailable, autoMatchProviders } from '../../../shared/autoMatch'
import type { BackupPolicy } from '../../../shared/backupPolicy'
import { DEFAULT_SEPARATOR } from '../../../shared/csv'
import type { CueGridTolerance } from '../../../shared/cueGrid'
import type { CueJumpBars } from '../../../shared/cueJump'
import type { CueQuantize } from '../../../shared/cueQuantize'
import { normalizeImportFields } from '../../../shared/defaults'
import { normalizeEditorSections } from '../../../shared/editorSections'
import type { CustomField, PlaylistSource, Settings } from '../../../shared/types'
import type { DjAddKey, DjSyncKey } from './djReach'

// The synced staged fields in their editable forms (presets as comma text, the cover cap
// as a string), derived from Settings in one place so the modal's seeding and the
// config-dir re-seed can never disagree on the field list.
export interface SyncedDraft extends Record<DjAddKey | DjSyncKey, boolean> {
  theme: Settings['theme']
  density: Settings['density']
  language: Settings['language']
  outputFormat: Settings['outputFormat']
  keepMp3Sources: boolean
  clearListAfterConvert: boolean
  addToAppleMusic: boolean
  keepOutputCopy: boolean
  overwriteOriginal: boolean
  convertBesideOriginal: boolean
  removeSourceAfterOutput: boolean
  backupPolicy: BackupPolicy
  backupRetentionDays: number
  backupMaxGb: number
  completeCuesOnClose: boolean
  cueFlows: Settings['cueFlows']
  activeCueFlow: string
  cueJumpBars: CueJumpBars
  cueQuantize: CueQuantize
  cueGridTolerance: CueGridTolerance
  cueLettersByTime: boolean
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
  hiddenSources: PlaylistSource[]
  filenameFormat: string
  titleFormat: string
  autoApplyFilename: boolean
  grouping: string
  genre: string
  ignoredGenres: string
  genreSeparator: string
  groupingSeparator: string
  trimWhitespace: boolean
  zeroPadTrack: boolean
  fullReleaseDate: boolean
  asciiFileNames: boolean
  visibleFields: string[]
  customFields: CustomField[]
  requiredFields: string[]
  importFields: string[]
  coverMaxSize: string
  traktorCueOffsetMs: string
  coverSquare: boolean
  coverUpscale: boolean
  replaceLowResCover: boolean
  flacFinderCovers: boolean
  mp3Quality: Settings['mp3Quality']
  outputBitDepth: Settings['outputBitDepth']
  outputSampleRate: Settings['outputSampleRate']
  flacCompression: Settings['flacCompression']
  showSpectrum: boolean
  showLoudness: boolean
  showEditorHints: boolean
  autoAnalyze: boolean
  keyNotation: Settings['keyNotation']
  normalize: Settings['normalize']
  declick: Settings['declick']
  editorSections: Settings['editorSections']
  shortcutOverrides: Settings['shortcutOverrides']
  discogsFormats: string[]
  discogsMaxResults: number
  searchProviders: Settings['searchProviders']
  autoMatchProviders: Settings['searchProviders']
  searchIgnoreWords: string
  searchByAlbumFirst: boolean
  autoCleanSpacing: boolean
  autoCleanCase: boolean
}

// Machine-local staged fields. A config-dir switch may adopt another machine's synced
// prefs, but these stay put, so they live apart from SyncedDraft and survive a re-seed.
export interface LocalDraft {
  token: string
  outputDir: string
  engineLibraryDir: string
  traktorNmlPath: string
  rekordboxDbPath: string
  virtualdjLibraryDir: string
  betaUpdates: boolean
  autoUpdates: boolean
  audioOutput: Settings['audioOutput']
  headphones: Settings['headphones']
  silenceInPlaceWarning: boolean
  silenceLossyWarning: boolean
  autoMatch: boolean
  beatportUsername: string
  analysisCacheGb: number
}

// Machine-local fields (token, folders, auto-match) aren't moved by a config-dir
// switch; seeded here so the Settings modal and the onboarding wizard stage the
// same field list.
export function pickLocal(s: Settings): LocalDraft {
  return {
    token: s.discogsToken,
    outputDir: s.outputDir,
    engineLibraryDir: s.engineLibraryDir,
    traktorNmlPath: s.traktorNmlPath,
    rekordboxDbPath: s.rekordboxDbPath,
    virtualdjLibraryDir: s.virtualdjLibraryDir,
    betaUpdates: s.betaUpdates,
    autoUpdates: s.autoUpdates,
    audioOutput: s.audioOutput,
    headphones: s.headphones,
    silenceInPlaceWarning: s.silenceInPlaceWarning,
    silenceLossyWarning: s.silenceLossyWarning,
    autoMatch: s.autoMatch,
    beatportUsername: s.beatportUsername,
    analysisCacheGb: s.analysisCacheGb,
  }
}

export function pickSynced(s: Settings): SyncedDraft {
  return {
    theme: s.theme,
    density: s.density,
    language: s.language,
    outputFormat: s.outputFormat,
    keepMp3Sources: s.keepMp3Sources,
    clearListAfterConvert: s.clearListAfterConvert,
    discogsFormats: s.discogsFormats,
    discogsMaxResults: s.discogsMaxResults,
    searchProviders: s.searchProviders,
    autoMatchProviders: autoMatchProviders(s),
    searchIgnoreWords: s.searchIgnoreWords.join(', '),
    searchByAlbumFirst: s.searchByAlbumFirst,
    autoCleanSpacing: s.autoCleanSpacing,
    autoCleanCase: s.autoCleanCase,
    addToAppleMusic: s.addToAppleMusic,
    keepOutputCopy: s.keepOutputCopy,
    overwriteOriginal: s.overwriteOriginal,
    convertBesideOriginal: s.convertBesideOriginal,
    removeSourceAfterOutput: s.removeSourceAfterOutput,
    backupPolicy: s.backupPolicy,
    backupRetentionDays: s.backupRetentionDays,
    backupMaxGb: s.backupMaxGb,
    addToEngineDj: s.addToEngineDj,
    addToRekordbox: s.addToRekordbox,
    addToTraktor: s.addToTraktor,
    addToSerato: s.addToSerato,
    addToVirtualdj: s.addToVirtualdj,
    syncTraktor: s.syncTraktor,
    syncRekordbox: s.syncRekordbox,
    completeCuesOnClose: s.completeCuesOnClose,
    cueFlows: s.cueFlows,
    activeCueFlow: s.activeCueFlow,
    cueJumpBars: s.cueJumpBars,
    cueQuantize: s.cueQuantize,
    cueGridTolerance: s.cueGridTolerance,
    cueLettersByTime: s.cueLettersByTime,
    cuePhrasesShown: s.cuePhrasesShown,
    cuePhrasesAuto: s.cuePhrasesAuto,
    cueAutoMarkOnOpen: s.cueAutoMarkOnOpen,
    cueAutoMarkNew: s.cueAutoMarkNew,
    toReviewShown: s.toReviewShown,
    cueFlowToRekordbox: s.cueFlowToRekordbox,
    cueFlowToTraktor: s.cueFlowToTraktor,
    cueFlowToEngine: s.cueFlowToEngine,
    cueFlowToSerato: s.cueFlowToSerato,
    cueFlowToVirtualdj: s.cueFlowToVirtualdj,
    cueLearnFromEdits: s.cueLearnFromEdits,
    hiddenSources: s.hiddenSources,
    syncEngineDj: s.syncEngineDj,
    syncSerato: s.syncSerato,
    syncVirtualdj: s.syncVirtualdj,
    filenameFormat: s.filenameFormat,
    titleFormat: s.titleFormat,
    autoApplyFilename: s.autoApplyFilename,
    grouping: s.groupingPresets.join(', '),
    genre: s.genrePresets.join(', '),
    ignoredGenres: (s.ignoredGenres ?? []).join(', '),
    genreSeparator: s.genreSeparator,
    groupingSeparator: s.groupingSeparator,
    trimWhitespace: s.trimWhitespace,
    zeroPadTrack: s.zeroPadTrack,
    fullReleaseDate: s.fullReleaseDate,
    asciiFileNames: s.asciiFileNames,
    visibleFields: s.visibleFields,
    customFields: s.customFields ?? [],
    requiredFields: s.requiredFields,
    // Normalized on the way in so an older/hand-edited settings.json can't seed the
    // checkboxes with a name that isn't a real field.
    importFields: normalizeImportFields(s.importFields),
    coverMaxSize: String(s.coverMaxSize),
    traktorCueOffsetMs: String(s.traktorCueOffsetMs),
    coverSquare: s.coverSquare,
    coverUpscale: s.coverUpscale,
    replaceLowResCover: s.replaceLowResCover,
    flacFinderCovers: s.flacFinderCovers,
    mp3Quality: s.mp3Quality,
    outputBitDepth: s.outputBitDepth,
    outputSampleRate: s.outputSampleRate,
    flacCompression: s.flacCompression,
    showSpectrum: s.showSpectrum,
    showLoudness: s.showLoudness,
    showEditorHints: s.showEditorHints,
    autoAnalyze: s.autoAnalyze,
    keyNotation: s.keyNotation,
    normalize: s.normalize,
    declick: s.declick,
    // Normalized here so the Sections list always shows the complete, valid set even
    // when the stored file predates a section (or was hand-edited).
    editorSections: normalizeEditorSections(s.editorSections),
    shortcutOverrides: s.shortcutOverrides,
  }
}

// The default applied when the filename format is left blank — every output would collide
// on one name without at least the artist and title.
const DEFAULT_FILENAME_FORMAT = '{artist} - {title}'
// The cover cap restored when the field can't be parsed as a non-negative number.
const DEFAULT_COVER_MAX_SIZE = 1200

// Serializes the staged draft into the Settings patch to persist: presets parsed from
// comma text into trimmed arrays, the cover cap clamped to a non-negative number (the
// default when unparseable), the filename format trimmed with the default restored when
// blank, and auto-match forced off when its sources can't back it. Pure so these
// parse/clamp/gate rules are tested directly rather than only through the modal's Save.
export function buildSettingsPatch(synced: SyncedDraft, local: LocalDraft): Partial<Settings> {
  const {
    grouping,
    genre,
    ignoredGenres,
    genreSeparator,
    groupingSeparator,
    coverMaxSize,
    traktorCueOffsetMs,
    filenameFormat,
    searchIgnoreWords,
    ...rest
  } = synced
  const max = parseInt(coverMaxSize, 10)
  // A blank or garbage box means no adjustment: the conversion already lands cues where
  // they were, so "I could not read this" and "leave them alone" are the same answer.
  const cueOffset = Number(traktorCueOffsetMs)
  const { token: rawToken, autoMatch, beatportUsername, ...localRest } = local
  const token = rawToken.trim()
  return {
    ...rest,
    ...localRest,
    discogsToken: token,
    filenameFormat: filenameFormat.trim() || DEFAULT_FILENAME_FORMAT,
    groupingPresets: splitPresets(grouping),
    genrePresets: splitPresets(genre),
    ignoredGenres: splitPresets(ignoredGenres),
    genreSeparator: genreSeparator.trim() ? genreSeparator : DEFAULT_SEPARATOR,
    groupingSeparator: groupingSeparator.trim() ? groupingSeparator : DEFAULT_SEPARATOR,
    searchIgnoreWords: splitPresets(searchIgnoreWords),
    coverMaxSize: Number.isFinite(max) && max >= 0 ? max : DEFAULT_COVER_MAX_SIZE,
    traktorCueOffsetMs: Number.isFinite(cueOffset) ? cueOffset : 0,
    // Gated on the same rule the toggle, the wizard and the main process apply — a lax
    // token-only gate here once dropped a Bandcamp-only save the UI had just allowed.
    autoMatch:
      autoMatch &&
      autoMatchAvailable({
        searchProviders: synced.searchProviders,
        autoMatchProviders: synced.autoMatchProviders,
        discogsToken: token,
        beatportUsername,
      }),
  }
}

function splitPresets(text: string): string[] {
  return text
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
}
