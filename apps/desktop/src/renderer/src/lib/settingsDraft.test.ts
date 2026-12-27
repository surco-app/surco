import { describe, expect, it } from 'vitest'
import { BUNDLED_FLOWS } from '../../../shared/cueFlows'
import { DEFAULT_EDITOR_SECTIONS } from '../../../shared/editorSections'
import { DEFAULT_SESSION_WIZARD } from '../../../shared/sessionSettings'
import type { Settings } from '../../../shared/types'
import { buildSettingsPatch, type LocalDraft, pickLocal, pickSynced } from './settingsDraft'

const settings: Settings = {
  theme: 'system',
  density: 'normal',
  showListWaves: true,
  playerColumnWidths: {},
  showListPositions: true,
  matchingSuggestionsOpen: true,
  showRailNames: true,
  showSidebar: true,
  language: 'system',
  discogsToken: '',
  beatportUsername: '',
  beatportPassword: '',
  discogsFormats: [],
  discogsMaxResults: 10,
  searchProviders: ['discogs'],
  searchIgnoreWords: [],
  searchByAlbumFirst: false,
  autoCleanSpacing: false,
  autoCleanCase: false,
  outputDir: '/out',
  outputFormat: 'aiff',
  keepMp3Sources: false,
  clearListAfterConvert: false,
  addToAppleMusic: false,
  keepOutputCopy: true,
  overwriteOriginal: false,
  convertBesideOriginal: false,
  removeSourceAfterOutput: false,
  backupPolicy: 'always',
  backupRetentionDays: 30,
  backupMaxGb: 10,
  analysisCacheGb: 10,
  addToEngineDj: false,
  addToRekordbox: false,
  addToTraktor: false,
  engineLibraryDir: '/music/Engine Library',
  traktorNmlPath: '',
  rekordboxDbPath: '',
  syncTraktor: false,
  syncRekordbox: false,
  completeCuesOnClose: false,
  rekordboxPlaylistsFieldOffered: false,
  traktorPlaylistsFieldOffered: false,
  enginePlaylistsFieldOffered: false,
  seratoPlaylistsFieldOffered: false,
  syncEngineDj: false,
  addToSerato: false,
  syncSerato: false,
  addToVirtualdj: false,
  syncVirtualdj: false,
  virtualdjPlaylistsFieldOffered: false,
  virtualdjLibraryDir: '/Users/dj/Library/Application Support/VirtualDJ',
  betaUpdates: false,
  autoUpdates: true,
  audioOutput: null,
  headphones: null,
  silenceInPlaceWarning: false,
  silenceLossyWarning: false,
  traktorCueOffsetMs: 0,
  filenameFormat: '{artist} - {title}',
  titleFormat: '',
  autoApplyFilename: false,
  groupingPresets: ['House'],
  genrePresets: ['Techno'],
  genreSeparator: ', ',
  groupingSeparator: ', ',
  trimWhitespace: true,
  zeroPadTrack: true,
  fullReleaseDate: false,
  asciiFileNames: false,
  visibleFields: [],
  requiredFields: [],
  coverMaxSize: 1200,
  coverSquare: false,
  coverUpscale: false,
  replaceLowResCover: false,
  flacFinderCovers: false,
  mp3Quality: '320',
  outputBitDepth: 'source',
  outputSampleRate: 'source',
  flacCompression: '5',
  showSpectrum: true,
  activityPanel: null,
  resultsWidth: null,
  autoAnalyze: false,
  showWaveform: true,
  showLoudness: true,
  showEditorHints: true,
  autoMatch: false,
  continuousPlayback: false,
  keyNotation: 'camelot',
  normalize: { mode: 'none', targetLufs: -14, truePeakDb: -1, peakDb: -1 },
  declick: { mode: 'off', noise: 'off' },
  shortcutOverrides: {},
  editorSections: DEFAULT_EDITOR_SECTIONS,
  commandUsage: {},
  musicReviewIgnored: [],
  listReviewIgnored: [],
  cueFlows: BUNDLED_FLOWS,
  activeCueFlow: 'mine',
  cueJumpBars: 16,
  cueSaveThen: 'stay',
  libraryCopyAction: 'update',
  cueQuantize: 'bar',
  cueGridTolerance: 10,
  cueLettersByTime: true,
  cuePhrasesShown: true,
  cueGridMagnet: true,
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
  sessionWizard: { ...DEFAULT_SESSION_WIZARD },
  sessionsMade: [],
  matchingDismissed: [],
  commentsToFile: true,
  commentsReplace: false,
  hasSeenOnboarding: true,
  deezerProviderMigrated: true,
  musicbrainzProviderMigrated: true,
  itunesProviderMigrated: true,
  backupPolicyMigrated: true,
  backupLimitsMigrated: true,
  trackImportFieldsMigrated: true,
  conversionCount: 0,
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
  donateNudgeDismissed: false,
  donateNudgeLastShown: '',
  lastSeenChangelogVersion: '',
  similarSound: false,
  rekordboxOwnAnalysis: false,
}

const local: LocalDraft = {
  token: 'tok',
  outputDir: '/out',
  engineLibraryDir: '/music/Engine Library',
  traktorNmlPath: '',
  rekordboxDbPath: '',
  virtualdjLibraryDir: '/Users/dj/Library/Application Support/VirtualDJ',
  betaUpdates: false,
  autoUpdates: true,
  audioOutput: null,
  headphones: null,
  silenceInPlaceWarning: false,
  silenceLossyWarning: false,
  autoMatch: false,
  beatportUsername: '',
  analysisCacheGb: 10,
}

describe('pickSynced', () => {
  // The presets persist as arrays but edit as one comma-joined text field, so seeding has
  // to flatten them — and round-trip back through buildSettingsPatch unchanged.
  it('joins the preset arrays into comma text for editing', () => {
    const draft = pickSynced({ ...settings, groupingPresets: ['A', 'B'], genrePresets: ['C'] })
    expect(draft.grouping).toBe('A, B')
    expect(draft.genre).toBe('C')
    expect(draft.coverMaxSize).toBe('1200')
  })
})

describe('buildSettingsPatch', () => {
  it('round-trips the add-new-tracks switches of rekordbox and Traktor', () => {
    const patch = buildSettingsPatch(
      pickSynced({ ...settings, addToRekordbox: true, addToTraktor: true }),
      local,
    )
    expect(patch.addToRekordbox).toBe(true)
    expect(patch.addToTraktor).toBe(true)
  })

  // Save is the only way the checkbox's value reaches the stored settings, so a dropped
  // key would look saved and silently keep the source file.
  it('round-trips the remove-source switch, or Save would drop it', () => {
    const draft = pickSynced({ ...settings, removeSourceAfterOutput: true })
    expect(draft.removeSourceAfterOutput).toBe(true)
    expect(buildSettingsPatch(draft, local).removeSourceAfterOutput).toBe(true)
  })

  it('round-trips the Serato switches', () => {
    const patch = buildSettingsPatch(
      pickSynced({ ...settings, addToSerato: true, syncSerato: true }),
      local,
    )
    expect(patch.addToSerato).toBe(true)
    expect(patch.syncSerato).toBe(true)
  })

  it('keeps auto-match for a Beatport-only setup with a connected account', () => {
    const draft = { ...pickSynced(settings), searchProviders: ['beatport' as const] }
    const patch = buildSettingsPatch(draft, { ...local, autoMatch: true, beatportUsername: 'dj' })
    expect(patch.autoMatch).toBe(true)
  })

  it('never writes the Beatport account through a Settings save', () => {
    const patch = buildSettingsPatch(pickSynced(settings), { ...local, beatportUsername: 'dj' })
    expect(patch).not.toHaveProperty('beatportUsername')
  })

  // An emptied Other box would join tags with nothing, gluing "PopIndie Pop" into one.
  it('restores the comma when a separator is left blank', () => {
    const draft = { ...pickSynced(settings), genreSeparator: '', groupingSeparator: ';' }
    const patch = buildSettingsPatch(draft, local)
    expect(patch.genreSeparator).toBe(', ')
    expect(patch.groupingSeparator).toBe(';')
  })

  // The ignore phrases persist as an array but edit as one comma-joined text field,
  // exactly like the presets — same seeding, same clean-up on save.
  it('round-trips the search ignore words as comma text', () => {
    const draft = pickSynced({ ...settings, searchIgnoreWords: ['rip djotas good', 'remaster'] })
    expect(draft.searchIgnoreWords).toBe('rip djotas good, remaster')
    const patch = buildSettingsPatch(
      { ...draft, searchIgnoreWords: ' rip djotas good ,, remaster ,' },
      local,
    )
    expect(patch.searchIgnoreWords).toEqual(['rip djotas good', 'remaster'])
  })

  // Same shape as the presets, with one difference that matters: a settings file written
  // before the list existed has no such key, and opening Settings on it must not throw.
  it('round-trips the ignored genres as comma text, starting empty on older settings', () => {
    expect(pickSynced(settings).ignoredGenres).toBe('')
    const draft = pickSynced({ ...settings, ignoredGenres: ['Electronic', 'Pop'] })
    expect(draft.ignoredGenres).toBe('Electronic, Pop')
    const patch = buildSettingsPatch({ ...draft, ignoredGenres: ' Electronic ,, Pop ,' }, local)
    expect(patch.ignoredGenres).toEqual(['Electronic', 'Pop'])
  })

  // Presets edit as free comma text; on save they must split back into clean arrays with
  // stray whitespace and empty entries (a trailing comma, a double comma) dropped.
  it('parses comma text back into trimmed, non-empty preset arrays', () => {
    const draft = pickSynced({ ...settings })
    const patch = buildSettingsPatch({ ...draft, grouping: ' House , , Techno ,' }, local)
    expect(patch.groupingPresets).toEqual(['House', 'Techno'])
  })

  // A blank format would make every output collide on one name, so the default is restored.
  it('restores the default filename format when the field is left blank', () => {
    const draft = pickSynced({ ...settings })
    expect(buildSettingsPatch({ ...draft, filenameFormat: '   ' }, local).filenameFormat).toBe(
      '{artist} - {title}',
    )
  })

  // The cover cap is a free text field; a non-numeric or negative value can't be a size, so
  // it falls back to the default rather than persisting garbage.
  it('clamps an unparseable cover size to the default', () => {
    const draft = pickSynced({ ...settings })
    expect(buildSettingsPatch({ ...draft, coverMaxSize: 'abc' }, local).coverMaxSize).toBe(1200)
    expect(buildSettingsPatch({ ...draft, coverMaxSize: '-5' }, local).coverMaxSize).toBe(1200)
    expect(buildSettingsPatch({ ...draft, coverMaxSize: '800' }, local).coverMaxSize).toBe(800)
  })

  // Auto-match hits Discogs with the user's token; without one it cannot run, so saving must
  // never leave it enabled even if the toggle was on.
  it('forces auto-match off when there is no token, even if the toggle is on', () => {
    const draft = pickSynced({ ...settings })
    expect(buildSettingsPatch(draft, { ...local, token: '  ', autoMatch: true }).autoMatch).toBe(
      false,
    )
    expect(buildSettingsPatch(draft, { ...local, token: 'tok', autoMatch: true }).autoMatch).toBe(
      true,
    )
  })

  // Bandcamp needs no token, so the Search tab enables the toggle for a Bandcamp-only
  // setup — and Save must not silently undo the choice the UI just allowed. The gate is
  // autoMatchAvailable, the same rule the toggle, the wizard and the main process apply.
  it('keeps auto-match on for a Bandcamp-only setup without a token', () => {
    const draft = pickSynced({ ...settings, searchProviders: ['bandcamp'] })
    expect(buildSettingsPatch(draft, { ...local, token: '', autoMatch: true }).autoMatch).toBe(true)
  })

  // With zero sources there is nothing to match against; a token alone can't back it.
  it('forces auto-match off when no source is selected, even with a token', () => {
    const draft = pickSynced({ ...settings, searchProviders: [] })
    expect(buildSettingsPatch(draft, { ...local, token: 'tok', autoMatch: true }).autoMatch).toBe(
      false,
    )
  })

  // The rekordbox collection picked in Settings is where sync writes; if it fell out of the
  // patch the picker would show the new path and sync would keep writing the old one.
  it('saves the rekordbox collection path the user picked', () => {
    const draft = pickSynced({ ...settings })
    const patch = buildSettingsPatch(draft, { ...local, rekordboxDbPath: '/dj/master.db' })
    expect(patch.rekordboxDbPath).toBe('/dj/master.db')
  })

  // The token is stored trimmed so stray paste whitespace can't break the auth header.
  it('trims the token', () => {
    const draft = pickSynced({ ...settings })
    expect(buildSettingsPatch(draft, { ...local, token: '  tok  ' }).discogsToken).toBe('tok')
  })

  // The auto-apply toggle decides whether the naming pattern fills the output name on its
  // own, so it has to survive the draft round-trip unchanged to actually take effect on save.
  it('round-trips the auto-apply filename toggle', () => {
    const draft = pickSynced({ ...settings, autoApplyFilename: true })
    expect(draft.autoApplyFilename).toBe(true)
    expect(buildSettingsPatch(draft, local).autoApplyFilename).toBe(true)
  })

  it('round-trips the file names without accents toggle, or Save would drop it', () => {
    const draft = pickSynced({ ...settings, asciiFileNames: true })
    expect(buildSettingsPatch(draft, local).asciiFileNames).toBe(true)
  })

  // The choice of which fields Discogs may fill has to survive the draft round-trip, or
  // unticking a field in Settings would look right on screen and change nothing on save.
  it('round-trips the Discogs import fields', () => {
    const draft = pickSynced({ ...settings, importFields: ['album', 'country'] })
    expect(draft.importFields).toEqual(['album', 'country'])
    expect(buildSettingsPatch(draft, local).importFields).toEqual(['album', 'country'])
  })

  // Unticking every field is a real choice — "let Discogs fill nothing" — and an empty
  // array must reach the saved settings rather than being dropped as falsy along the way.
  it('saves an empty import-field selection instead of dropping it', () => {
    const draft = pickSynced({ ...settings, importFields: [] })
    expect(buildSettingsPatch(draft, local).importFields).toEqual([])
  })
})

describe('cue flows in the draft', () => {
  it('saves the flows and the active flow the Cues tab staged', () => {
    const synced = { ...pickSynced(settings), activeCueFlow: 'calls-only' }
    expect(buildSettingsPatch(synced, local).activeCueFlow).toBe('calls-only')
    expect(buildSettingsPatch(synced, local).cueFlows).toBe(settings.cueFlows)
  })

  it('saves the arrow jump the Cues tab staged', () => {
    const synced = { ...pickSynced(settings), cueJumpBars: 64 as const }
    expect(buildSettingsPatch(synced, local).cueJumpBars).toBe(64)
  })

  it('saves the quantize value the Cues tab staged', () => {
    const synced = { ...pickSynced(settings), cueQuantize: 'beat' as const }
    expect(buildSettingsPatch(synced, local).cueQuantize).toBe('beat')
  })

  it('saves the letter order the Cues tab staged', () => {
    const synced = { ...pickSynced(settings), cueLettersByTime: false }
    expect(buildSettingsPatch(synced, local).cueLettersByTime).toBe(false)
  })

  it('keeps Serato out of the flows across a Settings save once the DJ took it out', () => {
    const synced = pickSynced({ ...settings, cueFlowToSerato: false })
    expect(buildSettingsPatch(synced, local).cueFlowToSerato).toBe(false)
  })

  it('keeps VirtualDJ out of the flows across a Settings save once the DJ took it out', () => {
    const synced = pickSynced({ ...settings, cueFlowToVirtualdj: false })
    expect(buildSettingsPatch(synced, local).cueFlowToVirtualdj).toBe(false)
  })

  it('saves the VirtualDJ folder the DJ programs tab staged, as a setting of this Mac', () => {
    const patch = buildSettingsPatch(pickSynced(settings), {
      ...local,
      virtualdjLibraryDir: '/Volumes/Gigs/VirtualDJ',
    })
    expect(patch.virtualdjLibraryDir).toBe('/Volumes/Gigs/VirtualDJ')
    expect(
      pickLocal({ ...settings, virtualdjLibraryDir: '/x/VirtualDJ' }).virtualdjLibraryDir,
    ).toBe('/x/VirtualDJ')
  })

  it('saves the hidden sources the General tab staged', () => {
    const synced = { ...pickSynced(settings), hiddenSources: ['rekordbox' as const] }
    expect(buildSettingsPatch(synced, local).hiddenSources).toEqual(['rekordbox'])
  })
})

describe('pickLocal audio output', () => {
  it('carries the chosen device so the Settings modal can stage it', () => {
    const audioOutput = { id: 'dev-1', label: 'Booth' }
    expect(pickLocal({ ...settings, audioOutput }).audioOutput).toEqual(audioOutput)
  })

  it('carries the headphones output so the Settings modal can stage it', () => {
    const headphones = { kind: 'device' as const, id: 'dev-2', label: 'Booth phones' }
    expect(pickLocal({ ...settings, headphones }).headphones).toEqual(headphones)
  })
})
