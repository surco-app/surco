// @vitest-environment jsdom
import { BUNDLED_FLOWS } from '../../../../shared/cueFlows'
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_EDITOR_SECTIONS } from '../../../../shared/editorSections'
import { EMBEDDING_TOTAL_MB } from '../../../../shared/embeddingAssets'
import type { SimilarStatus } from '../../../../shared/similar'
import i18n from '../../i18n'
import type { SyncedDraft } from '../../lib/settingsDraft'
import { installApi } from '../../test/api'
import { EditorTab } from './EditorTab'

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
  discogsFormats: [],
  discogsMaxResults: 10,
  searchProviders: ['discogs'],
  autoMatchProviders: ['discogs'],
  searchIgnoreWords: '',
  searchByAlbumFirst: false,
  autoCleanSpacing: false,
  autoCleanCase: false,
  editorSections: DEFAULT_EDITOR_SECTIONS,
}

function renderTab(over: Partial<SyncedDraft> = {}): ReturnType<typeof vi.fn> {
  const patch = vi.fn()
  installApi()
  render(
    <EditorTab
      synced={{ ...synced, ...over }}
      patch={patch}
      similarSound={false}
      onSimilarSound={vi.fn()}
    />,
  )
  return patch
}

function renderSimilar(
  status: SimilarStatus,
  similarSound: boolean,
): {
  enable: ReturnType<typeof vi.fn>
  disable: ReturnType<typeof vi.fn>
  onChange: ReturnType<typeof vi.fn>
} {
  const enable = vi.fn().mockResolvedValue({ state: 'ready' })
  const disable = vi.fn().mockResolvedValue(undefined)
  const onChange = vi.fn()
  installApi({
    similar: {
      status: async () => status,
      onStatus: () => () => {},
      enable,
      disable,
      compute: async () => false,
      missing: async () => [],
      rank: async () => [],
    },
  })
  render(
    <EditorTab
      synced={synced}
      patch={vi.fn()}
      similarSound={similarSound}
      onSimilarSound={onChange}
    />,
  )
  return { enable, disable, onChange }
}

// The Editor tab holds the editor's behaviour preferences; the section layout lives in
// its own Sections tab now (see LayoutTab.test).
describe('EditorTab preferences', () => {
  it('stages the grouping and genre quick-button lists', () => {
    const patch = renderTab()
    fireEvent.change(screen.getByTestId('settings-grouping'), { target: { value: 'Bases' } })
    expect(patch).toHaveBeenCalledWith('grouping', 'Bases')
    fireEvent.change(screen.getByTestId('settings-genre'), { target: { value: 'Techno' } })
    expect(patch).toHaveBeenCalledWith('genre', 'Techno')
  })

  it('stages the spectrum and loudness toggles', () => {
    const patch = renderTab()
    fireEvent.click(screen.getByTestId('settings-show-spectrum'))
    expect(patch).toHaveBeenCalledWith('showSpectrum', false)
    fireEvent.click(screen.getByTestId('settings-show-loudness'))
    expect(patch).toHaveBeenCalledWith('showLoudness', false)
  })

  // Analyze-everything only means something while the spectrum analysis is on, so it's
  // disabled (still visible) when the spectrum is off.
  it('disables analyze-on-import while the spectrum is off', () => {
    renderTab({ showSpectrum: false })
    expect(screen.getByTestId('settings-auto-analyze')).toBeDisabled()
  })

  it('nests analyze-on-import under the quality analysis it depends on', () => {
    renderTab()
    const nested = screen.getByTestId('settings-auto-analyze-nested')
    expect(nested).toContainElement(screen.getByTestId('settings-auto-analyze'))
    expect(screen.getByTestId('settings-quality-analysis')).toContainElement(nested)
    expect(screen.getByTestId('settings-quality-analysis')).toContainElement(
      screen.getByTestId('settings-show-spectrum'),
    )
    expect(nested).not.toContainElement(screen.getByTestId('settings-show-spectrum'))
  })

  it('stages the key notation choice', () => {
    const patch = renderTab()
    fireEvent.click(screen.getByTestId('settings-key-notation-musical'))
    expect(patch).toHaveBeenCalledWith('keyNotation', 'musical')
  })

  // The section layout manager moved to the Sections tab — it must not render here.
  it('no longer renders the section rows', () => {
    renderTab()
    expect(screen.queryByTestId('settings-section-row-form')).not.toBeInTheDocument()
  })
})

describe('EditorTab inline explanations toggle', () => {
  it('stages the inline explanations preference', () => {
    const patch = renderTab()
    fireEvent.click(screen.getByTestId('settings-show-editor-hints'))
    expect(patch).toHaveBeenCalledWith('showEditorHints', false)
  })
})

describe('EditorTab blocks', () => {
  it('names each block, so the analysis switches and the key notation do not read as more quick buttons', () => {
    renderTab()
    const named = (testid: string) => {
      const section = screen.getByTestId(testid).closest('section') as HTMLElement
      return within(section).getAllByRole('heading')[0].textContent
    }
    expect(named('settings-grouping')).toBe(i18n.t('settings.editorQuickButtonsTitle'))
    expect(named('settings-title-format')).toBe(i18n.t('settings.editorTagsTitle'))
    expect(named('settings-show-spectrum')).toBe(i18n.t('settings.editorAnalysisTitle'))
    expect(named('settings-key-notation-camelot')).toBe(i18n.t('settings.editorKeyTitle'))
  })

  it('does not name its own sub-tab like the tab that holds it, in any language', async () => {
    for (const lang of ['es', 'en', 'de', 'fr', 'pt-BR', 'ja', 'ca', 'it']) {
      await i18n.changeLanguage(lang)
      expect(i18n.t('settings.tabs.editor')).not.toBe(i18n.t('settings.entries.editor'))
    }
    await i18n.changeLanguage('es')
  })
})

describe('EditorTab tag options', () => {
  it('edits the title format here, next to the tags it rewrites, with a preview of the result', () => {
    const patch = renderTab({ titleFormat: '({trackNumber}) {title}' })
    expect(screen.getByTestId('settings-title-format-preview')).toHaveTextContent(
      '(03) Take me into the sky',
    )
    fireEvent.change(screen.getByTestId('settings-title-format'), { target: { value: '{title}' } })
    expect(patch).toHaveBeenCalledWith('titleFormat', '{title}')
  })

  it('stages the full release date toggle', () => {
    const patch = renderTab()
    fireEvent.click(screen.getByTestId('settings-full-release-date'))
    expect(patch).toHaveBeenCalledWith('fullReleaseDate', true)
  })
})

describe('EditorTab sound engine checkbox', () => {
  it('asks the main process to download and enable, since only it knows when the engine verified, then refreshes the view', async () => {
    const { enable, onChange } = renderSimilar({ state: 'off' }, false)
    fireEvent.click(screen.getByTestId('settings-similar-sound'))
    await waitFor(() => expect(enable).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
  })

  it('switches off through the main process so the downloaded files are cleared', async () => {
    const { disable, enable, onChange } = renderSimilar({ state: 'ready' }, true)
    fireEvent.click(screen.getByTestId('settings-similar-sound'))
    await waitFor(() => expect(disable).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
    expect(enable).not.toHaveBeenCalled()
  })

  // A cleanup that fails must still leave the box showing what the main process now says,
  // and must not surface as an unhandled error in the window.
  it('refreshes the view when switching off fails, without an unhandled rejection', async () => {
    const { disable, onChange } = renderSimilar({ state: 'ready' }, true)
    disable.mockRejectedValue(new Error('busy'))
    fireEvent.click(screen.getByTestId('settings-similar-sound'))
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
    await new Promise((r) => setTimeout(r, 0))
  })

  it('stays visible and checked while downloading, because Settings dims options instead of hiding them', async () => {
    renderSimilar({ state: 'downloading', received: 10, total: 100 }, false)
    await waitFor(() => expect(screen.getByTestId('settings-similar-sound')).toBeChecked())
  })

  it('reads unchecked after a failed download so ticking it again retries', async () => {
    renderSimilar({ state: 'failed' }, false)
    await screen.findByTestId('settings-similar-sound')
    expect(screen.getByTestId('settings-similar-sound')).not.toBeChecked()
  })

  // An update's engine files failed to download again with the switch still on: unticking it
  // to try again would delete every vector, so the row offers the retry on its own.
  it('offers a retry that downloads again without switching off when the switch is on and the download failed', async () => {
    const { enable, disable, onChange } = renderSimilar({ state: 'failed' }, true)
    const retry = await screen.findByTestId('settings-similar-retry')
    expect(retry).toHaveAccessibleName(i18n.t('settings.similarSoundRetry'))
    fireEvent.click(retry)
    await waitFor(() => expect(enable).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
    expect(disable).not.toHaveBeenCalled()
  })

  it('offers no retry while the engine works or the switch is off', async () => {
    renderSimilar({ state: 'ready' }, true)
    await screen.findByTestId('settings-similar-sound')
    await act(async () => {})
    expect(screen.queryByTestId('settings-similar-retry')).toBeNull()
    cleanup()
    renderSimilar({ state: 'failed' }, false)
    await screen.findByTestId('settings-similar-sound')
    await act(async () => {})
    expect(screen.queryByTestId('settings-similar-retry')).toBeNull()
  })

  it('names the download size in the hint so nobody downloads it by surprise', () => {
    renderSimilar({ state: 'off' }, false)
    const hint = i18n.t('settings.similarSoundHint', { mb: EMBEDDING_TOTAL_MB })
    expect(hint).toContain(String(EMBEDDING_TOTAL_MB))
    expect(screen.getByText(hint)).toBeInTheDocument()
  })
})
