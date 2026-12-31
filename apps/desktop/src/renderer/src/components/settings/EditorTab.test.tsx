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
import { formatCount } from '../../lib/stats'
import { installApi } from '../../test/api'
import { EditorTab } from './EditorTab'
import { SettingsHintsVisible } from './SettingsPrimitives'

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
      listening={null}
    />,
  )
  return patch
}

function renderSimilar(
  status: SimilarStatus,
  similarSound: boolean,
  { listening = null, heardCount = 0 }: { listening?: Listening; heardCount?: number } = {},
): {
  enable: ReturnType<typeof vi.fn>
  disable: ReturnType<typeof vi.fn>
  onChange: ReturnType<typeof vi.fn>
  heard: ReturnType<typeof vi.fn>
  rerender: (listening: Listening) => void
} {
  const enable = vi.fn().mockResolvedValue({ state: 'ready' })
  const disable = vi.fn().mockResolvedValue(undefined)
  const heard = vi.fn().mockResolvedValue(heardCount)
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
      fit: async () => ({ seedVocal: null, rows: [] }),
      heard,
    },
  })
  const tab = (at: Listening) => (
    <EditorTab
      synced={synced}
      patch={vi.fn()}
      similarSound={similarSound}
      onSimilarSound={onChange}
      listening={at}
    />
  )
  const { rerender } = render(tab(listening))
  return { enable, disable, onChange, heard, rerender: (at) => rerender(tab(at)) }
}

type Listening = { done: number; total: number } | null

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

  // The list of genres the DJ does not want is the counterpart of the genre buttons, so
  // it sits right under them where someone setting one up will see the other.
  it('stages the genres the DJ does not want, right under the genre buttons', () => {
    const patch = renderTab({ ignoredGenres: 'Electronic' })
    const field = screen.getByTestId('settings-ignored-genres')
    expect(field).toHaveValue('Electronic')
    expect(field).toHaveAccessibleName(i18n.t('settings.ignoredGenres'))
    expect(
      screen.getByTestId('settings-genre').compareDocumentPosition(field) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    fireEvent.change(field, { target: { value: 'Electronic, Pop' } })
    expect(patch).toHaveBeenCalledWith('ignoredGenres', 'Electronic, Pop')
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

  // The row reserves its action slot in every state, so the ring, the tick and the retry
  // trade places without the row ever changing size.
  it('keeps the action slot in place even with nothing to show', async () => {
    renderSimilar({ state: 'off' }, false)
    await screen.findByTestId('settings-similar-sound')
    expect(screen.getByTestId('settings-similar-slot')).toBeEmptyDOMElement()
  })

  it('shows the download filling a ring and the megabytes in the hint, since the DJ ticked it and must see it working', async () => {
    renderSimilar({ state: 'downloading', received: 12_400_000, total: 30_942_269 }, true)
    const hint = i18n.t('settings.similarSoundDownloading', { done: '12', total: '31' })
    const ring = await screen.findByTestId('settings-similar-progress')
    // The words are in the hint; the ring stays out of the screen reader so it is heard once
    expect(ring).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByTestId('settings-similar-slot')).toContainElement(ring)
    expect(screen.getByText(hint)).toBeInTheDocument()
  })

  it('jumps the ring to each amount where less motion is asked for', async () => {
    renderSimilar({ state: 'downloading', received: 12_400_000, total: 30_942_269 }, true)
    const ring = await screen.findByTestId('settings-similar-progress')
    expect(ring.lastElementChild).toHaveClass('motion-reduce:transition-none')
  })

  it('follows the listening run with the same ring once the engine is ready', async () => {
    renderSimilar({ state: 'ready' }, true, { listening: { done: 3, total: 10 } })
    const hint = i18n.t('settings.similarSoundListening', { count: 10, done: '3', total: '10' })
    await screen.findByTestId('settings-similar-progress')
    expect(screen.getByText(hint)).toBeInTheDocument()
  })

  it('says how many tracks the engine has heard once nothing is running, so the DJ knows it finished', async () => {
    renderSimilar({ state: 'ready' }, true, { heardCount: 1234 })
    expect(await screen.findByTestId('settings-similar-ready')).toHaveAccessibleName(
      i18n.t('settings.similarSoundReady'),
    )
    expect(
      await screen.findByText(
        i18n.t('settings.similarSoundHeard', {
          count: 1234,
          formatted: formatCount(1234, i18n.language),
        }),
      ),
    ).toBeInTheDocument()
    expect(screen.queryByTestId('settings-similar-progress')).toBeNull()
  })

  it('keeps the status line with explanations off, since it is the only place that says the engine finished', async () => {
    installApi({
      similar: {
        status: async () => ({ state: 'ready' }),
        onStatus: () => () => {},
        enable: vi.fn(),
        disable: vi.fn(),
        compute: async () => false,
        missing: async () => [],
        rank: async () => [],
        fit: async () => ({ seedVocal: null, rows: [] }),
        heard: vi.fn().mockResolvedValue(0),
      },
    })
    render(
      <SettingsHintsVisible value={false}>
        <EditorTab
          synced={synced}
          patch={vi.fn()}
          similarSound
          onSimilarSound={vi.fn()}
          listening={null}
        />
      </SettingsHintsVisible>,
    )
    await screen.findByTestId('settings-similar-ready')
    expect(await screen.findByText(i18n.t('settings.similarSoundDownloaded'))).toBeInTheDocument()
  })

  it('forgets the count once the engine goes off, since switching off deletes every vector', async () => {
    let push: (status: SimilarStatus) => void = () => {}
    installApi({
      similar: {
        status: async () => ({ state: 'ready' }),
        onStatus: (listener: (status: SimilarStatus) => void) => {
          push = listener
          return () => {}
        },
        enable: vi.fn(),
        disable: vi.fn(),
        compute: async () => false,
        missing: async () => [],
        rank: async () => [],
        fit: async () => ({ seedVocal: null, rows: [] }),
        heard: vi.fn().mockResolvedValueOnce(500).mockResolvedValue(0),
      },
    })
    render(
      <EditorTab
        synced={synced}
        patch={vi.fn()}
        similarSound
        onSimilarSound={vi.fn()}
        listening={null}
      />,
    )
    const heard500 = i18n.t('settings.similarSoundHeard', {
      count: 500,
      formatted: formatCount(500, i18n.language),
    })
    expect(await screen.findByText(heard500)).toBeInTheDocument()
    act(() => push({ state: 'off' }))
    act(() => push({ state: 'ready' }))
    expect(screen.queryByText(heard500)).toBeNull()
  })

  it('names only the engine when no track has been heard yet', async () => {
    renderSimilar({ state: 'ready' }, true)
    await screen.findByTestId('settings-similar-ready')
    expect(await screen.findByText(i18n.t('settings.similarSoundDownloaded'))).toBeInTheDocument()
  })

  it('counts again when a listening run ends, so the number grows with what was just heard', async () => {
    const { heard, rerender } = renderSimilar({ state: 'ready' }, true, {
      listening: { done: 9, total: 10 },
    })
    await screen.findByTestId('settings-similar-progress')
    heard.mockResolvedValue(10)
    rerender(null)
    await waitFor(() => expect(heard).toHaveBeenCalled())
    expect(
      await screen.findByText(i18n.t('settings.similarSoundHeard', { count: 10, formatted: '10' })),
    ).toBeInTheDocument()
  })

  it('says the download failed beside the retry', async () => {
    renderSimilar({ state: 'failed' }, true)
    await screen.findByTestId('settings-similar-retry')
    expect(screen.getByText(i18n.t('settings.similarSoundFailed'))).toBeInTheDocument()
  })
})
