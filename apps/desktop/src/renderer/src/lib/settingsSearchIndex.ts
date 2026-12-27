import type { DjProgram } from '../../../shared/djProgram'
import { offeredHere } from './platform'
import { SETTINGS_TABS, type SettingsTab } from './settingsTabs'

export interface SettingsSearchEntry {
  id: string
  tab: SettingsTab
  label: string
  anchor?: string
}

const SETTINGS_IDS: [SettingsTab, string[]][] = [
  [
    'general',
    [
      'theme',
      'density',
      'language',
      'audioOutput',
      'headphones',
      'sourcesTitle',
      'updates',
      'autoUpdates',
      'betaUpdates',
    ],
  ],
  [
    'search',
    [
      'searchProviders',
      'searchResultsSection',
      'discogsFormats',
      'maxResults',
      'searchMatchingSection',
      'searchByAlbumFirst',
      'autoCleanSpacing',
      'autoCleanCase',
    ],
  ],
  [
    'editor',
    [
      'grouping',
      'genre',
      'ignoredGenres',
      'titleFormat',
      'fullReleaseDate',
      'showSpectrum',
      'autoAnalyze',
      'similarSound',
      'showLoudness',
      'showEditorHints',
      'keyNotation',
    ],
  ],
  ['layout', ['sections.title']],
  ['artwork', ['coverMaxSize', 'coverUpscale', 'coverSquare', 'replaceLowRes', 'flacFinderCovers']],
  [
    'cues',
    [
      'cueFlows.flows',
      'cueFlows.manual.jump',
      'cueFlows.manual.quantize',
      'cueFlows.manual.gridTolerance',
      'cueFlows.autoMarkOnOpen',
      'cueFlows.autoMarkNew',
      'cueFlows.toReviewShown',
      'cueFlows.lettersByTime',
      'cueFlows.phrases.show',
      'cueFlows.phrases.auto',
    ],
  ],
  [
    'conversion',
    ['outputFormat', 'keepMp3Sources', 'mp3Quality', 'bitDepth', 'sampleRate', 'flacCompression'],
  ],
  [
    'naming',
    ['filenameFormat', 'autoApplyFilename', 'asciiFileNames', 'trimWhitespace', 'zeroPadTrack'],
  ],
  [
    'destination',
    [
      'destination',
      'clearListAfterConvert',
      'removeSourceAfterOutput',
      'originals',
      'originalBackup',
    ],
  ],
  [
    'programs',
    [
      'traktorSync',
      'traktorNmlPath',
      'traktorCueOffset',
      'rekordboxSync',
      'rekordboxDbPath',
      'completeCues',
      'engineSync',
      'seratoSync',
      'virtualdjLibrary',
      'virtualdjLibraryDir',
    ],
  ],
  ['advanced', ['configDir', 'backup', 'backups', 'cache', 'warnings', 'log']],
]

const ANCHORS: Record<string, string> = { completeCues: 'rekordboxSync' }

export const PROGRAM_OF_ANCHOR: Record<string, DjProgram> = {
  traktorSync: 'traktor',
  traktorNmlPath: 'traktor',
  traktorCueOffset: 'traktor',
  rekordboxSync: 'rekordbox',
  rekordboxDbPath: 'rekordbox',
  completeCues: 'rekordbox',
  engineSync: 'engine',
  seratoSync: 'serato',
  virtualdjLibrary: 'virtualdj',
  virtualdjLibraryDir: 'virtualdj',
}

export const SETTINGS_SEARCH_INDEX: SettingsSearchEntry[] = [
  ...SETTINGS_TABS.map((tab) => ({ id: `tabs.${tab}`, tab, label: `settings.tabs.${tab}` })),
  ...SETTINGS_IDS.flatMap(([tab, ids]) =>
    ids.map((id) => ({ id, tab, label: `settings.${id}`, anchor: ANCHORS[id] })),
  ),
  { id: 'declick.title', tab: 'processing', label: 'declick.title' },
  { id: 'normalize.title', tab: 'processing', label: 'normalize.title' },
]

export function settingsSearchIndexHere(): SettingsSearchEntry[] {
  return SETTINGS_SEARCH_INDEX.filter((entry) => {
    const program = PROGRAM_OF_ANCHOR[entry.anchor ?? entry.id]
    return !program || offeredHere(program)
  })
}
