// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { startDraft } from '../../../shared/cueDraft'
import { MY_FLOW, ONE_AT_32 } from '../../../shared/cueFlows'
import {
  type EditableGrid,
  editableGridOf,
  type GridFit,
  gridBeats,
  sameGrid,
} from '../../../shared/gridEdit'
import type { GridAside, GridProposal, GridReviewEntry } from '../../../shared/gridReview'
import type { QueuedCues, RekordboxQueueApplied, TrackCues } from '../../../shared/types'
import { resetEditorSections } from '../hooks/useEditorSections'
import { rereadTrackFileQueries, trackCuesQuery } from '../hooks/useTrackCues'
import i18n from '../i18n'
import { ActionLineContext, createActionLineStore } from '../lib/actionLine'
import { clearActionUndo, nextStepAt, pushActionUndo, queueUndo } from '../lib/actionUndo'
import {
  autoMarkOf,
  keepAutoMark,
  keepDraft,
  keptDrafts,
  keptPlayhead,
  resetCueSession,
} from '../lib/cueSession'
import type { TagUndo } from '../lib/cueUndo'
import { editorFitOf, judgeAuto } from '../lib/gridAdjust'
import { putGridsBack } from '../lib/putGridsBack'
import {
  dispatchRun,
  endReviewRun,
  type ReviewItem,
  reviewQueueOf,
  reviewRunNow,
  startReviewRun,
} from '../lib/reviewRun'
import { SettingsProvider } from '../lib/settingsContext'
import { installApi } from '../test/api'
import { auditHeard } from '../test/heardGrid'
import { savedRead } from '../test/savedRead'
import { CuesSection } from './CuesSection'

vi.mock('../../../shared/autoCue', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../shared/autoCue')>()
  return {
    ...actual,
    autoCue: {
      ...actual.autoCue,
      dropProposals: () => [{ ms: 128000, sure: true, quietBars: 8 }],
    },
  }
})
vi.mock('../lib/putGridsBack', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/putGridsBack')>()
  return { ...real, putGridsBack: vi.fn(real.putGridsBack) }
})
vi.mock('../lib/gridAdjust', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/gridAdjust')>()
  return { ...real, judgeAuto: vi.fn(real.judgeAuto) }
})

const C = ''
const FP = 'g0'
const GRID = Array.from({ length: 800 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 }))
const BEATS = GRID.map((b) => b.ms)
const PROGRAM_GRID = editableGridOf(GRID) as EditableGrid
const LATE: GridFit = { bpm: 120, firstMs: 46 }
const FIT_READ = LATE
const READ: TrackCues = {
  contentId: '101',
  analysed: true,
  grid: GRID,
  strong: [],
  phrases: [],
  cues: [{ id: 'c1', ms: 32000, kind: 1, color: 0 }],
  wave: null,
  durationMs: 400000,
  fingerprint: 'f0',
  gridFingerprint: FP,
  clockLeadMs: 0,
}
const FIT = editorFitOf(PROGRAM_GRID, LATE, 0, BEATS, true, PROGRAM_GRID)
const PROPOSAL: GridProposal = { grid: FIT, heardBpm: 120, on: FP }

const judged = vi.mocked(judgeAuto)
let audios: {
  play: ReturnType<typeof vi.fn>
  pause: ReturnType<typeof vi.fn>
  onloadedmetadata: (() => void) | null
}[] = []

beforeAll(() => i18n.changeLanguage('es'))

afterEach(() => {
  cleanup()
  endReviewRun()
  clearActionUndo()
  resetEditorSections()
  resetCueSession()
  judged.mockClear()
  vi.unstubAllGlobals()
  audios = []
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
      constructor() {
        audios.push(this)
      }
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

const entryOf = (contentId: string, reason: GridAside, proposed?: GridProposal) =>
  ({
    collection: C,
    contentId,
    path: `/m/${contentId}.wav`,
    label: `Track ${contentId}`,
    at: 1,
    state: { kind: 'aside', reason, ...(proposed ? { proposed } : {}) },
  }) as GridReviewEntry

const item = (contentId: string, reason: GridAside, proposed?: GridProposal): ReviewItem =>
  reviewQueueOf([entryOf(contentId, reason, proposed)], [contentId])[0]

// The tag steps App would hand over, for the tests that mind their order.
let tagUndo: TagUndo | undefined
afterEach(() => {
  tagUndo = undefined
})

function arrive(
  first: ReviewItem,
  {
    judged: verdict,
    keptDraft = false,
    settings = {},
    read = READ,
    more = [],
    save,
    words = null,
    saveThen,
  }: {
    judged?: 'noBetter'
    keptDraft?: boolean
    settings?: Record<string, unknown>
    read?: TrackCues
    more?: ReviewItem[]
    save?: (client: QueryClient) => Api['cues']['save']
    words?: Uint16Array | null
    saveThen?: 'stay' | 'next'
  } = {},
) {
  if (verdict === 'noBetter')
    judged.mockResolvedValueOnce({
      kind: 'review',
      reason: { kind: 'noBetter', beforeMs: 46, afterMs: 46 },
    })
  if (keptDraft)
    keepDraft('101', '101|f0|null', startDraft([], 'mine', [], PROGRAM_GRID, FP, PROGRAM_GRID), {
      path: '/m/101.wav',
      label: 'Track 101',
      fingerprint: 'f0',
    })
  const readOf = (id: string): TrackCues => ({ ...read, contentId: id })
  const taken = new Map<string, TrackCues>()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const saved = vi.fn<Api['cues']['save']>(async (reqs) => {
    for (const r of reqs) taken.set(r.contentId, savedRead(readOf(r.contentId), r))
    return { skipped: [] }
  })
  const send = save ? vi.fn(save(client)) : saved
  installApi({
    gridReviews: {
      list: async () => ({ entries: [first.entry, ...more.map((i) => i.entry)], accepted: {} }),
      add: vi.fn(async () => true),
      remove: vi.fn(async () => true),
      accept: vi.fn(async () => true),
      reviewAudio: async () => true,
      replace: async () => true,
      onChanged: () => () => {},
    },
    cues: {
      trackCues: vi.fn<Api['cues']['trackCues']>(async (id) => taken.get(id) ?? readOf(id)),
      queued: vi.fn<Api['cues']['queued']>(async () => null),
      waveDetail: vi.fn<Api['cues']['waveDetail']>(async () => words),
      liveCues: vi.fn<Api['cues']['liveCues']>(async (ids) =>
        Object.fromEntries(
          ids.map((id) => [id, { cues: (taken.get(id) ?? readOf(id)).cues, fingerprint: 'f0' }]),
        ),
      ),
      gridFit: vi.fn<Api['cues']['gridFit']>(async () => FIT_READ),
      gridAudit: vi.fn<Api['cues']['gridAudit']>(async (_id, beats) => auditHeard(LATE, beats)),
      dropInput: vi.fn<Api['cues']['dropInput']>(async () => null),
      save: send,
    },
  })
  startReviewRun([first, ...more])
  const onStepTrack = vi.fn()
  const onSaveThen = vi.fn()
  const line = createActionLineStore()
  const tree = (id: string) => (
    <QueryClientProvider client={client}>
      <ActionLineContext.Provider value={line}>
        <SettingsProvider
          settings={{ cueFlows: [MY_FLOW, ONE_AT_32], activeCueFlow: 'mine', ...settings }}
        >
          <CuesSection
            key={id}
            cue={{ contentId: id, path: `/m/${id}.wav`, label: `Track ${id}` }}
            open
            onToggle={vi.fn()}
            onStepTrack={onStepTrack}
            saveThen={saveThen}
            onSaveThen={onSaveThen}
            tagUndo={tagUndo}
          />
        </SettingsProvider>
      </ActionLineContext.Provider>
    </QueryClientProvider>
  )
  const view = render(tree(first.contentId))
  return { client, line, onStepTrack, onSaveThen, show: (id: string) => view.rerender(tree(id)) }
}

const maximize = async () => {
  await waitFor(() => expect(screen.getByTestId('section-maximize')).toBeInTheDocument())
  fireEvent.click(screen.getByTestId('section-maximize'))
  await waitFor(() =>
    expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'true'),
  )
}
const enabled = (testid: string) =>
  waitFor(() => expect(screen.getByTestId(testid)).toBeEnabled(), { timeout: 3000 })
const key = (k: string, more: Partial<KeyboardEventInit> = {}) =>
  fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: k, ...more })
const savedGridOf = (save: Api['cues']['save']) => vi.mocked(save).mock.calls[0][0][0].grid
const judgedGrids = () =>
  Promise.all(judged.mock.calls.map(([input]) => input.fitted().then((f) => f?.grid)))

describe('a track under a quick review', () => {
  it('draws the program grid and the kept proposal on arriving, with nothing pressed and nothing unsaved', async () => {
    arrive(item('101', { kind: 'split' }, PROPOSAL))
    await maximize()
    expect((await screen.findAllByTestId('cue-detail-grid-before')).length).toBeGreaterThan(0)
    expect(screen.queryByTestId('cues-unsaved')).not.toBeInTheDocument()
    expect(screen.getByTestId('review-run-accept')).toBeEnabled()
    expect(window.api.cues.save).not.toHaveBeenCalled()
  })

  it('opens the wave on the first bar with kicks heard, and leaves it where the DJ moved it', async () => {
    const { show } = arrive(item('101', { kind: 'split' }, PROPOSAL), {
      more: [item('102', { kind: 'split' })],
    })
    await maximize()
    await waitFor(() => expect(keptPlayhead('101')).toBe(4000))
    key('ArrowRight', { shiftKey: true })
    const moved = keptPlayhead('101')
    expect(moved).not.toBe(4000)
    act(() => dispatchRun({ type: 'step', dir: 1 }))
    show('102')
    await waitFor(() => expect(keptPlayhead('102')).toBe(4000))
    act(() => dispatchRun({ type: 'step', dir: -1 }))
    show('101')
    await new Promise((r) => setTimeout(r, 50))
    expect(keptPlayhead('101')).toBe(moved)
  })

  // A «split» proposal that leaves the first half where the program has it: opened on the first
  // kicks, the stretch it moves was out of sight.
  it('opens the wave on the bar the proposal moves the most', async () => {
    const split: EditableGrid = {
      ...PROGRAM_GRID,
      zones: [{ fromMs: 200000, bpm: PROGRAM_GRID.bpm, anchorMs: 200040 }],
    }
    judged.mockImplementationOnce(async (input) => ({
      kind: 'adjusted',
      draft: { ...input.draft, grid: split },
      beforeMs: 40,
      afterMs: 2,
    }))
    arrive(item('101', { kind: 'split' }, { grid: split, heardBpm: 120, on: FP }))
    await maximize()
    await enabled('review-run-accept')
    await waitFor(() => expect(keptPlayhead('101')).toBe(200000))
  })

  // At the editor's 16 bars the program's grid and the proposal sat 0.3 to 1.7 px apart. The
  // run opens on the sketch's 4 bars and keeps a zoom the DJ picks there for the rest of the run;
  // the editor's own zoom is as it was once the run is over.
  it('opens the run on 4 bars, keeps the DJ’s zoom through the run, and leaves the editor’s own as it was', async () => {
    const { show } = arrive(item('101', { kind: 'split' }, PROPOSAL), {
      more: [item('102', { kind: 'split' })],
    })
    await maximize()
    const zoomIn = () => screen.getByTestId('cue-zoom-in')
    expect(screen.getByTestId('cue-zoom-reset')).toBeEnabled()
    fireEvent.click(zoomIn())
    expect(zoomIn()).toBeEnabled()
    fireEvent.click(zoomIn())
    expect(zoomIn()).toBeDisabled()
    act(() => dispatchRun({ type: 'step', dir: 1 }))
    show('102')
    await waitFor(() => expect(screen.getByTestId('cues-editor')).toBeInTheDocument())
    expect(zoomIn()).toBeDisabled()
    act(() => endReviewRun())
    await waitFor(() => expect(screen.getByTestId('cue-zoom-reset')).toBeDisabled())
    expect(zoomIn()).toBeEnabled()
  })

  // Moved near 0:00, the bar it opened on sat in the middle with half the wave empty before it.
  it('opens a bar near the start with the wave from 0:00, not half empty', async () => {
    const early: EditableGrid = {
      ...PROGRAM_GRID,
      zones: [
        { fromMs: 2000, bpm: PROGRAM_GRID.bpm, anchorMs: 2040 },
        { fromMs: 4000, bpm: PROGRAM_GRID.bpm, anchorMs: 4000 },
      ],
    }
    judged.mockImplementationOnce(async (input) => ({
      kind: 'adjusted',
      draft: { ...input.draft, grid: early },
      beforeMs: 40,
      afterMs: 2,
    }))
    arrive(item('101', { kind: 'split' }, { grid: early, heardBpm: 120, on: FP }))
    await maximize()
    await enabled('review-run-accept')
    await waitFor(() => expect(keptPlayhead('101')).toBe(4000))
  })

  it('accepts by judging with Cuadrar’s own judgement and saving through the editor’s save', async () => {
    arrive(item('101', { kind: 'split' }, PROPOSAL))
    await maximize()
    await enabled('review-run-accept')
    expect(judged).toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('review-run-accept'))
    await waitFor(() => expect(window.api.cues.save).toHaveBeenCalledTimes(1))
    expect(savedGridOf(window.api.cues.save)).toEqual(PROPOSAL.grid)
    await waitFor(() => expect(reviewRunNow()?.decided['101']).toBe('accepted'))
    expect(reviewRunNow()?.history[0].before).toMatchObject({
      contentId: '101',
      grid: PROGRAM_GRID,
    })
  })

  // Auto never makes a grid worse: what Cuadrar would not lay, Accept does not save.
  it('offers nothing to accept where Cuadrar would not adjust, and saves nothing', async () => {
    arrive(item('101', { kind: 'split' }, PROPOSAL), { judged: 'noBetter' })
    await maximize()
    await waitFor(() => expect(judged).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByTestId('review-run-accept')).toBeDisabled())
    expect(screen.queryAllByTestId('cue-detail-grid-before')).toEqual([])
    fireEvent.click(screen.getByTestId('review-run-accept'))
    expect(window.api.cues.save).not.toHaveBeenCalled()
  })

  it('measures nothing for a cue that would move and leaves Accept off', async () => {
    arrive(item('101', { kind: 'cueJump', ms: 48 }))
    await maximize()
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.getByTestId('review-run-accept')).toBeDisabled()
    expect(judged).not.toHaveBeenCalled()
  })

  // The DJ analysed the track again since the batch: the kept proposal is of a grid that is no
  // longer there, so it is worked out again as Cuadrar lays it.
  it('works the proposal out as Cuadrar lays it when the kept one is of another grid', async () => {
    const elsewhere = { ...PROPOSAL, grid: { ...FIT, anchorMs: FIT.anchorMs + 7 }, on: 'old' }
    arrive(item('101', { kind: 'split' }, elsewhere))
    await maximize()
    await enabled('review-run-accept')
    const grids = await judgedGrids()
    expect(grids).toContainEqual(editorFitOf(PROGRAM_GRID, FIT_READ, 0, BEATS, true, PROGRAM_GRID))
    expect(grids).not.toContainEqual(elsewhere.grid)
  })

  it('leaves a track as reviewed without writing anything', async () => {
    arrive(item('101', { kind: 'cueJump', ms: 48 }))
    await maximize()
    fireEvent.click(screen.getByTestId('review-run-leave'))
    await waitFor(() =>
      expect(window.api.gridReviews.accept).toHaveBeenCalledWith(
        { collection: C, contentId: '101' },
        FP,
      ),
    )
    expect(window.api.cues.save).not.toHaveBeenCalled()
    await waitFor(() => expect(reviewRunNow()?.decided['101']).toBe('left'))
  })

  // The proposal's cues are those judged: drawn over the DJ's edits, a cue they added, moved
  // or took out did not show on the wave at all.
  it('draws the DJ’s own cues once they change them, with Accept off', async () => {
    arrive(item('101', { kind: 'split' }, PROPOSAL))
    await maximize()
    await enabled('review-run-accept')
    expect(screen.queryAllByTestId(/^cue-(wave|detail)-call-/)).toEqual([])
    key('m')
    await waitFor(() =>
      expect(screen.queryAllByTestId(/^cue-(wave|detail)-call-/).length).toBeGreaterThan(0),
    )
    expect(screen.getByTestId('review-run-accept')).toBeDisabled()
  })

  it('keeps Accept off while the DJ has unsaved work of their own on the track', async () => {
    arrive(item('101', { kind: 'split' }, PROPOSAL), { keptDraft: true })
    await maximize()
    await waitFor(() => expect(judged).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.getByTestId('review-run-accept')).toBeDisabled()
  })

  // Its suggestions would leave every track of the run with work in hand, and Accept off.
  it('runs no Auto mark on opening a track under review', async () => {
    arrive(item('101', { kind: 'split' }, PROPOSAL), {
      settings: { cueAutoMarkOnOpen: true },
      read: { ...READ, cues: [] },
      words: new Uint16Array(3000).fill((7 << 13) | (20 << 2)),
    })
    await maximize()
    await new Promise((r) => setTimeout(r, 700))
    expect(window.api.cues.dropInput).not.toHaveBeenCalled()
    expect(screen.queryByTestId('cues-auto-review')).not.toBeInTheDocument()
  })

  // The summary leaves the last track's editor mounted with no track under review: Auto mark
  // opened there, its suggestions were work in hand when ← came back, and Accept stayed off.
  it('runs no Auto mark at the end of the run, so ← back finds the track as it arrived', async () => {
    arrive(item('101', { kind: 'split' }, PROPOSAL), {
      settings: { cueAutoMarkOnOpen: true },
      read: { ...READ, cues: [] },
      words: new Uint16Array(3000).fill((7 << 13) | (20 << 2)),
    })
    await maximize()
    await enabled('review-run-accept')
    key('ArrowRight')
    expect(await screen.findByTestId('review-run-end')).toBeInTheDocument()
    await new Promise((r) => setTimeout(r, 700))
    key('ArrowLeft')
    await waitFor(() => expect(screen.queryByTestId('review-run-end')).not.toBeInTheDocument())
    expect(screen.queryByTestId('cues-auto-review')).not.toBeInTheDocument()
    await enabled('review-run-accept')
    key('a')
    await waitFor(() => expect(window.api.cues.save).toHaveBeenCalledTimes(1))
  })

  // Cuadrar is the same press as Accept here, so no grid is saved outside the run's history.
  it('makes Cuadrar the Accept of the run, off with it', async () => {
    arrive(item('101', { kind: 'split' }, PROPOSAL))
    await maximize()
    await enabled('review-run-accept')
    expect(screen.getByTestId('cues-grid-auto')).toBeEnabled()
    fireEvent.click(screen.getByTestId('cues-grid-auto'))
    await waitFor(() => expect(reviewRunNow()?.decided['101']).toBe('accepted'))
    expect(window.api.cues.save).toHaveBeenCalledTimes(1)
  })

  // Lit beside Accept, the run had two filled buttons asking for the same press: Accept is the
  // run's one filled button, and Cuadrar keeps its place and size at its rest.
  it('never lights Cuadrar in the run, even with something to accept', async () => {
    arrive(item('101', { kind: 'split' }, PROPOSAL), {
      more: [item('102', { kind: 'cueJump', ms: 48 })],
    })
    await maximize()
    await enabled('review-run-accept')
    expect(screen.getByTestId('cues-grid-auto')).toBeEnabled()
    expect(screen.getByTestId('cues-grid-auto')).not.toHaveAttribute('data-needs-fix')
    key('d')
    await waitFor(() =>
      expect(screen.getByTestId('cues-grid-auto-slot')).toHaveAttribute('data-kind', 'untouched'),
    )
    expect(screen.getByTestId('cues-grid-auto')).not.toHaveAttribute('data-needs-fix')
  })

  it('keeps Cuadrar off in the run where there is nothing to accept', async () => {
    arrive(item('101', { kind: 'cueJump', ms: 48 }))
    await maximize()
    await waitFor(() => expect(window.api.cues.gridFit).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.getByTestId('cues-grid-auto')).toBeDisabled()
    expect(screen.getByTestId('cues-grid-auto')).not.toHaveAttribute('data-needs-fix')
    endReviewRun()
    await waitFor(() => expect(screen.getByTestId('cues-grid-auto')).toBeEnabled())
  })

  // A save rekordbox did not take is no Accept: the track stays undecided, its draft unsaved.
  it('counts no Accept whose save the program did not take', async () => {
    arrive(item('101', { kind: 'split' }, PROPOSAL), {
      save: () => async () => ({ skipped: [] }),
    })
    await maximize()
    await enabled('review-run-accept')
    fireEvent.click(screen.getByTestId('review-run-accept'))
    await waitFor(() => expect(window.api.cues.save).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    expect(reviewRunNow()?.decided['101']).toBeUndefined()
  })

  // The program did not take the Accept; once it can write, a second Accept saved nothing,
  // took the track as left untouched and dropped the proposal.
  it('saves the proposal again on a second Accept after the program did not take the first', async () => {
    let takes = false
    arrive(item('101', { kind: 'split' }, PROPOSAL), {
      more: [item('102', { kind: 'split' })],
      save: (client) => async (reqs) => {
        if (takes) {
          const now = savedRead({ ...READ, contentId: '101' }, reqs[0])
          client.setQueryData(trackCuesQuery('101').queryKey, now)
          vi.mocked(window.api.cues.trackCues).mockImplementation(async () => now)
        }
        return { skipped: [] }
      },
    })
    await maximize()
    await enabled('review-run-accept')
    key('a')
    await waitFor(() => expect(window.api.cues.save).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    await enabled('review-run-accept')
    takes = true
    key('a')
    await waitFor(() => expect(reviewRunNow()?.decided['101']).toBeDefined())
    expect(window.api.cues.save).toHaveBeenCalledTimes(2)
    expect(vi.mocked(window.api.cues.save).mock.calls[1][0][0].grid).toEqual(PROPOSAL.grid)
    expect(reviewRunNow()?.decided['101']).toBe('accepted')
    expect(window.api.gridReviews.accept).not.toHaveBeenCalled()
  })

  // The library queue keeps a save it could not write (the collection read-only) and tells the
  // window: the review counted it as «Cuadrada», took the track off To review and moved on, and
  // the grid was written unseen later. Not saved, it is no decision.
  const queuedSave = (refused?: RekordboxQueueApplied) => {
    let waiting: QueuedCues | null = null
    let refusal = refused
    const save = () =>
      vi.fn<Api['cues']['save']>(async ([req]) => {
        waiting = {
          wanted: req.wanted,
          fingerprint: req.fingerprint,
          grid: req.grid,
          gridFingerprint: req.gridFingerprint,
        }
        return { skipped: [] }
      })
    const wire = () => {
      window.api.cues.queued = vi.fn<Api['cues']['queued']>(async () => waiting)
      window.api.cues.undo = vi.fn<Api['cues']['undo']>(async () => {
        waiting = null
      })
      window.api.cues.settle = vi.fn<Api['cues']['settle']>(async () => {
        const told = refusal
        if (!told) return
        for (const [program, cb] of vi.mocked(window.api.dj.onCueQueueApplied).mock.calls)
          if (program === 'rekordbox') act(() => cb(told))
      })
    }
    return {
      save,
      wire,
      waiting: () => waiting,
      writable: () => {
        refusal = undefined
      },
    }
  }

  it('keeps a track whose save the library queue refused undecided, in To review and on screen', async () => {
    const queue = queuedSave({ refused: 'read-only' })
    arrive(item('101', { kind: 'split' }, PROPOSAL), {
      more: [item('102', { kind: 'split' })],
      save: queue.save,
    })
    queue.wire()
    await maximize()
    await enabled('review-run-accept')
    key('a')
    await waitFor(() => expect(window.api.cues.save).toHaveBeenCalledTimes(1))
    await waitFor(() =>
      expect(screen.getByTestId('cues-grid-auto-slot')).toHaveAttribute('data-kind', 'unsaved'),
    )
    expect(screen.getByTestId('cues-grid-auto-slot')).toHaveAttribute('data-tone', 'warn')
    expect(screen.getByTestId('cues-grid-auto')).toHaveAccessibleDescription(
      'rekordbox no guardó el cambio',
    )
    await new Promise((r) => setTimeout(r, 50))
    expect(reviewRunNow()).toMatchObject({ at: 0, decided: {}, advancing: false })
    expect(window.api.gridReviews.remove).not.toHaveBeenCalled()
    expect(screen.getByTestId('review-run-leave')).toBeEnabled()
    await enabled('review-run-accept')
    queue.writable()
    key('a')
    await waitFor(() => expect(reviewRunNow()?.decided['101']).toBe('accepted'))
    expect(window.api.cues.save).toHaveBeenCalledTimes(2)
    expect(reviewRunNow()?.history[0].before).toMatchObject({ grid: PROGRAM_GRID })
  })

  // Left in the queue, the Accept the DJ saw refused was written unseen once the collection could
  // be written again, and the program's header said it waited for rekordbox to close meanwhile.
  it('takes out of the library queue the Accept it could not write, and still tells it unsaved', async () => {
    const queue = queuedSave({ refused: 'read-only' })
    arrive(item('101', { kind: 'split' }, PROPOSAL), { save: queue.save })
    queue.wire()
    await maximize()
    await enabled('review-run-accept')
    key('a')
    await waitFor(() => expect(window.api.cues.undo).toHaveBeenCalledWith('101'))
    expect(queue.waiting()).toBeNull()
    await waitFor(() =>
      expect(screen.getByTestId('cues-grid-auto-slot')).toHaveAttribute('data-kind', 'unsaved'),
    )
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.getByTestId('cues-grid-auto-slot')).toHaveAttribute('data-kind', 'unsaved')
    expect(reviewRunNow()?.decided['101']).toBeUndefined()
  })

  it('keeps a save by hand undecided while the library queue could not write it', async () => {
    const queue = queuedSave({
      tracks: 1,
      changes: 0,
      notices: [],
      written: [],
      rest: 'write-failed',
    })
    arrive(item('101', { kind: 'cueJump', ms: 48 }), { save: queue.save })
    queue.wire()
    await maximize()
    key('m')
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    key('s', { metaKey: true })
    await waitFor(() => expect(window.api.cues.settle).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 50))
    expect(queue.waiting()).not.toBeNull()
    expect(reviewRunNow()?.decided).toEqual({})
  })

  // One save turned down leaves the queue with only a notice. With the file on a volume that is
  // gone the track cannot be read either, and nothing else tells the save did not go in.
  describe('when the program turns the save down and the track cannot be read after it', () => {
    const answers = (told: RekordboxQueueApplied) => {
      window.api.cues.settle = vi.fn<Api['cues']['settle']>(async () => {
        window.api.cues.trackCues = vi.fn<Api['cues']['trackCues']>(async () => null)
        for (const [program, cb] of vi.mocked(window.api.dj.onCueQueueApplied).mock.calls)
          if (program === 'rekordbox') act(() => cb(told))
      })
    }
    const NOTICE: RekordboxQueueApplied = {
      tracks: 0,
      changes: 0,
      notices: [{ code: 'cues-changed', track: 'Track 101' }],
      written: [],
    }
    const nothingWritten = () => async () => ({ skipped: [] })

    it('keeps an Accept undecided and the track in To review, as its grid is not in the program', async () => {
      arrive(item('101', { kind: 'split' }, PROPOSAL), {
        more: [item('102', { kind: 'split' })],
        save: nothingWritten,
      })
      answers(NOTICE)
      await maximize()
      await enabled('review-run-accept')
      key('a')
      await waitFor(() => expect(window.api.cues.settle).toHaveBeenCalled())
      await new Promise((r) => setTimeout(r, 50))
      expect(reviewRunNow()?.decided).toEqual({})
      expect(window.api.gridReviews.remove).not.toHaveBeenCalled()
    })

    it('keeps a save by hand undecided and its cues unsaved, for the DJ to save again', async () => {
      arrive(item('101', { kind: 'cueJump', ms: 48 }), {
        more: [item('102', { kind: 'split' })],
        save: nothingWritten,
      })
      answers(NOTICE)
      await maximize()
      key('m')
      await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
      key('s', { metaKey: true })
      await waitFor(() => expect(window.api.cues.settle).toHaveBeenCalled())
      await new Promise((r) => setTimeout(r, 50))
      expect(reviewRunNow()?.decided).toEqual({})
      expect(keptDrafts().map((d) => d.contentId)).toEqual(['101'])
    })

    // Nobody saw it refused: left undecided, the DJ would answer again a track that is saved.
    it('counts a save by hand of which nothing is known', async () => {
      arrive(item('101', { kind: 'cueJump', ms: 48 }), {
        more: [item('102', { kind: 'split' })],
        save: nothingWritten,
      })
      window.api.cues.settle = vi.fn<Api['cues']['settle']>(async () => {
        window.api.cues.trackCues = vi.fn<Api['cues']['trackCues']>(async () => null)
      })
      await maximize()
      key('m')
      await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
      key('s', { metaKey: true })
      await waitFor(() => expect(reviewRunNow()?.decided).toEqual({ '101': 'left' }))
    })

    it('counts the Accept when the program says it wrote it', async () => {
      arrive(item('101', { kind: 'split' }, PROPOSAL), {
        more: [item('102', { kind: 'split' })],
        save: nothingWritten,
      })
      answers({ tracks: 1, changes: 0, notices: [], written: [], cues: ['/m/101.wav'] })
      await maximize()
      await enabled('review-run-accept')
      key('a')
      await waitFor(() => expect(reviewRunNow()?.decided).toEqual({ '101': 'accepted' }))
    })
  })

  // The proposal laid unsaved is still the same proposal over the same program's grid, which
  // went on being what it is judged against: it was read off the laid grid and vanished under it.
  it('keeps the program’s grid drawn under the proposal an Accept could not write', async () => {
    const queue = queuedSave({ refused: 'read-only' })
    arrive(item('101', { kind: 'split' }, PROPOSAL), { save: queue.save })
    queue.wire()
    await maximize()
    await enabled('review-run-accept')
    const before = screen.getAllByTestId('cue-detail-grid-before').map((l) => l.dataset.ms)
    expect(before.length).toBeGreaterThan(0)
    key('a')
    await waitFor(() =>
      expect(screen.getByTestId('cues-grid-auto-slot')).toHaveAttribute('data-kind', 'unsaved'),
    )
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.getAllByTestId('cue-detail-grid-before').map((l) => l.dataset.ms)).toEqual(before)
  })

  // A failed take-back left the editor saving for good: Leave, Accept, Save and ⌘Z all off.
  it('frees the editor and tells the Accept unsaved when taking it out of the queue fails', async () => {
    const queue = queuedSave({ refused: 'read-only' })
    arrive(item('101', { kind: 'split' }, PROPOSAL), { save: queue.save })
    queue.wire()
    vi.mocked(window.api.cues.undo).mockRejectedValue(new Error('gone'))
    await maximize()
    await enabled('review-run-accept')
    key('a')
    await waitFor(() => expect(window.api.cues.undo).toHaveBeenCalledWith('101'))
    await waitFor(() =>
      expect(screen.getByTestId('cues-grid-auto-slot')).toHaveAttribute('data-kind', 'unsaved'),
    )
    await enabled('review-run-leave')
    await enabled('review-run-accept')
    expect(reviewRunNow()?.decided['101']).toBeUndefined()
  })

  it('saves again on a second Accept when the refused one could not be taken out of the queue', async () => {
    const queue = queuedSave({ refused: 'read-only' })
    arrive(item('101', { kind: 'split' }, PROPOSAL), {
      more: [item('102', { kind: 'split' })],
      save: queue.save,
    })
    queue.wire()
    vi.mocked(window.api.cues.undo).mockRejectedValue(new Error('gone'))
    await maximize()
    await enabled('review-run-accept')
    key('a')
    await waitFor(() =>
      expect(screen.getByTestId('cues-grid-auto-slot')).toHaveAttribute('data-kind', 'unsaved'),
    )
    await enabled('review-run-accept')
    queue.writable()
    key('a')
    await waitFor(() => expect(reviewRunNow()?.decided['101']).toBeDefined())
    expect(window.api.cues.save).toHaveBeenCalledTimes(2)
    expect(reviewRunNow()?.decided['101']).toBe('accepted')
    expect(window.api.gridReviews.accept).not.toHaveBeenCalled()
  })

  // An open program only makes the save wait, as it does for a press of Cuadrar: the grid goes
  // in once the program closes, and the slot says so meanwhile.
  it('counts an Accept whose save waits in the queue for the program to close', async () => {
    const queue = queuedSave()
    arrive(item('101', { kind: 'split' }, PROPOSAL), { save: queue.save })
    queue.wire()
    await maximize()
    await enabled('review-run-accept')
    key('a')
    await waitFor(() => expect(reviewRunNow()?.decided['101']).toBe('accepted'))
    expect(window.api.gridReviews.remove).toHaveBeenCalled()
  })

  it('takes a written Accept off To review', async () => {
    arrive(item('101', { kind: 'split' }, PROPOSAL))
    await maximize()
    await enabled('review-run-accept')
    key('a')
    await waitFor(() => expect(reviewRunNow()?.decided['101']).toBe('accepted'))
    await waitFor(() =>
      expect(window.api.gridReviews.remove).toHaveBeenCalledWith([
        { collection: C, contentId: '101' },
      ]),
    )
  })

  // The slot went measuring, adjusted, on, measuring and squared in 200 ms as the save went
  // through the program's queue and the editor mounted anew: it is saving, then what came of it.
  it('tells an Accept as saving and then squared, with nothing in between', async () => {
    arrive(item('101', { kind: 'split' }, PROPOSAL), {
      more: [item('102', { kind: 'split' })],
      save: (client) => async (reqs) => {
        const r = reqs[0]
        const now = savedRead({ ...READ, contentId: r.contentId }, r)
        client.setQueryData(trackCuesQuery(r.contentId).queryKey, now)
        vi.mocked(window.api.cues.trackCues).mockImplementation(async () => now)
        await new Promise((resolve) => setTimeout(resolve, 20))
        return { skipped: [] }
      },
    })
    await maximize()
    await enabled('review-run-accept')
    const kinds: string[] = []
    const accepts: string[] = []
    const seen = () => {
      const kind = screen.queryByTestId('cues-grid-auto-slot')?.getAttribute('data-kind')
      if (kind && kinds.at(-1) !== kind) kinds.push(kind)
      const accept = screen.queryByTestId('review-run-accept')
      const state = accept?.getAttribute('aria-busy')
        ? 'busy'
        : accept?.hasAttribute('disabled')
          ? 'off'
          : 'on'
      if (accept && accepts.at(-1) !== state) accepts.push(state)
    }
    const watch = new MutationObserver(seen)
    watch.observe(document.body, { subtree: true, childList: true, attributes: true })
    key('a')
    await waitFor(() => expect(reviewRunNow()?.decided['101']).toBe('accepted'))
    await new Promise((r) => setTimeout(r, 50))
    watch.disconnect()
    expect(kinds).toEqual(['measuring', 'squared'])
    expect(accepts).toEqual(['busy', 'on'])
  })

  // Review Focus 1
  it('records the Accept even when the save mounts the editor anew before it answers', async () => {
    arrive(item('101', { kind: 'split' }, PROPOSAL), {
      save: (client) => async (reqs) => {
        const r = reqs[0]
        const now = savedRead({ ...READ, contentId: r.contentId }, r)
        client.setQueryData(trackCuesQuery(r.contentId).queryKey, now)
        vi.mocked(window.api.cues.trackCues).mockImplementation(async () => now)
        await new Promise((resolve) => setTimeout(resolve, 20))
        return { skipped: [] }
      },
    })
    await maximize()
    await enabled('review-run-accept')
    const before = screen.getByTestId('cues-editor')
    fireEvent.click(screen.getByTestId('review-run-accept'))
    await waitFor(() => expect(screen.getByTestId('cues-editor')).not.toBe(before))
    await waitFor(() => expect(reviewRunNow()?.decided['101']).toBe('accepted'))
    expect(reviewRunNow()?.history[0].before).toMatchObject({ contentId: '101' })
  })

  // Review Focus 2
  it('lays no verdict of the track left on the next one', async () => {
    let hear: () => void = () => {}
    const next = item('102', { kind: 'cueJump', ms: 48 })
    const { show } = arrive(item('101', { kind: 'split' }, PROPOSAL), { more: [next] })
    const audit = vi.mocked(window.api.cues.gridAudit)
    const real = audit.getMockImplementation()
    audit.mockImplementation(async (id, beats, ...rest) => {
      if (id === '101' && judged.mock.calls.length > 0)
        await new Promise<void>((resolve) => {
          hear = resolve
        })
      return real ? real(id, beats, ...rest) : null
    })
    await maximize()
    await waitFor(() => expect(judged).toHaveBeenCalled())
    act(() => dispatchRun({ type: 'step', dir: 1 }))
    show('102')
    await waitFor(() =>
      expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'true'),
    )
    await act(async () => {
      hear()
    })
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryAllByTestId('cue-detail-grid-before')).toEqual([])
    expect(screen.getByTestId('review-run-accept')).toBeDisabled()
  })

  // Walking the run fast with nothing measured yet, each track left had its hearings dropped,
  // and the dropped hearing was taken as the track's verdict: most «split» tracks came back with
  // nothing to accept until the DJ left the run and came in again.
  const deafUntilStopped = () => {
    const fit = vi.mocked(window.api.cues.gridFit)
    const audit = vi.mocked(window.api.cues.gridAudit)
    const realFit = fit.getMockImplementation()
    const realAudit = audit.getMockImplementation()
    let deaf = true
    const waiting = new Map<string, ((error: Error) => void)[]>()
    const hang = <T,>(id: string, real: () => Promise<T>): Promise<T> =>
      deaf
        ? new Promise<T>((_, reject) => {
            waiting.set(id, [...(waiting.get(id) ?? []), reject])
          })
        : real()
    fit.mockImplementation((id, ...rest) => hang(id, async () => realFit?.(id, ...rest) ?? null))
    audit.mockImplementation((id, beats, ...rest) =>
      beats === BEATS || JSON.stringify(beats) === JSON.stringify(BEATS)
        ? Promise.resolve(realAudit?.(id, beats, ...rest) ?? null)
        : hang(id, async () => realAudit?.(id, beats, ...rest) ?? null),
    )
    window.api.cues.stopHearing = vi.fn<Api['cues']['stopHearing']>(async (path) => {
      const id = path.replace('/m/', '').replace('.wav', '')
      for (const reject of waiting.get(id) ?? [])
        reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
      waiting.delete(id)
    })
    return {
      hear: () => {
        deaf = false
      },
    }
  }
  const stepTo = async (show: (id: string) => void, id: string, dir: 1 | -1) => {
    act(() => dispatchRun({ type: 'step', dir }))
    show(id)
    await act(() => new Promise((r) => setTimeout(r, 30)))
  }

  it('judges again a track whose hearing the run dropped as it moved past, and offers its proposal', async () => {
    const { show } = arrive(item('101', { kind: 'split' }), {
      more: [item('102', { kind: 'split' }), item('103', { kind: 'split' })],
    })
    const ears = deafUntilStopped()
    await maximize()
    await act(() => new Promise((r) => setTimeout(r, 30)))
    await stepTo(show, '102', 1)
    await stepTo(show, '103', 1)
    ears.hear()
    await stepTo(show, '102', -1)
    await enabled('review-run-accept')
    await stepTo(show, '101', -1)
    await enabled('review-run-accept')
  })

  it('judges again a track whose judgement the run dropped as it moved past', async () => {
    const { show } = arrive(item('101', { kind: 'split' }, PROPOSAL), {
      more: [item('102', { kind: 'split' }, PROPOSAL)],
    })
    const ears = deafUntilStopped()
    await maximize()
    await waitFor(() => expect(judged).toHaveBeenCalled())
    ears.hear()
    await stepTo(show, '102', 1)
    await enabled('review-run-accept')
    await stepTo(show, '101', -1)
    await enabled('review-run-accept')
  })

  // Leave is the Reviewed of the track under the run: two of them would be two answers to one
  // question.
  it('hides the To review notice of the track under the run, and shows it once the run is over', async () => {
    arrive(item('101', { kind: 'cueJump', ms: 48 }))
    await maximize()
    await waitFor(() => expect(screen.getByTestId('review-run-leave')).toBeInTheDocument())
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByTestId('grid-review-notice')).not.toBeInTheDocument()
    act(() => endReviewRun())
    expect(await screen.findByTestId('grid-review-notice')).toBeInTheDocument()
  })

  it('shows no review controls on a track the run is not on', async () => {
    arrive(item('101', { kind: 'split' }, PROPOSAL))
    endReviewRun()
    await maximize()
    expect(screen.queryByTestId('review-run-accept')).not.toBeInTheDocument()
    expect(screen.queryByTestId('review-run-leave')).not.toBeInTheDocument()
  })
})

describe('the screen of a quick review', () => {
  it('accepts with A and moves on by itself after the wait', async () => {
    arrive(item('101', { kind: 'split' }, PROPOSAL), { more: [item('102', { kind: 'split' })] })
    await maximize()
    await enabled('review-run-accept')
    key('a')
    await waitFor(() => expect(reviewRunNow()?.advancing).toBe(true))
    expect(reviewRunNow()?.at).toBe(0)
    expect(reviewRunNow()?.decided['101']).toBe('accepted')
    await waitFor(() => expect(reviewRunNow()?.at).toBe(1), { timeout: 2000 })
  })

  // The DJ who already saw what was decided does not wait for the line to reach the end.
  it('moves on at once when a key cuts the wait', async () => {
    arrive(item('101', { kind: 'cueJump', ms: 48 }), { more: [item('102', { kind: 'split' })] })
    await maximize()
    await waitFor(() => expect(screen.getByTestId('review-run-leave')).toBeEnabled())
    key('d')
    await waitFor(() => expect(reviewRunNow()?.advancing).toBe(true))
    key('x')
    expect(reviewRunNow()).toMatchObject({ at: 1, advancing: false })
  })

  // The proposal is already drawn on arriving, and A and D are keys pressed track after track:
  // the grid's lines never move into place under a quick review.
  it('moves no grid line on arriving at a track, nor on A or D', async () => {
    const laid = { n: 0 }
    new MutationObserver((records) => {
      for (const r of records) if (r.oldValue === null) laid.n++
    }).observe(document.body, {
      subtree: true,
      attributes: true,
      attributeOldValue: true,
      attributeFilter: ['data-laid'],
    })
    const { show } = arrive(item('101', { kind: 'split' }, PROPOSAL), {
      more: [item('102', { kind: 'cueJump', ms: 48 }), item('103', { kind: 'split' })],
    })
    await maximize()
    await enabled('review-run-accept')
    expect(screen.getAllByTestId('cue-detail-grid-before').length).toBeGreaterThan(0)
    key('a')
    await waitFor(() => expect(reviewRunNow()?.advancing).toBe(true))
    key('x')
    expect(reviewRunNow()?.at).toBe(1)
    show('102')
    await waitFor(() => expect(screen.getByTestId('review-run-leave')).toBeEnabled())
    key('d')
    await waitFor(() => expect(reviewRunNow()?.advancing).toBe(true))
    key('x')
    expect(reviewRunNow()?.at).toBe(2)
    await act(async () => {})
    expect(laid.n).toBe(0)
  })

  it('tells in Cuadrar’s slot what the DJ decided while the run waits', async () => {
    arrive(item('101', { kind: 'split' }, PROPOSAL), { more: [item('102', { kind: 'split' })] })
    await maximize()
    await enabled('review-run-accept')
    key('a')
    await waitFor(() =>
      expect(screen.getByTestId('cues-grid-auto-slot')).toHaveAttribute('data-kind', 'squared'),
    )
    expect(screen.getByTestId('review-run-progress-next')).toBeInTheDocument()
    expect(screen.getByTestId('review-run-undo').parentElement).not.toHaveClass('invisible')
  })

  it('undoes the last decision with ⌘Z and goes back to that track', async () => {
    const { show } = arrive(item('101', { kind: 'cueJump', ms: 48 }), {
      more: [item('102', { kind: 'split' })],
    })
    await maximize()
    await waitFor(() => expect(screen.getByTestId('review-run-leave')).toBeEnabled())
    key('d')
    await waitFor(() => expect(reviewRunNow()?.advancing).toBe(true))
    key('ArrowRight')
    show('102')
    await waitFor(() =>
      expect(screen.getByTestId('review-run-position')).toHaveTextContent('2 de 2'),
    )
    key('z', { metaKey: true })
    await waitFor(() => expect(reviewRunNow()).toMatchObject({ at: 0, decided: {}, history: [] }))
    expect(window.api.gridReviews.add).toHaveBeenCalled()
  })

  // The spec has one order of time for ⌘Z, and the run's decisions are steps in it like any other.
  describe('⌘Z in the order things were done', () => {
    const undoKey = () => key('z', { metaKey: true })
    const settled = () => act(() => new Promise((r) => setTimeout(r, 50)))
    const leaveFirst = async (more = [item('102', { kind: 'cueJump', ms: 48 })]) => {
      const list = arrive(item('101', { kind: 'cueJump', ms: 48 }), { more })
      await maximize()
      await waitFor(() => expect(screen.getByTestId('review-run-leave')).toBeEnabled())
      key('d')
      await waitFor(() => expect(reviewRunNow()?.decided['101']).toBe('left'))
      return list
    }

    const tagSteps = () => {
      let editedAt = 0
      const undone = vi.fn()
      tagUndo = {
        unanswered: () => {},
        undo: (floor) => {
          if (editedAt <= floor) return false
          editedAt = 0
          undone()
          return true
        },
        redo: () => false,
      }
      return {
        undone,
        edit: () => {
          editedAt = nextStepAt()
        },
      }
    }

    it.each([
      ['⌘Z', undoKey],
      ['the Undo of the run', () => fireEvent.click(screen.getByTestId('review-run-undo'))],
    ])(
      'takes back a Reviewed newer than the last decision with %s before the decision',
      async (_, undo) => {
        await leaveFirst()
        const reviewed = vi.fn()
        pushActionUndo({ undo: reviewed })
        undo()
        await settled()
        expect(reviewed).toHaveBeenCalledOnce()
        expect(reviewRunNow()?.decided).toEqual({ '101': 'left' })
        undo()
        await waitFor(() => expect(reviewRunNow()?.decided).toEqual({}))
      },
    )

    it('leaves a Reviewed from before the last decision for after it', async () => {
      const reviewed = vi.fn()
      arrive(item('101', { kind: 'cueJump', ms: 48 }), { more: [item('102', { kind: 'split' })] })
      await maximize()
      pushActionUndo({ undo: reviewed })
      await waitFor(() => expect(screen.getByTestId('review-run-leave')).toBeEnabled())
      key('d')
      await waitFor(() => expect(reviewRunNow()?.decided['101']).toBe('left'))
      undoKey()
      await waitFor(() => expect(reviewRunNow()?.decided).toEqual({}))
      expect(reviewed).not.toHaveBeenCalled()
      undoKey()
      await waitFor(() => expect(reviewed).toHaveBeenCalledOnce())
    })

    // Made on the track left, after its decision: skipped, the decision would go back under it.
    it('takes back a tag edit newer than the last decision first, from the track after it too', async () => {
      const { edit, undone } = tagSteps()
      const { show } = await leaveFirst()
      edit()
      key('ArrowRight')
      show('102')
      await waitFor(() =>
        expect(screen.getByTestId('review-run-position')).toHaveTextContent('2 de 2'),
      )
      undoKey()
      await settled()
      expect(undone).toHaveBeenCalledOnce()
      expect(reviewRunNow()?.decided).toEqual({ '101': 'left' })
      undoKey()
      await waitFor(() => expect(reviewRunNow()?.decided).toEqual({}))
    })

    it('takes back the decision before the cue placed ahead of it', async () => {
      arrive(item('101', { kind: 'cueJump', ms: 48 }), { more: [item('102', { kind: 'split' })] })
      await maximize()
      key('m')
      await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
      await waitFor(() => expect(screen.getByTestId('review-run-leave')).toBeEnabled())
      key('d')
      await waitFor(() => expect(reviewRunNow()?.decided['101']).toBe('left'))
      undoKey()
      await waitFor(() => expect(reviewRunNow()?.decided).toEqual({}))
      expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument()
      undoKey()
      await waitFor(() => expect(screen.queryByTestId('cues-unsaved')).toBeNull())
    })

    it('takes back what is newer than the last decision while the next track arrives', async () => {
      const { edit, undone } = tagSteps()
      await leaveFirst([item('102', { kind: 'split' })])
      const reviewed = vi.fn()
      pushActionUndo({ undo: reviewed })
      edit()
      key('ArrowRight')
      await waitFor(() => expect(screen.queryByTestId('cue-detail')).not.toBeInTheDocument())
      const undo = () =>
        fireEvent.keyDown(document.activeElement ?? document.body, { key: 'z', metaKey: true })
      undo()
      await settled()
      expect(undone).toHaveBeenCalledOnce()
      expect(reviewed).not.toHaveBeenCalled()
      undo()
      await settled()
      expect(reviewed).toHaveBeenCalledOnce()
      expect(reviewRunNow()?.decided).toEqual({ '101': 'left' })
      undo()
      await waitFor(() => expect(reviewRunNow()?.decided).toEqual({}))
    })

    // Saved by hand the track is decided, and the program may answer a while later.
    it('takes back a Reviewed pressed while a save by hand is answered before that decision', async () => {
      arrive(item('101', { kind: 'cueJump', ms: 48 }), { more: [item('102', { kind: 'split' })] })
      await maximize()
      key('m')
      await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
      const save = vi.mocked(window.api.cues.save)
      const taking = save.getMockImplementation() as Api['cues']['save']
      let answer = (): void => {}
      save.mockImplementationOnce(async (reqs) => {
        await new Promise<void>((resolve) => {
          answer = resolve
        })
        return taking(reqs)
      })
      key('s', { metaKey: true })
      await waitFor(() => expect(save).toHaveBeenCalledOnce())
      const reviewed = vi.fn()
      pushActionUndo({ undo: reviewed })
      await act(async () => answer())
      await waitFor(() => expect(reviewRunNow()?.decided['101']).toBe('left'))
      undoKey()
      await settled()
      expect(reviewed).toHaveBeenCalledOnce()
      expect(reviewRunNow()?.decided).toEqual({ '101': 'left' })
    })

    describe('with an Accept still saving', () => {
      const accepting = async () => {
        let answer = (_taken: boolean): void => {}
        const list = arrive(item('101', { kind: 'cueJump', ms: 48 }), {
          more: [item('102', { kind: 'split' }, PROPOSAL), item('103', { kind: 'split' })],
        })
        await maximize()
        await waitFor(() => expect(screen.getByTestId('review-run-leave')).toBeEnabled())
        key('d')
        await waitFor(() => expect(reviewRunNow()?.decided['101']).toBe('left'))
        key('ArrowRight')
        list.show('102')
        await waitFor(() =>
          expect(screen.getByTestId('review-run-position')).toHaveTextContent('2 de 3'),
        )
        await enabled('review-run-accept')
        const save = vi.mocked(window.api.cues.save)
        const taking = save.getMockImplementation() as Api['cues']['save']
        save.mockImplementationOnce(async (reqs) => {
          if (await new Promise<boolean>((resolve) => (answer = resolve))) return taking(reqs)
          throw new Error('locked')
        })
        key('a')
        await waitFor(() => expect(save).toHaveBeenCalledOnce())
        return { ...list, answer: (taken: boolean) => act(async () => answer(taken)) }
      }

      it('waits for it and takes it back, and not the decision before it', async () => {
        vi.mocked(putGridsBack).mockClear()
        vi.mocked(putGridsBack).mockResolvedValueOnce({ back: ['102'], skipped: [], failed: false })
        const { answer } = await accepting()
        undoKey()
        await settled()
        expect(reviewRunNow()?.decided).toEqual({ '101': 'left' })
        await answer(true)
        await waitFor(() => expect(putGridsBack).toHaveBeenCalledOnce())
        await settled()
        expect(reviewRunNow()?.decided).toEqual({ '101': 'left' })
      })

      it('takes nothing older back when the program turns it down with the DJ on the next track', async () => {
        const { answer, show } = await accepting()
        key('ArrowRight')
        show('103')
        await waitFor(() =>
          expect(screen.getByTestId('review-run-position')).toHaveTextContent('3 de 3'),
        )
        undoKey()
        await answer(false)
        await settled()
        expect(reviewRunNow()?.decided).toEqual({ '101': 'left' })
      })
    })

    // Which audio was reviewed cannot be told, so nothing is written: shown as decided, the track
    // would be left behind while it stays in To review.
    it('leaves the track undecided when the lengths of its audio cannot be read', async () => {
      const reviewAudio = vi.fn<Api['gridReviews']['reviewAudio']>(async () => true)
      arrive(item('101', { kind: 'shiftedAudio' }), { more: [item('102', { kind: 'split' })] })
      window.api.gridReviews.reviewAudio = reviewAudio
      const logError = vi.spyOn(window.api, 'logError')
      await maximize()
      await waitFor(() => expect(screen.getByTestId('review-run-leave')).toBeEnabled())
      key('d')
      await settled()
      expect(reviewAudio).not.toHaveBeenCalled()
      expect(reviewRunNow()?.decided).toEqual({})
      expect(logError).toHaveBeenCalled()
      expect(screen.getByTestId('review-run-position')).toHaveTextContent('1 de 2')
      expect(screen.getByTestId('review-run-leave')).toHaveAttribute('data-failed', 'true')
    })

    // The decision is told once To review has it, and ⌘Z right after D is for it already.
    describe('with a Leave still being written', () => {
      const leaving = async () => {
        let answer = (_taken: boolean): void => {}
        const list = await leaveFirst([
          item('102', { kind: 'cueJump', ms: 48 }),
          item('103', { kind: 'split' }),
        ])
        key('ArrowRight')
        list.show('102')
        await waitFor(() =>
          expect(screen.getByTestId('review-run-position')).toHaveTextContent('2 de 3'),
        )
        await waitFor(() => expect(screen.getByTestId('review-run-leave')).toBeEnabled())
        const accept = vi.mocked(window.api.gridReviews.accept)
        accept.mockClear()
        accept.mockImplementationOnce(
          () =>
            new Promise<boolean>((resolve, reject) => {
              answer = (taken) => (taken ? resolve(true) : reject(new Error('disk')))
            }),
        )
        key('d')
        await waitFor(() => expect(accept).toHaveBeenCalledOnce())
        return { ...list, answer: (taken: boolean) => act(async () => answer(taken)) }
      }

      it('waits for it and takes it back, and not the decision of the track before', async () => {
        const { answer } = await leaving()
        undoKey()
        await settled()
        expect(reviewRunNow()?.decided).toEqual({ '101': 'left' })
        await answer(true)
        await waitFor(() => expect(window.api.gridReviews.add).toHaveBeenCalledOnce())
        await settled()
        expect(reviewRunNow()?.decided).toEqual({ '101': 'left' })
      })

      // Counted again, the ⌘Z after them would be for the second press, which decides nothing.
      it('takes it back when D was pressed twice, as the second press adds nothing', async () => {
        const { answer } = await leaving()
        key('d')
        undoKey()
        await answer(true)
        await waitFor(() => expect(window.api.gridReviews.add).toHaveBeenCalledOnce())
        expect(window.api.gridReviews.accept).toHaveBeenCalledOnce()
        await settled()
        expect(reviewRunNow()?.decided).toEqual({ '101': 'left' })
      })

      it('leaves an Accept pressed meanwhile without effect, as the track is decided', async () => {
        arrive(item('101', { kind: 'split' }, PROPOSAL), { more: [item('102', { kind: 'split' })] })
        await maximize()
        await enabled('review-run-accept')
        let answer = (): void => {}
        const accept = vi.mocked(window.api.gridReviews.accept)
        accept.mockImplementationOnce(
          () =>
            new Promise<boolean>((resolve) => {
              answer = () => resolve(true)
            }),
        )
        key('d')
        await waitFor(() => expect(accept).toHaveBeenCalledOnce())
        key('a')
        await settled()
        expect(window.api.cues.save).not.toHaveBeenCalled()
        await act(async () => answer())
        await waitFor(() => expect(reviewRunNow()?.decided).toEqual({ '101': 'left' }))
      })

      // The arrows leave the track and come back to it with an editor mounted anew.
      it('leaves an Accept pressed after going to the next track and back without effect too', async () => {
        const list = arrive(item('101', { kind: 'split' }, PROPOSAL), {
          more: [item('102', { kind: 'split' })],
        })
        await maximize()
        await enabled('review-run-accept')
        let answer = (): void => {}
        const accept = vi.mocked(window.api.gridReviews.accept)
        accept.mockImplementationOnce(
          () =>
            new Promise<boolean>((resolve) => {
              answer = () => resolve(true)
            }),
        )
        key('d')
        await waitFor(() => expect(accept).toHaveBeenCalledOnce())
        key('ArrowRight')
        list.show('102')
        await waitFor(() =>
          expect(screen.getByTestId('review-run-position')).toHaveTextContent('2 de 2'),
        )
        key('ArrowLeft')
        list.show('101')
        await waitFor(() =>
          expect(screen.getByTestId('review-run-position')).toHaveTextContent('1 de 2'),
        )
        await enabled('review-run-accept')
        key('a')
        key('d')
        await settled()
        expect(window.api.cues.save).not.toHaveBeenCalled()
        expect(accept).toHaveBeenCalledOnce()
        await act(async () => answer())
        await waitFor(() => expect(reviewRunNow()?.decided).toEqual({ '101': 'left' }))
      })

      it('takes nothing older back when it could not be written', async () => {
        const { answer } = await leaving()
        undoKey()
        await answer(false)
        await settled()
        expect(reviewRunNow()?.decided).toEqual({ '101': 'left' })
      })
    })
  })

  // Both write to the program and to To review: together, one could go over what the other is
  // still putting in place.
  describe('with an undo still writing', () => {
    const slowUndo = () => {
      let finish = (): void => {}
      queueUndo(
        () =>
          new Promise<void>((resolve) => {
            finish = resolve
          }),
      )
      return () => act(async () => finish())
    }
    const settled = () => act(() => new Promise((r) => setTimeout(r, 50)))
    const leave = async (contentId: string) => {
      await waitFor(() => expect(screen.getByTestId('review-run-leave')).toBeEnabled())
      key('d')
      await waitFor(() => expect(reviewRunNow()?.decided[contentId]).toBe('left'))
    }
    const twoLeft = async () => {
      const { show } = arrive(item('101', { kind: 'cueJump', ms: 48 }), {
        more: [item('102', { kind: 'cueJump', ms: 48 }), item('103', { kind: 'split' })],
      })
      await maximize()
      await leave('101')
      key('ArrowRight')
      show('102')
      await waitFor(() =>
        expect(screen.getByTestId('review-run-position')).toHaveTextContent('2 de 3'),
      )
      await leave('102')
      return { show }
    }

    it.each([
      ['⌘Z', () => key('z', { metaKey: true })],
      ['the Undo of the run', () => fireEvent.click(screen.getByTestId('review-run-undo'))],
    ])('takes a decision back with %s only once that undo has ended', async (_, undo) => {
      await twoLeft()
      const finish = slowUndo()
      undo()
      await settled()
      expect(window.api.gridReviews.add).not.toHaveBeenCalled()
      await finish()
      await waitFor(() => expect(reviewRunNow()?.decided).toEqual({ '101': 'left' }))
    })

    it.each([
      [
        '⌘Z',
        () =>
          fireEvent.keyDown(document.activeElement ?? document.body, { key: 'z', metaKey: true }),
      ],
      ['the Undo of the run', () => fireEvent.click(screen.getByTestId('review-run-undo'))],
    ])(
      'waits too with %s while the next track arrives, with no editor to press it in',
      async (_, undo) => {
        await twoLeft()
        key('ArrowRight')
        await waitFor(() => expect(screen.queryByTestId('cue-detail')).not.toBeInTheDocument())
        const finish = slowUndo()
        undo()
        await settled()
        expect(window.api.gridReviews.add).not.toHaveBeenCalled()
        await finish()
        await waitFor(() => expect(reviewRunNow()?.decided).toEqual({ '101': 'left' }))
      },
    )

    it('takes back one decision a press once their turn comes', async () => {
      await twoLeft()
      const finish = slowUndo()
      key('z', { metaKey: true })
      key('z', { metaKey: true })
      await finish()
      await waitFor(() => expect(reviewRunNow()?.decided).toEqual({}))
    })

    // The editor the press was made in is gone by then, and with it whatever it had to say.
    describe('and the DJ gone on to another track', () => {
      const mark = () => screen.getByTestId('review-run-not-back')
      const undoOnTheNext = async (put: { skipped: string[]; failed: boolean }) => {
        const { show } = arrive(item('101', { kind: 'split' }, PROPOSAL), {
          more: [
            item('102', { kind: 'cueJump', ms: 48 }),
            item('103', { kind: 'cueJump', ms: 48 }),
          ],
        })
        vi.mocked(putGridsBack).mockResolvedValueOnce({ back: [], ...put })
        await maximize()
        await enabled('review-run-accept')
        key('a')
        await waitFor(() => expect(reviewRunNow()?.decided['101']).toBe('accepted'))
        const finish = slowUndo()
        key('z', { metaKey: true })
        key('ArrowRight')
        return { finish, show }
      }

      it.each([
        [
          'cannot be put back',
          { skipped: ['101'], failed: false },
          '1 no se pudo devolver porque cambió después',
        ],
        [
          'fails to be put back',
          { skipped: [], failed: true },
          'No se pudo deshacer. Los cues siguen guardados',
        ],
      ])('says on that track that a grid %s, until the next decision', async (_, put, says) => {
        const { finish, show } = await undoOnTheNext(put)
        show('102')
        await waitFor(() => expect(screen.getByTestId('review-run-leave')).toBeEnabled())
        await finish()
        await waitFor(() => expect(mark()).toBeVisible())
        expect(mark()).not.toHaveClass('invisible')
        expect(mark()).toHaveAccessibleName(says)
        expect(screen.queryByTestId('cues-save-failed')).toBeNull()
        key('d')
        await waitFor(() => expect(reviewRunNow()?.decided['102']).toBe('left'))
        expect(mark()).toHaveClass('invisible')
      })

      it('says it while the next track arrives, and in its editor after', async () => {
        const { finish, show } = await undoOnTheNext({ skipped: ['101'], failed: false })
        await waitFor(() => expect(screen.queryByTestId('cue-detail')).not.toBeInTheDocument())
        await finish()
        await waitFor(() => expect(mark()).not.toHaveClass('invisible'))
        expect(mark().parentElement).not.toHaveClass('invisible')
        show('102')
        await waitFor(() => expect(screen.getByTestId('cue-detail')).toBeInTheDocument())
        expect(mark()).not.toHaveClass('invisible')
      })

      it('takes the mark away once a second try puts the grid back', async () => {
        const { finish, show } = await undoOnTheNext({ skipped: ['101'], failed: false })
        await finish()
        show('102')
        await waitFor(() => expect(screen.getByTestId('cue-detail')).toBeInTheDocument())
        await waitFor(() => expect(mark()).not.toHaveClass('invisible'))
        vi.mocked(putGridsBack).mockResolvedValueOnce({ back: ['101'], skipped: [], failed: false })
        fireEvent.click(screen.getByTestId('review-run-undo'))
        await waitFor(() => expect(reviewRunNow()?.decided).toEqual({}))
        expect(mark()).toHaveClass('invisible')
      })
    })

    // The press was for the track before it, and that one is under a newer decision now.
    it('leaves alone a decision taken after the press', async () => {
      const { show } = arrive(item('101', { kind: 'cueJump', ms: 48 }), {
        more: [item('102', { kind: 'cueJump', ms: 48 }), item('103', { kind: 'split' })],
      })
      await maximize()
      await leave('101')
      const finish = slowUndo()
      key('z', { metaKey: true })
      key('ArrowRight')
      show('102')
      await waitFor(() =>
        expect(screen.getByTestId('review-run-position')).toHaveTextContent('2 de 3'),
      )
      await leave('102')
      await finish()
      await settled()
      expect(reviewRunNow()?.decided).toEqual({ '101': 'left', '102': 'left' })
    })
  })

  // rekordbox's own analysis keeps each beat floored to the millisecond, and a save writes it
  // rounded: the grid ⌘Z put back read as another tempo in the ninth decimal, and the track came
  // back with nothing to accept although the program held the very grid the proposal was of.
  it('offers the proposal again once the program holds the grid it was of, however it rounded it', async () => {
    const floored = gridBeats({ bpm: 120.0003, anchorMs: 0.4 }, 400000).map(({ ms, beat }) => ({
      ms: Math.floor(ms),
      beat,
    }))
    const was = editableGridOf(floored) as EditableGrid
    const back = editableGridOf(
      gridBeats(was, 400000).map(({ ms, beat }) => ({ ms: Math.round(ms), beat })),
    )
    expect(sameGrid(was, back)).toBe(false)
    const { client } = arrive(item('101', { kind: 'split' }), {
      read: { ...READ, grid: floored },
    })
    await maximize()
    await enabled('review-run-accept')
    const putBack = gridBeats(was, 400000).map(({ ms, beat }) => ({ ms: Math.round(ms), beat }))
    vi.mocked(window.api.cues.trackCues).mockImplementation(async (id) => ({
      ...READ,
      contentId: id,
      grid: putBack,
      fingerprint: 'f1',
      gridFingerprint: 'g1',
    }))
    await act(() => client.invalidateQueries({ queryKey: trackCuesQuery('101').queryKey }))
    await waitFor(() =>
      expect(client.getQueryData<TrackCues>(trackCuesQuery('101').queryKey)?.fingerprint).toBe(
        'f1',
      ),
    )
    await act(() => new Promise((r) => setTimeout(r, 50)))
    expect(screen.getByTestId('review-run-accept')).toBeEnabled()
  })

  // The grid is back in the program: the mark beside Undo said the cues were still saved.
  it.each([
    ['in its editor', () => key('z', { metaKey: true })],
    [
      'while the next track arrives',
      () => {
        key('ArrowRight')
        fireEvent.keyDown(document.body, { key: 'z', metaKey: true })
      },
    ],
  ])('takes back %s a grid whose entry could not be written, and says so', async (_, undo) => {
    const { line } = arrive(item('101', { kind: 'split' }, PROPOSAL), {
      more: [item('102', { kind: 'split' })],
    })
    vi.mocked(putGridsBack).mockResolvedValueOnce({ back: ['101'], skipped: [], failed: false })
    vi.mocked(window.api.gridReviews.add).mockResolvedValue(false)
    await maximize()
    await enabled('review-run-accept')
    key('a')
    await waitFor(() => expect(reviewRunNow()?.advancing).toBe(true))
    undo()
    await waitFor(() => expect(reviewRunNow()?.decided).toEqual({}))
    expect(line.getState().message).toMatchObject({
      text: 'No ha vuelto a Para revisar · Track 101',
      tone: 'warn',
    })
  })

  // Review Focus 5: the program no longer holds what was saved, so nothing is given back and the
  // decision stays, said beside Undo.
  it('keeps the decision and says so when the grid cannot be put back', async () => {
    arrive(item('101', { kind: 'split' }, PROPOSAL), { more: [item('102', { kind: 'split' })] })
    vi.mocked(putGridsBack).mockResolvedValueOnce({ back: [], skipped: ['101'], failed: false })
    await maximize()
    await enabled('review-run-accept')
    key('a')
    await waitFor(() => expect(reviewRunNow()?.advancing).toBe(true))
    key('z', { metaKey: true })
    await waitFor(() =>
      expect(screen.getByTestId('review-run-not-back')).not.toHaveClass('invisible'),
    )
    expect(reviewRunNow()?.decided['101']).toBe('accepted')
    expect(window.api.gridReviews.add).not.toHaveBeenCalled()
  })

  // Review Focus 4
  it('does not accept with an A typed in the BPM field', async () => {
    arrive(item('101', { kind: 'split' }, PROPOSAL))
    await maximize()
    await enabled('review-run-accept')
    fireEvent.click(screen.getByTestId('cues-grid-bpm'))
    fireEvent.keyDown(screen.getByTestId('cues-grid-bpm-input'), { key: 'a' })
    await new Promise((r) => setTimeout(r, 50))
    expect(window.api.cues.save).not.toHaveBeenCalled()
    expect(reviewRunNow()?.decided).toEqual({})
  })

  it('steps tracks with ← and → without deciding, and keeps ↓ from the list', async () => {
    const { onStepTrack, show } = arrive(item('101', { kind: 'split' }, PROPOSAL), {
      more: [item('102', { kind: 'split' })],
    })
    await maximize()
    key('ArrowRight')
    expect(reviewRunNow()).toMatchObject({ at: 1, decided: {} })
    show('102')
    await waitFor(() => expect(screen.getByTestId('cues-editor')).toBeInTheDocument())
    key('ArrowLeft')
    expect(reviewRunNow()?.at).toBe(0)
    show('101')
    await waitFor(() => expect(screen.getByTestId('cues-editor')).toBeInTheDocument())
    expect(key('ArrowDown')).toBe(false)
    expect(key('j')).toBe(false)
    expect(onStepTrack).not.toHaveBeenCalled()
  })

  // Saving and stepping would leave the queue for the next row of the list.
  it('saves with ⌘S and stays on the track under review', async () => {
    const { onStepTrack } = arrive(item('101', { kind: 'cueJump', ms: 48 }), {
      saveThen: 'next',
    })
    await maximize()
    key('m')
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    key('s', { metaKey: true })
    await waitFor(() => expect(window.api.cues.save).toHaveBeenCalledTimes(1))
    await new Promise((r) => setTimeout(r, 50))
    expect(onStepTrack).not.toHaveBeenCalled()
  })

  // Save and next from the menu stepped the list, which ended the run, and kept «next» as the
  // DJ's choice for every save after it.
  it('saves and stays from the save menu’s save and next, and keeps the DJ’s choice as it was', async () => {
    const { onStepTrack, onSaveThen } = arrive(item('101', { kind: 'cueJump', ms: 48 }))
    await maximize()
    key('m')
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('cues-save-more'))
    fireEvent.click(await screen.findByTestId('cues-save-mode-next'))
    await waitFor(() => expect(window.api.cues.save).toHaveBeenCalledTimes(1))
    await new Promise((r) => setTimeout(r, 50))
    expect(onStepTrack).not.toHaveBeenCalled()
    expect(onSaveThen).not.toHaveBeenCalled()
  })

  // ⌘S took the track off To review and the run went on offering Accept on it. Saved by hand,
  // the track is answered: as untouched when only its cues were saved, as squared when its grid
  // was, and either counts at the end and can be undone.
  it('takes a save by hand of the cues alone as the track left untouched', async () => {
    arrive(item('101', { kind: 'cueJump', ms: 48 }), { more: [item('102', { kind: 'split' })] })
    await maximize()
    key('m')
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    key('s', { metaKey: true })
    await waitFor(() => expect(reviewRunNow()?.decided['101']).toBe('left'))
    expect(window.api.cues.save).toHaveBeenCalledTimes(1)
  })

  // Ruling: ⌘S saves and stays, as it does in the editor; the run moving on by itself took the
  // DJ off a track they were still working on.
  it('counts a save by hand without moving on by itself', async () => {
    arrive(item('101', { kind: 'cueJump', ms: 48 }), { more: [item('102', { kind: 'split' })] })
    await maximize()
    key('m')
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    key('s', { metaKey: true })
    await waitFor(() => expect(reviewRunNow()?.decided['101']).toBe('left'))
    expect(reviewRunNow()?.advancing).toBe(false)
    await new Promise((r) => setTimeout(r, 800))
    expect(reviewRunNow()?.at).toBe(0)
  })

  const slotKinds = () => {
    const kinds: string[] = []
    const seen = () => {
      const kind = screen.queryByTestId('cues-grid-auto-slot')?.getAttribute('data-kind') ?? 'none'
      if (kinds.at(-1) !== kind) kinds.push(kind)
    }
    seen()
    const watch = new MutationObserver(seen)
    watch.observe(document.body, { subtree: true, childList: true, attributes: true })
    return { kinds, stop: () => watch.disconnect() }
  }

  // The slot went through «measuring» for some 70 ms between the save by hand and what it
  // decided: the program's queue, once it wrote, has every reading of the track read again, and
  // the fit waited for the fine wave read anew. Nothing in between is drawn.
  it('tells a save by hand as decided with nothing in between', async () => {
    arrive(item('101', { kind: 'cueJump', ms: 48 }), {
      more: [item('102', { kind: 'split' })],
      save: (client) => async (reqs) => {
        const r = reqs[0]
        const now = savedRead({ ...READ, contentId: r.contentId }, r)
        client.setQueryData(trackCuesQuery(r.contentId).queryKey, now)
        vi.mocked(window.api.cues.trackCues).mockImplementation(async () => now)
        window.api.cues.waveFine = vi.fn<Api['cues']['waveFine']>(
          () => new Promise((resolve) => setTimeout(() => resolve(null), 60)),
        )
        void Promise.all(rereadTrackFileQueries(client, r.contentId))
        await new Promise((resolve) => setTimeout(resolve, 20))
        return { skipped: [] }
      },
    })
    await maximize()
    key('m')
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    await new Promise((r) => setTimeout(r, 50))
    const slot = slotKinds()
    key('s', { metaKey: true })
    await waitFor(() => expect(reviewRunNow()?.decided['101']).toBe('left'))
    await new Promise((r) => setTimeout(r, 100))
    slot.stop()
    expect(slot.kinds.slice(1)).toEqual(['untouched'])
  })

  // Accepted, the run moved on before the list put the next track on screen, and the slot of
  // the one left told «adjusted» for a frame under the next one's header.
  it('draws nothing of the track left while the next one comes on screen', async () => {
    const { show } = arrive(item('101', { kind: 'split' }, PROPOSAL), {
      more: [item('102', { kind: 'split' }, PROPOSAL)],
    })
    await maximize()
    await enabled('review-run-accept')
    const slot = slotKinds()
    key('a')
    await waitFor(() => expect(reviewRunNow()?.advancing).toBe(true))
    await waitFor(() => expect(reviewRunNow()?.at).toBe(1), { timeout: 2000 })
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.getByTestId('review-run-accept')).toHaveAttribute('aria-busy', 'true')
    show('102')
    await enabled('review-run-accept')
    slot.stop()
    expect(slot.kinds).not.toContain('adjusted')
  })

  // With the next track still arriving there was no editor to take the run's keys: ← → and ⌘Z
  // did nothing, and ↓ or j reached the list, moved the selection and ended the run unasked.
  it('answers the run’s keys while the next track arrives, and keeps the list’s from the list', async () => {
    arrive(item('101', { kind: 'cueJump', ms: 48 }), {
      more: [item('102', { kind: 'split' }), item('103', { kind: 'split' })],
    })
    await maximize()
    await waitFor(() => expect(screen.getByTestId('review-run-leave')).toBeEnabled())
    key('d')
    await waitFor(() => expect(reviewRunNow()?.advancing).toBe(true))
    key('ArrowRight')
    expect(reviewRunNow()?.at).toBe(1)
    await waitFor(() => expect(screen.queryByTestId('cue-detail')).not.toBeInTheDocument())
    const reached = vi.fn()
    window.addEventListener('keydown', reached)
    try {
      const press = (k: string, more: Partial<KeyboardEventInit> = {}) =>
        fireEvent.keyDown(document.activeElement ?? document.body, { key: k, ...more })
      for (const k of ['ArrowDown', 'ArrowUp', 'j', 'k', 'Home', 'End', 'a', 'd']) press(k)
      expect(reached).not.toHaveBeenCalled()
      expect(reviewRunNow()).toMatchObject({ at: 1, decided: { '101': 'left' } })
      press('ArrowRight')
      expect(reviewRunNow()?.at).toBe(2)
      press('ArrowLeft')
      expect(reviewRunNow()?.at).toBe(1)
      press('z', { metaKey: true })
      await waitFor(() => expect(reviewRunNow()).toMatchObject({ at: 0, decided: {} }))
      expect(reached).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener('keydown', reached)
    }
  })

  // ⌘Z takes back the run's decision, not the cues the DJ saved: the track came back with its
  // entry and nothing to accept, the proposal judged on the cues before the save.
  it('judges a track again on the cues saved by hand once ⌘Z takes the save’s decision back', async () => {
    arrive(item('101', { kind: 'split' }, PROPOSAL), { more: [item('102', { kind: 'split' })] })
    await maximize()
    await enabled('review-run-accept')
    key('m')
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    key('s', { metaKey: true })
    await waitFor(() => expect(reviewRunNow()?.decided['101']).toBe('left'))
    const judgedBefore = judged.mock.calls.length
    await waitFor(() => expect(screen.queryByTestId('cues-unsaved')).not.toBeInTheDocument())
    key('z', { metaKey: true })
    await waitFor(() => expect(reviewRunNow()).toMatchObject({ at: 0, decided: {} }))
    expect(window.api.gridReviews.add).toHaveBeenCalled()
    await enabled('review-run-accept')
    expect(judged.mock.calls.length).toBeGreaterThan(judgedBefore)
    const cuesJudged = judged.mock.calls.at(-1)?.[0].draft.cues.map((c) => c.ms)
    expect(cuesJudged).toHaveLength(2)
    expect(window.api.cues.save).toHaveBeenCalledTimes(1)
    expect((await screen.findAllByTestId('cue-detail-grid-before')).length).toBeGreaterThan(0)
  })

  it('takes a save by hand of a grid moved as the track squared, with the way back', async () => {
    arrive(item('101', { kind: 'cueJump', ms: 48 }), { more: [item('102', { kind: 'split' })] })
    await maximize()
    fireEvent.click(screen.getByTestId('cues-grid-bpm'))
    const input = screen.getByTestId('cues-grid-bpm-input')
    fireEvent.change(input, { target: { value: '121' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    key('s', { metaKey: true })
    await waitFor(() => expect(reviewRunNow()?.decided['101']).toBe('accepted'))
    expect(reviewRunNow()?.history[0].before).toMatchObject({
      contentId: '101',
      grid: PROGRAM_GRID,
    })
  })

  it('puts the grid saved by hand back with ⌘Z, as it does for an Accept', async () => {
    arrive(item('101', { kind: 'cueJump', ms: 48 }), { more: [item('102', { kind: 'split' })] })
    await maximize()
    fireEvent.click(screen.getByTestId('cues-grid-bpm'))
    const input = screen.getByTestId('cues-grid-bpm-input')
    fireEvent.change(input, { target: { value: '121' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(screen.getByTestId('cues-unsaved')).toBeInTheDocument())
    key('s', { metaKey: true })
    await waitFor(() => expect(reviewRunNow()?.decided['101']).toBe('accepted'))
    await waitFor(() => expect(screen.queryByTestId('cues-unsaved')).not.toBeInTheDocument())
    key('z', { metaKey: true })
    await waitFor(() => expect(reviewRunNow()).toMatchObject({ decided: {} }))
    expect(vi.mocked(putGridsBack).mock.calls.at(-1)?.[3][0]).toMatchObject({
      contentId: '101',
      grid: PROGRAM_GRID,
    })
  })

  it('stops what plays when it moves to the next track', async () => {
    const { show } = arrive(item('101', { kind: 'split' }, PROPOSAL), {
      more: [item('102', { kind: 'split' })],
    })
    await maximize()
    key(' ')
    act(() => audios[0].onloadedmetadata?.())
    await waitFor(() => expect(audios[0].play).toHaveBeenCalled())
    const paused = audios[0].pause.mock.calls.length
    key('ArrowRight')
    show('102')
    await waitFor(() => expect(audios[0].pause.mock.calls.length).toBeGreaterThan(paused))
  })

  it('closes the full screen from its ✕, which ends the run in the app', async () => {
    arrive(item('101', { kind: 'split' }, PROPOSAL))
    await maximize()
    fireEvent.click(screen.getByTestId('review-run-exit'))
    await waitFor(() =>
      expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'false'),
    )
  })

  it('puts the run’s header and bar in place of the editor’s, and the bar under the wave', async () => {
    arrive(item('101', { kind: 'split' }, PROPOSAL))
    await maximize()
    expect(screen.queryByTestId('cues-header')).not.toBeInTheDocument()
    expect(screen.getByTestId('review-run-header')).toHaveTextContent('Track 101')
    const bar = screen.getByTestId('review-run-bar')
    expect(screen.getByTestId('cue-detail').compareDocumentPosition(bar)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(screen.getByTestId('cues-actions')).toBeInTheDocument()
  })

  // Accept lays its grid as a draft while it saves, and the header gained «Sin guardar» and
  // «Descartar cambios»: at 1080 px in Spanish and German they pushed it past the pane, whose
  // scrollbar took 9 px off the whole editor. The actions hold the room of their widest state
  // from the start, and the reason's pill is what gives way to them.
  it('holds the header actions to the room of their widest state, before anything is unsaved', async () => {
    arrive(item('101', { kind: 'split' }, PROPOSAL))
    await maximize()
    await enabled('review-run-accept')
    expect(screen.queryByTestId('cues-unsaved')).not.toBeInTheDocument()
    const sizer = screen.getByTestId('cues-actions-sizer')
    expect(sizer).toHaveClass('invisible')
    expect(sizer).toHaveAttribute('aria-hidden', 'true')
    expect(sizer).toHaveTextContent(/^Guardar en rekordbox$/)
    expect(sizer.parentElement).toContainElement(screen.getByTestId('cues-actions'))
    expect(screen.getByTestId('review-run-pill-slot')).not.toHaveClass('shrink-0')
    expect(screen.getByTestId('review-run-pill-slot')).toHaveClass('min-w-0')
  })

  // At 1080 px in German the words «Nicht gespeichert» and «Änderungen verwerfen» held 487 px
  // of the header for a state seen only with work unsaved, and cut the pill's reason to 154 px.
  // In the run they are the folded header's dot and icon, each a fixed box, so the room held is
  // the widest real state and Save is the only word in it, in every language.
  it.each([
    ['es', 'Sin guardar', 'Descartar cambios', 'Guardar en rekordbox'],
    ['de', 'Nicht gespeichert', 'Änderungen verwerfen', 'In rekordbox speichern'],
  ])(
    'tells unsaved work in the run with a dot and Discard with an icon in %s',
    async (lang, unsaved, discard, save) => {
      await i18n.changeLanguage(lang)
      try {
        arrive(item('101', { kind: 'split' }, PROPOSAL), { keptDraft: true })
        await maximize()
        const mark = await screen.findByTestId('cues-unsaved')
        expect(mark).toHaveClass('h-1.5', 'w-1.5')
        expect(mark).toHaveTextContent(unsaved)
        expect(mark.firstElementChild).toHaveClass('sr-only')
        const discardButton = screen.getByTestId('cues-undo')
        expect(discardButton).toHaveAccessibleName(discard)
        expect(discardButton).toHaveClass('h-8', 'w-8')
        expect(discardButton.querySelector('svg')).not.toBeNull()
        const sizer = screen.getByTestId('cues-actions-sizer')
        expect(sizer.textContent).toBe(save)
        const boxes = [...sizer.children].map((c) => c.className)
        expect(boxes.slice(0, 3)).toEqual([
          expect.stringContaining('h-1.5 w-1.5'),
          expect.stringContaining('h-8 w-8'),
          expect.stringContaining('h-8 w-8'),
        ])
      } finally {
        await i18n.changeLanguage('es')
      }
    },
  )

  // The dot no longer says its words, and the icon beside it tells its own on hover: a DJ who
  // points at the amber dot must learn what it means the same way.
  it('tells what the dot of unsaved work means on hover, as Discard beside it does', async () => {
    arrive(item('101', { kind: 'split' }, PROPOSAL), { keptDraft: true })
    await maximize()
    const mark = await screen.findByTestId('cues-unsaved')
    fireEvent.pointerEnter(mark)
    expect(await screen.findByRole('tooltip')).toHaveTextContent(/^Sin guardar$/)
    expect(mark).toHaveClass('h-1.5', 'w-1.5')
  })

  // Their words held 487 px of the full editor's heading in German: at 1080 px the title was left
  // with 47 beside the line of the last thing done.
  it.each([
    ['es', 'Sin guardar', 'Descartar cambios'],
    ['de', 'Nicht gespeichert', 'Änderungen verwerfen'],
  ])(
    'tells them with the same dot and icon in the full editor outside a run in %s',
    async (lang, unsaved, discard) => {
      await i18n.changeLanguage(lang)
      try {
        arrive(item('101', { kind: 'split' }, PROPOSAL), { keptDraft: true })
        await maximize()
        act(() => endReviewRun())
        const heading = within(await screen.findByTestId('cues-header'))
        const mark = heading.getByTestId('cues-unsaved')
        expect(mark).toHaveClass('h-1.5', 'w-1.5')
        expect(mark.firstElementChild).toHaveClass('sr-only')
        expect(mark).toHaveTextContent(unsaved)
        fireEvent.pointerEnter(mark)
        expect(await screen.findByRole('tooltip')).toHaveTextContent(unsaved)
        fireEvent.pointerLeave(mark)
        const button = heading.getByTestId('cues-undo')
        expect(button).toHaveAccessibleName(discard)
        expect(button).toHaveTextContent('')
        fireEvent.pointerEnter(button)
        await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(discard))
      } finally {
        await i18n.changeLanguage('es')
      }
    },
  )

  // Outside a run Discard already gave them back. Lost here, the DJ had to look for them again.
  it('gives the accepted suggestions back on Discard', async () => {
    keepAutoMark('101', { kind: 'proposed', proposals: [{ ms: 64000, sure: true, quietBars: 8 }] })
    arrive(item('101', { kind: 'split' }))
    await maximize()
    const waiting = () => screen.queryAllByTestId(/^cue-wave-proposal-/)
    const marked = () => screen.queryAllByTestId(/^cue-wave-(hot|call)-/).length
    const before = marked()
    await waitFor(() => expect(waiting()).toHaveLength(1))
    fireEvent.click(await screen.findByTestId('cues-auto-accept'))
    await waitFor(() => expect(waiting()).toHaveLength(0))
    expect(marked()).toBeGreaterThan(before)
    fireEvent.click(await screen.findByTestId('cues-undo'))
    await waitFor(() => expect(waiting()).toHaveLength(1))
    expect(marked()).toBe(before)
    expect(autoMarkOf('101')).toMatchObject({ kind: 'proposed', proposals: [{ ms: 64000 }] })
  })

  // Arriving is a state like the others: the header and bar are there before the track is read.
  it('holds the run’s header and bar while the next track is still being read', async () => {
    const { show } = arrive(item('101', { kind: 'split' }, PROPOSAL), {
      more: [item('102', { kind: 'split' })],
    })
    const cues = vi.mocked(window.api.cues.trackCues)
    const real = cues.getMockImplementation()
    cues.mockImplementation((id) => (id === '102' || !real ? new Promise(() => {}) : real(id)))
    await maximize()
    act(() => dispatchRun({ type: 'step', dir: 1 }))
    show('102')
    expect(await screen.findByTestId('cues-skeleton')).toHaveAttribute('data-maximized', 'true')
    expect(screen.getByTestId('review-run-header')).toBeInTheDocument()
    expect(screen.getByTestId('review-run-position')).toHaveTextContent('2 de 2')
    expect(screen.getByTestId('review-run-accept')).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByTestId('review-run-bar')).toBeInTheDocument()
    expect(screen.getByTestId('cues-actions-sizer')).toHaveTextContent(/^Guardar en rekordbox$/)
  })

  // On the last track, still being read, → left the run on «2 de 2» with the skeleton up.
  it('goes to the summary with → from the last track while it is still being read', async () => {
    const { show } = arrive(item('101', { kind: 'split' }, PROPOSAL), {
      more: [item('102', { kind: 'split' })],
    })
    const cues = vi.mocked(window.api.cues.trackCues)
    const real = cues.getMockImplementation()
    let answer: () => void = () => {}
    const answered = new Promise<void>((resolve) => {
      answer = resolve
    })
    cues.mockImplementation(async (id) => {
      if (id === '102') await answered
      return real ? real(id) : null
    })
    await maximize()
    act(() => dispatchRun({ type: 'step', dir: 1 }))
    show('102')
    expect(await screen.findByTestId('cues-skeleton')).toBeInTheDocument()
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'ArrowRight' })
    expect(reviewRunNow()?.at).toBe(2)
    expect(await screen.findByTestId('review-run-end')).toBeInTheDocument()
    expect(screen.getByTestId('review-run-header')).toBeInTheDocument()
    expect(screen.getByTestId('review-run-accept')).not.toHaveAttribute('aria-busy')
    expect(screen.getByTestId('review-run-accept')).toBeDisabled()
    // The summary reached before the track was read showed the skeleton's grey blocks around
    // it; it looks the same however it is reached, the blocks out of sight in their room.
    const skeleton = screen.getByTestId('cues-skeleton')
    expect(skeleton).toHaveAttribute('data-run-end', 'true')
    const childOf = (testid: string) =>
      [...skeleton.children].find((c) => c.contains(screen.getByTestId(testid))) as HTMLElement
    for (const kept of ['review-run-header', 'review-run-end', 'review-run-bar'])
      expect(childOf(kept)).toHaveAttribute('data-run-keep')
    expect(childOf('cues-skeleton-strip')).not.toHaveAttribute('data-run-keep')
    answer()
    await waitFor(() => expect(screen.getByTestId('cues-editor')).toBeInTheDocument())
    expect(screen.getByTestId('review-run-end')).toBeInTheDocument()
  })

  it('slides the next track in from the side it comes from, and only fades it with reduced motion', async () => {
    const animate = vi.fn()
    Element.prototype.animate = animate as unknown as Element['animate']
    try {
      const { show } = arrive(item('101', { kind: 'split' }, PROPOSAL), {
        more: [item('102', { kind: 'split' })],
      })
      await maximize()
      act(() => dispatchRun({ type: 'step', dir: 1 }))
      show('102')
      await waitFor(() => expect(animate).toHaveBeenCalled())
      expect(animate.mock.calls[0][0][0]).toMatchObject({ transform: 'translateX(16px)' })
      expect(animate.mock.calls[0][1]).toMatchObject({ duration: 120 })
      animate.mockClear()
      vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce') }))
      act(() => dispatchRun({ type: 'step', dir: -1 }))
      show('101')
      await waitFor(() => expect(animate).toHaveBeenCalled())
      for (const [frames] of animate.mock.calls)
        for (const frame of frames) expect(frame).not.toHaveProperty('transform')
    } finally {
      delete (Element.prototype as { animate?: unknown }).animate
    }
  })

  // The focus stays on the editor through the whole run, and at its end the only thing to do is
  // on the summary: Tab was taken as one more key of the editor, and nothing answered it.
  it('takes Tab at the summary to its first button, and lets it go on from there', async () => {
    arrive(item('101', { kind: 'cueJump', ms: 48 }))
    await maximize()
    act(() => dispatchRun({ type: 'step', dir: 1 }))
    const exit = await screen.findByTestId('review-run-end-exit')
    screen.getByTestId('cues-editor').focus()
    key('Tab')
    expect(exit).toHaveFocus()
    expect(fireEvent.keyDown(exit, { key: 'Tab' })).toBe(true)
    expect(fireEvent.keyDown(exit, { key: 'Tab', shiftKey: true })).toBe(true)
  })

  it('sums up the run at its end, with nothing of the editor to act on behind it', async () => {
    arrive(item('101', { kind: 'cueJump', ms: 48 }))
    await maximize()
    await waitFor(() => expect(screen.getByTestId('review-run-leave')).toBeEnabled())
    key('d')
    await waitFor(() => expect(reviewRunNow()?.advancing).toBe(true))
    key('x')
    expect(await screen.findByTestId('review-run-end')).toHaveTextContent(
      '1 revisada · 1 sin tocar',
    )
    expect(screen.getByTestId('review-run-position')).toHaveTextContent('1 de 1')
    expect(screen.getByTestId('review-run-name')).toHaveClass('invisible')
    expect(screen.getByTestId('review-run-accept')).toBeDisabled()
    expect(screen.getByTestId('review-run-leave')).toBeDisabled()
    expect(screen.getByTestId('review-run-next')).toBeDisabled()
    expect(screen.getByTestId('review-run-prev')).toBeEnabled()
    expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-run-end', 'true')
    key(' ')
    act(() => {
      for (const a of audios) a.onloadedmetadata?.()
    })
    await new Promise((r) => setTimeout(r, 50))
    expect(audios.every((a) => a.play.mock.calls.length === 0)).toBe(true)
    key('ArrowLeft')
    await waitFor(() => expect(screen.queryByTestId('review-run-end')).not.toBeInTheDocument())
    expect(screen.getByTestId('cue-detail')).toBeInTheDocument()
  })

  it('reads the next track of the run while the DJ looks at this one', async () => {
    arrive(item('101', { kind: 'split' }, PROPOSAL), { more: [item('102', { kind: 'split' })] })
    await maximize()
    await waitFor(() => expect(window.api.cues.trackCues).toHaveBeenCalledWith('102'))
    await waitFor(() =>
      expect(window.api.cues.gridAudit).toHaveBeenCalledWith('102', BEATS, 'high'),
    )
  })

  // Over audio on the network the next track's reading took the turns the one on screen waited
  // for: nothing is read ahead until the track on screen is heard.
  it('reads the next track only once the one on screen is heard', async () => {
    arrive(item('101', { kind: 'split' }, PROPOSAL), { more: [item('102', { kind: 'split' })] })
    const audit = vi.mocked(window.api.cues.gridAudit)
    const real = audit.getMockImplementation()
    let hear: () => void = () => {}
    const heard = new Promise<void>((resolve) => {
      hear = resolve
    })
    audit.mockImplementation(async (id, beats, ...rest) => {
      if (id === '101') await heard
      return real ? real(id, beats, ...rest) : null
    })
    await maximize()
    await waitFor(() => expect(audit).toHaveBeenCalledWith('101', BEATS, 'high'))
    await new Promise((r) => setTimeout(r, 100))
    expect(window.api.cues.trackCues).not.toHaveBeenCalledWith('102')
    hear()
    await waitFor(() => expect(window.api.cues.trackCues).toHaveBeenCalledWith('102'))
  })

  // Moving on fast left the hearings of every track passed waiting ahead of the one on screen.
  it('drops the hearings of the track it moves past, and of a read ahead no longer next', async () => {
    const { show } = arrive(item('101', { kind: 'split' }, PROPOSAL), {
      more: [item('102', { kind: 'split' }), item('103', { kind: 'split' })],
    })
    const stop = vi.fn<Api['cues']['stopHearing']>(async () => {})
    window.api.cues.stopHearing = stop
    await maximize()
    await waitFor(() => expect(window.api.cues.trackCues).toHaveBeenCalledWith('102'))
    act(() => dispatchRun({ type: 'step', dir: 1 }))
    show('102')
    await waitFor(() => expect(stop).toHaveBeenCalledWith('/m/101.wav'))
    expect(stop).not.toHaveBeenCalledWith('/m/102.wav')
    await waitFor(() => expect(window.api.cues.trackCues).toHaveBeenCalledWith('103'))
    stop.mockClear()
    act(() => dispatchRun({ type: 'step', dir: -1 }))
    show('101')
    await waitFor(() => expect(stop).toHaveBeenCalledWith('/m/103.wav'))
    expect(stop).not.toHaveBeenCalledWith('/m/102.wav')
  })

  // Accept mounts the editor anew, which is no longer heard for a moment: the read ahead of the
  // next track was dropped right when the DJ was about to land on it.
  it('keeps reading ahead the next track through an Accept', async () => {
    arrive(item('101', { kind: 'split' }, PROPOSAL), { more: [item('102', { kind: 'split' })] })
    const stop = vi.fn<Api['cues']['stopHearing']>(async () => {})
    window.api.cues.stopHearing = stop
    const cues = vi.mocked(window.api.cues.trackCues)
    const real = cues.getMockImplementation()
    let answer: () => void = () => {}
    const answered = new Promise<void>((resolve) => {
      answer = resolve
    })
    cues.mockImplementation(async (id) => {
      if (id === '102') await answered
      return real ? real(id) : null
    })
    await maximize()
    await enabled('review-run-accept')
    await waitFor(() => expect(cues).toHaveBeenCalledWith('102'))
    key('a')
    await waitFor(() => expect(reviewRunNow()?.decided['101']).toBe('accepted'))
    answer()
    await waitFor(() =>
      expect(window.api.cues.gridAudit).toHaveBeenCalledWith('102', BEATS, 'high'),
    )
    expect(stop).not.toHaveBeenCalledWith('/m/102.wav')
  })

  it('leaves and moves on while a hearing of the track never ends', async () => {
    arrive(item('101', { kind: 'split' }), { more: [item('102', { kind: 'cueJump', ms: 48 })] })
    vi.mocked(window.api.cues.gridAudit).mockImplementation(() => new Promise(() => {}))
    vi.mocked(window.api.cues.gridFit).mockImplementation(() => new Promise(() => {}))
    await maximize()
    expect(screen.getByTestId('review-run-accept')).toHaveAttribute('aria-busy', 'true')
    await waitFor(() => expect(screen.getByTestId('review-run-leave')).toBeEnabled())
    key('d')
    await waitFor(() => expect(reviewRunNow()?.decided['101']).toBe('left'))
    key('x')
    expect(reviewRunNow()?.at).toBe(1)
  })

  // A save over the network can take long: meanwhile the track is being decided, once.
  it('takes no second decision while an Accept saves', async () => {
    arrive(item('101', { kind: 'split' }, PROPOSAL), {
      save: () => () => new Promise(() => {}),
    })
    await maximize()
    await enabled('review-run-accept')
    key('a')
    await waitFor(() => expect(window.api.cues.save).toHaveBeenCalledTimes(1))
    expect(screen.getByTestId('review-run-accept')).toHaveAttribute('aria-busy', 'true')
    key('d')
    key('a')
    await new Promise((r) => setTimeout(r, 50))
    expect(window.api.gridReviews.accept).not.toHaveBeenCalled()
    expect(window.api.cues.save).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId('review-run-leave')).toBeDisabled()
  })

  it('reads nothing ahead on the last track of the run', async () => {
    arrive(item('101', { kind: 'split' }, PROPOSAL))
    await maximize()
    await enabled('review-run-accept')
    await new Promise((r) => setTimeout(r, 50))
    const asked = vi.mocked(window.api.cues.trackCues).mock.calls.map(([id]) => id)
    expect(asked.every((id) => id === '101')).toBe(true)
  })
})
