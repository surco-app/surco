import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { app } from 'electron'
import { CACHE_GB_DEFAULT, sanitizeCacheGb } from '../shared/analysisCacheSize'
import { autoMatchAvailable } from '../shared/autoMatch'
import { sanitizeMaxGb, sanitizeRetentionDays } from '../shared/backupPolicy'
import {
  BUNDLED_FLOWS,
  DEFAULT_CUE_FLOW_ID,
  fixShippedMixIn,
  keepLegacyFlow,
  migrateBundledFlow,
  NEW_INSTALL_CUE_FLOW_ID,
  normalizeCueFlows,
} from '../shared/cueFlows'
import { DEFAULT_CUE_GRID_TOLERANCE, normalizeCueGridTolerance } from '../shared/cueGrid'
import { DEFAULT_CUE_JUMP_BARS, normalizeCueJumpBars } from '../shared/cueJump'
import { DEFAULT_CUE_QUANTIZE, normalizeCueQuantize } from '../shared/cueQuantize'
import { DEFAULT_DECLICK, normalizeDeclick } from '../shared/declick'
import {
  DEFAULT_DISCOGS_MAX_RESULTS,
  DEFAULT_FIELDS,
  DEFAULT_IMPORT_FIELDS,
  DEFAULT_REQUIRED_FIELDS,
  SEARCH_PROVIDERS,
} from '../shared/defaults'
import type { DjProgram } from '../shared/djProgram'
import { DEFAULT_EDITOR_SECTIONS } from '../shared/editorSections'
import { normalizeHiddenSources } from '../shared/hiddenSources'
import { normalizeLabelFont } from '../shared/labelFont'
import { normalizeLabelCopies, normalizeLabelPrinters } from '../shared/labelPrinters'
import { normalizeMatchingDismissed } from '../shared/matchingSuggestions'
import { FORMAT_SETTINGS } from '../shared/outputFormats'
import { normalizeRecorderOptions } from '../shared/recorder'
import {
  DEFAULT_SESSION_WIZARD,
  normalizeSessionsMade,
  normalizeSessionWizard,
} from '../shared/sessionSettings'
import { chordEquals } from '../shared/shortcuts'
import { TRASH_MAX_BYTES, TRASH_RETENTION_DAYS } from '../shared/trash'
import type {
  FormatSetting,
  HeadphonesOutput,
  LanguagePref,
  NormalizeConfig,
  Settings,
} from '../shared/types'
import { normalizeVinylBlock, normalizeVinylParts, normalizeVinylRows } from '../shared/vinylCount'
import { normalizeVinylFormat, normalizeVinylOwnFormat } from '../shared/vinylFormat'
import { migratedSyncToggles } from './syncToggleMigration'
import { virtualdjHomeDir } from './virtualdjLibrary'

export const defaults: Settings = {
  theme: 'system',
  density: 'normal',
  // Follow the OS locale by default; the user can pin a shipped language.
  language: 'system',
  discogsToken: '',
  beatportUsername: '',
  beatportPassword: '',
  // No format filter by default: search shows every Discogs release format.
  discogsFormats: [],
  discogsMaxResults: DEFAULT_DISCOGS_MAX_RESULTS,
  // Search every offered source by default for the widest coverage (pressings plus
  // self-released and Bandcamp-exclusive material); any can be turned off in Settings.
  searchProviders: SEARCH_PROVIDERS.filter((p) => p !== 'beatport'),
  // The classic rip stamps everyone's files carry; whole-word matching keeps "rip" from
  // biting into a real title word ("Tripping"), and the list is the user's to edit.
  searchIgnoreWords: ['vinyl', 'rip'],
  searchByAlbumFirst: false,
  outputDir: join(app.getPath('music'), 'Surco'),
  outputFormat: 'aiff',
  // Off by default: exports honor the chosen format unless the user opts in.
  keepMp3Sources: true,
  clearListAfterConvert: false,
  addToAppleMusic: false,
  // Keep a copy in the output folder by default; "Apple Music only" is opt-in.
  keepOutputCopy: true,
  // Off by default: exports produce a copy and never touch the source unless the user
  // opts into overwriting it.
  overwriteOriginal: false,
  convertBesideOriginal: false,
  removeSourceAfterOutput: false,
  // Every re-encode stays undoable unless the user says otherwise: four defects in one
  // week (17/09/2026) cost users the file instead of a redo. Not 'always': a tag edit
  // passes the audio through untouched, and a whole-file copy for each one filled a
  // DJ's disk past the cap for a net that guarded almost nothing.
  backupPolicy: 'audioChanges',
  // The values the app shipped with as constants, now the starting point of a setting.
  backupRetentionDays: TRASH_RETENTION_DAYS,
  backupMaxGb: TRASH_MAX_BYTES / 1024 ** 3,
  analysisCacheGb: CACHE_GB_DEFAULT,
  addToEngineDj: false,
  addToRekordbox: false,
  addToTraktor: false,
  addToSerato: false,
  addToVirtualdj: false,
  // Engine DJ's default library location on both macOS and Windows.
  engineLibraryDir: join(app.getPath('music'), 'Engine Library'),
  // Traktor's collection folder varies by version and user preference (Traktor 4.4.1, 4.5.0, …
  // often kept outside the standard location), so no reliable default — empty means the feature
  // is off until the user points Surco at their collection.nml.
  traktorNmlPath: '',
  virtualdjLibraryDir: virtualdjHomeDir(process.platform, {
    home: app.getPath('home'),
    documents: app.getPath('documents'),
    localAppData: process.env.LOCALAPPDATA ?? join(app.getPath('home'), 'AppData', 'Local'),
  }),
  // Off by default, both of them: writing into a collection the user cannot rebuild is a
  // bigger step than converting a file, so it is opted into rather than out of. A user
  // already syncing with Traktor before these toggles existed keeps syncing — see
  // syncToggleMigration.ts.
  syncTraktor: false,
  syncRekordbox: false,
  completeCuesOnClose: false,
  cueFlows: BUNDLED_FLOWS,
  activeCueFlow: NEW_INSTALL_CUE_FLOW_ID,
  cueJumpBars: DEFAULT_CUE_JUMP_BARS,
  cueSaveThen: 'stay',
  libraryCopyAction: 'update',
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
  hiddenSources: [],
  sessionWizard: DEFAULT_SESSION_WIZARD,
  sessionsMade: [],
  matchingDismissed: [],
  commentsToFile: true,
  commentsReplace: false,
  rekordboxPlaylistsFieldOffered: false,
  traktorPlaylistsFieldOffered: false,
  enginePlaylistsFieldOffered: false,
  seratoPlaylistsFieldOffered: false,
  virtualdjPlaylistsFieldOffered: false,
  syncEngineDj: false,
  syncSerato: false,
  syncVirtualdj: false,
  // Empty means "look where rekordbox keeps it", which is one fixed place per platform —
  // unlike Traktor's collection, whose folder varies by version and user preference and
  // so has to be pointed at by hand. This is only an override for a collection kept
  // somewhere else.
  rekordboxDbPath: '',
  // Zero: the conversion already puts cues back where they were, so nobody who hasn't
  // gone looking for this should have theirs moved.
  traktorCueOffsetMs: 0,
  filenameFormat: '{artist} - {title}',
  titleFormat: '',
  // Off by default so an install from before it existed keeps the source file name; the
  // first-run wizard turns it on for new users (buildOnboardingPatch).
  autoApplyFilename: false,
  // No grouping presets by default — they're personal/language-specific, so the user adds
  // their own (the field shows a localized example as a placeholder).
  groupingPresets: [],
  genrePresets: [],
  ignoredGenres: [],
  genreSeparator: ', ',
  groupingSeparator: ', ',
  trimWhitespace: true,
  zeroPadTrack: true,
  fullReleaseDate: false,
  asciiFileNames: false,
  visibleFields: DEFAULT_FIELDS,
  requiredFields: DEFAULT_REQUIRED_FIELDS,
  importFields: DEFAULT_IMPORT_FIELDS,
  coverMaxSize: 1200,
  coverSquare: false,
  coverUpscale: false,
  replaceLowResCover: false,
  // Off by default: the Finder-covers ID3 header is off-spec for FLAC, so it's opt-in.
  flacFinderCovers: false,
  mp3Quality: '320',
  // Max fidelity by default: the source's sample rate, and its bit depth unless that
  // is proven to be 16-bit audio padded into 24.
  outputBitDepth: 'corrected',
  outputSampleRate: 'source',
  // ffmpeg's own FLAC default; higher only shrinks files slower, the audio is identical.
  flacCompression: '5',
  showSpectrum: true,
  showLoudness: true,
  showEditorHints: true,
  activityPanel: null,
  resultsWidth: null,
  showWaveform: true,
  showListWaves: true,
  showStackedWaves: true,
  playerColumnWidths: {},
  showListPositions: true,
  matchingSuggestionsOpen: true,
  showRailNames: true,
  showSidebar: true,
  // On by default so the audio-quality read (spotting fakes and transcodes) surfaces on
  // import without the user having to discover it; it can be turned off in Settings.
  autoAnalyze: true,
  autoMatch: false,
  autoCleanSpacing: false,
  autoCleanCase: false,
  continuousPlayback: false,
  keyNotation: 'camelot',
  // Off by default: a conversion never changes loudness unless the user enables it.
  normalize: { mode: 'none', targetLufs: -14, truePeakDb: -1, peakDb: -1 },
  // Off by default: a conversion never repairs clicks unless the user enables it.
  declick: DEFAULT_DECLICK,
  editorSections: DEFAULT_EDITOR_SECTIONS,
  shortcutOverrides: {},
  hasSeenOnboarding: false,
  deezerProviderMigrated: false,
  musicbrainzProviderMigrated: false,
  itunesProviderMigrated: false,
  backupPolicyMigrated: false,
  backupLimitsMigrated: false,
  trackImportFieldsMigrated: false,
  conversionCount: 0,
  firstConversionAt: '',
  stats: {
    imported: 0,
    listened: 0,
    analyzed: 0,
    discogsMatches: 0,
    bandcampMatches: 0,
    deezerMatches: 0,
    beatportMatches: 0,
    musicbrainzMatches: 0,
    itunesMatches: 0,
  },
  commandUsage: {},
  musicReviewIgnored: [],
  listReviewIgnored: [],
  donateNudgeDismissed: false,
  donateNudgeLastShown: '',
  donateNudgeMilestone: 0,
  donationOpenedAt: '',
  silenceInPlaceWarning: false,
  silenceLossyWarning: false,
  lastSeenChangelogVersion: '',
  betaUpdates: false,
  autoUpdates: true,
  audioOutput: null,
  headphones: null,
  similarSound: false,
  rekordboxOwnAnalysis: false,
}

// Settings that never leave this machine, even when the user points the settings
// folder at a cloud-synced location: a local output path and Engine library path
// don't exist on another Mac, per-machine tallies would corrupt if two Macs wrote
// the same file, and onboarding/changelog/pixel state is meaningful only locally.
// (The Discogs token DOES sync now — it's identical across the user's Macs, and the
// user accepts it living in their own cloud in plain text.)
export const LOCAL_KEYS = [
  'outputDir',
  'engineLibraryDir',
  // Traktor collection path is machine-specific: the folder doesn't exist on another Mac.
  'traktorNmlPath',
  // Same for the rekordbox collection override.
  'rekordboxDbPath',
  'virtualdjLibraryDir',
  // The printers of one desk, like its sound outputs.
  'labelPrinters',
  'labelPrinter',
  'recorderInput',
  'recorderOptions',
  'completeCuesOnClose',
  'hasSeenOnboarding',
  'conversionCount',
  'firstConversionAt',
  // Read against conversionCount, which is this machine's.
  'donateNudgeMilestone',
  'stats',
  'commandUsage',
  // Group keys of this Mac's Music library; another Mac's library has other entries.
  'musicReviewIgnored',
  // Group keys of the list review; its duplicate keys are this machine's file paths.
  'listReviewIgnored',
  // Each machine updates on its own schedule, so "which changelog did I already
  // see" only means something locally.
  'lastSeenChangelogVersion',
  // Which channel this machine takes, for the same reason: one machine can be trying a
  // beta while another stays on stable.
  'betaUpdates',
  'autoUpdates',
  // A device id only exists on the Mac that enumerated it.
  'audioOutput',
  'headphones',
  'silenceInPlaceWarning',
  'silenceLossyWarning',
  // A pixel position or a column proportion only means something on the screen it was saved on.
  'activityPanel',
  'resultsWidth',
  'columnShares',
  'beatportUsername',
  'beatportPassword',
  'analysisCacheGb',
  // Playlist ids of this Mac's DJ library, the sessions Surco wrote there.
  'sessionsMade',
  'matchingDismissed',
  // The engine download and the embeddings are this Mac's; syncing the switch would
  // start a download on another Mac without asking.
  'similarSound',
  // Turned on to try it against this Mac's rekordbox: another Mac syncing the settings would
  // start writing into its own collection without anyone deciding it there.
  'rekordboxOwnAnalysis',
] as const satisfies readonly (keyof Settings)[]

// Repairs any stored value into a valid format: a synced settings.json can carry an
// outputFormat this install doesn't recognize yet (an older build reading ahead of a
// 'source' write, or a hand-edited/corrupt file), and formatMatchesInput indexes
// INPUT_EXT by format with no fallback, so an unknown value crashes the conversion
// pipeline instead of falling back to the default.
function normalizeOutputFormat(value: unknown): FormatSetting {
  if (typeof value === 'string' && (FORMAT_SETTINGS as readonly string[]).includes(value))
    return value as FormatSetting
  return defaults.outputFormat
}

const LANGUAGE_PREFS = [
  'system',
  'en',
  'es',
  'de',
  'fr',
  'pt-BR',
  'ja',
  'ca',
  'it',
] as const satisfies readonly LanguagePref[]

function normalizeLanguagePref(value: unknown): LanguagePref {
  return typeof value === 'string' && (LANGUAGE_PREFS as readonly string[]).includes(value)
    ? (value as LanguagePref)
    : 'system'
}

function localFile(): string {
  return join(app.getPath('userData'), 'settings.json')
}

// Tiny pointer that always lives in userData and holds the user-chosen settings
// folder, solving the bootstrap problem of a configurable config location.
function pointerFile(): string {
  return join(app.getPath('userData'), 'config-dir.json')
}

export function getConfigDir(): string | null {
  const parsed = readJson(pointerFile())
  return typeof parsed.dir === 'string' && parsed.dir !== '' ? parsed.dir : null
}

// Where settings live when no custom folder is chosen, shown in the Settings field so
// "default" isn't an opaque label — the user can see the actual location.
export function defaultConfigDir(): string {
  return app.getPath('userData')
}

export function configDirHasSettings(dir: string): boolean {
  return existsSync(join(dir, 'settings.json'))
}

function syncedFile(): string | null {
  const dir = getConfigDir()
  return dir ? join(dir, 'settings.json') : null
}

const unreadable = new Set<string>()

function readJson(path: string): Record<string, unknown> {
  try {
    if (existsSync(path)) {
      const parsed = JSON.parse(readFileSync(path, 'utf-8'))
      unreadable.delete(path)
      return parsed
    }
  } catch {
    // corrupt or unreadable (e.g. an iCloud file not yet downloaded) → treat as empty
    unreadable.add(path)
  }
  return {}
}

function evictedByICloud(path: string): boolean {
  return !existsSync(path) && existsSync(join(dirname(path), `.${basename(path)}.icloud`))
}

function writeOver(path: string, value: unknown): void {
  if (evictedByICloud(path)) return
  if (unreadable.delete(path) && existsSync(path)) renameSync(path, `${path}.unreadable`)
  writeAtomic(path, value)
}

function split(settings: Settings): { synced: Partial<Settings>; local: Partial<Settings> } {
  const synced: Record<string, unknown> = { ...settings }
  const local: Record<string, unknown> = {}
  for (const key of LOCAL_KEYS) {
    local[key] = synced[key]
    delete synced[key]
  }
  return { synced, local }
}

// stats and normalize are the two fixed-shape nested objects (every other object
// field — shortcutOverrides, commandUsage — is an open Record the user populates
// themselves, where a "missing" key is a legitimate empty state, not staleness).
// A plain `{ ...defaults, ...local }` merges at the top level only: a settings.json
// written by an older Surco that predates a new stats/normalize field has an object
// present under that key, just missing the one field, so the shallow merge takes
// the whole (incomplete) local object instead of filling the gap from defaults.
// recordStat's `cur.stats[key] + n` then corrupts that field to NaN — which
// JSON.stringifies to null, permanently bricking the counter on the next read.
// DC removal moved out of peak mode: it used to be peakRemoveDc, a 'peak' extra, and is
// now removeDcOffset, which both modes honour. A settings.json written before the move
// carries only the old field, so read it forward — without this, everyone who had
// centring on would silently stop getting it. The old field is left in place: peak mode's
// per-channel filter still needs it to centre and scale in one expression.
// Tolerates an absent config: mergeSettings runs over partial objects (a settings.json
// that predates the whole normalize block, the renderer's first-paint snapshot), and a
// migration must never be the thing that throws on a file it was written to repair.
function migrateDcOffset(cfg: NormalizeConfig): NormalizeConfig {
  // Defensive: mergeSettings always hands over a spread object, but a hand-edited or
  // partially-written settings.json can leave the fields inside it missing, and a
  // migration must never be the thing that throws on a file it exists to repair.
  if (!cfg) return cfg
  if (cfg.removeDcOffset !== undefined || cfg.peakRemoveDc !== true) return cfg
  return { ...cfg, removeDcOffset: true }
}

function normalizeHeadphones(value: unknown): HeadphonesOutput | null {
  if (typeof value !== 'object' || value === null) return null
  const v = value as Record<string, unknown>
  if (v.kind === 'channels') return { kind: 'channels' }
  if (v.kind === 'split') return { kind: 'split' }
  if (v.kind === 'device' && typeof v.id === 'string' && v.id !== '' && typeof v.label === 'string')
    return { kind: 'device', id: v.id, label: v.label }
  return null
}

function mergeSettings(base: Settings, patch: Partial<Settings>): Settings {
  const flows = migrateBundledFlow(
    normalizeCueFlows(patch.cueFlows ?? base.cueFlows),
    typeof patch.activeCueFlow === 'string' ? patch.activeCueFlow : base.activeCueFlow,
  )
  return {
    ...base,
    ...patch,
    language: normalizeLanguagePref(patch.language === undefined ? base.language : patch.language),
    stats: { ...base.stats, ...patch.stats },
    normalize: migrateDcOffset({ ...base.normalize, ...patch.normalize }),
    // Not a spread-merge like the two above: a 0.49-0.50 file stores declick as a
    // bare mode string, which normalizeDeclick upgrades (and repairs) instead.
    declick: normalizeDeclick(patch.declick ?? base.declick),
    outputDir: patch.outputDir || base.outputDir,
    outputFormat: normalizeOutputFormat(patch.outputFormat ?? base.outputFormat),
    // Sanitized here rather than at the field: this is the one place every settings file
    // passes through, including an old one written before these existed and one arriving
    // from a synced folder another machine wrote.
    backupRetentionDays: sanitizeRetentionDays(
      patch.backupRetentionDays ?? base.backupRetentionDays,
    ),
    backupMaxGb: sanitizeMaxGb(patch.backupMaxGb ?? base.backupMaxGb),
    analysisCacheGb: sanitizeCacheGb(patch.analysisCacheGb ?? base.analysisCacheGb),
    cueFlows: keepLegacyFlow(flows.flows, flows.active),
    activeCueFlow: flows.active,
    headphones: normalizeHeadphones(
      patch.headphones === undefined ? base.headphones : patch.headphones,
    ),
    cueJumpBars: normalizeCueJumpBars(patch.cueJumpBars ?? base.cueJumpBars),
    cueSaveThen: (patch.cueSaveThen ?? base.cueSaveThen) === 'next' ? 'next' : 'stay',
    libraryCopyAction:
      (patch.libraryCopyAction ?? base.libraryCopyAction) === 'replace' ? 'replace' : 'update',
    cueQuantize: normalizeCueQuantize(patch.cueQuantize ?? base.cueQuantize),
    cueGridTolerance: normalizeCueGridTolerance(patch.cueGridTolerance ?? base.cueGridTolerance),
    cueLettersByTime: (patch.cueLettersByTime ?? base.cueLettersByTime) !== false,
    cueGridMagnet: (patch.cueGridMagnet ?? base.cueGridMagnet) !== false,
    vinylParts: normalizeVinylParts(patch.vinylParts ?? base.vinylParts),
    vinylBlock: normalizeVinylBlock(patch.vinylBlock ?? base.vinylBlock),
    vinylFormat: normalizeVinylFormat(patch.vinylFormat ?? base.vinylFormat),
    vinylOwnFormat: normalizeVinylOwnFormat(patch.vinylOwnFormat ?? base.vinylOwnFormat),
    labelPrinters: normalizeLabelPrinters(patch.labelPrinters ?? base.labelPrinters),
    labelFont: normalizeLabelFont(patch.labelFont ?? base.labelFont),
    vinylFit: (patch.vinylFit ?? base.vinylFit) === true || undefined,
    labelCopies: normalizeLabelCopies(patch.labelCopies ?? base.labelCopies),
    labelPrinter: typeof patch.labelPrinter === 'string' ? patch.labelPrinter : base.labelPrinter,
    recorderInput:
      typeof patch.recorderInput === 'string' ? patch.recorderInput : base.recorderInput,
    recorderOptions: normalizeRecorderOptions(patch.recorderOptions ?? base.recorderOptions),
    vinylLastCount: normalizeVinylRows(patch.vinylLastCount ?? base.vinylLastCount),
    cuePhrasesShown: (patch.cuePhrasesShown ?? base.cuePhrasesShown) !== false,
    cuePhrasesAuto: (patch.cuePhrasesAuto ?? base.cuePhrasesAuto) === true,
    cueAutoMarkOnOpen: (patch.cueAutoMarkOnOpen ?? base.cueAutoMarkOnOpen) !== false,
    cueAutoMarkNew: (patch.cueAutoMarkNew ?? base.cueAutoMarkNew) === true,
    toReviewShown: (patch.toReviewShown ?? base.toReviewShown) !== false,
    cueFlowToRekordbox: (patch.cueFlowToRekordbox ?? base.cueFlowToRekordbox) !== false,
    cueFlowToTraktor: (patch.cueFlowToTraktor ?? base.cueFlowToTraktor) !== false,
    cueFlowToEngine: (patch.cueFlowToEngine ?? base.cueFlowToEngine) !== false,
    cueFlowToSerato: (patch.cueFlowToSerato ?? base.cueFlowToSerato) !== false,
    cueFlowToVirtualdj: (patch.cueFlowToVirtualdj ?? base.cueFlowToVirtualdj) !== false,
    cueLearnFromEdits: (patch.cueLearnFromEdits ?? base.cueLearnFromEdits) !== false,
    hiddenSources: normalizeHiddenSources(patch.hiddenSources ?? base.hiddenSources),
    sessionWizard: normalizeSessionWizard(patch.sessionWizard ?? base.sessionWizard),
    sessionsMade: normalizeSessionsMade(patch.sessionsMade ?? base.sessionsMade),
    matchingDismissed: normalizeMatchingDismissed(
      patch.matchingDismissed ?? base.matchingDismissed,
    ),
    commentsToFile: (patch.commentsToFile ?? base.commentsToFile) !== false,
    commentsReplace: (patch.commentsReplace ?? base.commentsReplace) === true,
    rekordboxOwnAnalysis: (patch.rekordboxOwnAnalysis ?? base.rekordboxOwnAnalysis) === true,
  }
}

// The last resolved settings, with the mtimes of the files they came from. getSettings
// is called from 27 places in main, several per track — a conversion's recordConversion
// reads, then saveSettings reads again before writing — and each read is existsSync +
// readFileSync + parse, twice over with a synced folder. On local disk that is 0.018 ms
// and nothing to fix; pointed at iCloud or Dropbox (which is what the setting is FOR)
// they are network round trips on the thread that paints.
//
// Keyed on mtime rather than just held: the synced file can land from another Mac while
// the app is open, and settings.json is a plain file a user may edit by hand. Every
// in-process write path clears it outright (see invalidate), so this only has to catch
// the changes that happen behind the app's back.
//
// What this buys, measured rather than assumed: a hit costs one statSync (0.9 µs) where
// a miss costs existsSync + readFileSync + parse (10.4 µs) — so it halves the file
// operations per call and cuts the CPU by 11×. It does NOT remove the round trip on a
// synced folder, because statSync is one too; it makes each call cheaper, not free.
let cache: { settings: Settings; stamps: string } | null = null

function stampsOf(): string {
  const paths = [localFile(), syncedFile()].filter((p): p is string => p !== null)
  return paths
    .map((p) => {
      try {
        return `${p}:${statSync(p).mtimeMs}`
      } catch {
        // Missing is a state like any other: a file that appears later changes the
        // stamp, which is exactly what should drop the cache.
        return `${p}:none`
      }
    })
    .join('|')
}

// Called by every path that writes settings, so the next read reflects it without
// waiting on mtime resolution — which is only one second on some filesystems.
function invalidate(): void {
  cache = null
}

export function getSettings(): Settings {
  const stamps = stampsOf()
  if (cache && cache.stamps === stamps) return cache.settings
  const settings = readSettings()
  // The one migration that writes: see migrateBitDepth. persist() refreshes the
  // stamps, so the cache is filled from its result rather than the stale read.
  if (migrateBitDepth(storedSettings())) {
    const migrated = persist({
      ...settings,
      outputBitDepth: 'corrected',
      bitDepthMigrated: true,
    })
    cache = { settings: migrated, stamps: stampsOf() }
    return migrated
  }
  cache = { settings, stamps }
  return settings
}

// 'source' used to compact a proven 16-in-24 padding to true 16-bit, and it was also
// the default, so a stored 'source' means "my padded files get fixed" whether the user
// picked it or never touched the setting. Now that 'source' keeps the container it was
// given, leaving them there would silently withdraw a fix they already had, so they
// move to 'corrected' — the option that still does what their conversions were doing.
// Written back once rather than applied on every read: after this runs, 'source' is a
// deliberate answer about the container, and a later read must not overturn it.
function migrateBitDepth(stored: Partial<Settings>): boolean {
  return stored.outputBitDepth === 'source' && !stored.bitDepthMigrated
}

// The file that owns outputBitDepth: with a custom folder active the synced file wins,
// exactly as readSettings resolves it, so the migration reads the same answer the app
// will use rather than a stale local copy.
function storedSettings(): Partial<Settings> {
  const sf = syncedFile()
  return (sf ? readJson(sf) : readJson(localFile())) as Partial<Settings>
}

// Every save writes the active flow, so a settings file without it comes from before flows,
// from an install that ran Mix in 64: only an install with no settings yet starts on the new
// default. A synced folder means Surco was set up before, on this Mac or another.
function baseOf(sf: string | null): Settings {
  return sf || existsSync(localFile())
    ? { ...defaults, activeCueFlow: DEFAULT_CUE_FLOW_ID }
    : defaults
}

function readSettings(): Settings {
  const local = readJson(localFile()) as Partial<Settings>
  const sf = syncedFile()
  const base = baseOf(sf)
  if (!sf) return mergeSettings(mergeSettings(base, local), migratedSyncToggles(local))
  // With a custom folder active, the local file only contributes its machine-bound
  // keys; everything else comes from the shared file so another Mac's edits win.
  const { local: localOnly } = split(mergeSettings(base, local))
  const synced = readJson(sf) as Partial<Settings>
  // Read-time migration: discogsToken used to be a LOCAL_KEY, so a user who set up
  // sync before that change has the token stranded in their local file only. If the
  // synced file has no token KEY at all, adopt the stranded local token rather than
  // losing it to the default '' — the next save/setConfigDir naturally moves it into
  // the synced file for good. Test for the key's absence, not its truthiness: a synced
  // '' is a token the user deliberately cleared, which must not be resurrected from a
  // local leftover.
  const recoveredToken =
    !('discogsToken' in synced) && local.discogsToken ? local.discogsToken : undefined
  // The sync toggles live in the synced file while the collection paths are machine-bound,
  // so the answer has to be read from both: the toggle from the synced file (has the user
  // already decided?) and the path from the local one (were they syncing here before the
  // toggle existed?).
  const migrated = migratedSyncToggles({ ...synced, traktorNmlPath: localOnly.traktorNmlPath })
  return mergeSettings(mergeSettings(base, synced), {
    ...localOnly,
    ...(recoveredToken ? { discogsToken: recoveredToken } : {}),
    ...migrated,
  })
}

// Write-then-rename: a crash or full disk mid-write must never truncate the live
// file, because getSettings' corrupt-file fallback would silently reset every
// preference. The rename replaces it whole or not at all — same pattern as the
// conversion pipeline's temp-write.
function writeAtomic(path: string, value: unknown): void {
  const tmp = `${path}.tmp`
  writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf-8')
  renameSync(tmp, path)
  // Every settings write lands here, so this one call covers saveSettings,
  // replaceSettings, setConfigDir and the tallies — the cache can never be the reason
  // a just-written value reads stale, whatever the filesystem's mtime resolution.
  invalidate()
}

// Keys a settings:set patch from the renderer must never carry directly: these are
// internal tallies bumped only by recordStat/recordConversion, each with its own
// validation (recordStat rejects NaN/negative amounts; stats:record allowlists the
// key). A raw patch would bypass both — a compromised renderer, or a bug, could
// zero out or inflate a user's lifetime stats in one call. commandUsage is exempt:
// the command palette patches it directly and legitimately on every run.
const INTERNAL_ONLY_KEYS = [
  'stats',
  'conversionCount',
  'firstConversionAt',
  'donationOpenedAt',
  'beatportUsername',
  'beatportPassword',
  // A switch no control shows: neither the window nor a restored config may turn it on.
  'rekordboxOwnAnalysis',
] as const satisfies readonly (keyof Settings)[]

export function settingsForRenderer(settings: Settings): Settings {
  return { ...settings, beatportPassword: '' }
}

export function sanitizeSettingsPatch(patch: Partial<Settings>): Partial<Settings> {
  const clean = { ...patch }
  for (const key of INTERNAL_ONLY_KEYS) delete clean[key]
  return clean
}

function persist(next: Settings): Settings {
  const sf = syncedFile()
  if (!sf) {
    writeOver(localFile(), next)
    return next
  }
  const { synced, local } = split(next)
  writeOver(sf, synced)
  writeOver(localFile(), local)
  return next
}

export function saveSettings(patch: Partial<Settings>): Settings {
  const next = { ...getSettings(), ...patch }
  next.language = normalizeLanguagePref(next.language)
  // Auto-match can't be left on without the prerequisites met (a source, plus a Discogs
  // token whenever Discogs is one), whatever the UI sent — so clearing the token or the
  // last source also turns it off.
  if (!autoMatchAvailable(next)) next.autoMatch = false
  if (patch.outputBitDepth !== undefined) next.bitDepthMigrated = true
  return persist(next)
}

// Backup restore: unlike saveSettings (which merges the patch over the current
// settings), this rebuilds from defaults so keys absent in the imported file fall
// back to their default instead of keeping the value being replaced. Persistence
// (and the local/synced split) is otherwise identical to saveSettings. The imported
// file is sanitized like a renderer patch, so a corrupt or hostile backup can't
// inject a tally — and the tallies this machine already has are carried across
// rather than rebuilt from defaults: they are its own history, not a preference the
// backup describes, and rebuilding them zeroed the stats card on every restore.
const MACHINE_PATH_KEYS = [
  'outputDir',
  'engineLibraryDir',
  'traktorNmlPath',
  'rekordboxDbPath',
  'virtualdjLibraryDir',
] as const satisfies readonly (keyof Settings)[]

// The engine and its vectors are on this disk whatever a backup says: rebuilt as off, the
// switch would make the next launch delete every vector while the engine stays ready.
// An output device id names hardware of this Mac, so a backup from another one cannot carry it,
// and neither can the headphones, whose channels and device are those of this Mac's interface.
// The donation milestone goes with this machine's conversion count, which a restore keeps too.
const MACHINE_STATE_KEYS = [
  'similarSound',
  'audioOutput',
  'headphones',
  'labelPrinters',
  'labelPrinter',
  'recorderInput',
  'recorderOptions',
  'donateNudgeMilestone',
] as const satisfies readonly (keyof Settings)[]

// A backup comes from an install that already ran, so one without the active flow is read as a
// settings file without it is: from before flows, on Mix in 64.
export function replaceSettings(imported: Partial<Settings>): Settings {
  const current = getSettings()
  const next = mergeSettings(
    { ...defaults, activeCueFlow: DEFAULT_CUE_FLOW_ID },
    sanitizeSettingsPatch(imported),
  )
  for (const key of INTERNAL_ONLY_KEYS) next[key] = current[key] as never
  for (const key of MACHINE_STATE_KEYS) next[key] = current[key] as never
  for (const key of MACHINE_PATH_KEYS) {
    const wanted = imported[key]
    if (!wanted || !(existsSync(wanted) || existsSync(dirname(wanted)))) next[key] = current[key]
  }
  if (!autoMatchAvailable(next)) next.autoMatch = false
  return persist(next)
}

// Moves the settings folder. A new folder that already holds a settings.json is
// adopted as-is (that's a second Mac joining an existing sync folder); an empty one
// is seeded with this machine's current prefs. Resetting to null folds the synced
// prefs back into the local file first so nothing is lost.
export function setConfigDir(dir: string | null): Settings {
  const current = getSettings()
  if (dir === null) {
    rmSync(pointerFile(), { force: true })
    writeAtomic(localFile(), current)
    return getSettings()
  }
  // Seed first, point second. The pointer used to be written before the folder was
  // set up, with nothing to undo it: a folder that refused the write — read-only
  // volume, full disk, an iCloud folder not there yet, all of them exactly what this
  // setting points at — left the app aimed at a location holding no settings.json, and
  // every non-local key (theme, language, filename format, the Discogs token) read
  // back as its default. Failing before the pointer moves leaves the user where they
  // were, which is the only safe half to fail on.
  const sf = join(dir, 'settings.json')
  if (!existsSync(sf)) writeAtomic(sf, split(current).synced)
  writeAtomic(pointerFile(), { dir })
  return getSettings()
}

// Bumped once from the main process whenever a track finishes converting, the
// single completion point that covers both one-off and "Convert all" runs. Kept
// here so the tally is the one source of truth the Stats tab reads back.
export function recordConversion(): void {
  const cur = getSettings()
  saveSettings({
    conversionCount: cur.conversionCount + 1,
    ...(cur.firstConversionAt ? {} : { firstConversionAt: new Date().toISOString() }),
  })
}

// The app never learns whether a payment went through, so opening the page is what counts.
export function recordDonationOpened(): void {
  saveSettings({ donationOpenedAt: new Date().toISOString() })
}

// The lifetime tallies next to conversionCount. `by` crosses the IPC boundary from
// the renderer, so it is validated here: anything but a positive finite number is
// dropped rather than persisted into the tally.
export function recordStat(key: keyof Settings['stats'], by = 1): void {
  const n = Math.floor(by)
  if (!Number.isFinite(n) || n <= 0) return
  const cur = getSettings()
  saveSettings({ stats: { ...cur.stats, [key]: cur.stats[key] + n } })
}

// Deezer and later MusicBrainz shipped after existing installs persisted their
// searchProviders array, so they would never see the new source without this one-shot
// addition at startup. Each source has its own marker (synced), which keeps a later
// launch — or the user's other Mac — from re-adding a source once its step has run.
export function migrateProviderDefaults(): void {
  const cur = getSettings()
  if (cur.deezerProviderMigrated && cur.musicbrainzProviderMigrated && cur.itunesProviderMigrated)
    return
  const searchProviders = [...cur.searchProviders]
  if (!cur.deezerProviderMigrated && !searchProviders.includes('deezer'))
    searchProviders.push('deezer')
  if (!cur.musicbrainzProviderMigrated && !searchProviders.includes('musicbrainz'))
    searchProviders.push('musicbrainz')
  if (!cur.itunesProviderMigrated && !searchProviders.includes('itunes'))
    searchProviders.push('itunes')
  saveSettings({
    searchProviders,
    deezerProviderMigrated: true,
    musicbrainzProviderMigrated: true,
    itunesProviderMigrated: true,
  })
}

const TRACK_IMPORT_FIELDS = ['bpm', 'key', 'mixName', 'isrc']

export function migrateImportFields(): void {
  const cur = getSettings()
  if (cur.trackImportFieldsMigrated) return
  const stored = cur.importFields ?? []
  saveSettings({
    importFields: stored.length
      ? [...stored, ...TRACK_IMPORT_FIELDS.filter((f) => !stored.includes(f))]
      : stored,
    trackImportFieldsMigrated: true,
  })
}

// 'always' was the default until the tag-edit copies filled a user's disk, and settings
// are saved whole, so every install that ever pressed Save carries it written out — the
// new default would never reach them. A deliberate 'always' looks the same, so it moves
// too; the marker (synced) keeps a later launch, or another Mac, from undoing it again
// once the user puts it back.
export function migrateBackupPolicy(): void {
  const cur = getSettings()
  if (cur.backupPolicyMigrated) return
  saveSettings({
    backupPolicy: cur.backupPolicy === 'always' ? 'audioChanges' : cur.backupPolicy,
    backupPolicyMigrated: true,
  })
}

// Same reason as migrateBackupPolicy: 30 days and 10 GB were the defaults, written out by
// every Save, so the smaller ones would never reach those installs. Each limit moves only
// if it still holds the old default; one the user changed to anything else stays.
export function migrateMixInBars(): void {
  const cur = getSettings()
  if (cur.mixInBarsMigrated) return
  saveSettings({ cueFlows: fixShippedMixIn(cur.cueFlows), mixInBarsMigrated: true })
}

// ⌘F was find & replace's own key until search took it, so one saved for it from then would
// take search's key away. Cleared once: a ⌘F the user gives it later is a choice, and
// Settings shows its clash with search.
export function migrateFindReplaceKey(): void {
  const cur = getSettings()
  if (cur.findReplaceKeyMigrated) return
  const { 'find-replace': saved, ...others } = cur.shortcutOverrides
  saveSettings({
    shortcutOverrides: saved && chordEquals(saved, ['mod', 'f']) ? others : cur.shortcutOverrides,
    findReplaceKeyMigrated: true,
  })
}

// Other Metadata shipped right under the form, and settings are saved whole, so that order is
// written out on every install that pressed Save. Moved once, and only from that place.
export function migrateOtherTagsLast(): void {
  const cur = getSettings()
  if (cur.otherTagsLastMigrated) return
  const sections = cur.editorSections
  const at = sections.findIndex((s) => s.id === 'otherTags')
  saveSettings({
    editorSections:
      at > 0 && sections[at - 1].id === 'form'
        ? [...sections.slice(0, at), ...sections.slice(at + 1), sections[at]]
        : sections,
    otherTagsLastMigrated: true,
  })
}

export function migrateBackupLimits(): void {
  const cur = getSettings()
  if (cur.backupLimitsMigrated) return
  saveSettings({
    backupRetentionDays:
      cur.backupRetentionDays === 30 ? TRASH_RETENTION_DAYS : cur.backupRetentionDays,
    backupMaxGb: cur.backupMaxGb === 10 ? TRASH_MAX_BYTES / 1024 ** 3 : cur.backupMaxGb,
    backupLimitsMigrated: true,
  })
}

// One that cannot be written, on a full disk or a settings folder mounted read-only, is left for
// the next launch: thrown, it kept the window from ever opening.
export function runMigrations(
  steps: readonly (() => void)[],
  onFail: (message: string) => void,
): void {
  for (const step of steps) {
    try {
      step()
    } catch (err) {
      onFail(`${step.name} could not be saved: ${String(err)}`)
    }
  }
}

const MENU_SETTINGS = [
  'shortcutOverrides',
  'language',
  'showListWaves',
  'showStackedWaves',
  'showListPositions',
  'showRailNames',
  'showSidebar',
] as const satisfies readonly (keyof Settings)[]

const QUEUE_LIBRARY_PATHS = [
  ['rekordbox', 'rekordboxDbPath'],
  ['engine', 'engineLibraryDir'],
  ['traktor', 'traktorNmlPath'],
] as const satisfies readonly (readonly [string, keyof Settings])[]

// The library each program reads, which names the library a smart list's link belongs to.
// Serato has no setting: its crates are always in the home folder's library.
const SMART_LIBRARY_SETTINGS = {
  rekordbox: 'rekordboxDbPath',
  engine: 'engineLibraryDir',
  traktor: 'traktorNmlPath',
  virtualdj: 'virtualdjLibraryDir',
} as const satisfies Partial<Record<DjProgram, keyof Settings>>

export function smartListLibrary(settings: Settings, program: DjProgram): string {
  return program === 'serato' ? '' : settings[SMART_LIBRARY_SETTINGS[program]]
}

// Where the smart lists are written and which tracks each holds.
const SMART_LIST_SETTINGS = [
  ...Object.values(SMART_LIBRARY_SETTINGS),
  'syncRekordbox',
  'syncTraktor',
  'syncEngineDj',
  'syncSerato',
  'syncVirtualdj',
  'groupingSeparator',
  'genreSeparator',
] as const satisfies readonly (keyof Settings)[]

// Rebinding a shortcut changes the menu accelerators, and pinning a language changes every
// menu label, so both need the menu rebuilt from the freshly saved settings.
export function settingsPatchEffects(patch: Partial<Settings>) {
  return {
    rebuildMenu: MENU_SETTINGS.some((key) => patch[key] !== undefined),
    pokeRekordboxWatch: patch.completeCuesOnClose !== undefined,
    announce: QUEUE_LIBRARY_PATHS.filter(([, key]) => patch[key] !== undefined).map(
      ([program]) => program,
    ),
    clearAutoMarkPending: patch.cueAutoMarkNew === false,
    syncSmartLists: SMART_LIST_SETTINGS.some((key) => patch[key] !== undefined),
  }
}
