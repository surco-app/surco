// @vitest-environment jsdom
import { BUNDLED_FLOWS } from '../../../../shared/cueFlows'
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../../preload/api'
import { settingsDestination } from '../../../../shared/destination'
import { DEFAULT_EDITOR_SECTIONS } from '../../../../shared/editorSections'
import i18n from '../../i18n'
import ca from '../../i18n/locales/ca.json'
import en from '../../i18n/locales/en.json'
import es from '../../i18n/locales/es.json'

// DestinationTab reads window.api.platform at module scope (isMacOS), so the bridge
// must exist before the module loads — hence the dynamic import below.
import type { LocalDraft, SyncedDraft } from '../../lib/settingsDraft'
import type { PatchSynced } from '../../lib/settingsTabs'
import { djReads } from '../../test/api'
import { stubTextMeasure } from '../../test/measureText'
import { hoverTooltip } from '../../test/tooltip'
import { SettingsHintsVisible } from './SettingsPrimitives'
;(window as unknown as { api: unknown }).api = {
  platform: 'darwin',
  dj: djReads({ serato: { available: async () => false } }),
}
const { DestinationTab, ProgramsTab } = await import('./DestinationTab')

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
  traktorCueOffsetMs: '0',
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

const local: LocalDraft = {
  token: '',
  outputDir: '/out',
  engineLibraryDir: '/music/Engine Library',
  traktorNmlPath: '',
  rekordboxDbPath: '',
  virtualdjLibraryDir: '/Users/dj/Library/Application Support/VirtualDJ',
  betaUpdates: false,
  autoUpdates: true,
  audioOutput: null,
  headphones: null,
  autoMatch: false,
  beatportUsername: '',
  analysisCacheGb: 10,
  silenceInPlaceWarning: false,
  silenceLossyWarning: false,
}

function renderTab(
  over: Partial<SyncedDraft> = {},
  localOver: Partial<LocalDraft> = {},
  Tab: typeof DestinationTab = DestinationTab,
  hints = true,
) {
  const patch = vi.fn()
  render(
    <SettingsHintsVisible value={hints}>
      <Tab
        synced={{ ...synced, ...over }}
        local={{ ...local, ...localOver }}
        patch={patch}
        onOutputDirChange={vi.fn()}
        onChangeEngineDir={vi.fn()}
        onChangeTraktorNmlPath={vi.fn()}
        detectedNmlPath={null}
        onAcceptDetectedNmlPath={vi.fn()}
        rekordboxCollection=""
        onChangeRekordboxDbPath={vi.fn()}
        onChangeVirtualdjDir={vi.fn()}
      />
    </SettingsHintsVisible>,
  )
  return patch
}

// The cue offset only does anything with a collection set, so every test of it renders
// the tab already pointed at one.
function renderPrograms(over: Partial<SyncedDraft> = {}, localOver: Partial<LocalDraft> = {}) {
  return renderTab(over, localOver, ProgramsTab)
}

function renderWithCollection(patch: PatchSynced, offset = '0'): void {
  render(
    <ProgramsTab
      synced={{ ...synced, traktorCueOffsetMs: offset }}
      local={{ ...local, traktorNmlPath: '/dj/collection.nml' }}
      patch={patch}
      onOutputDirChange={vi.fn()}
      onChangeEngineDir={vi.fn()}
      onChangeTraktorNmlPath={vi.fn()}
      detectedNmlPath={null}
      onAcceptDetectedNmlPath={vi.fn()}
      rekordboxCollection=""
      onChangeRekordboxDbPath={vi.fn()}
      onChangeVirtualdjDir={vi.fn()}
    />,
  )
}

describe('DestinationTab FLAC restriction', () => {
  // ALAC exists as a target precisely because Music ingests it — unlike FLAC it must
  // not pin the destination to the output folder. The format is chosen on the
  // Conversion tab, but its consequence surfaces here, next to the pinned radio.
  it('shows the Apple Music note only while FLAC is the format', () => {
    renderTab({ outputFormat: 'flac' })
    expect(screen.getByText(/Apple Music can't play FLAC/)).toBeInTheDocument()
    cleanup()
    renderTab({ outputFormat: 'alac' })
    expect(screen.queryByText(/Apple Music can't play FLAC/)).not.toBeInTheDocument()
  })
})

describe('DestinationTab on Windows', () => {
  it('offers no Apple Music destination on Windows, whichever platform the tab was first loaded under, since Windows has no Music to add to', () => {
    const mac = window.api
    ;(window as unknown as { api: Partial<Api> }).api = {
      platform: 'win32',
      dj: djReads({ serato: { available: async () => false } }),
    }
    try {
      renderTab()
      expect(screen.getByTestId('settings-destination-folder')).toBeInTheDocument()
      expect(screen.queryByTestId('settings-destination-appleMusic')).toBeNull()
    } finally {
      ;(window as unknown as { api: Api }).api = mac
    }
  })
})

describe('DestinationTab Engine DJ destination', () => {
  // "Next to the original" is the non-destructive sibling of overwrite: a fresh copy
  // beside the source, nothing in any library — one radio choice like the rest, so a
  // leftover boolean can't make the radio show one thing and the conversion do another.
  it('stages beside-the-original as an exclusive destination choice', () => {
    const patch = renderTab()
    fireEvent.click(screen.getByTestId('settings-destination-beside'))
    expect(patch).toHaveBeenCalledWith('convertBesideOriginal', true)
    expect(patch).toHaveBeenCalledWith('overwriteOriginal', false)
    expect(patch).toHaveBeenCalledWith('addToAppleMusic', false)
  })

  it('leaves Engine DJ as it was when the DJ picks where conversions go', () => {
    const patch = renderTab({ addToEngineDj: true })
    fireEvent.click(screen.getByTestId('settings-destination-beside'))
    fireEvent.click(screen.getByTestId('settings-destination-folder'))
    expect(patch).not.toHaveBeenCalledWith('addToEngineDj', expect.anything())
  })

  it('no longer offers Engine DJ as a place conversions go', () => {
    renderTab()
    expect(screen.queryByTestId('settings-destination-engineDj')).toBeNull()
  })

  // A fresh copy beside the source is FLAC-proof, so the FLAC pin that greys Apple
  // Music out must not touch it.
  it('keeps beside-the-original selectable while FLAC is the format', () => {
    renderTab({ outputFormat: 'flac' })
    expect(screen.getByTestId('settings-destination-beside')).toBeEnabled()
  })

  // A greyed-out Apple Music radio alone doesn't say WHY; the note names the FLAC
  // limitation, and only while FLAC is the format — the rest of the time it would
  // just be noise under the picker.
  it('explains the Apple Music FLAC limitation only while FLAC is the format', () => {
    renderTab({ outputFormat: 'flac' })
    expect(screen.getByText(i18n.t('settings.appleMusicFlacNote'))).toBeInTheDocument()
    cleanup()
    renderTab()
    expect(screen.queryByText(i18n.t('settings.appleMusicFlacNote'))).toBeNull()
  })

  // The output folder is a detail OF the "Output folder" choice, so it lives under
  // that radio — floating above the group it read as an unrelated global path, and
  // under Apple Music or overwrite (no folder copy) it would just mislead.
  it('shows the output folder under its radio only while it is the destination', () => {
    renderTab()
    expect(screen.getByTestId('settings-output')).toHaveTextContent('/out')
    expect(screen.getByTestId('settings-output').closest('[inert]')).toBeNull()
    cleanup()
    // Kept mounted so the collapse can animate out; inert is what "hidden" means —
    // no focus stop, no interaction — while the height/opacity transition runs.
    renderTab({ convertBesideOriginal: true })
    expect(screen.getByTestId('settings-output').closest('[inert]')).not.toBeNull()
  })

  it('keeps the Engine library folder settable in the Engine DJ section whatever the destination', () => {
    renderPrograms({ convertBesideOriginal: true })
    const library = screen.getByTestId('settings-engine-library')
    expect(library).toHaveTextContent('/music/Engine Library')
    expect(library.closest('[inert]')).toBeNull()
    expect(library.closest('[role="radiogroup"]')).toBeNull()
  })
})

describe('DestinationTab Traktor collection', () => {
  // Traktor cue sync is a side effect of conversion, not a destination the file goes
  // to — it must stay visible whatever radio is selected.
  it('always shows the collection.nml field regardless of the chosen destination', () => {
    renderPrograms()
    expect(screen.getByTestId('settings-traktor-nml').closest('[inert]')).toBeNull()
    // An empty box says nothing about what it wants; with no collection set the field
    // says so in words instead of sitting blank next to a floating button.
    expect(screen.getByTestId('settings-traktor-nml')).toHaveTextContent(
      i18n.t('settings.traktorNmlPathEmpty'),
    )
  })

  it('opens the file picker when Change is clicked', () => {
    const onChangeTraktorNmlPath = vi.fn()
    render(
      <ProgramsTab
        synced={synced}
        local={local}
        patch={vi.fn()}
        onOutputDirChange={vi.fn()}
        onChangeEngineDir={vi.fn()}
        onChangeTraktorNmlPath={onChangeTraktorNmlPath}
        detectedNmlPath={null}
        onAcceptDetectedNmlPath={vi.fn()}
        rekordboxCollection=""
        onChangeRekordboxDbPath={vi.fn()}
        onChangeVirtualdjDir={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByTestId('settings-traktor-nml-change'))
    expect(onChangeTraktorNmlPath).toHaveBeenCalled()
  })

  // Autodetection only proposes a candidate; it must never appear once a path is
  // already set (staged or saved), so a returning user doesn't see it resurface.
  it('offers a detected path to accept only while no path is set yet', () => {
    renderPrograms({}, {})
    render(
      <ProgramsTab
        synced={synced}
        local={local}
        patch={vi.fn()}
        onOutputDirChange={vi.fn()}
        onChangeEngineDir={vi.fn()}
        onChangeTraktorNmlPath={vi.fn()}
        detectedNmlPath="/Users/dj/Documents/Native Instruments/Traktor 4.5.0/collection.nml"
        onAcceptDetectedNmlPath={vi.fn()}
        rekordboxCollection=""
        onChangeRekordboxDbPath={vi.fn()}
        onChangeVirtualdjDir={vi.fn()}
      />,
    )
    expect(screen.getByTestId('settings-traktor-nml-detected')).toBeInTheDocument()
    cleanup()
    render(
      <ProgramsTab
        synced={synced}
        local={{ ...local, traktorNmlPath: '/already/set/collection.nml' }}
        patch={vi.fn()}
        onOutputDirChange={vi.fn()}
        onChangeEngineDir={vi.fn()}
        onChangeTraktorNmlPath={vi.fn()}
        detectedNmlPath="/Users/dj/Documents/Native Instruments/Traktor 4.5.0/collection.nml"
        onAcceptDetectedNmlPath={vi.fn()}
        rekordboxCollection=""
        onChangeRekordboxDbPath={vi.fn()}
        onChangeVirtualdjDir={vi.fn()}
      />,
    )
    expect(screen.queryByTestId('settings-traktor-nml-detected')).not.toBeInTheDocument()
  })

  // A Traktor 4.4.0 kept its Root Dir in the 4.0.2 folder: Surco saved into 4.4.0 and not
  // one cue ever reached Traktor, with nothing on screen saying why.
  it('warns when Traktor uses another collection and switches to it on request', () => {
    const onAcceptDetectedNmlPath = vi.fn()
    const traktorUses = '/Users/dj/Documents/Native Instruments/Traktor 4.0.2/collection.nml'
    render(
      <ProgramsTab
        synced={synced}
        local={{
          ...local,
          traktorNmlPath: '/Users/dj/Documents/Native Instruments/Traktor 4.4.0/collection.nml',
        }}
        patch={vi.fn()}
        onOutputDirChange={vi.fn()}
        onChangeEngineDir={vi.fn()}
        onChangeTraktorNmlPath={vi.fn()}
        detectedNmlPath={traktorUses}
        onAcceptDetectedNmlPath={onAcceptDetectedNmlPath}
        rekordboxCollection=""
        onChangeRekordboxDbPath={vi.fn()}
        onChangeVirtualdjDir={vi.fn()}
      />,
    )
    expect(screen.getByTestId('settings-traktor-nml-mismatch')).toHaveTextContent(traktorUses)
    fireEvent.click(screen.getByTestId('settings-traktor-nml-use-traktor'))
    expect(onAcceptDetectedNmlPath).toHaveBeenCalled()
  })

  // The version folder is what tells one Traktor collection from another, and cutting the
  // end of the path hid it along with the file name.
  it('keeps the Traktor version folder and the file in sight when the proposed path is too long', () => {
    const fire = stubTextMeasure(280)
    try {
      const found = '/Users/dj/Documents/Native Instruments/Traktor 4.5.0/collection.nml'
      const uses = '/Users/dj/Documents/Native Instruments/Traktor 4.0.2/collection.nml'
      const tab = (nml: string, detected: string) => (
        <ProgramsTab
          synced={synced}
          local={{ ...local, traktorNmlPath: nml }}
          patch={vi.fn()}
          onOutputDirChange={vi.fn()}
          onChangeEngineDir={vi.fn()}
          onChangeTraktorNmlPath={vi.fn()}
          detectedNmlPath={detected}
          onAcceptDetectedNmlPath={vi.fn()}
          rekordboxCollection=""
          onChangeRekordboxDbPath={vi.fn()}
          onChangeVirtualdjDir={vi.fn()}
        />
      )
      const { rerender } = render(tab('', found))
      fire()
      const detected = screen.getByTestId('settings-traktor-nml-detected')
      expect(within(detected).getByTestId('path-fit')).toHaveTextContent(
        /…\/Traktor 4\.5\.0\/collection\.nml$/,
      )
      expect(hoverTooltip(screen.getByTestId('settings-traktor-nml-detected-path'))).toEqual(found)
      rerender(tab(found, uses))
      fire()
      expect(
        within(screen.getByTestId('settings-traktor-nml-mismatch')).getByTestId('path-fit'),
      ).toHaveTextContent(/…\/Traktor 4\.0\.2\/collection\.nml$/)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  // Accepting the proposal is the only way it ever reaches the draft — clicking
  // "Use this" must call back into the modal rather than writing the path itself.
  it('stages the detected path only when the user accepts it', () => {
    const onAcceptDetectedNmlPath = vi.fn()
    render(
      <ProgramsTab
        synced={synced}
        local={local}
        patch={vi.fn()}
        onOutputDirChange={vi.fn()}
        onChangeEngineDir={vi.fn()}
        onChangeTraktorNmlPath={vi.fn()}
        detectedNmlPath="/Users/dj/Documents/Native Instruments/Traktor 4.5.0/collection.nml"
        onAcceptDetectedNmlPath={onAcceptDetectedNmlPath}
        rekordboxCollection=""
        onChangeRekordboxDbPath={vi.fn()}
        onChangeVirtualdjDir={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByTestId('settings-traktor-nml-use-detected'))
    expect(onAcceptDetectedNmlPath).toHaveBeenCalled()
  })

  // Reported 09/09/2026: "look into being able to turn off loading the nml, because
  // there's no way to leave it empty — I have to point it at another path to test".
  // The hint said "leave it empty to turn this off" and the tab offered only Change,
  // which opens a file picker. The per-program control now turns the sync on, and
  // 'update' must not quietly start adding tracks the DJ never asked for.
  it('setting Traktor to update syncs without adding', () => {
    const patch = vi.fn()
    render(
      <ProgramsTab
        synced={{ ...synced, syncTraktor: false }}
        local={{ ...local, traktorNmlPath: '/dj/collection.nml' }}
        patch={patch}
        onOutputDirChange={vi.fn()}
        onChangeEngineDir={vi.fn()}
        onChangeTraktorNmlPath={vi.fn()}
        detectedNmlPath={null}
        onAcceptDetectedNmlPath={vi.fn()}
        rekordboxCollection=""
        onChangeRekordboxDbPath={vi.fn()}
        onChangeVirtualdjDir={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByTestId('settings-reach-traktor-update'))
    expect(patch).toHaveBeenCalledWith('syncTraktor', true)
    expect(patch).toHaveBeenCalledWith('addToTraktor', false)
  })

  // Visible but disabled, never absent: a control that disappears leaves the user unsure
  // the feature exists at all. Dimmed says both that it is there and that something is
  // still missing, and the hint below names what.
  it('Traktor stays disabled until a collection is chosen', () => {
    render(
      <ProgramsTab
        synced={{ ...synced, syncTraktor: false }}
        local={{ ...local, traktorNmlPath: '' }}
        patch={vi.fn()}
        onOutputDirChange={vi.fn()}
        onChangeEngineDir={vi.fn()}
        onChangeTraktorNmlPath={vi.fn()}
        detectedNmlPath={null}
        onAcceptDetectedNmlPath={vi.fn()}
        rekordboxCollection=""
        onChangeRekordboxDbPath={vi.fn()}
        onChangeVirtualdjDir={vi.fn()}
      />,
    )

    for (const reach of ['off', 'update', 'add']) {
      expect(screen.getByTestId(`settings-reach-traktor-${reach}`)).toBeDisabled()
    }
  })

  // rekordbox keeps its collection in one place per platform, so unlike Traktor there is
  // nothing to point at: the three-state control is the whole setup.
  it('turning rekordbox to add saves both switches', () => {
    const patch = vi.fn()
    render(
      <ProgramsTab
        synced={{ ...synced, syncRekordbox: false }}
        local={local}
        patch={patch}
        onOutputDirChange={vi.fn()}
        onChangeEngineDir={vi.fn()}
        onChangeTraktorNmlPath={vi.fn()}
        detectedNmlPath={null}
        onAcceptDetectedNmlPath={vi.fn()}
        rekordboxCollection="/Users/dj/Library/Pioneer/rekordbox/master.db"
        onChangeRekordboxDbPath={vi.fn()}
        onChangeVirtualdjDir={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByTestId('settings-reach-rekordbox-add'))
    expect(patch).toHaveBeenCalledWith('syncRekordbox', true)
    expect(patch).toHaveBeenCalledWith('addToRekordbox', true)
  })

  it('turning a program off clears both switches', () => {
    const patch = vi.fn()
    render(
      <ProgramsTab
        synced={{ ...synced, syncEngineDj: true, addToEngineDj: true }}
        local={local}
        patch={patch}
        onOutputDirChange={vi.fn()}
        onChangeEngineDir={vi.fn()}
        onChangeTraktorNmlPath={vi.fn()}
        detectedNmlPath={null}
        onAcceptDetectedNmlPath={vi.fn()}
        rekordboxCollection=""
        onChangeRekordboxDbPath={vi.fn()}
        onChangeVirtualdjDir={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByTestId('settings-reach-engine-off'))
    expect(patch).toHaveBeenCalledWith('syncEngineDj', false)
    expect(patch).toHaveBeenCalledWith('addToEngineDj', false)
  })

  it('a user from the Engine destination sees Engine on add', () => {
    renderPrograms({ addToEngineDj: true, syncEngineDj: true })
    expect(screen.getByTestId('settings-reach-engine-add')).toHaveAttribute('aria-pressed', 'true')
  })

  it('explains what adding costs only while a program is set to add', () => {
    renderPrograms({ syncTraktor: true, addToTraktor: false })
    expect(screen.queryByTestId('settings-reach-traktor-add-hint')).toBeNull()
    cleanup()
    renderPrograms({ syncTraktor: true, addToTraktor: true })
    expect(screen.getByTestId('settings-reach-traktor-add-hint')).toBeInTheDocument()
    expect(screen.queryByTestId('settings-reach-rekordbox-add-hint')).toBeNull()
    expect(screen.queryByTestId('settings-reach-engine-add-hint')).toBeNull()
  })

  // Someone who does not run rekordbox still sees the setting, dimmed, with the hint
  // saying no collection was found — rather than wondering whether Surco supports it.
  it('rekordbox stays disabled when no collection was found', () => {
    render(
      <ProgramsTab
        synced={{ ...synced, syncRekordbox: false }}
        local={local}
        patch={vi.fn()}
        onOutputDirChange={vi.fn()}
        onChangeEngineDir={vi.fn()}
        onChangeTraktorNmlPath={vi.fn()}
        detectedNmlPath={null}
        onAcceptDetectedNmlPath={vi.fn()}
        rekordboxCollection=""
        onChangeRekordboxDbPath={vi.fn()}
        onChangeVirtualdjDir={vi.fn()}
      />,
    )

    expect(screen.getByTestId('settings-reach-rekordbox-add')).toBeDisabled()
  })

  // A collection outside rekordbox's usual place was undetected AND unpickable: the field
  // only appeared once one was found. It is always there now, so it can be pointed at.
  it('offers the rekordbox collection picker even when none was found', () => {
    const onChangeRekordboxDbPath = vi.fn()
    render(
      <ProgramsTab
        synced={synced}
        local={local}
        patch={vi.fn()}
        onOutputDirChange={vi.fn()}
        onChangeEngineDir={vi.fn()}
        onChangeTraktorNmlPath={vi.fn()}
        detectedNmlPath={null}
        onAcceptDetectedNmlPath={vi.fn()}
        rekordboxCollection=""
        onChangeRekordboxDbPath={onChangeRekordboxDbPath}
        onChangeVirtualdjDir={vi.fn()}
      />,
    )
    expect(screen.getByTestId('settings-rekordbox-db')).toHaveTextContent(
      i18n.t('settings.traktorNmlPathEmpty'),
    )
    fireEvent.click(screen.getByTestId('settings-rekordbox-db-change'))
    expect(onChangeRekordboxDbPath).toHaveBeenCalled()
  })

  // The field is already titled "rekordbox collection", so the line under it opens with
  // what that title cannot say: that it is found on its own and when to change it.
  it('explains the rekordbox collection field without naming it again', () => {
    renderPrograms()
    expect(screen.queryByText(/The rekordbox collection to write into/)).toBeNull()
    expect(
      screen.getByText('It is found automatically; change it only if yours lives elsewhere.'),
    ).toBeInTheDocument()
  })

  // Nothing configured means nothing to clear, and a live button that does nothing reads
  it('keeps the cue offset usable with no collection configured', () => {
    render(
      <ProgramsTab
        synced={synced}
        local={local}
        patch={vi.fn()}
        onOutputDirChange={vi.fn()}
        onChangeEngineDir={vi.fn()}
        onChangeTraktorNmlPath={vi.fn()}
        detectedNmlPath={null}
        onAcceptDetectedNmlPath={vi.fn()}
        rekordboxCollection=""
        onChangeRekordboxDbPath={vi.fn()}
        onChangeVirtualdjDir={vi.fn()}
      />,
    )
    expect(screen.getByTestId('settings-cue-dir-early')).toBeEnabled()
    cleanup()
    render(
      <ProgramsTab
        synced={synced}
        local={{ ...local, traktorNmlPath: '/dj/collection.nml' }}
        patch={vi.fn()}
        onOutputDirChange={vi.fn()}
        onChangeEngineDir={vi.fn()}
        onChangeTraktorNmlPath={vi.fn()}
        detectedNmlPath={null}
        onAcceptDetectedNmlPath={vi.fn()}
        rekordboxCollection=""
        onChangeRekordboxDbPath={vi.fn()}
        onChangeVirtualdjDir={vi.fn()}
      />,
    )
    expect(screen.getByTestId('settings-cue-dir-early')).toBeEnabled()
  })

  // Reported from a screenshot: focusing the path box scrolls the text sideways to put
  // the caret at the end, so the start of the path — the part that says which collection
  // this is — slides out of view, on top of the truncation already clipping the end.
  // Nothing can be typed here anyway (the value only changes through "Change"), so the
  // box does not take keyboard focus and the text stays where it was rendered.
  it('keeps the collection path from scrolling out of view', () => {
    render(
      <ProgramsTab
        synced={synced}
        local={{
          ...local,
          traktorNmlPath: '/Users/dj/Documents/Native Instruments/Traktor 4.5.0/collection.nml',
        }}
        patch={vi.fn()}
        onOutputDirChange={vi.fn()}
        onChangeEngineDir={vi.fn()}
        onChangeTraktorNmlPath={vi.fn()}
        detectedNmlPath={null}
        onAcceptDetectedNmlPath={vi.fn()}
        rekordboxCollection=""
        onChangeRekordboxDbPath={vi.fn()}
        onChangeVirtualdjDir={vi.fn()}
      />,
    )
    const field = screen.getByTestId('settings-traktor-nml')
    // tabIndex alone did not fix this: it stops tabbing, not clicking, and clicking is
    // what the user does. Only a non-input element can't take a caret at all.
    expect(field.tagName).not.toBe('INPUT')
    field.focus()
    expect(document.activeElement).not.toBe(field)
    // The path still has to be readable, in full, without a caret.
    expect(field).toHaveTextContent('collection.nml')
    expect(hoverTooltip(field)).toEqual(expect.stringContaining('/Users/dj/Documents'))
  })

  // The signed row asked the DJ to know, in advance, which way a sign moves a cue. He
  // did not: "you put it the other way round" (09/09/2026), after a session of
  // converting and listening. So the direction is a question in his own words and the
  // amount is always positive — the sign becomes something Surco computes, never
  // something he has to reason about. The stored value is still one signed number, so
  // nothing downstream changes.
  // Measured end to end (cueOffsetDirection.test.ts): a NEGATIVE offset takes a cue from
  // 10000 ms to 9949, nearer the start, so it fires EARLIER. Cues that already come in
  // early therefore need the POSITIVE sign to push them later. This inversion is the
  // whole reason the DJ never sees a sign, and it is pinned here so nobody "fixes" the
  // mapping to match first instinct.
  it('pushes cues later when the DJ says they come in early', () => {
    const patch = vi.fn<PatchSynced>()
    renderWithCollection(patch, '0')

    fireEvent.click(screen.getByTestId('settings-cue-dir-early'))

    expect(patch).toHaveBeenCalledWith('traktorCueOffsetMs', '51')
  })

  it('pulls cues earlier when the DJ says they come in late', () => {
    const patch = vi.fn<PatchSynced>()
    renderWithCollection(patch, '0')

    fireEvent.click(screen.getByTestId('settings-cue-dir-late'))

    expect(patch).toHaveBeenCalledWith('traktorCueOffsetMs', '-51')
  })

  // The way back to "leave them alone" is the first choice, where a DJ who tried an
  // adjustment and found it wrong will look for it.
  it('clears the offset from the first choice', () => {
    const patch = vi.fn<PatchSynced>()
    renderWithCollection(patch, '-51')

    fireEvent.click(screen.getByTestId('settings-cue-dir-none'))

    expect(patch).toHaveBeenCalledWith('traktorCueOffsetMs', '0')
  })

  // Which choice reads as selected follows the stored value, so reopening Settings shows
  // the state the conversion will actually use rather than a reset default.
  it('selects the choice matching the stored sign', () => {
    renderWithCollection(vi.fn<PatchSynced>(), '-51')

    expect(screen.getByTestId('settings-cue-dir-late')).toBeChecked()
    expect(screen.getByTestId('settings-cue-dir-none')).not.toBeChecked()
    expect(screen.getByTestId('settings-cue-dir-early')).not.toBeChecked()
  })

  it('selects the early choice for a positive value', () => {
    renderWithCollection(vi.fn<PatchSynced>(), '25')

    expect(screen.getByTestId('settings-cue-dir-early')).toBeChecked()
  })

  // Always the magnitude, never the stored sign: showing "-51" beside a choice that
  // already says "early" is the double negative this redesign exists to remove.
  it('shows the amount unsigned whichever direction is chosen', () => {
    renderWithCollection(vi.fn<PatchSynced>(), '-51')

    expect(screen.getByTestId('settings-cue-amount')).toHaveTextContent('51 ms')
    expect(screen.getByTestId('settings-cue-amount')).not.toHaveTextContent('-')
  })

  // The reporter arrived at 51 by ear over a long session, so every value has to stay
  // reachable. Stepping keeps the direction already chosen rather than re-deriving it.
  it('steps the amount up while keeping the chosen direction', () => {
    const patch = vi.fn<PatchSynced>()
    renderWithCollection(patch, '-51')

    fireEvent.click(screen.getByTestId('settings-cue-amount-up'))

    expect(patch).toHaveBeenCalledWith('traktorCueOffsetMs', '-52')
  })

  it('steps the amount down while keeping the chosen direction', () => {
    const patch = vi.fn<PatchSynced>()
    renderWithCollection(patch, '51')

    fireEvent.click(screen.getByTestId('settings-cue-amount-down'))

    expect(patch).toHaveBeenCalledWith('traktorCueOffsetMs', '50')
  })

  // Stepping while nothing is being corrected has no direction to preserve, so the
  // amount is inert until a direction is chosen rather than silently picking one.
  // − and + are glyphs beside a value, so they keep a square of their own: drawn as words
  // they pulled 8 px back and their hover touched the ms value between them.
  it('draws the amount steppers as icons with room of their own', () => {
    renderWithCollection(vi.fn<PatchSynced>(), '0')
    for (const id of ['settings-cue-amount-down', 'settings-cue-amount-up'])
      expect(screen.getByTestId(id)).toHaveClass('h-8', 'w-8')
  })

  it('does not step the amount while no correction is chosen', () => {
    const patch = vi.fn<PatchSynced>()
    renderWithCollection(patch, '0')

    expect(screen.getByTestId('settings-cue-amount-up')).toBeDisabled()
    expect(screen.getByTestId('settings-cue-amount-down')).toBeDisabled()
  })

  // The amount cannot cross zero by stepping: that would flip the direction under a DJ
  // who was only trying to make the correction smaller, contradicting the choice above.
  it('will not step below one millisecond', () => {
    const patch = vi.fn<PatchSynced>()
    renderWithCollection(patch, '-1')

    fireEvent.click(screen.getByTestId('settings-cue-amount-down'))

    expect(patch).not.toHaveBeenCalled()
  })

  // The collection path gates what Traktor is told about tracks it ALREADY holds — their
  // cues and their metadata. It does not gate the cues written into the converted file,
  // which is what this offset moves, so the controls stay usable without one.
  it('keeps the choices usable while no collection is configured', () => {
    render(
      <ProgramsTab
        synced={synced}
        local={local}
        patch={vi.fn()}
        onOutputDirChange={vi.fn()}
        onChangeEngineDir={vi.fn()}
        onChangeTraktorNmlPath={vi.fn()}
        detectedNmlPath={null}
        onAcceptDetectedNmlPath={vi.fn()}
        rekordboxCollection=""
        onChangeRekordboxDbPath={vi.fn()}
        onChangeVirtualdjDir={vi.fn()}
      />,
    )

    expect(screen.getByTestId('settings-cue-dir-early')).toBeEnabled()
  })

  // The other half of the same correction: not merely enabled to look at, but actually
  // staging the value. The reporter's whole complaint was that he could not leave his
  // 51 set without pointing Surco at a collection he did not need for converting.
  it('stages a direction picked with no collection set', () => {
    const patch = vi.fn<PatchSynced>()
    render(
      <ProgramsTab
        synced={synced}
        local={local}
        patch={patch}
        onOutputDirChange={vi.fn()}
        onChangeEngineDir={vi.fn()}
        onChangeTraktorNmlPath={vi.fn()}
        detectedNmlPath={null}
        onAcceptDetectedNmlPath={vi.fn()}
        rekordboxCollection=""
        onChangeRekordboxDbPath={vi.fn()}
        onChangeVirtualdjDir={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByTestId('settings-cue-dir-early'))

    expect(patch).toHaveBeenCalledWith('traktorCueOffsetMs', '51')
  })

  // The hint is the only prose left, so it carries what the controls cannot: that the
  // normal state is no adjustment because the codec correction is automatic, the loop
  // nobody can shortcut, and what the adjustment does NOT touch — a DJ whose loops
  // changed length would never trust it again.
  it('says the normal case is no adjustment and what it leaves alone', () => {
    renderWithCollection(vi.fn<PatchSynced>(), '-51')

    const hint = screen.getByText(i18n.t('settings.traktorCueOffsetHint'))
    expect(hint.textContent).toMatch(/automatically|already corrects|no adjustment/i)
    expect(hint.textContent).toMatch(/listen|hear/i)
    expect(hint.textContent).toMatch(/loops/i)
  })
})

describe('DestinationTab flat proposals', () => {
  const boxed = /(?<![\w:-])(rounded(?:-\w+)?|border|bg-\[var\(--color-panel-2\)\])(?![\w-])/

  // A box behind a proposal made it read as a field or a pasted card in a tab of flat rows;
  // the path and the word to accept it carry the proposal on their own.
  it('proposes the collection Traktor uses on a flat row, with no box behind it', () => {
    const tab = (traktorNmlPath: string) => (
      <ProgramsTab
        synced={synced}
        local={{ ...local, traktorNmlPath }}
        patch={vi.fn()}
        onOutputDirChange={vi.fn()}
        onChangeEngineDir={vi.fn()}
        onChangeTraktorNmlPath={vi.fn()}
        detectedNmlPath="/Users/dj/Documents/Native Instruments/Traktor 4.5.0/collection.nml"
        onAcceptDetectedNmlPath={vi.fn()}
        rekordboxCollection=""
        onChangeRekordboxDbPath={vi.fn()}
        onChangeVirtualdjDir={vi.fn()}
      />
    )
    render(tab(''))
    expect(screen.getByTestId('settings-traktor-nml-detected').className).not.toMatch(boxed)
    cleanup()
    render(tab('/Users/dj/Documents/Native Instruments/Traktor 4.4.0/collection.nml'))
    expect(screen.getByTestId('settings-traktor-nml-mismatch').className).not.toMatch(boxed)
  })
})

describe('DestinationTab originals', () => {
  // The setting used to hang off the overwrite radio, so it was invisible — and
  // inapplicable — under every other destination. But Originals also fills from a format
  // change and from a delete on a volume with no OS Trash, neither of which is the
  // overwrite destination, so the section stands on its own and is always reachable.
  it('shows the originals section whatever the destination is', () => {
    renderTab({ addToAppleMusic: true, overwriteOriginal: false })
    expect(screen.getByTestId('settings-backup-always')).toBeInTheDocument()
    expect(screen.getByTestId('settings-backup-days')).toBeInTheDocument()
    expect(screen.getByTestId('settings-backup-gb')).toBeInTheDocument()
  })

  it('stages the chosen level', () => {
    const patch = renderTab()
    fireEvent.click(screen.getByTestId('settings-backup-audioChanges'))
    expect(patch).toHaveBeenCalledWith('backupPolicy', 'audioChanges')
  })

  // The limits are number inputs inside the settings <form>, and the form is what Save
  // submits. A field the browser considers invalid blocks that submit silently: with
  // min=0.1 and step=0.5, the shipped default of 10 GB was not a valid step, so Save did
  // nothing at all — on a field the user had never touched. Asserted on the defaults
  // because that is the state every user starts in.
  it('leaves the limit fields valid at their defaults, so Save can submit', () => {
    renderTab()
    const days = screen.getByTestId('settings-backup-days') as HTMLInputElement
    const gb = screen.getByTestId('settings-backup-gb') as HTMLInputElement
    expect(days.checkValidity()).toBe(true)
    expect(gb.checkValidity()).toBe(true)
  })

  it('stages the limits as the user types them', () => {
    const patch = renderTab()
    fireEvent.change(screen.getByTestId('settings-backup-days'), { target: { value: '7' } })
    expect(patch).toHaveBeenCalledWith('backupRetentionDays', 7)
    fireEvent.change(screen.getByTestId('settings-backup-gb'), { target: { value: '25' } })
    expect(patch).toHaveBeenCalledWith('backupMaxGb', 25)
  })

  // Clearing a field to type a new number staged 0, and the save clamped it to one day
  // (or 0.1 GB): the next sweep then deleted every older backup, with nothing said. An
  // empty field stages nothing and shows the value back when it loses focus.
  it('stages nothing for a cleared limit and shows the value back on blur', () => {
    const patch = renderTab()
    const days = screen.getByTestId('settings-backup-days') as HTMLInputElement
    const gb = screen.getByTestId('settings-backup-gb') as HTMLInputElement
    fireEvent.change(days, { target: { value: '' } })
    fireEvent.change(gb, { target: { value: '' } })
    expect(patch).not.toHaveBeenCalled()
    fireEvent.blur(days)
    fireEvent.blur(gb)
    expect(days.value).toBe(String(synced.backupRetentionDays))
    expect(gb.value).toBe(String(synced.backupMaxGb))
  })

  // Turning the net off is the one choice here that can cost a file, and with Never it
  // reaches a delete on a NAS too — where nothing else would have kept a copy. The
  // warning has to say that before the user picks it, not after.
  it('warns about losing files only while the backup is off', () => {
    renderTab({ backupPolicy: 'never' })
    const warning = screen.getByTestId('settings-backup-warning')
    expect(warning.textContent).toMatch(/trash/i)
    expect(warning.textContent).toMatch(/metadata review still keeps its copies/i)
    expect(warning.textContent).toMatch(/doesn’t add up\. Then the original stays in Backups/i)
    cleanup()
    renderTab({ backupPolicy: 'audioChanges' })
    expect(screen.queryByTestId('settings-backup-warning')).not.toBeInTheDocument()
  })

  // Settings' rule: a control that does not apply stays visible and disabled. The limits
  // still govern what is already stored, so they are dimmed rather than removed — and
  // switching the feature off must never look like it discarded the existing copies.
  it('disables the limits under never without hiding them', () => {
    renderTab({ backupPolicy: 'never' })
    expect(screen.getByTestId('settings-backup-days')).toBeDisabled()
    expect(screen.getByTestId('settings-backup-gb')).toBeDisabled()
  })

  it('explains the level in force', () => {
    renderTab({ backupPolicy: 'always' })
    expect(screen.getByTestId('settings-backup-hint')).toHaveTextContent(
      i18n.t('settings.originalBackupAlwaysHint'),
    )
    cleanup()
    renderTab({ backupPolicy: 'audioChanges' })
    expect(screen.getByTestId('settings-backup-hint')).toHaveTextContent(
      i18n.t('settings.originalBackupAudioChangesHint'),
    )
    cleanup()
    renderTab({ backupPolicy: 'never' })
    expect(screen.getByTestId('settings-backup-hint')).toHaveTextContent(
      /unless the check after converting finds something that doesn’t add up/i,
    )
  })

  // The level's cost is an explanation like any other: someone who switched the
  // explanations off knows it, and 'never' keeps its amber warning regardless.
  it('hides the level explanation with the explanations off but keeps the never warning', () => {
    renderTab({ backupPolicy: 'never' }, {}, DestinationTab, false)
    expect(screen.queryByTestId('settings-backup-hint')).not.toBeInTheDocument()
    expect(screen.getByTestId('settings-backup-warning')).toBeInTheDocument()
  })
})

describe('complete on close', () => {
  function renderRekordbox(completeCuesOnClose: boolean, count = 312) {
    const rekordboxCountCompletable = vi.fn<Api['rekordboxCountCompletable']>(async () => count)
    ;(window as unknown as { api: Partial<Api> }).api = {
      platform: 'darwin',
      dj: djReads({ serato: { available: async () => false } }),
      rekordboxCountCompletable,
    }
    const patch = vi.fn()
    render(
      <ProgramsTab
        synced={{ ...synced, completeCuesOnClose }}
        local={local}
        patch={patch}
        onOutputDirChange={vi.fn()}
        onChangeEngineDir={vi.fn()}
        onChangeTraktorNmlPath={vi.fn()}
        detectedNmlPath={null}
        onAcceptDetectedNmlPath={vi.fn()}
        rekordboxCollection="/rb/master.db"
        onChangeRekordboxDbPath={vi.fn()}
        onChangeVirtualdjDir={vi.fn()}
      />,
    )
    return { patch, rekordboxCountCompletable }
  }

  it('says how many tracks it will write into before turning on, since it touches tracks never opened in Surco', async () => {
    const { patch } = renderRekordbox(false)
    fireEvent.click(screen.getByTestId('settings-complete-cues'))
    expect(await screen.findByTestId('settings-complete-cues-confirm')).toHaveTextContent(
      i18n.t('settings.completeCuesCount', { count: 312 }),
    )
    expect(patch).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('settings-complete-cues-yes'))
    expect(patch).toHaveBeenCalledWith('completeCuesOnClose', true)
    expect(screen.queryByTestId('settings-complete-cues-confirm')).not.toBeInTheDocument()
  })

  it('keeps it off when the count is declined', async () => {
    const { patch } = renderRekordbox(false)
    fireEvent.click(screen.getByTestId('settings-complete-cues'))
    fireEvent.click(await screen.findByTestId('settings-complete-cues-no'))
    expect(patch).not.toHaveBeenCalled()
    expect(screen.queryByTestId('settings-complete-cues-confirm')).not.toBeInTheDocument()
  })

  it('turns off without asking, because turning off writes nothing', () => {
    const { patch, rekordboxCountCompletable } = renderRekordbox(true)
    fireEvent.click(screen.getByTestId('settings-complete-cues'))
    expect(patch).toHaveBeenCalledWith('completeCuesOnClose', false)
    expect(rekordboxCountCompletable).not.toHaveBeenCalled()
  })

  it('says it could not count and stays off when rekordbox cannot be read, so it never turns on unseen', async () => {
    const rekordboxCountCompletable = vi.fn<Api['rekordboxCountCompletable']>(async () => {
      throw new Error('locked')
    })
    const logError = vi.fn<Api['logError']>()
    ;(window as unknown as { api: Partial<Api> }).api = {
      platform: 'darwin',
      dj: djReads({ serato: { available: async () => false } }),
      rekordboxCountCompletable,
      logError,
    }
    const patch = vi.fn()
    render(
      <ProgramsTab
        synced={{ ...synced, completeCuesOnClose: false }}
        local={local}
        patch={patch}
        onOutputDirChange={vi.fn()}
        onChangeEngineDir={vi.fn()}
        onChangeTraktorNmlPath={vi.fn()}
        detectedNmlPath={null}
        onAcceptDetectedNmlPath={vi.fn()}
        rekordboxCollection="/rb/master.db"
        onChangeRekordboxDbPath={vi.fn()}
        onChangeVirtualdjDir={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByTestId('settings-complete-cues'))
    expect(await screen.findByTestId('settings-complete-cues-failed')).toHaveTextContent(
      i18n.t('settings.completeCuesFailed'),
    )
    expect(logError).toHaveBeenCalledWith(expect.stringContaining('locked'))
    expect(patch).not.toHaveBeenCalled()
    expect(screen.queryByTestId('settings-complete-cues-confirm')).not.toBeInTheDocument()
  })

  it('asks before turning on in a flat line under the checkbox, not in a box of its own', async () => {
    renderRekordbox(false)
    fireEvent.click(screen.getByTestId('settings-complete-cues'))
    const confirm = await screen.findByTestId('settings-complete-cues-confirm')
    expect(confirm.className).not.toMatch(/(?<![\w:-])(rounded(?:-\w+)?|border)(?![\w-])/)
  })

  it('can still be turned off when the collection is gone, since it would write there at the next close', () => {
    const patch = vi.fn()
    render(
      <ProgramsTab
        synced={{ ...synced, completeCuesOnClose: true }}
        local={local}
        patch={patch}
        onOutputDirChange={vi.fn()}
        onChangeEngineDir={vi.fn()}
        onChangeTraktorNmlPath={vi.fn()}
        detectedNmlPath={null}
        onAcceptDetectedNmlPath={vi.fn()}
        rekordboxCollection=""
        onChangeRekordboxDbPath={vi.fn()}
        onChangeVirtualdjDir={vi.fn()}
      />,
    )
    const toggle = screen.getByTestId('settings-complete-cues')
    expect(toggle).toBeEnabled()
    fireEvent.click(toggle)
    expect(patch).toHaveBeenCalledWith('completeCuesOnClose', false)
  })

  it('cannot be turned on without a collection', () => {
    render(
      <ProgramsTab
        synced={{ ...synced, completeCuesOnClose: false }}
        local={local}
        patch={vi.fn()}
        onOutputDirChange={vi.fn()}
        onChangeEngineDir={vi.fn()}
        onChangeTraktorNmlPath={vi.fn()}
        detectedNmlPath={null}
        onAcceptDetectedNmlPath={vi.fn()}
        rekordboxCollection=""
        onChangeRekordboxDbPath={vi.fn()}
        onChangeVirtualdjDir={vi.fn()}
      />,
    )
    expect(screen.getByTestId('settings-complete-cues')).toBeDisabled()
  })
})

describe('DestinationTab Serato', () => {
  function withSerato(available: boolean): () => void {
    const before = window.api
    ;(window as unknown as { api: Partial<Api> }).api = {
      platform: 'darwin',
      dj: djReads({ serato: { available: async () => available } }),
    }
    return () => {
      ;(window as unknown as { api: Api }).api = before
    }
  }

  it('turns Serato to add from Settings', async () => {
    const restore = withSerato(true)
    try {
      const patch = renderPrograms()
      await waitFor(() => expect(screen.getByTestId('settings-reach-serato')).toBeEnabled())
      fireEvent.click(screen.getByTestId('settings-reach-serato-add'))
      expect(patch).toHaveBeenCalledWith('syncSerato', true)
      expect(patch).toHaveBeenCalledWith('addToSerato', true)
    } finally {
      restore()
    }
  })

  it('disables the Serato row without a Serato library', async () => {
    const restore = withSerato(false)
    try {
      renderPrograms()
      expect(await screen.findByTestId('settings-reach-serato')).toBeDisabled()
    } finally {
      restore()
    }
  })

  it('keeps the Serato row usable while it is on and the library is gone, so it can be switched off', async () => {
    const restore = withSerato(false)
    try {
      const patch = renderPrograms({ syncSerato: true, addToSerato: true })
      await waitFor(() => expect(window.api.dj.available).toBeDefined())
      expect(screen.getByTestId('settings-reach-serato')).toBeEnabled()
      fireEvent.click(screen.getByTestId('settings-reach-serato-off'))
      expect(patch).toHaveBeenCalledWith('syncSerato', false)
      expect(patch).toHaveBeenCalledWith('addToSerato', false)
    } finally {
      restore()
    }
  })
})

describe('DestinationTab VirtualDJ', () => {
  it('gives VirtualDJ its own panel with the folder Surco reads it from', () => {
    renderPrograms()
    fireEvent.click(screen.getByTestId('settings-programs-virtualdj'))
    const panel = screen.getByTestId('settings-program-virtualdj')
    expect(panel).toBeVisible()
    expect(screen.getByTestId('settings-virtualdj-dir')).toHaveTextContent(
      '/Users/dj/Library/Application Support/VirtualDJ',
    )
  })

  it('turns VirtualDJ to add from its panel, so what Surco converts goes into it', async () => {
    const before = window.api
    ;(window as unknown as { api: Partial<Api> }).api = {
      platform: 'darwin',
      dj: djReads({ virtualdj: { available: async () => true } }),
    }
    try {
      const patch = renderPrograms()
      fireEvent.click(screen.getByTestId('settings-programs-virtualdj'))
      await waitFor(() => expect(screen.getByTestId('settings-reach-virtualdj')).toBeEnabled())
      fireEvent.click(screen.getByTestId('settings-reach-virtualdj-add'))
      expect(patch).toHaveBeenCalledWith('syncVirtualdj', true)
      expect(patch).toHaveBeenCalledWith('addToVirtualdj', true)
    } finally {
      ;(window as unknown as { api: Api }).api = before
    }
  })

  it('disables the VirtualDJ row without a VirtualDJ library, unless it is on and needs switching off', async () => {
    const before = window.api
    ;(window as unknown as { api: Partial<Api> }).api = {
      platform: 'darwin',
      dj: djReads({ virtualdj: { available: async () => false } }),
    }
    try {
      renderPrograms()
      expect(await screen.findByTestId('settings-reach-virtualdj')).toBeDisabled()
      cleanup()
      renderPrograms({ syncVirtualdj: true })
      expect(screen.getByTestId('settings-reach-virtualdj')).toBeEnabled()
    } finally {
      ;(window as unknown as { api: Api }).api = before
    }
  })

  it('has a VirtualDJ panel on Windows too, where Surco offers VirtualDJ in beta', () => {
    const api = window as unknown as { api: { platform: string } }
    api.api.platform = 'win32'
    try {
      renderPrograms()
      expect(screen.getByTestId('settings-programs-serato')).toBeInTheDocument()
      fireEvent.click(screen.getByTestId('settings-programs-virtualdj'))
      expect(screen.getByTestId('settings-virtualdj-dir')).toBeInTheDocument()
    } finally {
      api.api.platform = 'darwin'
    }
  })

  it('says no folder is chosen in its own words when the VirtualDJ folder is empty', () => {
    renderPrograms({}, { virtualdjLibraryDir: '' })
    fireEvent.click(screen.getByTestId('settings-programs-virtualdj'))
    expect(screen.getByTestId('settings-virtualdj-dir')).toHaveTextContent(
      i18n.t('settings.virtualdjLibraryDirEmpty'),
    )
  })

  it('asks for another folder through the picker the modal owns', () => {
    const onChangeVirtualdjDir = vi.fn()
    render(
      <ProgramsTab
        synced={synced}
        local={local}
        patch={vi.fn()}
        onOutputDirChange={vi.fn()}
        onChangeEngineDir={vi.fn()}
        onChangeTraktorNmlPath={vi.fn()}
        detectedNmlPath={null}
        onAcceptDetectedNmlPath={vi.fn()}
        rekordboxCollection=""
        onChangeRekordboxDbPath={vi.fn()}
        onChangeVirtualdjDir={onChangeVirtualdjDir}
      />,
    )
    fireEvent.click(screen.getByTestId('settings-programs-virtualdj'))
    fireEvent.click(screen.getByTestId('settings-virtualdj-dir-change'))
    expect(onChangeVirtualdjDir).toHaveBeenCalled()
  })
})

describe('ProgramsTab layout', () => {
  // Moved out of Output, the first program still drew the rule meant for a section that
  // follows another one, so the tab opened on an empty band and a line.
  it('opens every program without a rule above it, since each one shows on its own under the bar', () => {
    renderPrograms()
    for (const section of screen.getAllByTestId('settings-section')) {
      expect(section).toHaveAttribute('data-ruled', 'false')
    }
  })
})

describe('DJ software collection first', () => {
  const comesBefore = (a: Element, b: Element) =>
    Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

  // The update choice sat greyed out at the top with the collection that switches it on
  // below it, so the DJ met a dead control before the thing it was waiting for.
  it('puts the Traktor collection and the one Surco found above the update choice it enables', () => {
    render(
      <ProgramsTab
        synced={synced}
        local={local}
        patch={vi.fn()}
        onOutputDirChange={vi.fn()}
        onChangeEngineDir={vi.fn()}
        onChangeTraktorNmlPath={vi.fn()}
        detectedNmlPath="/Users/dj/Documents/Native Instruments/Traktor 4.5.0/collection.nml"
        onAcceptDetectedNmlPath={vi.fn()}
        rekordboxCollection=""
        onChangeRekordboxDbPath={vi.fn()}
        onChangeVirtualdjDir={vi.fn()}
      />,
    )
    const reach = screen.getByTestId('settings-reach-traktor')
    expect(comesBefore(screen.getByTestId('settings-traktor-nml'), reach)).toBe(true)
    expect(comesBefore(screen.getByTestId('settings-traktor-nml-detected'), reach)).toBe(true)
    expect(screen.getByTestId('settings-program-traktor')).toHaveTextContent(
      i18n.t('settings.syncTraktorIdle'),
    )
  })

  it('puts the rekordbox collection above the update choice it enables', () => {
    renderPrograms()
    expect(
      comesBefore(
        screen.getByTestId('settings-rekordbox-db'),
        screen.getByTestId('settings-reach-rekordbox'),
      ),
    ).toBe(true)
  })

  it('says the collection that enables the Traktor update sits above it, in every language', () => {
    for (const lng of ['en', 'es', 'de', 'fr', 'it', 'ca', 'ja', 'pt-BR']) {
      const idle = i18n.getFixedT(lng)('settings.syncTraktorIdle')
      expect(idle).not.toMatch(/below|abajo|unten|ci-dessous|qui sotto|a sota|下記|abaixo/)
    }
  })
})

describe('DJ software one program at a time', () => {
  const shown = (program: string) => screen.getByTestId(`settings-program-${program}`)

  it('shows only the program picked in the bar, so each one reads as its own', () => {
    renderPrograms()
    expect(shown('traktor')).toBeVisible()
    expect(shown('rekordbox')).not.toBeVisible()
    fireEvent.click(screen.getByTestId('settings-programs-rekordbox'))
    expect(shown('rekordbox')).toBeVisible()
    expect(shown('traktor')).not.toBeVisible()
    expect(shown('engine')).not.toBeVisible()
    expect(shown('serato')).not.toBeVisible()
    expect(shown('virtualdj')).not.toBeVisible()
  })

  it('opens on the first program the DJ already sends conversions to', () => {
    renderPrograms({ syncRekordbox: true })
    expect(shown('rekordbox')).toBeVisible()
    expect(shown('traktor')).not.toBeVisible()
  })

  it('opens the program a search lands on, so the setting found is on screen', () => {
    const { rerender } = render(<div />)
    const props = {
      synced,
      local,
      patch: vi.fn(),
      onOutputDirChange: vi.fn(),
      onChangeEngineDir: vi.fn(),
      onChangeTraktorNmlPath: vi.fn(),
      detectedNmlPath: null,
      onAcceptDetectedNmlPath: vi.fn(),
      rekordboxCollection: '',
      onChangeRekordboxDbPath: vi.fn(),
      onChangeVirtualdjDir: vi.fn(),
    }
    rerender(<ProgramsTab {...props} searchAnchor="seratoSync" />)
    expect(shown('serato')).toBeVisible()
    rerender(<ProgramsTab {...props} searchAnchor="rekordboxDbPath" />)
    expect(shown('rekordbox')).toBeVisible()
    rerender(<ProgramsTab {...props} searchAnchor="engineSync" />)
    expect(shown('engine')).toBeVisible()
  })
})

// Someone tagging album after album empties the list by hand after every run; the choice
// is made once here so the convert footer carries no extra control.
describe('DestinationTab clearing the list after converting', () => {
  // Loose under the destinations, both ran into the explanation of the option above them, as
  // if they were part of it.
  it('stands with the source removal in a section of its own, apart from the destinations', () => {
    renderTab()
    const section = screen.getByTestId('settings-clear-list-after-convert').closest('section')
    expect(section).toHaveAttribute('data-ruled', 'true')
    expect(section).toContainElement(screen.getByTestId('settings-remove-source'))
    expect(section).not.toContainElement(screen.getByTestId('settings-destination-folder'))
  })

  it('is off until asked for and patches the setting when ticked', () => {
    const patch = renderTab()
    const box = screen.getByTestId('settings-clear-list-after-convert')
    expect(box).not.toBeChecked()
    fireEvent.click(box)
    expect(patch).toHaveBeenCalledWith('clearListAfterConvert', true)
  })
})

// Completing cues and closing Engine DJ explain the control, not a missing setup, so
// they follow the explanations switch like the rest of Ajustes.
describe('program explanations with the explanations off', () => {
  it('hides the complete-cues and Engine library explanations', () => {
    renderTab({}, {}, ProgramsTab, false)
    expect(screen.queryByText(i18n.t('settings.completeCuesHint'))).not.toBeInTheDocument()
    expect(screen.queryByText(i18n.t('settings.engineLibraryDirHint'))).not.toBeInTheDocument()
  })

  it('shows them with the explanations on', () => {
    renderTab({}, {}, ProgramsTab, true)
    expect(screen.getByText(i18n.t('settings.completeCuesHint'))).toBeInTheDocument()
    expect(screen.getByText(i18n.t('settings.engineLibraryDirHint'))).toBeInTheDocument()
  })
})

describe('DestinationTab remove source option', () => {
  it('starts unchecked and enabled under the output folder, and stages the choice on click', () => {
    const patch = renderTab()
    const box = screen.getByTestId('settings-remove-source')
    expect(box).not.toBeChecked()
    expect(box).toBeEnabled()
    fireEvent.click(box)
    expect(patch).toHaveBeenCalledWith('removeSourceAfterOutput', true)
  })

  // Hiding it would read as the choice having been discarded; it stays so the DJ sees
  // it is only paused until the output folder is the destination again.
  it.each([
    ['overwrite', { overwriteOriginal: true }],
    ['beside the original', { convertBesideOriginal: true }],
    ['Apple Music', { addToAppleMusic: true }],
  ])('keeps it in the document but disabled under %s', (_name, over) => {
    renderTab(over)
    expect(screen.getByTestId('settings-remove-source')).toBeDisabled()
  })

  // Main removes the source only under the destination settingsDestination reads, so the box
  // has to be enabled under exactly that one: a box that looks off must not act.
  it('is enabled exactly where main reads the output folder from what is stored', () => {
    const flags = [false, true]
    for (const addToAppleMusic of flags)
      for (const overwriteOriginal of flags)
        for (const convertBesideOriginal of flags)
          for (const outputFormat of ['aiff', 'flac'] as const) {
            const over = { addToAppleMusic, overwriteOriginal, convertBesideOriginal, outputFormat }
            renderTab(over)
            expect(screen.getByTestId('settings-remove-source').hasAttribute('disabled')).toBe(
              settingsDestination({ ...synced, ...over }, true) !== 'folder',
            )
            cleanup()
          }
  })

  it('shows a stored choice as checked under another destination without rewriting it', () => {
    const patch = renderTab({ removeSourceAfterOutput: true, overwriteOriginal: true })
    expect(screen.getByTestId('settings-remove-source')).toBeChecked()
    expect(patch).not.toHaveBeenCalled()
  })

  it('promises a move to Backups while backups are kept', () => {
    renderTab()
    expect(screen.getByText(i18n.t('settings.removeSourceAfterOutputHint'))).toBeInTheDocument()
    expect(screen.queryByText(i18n.t('settings.removeSourceAfterOutputNeverHint'))).toBeNull()
  })

  // A retired source takes only the room Backups has free, so with Backups full it goes to the
  // system trash: promising Backups alone would be false.
  it('says the source goes to Backups or the Trash', () => {
    expect(en.settings.removeSourceAfterOutputHint).toBe(
      'Once its copy is checked, it moves to Backups or the Trash.',
    )
    expect(es.settings.removeSourceAfterOutputHint).toBe(
      'Con su copia comprobada, pasa a Copias o a la papelera.',
    )
  })

  // Its neighbours in the list are infinitives, as every Catalan option label is.
  it('labels the option with an infinitive in Catalan', () => {
    expect(ca.settings.removeSourceAfterOutput).toBe("Retirar el fitxer d'origen")
    expect(ca.settings.clearListAfterConvert).toMatch(/^Buidar /)
  })

  it('names the Recycle Bin on Windows', () => {
    const mac = window.api
    ;(window as unknown as { api: Partial<Api> }).api = {
      platform: 'win32',
      dj: djReads({ serato: { available: async () => false } }),
    }
    try {
      renderTab()
      expect(
        screen.getByText(i18n.t('settings.removeSourceAfterOutputHintWin')),
      ).toBeInTheDocument()
      expect(en.settings.removeSourceAfterOutputHintWin).toBe(
        'Once its copy is checked, it moves to Backups or the Recycle Bin.',
      )
    } finally {
      ;(window as unknown as { api: Api }).api = mac
    }
  })

  // With backups off nothing is kept, so promising a backup would be false.
  it('says it is deleted for good when backups are off', () => {
    renderTab({ backupPolicy: 'never' })
    expect(
      screen.getByText(i18n.t('settings.removeSourceAfterOutputNeverHint')),
    ).toBeInTheDocument()
    expect(screen.queryByText(i18n.t('settings.removeSourceAfterOutputHint'))).toBeNull()
  })

  // With Explanations off the box would carry no word that the removal cannot be undone.
  it('still says it is deleted for good with the explanations off', () => {
    renderTab({ backupPolicy: 'never' }, {}, DestinationTab, false)
    expect(
      screen.getByText(i18n.t('settings.removeSourceAfterOutputNeverHint')),
    ).toBeInTheDocument()
  })

  it('hides the backup promise with the explanations off', () => {
    renderTab({}, {}, DestinationTab, false)
    expect(screen.queryByText(i18n.t('settings.removeSourceAfterOutputHint'))).toBeNull()
  })
})
