// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { type CueFlow, MY_FLOW } from '../../../shared/cueFlows'
import type { TrackCues } from '../../../shared/types'
import '../i18n'
import { resetEditorSections } from '../hooks/useEditorSections'
import { resetCueSession, unsavedCueTracks } from '../lib/cueSession'
import { SettingsProvider } from '../lib/settingsContext'
import { installApi } from '../test/api'
import { CuesSection } from './CuesSection'

const KEPT: CueFlow[] = [MY_FLOW]
const GRID = Array.from({ length: 800 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 }))
// The program's analysis is of a master 6 % shorter than the file that plays.
const READ: TrackCues = {
  contentId: '103',
  analysed: true,
  grid: GRID,
  strong: [],
  phrases: [],
  sections: [
    { ms: 0, label: 'Intro', kind: 'intro' },
    { ms: 32000, label: 'Chorus', kind: 'chorus' },
  ],
  cues: [
    { id: 'c1', ms: 32000, kind: 1, color: 0 },
    { id: 'm1', ms: 64000, kind: 0, color: 0 },
  ],
  wave: Array.from({ length: 400 }, () => ({ h: 0.5, rgb: null })),
  durationMs: 389_170,
  analysisMs: 389_170,
  fileMs: 411_340,
  fingerprint: 'f0',
  gridFingerprint: 'g0',
}
const READ_FILE_MS = 411_340
const OWN_WORDS = new Uint16Array(3000).fill((7 << 13) | (20 << 2))

afterEach(() => {
  cleanup()
  resetEditorSections()
  resetCueSession()
  vi.unstubAllGlobals()
})

beforeEach(() => {
  vi.stubGlobal(
    'Audio',
    class {
      onloadedmetadata: (() => void) | null = null
      onended: (() => void) | null = null
      currentTime = 0
      play = vi.fn<() => Promise<void>>(async () => {})
      pause = vi.fn<() => void>()
      load = vi.fn<() => void>()
      removeAttribute = vi.fn<(name: string) => void>()
    },
  )
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    width: 400,
    height: 100,
    right: 400,
    bottom: 100,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  })
})

function setup(read: TrackCues = READ, own: 'read' | 'reading' = 'read', flow = 'mine') {
  const waveDetail = vi.fn<Api['cues']['waveDetail']>(async () => OWN_WORDS)
  const surcoGrid = vi.fn<Api['cues']['surcoGrid']>(() =>
    own === 'reading'
      ? new Promise(() => {})
      : Promise.resolve({ bpm: 138, grid: GRID, words: OWN_WORDS }),
  )
  installApi({
    cues: {
      trackCues: vi.fn<Api['cues']['trackCues']>(async () => read),
      waveDetail,
      surcoGrid,
      liveCues: vi.fn<Api['cues']['liveCues']>(async (ids) =>
        Object.fromEntries(
          ids.map((id) => [id, { cues: read.cues, fingerprint: read.fingerprint }]),
        ),
      ),
    },
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <SettingsProvider settings={{ cueFlows: KEPT, activeCueFlow: flow }}>
        <CuesSection
          cue={{ contentId: '103', path: '/m/g.wav', label: 'Gowan' }}
          open
          onToggle={vi.fn()}
        />
      </SettingsProvider>
    </QueryClientProvider>,
  )
  return { waveDetail, surcoGrid }
}

const ready = () => waitFor(() => expect(screen.getByTestId('cue-detail')).toBeInTheDocument())
const maximize = async () => {
  await ready()
  fireEvent.click(screen.getByTestId('section-maximize'))
  await waitFor(() =>
    expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'true'),
  )
}

// The program's wave, phrases and grid are of another master: drawn over the file that plays
// they disagree with what the DJ hears. Surco's own reading of the file is what is drawn.
describe('the editor on a track whose program analysed another audio', () => {
  it("draws Surco's own overview of the file, never the program's wave", async () => {
    const { waveDetail, surcoGrid } = setup()
    await ready()
    await waitFor(() => expect(surcoGrid).toHaveBeenCalledWith('103'))
    expect(await screen.findByTestId('cue-wave-canvas')).toBeInTheDocument()
    expect(screen.queryByTestId('cue-wave-bars')).toBeNull()
    expect(waveDetail).not.toHaveBeenCalled()
  })

  it("draws nothing of the program's wave while Surco is still reading the file", async () => {
    setup(READ, 'reading')
    await ready()
    expect(screen.queryByTestId('cue-wave-bars')).toBeNull()
    expect(screen.queryByTestId('cue-wave-canvas')).toBeNull()
  })

  it('draws no grid lines and no grid strip, as a grid that cannot be saved is noise', async () => {
    setup()
    await maximize()
    expect(screen.queryAllByTestId('cue-wave-tick')).toEqual([])
    expect(screen.queryAllByTestId('cue-detail-beat')).toEqual([])
    expect(screen.queryAllByTestId('cue-detail-bar')).toEqual([])
    expect(screen.queryByTestId('cue-wave-not-analysed')).toBeNull()
    expect(screen.queryByTestId('cues-grid-windows')).toBeNull()
  })

  it("leaves the phrase band empty, its row held, as the phrases are the other audio's", async () => {
    setup()
    await maximize()
    expect(screen.getByTestId('cue-phrases-row')).toBeInTheDocument()
    expect(screen.queryAllByTestId('cue-phrase')).toEqual([])
  })

  it('tells the length of the file that plays, not of the audio analysed', async () => {
    setup()
    await maximize()
    expect(screen.getByTestId('cues-duration')).toHaveTextContent('6:51')
  })

  it('shows no provisional mark, as there is no grid of Surco either', async () => {
    setup()
    await maximize()
    expect(screen.queryByTestId('cues-provisional')).toBeNull()
  })

  it("draws none of the program's cues on the waves, as they are not positions on this audio", async () => {
    setup()
    await maximize()
    expect(screen.getByTestId('cues-pad-A')).toHaveAttribute('data-set', 'true')
    expect(screen.queryByTestId('cue-wave-hot-A')).toBeNull()
    expect(screen.queryByTestId('cue-detail-hot-A')).toBeNull()
  })

  it('keeps the pads still, telling why, so a press neither jumps to nor edits a cue', async () => {
    setup()
    await maximize()
    const before = screen.getByTestId('cues-position').textContent
    const pad = screen.getByTestId('cues-pad-A')
    fireEvent.click(pad)
    expect(pad).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByTestId('cues-position').textContent).toBe(before)
    fireEvent.click(screen.getByTestId('cues-pad-B'))
    expect(screen.getByTestId('cues-pad-B')).toHaveAttribute('data-set', 'false')
    fireEvent.contextMenu(pad)
    expect(screen.queryByTestId('cues-pad-colours')).toBeNull()
    fireEvent.mouseEnter(pad)
    expect(screen.queryByTestId('cues-pad-A-delete')).toBeNull()
    fireEvent.click(screen.getByTestId('cues-memory-next'))
    expect(screen.getByTestId('cues-position').textContent).toBe(before)
    expect(pad).toHaveAttribute('aria-disabled', 'true')
    fireEvent.focusIn(pad)
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'rekordbox analysed other audio. Analyse it again there.',
    )
  })

  it('places no cue from the keys, the memory button or a right-click on the wave', async () => {
    setup()
    await maximize()
    const editor = screen.getByTestId('cues-editor')
    editor.focus()
    fireEvent.keyDown(editor, { key: '2' })
    fireEvent.keyDown(editor, { key: 'm' })
    fireEvent.click(screen.getByTestId('cues-memory'))
    expect(screen.getByTestId('cues-memory')).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByTestId('cues-pad-B')).toHaveAttribute('data-set', 'false')
    expect(screen.queryAllByTestId(/^cue-detail-call-/)).toEqual([])
    fireEvent.contextMenu(screen.getByTestId('cue-detail'), { clientX: 203, clientY: 40 })
    expect(screen.queryByTestId('cues-menu-add-hot')).toBeNull()
    expect([...unsavedCueTracks()]).toEqual([])
  })

  it('offers no clearing of the cues it keeps, nor removing the memory cue under the playhead', async () => {
    setup()
    await maximize()
    const x = (64000 / READ_FILE_MS) * 400
    fireEvent.mouseDown(screen.getByTestId('cue-wave'), { button: 0, clientX: x })
    fireEvent.mouseUp(window, { clientX: x })
    expect(screen.getByTestId('cues-position')).toHaveTextContent('1:04')
    expect(screen.getByTestId('cues-clear-all')).toBeDisabled()
    expect(screen.getByTestId('cues-memory-remove')).toHaveAttribute('aria-disabled', 'true')
  })

  it('offers no adding of a memory cue in Manual', async () => {
    setup(READ, 'read', 'manual')
    await ready()
    expect(screen.getByTestId('cues-add-call')).toHaveAttribute('aria-disabled', 'true')
  })
})
