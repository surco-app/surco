// @vitest-environment jsdom
import { BUNDLED_FLOWS } from '../../../../shared/cueFlows'
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_EDITOR_SECTIONS } from '../../../../shared/editorSections'
import type { SyncedDraft } from '../../lib/settingsDraft'
import '../../i18n'
import { LayoutTab } from './LayoutTab'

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
  render(<LayoutTab synced={{ ...synced, ...over }} patch={patch} />)
  return patch
}

// The editor's sections are the user's to arrange: which start open, and in what
// order they stack below the metadata form. One list in Settings → Editor rules both.
describe('LayoutTab sections', () => {
  // The Cues section opens for a track from a rekordbox, Engine DJ, Traktor or Serato
  // playlist, so a "rekordbox only" note on its row told the user something false.
  it('marks no row as rekordbox only', () => {
    renderTab()
    expect(screen.getByTestId('settings-section-row-cues')).not.toHaveTextContent('rekordbox only')
    expect(screen.queryAllByTestId(/^settings-section-note-/)).toHaveLength(0)
  })

  // What Visible and Open do is told once, by the (i) on each column; the line under the
  // title said it again, and the order is the grips and arrows on every row.
  it('puts no line under the title that the columns already explain', () => {
    renderTab()
    expect(
      screen.queryByText(
        'Choose which sections start open and their order below the metadata form.',
      ),
    ).toBeNull()
  })

  it('lists every section in its configured order', () => {
    renderTab()
    const rows = screen.getAllByTestId(/^settings-section-row-/)
    expect(rows.map((r) => r.dataset.testid)).toEqual([
      'settings-section-row-library',
      'settings-section-row-form',
      'settings-section-row-properties',
      'settings-section-row-quality',
      'settings-section-row-cues',
      'settings-section-row-matching',
      'settings-section-row-trim',
      'settings-section-row-declick',
      'settings-section-row-normalize',
      'settings-section-row-output',
      'settings-section-row-otherTags',
    ])
  })

  it('patches the open flag when a section is toggled', () => {
    const patch = renderTab()
    fireEvent.click(screen.getByTestId('settings-section-open-properties'))
    expect(patch).toHaveBeenCalledWith(
      'editorSections',
      DEFAULT_EDITOR_SECTIONS.map((s) => (s.id === 'properties' ? { ...s, open: true } : s)),
    )
  })

  it('moves a section down one place', () => {
    const patch = renderTab()
    fireEvent.click(screen.getByTestId('settings-section-down-properties'))
    expect(patch).toHaveBeenCalledWith(
      'editorSections',
      [
        'library',
        'form',
        'quality',
        'properties',
        'cues',
        'matching',
        'trim',
        'declick',
        'normalize',
        'output',
        'otherTags',
      ].map((id) => DEFAULT_EDITOR_SECTIONS.find((s) => s.id === id)),
    )
  })

  it('moves a section up one place', () => {
    const patch = renderTab()
    fireEvent.click(screen.getByTestId('settings-section-up-quality'))
    expect(patch).toHaveBeenCalledWith(
      'editorSections',
      [
        'library',
        'form',
        'quality',
        'properties',
        'cues',
        'matching',
        'trim',
        'declick',
        'normalize',
        'output',
        'otherTags',
      ].map((id) => DEFAULT_EDITOR_SECTIONS.find((s) => s.id === id)),
    )
  })

  // Same gesture as Settings → Fields: the grip arms a drag and dropping on another
  // row lands the section there — one homogeneous reorder pattern across the app.
  it('reorders by dragging a row onto another', () => {
    const patch = renderTab()
    const dt = { setData: vi.fn(), effectAllowed: '' }
    fireEvent.mouseDown(screen.getByTestId('settings-section-grip-output'))
    fireEvent.dragStart(screen.getByTestId('settings-section-row-output'), { dataTransfer: dt })
    fireEvent.dragOver(screen.getByTestId('settings-section-row-normalize'), { dataTransfer: dt })
    fireEvent.drop(screen.getByTestId('settings-section-row-normalize'), { dataTransfer: dt })
    expect(patch).toHaveBeenCalledWith(
      'editorSections',
      [
        'library',
        'form',
        'properties',
        'quality',
        'cues',
        'matching',
        'trim',
        'declick',
        'output',
        'normalize',
        'otherTags',
      ].map((id) => DEFAULT_EDITOR_SECTIONS.find((s) => s.id === id)),
    )
  })

  it('offers no grip on the pinned form row', () => {
    renderTab()
    expect(screen.queryByTestId('settings-section-grip-form')).not.toBeInTheDocument()
  })

  // Sections the user never touches (e.g. Properties) can be removed from the editor
  // entirely, not just folded — the eye toggle stages the hidden flag.
  it('patches the hidden flag when the eye is toggled', () => {
    const patch = renderTab()
    fireEvent.click(screen.getByTestId('settings-section-hide-properties'))
    expect(patch).toHaveBeenCalledWith(
      'editorSections',
      DEFAULT_EDITOR_SECTIONS.map((s) => (s.id === 'properties' ? { ...s, hidden: true } : s)),
    )
  })

  it('quiets the open pill while a section is hidden — a fold default means nothing then', () => {
    renderTab({
      editorSections: DEFAULT_EDITOR_SECTIONS.map((s) =>
        s.id === 'properties' ? { ...s, hidden: true } : s,
      ),
    })
    expect(screen.getByTestId('settings-section-open-properties')).toBeDisabled()
  })

  it('offers no hide toggle on the form row — it is the editor itself', () => {
    renderTab()
    expect(screen.queryByTestId('settings-section-hide-form')).not.toBeInTheDocument()
  })

  // The eye's hint must come from the app's styled Tooltip, not the OS-grey native
  // title box that clashes with the theme.
  it('hints the eye with the styled tooltip, not a native title', () => {
    renderTab()
    const eye = screen.getByTestId('settings-section-hide-properties')
    expect(eye).not.toHaveAttribute('title')
    fireEvent.focusIn(eye)
    expect(screen.getByRole('tooltip')).toHaveTextContent('Hide section from the editor')
  })

  // Visible and Open are read as one pair of state columns, so "on" must look the same
  // in both: accent when active, dim when not. The eye used to sit at a fixed muted grey,
  // which left a visible section indistinguishable from a hidden one at a glance — the
  // struck-through name was the only cue.
  it('accents the eye while the section is visible and dims it once hidden', () => {
    renderTab()
    const eye = screen.getByTestId('settings-section-hide-properties')
    // quality starts open, so its pill is the accent-on reference the eye must match.
    const open = screen.getByTestId('settings-section-open-quality')
    expect(open).toHaveAttribute('aria-pressed', 'true')
    expect(eye).toHaveAttribute('aria-pressed', 'false')
  })

  it('dims the eye of a hidden section', () => {
    // Rendered hidden rather than clicked: the row is controlled by the parent, and
    // patch is a spy here, so a click never feeds the new state back in.
    renderTab({
      editorSections: DEFAULT_EDITOR_SECTIONS.map((s) =>
        s.id === 'properties' ? { ...s, hidden: true } : s,
      ),
    })
    const eye = screen.getByTestId('settings-section-hide-properties')
    expect(eye).toHaveAttribute('aria-pressed', 'true')
  })

  // The metadata form is the editor's fixed header: it can't move, and the first
  // movable section can't climb above it — so their arrows must not exist/act.
  it('offers no arrows on the form row and no up arrow past it', () => {
    renderTab()
    expect(screen.queryByTestId('settings-section-up-form')).not.toBeInTheDocument()
    expect(screen.queryByTestId('settings-section-down-form')).not.toBeInTheDocument()
    // Properties is the first reorderable section after the pinned form, so its up arrow
    // is disabled (nothing above it can be moved past the form).
    expect(screen.getByTestId('settings-section-up-properties')).toBeDisabled()
  })

  it('pins the library row like the form, but lets it be hidden', () => {
    renderTab()
    expect(screen.queryByTestId('settings-section-grip-library')).not.toBeInTheDocument()
    expect(screen.queryByTestId('settings-section-up-library')).not.toBeInTheDocument()
    expect(screen.queryByTestId('settings-section-down-library')).not.toBeInTheDocument()
    expect(screen.getByTestId('settings-section-hide-library')).toBeEnabled()
  })

  it('disables the last row’s down arrow', () => {
    renderTab()
    expect(screen.getByTestId('settings-section-down-otherTags')).toBeDisabled()
  })

  // This list is the same kind of table as Settings → Fields: a name, repeating state
  // columns, then the reorder arrows. It read differently only because it was laid out with
  // justify-between, which lets every row place its controls wherever its own content ends.
  it('heads the visible and open columns', () => {
    renderTab()
    const head = screen.getByTestId('sections-columns')
    expect(head).toHaveTextContent(/visible/i)
    expect(head).toHaveTextContent(/open/i)
  })

  it('puts the eye last on each row and its heading last, where Settings > Fields keeps the same eye', () => {
    renderTab()
    const order = Array.from(
      screen.getByTestId('settings-section-row-quality').querySelectorAll('button'),
    ).map((b) => b.dataset.testid)
    expect(order).toEqual([
      'settings-section-open-quality',
      'settings-section-up-quality',
      'settings-section-down-quality',
      'settings-section-hide-quality',
    ])
    const heads = Array.from(screen.getByTestId('sections-columns').children).map(
      (c) => (c as HTMLElement).dataset.testid ?? '',
    )
    expect(heads.indexOf('sections-column-open')).toBeLessThan(heads.length - 1)
    expect(heads.indexOf('sections-column-visible')).toBe(heads.length - 1)
  })

  // The word is in the heading now, so repeating "Open" on every row said nothing — and it
  // was ambiguous besides: a greyed-out "Open" looked the same on a hidden section as on a
  // visible-but-closed one. A mark distinguishes them.
  it('shows no label text on the open toggle', () => {
    renderTab()
    expect(screen.getByTestId('settings-section-open-quality')).toHaveTextContent('')
  })

  it('still names the open toggle for a screen reader', () => {
    renderTab()
    expect(screen.getByTestId('settings-section-open-quality')).toHaveAccessibleName(/open/i)
  })

  // The pinned row carried a "FIXED" label in the arrows' place, which pushed its Open
  // control out of the column every other row uses — the first row, the one that sets how
  // the rest is read. Its lack of arrows already says it cannot move.
  it('lays the pinned row out on the same grid as the rest', () => {
    renderTab()
    const cells = (id: string) => [...screen.getByTestId(id).children]
    const pinned = cells('settings-section-row-form')
    const rest = cells('settings-section-row-quality')
    expect(pinned).toHaveLength(rest.length)
    expect(cells('sections-columns')).toHaveLength(rest.length)
    expect(pinned.indexOf(screen.getByTestId('settings-section-open-form'))).toBe(
      rest.indexOf(screen.getByTestId('settings-section-open-quality')),
    )
  })
})
