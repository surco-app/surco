// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { type OtherAudioShift, relocatedGrid } from '../../../shared/analysisShift'
import { startDraft } from '../../../shared/cueDraft'
import { type CueFlow, MY_FLOW } from '../../../shared/cueFlows'
import { editableGridOf } from '../../../shared/gridEdit'
import {
  type GridRef,
  type GridReviewEntry,
  type GridReviews,
  gridReviewKey,
} from '../../../shared/gridReview'
import type { ReplacedEntry } from '../../../shared/toReview'
import type { QueuedCues, TrackCues } from '../../../shared/types'
import '../i18n'
import { reviewedAudioOf } from '../../../shared/gridReview'
import { resetEditorSections } from '../hooks/useEditorSections'
import { forgetAutoSavedGrid } from '../lib/autoSavedGrid'
import { cueDraftKey, keepDraft, resetCueSession } from '../lib/cueSession'
import { SettingsProvider } from '../lib/settingsContext'
import { installApi } from '../test/api'
import { findInNotice } from '../test/gridReviewNotice'
import { CuesSection } from './CuesSection'

const KEPT: CueFlow[] = [MY_FLOW]
const GRID = Array.from({ length: 800 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 }))
// Music After Death: the file was edited after rekordbox analysed it, 132 ms longer, with a
// longer pause before the Chorus. Far too close to be another audio, far off for an AIFF.
const READ: TrackCues = {
  contentId: '103',
  analysed: true,
  grid: GRID,
  strong: [],
  phrases: [],
  sections: [{ ms: 0, label: 'Intro', kind: 'intro' }],
  cues: [
    { id: 'c1', ms: 32000, kind: 1, color: 0 },
    { id: 'm1', ms: 64000, kind: 0, color: 0 },
  ],
  wave: Array.from({ length: 400 }, () => ({ h: 0.5, rgb: null })),
  durationMs: 389_170,
  analysisMs: 389_170,
  fileMs: 389_302,
  format: 'lossless',
  fingerprint: 'f0',
  gridFingerprint: 'g0',
}
const PIECES = [
  { fromMs: 0, shiftMs: -75.4 },
  { fromMs: 159_400, shiftMs: 69.6 },
]
const SURE: OtherAudioShift = { pieces: PIECES, sure: true }
const UNSURE: OtherAudioShift = { pieces: PIECES, sure: false }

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

function setup({
  read = READ,
  measure = SURE,
  queued = null,
  entries = [],
  audioReviewed,
  replaced = [],
}: {
  read?: TrackCues
  measure?: OtherAudioShift | null | Promise<OtherAudioShift | null> | (() => Promise<never>)
  queued?: QueuedCues | null
  entries?: GridReviewEntry[]
  audioReviewed?: Record<string, string>
  replaced?: ReplacedEntry[]
} = {}) {
  let reviews: GridReviews = { entries, accepted: {}, ...(audioReviewed ? { audioReviewed } : {}) }
  const changed = new Set<() => void>()
  const answer = async (ref: GridRef, audio: string): Promise<boolean> => {
    reviews = {
      ...reviews,
      entries: reviews.entries.filter((e) => e.contentId !== ref.contentId),
      audioReviewed: { ...reviews.audioReviewed, [gridReviewKey(ref)]: audio },
    }
    for (const listener of changed) listener()
    return true
  }
  const reviewAudio = vi.fn<Api['gridReviews']['reviewAudio']>(answer)
  const answerRelocated = vi.fn<Api['cues']['answerRelocated']>(answer)
  const accept = vi.fn<Api['gridReviews']['accept']>(async () => true)
  let queuedNow = queued
  // rekordbox is open: what is saved waits in its queue, and the track reads as saved.
  const save = vi.fn<Api['cues']['save']>(async (reqs) => {
    const req = reqs.find((r) => r.contentId === '103')
    if (!req) return { skipped: [] }
    queuedNow = {
      wanted: req.wanted,
      fingerprint: req.fingerprint,
      ...(req.grid ? { grid: req.grid, gridFingerprint: req.gridFingerprint } : {}),
      ...(req.relocated ? { relocated: req.relocated } : {}),
    }
    return { skipped: [] }
  })
  const analysisShift = vi.fn<Api['cues']['analysisShift']>(async () =>
    typeof measure === 'function' ? measure() : measure,
  )
  installApi({
    replacedTracks: async () => replaced,
    reviewReplaced: async () => replaced[0] ?? null,
    gridReviews: {
      list: async () => reviews,
      add: async () => true,
      remove: async () => true,
      accept,
      reviewAudio,
      replace: async () => true,
      onChanged: (listener) => {
        changed.add(listener)
        return () => changed.delete(listener)
      },
    },
    cues: {
      trackCues: vi.fn<Api['cues']['trackCues']>(async () => read),
      queued: async () => queuedNow,
      analysisShift,
      answerRelocated,
      save,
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
      <SettingsProvider settings={{ cueFlows: KEPT, activeCueFlow: 'mine' }}>
        <CuesSection
          cue={{ contentId: '103', path: '/m/g.aiff', label: 'Music After Death' }}
          open
          onToggle={vi.fn()}
        />
      </SettingsProvider>
    </QueryClientProvider>,
  )
  const leaveQueue = () => {
    queuedNow = null
  }
  return { analysisShift, reviewAudio, answerRelocated, accept, save, client, leaveQueue }
}

const ready = () => waitFor(() => expect(screen.getByTestId('cue-detail')).toBeInTheDocument())
const maximize = async () => {
  await ready()
  fireEvent.click(screen.getByTestId('section-maximize'))
  await waitFor(() =>
    expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'true'),
  )
}
const notice = () => screen.findByTestId('cues-analysis-shift-notice')
const stateIs = (state: string) =>
  waitFor(() =>
    expect(screen.getByTestId('cues-analysis-shift-notice')).toHaveAttribute('data-state', state),
  )

// rekordbox's analysis sits a few frames off the file the DJ edited since: the cues and the grid
// are off the music by the measured amount, piece by piece. The editor says by how much and
// moves them onto today's audio in one click the DJ can take back.
describe('the editor on a track whose analysis sits a few frames off its file', () => {
  it('measures the track as it opens and tells by how much each piece moved', async () => {
    const { analysisShift } = setup()
    await maximize()
    await stateIs('measured')
    expect(analysisShift).toHaveBeenCalledWith('103')
    expect(screen.getByTestId('cues-notices')).toContainElement(await notice())
    expect(screen.getByTestId('cues-analysis-shift-figure')).toHaveTextContent(
      '−75 ms · +70 ms from 2:39',
    )
    expect(await notice()).toHaveAccessibleName(
      '−75 ms · +70 ms from 2:39 · rekordbox analysed other audio',
    )
    fireEvent.focusIn(await notice())
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      '−75 ms · +70 ms from 2:39 · rekordbox analysed other audio',
    )
    expect(screen.getByTestId('cues-analysis-shift-relocate')).toHaveTextContent('Relocate')
  })

  it('tells it in the folded editor too', async () => {
    setup()
    await ready()
    await stateIs('measured')
    expect(screen.getByTestId('cues-bars-layer')).toContainElement(await notice())
  })

  // The folded editor has no room for the figure, the sentence and Relocate on one line: the
  // sentence was cut there, so it is left to the notice's name and the colour.
  it('leaves the sentence to the full editor once the figure is in', async () => {
    setup()
    await ready()
    await stateIs('measured')
    expect(screen.queryByTestId('cues-analysis-shift-line')).toBeNull()
    expect(await notice()).toHaveAccessibleName(
      '−75 ms · +70 ms from 2:39 · rekordbox analysed other audio',
    )
    fireEvent.click(screen.getByTestId('section-maximize'))
    expect(await screen.findByTestId('cues-analysis-shift-line')).toHaveTextContent(
      'rekordbox analysed other audio',
    )
  })

  // The DJ edits and saves by ear on such a track: the analysis is of this recording, so what
  // the editor shows is close enough to mark on, unlike a track analysed on another audio.
  it('keeps the cues on the wave and the pads editable', async () => {
    setup()
    await maximize()
    await stateIs('measured')
    expect(screen.getByTestId('cue-wave-hot-A')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('cues-pad-B'))
    expect(screen.getByTestId('cues-pad-B')).toHaveAttribute('data-set', 'true')
    expect(screen.queryByTestId('grid-review-notice')).toBeNull()
  })

  // While the measure is on its way the row keeps the notice's room, so nothing below moves when
  // it lands.
  it('holds the room of the notice while the measure is on its way', async () => {
    setup({ measure: new Promise(() => {}) })
    await ready()
    await stateIs('measuring')
    expect(screen.queryByTestId('cues-analysis-shift-relocate')).toBeNull()
    expect(screen.queryByTestId('cues-analysis-shift-reviewed')).toBeNull()
  })

  // Relocate starts from the grid rekordbox holds, not from the draft's: a grid Auto or the DJ
  // already moved onto today's audio would be moved twice.
  it("relocates cues and the grid rekordbox holds onto today's audio and saves them so", async () => {
    const queued: QueuedCues = {
      wanted: READ.cues.map(({ id, ms, kind, color }) => ({ id, ms, kind, color })),
      fingerprint: 'f0',
      grid: { bpm: 120, anchorMs: 5 },
      gridFingerprint: 'g0',
    }
    const { save } = setup({ queued })
    await maximize()
    await stateIs('measured')
    fireEvent.click(screen.getByTestId('cues-analysis-shift-relocate'))
    await stateIs('relocated')
    expect(await notice()).toHaveTextContent("Relocated onto today's audio")
    expect(screen.queryByTestId('cues-analysis-shift-relocate')).toBeNull()
    expect(screen.queryByTestId('cues-analysis-shift-reviewed')).toBeNull()
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(save).toHaveBeenCalled())
    const req = save.mock.calls[0][0][0]
    expect(req.relocated).toEqual(PIECES)
    expect(req.grid).toEqual(relocatedGrid(editableGridOf(GRID) ?? { bpm: 0, anchorMs: 0 }, PIECES))
    expect(req.wanted).toContainEqual(expect.objectContaining({ ms: 32000 - 75.4 }))
  })

  // Relocating is the DJ's next move on that notice: green, it went on saying a press from before
  // had failed.
  it('stops saying a Reviewed failed once the track is relocated', async () => {
    const shifted: GridReviewEntry = {
      collection: '',
      contentId: '103',
      path: '/m/g.aiff',
      label: 'Music After Death',
      at: 1,
      state: { kind: 'aside', reason: { kind: 'shiftedAudio' } },
    }
    const converted: ReplacedEntry = {
      newPath: '/m/g.aiff',
      oldPath: '/m/g.mp3',
      replacedAt: 1,
      shift: { moved: 12 },
      pending: ['rekordbox'],
    }
    const { reviewAudio } = setup({ entries: [shifted], replaced: [converted] })
    reviewAudio.mockResolvedValue(false)
    await maximize()
    await stateIs('measured')
    fireEvent.click(await screen.findByTestId('cues-reviewed'))
    await waitFor(async () =>
      expect(await notice()).toHaveTextContent("Couldn't mark it as reviewed"),
    )
    fireEvent.click(screen.getByTestId('cues-analysis-shift-relocate'))
    await stateIs('relocated')
    expect(await notice()).toHaveTextContent("Relocated onto today's audio")
  })

  it('takes the relocation back with ⌘Z, offering it again', async () => {
    setup()
    await maximize()
    await stateIs('measured')
    fireEvent.click(screen.getByTestId('cues-analysis-shift-relocate'))
    await stateIs('relocated')
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'z', metaKey: true })
    await stateIs('measured')
    expect(screen.getByTestId('cues-analysis-shift-relocate')).toBeInTheDocument()
  })

  // Until the save writes today's wave the lengths still disagree: once the save leaves the
  // queue the draft is no longer marked relocated, and offering Relocate again would move the
  // cues a second time. The program taking the save answers the track on this audio.
  it('takes a saved relocation as the answer for this file and analysis, never offering it again', async () => {
    const { answerRelocated, client, leaveQueue } = setup()
    await maximize()
    await stateIs('measured')
    fireEvent.click(screen.getByTestId('cues-analysis-shift-relocate'))
    await stateIs('relocated')
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() =>
      expect(answerRelocated).toHaveBeenCalledWith(
        { collection: '', contentId: '103' },
        reviewedAudioOf(READ),
      ),
    )
    leaveQueue()
    await act(() => client.invalidateQueries())
    await new Promise((r) => setTimeout(r, 30))
    expect(screen.queryByTestId('cues-analysis-shift-relocate')).toBeNull()
    expect(screen.queryByTestId('cues-analysis-shift-notice')).toBeNull()
  })

  it('takes a relocation saved with every other track as the answer too', async () => {
    keepDraft(
      'engine:7',
      cueDraftKey('engine:7', 'f0', null),
      startDraft([{ ms: 1000, kind: 1, color: 22 }], MY_FLOW.id),
      {
        path: '/m/b.wav',
        label: 'b',
        fingerprint: 'f0',
      },
    )
    const { answerRelocated } = setup()
    await maximize()
    await stateIs('measured')
    fireEvent.click(screen.getByTestId('cues-analysis-shift-relocate'))
    await stateIs('relocated')
    fireEvent.click(screen.getByTestId('cues-save-more'))
    fireEvent.click(await screen.findByTestId('cues-save-all'))
    await waitFor(() =>
      expect(answerRelocated).toHaveBeenCalledWith(
        { collection: '', contentId: '103' },
        reviewedAudioOf(READ),
      ),
    )
  })

  it("answers nothing for a save that moved nothing onto today's audio", async () => {
    const { reviewAudio, answerRelocated, save } = setup()
    await maximize()
    await stateIs('measured')
    fireEvent.click(screen.getByTestId('cues-pad-B'))
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(save).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 30))
    expect(reviewAudio).not.toHaveBeenCalled()
    expect(answerRelocated).not.toHaveBeenCalled()
  })

  // A grid of one beat has nothing to relocate from: the button would do nothing.
  it('offers no Relocate on a grid it cannot relocate', async () => {
    setup({ read: { ...READ, grid: [{ ms: 0, beat: 1 }] } })
    await maximize()
    await stateIs('unsure')
    expect(screen.queryByTestId('cues-analysis-shift-relocate')).toBeNull()
  })

  it('logs a measure that failed, once', async () => {
    const logError = vi.fn<Api['logError']>()
    setup({ measure: () => Promise.reject(new Error('decode failed')) })
    window.api.logError = logError
    await maximize()
    await stateIs('unsure')
    await new Promise((r) => setTimeout(r, 30))
    expect(logError).toHaveBeenCalledOnce()
    expect(String(logError.mock.calls[0][0])).toContain('decode failed')
  })

  // A save waiting in rekordbox's queue was relocated already: offering it again would move it
  // twice.
  it('shows a relocated queued save as relocated, never offering it again', async () => {
    setup({
      queued: {
        wanted: READ.cues.map(({ id, ms, kind, color }) => ({ id, ms, kind, color })),
        fingerprint: 'f0',
        grid: relocatedGrid(editableGridOf(GRID) ?? { bpm: 0, anchorMs: 0 }, PIECES),
        gridFingerprint: 'g0',
        relocated: PIECES,
      },
    })
    await maximize()
    await stateIs('relocated')
    expect(screen.queryByTestId('cues-analysis-shift-relocate')).toBeNull()
  })

  // Surco moves nothing on a measure it cannot vouch for: the DJ checks by ear and answers it.
  it('offers only Reviewed when the measure is not sure', async () => {
    setup({ measure: UNSURE })
    await maximize()
    await stateIs('unsure')
    expect(screen.queryByTestId('cues-analysis-shift-relocate')).toBeNull()
    expect(screen.queryByTestId('cues-analysis-shift-figure')).toBeNull()
    expect(await notice()).toHaveTextContent('rekordbox analysed other audio')
  })

  // Its save writes today's wave under the moved cues; a file Surco cannot draw a wave for
  // would have it refused, so the DJ answers it by ear.
  it("offers only Reviewed when today's wave of the file cannot be drawn", async () => {
    setup({ measure: { ...SURE, relocatable: false } })
    await maximize()
    await stateIs('unsure')
    expect(screen.queryByTestId('cues-analysis-shift-relocate')).toBeNull()
  })

  it('reads a track it could not measure as not sure', async () => {
    setup({ measure: null })
    await maximize()
    await stateIs('unsure')
    expect(screen.queryByTestId('cues-analysis-shift-relocate')).toBeNull()
  })

  // Reviewed answers this file and this analysis, as in To review: the notice goes, and comes
  // back only if either changes.
  it('remembers the audio the DJ reviewed and takes the notice away', async () => {
    const shifted: GridReviewEntry = {
      collection: '',
      contentId: '103',
      path: '/m/g.aiff',
      label: 'Music After Death',
      at: 1,
      state: { kind: 'aside', reason: { kind: 'shiftedAudio' } },
    }
    const { reviewAudio, accept } = setup({ measure: UNSURE, entries: [shifted] })
    await maximize()
    await stateIs('unsure')
    expect(screen.queryByTestId('grid-review-notice')).toBeNull()
    fireEvent.click(screen.getByTestId('cues-analysis-shift-reviewed'))
    await waitFor(() =>
      expect(reviewAudio).toHaveBeenCalledWith(
        { collection: '', contentId: '103' },
        reviewedAudioOf(READ),
      ),
    )
    expect(accept).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByTestId('cues-analysis-shift-notice')).toBeNull())
  })

  it('says nothing and measures nothing on a track already reviewed on this file and analysis', async () => {
    const { analysisShift } = setup({
      audioReviewed: {
        [gridReviewKey({ collection: '', contentId: '103' })]: reviewedAudioOf(READ),
      },
    })
    await maximize()
    await new Promise((r) => setTimeout(r, 30))
    expect(screen.queryByTestId('cues-analysis-shift-notice')).toBeNull()
    expect(analysisShift).not.toHaveBeenCalled()
  })

  it('tells it again once the file changes after the review', async () => {
    setup({
      read: { ...READ, fileMs: 389_342 },
      audioReviewed: {
        [gridReviewKey({ collection: '', contentId: '103' })]: reviewedAudioOf(READ),
      },
    })
    await maximize()
    await stateIs('measured')
  })

  it('says nothing and measures nothing on a track whose analysis spans its file', async () => {
    const { analysisShift } = setup({ read: { ...READ, fileMs: READ.analysisMs } })
    await maximize()
    await new Promise((r) => setTimeout(r, 30))
    expect(screen.queryByTestId('cues-analysis-shift-notice')).toBeNull()
    expect(analysisShift).not.toHaveBeenCalled()
  })
})

// A track analysed on another audio altogether keeps the notice it had, only analysing it again
// in rekordbox mends it, unless the measure finds it is the same music moved piece by piece and
// can vouch for it: then it is relocated as a track a few frames off is.
describe('the editor on a track analysed on another audio altogether', () => {
  const COARSE: TrackCues = { ...READ, fileMs: 411_340 }

  it('keeps the notice of today, offering no Relocate, when the measure is not sure', async () => {
    const { analysisShift } = setup({ read: COARSE, measure: UNSURE })
    await ready()
    await waitFor(() => expect(analysisShift).toHaveBeenCalledWith('103'))
    expect(await findInNotice('grid-review-line')).toHaveTextContent(
      'Analyse it again in rekordbox',
    )
    await new Promise((r) => setTimeout(r, 30))
    expect(screen.queryByTestId('grid-review-done')).toBeNull()
    expect(screen.queryByTestId('cues-analysis-shift-notice')).toBeNull()
  })

  it("keeps the notice of today when today's wave of the file cannot be drawn", async () => {
    const { analysisShift } = setup({ read: COARSE, measure: { ...SURE, relocatable: false } })
    await ready()
    await waitFor(() => expect(analysisShift).toHaveBeenCalledWith('103'))
    expect(await findInNotice('grid-review-line')).toHaveTextContent(
      'Analyse it again in rekordbox',
    )
    await new Promise((r) => setTimeout(r, 30))
    expect(screen.queryByTestId('cues-analysis-shift-notice')).toBeNull()
  })

  it('keeps the notice of today while the measure is on its way', async () => {
    setup({ read: COARSE, measure: new Promise(() => {}) })
    await ready()
    expect(await findInNotice('grid-review-line')).toHaveTextContent(
      'Analyse it again in rekordbox',
    )
    expect(screen.queryByTestId('cues-analysis-shift-notice')).toBeNull()
  })

  it('tells by how much each piece moved and offers Relocate when the measure is sure', async () => {
    setup({ read: COARSE })
    await maximize()
    await stateIs('measured')
    expect(screen.queryByTestId('grid-review-notice')).toBeNull()
    expect(screen.getByTestId('cues-analysis-shift-figure')).toHaveTextContent(
      '−75 ms · +70 ms from 2:39',
    )
    expect(screen.queryByTestId('cues-analysis-shift-reviewed')).toBeNull()
    expect(screen.queryByTestId('cue-wave-hot-A')).toBeNull()
  })

  // Relocated, the cues and the grid are on the audio that plays: the editor shows them and lets
  // the DJ mark and save on them, as on any track.
  it('shows the cues and lets the DJ mark and save once relocated', async () => {
    const { save } = setup({ read: COARSE })
    await maximize()
    await stateIs('measured')
    fireEvent.click(screen.getByTestId('cues-analysis-shift-relocate'))
    await stateIs('relocated')
    expect(screen.getByTestId('cue-wave-hot-A')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('cues-pad-B'))
    expect(screen.getByTestId('cues-pad-B')).toHaveAttribute('data-set', 'true')
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(save).toHaveBeenCalled())
    const req = save.mock.calls[0][0][0]
    expect(req.relocated).toEqual(PIECES)
    expect(req.grid).toEqual(relocatedGrid(editableGridOf(GRID) ?? { bpm: 0, anchorMs: 0 }, PIECES))
    expect(req.wanted).toContainEqual(expect.objectContaining({ ms: 32000 - 75.4 }))
  })

  it('hides the cues again when the relocation is taken back with ⌘Z', async () => {
    setup({ read: COARSE })
    await maximize()
    await stateIs('measured')
    fireEvent.click(screen.getByTestId('cues-analysis-shift-relocate'))
    await stateIs('relocated')
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'z', metaKey: true })
    await stateIs('measured')
    expect(screen.queryByTestId('cue-wave-hot-A')).toBeNull()
  })

  // The draft of another audio is let go when the track is told apart; a relocated one is on
  // today's audio and stays to be saved, coming back to the editor.
  it('keeps a relocated draft when the editor opens the track again', async () => {
    setup({ read: COARSE })
    await maximize()
    await stateIs('measured')
    fireEvent.click(screen.getByTestId('cues-analysis-shift-relocate'))
    await stateIs('relocated')
    cleanup()
    setup({ read: COARSE })
    await ready()
    await stateIs('relocated')
  })

  // A grid Surco saved into that analysis was fitted on today's audio, not stored on the old
  // one: relocating it would move it off. The notice keeps the way back to rekordbox's grid.
  it('offers no Relocate over a grid Surco saved there, only the way back', async () => {
    const saved: GridReviewEntry = {
      collection: '',
      contentId: '103',
      path: '/m/g.aiff',
      label: 'Music After Death',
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
    setup({ read: COARSE, entries: [saved] })
    await ready()
    expect(await findInNotice('grid-review-back')).toBeInTheDocument()
    await new Promise((r) => setTimeout(r, 30))
    expect(screen.queryByTestId('cues-analysis-shift-notice')).toBeNull()
  })
})
