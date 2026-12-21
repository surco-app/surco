// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { startDraft } from '../../../shared/cueDraft'
import { MY_FLOW, ONE_AT_32 } from '../../../shared/cueFlows'
import { type EditableGrid, editableGridOf, type GridFit } from '../../../shared/gridEdit'
import type { GridAside, GridProposal, GridReviewEntry } from '../../../shared/gridReview'
import type { TrackCues } from '../../../shared/types'
import { resetEditorSections } from '../hooks/useEditorSections'
import { trackCuesQuery } from '../hooks/useTrackCues'
import '../i18n'
import { keepDraft, resetCueSession } from '../lib/cueSession'
import { editorFitOf, judgeAuto } from '../lib/gridAdjust'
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

afterEach(() => {
  cleanup()
  endReviewRun()
  resetEditorSections()
  resetCueSession()
  judged.mockClear()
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
  }: {
    judged?: 'noBetter'
    keptDraft?: boolean
    settings?: Record<string, unknown>
    read?: TrackCues
    more?: ReviewItem[]
    save?: (client: QueryClient) => Api['cues']['save']
    words?: Uint16Array | null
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
  const tree = (id: string) => (
    <QueryClientProvider client={client}>
      <SettingsProvider
        settings={{ cueFlows: [MY_FLOW, ONE_AT_32], activeCueFlow: 'mine', ...settings }}
      >
        <CuesSection
          cue={{ contentId: id, path: `/m/${id}.wav`, label: `Track ${id}` }}
          open
          onToggle={vi.fn()}
        />
      </SettingsProvider>
    </QueryClientProvider>
  )
  const view = render(tree(first.contentId))
  return { client, show: (id: string) => view.rerender(tree(id)) }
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

  it('keeps Cuadrar off in the run where there is nothing to accept', async () => {
    arrive(item('101', { kind: 'cueJump', ms: 48 }))
    await maximize()
    await waitFor(() => expect(window.api.cues.gridFit).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.getByTestId('cues-grid-auto')).toBeDisabled()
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
