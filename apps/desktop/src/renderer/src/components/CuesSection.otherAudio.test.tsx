// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { relocatedGrid } from '../../../shared/analysisShift'
import { type CueFlow, MY_FLOW } from '../../../shared/cueFlows'
import { editableGridOf } from '../../../shared/gridEdit'
import type { GridReviewEntry } from '../../../shared/gridReview'
import { refusalTrackOf } from '../../../shared/proposalRefusals'
import type { ReplacedEntry } from '../../../shared/toReview'
import type { QueuedCues, TrackCues, WaveformResult } from '../../../shared/types'
import '../i18n'
import { reviewedAudioOf } from '../../../shared/gridReview'
import { resetEditorSections } from '../hooks/useEditorSections'
import { waveformOptions } from '../hooks/useWaveform'
import { forgetAutoSavedGrid, keepAutoSavedGrid } from '../lib/autoSavedGrid'
import { keepAutoMark, resetCueSession, unsavedCueTracks } from '../lib/cueSession'
import { SettingsProvider } from '../lib/settingsContext'
import { type ApiOverrides, installApi } from '../test/api'
import { findInNotice, inNotice } from '../test/gridReviewNotice'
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
const TEMPO: GridReviewEntry = {
  collection: '',
  contentId: '103',
  path: '/m/g.wav',
  label: 'Gowan',
  at: 1,
  state: { kind: 'aside', reason: { kind: 'tempo', heardBpm: 138, programBpm: 146.2 } },
}
const OWN_WORDS = new Uint16Array(3000).fill((7 << 13) | (20 << 2))

afterEach(() => {
  cleanup()
  resetEditorSections()
  resetCueSession()
  forgetAutoSavedGrid()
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

function setup(
  read: TrackCues | (() => TrackCues) = READ,
  own: 'read' | 'reading' = 'read',
  flow = 'mine',
  entries: GridReviewEntry[] = [],
  api: ApiOverrides = {},
  queued: QueuedCues | null = null,
) {
  const accept = vi.fn<Api['gridReviews']['accept']>(async () => true)
  const remove = vi.fn<Api['gridReviews']['remove']>(async () => true)
  const replace = vi.fn<Api['gridReviews']['replace']>(async () => true)
  const reviewAudio = vi.fn<Api['gridReviews']['reviewAudio']>(async () => true)
  const save = vi.fn<Api['cues']['save']>(async () => ({ skipped: [] }))
  const waveDetail = vi.fn<Api['cues']['waveDetail']>(async () => OWN_WORDS)
  const surcoGrid = vi.fn<Api['cues']['surcoGrid']>(() =>
    own === 'reading'
      ? new Promise(() => {})
      : Promise.resolve({ bpm: 138, grid: GRID, words: OWN_WORDS }),
  )
  installApi({
    ...api,
    gridReviews: {
      list: async () => ({ entries, accepted: {} }),
      add: async () => true,
      remove,
      accept,
      reviewAudio,
      replace,
      onChanged: () => () => {},
    },
    cues: {
      trackCues: vi.fn<Api['cues']['trackCues']>(async () =>
        typeof read === 'function' ? read() : read,
      ),
      waveDetail,
      surcoGrid,
      save,
      queued: async () => queued,
      liveCues: vi.fn<Api['cues']['liveCues']>(async (ids) =>
        Object.fromEntries(
          ids.map((id) => [id, { cues: READ.cues, fingerprint: READ.fingerprint }]),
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
  return { waveDetail, surcoGrid, accept, remove, replace, reviewAudio, client, save }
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

  // A control that does nothing must look like one: the memory steps had no reason to move.
  it('takes the memory steps out, as they would step through cues of another audio', async () => {
    setup()
    await maximize()
    expect(screen.getByTestId('cues-memory-prev')).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByTestId('cues-memory-next')).toHaveAttribute('aria-disabled', 'true')
  })

  it('offers no clearing nor other ways of saving in the folded editor', async () => {
    setup()
    await ready()
    expect(screen.getByTestId('cues-clear-all')).toBeDisabled()
    expect(screen.getByTestId('cues-save-more')).toBeDisabled()
  })

  // A distance in bars of the program's grid and the program's tempo are of the other audio:
  // the editor shows what it shows on a track with no analysis.
  it('tells no bars to the CALL, folded or full', async () => {
    setup()
    await ready()
    expect(screen.queryByTestId('cue-detail-to-call')).toBeNull()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() =>
      expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'true'),
    )
    expect(screen.queryByTestId('cue-to-call-slot')).toBeNull()
  })

  it("shows no tempo of the program's grid in the grid controls", async () => {
    setup()
    await maximize()
    expect(screen.getByTestId('cues-grid-bpm')).toHaveTextContent('–')
  })

  it('offers no adding of a memory cue in Manual', async () => {
    setup(READ, 'read', 'manual')
    await ready()
    expect(screen.getByTestId('cues-add-call')).toHaveAttribute('aria-disabled', 'true')
  })

  // The pill names the reason and the line asks for the one thing that mends it. It is no
  // judgement the DJ can accept: a Reviewed would take a track still analysed on another audio
  // out of To review.
  it('tells the DJ to analyse the track again in the program, with no entry and no Reviewed', async () => {
    setup()
    await ready()
    const notice = await screen.findByTestId('grid-review-notice')
    expect(screen.getByTestId('section-title-aside')).toContainElement(notice)
    expect(screen.getByTestId('cues-bars-layer')).not.toContainElement(notice)
    expect(screen.getByTestId('grid-review-pill')).toHaveTextContent('other audio')
    expect(inNotice('grid-review-line')).toHaveTextContent('Analyse it again in rekordbox')
    expect(screen.queryByTestId('grid-review-done')).toBeNull()
  })

  // Cuadrar tells «Other audio» by its icon alone, so the pill and the line that mends it stay
  // in both editors.
  it('keeps the pill and the line beside Cuadrar, in both editors', async () => {
    setup()
    await ready()
    await screen.findByTestId('grid-review-notice')
    expect(screen.getByTestId('cues-fit-grid-slot')).toHaveAttribute('data-kind', 'otherAudio')
    expect(screen.getByTestId('grid-review-pill').className).not.toMatch(/:hidden/)
    expect(inNotice('grid-review-line').className).not.toMatch(/:hidden/)
    await maximize()
    await screen.findByTestId('grid-review-notice')
    expect(screen.getByTestId('grid-review-pill').className).not.toMatch(/:hidden/)
    expect(inNotice('grid-review-line').className).not.toMatch(/:hidden/)
  })

  it('tells it in the notices of the full editor too', async () => {
    setup()
    await maximize()
    expect(screen.getByTestId('cues-notices')).toContainElement(
      await screen.findByTestId('grid-review-notice'),
    )
    expect(screen.queryByTestId('grid-review-done')).toBeNull()
  })

  // An entry the batch wrote before the track was told apart still says tempo: what the
  // editor says follows what is true of the track now.
  it('reads an older tempo entry of the track as other audio', async () => {
    setup(READ, 'read', 'mine', [TEMPO])
    await ready()
    await waitFor(() =>
      expect(inNotice('grid-review-line')).toHaveTextContent('Analyse it again in rekordbox'),
    )
    await new Promise((r) => setTimeout(r, 30))
    expect(screen.getAllByTestId('grid-review-notice')).toHaveLength(1)
    expect(screen.getByTestId('grid-review-pill')).toHaveTextContent('other audio')
    expect(screen.queryByTestId('grid-review-done')).toBeNull()
  })

  // The Reviewed of a conversion answers the grid entry too, on any other track. Here the
  // track is still analysed on another audio: it stays in To review.
  it('keeps the grid entry when the DJ marks the conversion reviewed', async () => {
    let listed: ReplacedEntry[] = [
      {
        newPath: '/m/g.wav',
        oldPath: '/m/g.mp3',
        replacedAt: 1,
        shift: { moved: 120 },
        pending: ['rekordbox'],
      },
    ]
    const reviewReplaced = vi.fn<Api['reviewReplaced']>(async () => {
      const [was] = listed
      listed = []
      return was
    })
    const { accept, remove } = setup(READ, 'read', 'mine', [TEMPO], {
      replacedTracks: async () => listed,
      reviewReplaced,
    })
    await ready()
    fireEvent.click(await screen.findByTestId('cues-reviewed'))
    await waitFor(() => expect(reviewReplaced).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 30))
    expect(accept).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
  })

  // The editor holds the read that tells the track apart: the stored entry says so from then on,
  // so the list, the block and To review read the one entry.
  it('rewrites an older entry of the track as other audio', async () => {
    const { replace } = setup(READ, 'read', 'mine', [TEMPO])
    await ready()
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(TEMPO, {
        ...TEMPO,
        state: { kind: 'aside', reason: { kind: 'otherAudio' } },
      }),
    )
  })

  // Analysed again, the track reads as one audio: the entry asked for nothing else, so it goes
  // as the editor reads it, whether or not any grid of it is heard.
  it('takes out the entry for another audio once the lengths agree', async () => {
    const other: GridReviewEntry = {
      ...TEMPO,
      state: { kind: 'aside', reason: { kind: 'otherAudio' } },
    }
    const { replace } = setup({ ...READ, analysisMs: READ_FILE_MS }, 'read', 'mine', [other])
    await ready()
    await waitFor(() => expect(replace).toHaveBeenCalledWith(other, null))
  })

  // Relocated and saved, or analysed again, the analysis spans the file: the entry for a track a
  // few frames off asked for nothing else.
  it('takes out the entry for a track a few frames off its file once the analysis spans it', async () => {
    const shifted: GridReviewEntry = {
      ...TEMPO,
      state: { kind: 'aside', reason: { kind: 'shiftedAudio' } },
    }
    const spans = { ...READ, analysisMs: READ_FILE_MS - 3, format: 'lossless' as const }
    const { replace } = setup(spans, 'read', 'mine', [shifted])
    await ready()
    await waitFor(() => expect(replace).toHaveBeenCalledWith(shifted, null))
  })

  // Revisada in the editor answers the audio, as it does in To review: no grid is taken as it is.
  it('remembers the audio the DJ reviewed a track a few frames off its file on', async () => {
    const shifted: GridReviewEntry = {
      ...TEMPO,
      state: { kind: 'aside', reason: { kind: 'shiftedAudio' } },
    }
    const off = { ...READ, analysisMs: READ_FILE_MS - 132, format: 'lossless' as const }
    const { reviewAudio, accept } = setup(off, 'read', 'mine', [shifted])
    await ready()
    fireEvent.click(await screen.findByTestId('cues-analysis-shift-reviewed'))
    await waitFor(() =>
      expect(reviewAudio).toHaveBeenCalledWith(
        { collection: '', contentId: '103' },
        reviewedAudioOf(off),
      ),
    )
    expect(accept).not.toHaveBeenCalled()
  })

  // Read before Surco had the file's length, the track was not told apart; the read is kept for
  // the session, so the wave Surco draws of it reads the track again.
  it('reads the track again once Surco has drawn its wave, and tells it apart then', async () => {
    let wave = false
    const { client } = setup(() => (wave ? READ : { ...READ, fileMs: undefined }))
    await ready()
    expect(screen.queryByTestId('grid-review-notice')).toBeNull()
    wave = true
    act(() => {
      client.setQueryData(waveformOptions('/m/g.wav', 'urgent').queryKey, {
        durationSec: 411.34,
      } as WaveformResult)
    })
    expect(await screen.findByTestId('grid-review-notice')).toBeInTheDocument()
  })

  // The keys step by the grid's beats and bars, and the grid is of the other audio: stepping
  // by it would land on times that mean nothing in this file. They stay still, as on a track
  // with no beats at all.
  it('moves the playhead by no beat or bar of the program, from the keys or a click', async () => {
    setup()
    await maximize()
    const x = (64_250 / READ_FILE_MS) * 400
    fireEvent.mouseDown(screen.getByTestId('cue-wave'), { button: 0, clientX: x })
    fireEvent.mouseUp(window, { clientX: x })
    const before = screen.getByTestId('cues-position').textContent
    expect(before).toContain('1:04.2')
    const editor = screen.getByTestId('cues-editor')
    editor.focus()
    for (const key of [
      { key: 'ArrowRight' },
      { key: 'ArrowLeft' },
      { key: 'ArrowRight', shiftKey: true },
      { key: 'c' },
    ]) {
      fireEvent.keyDown(editor, key)
      expect(screen.getByTestId('cues-position').textContent).toBe(before)
    }
  })

  // Surco saved a grid inside the analysis of another audio before the track was told apart.
  // Putting it back undoes what Surco wrote, as on several tracks in To review; it is no Reviewed.
  it('offers to put back the grid Surco saved inside the other audio, and puts it back', async () => {
    const adjusted: GridReviewEntry = {
      collection: '',
      contentId: '103',
      path: '/m/g.wav',
      label: 'Gowan',
      at: 1,
      state: {
        kind: 'adjusted',
        beforeMs: 38,
        afterMs: 3,
        zones: 1,
        was: {
          grid: { bpm: 120, anchorMs: 40 },
          cues: READ.cues.map(({ ms, kind, color }) => ({ ms, kind, color })),
          flowId: 'mine',
        },
        left: {
          grid: { bpm: 120, anchorMs: 0 },
          cues: READ.cues.map(({ ms, kind }) => ({ ms, kind })),
        },
      },
    }
    const { save } = setup(READ, 'read', 'mine', [adjusted])
    await ready()
    const back = await findInNotice('grid-review-back')
    expect(screen.getByTestId('grid-review-pill')).toHaveTextContent('other audio')
    expect(screen.queryByTestId('grid-review-done')).toBeNull()
    fireEvent.click(back)
    await waitFor(() => expect(save).toHaveBeenCalled())
    expect(save.mock.calls[0][0][0]).toMatchObject({ contentId: '103', grid: { anchorMs: 40 } })
  })

  // Made before the track was told apart, the draft sits on the timeline of another audio and
  // nothing of it was written: it goes the moment the track is told, and the track is no longer
  // unsaved. The notice already says what is wrong with the track.
  it('forgets a draft made before the track was told apart, leaving it saved', async () => {
    let told = false
    const { client } = setup(() => (told ? READ : { ...READ, fileMs: undefined }))
    await maximize()
    fireEvent.click(screen.getByTestId('cues-pad-B'))
    await waitFor(() => expect([...unsavedCueTracks()]).toEqual(['103']))
    told = true
    act(() => {
      client.setQueryData(waveformOptions('/m/g.wav', 'urgent').queryKey, {
        durationSec: 411.34,
      } as WaveformResult)
    })
    expect(await screen.findByTestId('grid-review-notice')).toBeInTheDocument()
    await waitFor(() => expect([...unsavedCueTracks()]).toEqual([]))
    expect(screen.queryByTestId('cues-unsaved')).toBeNull()
  })

  // Auto saved a grid, and the track turned out to be analysed on another audio: taking that
  // save back restores what the program held, so the undo stays offered and goes through.
  it('takes back the grid Auto saved, from the undo button', async () => {
    keepAutoSavedGrid({
      contentId: '103',
      path: '/m/g.wav',
      label: 'Gowan',
      grid: { bpm: 120, anchorMs: 40 },
      cues: READ.cues.map(({ ms, kind, color }) => ({ ms, kind, color })),
      flowId: 'mine',
      left: {
        grid: { bpm: 120, anchorMs: 0 },
        cues: READ.cues.map(({ ms, kind }) => ({ ms, kind })),
      },
    })
    const { save } = setup()
    await ready()
    const undo = screen.getByTestId('cues-step-back')
    expect(undo).toBeEnabled()
    fireEvent.click(undo)
    await waitFor(() => expect(save).toHaveBeenCalled())
    expect(save.mock.calls[0][0][0]).toMatchObject({ contentId: '103', grid: { anchorMs: 40 } })
  })
})

// Main can tell the audio apart before the editor does (the header read lands there first): a
// save it refuses wrote nothing, so the editor must not act as if the track were saved.
describe('the editor when main refuses a save on another audio', () => {
  it('keeps the entry and the track unanswered, and reads it again so the notice takes over', async () => {
    let told = false
    const { save, remove } = setup(
      () => (told ? READ : { ...READ, fileMs: undefined }),
      'read',
      'mine',
      [TEMPO],
    )
    save.mockImplementation(async () => {
      told = true
      return { skipped: ['103'] }
    })
    await maximize()
    await waitFor(() => expect(screen.getByTestId('cues-auto-mark')).toBeEnabled())
    await new Promise((r) => setTimeout(r, 20))
    fireEvent.click(screen.getByTestId('cues-pad-B'))
    await waitFor(() => expect([...unsavedCueTracks()]).toEqual(['103']))
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(save).toHaveBeenCalled())
    await waitFor(() =>
      expect(inNotice('grid-review-line')).toHaveTextContent('Analyse it again in rekordbox'),
    )
    expect(remove).not.toHaveBeenCalled()
    expect(screen.queryByTestId('cues-save-failed')).toBeNull()
  })
})

// Surco draws the file's wave as the editor opens, and with it learns the length that tells
// the program's analysis apart: until it lands, Auto, Accept and Save wait in the state they
// show while reading a track, rather than write cues that may be on another audio.
describe('the editor while Surco reads the length of the file', () => {
  const UNPROVEN: TrackCues = { ...READ, fileMs: undefined }
  const reading = (client: QueryClient) =>
    act(() => {
      void client.prefetchQuery(waveformOptions('/m/g.wav', 'urgent'))
    })
  const waveNever: ApiOverrides = { waveform: () => new Promise(() => {}) }

  it('holds Auto mark as reading the track, proposing nothing', async () => {
    const { client } = setup(UNPROVEN, 'read', 'mine', [], waveNever)
    await ready()
    reading(client)
    const auto = await screen.findByTestId('cues-auto-mark')
    await waitFor(() => expect(auto).toHaveAttribute('aria-busy', 'true'))
    expect(auto).toBeDisabled()
    expect(screen.getByTestId('cues-auto-glyph')).toHaveClass('auto-working')
    fireEvent.click(auto)
    expect(screen.queryByTestId('cues-auto-review')).toBeNull()
  })

  it('holds Accept as busy, placing nothing', async () => {
    keepAutoMark('103', {
      kind: 'proposed',
      proposals: [{ ms: 128_000, sure: true, quietBars: 8 }],
    })
    const { client } = setup(UNPROVEN, 'read', 'mine', [], waveNever)
    await maximize()
    reading(client)
    const accept = await screen.findByTestId('cues-auto-accept')
    await waitFor(() => expect(accept).toHaveAttribute('aria-busy', 'true'))
    fireEvent.click(accept)
    expect([...unsavedCueTracks()]).toEqual([])
  })

  it('holds Save, writing nothing from the button or the keys', async () => {
    const { client, save } = setup(UNPROVEN, 'read', 'mine', [], waveNever)
    await maximize()
    reading(client)
    fireEvent.click(screen.getByTestId('cues-pad-B'))
    await waitFor(() => expect(screen.getByTestId('cues-save')).toBeDisabled())
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 's', metaKey: true })
    await new Promise((r) => setTimeout(r, 20))
    expect(save).not.toHaveBeenCalled()
  })

  // The wave gives the length, and the track is read again with it: the seconds between are
  // still not known, and a press then would write before the read tells the audio apart.
  it('holds Auto mark from the wave landing until the track is read again', async () => {
    let wave = false
    const { client } = setup((() => (wave ? new Promise(() => {}) : UNPROVEN)) as () => TrackCues)
    await ready()
    expect(await screen.findByTestId('cues-auto-mark')).not.toHaveAttribute('aria-busy')
    wave = true
    act(() => {
      client.setQueryData(waveformOptions('/m/g.wav', 'urgent').queryKey, {
        durationSec: 411.34,
      } as WaveformResult)
    })
    await waitFor(() =>
      expect(screen.getByTestId('cues-auto-mark')).toHaveAttribute('aria-busy', 'true'),
    )
  })

  // A wave Surco is not reading would hold the buttons for good: with no read under way the
  // editor works as it always did.
  it('holds nothing when Surco is not reading the file', async () => {
    setup(UNPROVEN)
    await ready()
    const auto = await screen.findByTestId('cues-auto-mark')
    await waitFor(() => expect(auto).toBeEnabled())
    expect(auto).not.toHaveAttribute('aria-busy')
  })
})

// Relocated onto the file that plays, the track can take suggestions, though the editor shows the
// file's length. A ✕ is looked up by the length the program read, as a batch and a save find it.
describe('a suggestion removed on a track relocated off another audio', () => {
  it('is remembered by the length the program read, not the length of the file', async () => {
    const pieces = [{ fromMs: 0, shiftMs: -75 }]
    const relocated: QueuedCues = {
      wanted: READ.cues.map(({ id, ms, kind, color }) => ({ id, ms, kind, color })),
      fingerprint: 'f0',
      grid: relocatedGrid(editableGridOf(GRID) ?? { bpm: 0, anchorMs: 0 }, pieces),
      gridFingerprint: 'g0',
      relocated: pieces,
    }
    keepAutoMark('103', {
      kind: 'proposed',
      proposals: [{ ms: 128_000, sure: true, quietBars: 8 }],
    })
    const refuseProposal = vi.fn<Api['refuseProposal']>(async () => {})
    setup(READ, 'read', 'mine', [], { refuseProposal }, relocated)
    await maximize()
    fireEvent.mouseDown(screen.getByTestId('cue-wave'), { button: 0, clientX: 128 })
    fireEvent.mouseUp(window, { clientX: 128 })
    fireEvent.click(await screen.findByTestId('cue-proposal-drop-128000'))
    expect(refuseProposal).toHaveBeenCalledWith({
      track: refusalTrackOf('103', READ.durationMs),
      ms: 128_000,
    })
  })
})
