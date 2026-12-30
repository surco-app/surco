// @vitest-environment jsdom
import { BUNDLED_FLOWS } from '../../../shared/cueFlows'
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  act,
  cleanup,
  fireEvent,
  render as renderPlain,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// SettingsModal reads window.api.platform at module load, so stub it before the
// component is imported.
vi.hoisted(() => {
  ;(globalThis.window as unknown as { api: unknown }).api = {
    platform: 'darwin',
    getConfigDir: async () => null,
    defaultConfigDir: async () => '/Users/test/Library/Application Support/Surco',
    cacheStats: async () => ({ files: 0, bytes: 0 }),
    clearCache: async () => {},
    detectTraktorNmlPath: async () => null,
    rekordboxCollection: async () => '',
    dj: { available: async () => false },
    similar: {
      status: async () => ({ state: 'off' }),
      onStatus: () => () => {},
    },
    cueProfile: async () => ({ profile: null, edits: { count: 0, sinceLearn: 0 }, marked: 0 }),
    onCueProfileChanged: () => () => {},
  }
})

import { DEFAULT_EDITOR_SECTIONS } from '../../../shared/editorSections'
import { DEFAULT_SESSION_WIZARD } from '../../../shared/sessionSettings'
import type { Settings } from '../../../shared/types'
import i18n from '../i18n'
import { FIELD_DEFS } from '../lib/fields'
import { SETTINGS_SEARCH_INDEX } from '../lib/settingsSearchIndex'
import { SETTINGS_TABS, type SettingsTab } from '../lib/settingsTabs'

import { DONATE_URL, SettingsModal } from './SettingsModal'

const render = (ui: ReactElement) =>
  renderPlain(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>)

afterEach(cleanup)

const settings: Settings = {
  theme: 'system',
  density: 'normal',
  showListWaves: true,
  playerColumnWidths: {},
  showListPositions: true,
  matchingSuggestionsOpen: true,
  showRailNames: true,
  showSidebar: true,
  cueFlows: BUNDLED_FLOWS,
  activeCueFlow: 'mine',
  cueJumpBars: 16,
  cueSaveThen: 'stay',
  libraryCopyAction: 'update',
  cueQuantize: 'bar',
  cueGridTolerance: 10,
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
  sessionWizard: { ...DEFAULT_SESSION_WIZARD },
  sessionsMade: [],
  matchingDismissed: [],
  commentsToFile: true,
  commentsReplace: false,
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
  virtualdjPlaylistsFieldOffered: false,
  virtualdjLibraryDir: '/Users/dj/Library/Application Support/VirtualDJ',
  syncEngineDj: false,
  addToSerato: false,
  syncSerato: false,
  addToVirtualdj: false,
  syncVirtualdj: false,
  betaUpdates: false,
  autoUpdates: true,
  audioOutput: null,
  headphones: null,
  traktorCueOffsetMs: 0,
  filenameFormat: '',
  titleFormat: '',
  autoApplyFilename: false,
  groupingPresets: [],
  genrePresets: [],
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
  silenceInPlaceWarning: false,
  silenceLossyWarning: false,
  lastSeenChangelogVersion: '',
  similarSound: false,
  rekordboxOwnAnalysis: false,
}

// Joined tabs sit behind their sidebar row: open the row, then pick the tab in its switcher.
const openTab = (row: string, tab: string): void => {
  fireEvent.click(screen.getByTestId(`settings-tab-${row}`))
  fireEvent.click(screen.getByTestId(`settings-subtab-${tab}`))
}

function openNaming() {
  render(
    <SettingsModal
      settings={settings}
      onClose={() => {}}
      onSave={() => {}}
      onPreviewTheme={() => {}}
      onSettingsReplaced={() => {}}
    />,
  )
  fireEvent.click(screen.getByTestId('settings-tab-naming'))
}

describe('SettingsModal sidebar indicator', () => {
  // The active tab's highlight is one pill that TRAVELS between rows (same pattern as
  // the segmented control's sliding relief) — so the buttons themselves must not paint
  // their own background, or two highlights would show while the pill is mid-slide.
  // Presentational only: hidden from assistive tech and transparent to the pointer,
  // aria-selected on the real buttons stays the source of truth.
  it('backs the active tab with one presentational sliding pill', () => {
    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
      />,
    )
    const pill = screen.getByTestId('settings-tab-indicator')
    expect(pill).toHaveAttribute('aria-hidden', 'true')
    fireEvent.click(screen.getByTestId('settings-tab-naming'))
    expect(screen.getByTestId('settings-tab-indicator')).toBeInTheDocument()
  })

  // Holding an arrow walks the tabs faster than the slide lasts, so the pill would trail them.
  it('puts the pill on the tab at once when an arrow key chose it', () => {
    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
      />,
    )
    fireEvent.keyDown(screen.getByTestId('settings-tab-general'), { key: 'ArrowDown' })
    const pill = screen.getByTestId('settings-tab-indicator')
    expect(pill).toHaveClass('transition-none')
    expect(pill).not.toHaveClass('duration-200')
  })

  it('slides the pill to the tab a click chose', () => {
    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
      />,
    )
    fireEvent.pointerDown(window)
    fireEvent.click(screen.getByTestId('settings-tab-naming'))
    const pill = screen.getByTestId('settings-tab-indicator')
    expect(pill).toHaveClass('duration-200')
    expect(pill).not.toHaveClass('transition-none')
  })
})

describe('SettingsModal settings export', () => {
  // A failed export used to reject into the void: the click did nothing visible and no
  // file was written. It says so beside the buttons, in the user's language, not in a
  // system alert carrying main's raw English.
  it('reports an export failure instead of failing silently', async () => {
    ;(window.api as unknown as { exportSettings: () => Promise<string | null> }).exportSettings = vi
      .fn()
      .mockRejectedValue(new Error('disk full'))
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {})
    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        initialTab="advanced"
        onSettingsReplaced={() => {}}
      />,
    )
    fireEvent.click(screen.getByTestId('settings-export'))
    expect(await screen.findByTestId('settings-file-error')).toHaveTextContent(
      i18n.t('settings.exportFailed', { reason: 'disk full' }),
    )
    expect(alert).not.toHaveBeenCalled()
    alert.mockRestore()
  })
})

describe('SettingsModal cover size clamp', () => {
  // An invalid cap used to save silently as 1200 — the typed value just vanished on
  // the next open. Clamping visibly on blur shows the figure that will be in effect.
  it('snaps an invalid cover size back to the default where the user can see it', async () => {
    openNaming()
    fireEvent.click(screen.getByTestId('settings-tab-artwork'))
    const input = screen.getByTestId('settings-cover-max') as HTMLInputElement
    fireEvent.change(input, { target: { value: '-5' } })
    fireEvent.blur(input)
    expect(input.value).toBe('1200')
  })
})

describe('SettingsModal tablist', () => {
  function open() {
    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
      />,
    )
  }

  // The tabs are a vertical ARIA tablist down the side, so Up/Down move between them
  // (Home/End jump to the ends) the way a native macOS Settings sidebar behaves — not by
  // Tabbing through ten separate buttons.
  // Opening Settings with ⌘, used to land on the sidebar with the focus ring drawn over
  // the selection pill, two marks on one row. macOS opens its Settings with the selection
  // alone, and the ring only shows once the user starts moving with the keyboard.
  it('opens with focus on the active tab but without the keyboard ring', () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    open()
    const general = screen.getByTestId('settings-tab-general')
    expect(general).toHaveFocus()
    const onGeneral = focus.mock.contexts.indexOf(general)
    expect(focus.mock.calls[onGeneral]).toEqual([{ focusVisible: false }])
    focus.mockClear()
    fireEvent.keyDown(general, { key: 'ArrowDown' })
    expect(focus.mock.calls[0]).toEqual([])
    focus.mockRestore()
  })

  it('moves between tabs with the up/down and Home/End keys, wrapping around', () => {
    open()
    const list = screen.getByRole('tablist')
    expect(list).toHaveAttribute('aria-orientation', 'vertical')
    const general = screen.getByTestId('settings-tab-general')
    expect(general).toHaveAttribute('role', 'tab')
    expect(general).toHaveAttribute('aria-selected', 'true')
    general.focus()
    fireEvent.keyDown(general, { key: 'ArrowDown' })
    const shortcuts = screen.getByTestId('settings-tab-shortcuts')
    expect(shortcuts).toHaveAttribute('aria-selected', 'true')
    expect(shortcuts).toHaveFocus()
    fireEvent.keyDown(shortcuts, { key: 'Home' })
    expect(screen.getByTestId('settings-tab-general')).toHaveFocus()
    // Up from the first tab wraps to the last.
    fireEvent.keyDown(screen.getByTestId('settings-tab-general'), { key: 'ArrowUp' })
    expect(screen.getByTestId('settings-tab-advanced')).toHaveFocus()
  })

  // A tablist may only own tabs: the group headings and their wrappers sat in it as stray
  // paragraphs and generics, so VoiceOver miscounted the tabs and read headings as items.
  // Everything in the list that is not a tab (or the decorative pill) is presentational.
  it('keeps the group headings and wrappers out of the tablist semantics', () => {
    open()
    const stray = Array.from(screen.getByRole('tablist').querySelectorAll('*')).filter(
      (el) =>
        !el.closest('[role="tab"]') &&
        !el.closest('[aria-hidden="true"]') &&
        !el.hasAttribute('role'),
    )
    expect(stray).toEqual([])
  })

  // The sidebar groups the tabs under headings, but the arrow keys still walk the whole
  // list — a group boundary is a visual divider, not a stop. Down from the last tab of one
  // group lands on the first of the next.
  it('crosses group boundaries with the arrow keys', () => {
    open()
    const shortcuts = screen.getByTestId('settings-tab-shortcuts')
    shortcuts.focus()
    fireEvent.keyDown(shortcuts, { key: 'ArrowDown' })
    expect(screen.getByTestId('settings-tab-search')).toHaveFocus()
  })

  it('heads the panel with the open tab, the level above the sections inside it, and follows tab switches', () => {
    open()
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(
      i18n.t('settings.tabs.general'),
    )
    fireEvent.click(screen.getByTestId('settings-tab-cues'))
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(
      i18n.t('settings.tabs.cues'),
    )
  })

  it('leaves room at the top of the scrolling body while Cues is open, so a control focused by Shift+Tab never ends up hidden under the pinned preview, and takes it back on the other tabs', () => {
    open()
    expect(screen.getByRole('tabpanel')).toHaveAttribute('data-pinned-preview', 'false')
    fireEvent.click(screen.getByTestId('settings-tab-cues'))
    expect(screen.getByRole('tabpanel')).toHaveAttribute('data-pinned-preview', 'true')
    expect(screen.getByRole('tabpanel')).toContainElement(
      screen.getByTestId('cue-flow-bench-preview'),
    )
    fireEvent.click(screen.getByTestId('settings-tab-general'))
    expect(screen.getByRole('tabpanel')).toHaveAttribute('data-pinned-preview', 'false')
  })

  it('keeps the close button in the panel heading, outside the scrolling tab body, so no tab content can run under it', () => {
    open()
    const close = screen.getByTestId('settings-close')
    expect(screen.getByRole('tabpanel')).not.toContainElement(close)
    expect(close.parentElement).toContainElement(screen.getByRole('heading', { level: 2 }))
  })
})

describe('SettingsModal Traktor collection', () => {
  // La autodetección PROPONE, nunca impone. El collection.nml es la biblioteca entera
  // de un DJ, y escribir en una colección que el usuario no ha confirmado no es
  // aceptable: Traktor crea una carpeta por versión y la del usuario puede estar fuera
  // del sitio estándar, así que detectar bien no es lo mismo que acertar. Guardar sin
  // tocar nada tiene que dejar traktorNmlPath vacío aunque se haya detectado una ruta.
  it('never saves a detected collection path the user did not accept', async () => {
    const detected = '/Users/test/Documents/Native Instruments/Traktor 4.5.0/collection.nml'
    const api = (globalThis.window as unknown as { api: Record<string, unknown> }).api
    const previous = api.detectTraktorNmlPath
    api.detectTraktorNmlPath = async () => detected
    const onSave = vi.fn()

    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={onSave}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
      />,
    )
    await waitFor(() => expect(screen.getByTestId('settings-close')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('settings-theme-dark'))
    fireEvent.click(screen.getByTestId('settings-close'))

    expect(onSave).toHaveBeenCalled()
    expect(onSave.mock.calls[0][0]).not.toMatchObject({ traktorNmlPath: detected })
    api.detectTraktorNmlPath = previous
  })
})

describe('SettingsModal Traktor collection in use', () => {
  // Checked against the collection being edited, not the saved one: picking another file
  // has to clear or raise the warning before Settings closes.
  it('asks which collection Traktor uses for the chosen one and warns when it is another', async () => {
    const chosen = '/Users/test/Documents/Native Instruments/Traktor 4.4.0/collection.nml'
    const inUse = '/Users/test/Documents/Native Instruments/Traktor 4.0.2/collection.nml'
    const api = (globalThis.window as unknown as { api: Record<string, unknown> }).api
    const previous = api.traktorCollectionInUse
    const asked = vi.fn(async (path: string) => (path === chosen ? inUse : null))
    api.traktorCollectionInUse = asked

    render(
      <SettingsModal
        settings={{ ...settings, traktorNmlPath: chosen }}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
      />,
    )
    fireEvent.click(await screen.findByTestId('settings-tab-programs'))

    expect(await screen.findByTestId('settings-traktor-nml-mismatch')).toHaveTextContent(inUse)
    expect(asked).toHaveBeenCalledWith(chosen)
    api.traktorCollectionInUse = previous
  })
})

describe('SettingsModal applies changes as they are made', () => {
  function renderModal(over: { onSave?: () => void; onClose?: () => void } = {}) {
    render(
      <SettingsModal
        settings={settings}
        onClose={over.onClose ?? (() => {})}
        onSave={over.onSave ?? (() => {})}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
      />,
    )
  }

  // What the DJ types is free comma text; what the apply paths read is a clean list, so a
  // stray space or a doubled comma must not become a name that never matches.
  it('saves the genres the DJ does not want as a clean list', () => {
    const onSave = vi.fn()
    renderModal({ onSave })
    fireEvent.click(screen.getByTestId('settings-tab-editor'))
    fireEvent.change(screen.getByTestId('settings-ignored-genres'), {
      target: { value: ' Electronic ,, Pop ' },
    })
    fireEvent.click(screen.getByTestId('settings-close'))
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ ignoredGenres: ['Electronic', 'Pop'] }),
    )
  })

  it('applies a choice on its own, as macOS System Settings does, with no Save to forget', async () => {
    const onSave = vi.fn()
    renderModal({ onSave })
    fireEvent.click(screen.getByTestId('settings-language'))
    fireEvent.click(screen.getByTestId('settings-language-option-es'))
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ language: 'es' })),
    )
    expect(screen.queryByTestId('settings-save')).not.toBeInTheDocument()
  })

  it('keeps a change made just before closing even though saves are batched while typing', () => {
    const onSave = vi.fn()
    const onClose = vi.fn()
    renderModal({ onSave, onClose })
    fireEvent.click(screen.getByTestId('settings-language'))
    fireEvent.click(screen.getByTestId('settings-language-option-es'))
    fireEvent.click(screen.getByTestId('settings-close'))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ language: 'es' }))
    expect(onClose).toHaveBeenCalled()
  })

  it('writes nothing when Settings is only looked at', () => {
    const onSave = vi.fn()
    renderModal({ onSave })
    fireEvent.click(screen.getByTestId('settings-close'))
    expect(onSave).not.toHaveBeenCalled()
  })

  it('leaves on a backdrop click or Escape without asking, since nothing is ever held back', () => {
    const onClose = vi.fn()
    renderModal({ onClose })
    fireEvent.click(screen.getByTestId('settings-theme-dark'))
    fireEvent.click(screen.getByTestId('settings-backdrop'))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(fireEvent.keyDown(document.body, { key: 'Escape' })).toBe(true)
    expect(screen.queryByTestId('confirm-ok')).not.toBeInTheDocument()
  })
})

describe('SettingsModal auto-match', () => {
  // The Discogs token and auto-match live under the Search tab, so open straight to it.
  function openSearch(onSave: (patch: Partial<Settings>) => void = () => {}) {
    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={onSave}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
        initialTab="search"
      />,
    )
  }

  // Auto-match spends Discogs requests across a whole import, so it needs the user's own token
  // (its own rate-limit bucket). The toggle stays inert until one is entered.
  it('disables the auto-match toggle until a Discogs token is entered', () => {
    openSearch()
    expect(screen.getByTestId('settings-auto-match')).toBeDisabled()
    fireEvent.change(screen.getByTestId('settings-token'), { target: { value: 'tok' } })
    expect(screen.getByTestId('settings-auto-match')).toBeEnabled()
  })

  // Bandcamp is opt-in: ticking it adds the source the editor search queries, alongside
  // Discogs, so the user can reach self-released and Bandcamp-exclusive material.
  it('adds Bandcamp to the searched providers when its checkbox is ticked', () => {
    const onSave = vi.fn()
    openSearch(onSave)
    fireEvent.click(screen.getByTestId('settings-provider-bandcamp'))
    fireEvent.click(screen.getByTestId('settings-close'))
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ searchProviders: ['discogs', 'bandcamp'] }),
    )
  })

  // The results column's menu changes only the search list, so auto-match keeps its own;
  // Settings is where the two are set together again.
  it('sets the sources auto-match searches along with the search sources', () => {
    const onSave = vi.fn()
    openSearch(onSave)
    fireEvent.click(screen.getByTestId('settings-provider-bandcamp'))
    fireEvent.click(screen.getByTestId('settings-close'))
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ autoMatchProviders: ['discogs', 'bandcamp'] }),
    )
  })

  // The token and auto-match only act on Discogs results, so they're disabled (and
  // flagged) when Discogs isn't a chosen source — no inert, confusing controls.
  it('disables the Discogs-only settings when Discogs is not a search source', () => {
    openSearch()
    fireEvent.click(screen.getByTestId('settings-provider-discogs'))
    expect(screen.getByTestId('settings-token')).toBeDisabled()
    expect(screen.getByTestId('settings-auto-match')).toBeDisabled()
  })

  // artexjay's request: MusicBrainz rows name their medium too, so the same filter trims
  // them. Turning Discogs off must not take it away while MusicBrainz still searches.
  it('keeps the format filter usable while MusicBrainz is a search source', () => {
    openSearch()
    fireEvent.click(screen.getByTestId('settings-provider-discogs'))
    fireEvent.click(screen.getByTestId('settings-provider-musicbrainz'))
    expect(screen.getByTestId('settings-format-Vinyl')).toBeEnabled()
    expect(screen.queryByTestId('settings-formats-disabled')).not.toBeInTheDocument()
  })

  // Bandcamp, Deezer and Beatport rows carry no medium, so with only them the filter
  // would do nothing; it stays in place, disabled and flagged.
  it('disables the format filter when no source names a release format', () => {
    openSearch()
    fireEvent.click(screen.getByTestId('settings-provider-discogs'))
    fireEvent.click(screen.getByTestId('settings-provider-bandcamp'))
    expect(screen.getByTestId('settings-format-Vinyl')).toBeDisabled()
    expect(screen.getByTestId('settings-formats-disabled')).toBeInTheDocument()
  })

  // Auto-match is a global search setting now: with only Bandcamp as a source it needs no
  // Discogs token, so the toggle must be usable.
  it('enables auto-match for a Bandcamp-only setup without a Discogs token', () => {
    openSearch()
    fireEvent.click(screen.getByTestId('settings-provider-discogs'))
    fireEvent.click(screen.getByTestId('settings-provider-bandcamp'))
    expect(screen.getByTestId('settings-auto-match')).toBeEnabled()
  })

  it('saves auto-match enabled only once a token backs it', () => {
    const onSave = vi.fn()
    openSearch(onSave)
    fireEvent.change(screen.getByTestId('settings-token'), { target: { value: 'tok' } })
    fireEvent.click(screen.getByTestId('settings-auto-match'))
    fireEvent.click(screen.getByTestId('settings-close'))
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ discogsToken: 'tok', autoMatch: true }),
    )
  })

  // The format filter lets the user see only certain release formats (e.g. only vinyl).
  // Checking a box and saving must persist that choice.
  it('saves the chosen format filter', () => {
    const onSave = vi.fn()
    openSearch(onSave)
    fireEvent.click(screen.getByTestId('settings-format-Vinyl'))
    fireEvent.click(screen.getByTestId('settings-close'))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ discogsFormats: ['Vinyl'] }))
  })
})

describe('SettingsModal search by album first', () => {
  // artexjay's request: a track name alone drags in homonyms where the tagged album names
  // the right release. Off by default so nobody's search changes under them; ticking it
  // must reach the saved settings, which the main process reads on every search.
  it('starts off and saves album-first search once ticked', () => {
    const onSave = vi.fn()
    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={onSave}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
        initialTab="search"
      />,
    )
    const toggle = screen.getByTestId('settings-search-album-first')
    expect(toggle).not.toBeChecked()
    fireEvent.click(toggle)
    fireEvent.click(screen.getByTestId('settings-close'))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ searchByAlbumFirst: true }))
  })
})

// Both clean-ups stage edits on their own, so nobody gets them without asking. They sit with
// auto-match because they behave like it: what loads gets fixed and waits to be written.
describe('SettingsModal clean-up on load', () => {
  it('starts both off, next to auto-match, and saves each once ticked', () => {
    const onSave = vi.fn()
    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={onSave}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
        initialTab="search"
      />,
    )
    const spacing = screen.getByTestId('settings-auto-clean-spacing')
    const casing = screen.getByTestId('settings-auto-clean-case')
    const sectionOf = (el: HTMLElement) => el.closest('section')
    expect(sectionOf(spacing)).toBe(sectionOf(screen.getByTestId('settings-auto-match')))
    expect(sectionOf(casing)).toBe(sectionOf(spacing))
    expect(spacing).not.toBeChecked()
    expect(casing).not.toBeChecked()
    fireEvent.click(spacing)
    fireEvent.click(casing)
    fireEvent.click(screen.getByTestId('settings-close'))
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ autoCleanSpacing: true, autoCleanCase: true }),
    )
  })
})

describe('SettingsModal destination', () => {
  function openDestination(
    over: Partial<Settings> = {},
    onSave: (p: Partial<Settings>) => void = () => {},
  ) {
    render(
      <SettingsModal
        settings={{ ...settings, ...over }}
        onClose={() => {}}
        onSave={onSave}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
      />,
    )
    openTab('naming', 'destination')
  }

  // The single radio choice is what keeps "no copy anywhere" unrepresentable, so the
  // mapping onto the two stored booleans is the contract worth pinning down.
  it('saves Apple Music as the only destination by dropping the output-folder copy', () => {
    const onSave = vi.fn()
    openDestination({}, onSave)
    fireEvent.click(screen.getByTestId('settings-destination-appleMusic'))
    fireEvent.click(screen.getByTestId('settings-close'))
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ addToAppleMusic: true, keepOutputCopy: false }),
    )
  })

  it('reflects a saved "Apple Music only" setting as the selected radio', () => {
    openDestination({ addToAppleMusic: true, keepOutputCopy: false })
    expect(screen.getByTestId('settings-destination-appleMusic')).toBeChecked()
  })

  // "Output folder + Apple Music" was retired: a legacy both-copies setting must show
  // as plain Apple Music instead of leaving no radio selected.
  it('collapses a legacy keep-the-copy Apple Music setting onto the Apple Music radio', () => {
    openDestination({ addToAppleMusic: true, keepOutputCopy: true })
    expect(screen.getByTestId('settings-destination-appleMusic')).toBeChecked()
    expect(screen.queryByTestId('settings-destination-both')).toBeNull()
  })

  // Apple Music can't ingest FLAC, so its options can't be chosen while FLAC is the
  // format — the choice falls back to the always-valid output folder.
  it('pins the destination to the output folder and disables Apple Music for FLAC', () => {
    openDestination({ outputFormat: 'flac', addToAppleMusic: true, keepOutputCopy: false })
    expect(screen.getByTestId('settings-destination-folder')).toBeChecked()
    expect(screen.getByTestId('settings-destination-appleMusic')).toBeDisabled()
  })

  // Overwrite is the one destination that touches the source itself, so picking it must
  // turn its flag on and clear the Apple Music booleans (the file never reaches a library).
  it('saves overwrite by setting the flag and clearing Apple Music', () => {
    const onSave = vi.fn()
    openDestination({}, onSave)
    fireEvent.click(screen.getByTestId('settings-destination-overwrite'))
    fireEvent.click(screen.getByTestId('settings-close'))
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ overwriteOriginal: true, addToAppleMusic: false }),
    )
  })

  it('reflects a saved overwrite setting as the selected radio', () => {
    openDestination({ overwriteOriginal: true })
    expect(screen.getByTestId('settings-destination-overwrite')).toBeChecked()
  })

  // FLAC only blocks Apple Music; overwrite rewrites the source in place and stays
  // selectable for any format.
  it('keeps overwrite available while FLAC is the format', () => {
    openDestination({ outputFormat: 'flac' })
    expect(screen.getByTestId('settings-destination-overwrite')).not.toBeDisabled()
  })
})

describe('SettingsModal filename tokens', () => {
  // Rating is the one field outside FIELD_DEFS (the editor draws it as stars), but
  // every metadata field must be usable in the file name — e.g. {rating}/{artist}
  // sorts exports into per-rating folders.
  it('offers a rating entry that inserts {rating}', () => {
    openNaming()
    fireEvent.click(screen.getByTestId('field-insert-settings-filename-format'))
    fireEvent.click(screen.getByTestId('field-insert-option-rating'))
    expect(screen.getByTestId('settings-filename-format')).toHaveValue('{rating}')
  })
  // The whole point of the feature: users who don't know the token names open the
  // input's ⋯ menu — the same one the editor fields carry — pick the field they
  // want, and its {token} lands in the format.
  it('inserts a token into the format from the input ⋯ menu', () => {
    openNaming()
    fireEvent.click(screen.getByTestId('field-insert-settings-filename-format'))
    fireEvent.click(screen.getByTestId('field-insert-option-albumArtist'))
    expect(screen.getByTestId('settings-filename-format')).toHaveValue('{albumArtist}')
  })

  // The ⋯ shares the editor's menu and leaves the tab order with it, so the format box
  // opens it with ↓ at the end of its text, as the editor fields do.
  it('opens the token menu from the end of the format box with Down', () => {
    openNaming()
    const format = screen.getByTestId('settings-filename-format') as HTMLInputElement
    fireEvent.change(format, { target: { value: '{artist}' } })
    format.focus()
    format.setSelectionRange(1, 1)
    expect(fireEvent.keyDown(format, { key: 'ArrowDown' })).toBe(true)
    expect(screen.queryByTestId('field-insert-menu')).toBeNull()
    format.setSelectionRange(format.value.length, format.value.length)
    fireEvent.keyDown(format, { key: 'ArrowDown' })
    expect(screen.getByTestId('field-insert-settings-filename-format')).toHaveAttribute(
      'tabindex',
      '-1',
    )
    expect(
      within(screen.getByTestId('field-insert-menu')).getAllByRole('menuitem')[0],
    ).toHaveFocus()
  })

  it.each([
    ['Option', { altKey: true }],
    ['Command', { metaKey: true }],
    ['an IME composing', { isComposing: true }],
  ])('leaves Down alone in the format box with %s', (_name, extra) => {
    openNaming()
    const format = screen.getByTestId('settings-filename-format') as HTMLInputElement
    fireEvent.change(format, { target: { value: '{artist}' } })
    format.focus()
    format.setSelectionRange(format.value.length, format.value.length)
    expect(fireEvent.keyDown(format, { key: 'ArrowDown', ...extra })).toBe(true)
    expect(screen.queryByTestId('field-insert-menu')).toBeNull()
  })

  it('offers the current year and month for the file name, so exports can be filed by date', () => {
    openNaming()
    fireEvent.click(screen.getByTestId('field-insert-settings-filename-format'))
    fireEvent.click(screen.getByTestId('field-insert-option-currentYear'))
    fireEvent.click(screen.getByTestId('field-insert-settings-filename-format'))
    fireEvent.click(screen.getByTestId('field-insert-option-currentMonth'))
    expect(screen.getByTestId('settings-filename-format')).toHaveValue(
      '{currentYear}{currentMonth}',
    )
    const now = new Date()
    expect(screen.getByTestId('settings-format-preview')).toHaveTextContent(
      `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`,
    )
  })

  it('previews the rendered file name from the sample track', () => {
    openNaming()
    fireEvent.click(screen.getByTestId('field-insert-settings-filename-format'))
    fireEvent.click(screen.getByTestId('field-insert-option-artist'))
    fireEvent.click(screen.getByTestId('field-insert-settings-filename-format'))
    fireEvent.click(screen.getByTestId('field-insert-option-title'))
    expect(screen.getByTestId('settings-format-preview')).toHaveTextContent(
      'Dj VixentTake me into the sky.aiff',
    )
  })

  // Every chip must move the preview: a token that renders to nothing reads as
  // "this field doesn't work in file names" even though real tracks fill it.
  it('renders a sample value for every insertable token', () => {
    openNaming()
    const format = screen.getByTestId('settings-filename-format')
    for (const key of [...FIELD_DEFS.map((f) => f.key), 'rating']) {
      fireEvent.change(format, { target: { value: `{${key}}` } })
      expect(screen.getByTestId('settings-format-preview')).not.toHaveTextContent('—')
    }
  })

  // The title format gets the same ⋯ token menu on its own input: the same fields,
  // inserting into ITS caret — without it the user has to remember token names the
  // filename input teaches by clicking.
  it('inserts a token into the title format via its own ⋯ menu and previews it', () => {
    openNaming()
    fireEvent.click(screen.getByTestId('settings-tab-editor'))
    fireEvent.click(screen.getByTestId('field-insert-settings-title-format'))
    fireEvent.click(screen.getByTestId('field-insert-option-trackNumber'))
    fireEvent.click(screen.getByTestId('field-insert-settings-title-format'))
    fireEvent.click(screen.getByTestId('field-insert-option-title'))
    expect(screen.getByTestId('settings-title-format')).toHaveValue('{trackNumber}{title}')
    expect(screen.getByTestId('settings-title-format-preview')).toHaveTextContent(
      '03Take me into the sky',
    )
  })

  // With 22 fields the menu is a lookup list: alphabetical by the localized label
  // is what lets the eye find one, and the order follows the UI language.
  it('lists the token menu alphabetically by the localized field label', () => {
    openNaming()
    fireEvent.click(screen.getByTestId('field-insert-settings-filename-format'))
    const labels = Array.from(
      screen
        .getByTestId('field-insert-menu')
        .querySelectorAll('[role="menuitem"] span:first-child'),
    ).map((el) => el.textContent ?? '')
    expect(labels.length).toBeGreaterThan(20)
    expect(labels).toEqual([...labels].sort((a, b) => a.localeCompare(b, 'en')))
  })

  it('closes when the backdrop is clicked', () => {
    const onClose = vi.fn()
    render(
      <SettingsModal
        settings={settings}
        onClose={onClose}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
      />,
    )
    fireEvent.click(screen.getByTestId('settings-backdrop'))
    expect(onClose).toHaveBeenCalled()
  })
})

describe('SettingsModal theme preview', () => {
  // The theme shows on the click itself, before the batched save lands.
  it('shows the chosen theme at once and saves it', async () => {
    const onPreviewTheme = vi.fn()
    const onSave = vi.fn()
    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={onSave}
        onPreviewTheme={onPreviewTheme}
        onSettingsReplaced={() => {}}
      />,
    )
    fireEvent.click(screen.getByTestId('settings-theme-dark'))
    expect(onPreviewTheme).toHaveBeenCalledWith('dark')
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ theme: 'dark' })),
    )
  })
})

describe('SettingsModal organization', () => {
  // The spectrum toggle controls what the editor shows, so it belongs with the
  // other editor-behavior switches under the Editor tab, not in General.
  it('shows the audio spectrum toggle under the Editor tab, not General', () => {
    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
      />,
    )
    expect(screen.queryByTestId('settings-show-spectrum')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('settings-tab-editor'))
    expect(screen.getByTestId('settings-show-spectrum')).toBeInTheDocument()
  })
})

describe('SettingsModal stats', () => {
  // The whole reason for the tab: turn a raw tally into the "time you saved"
  // story we want to tell users, derived from the count, not the audio length.
  it('shows the conversion count and the estimated time saved', () => {
    render(
      <SettingsModal
        settings={{ ...settings, conversionCount: 142 }}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
      />,
    )
    fireEvent.click(screen.getByTestId('settings-tab-stats'))
    expect(screen.getByTestId('stats-count')).toHaveTextContent('142')
    expect(screen.getByTestId('stats-time-saved')).toHaveTextContent('one workday')
  })

  // Before the first conversion, "0" and "0 min" would read as broken; explain the
  // value instead so the empty state still earns its place.
  it('explains the value instead of showing zeros before the first conversion', () => {
    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
      />,
    )
    fireEvent.click(screen.getByTestId('settings-tab-stats'))
    expect(screen.getByTestId('stats-empty')).toBeInTheDocument()
    expect(screen.queryByTestId('stats-count')).not.toBeInTheDocument()
  })

  // Surco is free, so the stats tab — the place that shows the hours the
  // app saved you — is where we ask for support. The link must open in the
  // system browser (target=_blank routes through the window-open handler) and
  // exist even before the first conversion.
  it('offers a donation link in both the filled and empty states', () => {
    render(
      <SettingsModal
        settings={{ ...settings, conversionCount: 142 }}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
      />,
    )
    fireEvent.click(screen.getByTestId('settings-tab-stats'))
    const donate = screen.getByTestId('stats-donate')
    expect(donate).toHaveAttribute('href', DONATE_URL)
    expect(donate).toHaveAttribute('target', '_blank')
    cleanup()

    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
      />,
    )
    fireEvent.click(screen.getByTestId('settings-tab-stats'))
    expect(screen.getByTestId('stats-donate')).toHaveAttribute('href', DONATE_URL)
  })

  // Stats is something people come to look at, not a setting next to the shortcuts:
  // it gets its own sidebar row so it is one click away and shows no tab switcher.
  it('has its own sidebar row, apart from the shortcuts', () => {
    render(
      <SettingsModal
        settings={{ ...settings, conversionCount: 142 }}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
      />,
    )
    fireEvent.click(screen.getByTestId('settings-tab-stats'))
    expect(screen.getByTestId('stats-count')).toBeInTheDocument()
    expect(screen.queryByTestId('settings-subtab-shortcuts')).not.toBeInTheDocument()
  })

  // The toolbar stats icon opens settings straight on this tab, so a caller can
  // land the user on the time-saved view without an extra click.
  it('opens directly on the stats tab when asked', () => {
    render(
      <SettingsModal
        settings={{ ...settings, conversionCount: 142 }}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
        initialTab="stats"
      />,
    )
    expect(screen.getByTestId('stats-count')).toBeInTheDocument()
  })
})

describe('SettingsModal shortcuts', () => {
  it('saves the separator picked for Genre in the Fields tab', () => {
    const onSave = vi.fn()
    render(
      <SettingsModal
        settings={{ ...settings, visibleFields: ['genre'] }}
        onClose={() => {}}
        onSave={onSave}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
        initialTab="fields"
      />,
    )
    fireEvent.click(screen.getByTestId('field-separator-genre'))
    fireEvent.click(screen.getByTestId('field-separator-genre-option-semicolon'))
    fireEvent.click(screen.getByTestId('settings-close'))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ genreSeparator: '; ' }))
  })

  function openShortcuts(onSave: (p: Partial<Settings>) => void = () => {}) {
    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={onSave}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
        initialTab="shortcuts"
      />,
    )
  }

  function record(id: string, keyInit: Partial<KeyboardEventInit> & { key: string }) {
    fireEvent.click(screen.getByTestId(`shortcut-record-${id}`))
    fireEvent.keyDown(screen.getByTestId(`shortcut-record-${id}`), keyInit)
  }

  // Recording a keystroke must rebind the command and persist it like any setting, so
  // the user's choice survives the save and reaches the keymap.
  it('records a new chord and saves it as an override', () => {
    const onSave = vi.fn()
    openShortcuts(onSave)
    record('add', { key: 'x', metaKey: true, shiftKey: true })
    expect(screen.getByTestId('shortcut-record-add')).toHaveTextContent('⇧⌘X')
    fireEvent.click(screen.getByTestId('settings-close'))
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ shortcutOverrides: { add: ['mod', 'shift', 'x'] } }),
    )
  })

  it('resets a single command back to its default', () => {
    openShortcuts()
    record('add', { key: 'x', metaKey: true, shiftKey: true })
    fireEvent.click(screen.getByTestId('shortcut-reset-add'))
    expect(screen.getByTestId('shortcut-record-add')).toHaveTextContent('⌘O')
  })

  // Reset all throws away every key the user recorded, one by one, so it asks in place
  // first, and the second click of a double-click is not the answer.
  it('reset all asks first and only then clears every override', () => {
    const onSave = vi.fn()
    openShortcuts(onSave)
    record('add', { key: 'x', metaKey: true, shiftKey: true })
    fireEvent.click(screen.getByTestId('shortcuts-reset-all'), { detail: 1 })
    fireEvent.click(screen.getByTestId('shortcuts-reset-all-confirm'), { detail: 2 })
    expect(screen.getByTestId('shortcut-record-add')).toHaveTextContent('⇧⌘X')
    fireEvent.click(screen.getByTestId('shortcuts-reset-all-confirm'), { detail: 1 })
    expect(screen.getByTestId('shortcut-record-add')).toHaveTextContent('⌘O')
    fireEvent.click(screen.getByTestId('settings-close'))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ shortcutOverrides: {} }))
  })

  // Two commands on one chord is ambiguous, so the clash is surfaced and kept out of the
  // save until it is resolved, while every other change still applies.
  it('saves everything but a clashing shortcut', () => {
    const onSave = vi.fn()
    openShortcuts(onSave)
    record('add', { key: 'r', metaKey: true }) // ⌘R already belongs to reveal
    expect(screen.getByTestId('shortcuts-conflict')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('settings-tab-general'))
    fireEvent.click(screen.getByTestId('settings-theme-dark'))
    fireEvent.click(screen.getByTestId('settings-close'))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ theme: 'dark' }))
    expect(onSave.mock.calls.at(-1)?.[0]).not.toHaveProperty('shortcutOverrides')
  })

  // The clash used to be named only under the last group, out of view from the row the
  // user just recorded, so the new keys were silently not saved. Each clashing row now says
  // which command it collides with, and the summary sits above the groups.
  it('names the clash on the rows involved and above the list', () => {
    openShortcuts()
    record('add', { key: 'r', metaKey: true })
    const revealTitle = within(screen.getByTestId('shortcut-row-reveal')).getByTestId(
      'shortcut-title-reveal',
    ).textContent
    expect(screen.getByTestId('shortcut-conflict-add')).toHaveTextContent(revealTitle ?? '')
    expect(
      within(screen.getByTestId('shortcut-row-add')).getByTestId('shortcut-conflict-add'),
    ).toBeInTheDocument()
    expect(screen.getByTestId('shortcut-conflict-reveal')).toBeInTheDocument()
    const firstGroup = screen.getAllByTestId(/^shortcut-group-/)[0]
    expect(
      screen.getByTestId('shortcuts-conflict').compareDocumentPosition(firstGroup) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  // From any other tab the unsaved clash would be invisible, so it is named there too
  // and leads back to the Shortcuts tab.
  it('names an unsaved shortcut clash from any tab and leads to it', () => {
    openShortcuts()
    record('add', { key: 'r', metaKey: true })
    fireEvent.click(screen.getByTestId('settings-tab-general'))
    fireEvent.click(screen.getByTestId('settings-shortcut-clash'))
    expect(screen.getByTestId('settings-tab-shortcuts')).toHaveAttribute('aria-selected', 'true')
  })

  // ⌘K opens the palette and isn't reconfigurable; recording it must be rejected so it
  // can't be stolen.
  it('rejects the reserved palette chord (⌘K)', () => {
    const onSave = vi.fn()
    openShortcuts(onSave)
    record('add', { key: 'k', metaKey: true })
    fireEvent.click(screen.getByTestId('settings-close'))
    expect(onSave).not.toHaveBeenCalled()
  })
})

describe('SettingsModal key notation', () => {
  function openEditor(onSave: (p: Partial<Settings>) => void = () => {}) {
    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={onSave}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
      />,
    )
    fireEvent.click(screen.getByTestId('settings-tab-editor'))
  }

  // Camelot is what most DJ tools sort by, so it's the default; musical names
  // remain a choice because classically-trained users read Am, not 8A. The
  // setting drives which notation the key suggestion chip offers.
  it('defaults to Camelot and saves the musical notation when chosen', () => {
    const onSave = vi.fn()
    openEditor(onSave)
    expect(screen.getByTestId('settings-key-notation-camelot')).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    fireEvent.click(screen.getByTestId('settings-key-notation-musical'))
    fireEvent.click(screen.getByTestId('settings-close'))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ keyNotation: 'musical' }))
  })
})

describe('SettingsModal advanced', () => {
  const MOVED = [
    'settings-config-dir',
    'settings-export',
    'settings-import',
    'settings-cache-clear',
    'settings-log-reveal',
    'settings-backups-reveal',
  ]

  it('keeps General to everyday choices so a newcomer is not met by sync folders, backups and caches', async () => {
    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
      />,
    )
    expect(screen.getByTestId('settings-theme-dark')).toBeInTheDocument()
    for (const id of MOVED) expect(screen.queryByTestId(id)).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('settings-tab-advanced'))
    expect(screen.getByTestId('settings-tab-advanced')).toHaveTextContent('Advanced')
    for (const id of MOVED) expect(await screen.findByTestId(id)).toBeInTheDocument()
    expect(screen.queryByTestId('settings-theme-dark')).not.toBeInTheDocument()
  })

  it('lists Advanced last, in the App group after Stats, where maintenance is out of the way', () => {
    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
      />,
    )
    const tabs = screen.getAllByRole('tab').map((t) => t.dataset.testid)
    expect(tabs.slice(-2)).toEqual(['settings-tab-stats', 'settings-tab-advanced'])
  })
})

describe('SettingsModal grouped tabs', () => {
  function open(initialTab?: SettingsTab) {
    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
        initialTab={initialTab}
      />,
    )
  }

  // Fifteen sidebar rows were a long list to scan for one setting. The tabs that are read
  // together share a row (format with processing, naming with the output, the editor with
  // its sections and fields), so the sidebar is eleven short rows and every tab is still
  // one click away from its switcher.
  it('lists eleven rows in the sidebar, joining the tabs that are read together', () => {
    open()
    expect(screen.getAllByRole('tab')).toHaveLength(11)
    expect(screen.queryByTestId('settings-tab-processing')).toBeNull()
    expect(screen.getByTestId('settings-tab-conversion')).toHaveTextContent('Audio')
  })

  // In a short window the whole sidebar scrolled, search field included, which slid away
  // half cut under the top edge. Only the rows scroll; the field stays where it is.
  it('keeps the search field in place while the rows and the search results scroll under it', () => {
    open()
    const rows = screen.getByTestId('settings-sidebar-scroll')
    expect(rows).not.toContainElement(screen.getByTestId('settings-search'))
    expect(rows).toContainElement(screen.getByRole('tablist'))
    Element.prototype.scrollIntoView = vi.fn()
    fireEvent.change(screen.getByTestId('settings-search'), { target: { value: 'traktor' } })
    expect(rows).toContainElement(screen.getByRole('listbox'))
  })

  // The sidebar follows the work. Everyday app preferences first, then finding and editing
  // the tags (Sources is only used to fill them), then everything applied when converting,
  // and the app's own corner with maintenance last, as on macOS. "Output" named both a group
  // and a tab inside Files, so the group is named for what its rows share, the conversion.
  it('orders the sidebar by the work, with Advanced last', () => {
    open()
    const sidebar = screen.getByRole('tablist')
    const rows = within(sidebar)
      .getAllByRole('tab')
      .map((t) => t.dataset.testid?.replace('settings-tab-', ''))
    expect(rows).toEqual([
      'general',
      'shortcuts',
      'search',
      'editor',
      'artwork',
      'cues',
      'conversion',
      'naming',
      'programs',
      'stats',
      'advanced',
    ])
    expect(sidebar).toHaveTextContent('Conversion')
    expect(sidebar).not.toHaveTextContent('Output')
  })

  it('offers the joined tabs as a switcher above the panel', () => {
    open()
    fireEvent.click(screen.getByTestId('settings-tab-conversion'))
    expect(screen.getByTestId('settings-subtab-conversion')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByTestId('settings-subtab-processing'))
    expect(screen.getByTestId('settings-subtab-processing')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('settings-tab-conversion')).toHaveAttribute('aria-selected', 'true')
  })

  // A deep link names its own tab, which may sit inside a joined row.
  it('opens a deep link on its own tab inside the joined row', () => {
    open('processing')
    expect(screen.getByTestId('settings-tab-conversion')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByTestId('settings-subtab-processing')).toHaveAttribute('aria-pressed', 'true')
  })

  it('shows no switcher on a row that stands alone', () => {
    open('cues')
    expect(screen.queryByTestId('settings-subtab-cues')).toBeNull()
  })
})

describe('SettingsModal settings folder', () => {
  // Moving the settings folder is how preferences sync across Macs (point it at
  // iCloud Drive/Dropbox). The adopted prefs are never written back as if edited, and
  // a later change carries them instead of this modal's stale copies.
  it('applies the picked folder immediately and refreshes synced prefs', async () => {
    const api = window.api as unknown as Record<string, unknown>
    api.getConfigDir = vi.fn(async () => null)
    api.pickConfigDir = vi.fn(async () => '/iCloud/Surco')
    api.setConfigDir = vi.fn(async () => ({ ...settings, keyNotation: 'musical' }))
    const onSettingsReplaced = vi.fn()
    const onSave = vi.fn()
    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={onSave}
        onPreviewTheme={() => {}}
        initialTab="advanced"
        onSettingsReplaced={onSettingsReplaced}
      />,
    )
    fireEvent.click(screen.getByTestId('settings-config-dir-change'))
    await waitFor(() =>
      expect(screen.getByTestId('settings-config-dir')).toHaveTextContent('/iCloud/Surco'),
    )
    expect(api.setConfigDir).toHaveBeenCalledWith('/iCloud/Surco')
    expect(onSettingsReplaced).toHaveBeenCalledWith(
      expect.objectContaining({ keyNotation: 'musical' }),
    )
    fireEvent.click(screen.getByTestId('settings-close'))
    expect(onSave).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('settings-tab-general'))
    fireEvent.click(screen.getByTestId('settings-theme-dark'))
    fireEvent.click(screen.getByTestId('settings-close'))
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ keyNotation: 'musical', theme: 'dark' }),
    )
  })

  it('offers a reset back to the default folder only when a custom one is set', async () => {
    const api = window.api as unknown as Record<string, unknown>
    api.getConfigDir = vi.fn(async () => '/iCloud/Surco')
    api.setConfigDir = vi.fn(async () => settings)
    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        initialTab="advanced"
        onSettingsReplaced={() => {}}
      />,
    )
    await waitFor(() =>
      expect(screen.getByTestId('settings-config-dir')).toHaveTextContent('/iCloud/Surco'),
    )
    fireEvent.click(screen.getByTestId('settings-config-dir-reset'))
    expect(api.setConfigDir).toHaveBeenCalledWith(null)
    await waitFor(() =>
      expect(screen.getByTestId('settings-config-dir')).not.toHaveTextContent('/iCloud/Surco'),
    )
    expect(screen.queryByTestId('settings-config-dir-reset')).not.toBeInTheDocument()
  })
})

describe('SettingsModal analysis cache', () => {
  // The clear button must actually wipe the cache and then show the now-empty size,
  // so the user sees their click took effect rather than a stale figure.
  it('empties the cache and refreshes the shown size', async () => {
    const api = window.api as unknown as Record<string, unknown>
    const clearCache = vi.fn(async () => {})
    api.clearCache = clearCache
    api.cacheStats = vi
      .fn()
      .mockResolvedValueOnce({ files: 12, bytes: 3_400_000 })
      .mockResolvedValue({ files: 0, bytes: 0 })
    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        initialTab="advanced"
        onSettingsReplaced={() => {}}
      />,
    )
    await waitFor(() =>
      expect(screen.getByTestId('settings-cache-stats')).toHaveTextContent('12 files · 3.2 MB'),
    )
    fireEvent.click(screen.getByTestId('settings-cache-clear'))
    expect(clearCache).toHaveBeenCalledTimes(1)
    await waitFor(() =>
      expect(screen.getByTestId('settings-cache-stats')).toHaveTextContent('Nothing cached yet'),
    )
  })

  // The size was shown twice, in a box that looked editable and again in the hint under
  // it. It is said once, beside the section's name.
  it('states the cache size once', async () => {
    const api = window.api as unknown as Record<string, unknown>
    api.cacheStats = vi.fn(async () => ({ files: 12, bytes: 3_400_000 }))
    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        initialTab="advanced"
        onSettingsReplaced={() => {}}
      />,
    )
    await waitFor(() =>
      expect(screen.getByTestId('settings-cache-stats')).toHaveTextContent('3.2 MB'),
    )
    expect(screen.getAllByText(/3\.2 MB/)).toHaveLength(1)
  })

  // Without telemetry the log file is the only artifact a user can attach to a
  // report, so Settings needs a discoverable way to reach it.
  it('reveals the error log from the Advanced tab', async () => {
    const api = window.api as unknown as Record<string, unknown>
    const revealLog = vi.fn(async () => {})
    api.revealLog = revealLog
    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        initialTab="advanced"
        onSettingsReplaced={() => {}}
      />,
    )
    fireEvent.click(await screen.findByTestId('settings-log-reveal'))
    expect(revealLog).toHaveBeenCalledTimes(1)
  })

  // The copies Surco takes before writing to rekordbox, Engine DJ or Traktor no longer sit
  // next to each collection: a DJ restoring one has to be able to reach Surco's folder.
  it('opens the folder with the collection backups from the Advanced tab', async () => {
    const api = window.api as unknown as Record<string, unknown>
    const revealBackups = vi.fn(async () => {})
    api.revealBackups = revealBackups
    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        initialTab="advanced"
        onSettingsReplaced={() => {}}
      />,
    )
    fireEvent.click(await screen.findByTestId('settings-backups-reveal'))
    expect(revealBackups).toHaveBeenCalledTimes(1)
  })

  // An empty cache has nothing to clear, so the button is disabled — clicking it
  // would be a no-op that misleads the user into thinking something happened.
  it('disables the clear button when nothing is cached', async () => {
    const api = window.api as unknown as Record<string, unknown>
    let answer: (stats: { files: number; bytes: number }) => void = () => {}
    const stats = new Promise<{ files: number; bytes: number }>((resolve) => {
      answer = resolve
    })
    api.cacheStats = vi.fn(() => stats)
    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        initialTab="advanced"
        onSettingsReplaced={() => {}}
      />,
    )
    const clear = await screen.findByTestId('settings-cache-clear')
    await act(async () => {
      answer({ files: 0, bytes: 0 })
      await stats
    })
    expect(screen.getByTestId('settings-cache-stats')).toHaveTextContent('Nothing cached yet')
    expect(clear).toBeDisabled()
  })
})

describe('SettingsModal backup', () => {
  // Export just hands the file dialog to main; no confirmation or app refresh needed
  // since it never changes local state.
  it('exports settings without confirmation', async () => {
    const api = window.api as unknown as Record<string, unknown>
    const exportSettings = vi.fn(async () => '/tmp/surco-settings.json')
    api.exportSettings = exportSettings
    const confirmSpy = vi.spyOn(window, 'confirm')
    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        initialTab="advanced"
        onSettingsReplaced={() => {}}
      />,
    )
    fireEvent.click(screen.getByTestId('settings-export'))
    expect(exportSettings).toHaveBeenCalledTimes(1)
    expect(confirmSpy).not.toHaveBeenCalled()
  })

  // Import replaces the whole settings file, so it must be gated behind a destructive
  // confirmation — declining it must not touch anything.
  it('does not import when the destructive confirmation is declined', () => {
    const api = window.api as unknown as Record<string, unknown>
    const importSettings = vi.fn()
    api.importSettings = importSettings
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        initialTab="advanced"
        onSettingsReplaced={() => {}}
      />,
    )
    fireEvent.click(screen.getByTestId('settings-import'))
    expect(importSettings).not.toHaveBeenCalled()
  })

  // Confirming a successful import must refresh the app exactly like moveConfigDir:
  // replace settings, re-sync the staged draft, and preview the adopted theme.
  it('applies an imported file and refreshes the app on confirmation', async () => {
    const api = window.api as unknown as Record<string, unknown>
    const imported = { ...settings, theme: 'dark' as const, keyNotation: 'musical' as const }
    api.importSettings = vi.fn(async () => ({ ok: true, settings: imported }))
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const onSettingsReplaced = vi.fn()
    const onPreviewTheme = vi.fn()
    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={onPreviewTheme}
        initialTab="advanced"
        onSettingsReplaced={onSettingsReplaced}
      />,
    )
    fireEvent.click(screen.getByTestId('settings-import'))
    await Promise.resolve()
    expect(onSettingsReplaced).toHaveBeenCalledWith(imported)
    expect(onPreviewTheme).toHaveBeenCalledWith('dark')
    expect(onSettingsReplaced).toHaveBeenCalledWith(
      expect.objectContaining({ keyNotation: 'musical' }),
    )
  })

  // A failed import (corrupt/incompatible file) must surface the error instead of
  // silently discarding the user's current settings, translated and inline rather than
  // main's raw English parser message in a system alert.
  it('says inline that an import failed and leaves settings untouched', async () => {
    const api = window.api as unknown as Record<string, unknown>
    api.importSettings = vi.fn(async () => ({ ok: false, error: 'Invalid file' }))
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {})
    const onSettingsReplaced = vi.fn()
    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        initialTab="advanced"
        onSettingsReplaced={onSettingsReplaced}
      />,
    )
    fireEvent.click(screen.getByTestId('settings-import'))
    expect(await screen.findByTestId('settings-file-error')).toHaveTextContent(
      i18n.t('settings.importFailed'),
    )
    expect(alertSpy).not.toHaveBeenCalled()
    expect(onSettingsReplaced).not.toHaveBeenCalled()
  })

  // Cancelling the file picker resolves with null; nothing should happen.
  it('does nothing when the import file picker is cancelled', async () => {
    const api = window.api as unknown as Record<string, unknown>
    api.importSettings = vi.fn(async () => null)
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const onSettingsReplaced = vi.fn()
    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        initialTab="advanced"
        onSettingsReplaced={onSettingsReplaced}
      />,
    )
    fireEvent.click(screen.getByTestId('settings-import'))
    await Promise.resolve()
    expect(onSettingsReplaced).not.toHaveBeenCalled()
  })
})

describe('SettingsModal Beatport account', () => {
  it('connecting applies at once, so the app searches Beatport without waiting for Save', async () => {
    const api = window.api as unknown as Record<string, unknown>
    api.beatportConnect = vi.fn(async () => ({ ...settings, beatportUsername: 'dj' }))
    const onSettingsReplaced = vi.fn()
    render(
      <SettingsModal
        settings={{ ...settings, searchProviders: ['beatport'] }}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        onSettingsReplaced={onSettingsReplaced}
      />,
    )
    fireEvent.click(screen.getByTestId('settings-tab-search'))
    fireEvent.change(screen.getByTestId('beatport-username'), { target: { value: 'dj' } })
    fireEvent.change(screen.getByTestId('beatport-password'), { target: { value: 'p' } })
    fireEvent.click(screen.getByTestId('beatport-connect'))
    expect(await screen.findByTestId('beatport-connected')).toHaveTextContent('dj')
    expect(onSettingsReplaced).toHaveBeenCalledWith(
      expect.objectContaining({ beatportUsername: 'dj' }),
    )
  })
})

describe('SettingsModal search tab layout', () => {
  function openSearch(searchProviders: Settings['searchProviders']) {
    render(
      <SettingsModal
        settings={{ ...settings, searchProviders }}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
      />,
    )
    fireEvent.click(screen.getByTestId('settings-tab-search'))
  }

  // Each source's setup used to sit in its own section two screens below its checkbox, so
  // ticking Beatport left the user scrolling to find where to log in. It now lives in the
  // source's own row, right under the box that turns it on.
  it("puts each source's setup inside its own row, under its checkbox", () => {
    openSearch(['discogs', 'beatport'])
    const discogs = screen.getByTestId('settings-provider-row-discogs')
    expect(within(discogs).getByTestId('settings-provider-discogs')).toBeInTheDocument()
    expect(within(discogs).getByTestId('settings-token')).toBeInTheDocument()
    const beatport = screen.getByTestId('settings-provider-row-beatport')
    expect(within(beatport).getByTestId('settings-provider-beatport')).toBeInTheDocument()
    expect(within(beatport).getByTestId('beatport-username')).toBeInTheDocument()
  })

  // A line under a title that only says the title again is read for nothing: "Search
  // sources" needs no "Catalogs the editor searches." and "Show only these formats" no
  // "Limit results to these formats". Maximum results keeps the half that says why.
  it('puts no line under a title that only repeats it', () => {
    openSearch(['discogs'])
    expect(screen.queryByText('Catalogs the editor searches.')).toBeNull()
    expect(screen.queryByText('Limit Discogs and MusicBrainz results to these formats.')).toBeNull()
    expect(screen.queryByText(/How many search results to show/)).toBeNull()
    expect(screen.getByText(i18n.t('settings.maxResultsHint'))).toBeInTheDocument()
  })

  // The long paragraph naming what every catalog brings is split into one line per row,
  // so what a source adds is read where it is switched on.
  it('describes what each source brings in its own row', () => {
    openSearch(['discogs'])
    for (const p of [
      'discogs',
      'bandcamp',
      'deezer',
      'beatport',
      'musicbrainz',
      'itunes',
    ] as const) {
      expect(screen.getByTestId(`settings-provider-row-${p}`)).toHaveTextContent(
        i18n.t(`settings.providerDescription.${p}`),
      )
    }
  })

  // Setup stays visible while its source is off, dimmed and inert like the row it belongs
  // to: a field that vanished would leave the user unsure the option exists at all.
  it("keeps a source's setup visible but disabled while the source is off", () => {
    openSearch(['musicbrainz'])
    expect(screen.getByTestId('settings-token')).toBeDisabled()
    expect(screen.getByTestId('beatport-username')).toBeDisabled()
  })

  // The ignored words and the token are typed as-is, so the red squiggle would flag every
  // catalogue term and key as a typo.
  it('leaves the spell checker off the token and the ignored words', () => {
    openSearch(['discogs'])
    expect(screen.getByTestId('settings-token')).toHaveAttribute('spellcheck', 'false')
    expect(screen.getByTestId('settings-ignore-words')).toHaveAttribute('spellcheck', 'false')
  })

  // What the list shows (formats, how many) and how the search runs (album first, ignored
  // words, auto-match) each read as one group, instead of auto-match splitting the first.
  it('groups what results show apart from how the search matches', () => {
    openSearch(['discogs'])
    const sectionOf = (id: string) => screen.getByTestId(id).closest('section')
    expect(sectionOf('settings-format-Vinyl')).toBe(sectionOf('settings-max-results'))
    const matching = sectionOf('settings-auto-match')
    expect(sectionOf('settings-search-album-first')).toBe(matching)
    expect(sectionOf('settings-ignore-words')).toBe(matching)
    expect(matching).not.toBe(sectionOf('settings-max-results'))
  })
})

describe('SettingsModal Beatport card state', () => {
  function openSearch(over: Partial<Settings>) {
    render(
      <SettingsModal
        settings={{ ...settings, searchProviders: ['beatport'], ...over }}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
      />,
    )
    fireEvent.click(screen.getByTestId('settings-tab-search'))
  }

  it('shows the login form without a red flag, since a missing account is not an error', () => {
    openSearch({ beatportUsername: '' })
    expect(screen.getByTestId('beatport-connect')).toBeInTheDocument()
    expect(screen.queryByTestId('beatport-status')).not.toBeInTheDocument()
  })

  it('puts the green dot beside the connected account, where it reads as its status', () => {
    openSearch({ beatportUsername: 'dj' })
    const status = within(screen.getByTestId('beatport-connected')).getByTestId('beatport-status')
    expect(status.textContent).toBe('')
    expect(status.getAttribute('aria-label')).not.toMatch(/^settings\./)
  })
})

describe('SettingsModal sources tab', () => {
  it('names the lookup tab Sources so it is not confused with the settings search field', () => {
    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
      />,
    )
    expect(screen.getByTestId('settings-tab-search')).toHaveTextContent('Sources')
  })
})

describe('settings search index', () => {
  it.each(SETTINGS_TABS)(
    'has an anchor in the %s tab for every entry, so a result never points nowhere',
    async (tab) => {
      render(
        <SettingsModal
          settings={settings}
          onClose={() => {}}
          onSave={() => {}}
          onPreviewTheme={() => {}}
          onSettingsReplaced={() => {}}
          initialTab={tab}
        />,
      )
      const panel = await screen.findByRole('tabpanel')
      const missing = SETTINGS_SEARCH_INDEX.filter((e) => e.tab === tab && e.id !== `tabs.${tab}`)
        .map((e) => e.anchor ?? e.id)
        .filter((a) => !panel.querySelector(`[data-search-id="${a}"]`))
      expect(missing).toEqual([])
    },
  )
})

describe('settings search', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn()
  })

  function open(onClose = () => {}) {
    return render(
      <SettingsModal
        settings={settings}
        onClose={onClose}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
      />,
    )
  }

  function search(text: string) {
    fireEvent.change(screen.getByTestId('settings-search'), { target: { value: text } })
  }

  it('swaps the tabs for grouped results while typing, as macOS Settings does', () => {
    open()
    search('traktor')
    expect(screen.getByRole('tablist', { hidden: true })).not.toBeVisible()
    expect(screen.getByTestId('settings-search-result-traktorSync')).toBeVisible()
  })

  it('opens the tab of the selected result and marks the setting so the eye lands on it', async () => {
    open()
    search('traktor')
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', 'settings-tab-programs')
    await waitFor(() =>
      expect(
        screen.getByRole('tabpanel').querySelector('[data-search-id="traktorSync"]'),
      ).toHaveAttribute('data-search-hit', 'true'),
    )
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled()
  })

  it('marks a Cues setting found by the search where it sits, on screen with the rest of the tab and no row to open first', async () => {
    open()
    search('quantize')
    const found = (): Element | null =>
      screen.getByRole('tabpanel').querySelector('[data-search-id="cueFlows.manual.quantize"]')
    await waitFor(() => expect(found()).toHaveAttribute('data-search-hit', 'true'))
    expect(found()).toBeVisible()
    expect(screen.getByTestId('cue-flow-targets')).toBeVisible()
    search('')
    expect(found()).toBeVisible()
  })

  it('opens on the program it was sent to, even when the DJ sends conversions to another one', () => {
    render(
      <SettingsModal
        settings={{ ...settings, syncRekordbox: true }}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
        initialTab="programs"
        initialProgram="traktor"
      />,
    )
    expect(screen.getByTestId('settings-program-traktor')).toBeVisible()
    expect(screen.getByTestId('settings-program-rekordbox')).not.toBeVisible()
  })

  it('opens the program of a DJ software result, so the setting it marks is on screen and not behind another program', async () => {
    open()
    search('serato')
    await waitFor(() =>
      expect(
        screen.getByRole('tabpanel').querySelector('[data-search-id="seratoSync"]'),
      ).toHaveAttribute('data-search-hit', 'true'),
    )
    expect(screen.getByTestId('settings-program-serato')).toBeVisible()
    expect(screen.getByTestId('settings-program-traktor')).not.toBeVisible()
  })

  it('finds VirtualDJ on Windows too, where Surco offers it in beta, and a result opens its panel', () => {
    const api = window.api as unknown as { platform: string }
    api.platform = 'win32'
    try {
      open()
      search('virtualdj')
      expect(screen.getByTestId('settings-search-result-virtualdjLibrary')).toBeVisible()
      fireEvent.click(screen.getByTestId('settings-search-result-virtualdjLibraryDir'))
      expect(screen.getByTestId('settings-virtualdj-dir')).toBeVisible()
      search('traktor')
      expect(screen.getByTestId('settings-search-result-traktorSync')).toBeVisible()
    } finally {
      api.platform = 'darwin'
    }
  })

  it('finds VirtualDJ on a Mac, where Surco offers it', () => {
    open()
    search('virtualdj')
    expect(screen.getByTestId('settings-search-result-virtualdjLibrary')).toBeVisible()
  })

  it('moves through results with the arrow keys without leaving the field', () => {
    open()
    const field = screen.getByTestId('settings-search')
    field.focus()
    search('a')
    const first = screen.getAllByRole('option')[0]
    const second = screen.getAllByRole('option')[1]
    expect(first).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(field, { key: 'ArrowDown' })
    expect(second).toHaveAttribute('aria-selected', 'true')
    expect(field).toHaveFocus()
  })

  it('opens a result on click', () => {
    open()
    search('bitrate')
    fireEvent.click(screen.getByTestId('settings-search-result-mp3Quality'))
    expect(screen.getByRole('tabpanel')).toHaveAttribute(
      'aria-labelledby',
      'settings-tab-conversion',
    )
  })

  it('says why a result matched when only a synonym did', () => {
    open()
    search('bitrate')
    expect(screen.getByTestId('settings-search-result-mp3Quality')).toHaveTextContent(
      'Also: bitrate',
    )
  })

  it('clears the search on Escape instead of closing Settings', () => {
    const onClose = vi.fn()
    open(onClose)
    search('traktor')
    const event = fireEvent.keyDown(screen.getByTestId('settings-search'), { key: 'Escape' })
    expect(event).toBe(false)
    expect(screen.getByTestId('settings-search')).toHaveValue('')
    expect(screen.getByTestId('settings-tab-general')).toBeVisible()
  })

  it('says nothing matches instead of showing an empty list', () => {
    open()
    search('zzzz')
    expect(screen.getByTestId('settings-search-empty')).toHaveTextContent('zzzz')
  })

  it('treats a whitespace-only query as no search', () => {
    open()
    search('   ')
    expect(screen.getByTestId('settings-tab-general')).toBeVisible()
  })

  it('focuses the search field with ⌘F while Settings is open', () => {
    open()
    fireEvent.keyDown(window, { key: 'f', metaKey: true })
    expect(screen.getByTestId('settings-search')).toHaveFocus()
  })

  it('starts with an empty search every time Settings opens', () => {
    const first = open()
    search('traktor')
    first.unmount()
    open()
    expect(screen.getByTestId('settings-search')).toHaveValue('')
  })

  it('keeps focus in the field when a result is clicked, so the arrows and Escape still work', () => {
    open()
    search('bitrate')
    const notPrevented = fireEvent.mouseDown(
      screen.getByTestId('settings-search-result-mp3Quality'),
    )
    expect(notPrevented).toBe(false)
  })

  it('tells assistive tech which result the arrows picked, since focus never leaves the field', () => {
    open()
    const field = screen.getByTestId('settings-search')
    search('a')
    fireEvent.keyDown(field, { key: 'ArrowDown' })
    const second = screen.getAllByRole('option')[1]
    expect(field).toHaveAttribute('role', 'combobox')
    expect(field).toHaveAttribute('aria-expanded', 'true')
    expect(field).toHaveAttribute('aria-controls', screen.getByRole('listbox').id)
    expect(field).toHaveAttribute('aria-activedescendant', second.id)
  })

  it('keeps the selected result in view while stepping through a long list', () => {
    open()
    const field = screen.getByTestId('settings-search')
    search('a')
    for (let i = 0; i < 15; i++) fireEvent.keyDown(field, { key: 'ArrowDown' })
    const scrolled = vi.mocked(Element.prototype.scrollIntoView).mock.contexts
    expect(scrolled).toContain(screen.getAllByRole('option')[15])
  })

  it('moves into the tab on Enter when the result is a tab, so the keyboard can carry on there', () => {
    open()
    const field = screen.getByTestId('settings-search')
    field.focus()
    search('shortcuts')
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(screen.getByRole('tabpanel')).toContainElement(document.activeElement as HTMLElement)
  })

  it('keeps the tab of the last result open when the search is cleared', () => {
    open()
    search('traktor')
    search('')
    expect(screen.getByTestId('settings-tab-programs')).toHaveAttribute('aria-selected', 'true')
  })
})

describe('the DJ software tab', () => {
  // Setting Traktor up meant visiting General, Output, Fields and Cues; every program's
  // collection and what a conversion does to it now sit in one tab, and Output keeps only
  // where the files go.
  it('holds each program and leaves Output to where the files go', async () => {
    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
      />,
    )
    await screen.findByTestId('settings-tab-naming')
    openTab('naming', 'destination')
    const output = screen.getByRole('tabpanel')
    expect(output.querySelector('[data-search-id="destination"]')).not.toBeNull()
    expect(output.querySelector('[data-search-id="traktorSync"]')).toBeNull()
    fireEvent.click(screen.getByTestId('settings-tab-programs'))
    const programs = screen.getByRole('tabpanel')
    for (const id of ['traktorSync', 'rekordboxSync', 'engineSync', 'seratoSync'])
      expect(programs.querySelector(`[data-search-id="${id}"]`)).not.toBeNull()
    expect(programs.querySelector('[data-search-id="destination"]')).toBeNull()
  })
})

// The inline-explanations switch now covers Settings too. It is read from the draft, so
// the DJ sees the explanations go the moment he unticks it; its own line stays so he can
// find the way back, and a line saying what a greyed control is missing never goes.
describe('SettingsModal inline explanations', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn()
  })

  function open(over: Partial<Settings> = {}, initialTab?: SettingsTab) {
    render(
      <SettingsModal
        settings={{ ...settings, ...over }}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
        initialTab={initialTab}
      />,
    )
  }

  it('hides the explanations as soon as the switch is unticked, keeping its own', () => {
    open({}, 'editor')
    const own = i18n.t('settings.showEditorHintsHint')
    expect(screen.getByText(i18n.t('settings.groupingHint'))).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('settings-show-editor-hints'))
    expect(screen.queryByText(i18n.t('settings.groupingHint'))).not.toBeInTheDocument()
    expect(screen.getByText(own)).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('settings-show-editor-hints'))
    expect(screen.getByText(i18n.t('settings.groupingHint'))).toBeInTheDocument()
    expect(screen.getByText(own)).toBeInTheDocument()
  })

  it('keeps saying what a disabled program needs while the explanations are off', () => {
    open({ showEditorHints: false }, 'programs')
    expect(screen.getByTestId('settings-reach-traktor')).toBeDisabled()
    expect(screen.getByText(i18n.t('settings.syncTraktorIdle'))).toBeInTheDocument()
    expect(screen.queryByText(i18n.t('settings.traktorNmlPathHint'))).not.toBeInTheDocument()
  })

  it('still finds a setting by its name while the explanations are off', async () => {
    open({ showEditorHints: false })
    fireEvent.change(screen.getByTestId('settings-search'), {
      target: { value: i18n.t('settings.searchByAlbumFirst') },
    })
    fireEvent.click(screen.getByTestId('settings-search-result-searchByAlbumFirst'))
    await waitFor(() =>
      expect(
        screen.getByRole('tabpanel').querySelector('[data-search-id="searchByAlbumFirst"]'),
      ).toHaveAttribute('data-search-hit', 'true'),
    )
    expect(screen.queryByText(i18n.t('settings.searchByAlbumFirstHint'))).not.toBeInTheDocument()
  })
})

describe('SettingsModal Suenan parecido switch', () => {
  // The download takes a while; anything the app changed in settings meanwhile must survive
  // the moment the switch's own field is refreshed.
  it('refreshes only the switch over the settings current when the download ends', async () => {
    let finish: () => void = () => {}
    const api = window.api as unknown as Record<string, unknown>
    const similar = api.similar as Record<string, unknown>
    similar.enable = () => new Promise((r) => (finish = () => r({ state: 'ready' })))
    api.getSettings = async () => ({ ...settings, similarSound: true })
    let current: Settings | null = settings
    const replace = vi.fn((next: Settings | null | ((s: Settings | null) => Settings | null)) => {
      current = typeof next === 'function' ? next(current) : next
    })
    render(
      <SettingsModal
        settings={settings}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        onSettingsReplaced={replace}
        initialTab="editor"
      />,
    )
    fireEvent.click(await screen.findByTestId('settings-similar-sound'))
    current = { ...settings, language: 'fr' }
    await act(async () => finish())
    await waitFor(() => expect(replace).toHaveBeenCalled())
    expect(current).toEqual({ ...settings, language: 'fr', similarSound: true })
  })
  // The listening run lives in App; Settings shows that same run rather than starting its own.
  it('shows the listening run the app is doing', async () => {
    const similar = (window.api as unknown as Record<string, Record<string, unknown>>).similar
    similar.status = async () => ({ state: 'ready' })
    render(
      <SettingsModal
        settings={{ ...settings, similarSound: true }}
        onClose={() => {}}
        onSave={() => {}}
        onPreviewTheme={() => {}}
        onSettingsReplaced={() => {}}
        initialTab="editor"
        similarListening={{ done: 4, total: 8 }}
      />,
    )
    await screen.findByTestId('settings-similar-progress')
    expect(
      screen.getByText(
        i18n.t('settings.similarSoundListening', { count: 8, done: '4', total: '8' }),
      ),
    ).toBeInTheDocument()
  })
})
