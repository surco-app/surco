// @vitest-environment jsdom
import { BUNDLED_FLOWS } from '../../../../shared/cueFlows'
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_EDITOR_SECTIONS } from '../../../../shared/editorSections'
import type { SyncedDraft } from '../../lib/settingsDraft'
import '../../i18n'
import { NamingTab } from './NamingTab'

afterEach(cleanup)

const synced: SyncedDraft = {
  theme: 'system',
  density: 'normal',
  cueFlows: BUNDLED_FLOWS,
  activeCueFlow: 'mine',
  cueJumpBars: 16,
  cueQuantize: 'bar',
  cueGridTolerance: 10,
  cueLettersByTime: true,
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
  language: 'system',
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
  addToEngineDj: false,
  addToRekordbox: false,
  addToTraktor: false,
  syncTraktor: false,
  syncRekordbox: false,
  completeCuesOnClose: false,
  syncEngineDj: false,
  addToSerato: false,
  syncSerato: false,
  addToVirtualdj: false,
  syncVirtualdj: false,
  traktorCueOffsetMs: '0',
  filenameFormat: '{artist} - {title}',
  titleFormat: '',
  autoApplyFilename: false,
  grouping: '',
  genre: '',
  ignoredGenres: '',
  genreSeparator: ', ',
  groupingSeparator: ', ',
  trimWhitespace: true,
  zeroPadTrack: true,
  fullReleaseDate: false,
  asciiFileNames: false,
  visibleFields: [],
  customFields: [],
  importFields: [],
  requiredFields: [],
  coverMaxSize: '1200',
  coverSquare: false,
  coverUpscale: false,
  replaceLowResCover: false,
  flacFinderCovers: false,
  mp3Quality: '320',
  outputBitDepth: 'source',
  outputSampleRate: 'source',
  flacCompression: '5',
  showSpectrum: true,
  showLoudness: true,
  showEditorHints: true,
  autoAnalyze: false,
  keyNotation: 'camelot',
  normalize: { mode: 'none', targetLufs: -14, truePeakDb: -1, peakDb: -1 },
  declick: { mode: 'off', noise: 'off' },
  shortcutOverrides: {},
  editorSections: DEFAULT_EDITOR_SECTIONS,
  discogsFormats: [],
  discogsMaxResults: 10,
  searchProviders: ['discogs'],
  autoMatchProviders: ['discogs'],
  searchIgnoreWords: '',
  searchByAlbumFirst: false,
  autoCleanSpacing: false,
  autoCleanCase: false,
}

function renderTab(over: Partial<SyncedDraft> = {}) {
  const patch = vi.fn()
  render(<NamingTab synced={{ ...synced, ...over }} patch={patch} />)
  return patch
}

// A custom field has no sample value, so the preview shows its name where its token sits:
// the user sees the pattern uses it instead of a gap that reads like a typo.
describe('NamingTab custom field token', () => {
  it('previews a custom field token with the field name', () => {
    renderTab({
      filenameFormat: '{artist} [{vinylCondition}]',
      customFields: [{ key: 'vinylCondition', label: 'Estado del vinilo' }],
    })
    expect(screen.getByTestId('settings-format-preview')).toHaveTextContent('[Estado del vinilo]')
  })
})

describe('NamingTab filename preview extension', () => {
  // ALAC lives in an .m4a container; the raw format name was shown instead of the
  // real on-disk extension.
  it('shows the ALAC container extension, not the format name', () => {
    renderTab({ outputFormat: 'alac' })
    expect(screen.getByTestId('settings-format-preview')).toHaveTextContent(/\.m4a$/)
  })

  // 'source' has no extension of its own; the preview falls back to what a
  // per-file resolution would default to (AIFF, the app's own default).
  it('shows the AIFF fallback extension for "same as source"', () => {
    renderTab({ outputFormat: 'source' })
    expect(screen.getByTestId('settings-format-preview')).toHaveTextContent(/\.aiff$/)
  })
})

describe('NamingTab scope', () => {
  it('keeps only what shapes the file name, since the title format and the release date rewrite tags and live in Editor', () => {
    renderTab()
    expect(screen.queryByTestId('settings-title-format')).not.toBeInTheDocument()
    expect(screen.queryByTestId('settings-full-release-date')).not.toBeInTheDocument()
  })
})

describe('NamingTab file names without accents', () => {
  it('stages the toggle', () => {
    const patch = renderTab()
    fireEvent.click(screen.getByTestId('settings-ascii-file-names'))
    expect(patch).toHaveBeenCalledWith('asciiFileNames', true)
  })

  it('previews the plain spelling the file will get, so the name on disk is no surprise', () => {
    renderTab({ filenameFormat: 'Röyksopp - {title}', asciiFileNames: true })
    expect(screen.getByTestId('settings-format-preview')).toHaveTextContent(/^Royksopp - /)
  })
})
