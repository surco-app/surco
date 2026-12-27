// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { startDraft } from '../../../shared/cueDraft'
import { type CueFlow, MY_FLOW, ONE_AT_32 } from '../../../shared/cueFlows'
import { HOT_KINDS } from '../../../shared/cueRules'
import type { GridCheck } from '../../../shared/gridAudit'
import { type CommentMode, phrasedComment } from '../../../shared/phraseCount'
import type {
  LibraryTracks,
  QueuedCues,
  SaveCuesRequest,
  Settings,
  TrackCues,
} from '../../../shared/types'
import { trackCuesQuery } from '../hooks/useTrackCues'
import i18n from '../i18n'
import { keepMarksDone } from '../lib/acceptedMarks'
import { keepAutoMarkRun } from '../lib/cueAutoMark'
import {
  autoMarkAnswered,
  autoMarkOf,
  cueDraftKey,
  keepAutoMark,
  keepDraft,
  keepGridAdjust,
  keptDrafts,
  resetCueSession,
  subscribeCueDrafts,
  unsavedCueTracks,
} from '../lib/cueSession'
import { runGridBatch } from '../lib/gridBatchRun'
import type { PhrasedComment } from '../lib/phraseCountBatch'
import { SettingsProvider } from '../lib/settingsContext'
import { installApi, testSettings } from '../test/api'
import { CuesBatchSection } from './CuesBatchSection'

const recordCueEdits = vi.hoisted(() => vi.fn())
vi.mock('../lib/cueTasteEdits', () => ({ recordCueEdits }))

const KEPT: CueFlow[] = [MY_FLOW, ONE_AT_32]
const GRID = Array.from({ length: 800 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 }))
const bar = (n: number) => n * 2000
const READ: TrackCues = {
  contentId: '103',
  analysed: true,
  grid: GRID,
  strong: [],
  phrases: [{ ms: bar(56), kind: 'up' }],
  cues: [],
  wave: null,
  durationMs: 400000,
  fingerprint: 'f0',
  gridFingerprint: '',
}
const ON_BEATS: GridCheck = { kind: 'measured', medianMs: 2, sustainedMs: -3 }
const LATE: GridCheck = { kind: 'measured', medianMs: -102, sustainedMs: -101 }
const TARGETS = [
  { contentId: '103', path: '/m/a.wav', label: 'Maniac' },
  { contentId: '104', path: '/m/b.wav', label: 'Summer Sky' },
]

// Save shows up while the batch still reads the tracks, and stays disabled until it is done.
// Under the load of the whole suite the click landed in that window and was lost.
async function clickSave(): Promise<void> {
  const save = await screen.findByTestId('cues-batch-save')
  await waitFor(() => expect(save).toBeEnabled())
  fireEvent.click(save)
}

afterEach(() => {
  cleanup()
  keepAutoMarkRun(null)
  keepMarksDone(null)
  resetCueSession()
})

function setup(
  twins: Record<string, LibraryTracks> = {},
  targets = TARGETS,
  cues: Record<string, TrackCues['cues']> = {},
  phrased: PhrasedComment[] = [],
  props: Partial<Parameters<typeof CuesBatchSection>[0]> = {},
  reads: Record<string, Partial<TrackCues>> = {},
) {
  const calls: string[] = []
  const askToApply = vi.fn<Api['dj']['askToApply']>(async () => {
    calls.push('askToApply')
    return {}
  })
  // A save the program took reads back with its cues: accept looks there for whether it entered.
  const written = new Map<string, TrackCues['cues']>()
  const cuesOf = (id: string) => written.get(id) ?? cues[id] ?? []
  const takeSave = (reqs: SaveCuesRequest[]) => {
    for (const r of reqs)
      written.set(
        r.contentId,
        r.wanted.map(({ id, ms, kind, color }, at) => ({ id: id ?? `w${at}`, ms, kind, color })),
      )
  }
  const saveRekordboxCues = vi.fn<Api['cues']['save']>(async (reqs) => {
    calls.push('save')
    takeSave(reqs)
    return { skipped: [] }
  })
  const saveComments = vi.fn<Api['cues']['saveComments']>(async () => {
    calls.push('saveComments')
    return { failed: [], unwritten: [] }
  })
  const cancelComments = vi.fn<Api['cues']['cancelComments']>(async () => {})
  let progressListener: (p: { done: number; total: number }) => void = () => {}
  const onCommentProgress = vi.fn<Api['cues']['onCommentProgress']>((cb) => {
    progressListener = cb
    return () => {}
  })
  const emitProgress = (p: { done: number; total: number }) => act(() => progressListener(p))
  const api = installApi({
    cues: {
      twins: vi.fn<Api['cues']['twins']>(async (file) => twins[file] ?? {}),
      trackCues: vi.fn<Api['cues']['trackCues']>(async (id) => ({
        ...READ,
        contentId: id,
        cues: cuesOf(id),
        ...reads[id],
      })),
      liveCues: vi.fn<Api['cues']['liveCues']>(async (ids) =>
        Object.fromEntries(
          ids.map((id) => [id, { cues: cuesOf(id), fingerprint: READ.fingerprint }]),
        ),
      ),
      queued: vi.fn<Api['cues']['queued']>(async () => null),
      save: saveRekordboxCues,
      saveComments,
      cancelComments,
      onCommentProgress,
    },
  })
  api.dj.askToApply = askToApply
  const onMark = vi.fn()
  const onFlow = vi.fn()
  const onShowBadGrid = vi.fn()
  const onShowMarked = vi.fn()
  const onPhrases = vi.fn(async () => ({ done: 1, skipped: 1, comments: phrased }))
  const onRestoreComments = vi.fn()
  const onRecomposeComments = vi.fn((comments: PhrasedComment[], mode: CommentMode) =>
    comments.map((c) => ({ ...c, after: phrasedComment(c.before, c.count, mode) })),
  )
  const onCommentsSaved = vi.fn()
  const onSaveSettings = vi.fn()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const tree = (over: Partial<Settings>, shown = targets) => (
    <QueryClientProvider client={client}>
      <SettingsProvider settings={{ cueFlows: KEPT, activeCueFlow: 'mine', ...over }}>
        <CuesBatchSection
          targets={shown}
          onMark={onMark}
          onFlow={onFlow}
          gridCheckOf={(contentId) => (contentId === '103' ? LATE : ON_BEATS)}
          onShowBadGrid={onShowBadGrid}
          onShowMarked={onShowMarked}
          inReview={false}
          onPhrases={onPhrases}
          onRestoreComments={onRestoreComments}
          onRecomposeComments={onRecomposeComments}
          onCommentsSaved={onCommentsSaved}
          onSaveSettings={onSaveSettings}
          {...props}
        />
      </SettingsProvider>
    </QueryClientProvider>
  )
  const { rerender } = render(tree({}))
  const changeSettings = (over: Partial<Settings>) => rerender(tree(over))
  const changeTargets = (shown: typeof TARGETS) => rerender(tree({}, shown))
  return {
    client,
    saveRekordboxCues,
    takeSave,
    askToApply,
    calls,
    onMark,
    onFlow,
    onShowBadGrid,
    onShowMarked,
    onPhrases,
    onRestoreComments,
    onRecomposeComments,
    onCommentsSaved,
    onSaveSettings,
    saveComments,
    cancelComments,
    emitProgress,
    changeSettings,
    changeTargets,
  }
}

describe('Progress while marking', () => {
  it('shows how far the marking is and on which track, so a long playlist is not a silent wait', () => {
    setup()
    act(() => keepAutoMarkRun({ index: 0, total: 2, contentId: '104' }))
    expect(screen.getByTestId('cues-marks-progress')).toHaveTextContent(
      i18n.t('editor.cues.marks.progress', { done: 1, total: 2 }),
    )
    expect(screen.getByTestId('cues-marks-progress-track')).toHaveTextContent('Summer Sky')
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0')
    expect(screen.queryByTestId('cues-auto-mark-all')).toBeNull()
    act(() => keepAutoMarkRun(null))
    expect(screen.queryByTestId('cues-marks-progress')).toBeNull()
    expect(screen.getByTestId('cues-auto-mark-all')).toBeInTheDocument()
  })

  // The count of cues grows with every track the run finds breaks on, so a button naming it
  // would change width on each one, and accepting halfway would leave the rest unanswered.
  it('shows only the progress while marking, and the accept and Quitar once the run ends', () => {
    setup()
    act(() => {
      keepMarksDone({
        forIds: '103\n104',
        saved: { '103': 1 },
        pending: 0,
        programs: [],
        befores: [],
      })
      keepAutoMarkRun({ index: 0, total: 2, contentId: '104' })
      keepAutoMark('103', {
        kind: 'proposed',
        proposals: [{ ms: bar(64), sure: true, quietBars: 8 }],
      })
    })
    expect(screen.getByTestId('cues-marks-progress')).toBeInTheDocument()
    expect(screen.queryByTestId('cues-marks-footer')).toBeNull()
    expect(screen.queryByTestId('cues-batch-accept')).toBeNull()
    expect(screen.queryByTestId('cues-batch-discard')).toBeNull()
    expect(screen.queryByTestId('cues-marks-done')).toBeNull()
    act(() => keepAutoMarkRun(null))
    expect(screen.getByTestId('cues-batch-accept')).toBeInTheDocument()
    expect(screen.getByTestId('cues-batch-discard')).toBeInTheDocument()
    expect(screen.getByTestId('cues-marks-done')).toBeInTheDocument()
  })

  it('shows the count with no track name when the selection no longer holds the track being marked', () => {
    setup()
    act(() => keepAutoMarkRun({ index: 3, total: 9, contentId: '999' }))
    expect(screen.getByTestId('cues-marks-progress')).toHaveTextContent(
      i18n.t('editor.cues.marks.progress', { done: 4, total: 9 }),
    )
    expect(screen.getByTestId('cues-marks-progress-track')).toBeEmptyDOMElement()
  })
})

describe('Phrases over several selected tracks', () => {
  it('stops offering the phrases over several tracks to a DJ who turned them off in Settings', () => {
    const { changeSettings } = setup()
    expect(screen.getByTestId('cues-batch-phrases')).toBeInTheDocument()
    changeSettings({ cuePhrasesShown: false })
    expect(screen.queryByTestId('cues-batch-phrases')).toBeNull()
    expect(screen.getByTestId('cues-auto-mark-all')).toBeInTheDocument()
  })

  it('puts the phrases in every comment at once and says how many had too few CALLs, so the DJ knows which tracks still need marking', async () => {
    const { onPhrases } = setup()
    fireEvent.click(screen.getByTestId('cues-batch-phrases'))
    expect(onPhrases).toHaveBeenCalledExactlyOnceWith('prepend')
    expect(await screen.findByTestId('cues-batch-phrases-done')).toHaveTextContent(
      i18n.t('editor.cues.batch.phrasesDone', { count: 1 }),
    )
    expect(screen.getByTestId('cues-batch-phrases-skipped')).toHaveTextContent(
      i18n.t('editor.cues.batch.phrasesSkipped', { count: 1 }),
    )
  })

  it('turns the button off while counting, so a second click does not read the playlist twice', async () => {
    const { onPhrases } = setup()
    fireEvent.click(screen.getByTestId('cues-batch-phrases'))
    expect(screen.getByTestId('cues-batch-phrases')).toBeDisabled()
    await screen.findByTestId('cues-batch-phrases-done')
    expect(onPhrases).toHaveBeenCalledTimes(1)
  })
  const PHRASED: PhrasedComment[] = [
    {
      id: 'a',
      contentId: '103',
      path: '/m/a.wav',
      label: 'Maniac',
      count: '2 - 8',
      before: 'Vocal fuerte',
      after: '2 - 8 · Vocal fuerte',
    },
    {
      id: 'b',
      contentId: '104',
      path: '/m/b.wav',
      label: 'Summer Sky',
      count: '4',
      before: '',
      after: '4',
    },
    {
      id: 'c',
      contentId: 'traktor:M/:m/:c.wav',
      path: '/m/c.wav',
      label: 'Gone',
      count: '3',
      before: '',
      after: '3',
    },
  ]
  const putPhrases = async () => {
    fireEvent.click(screen.getByTestId('cues-batch-phrases'))
    return screen.findByTestId('cues-batch-comments-save')
  }

  it('keeps one boxed control in the section, so the comments and the drafts save read as words', async () => {
    setup({}, TARGETS, {}, PHRASED)
    act(() =>
      keepDraft(
        '103',
        cueDraftKey('103', 'f0', null),
        startDraft([{ ms: bar(64), kind: 0, color: null }], 'mine'),
        { path: '/m/103.wav', label: '103', fingerprint: 'f0' },
      ),
    )
    fireEvent.click(screen.getByTestId('cues-batch-phrases'))
    await screen.findByTestId('cues-batch-comments-save')
    await screen.findByTestId('cues-batch-save')
    const boxed = within(screen.getByTestId('cues-multi'))
      .getAllByRole('button')
      .filter((b) => b.dataset.boxed === 'true')
    expect(boxed.map((b) => b.dataset.testid)).toEqual(['cues-auto-mark-all'])
    act(() =>
      keepAutoMark('104', {
        kind: 'proposed',
        proposals: [{ ms: bar(32), sure: true, quietBars: 8 }],
      }),
    )
    const boxedWithProposals = within(screen.getByTestId('cues-multi'))
      .getAllByRole('button')
      .filter((b) => b.dataset.boxed === 'true')
    expect(boxedWithProposals.map((b) => b.dataset.testid)).toEqual(['cues-batch-accept'])
  })

  it('offers to save only the rekordbox counts after putting phrases, so a Traktor track is not promised a rekordbox write', async () => {
    setup({}, TARGETS, {}, PHRASED)
    expect(await putPhrases()).toHaveTextContent(
      i18n.t('editor.cues.batch.saveComments', { count: 2 }),
    )
    expect(screen.getByTestId('cues-batch-comments-discard')).toHaveTextContent(
      i18n.t('editor.cues.batch.clearDiscard'),
    )
  })

  it('asks to close rekordbox and sends only where the count goes, so no other tag of the form reaches rekordbox', async () => {
    const { calls, askToApply, saveComments } = setup({}, TARGETS, {}, PHRASED)
    fireEvent.click(await putPhrases())
    await waitFor(() => expect(saveComments).toHaveBeenCalledTimes(1))
    expect(askToApply).toHaveBeenCalledWith(['rekordbox'])
    expect(calls).toEqual(['askToApply', 'saveComments'])
    expect(saveComments).toHaveBeenCalledWith(
      [
        { contentId: '103', path: '/m/a.wav', label: 'Maniac', count: '2 - 8', mode: 'prepend' },
        { contentId: '104', path: '/m/b.wav', label: 'Summer Sky', count: '4', mode: 'prepend' },
      ],
      true,
    )
  })

  it('hands the saved comments to the form with where they went and hides the row, so the form either rereads the file or gets its comment back', async () => {
    const { onCommentsSaved, onRestoreComments } = setup({}, TARGETS, {}, PHRASED)
    fireEvent.click(await putPhrases())
    await waitFor(() => expect(onCommentsSaved).toHaveBeenCalledWith(PHRASED.slice(0, 2), true))
    expect(onRestoreComments).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByTestId('cues-batch-comments-save')).toBeNull())
    expect(screen.getByTestId('cues-batch-phrases-done')).toBeInTheDocument()
  })

  it('discards without writing to rekordbox and gives the comments back, so nothing of the batch stays behind', async () => {
    const { onRestoreComments, saveComments } = setup({}, TARGETS, {}, PHRASED)
    await putPhrases()
    fireEvent.click(screen.getByTestId('cues-batch-comments-discard'))
    expect(onRestoreComments).toHaveBeenCalledWith(PHRASED.slice(0, 2))
    expect(saveComments).not.toHaveBeenCalled()
    expect(screen.queryByTestId('cues-batch-comments-save')).toBeNull()
    expect(screen.queryByTestId('cues-batch-phrases-done')).toBeNull()
  })

  it('shows no save row when no counted track is in rekordbox, as there is nowhere to save them', async () => {
    setup({}, TARGETS, {}, PHRASED.slice(2))
    fireEvent.click(screen.getByTestId('cues-batch-phrases'))
    await screen.findByTestId('cues-batch-phrases-done')
    expect(screen.queryByTestId('cues-batch-comments-save')).toBeNull()
  })

  it('turns Descartar off while saving, so a discard mid-save cannot leave rekordbox written behind the DJ', async () => {
    const { saveComments, onRestoreComments } = setup({}, TARGETS, {}, PHRASED)
    let finish = () => {}
    saveComments.mockImplementationOnce(
      () =>
        new Promise<{ failed: string[]; unwritten: string[] }>((resolve) => {
          finish = () => resolve({ failed: [], unwritten: [] })
        }),
    )
    fireEvent.click(await putPhrases())
    await waitFor(() => expect(saveComments).toHaveBeenCalledTimes(1))
    const discard = screen.getByTestId('cues-batch-comments-discard')
    expect(discard).toBeDisabled()
    fireEvent.click(discard)
    expect(onRestoreComments).not.toHaveBeenCalled()
    await act(async () => finish())
  })

  it('keeps the first comment of a track phrased twice and saves its latest count, so the form gets back what the DJ had', async () => {
    const { onPhrases, saveComments, onCommentsSaved } = setup({}, TARGETS, {}, PHRASED)
    await putPhrases()
    const again = {
      ...PHRASED[0],
      count: '4 - 8',
      before: PHRASED[0].after,
      after: '4 - 8 · Vocal fuerte',
    }
    onPhrases.mockResolvedValueOnce({ done: 1, skipped: 0, comments: [again] })
    fireEvent.click(screen.getByTestId('cues-batch-phrases'))
    await waitFor(() => expect(onPhrases).toHaveBeenCalledTimes(2))
    fireEvent.click(await screen.findByTestId('cues-batch-comments-save'))
    await waitFor(() =>
      expect(saveComments).toHaveBeenCalledWith(
        [
          { contentId: '103', path: '/m/a.wav', label: 'Maniac', count: '4 - 8', mode: 'prepend' },
          { contentId: '104', path: '/m/b.wav', label: 'Summer Sky', count: '4', mode: 'prepend' },
        ],
        true,
      ),
    )
    await waitFor(() =>
      expect(onCommentsSaved).toHaveBeenCalledWith(
        [{ ...again, before: 'Vocal fuerte' }, PHRASED[1]],
        true,
      ),
    )
  })

  it('keeps the tracks phrased in an earlier selection when phrasing another, so saving covers both groups', async () => {
    const { onPhrases, saveComments } = setup({}, TARGETS, {}, PHRASED.slice(0, 1))
    await putPhrases()
    onPhrases.mockResolvedValueOnce({ done: 1, skipped: 0, comments: PHRASED.slice(1, 2) })
    fireEvent.click(screen.getByTestId('cues-batch-phrases'))
    await waitFor(() =>
      expect(screen.getByTestId('cues-batch-comments-save')).toHaveTextContent(
        i18n.t('editor.cues.batch.saveComments', { count: 2 }),
      ),
    )
    fireEvent.click(screen.getByTestId('cues-batch-comments-save'))
    await waitFor(() =>
      expect(saveComments).toHaveBeenCalledWith(
        [
          { contentId: '103', path: '/m/a.wav', label: 'Maniac', count: '2 - 8', mode: 'prepend' },
          { contentId: '104', path: '/m/b.wav', label: 'Summer Sky', count: '4', mode: 'prepend' },
        ],
        true,
      ),
    )
  })

  it('keeps the row and says it failed when rekordbox refuses, so the DJ can try again', async () => {
    const { saveComments, onCommentsSaved } = setup({}, TARGETS, {}, PHRASED)
    saveComments.mockRejectedValueOnce(new Error('locked'))
    fireEvent.click(await putPhrases())
    expect(await screen.findByTestId('cues-batch-comments-failed')).toHaveTextContent(
      i18n.t('editor.cues.saveFailed'),
    )
    expect(screen.getByTestId('cues-batch-comments-save')).toBeEnabled()
    expect(onCommentsSaved).not.toHaveBeenCalled()
  })

  // Two CALLs a 64-beat stretch apart: two phrases, where the batch had put '2 - 8'.
  const keepTwoPhrases = (flowed: boolean) => {
    const draft = startDraft(
      [
        { ms: 0, kind: 0, color: null },
        { ms: bar(16), kind: 0, color: null },
      ],
      'mine',
    )
    keepDraft(
      '103',
      cueDraftKey('103', 'f0', null),
      flowed ? { ...draft, origin: { n0: 'mine', n1: 'mine' } } : draft,
      { path: '/m/a.wav', label: 'Maniac', fingerprint: 'f0' },
    )
  }
  // The batch save hands the new counts over before it lets go of the section: the cue save
  // button leaves and onSaved fires while the comments button is still disabled for a render.
  // A click in that render does nothing, so the test waits for the button the DJ would press.
  const clickSaveComments = async () => {
    const save = screen.getByTestId('cues-batch-comments-save')
    await waitFor(() => expect(save).toBeEnabled())
    fireEvent.click(save)
  }
  const sentCounts = (saveComments: {
    mock: { calls: [{ contentId: string; count: string }[], boolean][] }
  }) => saveComments.mock.calls[0][0].map((c) => [c.contentId, c.count])

  it('sends the count of the cues the batch just saved, so a pending count never describes cues that are gone', async () => {
    const { saveComments, onCommentsSaved, onRecomposeComments } = setup({}, TARGETS, {}, PHRASED)
    await putPhrases()
    act(() => keepTwoPhrases(true))
    await clickSave()
    await waitFor(() => expect(screen.queryByTestId('cues-batch-save')).toBeNull())
    expect(onRecomposeComments).toHaveBeenCalledExactlyOnceWith(
      [{ ...PHRASED[0], count: '2' }],
      'prepend',
    )
    await clickSaveComments()
    await waitFor(() => expect(saveComments).toHaveBeenCalledTimes(1))
    expect(sentCounts(saveComments)).toEqual([
      ['103', '2'],
      ['104', '4'],
    ])
    await waitFor(() =>
      expect(onCommentsSaved).toHaveBeenCalledWith(
        [{ ...PHRASED[0], count: '2', after: '2 · Vocal fuerte' }, PHRASED[1]],
        true,
      ),
    )
  })

  it('brings the pending count up to date once a grid it had to read arrives, when the phrases are wanted after a save', async () => {
    const onSaved = vi.fn()
    const { saveComments } = setup({}, TARGETS, {}, PHRASED, { onSaved })
    await putPhrases()
    act(() => keepTwoPhrases(false))
    await clickSave()
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    await clickSaveComments()
    await waitFor(() => expect(saveComments).toHaveBeenCalledTimes(1))
    expect(sentCounts(saveComments)).toEqual([
      ['103', '2'],
      ['104', '4'],
    ])
  })

  it('leaves the form alone when the saved cues give the count the batch already put, so the save adds no step to undo', async () => {
    const sameCount = [{ ...PHRASED[0], count: '2', after: '2 · Vocal fuerte' }, PHRASED[1]]
    const { saveRekordboxCues, onRecomposeComments } = setup({}, TARGETS, {}, sameCount)
    await putPhrases()
    act(() => keepTwoPhrases(true))
    await clickSave()
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(1))
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(onRecomposeComments).not.toHaveBeenCalled()
  })

  it('moves the form on in the comment mode picked by the time the counts are handed over, so the form shows what will be written', async () => {
    const onSaved = vi.fn()
    const { onRecomposeComments, changeSettings } = setup({}, TARGETS, {}, PHRASED, { onSaved })
    await putPhrases()
    act(() => keepTwoPhrases(false))
    let release = () => {}
    vi.mocked(window.api.cues.trackCues).mockImplementation(
      (id) =>
        new Promise((resolve) => {
          release = () => resolve({ ...READ, contentId: id })
        }),
    )
    await clickSave()
    await waitFor(() => expect(window.api.cues.trackCues).toHaveBeenCalledWith('103'))
    changeSettings({ commentsReplace: true })
    await act(async () => release())
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(onRecomposeComments).toHaveBeenLastCalledWith([{ ...PHRASED[0], count: '2' }], 'replace')
  })

  const saveReadingAGrid = async () => {
    await putPhrases()
    act(() => keepTwoPhrases(false))
    let release = () => {}
    vi.mocked(window.api.cues.trackCues).mockImplementation(
      (id) =>
        new Promise((resolve) => {
          release = () => resolve({ ...READ, contentId: id })
        }),
    )
    const invalidate = vi.spyOn(QueryClient.prototype, 'invalidateQueries')
    await clickSave()
    await waitFor(() => expect(window.api.cues.trackCues).toHaveBeenCalledWith('103'))
    return { release: () => release(), invalidate }
  }

  it('turns Put phrases off while the batch’s cue save still reads a grid, so a count of the cues before the save cannot land over the recount', async () => {
    setup({}, TARGETS, {}, PHRASED, { onSaved: vi.fn() })
    const { release, invalidate } = await saveReadingAGrid()
    expect(screen.getByTestId('cues-batch-phrases')).toBeDisabled()
    await act(async () => release())
    await waitFor(() => expect(screen.getByTestId('cues-batch-phrases')).toBeEnabled())
    invalidate.mockRestore()
  })

  it('refreshes the queued cues before reading the grids, so what reads them is current while the counts wait', async () => {
    setup({}, TARGETS, {}, PHRASED, { onSaved: vi.fn() })
    const { release, invalidate } = await saveReadingAGrid()
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['rekordbox-queued-cues'] })
    await act(async () => release())
    invalidate.mockRestore()
  })

  it('turns Save comments off while the batch’s cue save still reads a grid, so a comment save cannot be overtaken by a recount of older cues', async () => {
    const onSaved = vi.fn()
    const { saveComments } = setup({}, TARGETS, {}, PHRASED, { onSaved })
    await putPhrases()
    act(() => keepTwoPhrases(false))
    let release = () => {}
    vi.mocked(window.api.cues.trackCues).mockImplementation(
      (id) =>
        new Promise((resolve) => {
          release = () => resolve({ ...READ, contentId: id })
        }),
    )
    await clickSave()
    await waitFor(() => expect(window.api.cues.trackCues).toHaveBeenCalledWith('103'))
    expect(screen.getByTestId('cues-batch-comments-save')).toBeDisabled()
    await act(async () => release())
    await waitFor(() => expect(screen.getByTestId('cues-batch-comments-save')).toBeEnabled())
    fireEvent.click(screen.getByTestId('cues-batch-comments-save'))
    await waitFor(() => expect(saveComments).toHaveBeenCalledTimes(1))
    expect(saveComments.mock.calls[0][0].map((c) => [c.contentId, c.count])).toEqual([
      ['103', '2'],
      ['104', '4'],
    ])
  })

  it('reads the grid of a track the DJ put phrases on even with the automatic phrases off, so its pending count follows the cues just saved', async () => {
    const { saveComments, saveRekordboxCues, onRecomposeComments } = setup({}, TARGETS, {}, [
      PHRASED[0],
    ])
    await putPhrases()
    act(() => {
      keepTwoPhrases(false)
      keepDraft(
        '104',
        cueDraftKey('104', 'f0', null),
        startDraft([{ ms: bar(8), kind: 1, color: 1 }], 'mine'),
        { path: '/m/b.wav', label: 'Summer Sky', fingerprint: 'f0' },
      )
    })
    const readsBefore = vi.mocked(window.api.cues.trackCues).mock.calls.length
    await clickSave()
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(onRecomposeComments).toHaveBeenCalledTimes(1))
    const reads = vi
      .mocked(window.api.cues.trackCues)
      .mock.calls.slice(readsBefore)
      .map(([id]) => id)
    expect(reads).toEqual(['103'])
    await waitFor(() => expect(screen.getByTestId('cues-batch-comments-save')).toBeEnabled())
    fireEvent.click(screen.getByTestId('cues-batch-comments-save'))
    await waitFor(() => expect(saveComments).toHaveBeenCalledTimes(1))
    expect(sentCounts(saveComments)).toEqual([['103', '2']])
  })

  const openOptions = () => fireEvent.click(screen.getByTestId('cues-batch-comments-options'))

  it('saves to the file and rekordbox by default, so the phrases reach every program that reads the tag', async () => {
    const { saveComments } = setup({}, TARGETS, {}, PHRASED)
    const save = await putPhrases()
    expect(save).toHaveTextContent('Save 2 comments')
    fireEvent.click(save)
    await waitFor(() => expect(saveComments).toHaveBeenCalledTimes(1))
    expect(saveComments.mock.calls[0][1]).toBe(true)
    expect(saveComments.mock.calls[0][0].map((i) => i.mode)).toEqual(['prepend', 'prepend'])
  })

  it('asks rekordbox only when picked and remembers it, so a DJ who keeps files untouched is not asked again', async () => {
    const { saveComments, onSaveSettings, onCommentsSaved, changeSettings } = setup(
      {},
      TARGETS,
      {},
      PHRASED,
    )
    await putPhrases()
    openOptions()
    fireEvent.click(screen.getByTestId('cues-batch-comments-rekordbox-only'))
    expect(onSaveSettings).toHaveBeenCalledWith({ commentsToFile: false })
    changeSettings({ commentsToFile: false })
    openOptions()
    expect(screen.getByTestId('cues-batch-comments-rekordbox-only')).toHaveAttribute(
      'aria-checked',
      'true',
    )
    expect(screen.getByTestId('cues-batch-comments-to-file')).toHaveAttribute(
      'aria-checked',
      'false',
    )
    openOptions()
    fireEvent.click(screen.getByTestId('cues-batch-comments-save'))
    await waitFor(() => expect(saveComments).toHaveBeenCalledTimes(1))
    expect(saveComments.mock.calls[0][1]).toBe(false)
    await waitFor(() => expect(onCommentsSaved).toHaveBeenCalledWith(PHRASED.slice(0, 2), false))
  })

  it('shows the replaced comment in the form the moment Replace is picked, so the DJ sees what will be written before saving', async () => {
    const { saveComments, onSaveSettings, onRecomposeComments, onCommentsSaved, changeSettings } =
      setup({}, TARGETS, {}, PHRASED)
    await putPhrases()
    openOptions()
    expect(screen.getByTestId('cues-batch-comments-prepend')).toHaveAttribute(
      'aria-checked',
      'true',
    )
    fireEvent.click(screen.getByTestId('cues-batch-comments-replace'))
    expect(onRecomposeComments).toHaveBeenCalledWith(PHRASED.slice(0, 2), 'replace')
    expect(onSaveSettings).toHaveBeenCalledWith({ commentsReplace: true })
    changeSettings({ commentsReplace: true })
    fireEvent.click(screen.getByTestId('cues-batch-comments-save'))
    await waitFor(() => expect(saveComments).toHaveBeenCalledTimes(1))
    expect(saveComments.mock.calls[0][0].map((i) => i.mode)).toEqual(['replace', 'replace'])
    await waitFor(() =>
      expect(onCommentsSaved).toHaveBeenCalledWith(
        [{ ...PHRASED[0], after: '2 - 8' }, PHRASED[1]],
        true,
      ),
    )
  })

  it('puts the phrases replacing the comment when Replace is remembered, so the next batch keeps the choice', async () => {
    const { onPhrases, changeSettings } = setup({}, TARGETS, {}, PHRASED)
    changeSettings({ commentsReplace: true })
    fireEvent.click(screen.getByTestId('cues-batch-phrases'))
    expect(onPhrases).toHaveBeenCalledExactlyOnceWith('replace')
  })

  it('keeps the files that failed pending and names only the file write, since rekordbox did save, so the DJ can retry just those', async () => {
    const { saveComments, onCommentsSaved } = setup({}, TARGETS, {}, PHRASED)
    saveComments.mockResolvedValueOnce({ failed: ['/m/b.wav'], unwritten: [] })
    fireEvent.click(await putPhrases())
    expect(await screen.findByTestId('cues-batch-comments-failed')).toHaveTextContent(
      "Couldn't write to 1 file",
    )
    expect(screen.getByTestId('cues-batch-comments-failed')).not.toHaveTextContent(
      i18n.t('editor.cues.saveFailed'),
    )
    expect(screen.getByTestId('cues-batch-comments-save')).toHaveTextContent('Save 1 comment')
    expect(onCommentsSaved).toHaveBeenCalledWith([PHRASED[0]], true)
  })

  // Main wrote nothing for a track it told as analysed on another audio: its count stays
  // pending rather than read as saved. Told by content id, not by file.
  it('keeps pending the count main refused for another audio, the others saved', async () => {
    const { saveComments, onCommentsSaved } = setup({}, TARGETS, {}, PHRASED)
    saveComments.mockResolvedValueOnce({ failed: [], unwritten: [], skipped: ['104'] })
    fireEvent.click(await putPhrases())
    await waitFor(() =>
      expect(screen.getByTestId('cues-batch-comments-save')).toHaveTextContent('Save 1 comment'),
    )
    expect(onCommentsSaved).toHaveBeenCalledWith([PHRASED[0]], true)
  })

  const holdSave = (saveComments: ReturnType<typeof setup>['saveComments']) => {
    let finish: (r: { failed: string[]; unwritten: string[] }) => void = () => {}
    saveComments.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    return (r: { failed: string[]; unwritten: string[] }) => act(async () => finish(r))
  }

  it('counts the files in the word while they are written, so a long batch is not a dead button', async () => {
    const { saveComments, emitProgress } = setup({}, TARGETS, {}, PHRASED)
    holdSave(saveComments)
    fireEvent.click(await putPhrases())
    await waitFor(() => expect(saveComments).toHaveBeenCalledTimes(1))
    await emitProgress({ done: 1, total: 2 })
    expect(screen.getByTestId('cues-batch-comments-progress')).toHaveTextContent(
      i18n.t('editor.cues.batch.savingComments', { done: 1, total: 2 }),
    )
    expect(screen.queryByTestId('cues-batch-comments-fill')).toBeNull()
    expect(screen.getByTestId('cues-batch-comments-save')).toBeEnabled()
    expect(screen.getByTestId('cues-batch-comments-options')).toBeDisabled()
    expect(screen.getByTestId('cues-batch-comments-discard')).toBeDisabled()
  })

  it('clicking the word while it saves cancels, and the unwritten tracks stay pending without a warning', async () => {
    const { saveComments, cancelComments, onCommentsSaved, emitProgress } = setup(
      {},
      TARGETS,
      {},
      PHRASED,
    )
    const finish = holdSave(saveComments)
    fireEvent.click(await putPhrases())
    await waitFor(() => expect(saveComments).toHaveBeenCalledTimes(1))
    await emitProgress({ done: 1, total: 2 })
    fireEvent.click(screen.getByTestId('cues-batch-comments-save'))
    expect(cancelComments).toHaveBeenCalledTimes(1)
    await finish({ failed: [], unwritten: [PHRASED[1].path] })
    await waitFor(() =>
      expect(screen.getByTestId('cues-batch-comments-save')).toHaveTextContent('Save 1 comment'),
    )
    expect(screen.queryByTestId('cues-batch-comments-failed')).toBeNull()
    expect(onCommentsSaved).toHaveBeenCalledWith([PHRASED[0]], true)
  })

  it('keeps the word disabled and not cancelable when only rekordbox is asked, since no file is written to cancel', async () => {
    const { saveComments, changeSettings } = setup({}, TARGETS, {}, PHRASED)
    changeSettings({ commentsToFile: false })
    holdSave(saveComments)
    fireEvent.click(await putPhrases())
    await waitFor(() => expect(saveComments).toHaveBeenCalledTimes(1))
    expect(screen.getByTestId('cues-batch-comments-save')).toBeDisabled()
    expect(screen.getByTestId('cues-batch-comments-save')).not.toHaveAttribute('aria-label')
  })

  it('keeps the button at one width while saving, so the label swap never moves the controls beside it', async () => {
    const { saveComments, emitProgress } = setup({}, TARGETS, {}, PHRASED)
    holdSave(saveComments)
    fireEvent.click(await putPhrases())
    await waitFor(() => expect(saveComments).toHaveBeenCalledTimes(1))
    await emitProgress({ done: 0, total: 2 })
    const labels = screen.getByTestId('cues-batch-comments-labels')
    expect(labels.children).toHaveLength(4)
    await emitProgress({ done: 1, total: 2 })
    expect(screen.getByTestId('cues-batch-comments-sizer')).toHaveTextContent(
      i18n.t('editor.cues.batch.savingComments', { done: 2, total: 2 }),
    )
    expect(screen.getByTestId('cues-batch-comments-sizer')).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByTestId('cues-batch-comments-progress')).toHaveTextContent(
      i18n.t('editor.cues.batch.savingComments', { done: 1, total: 2 }),
    )
    expect(labels).toHaveTextContent(i18n.t('editor.cues.batch.saveComments', { count: 2 }))
    expect(labels).toHaveTextContent(i18n.t('common.cancel'))
  })

  it('ignores progress when this section has no save running, so a late event cannot leave the button stuck on cancel', async () => {
    const { emitProgress } = setup({}, TARGETS, {}, PHRASED)
    const save = await putPhrases()
    await emitProgress({ done: 2, total: 2 })
    expect(save).toHaveTextContent(i18n.t('editor.cues.batch.saveComments', { count: 2 }))
    expect(save).not.toHaveAttribute('aria-label')
  })

  it('keeps the word disabled while the close-rekordbox dialog is open, since nothing is running to cancel yet', async () => {
    const { askToApply, saveComments } = setup({}, TARGETS, {}, PHRASED)
    askToApply.mockImplementationOnce(() => new Promise(() => {}))
    fireEvent.click(await putPhrases())
    await waitFor(() => expect(askToApply).toHaveBeenCalledTimes(1))
    expect(screen.getByTestId('cues-batch-comments-save')).toBeDisabled()
    expect(saveComments).not.toHaveBeenCalled()
  })

  it('describes the running button by its count, so a screen reader hears the progress and not only Cancel', async () => {
    const { saveComments, emitProgress } = setup({}, TARGETS, {}, PHRASED)
    holdSave(saveComments)
    fireEvent.click(await putPhrases())
    await waitFor(() => expect(saveComments).toHaveBeenCalledTimes(1))
    await emitProgress({ done: 1, total: 2 })
    const progress = screen.getByTestId('cues-batch-comments-progress')
    expect(screen.getByTestId('cues-batch-comments-save')).toHaveAttribute(
      'aria-describedby',
      progress.id,
    )
  })

  it('offers the two choices as two checked groups split by a line, so where and how read as separate questions', async () => {
    setup({}, TARGETS, {}, PHRASED)
    await putPhrases()
    const toggle = screen.getByTestId('cues-batch-comments-options')
    expect(toggle).toHaveAttribute('aria-label', 'Save options')
    openOptions()
    const groups = screen.getAllByRole('group')
    expect(groups).toHaveLength(2)
    expect(
      groups.map((g) =>
        Array.from(g.querySelectorAll('[role="menuitemradio"]')).map((el) =>
          el.getAttribute('data-testid'),
        ),
      ),
    ).toEqual([
      ['cues-batch-comments-to-file', 'cues-batch-comments-rekordbox-only'],
      ['cues-batch-comments-prepend', 'cues-batch-comments-replace'],
    ])
    expect(screen.getByTestId('cues-batch-comments-to-file')).toHaveFocus()
    fireEvent.keyDown(screen.getByTestId('cues-batch-comments-to-file'), { key: 'ArrowDown' })
    expect(screen.getByTestId('cues-batch-comments-rekordbox-only')).toHaveFocus()
    fireEvent.keyDown(screen.getByTestId('cues-batch-comments-rekordbox-only'), {
      key: 'Escape',
    })
    expect(screen.queryByTestId('cues-batch-comments-to-file')).toBeNull()
    expect(toggle).toHaveFocus()
  })
})

describe('Cues over several selected tracks', () => {
  // With thirteen tracks selected the DJ wants them marked the way one track is: with the
  // flow they pick, not whichever happened to be active, and saying how many it will touch.
  it('picks the flow from the section header, since it shapes everything below and is not an action', () => {
    const { onFlow } = setup()
    const header = screen.getByTestId('section-title')
    fireEvent.click(within(header).getByTestId('cues-batch-flow'))
    fireEvent.click(screen.getByTestId(`cues-batch-flow-option-${ONE_AT_32.id}`))
    expect(onFlow).toHaveBeenCalledWith(ONE_AT_32.id)
  })

  it('marks only the tracks not marked yet and says how many, so a second press does not redo answered ones', () => {
    const { onMark } = setup()
    act(() => keepAutoMark('103', { kind: 'marked' }))
    const mark = screen.getByTestId('cues-auto-mark-all')
    expect(mark).toHaveTextContent(i18n.t('editor.cues.marks.mark', { count: 1 }))
    fireEvent.click(mark)
    expect(onMark).toHaveBeenCalledExactlyOnceWith(['104'])
  })

  it('offers no Marcar once every track is marked', () => {
    setup()
    act(() => {
      keepAutoMark('103', { kind: 'marked' })
      keepAutoMark('104', { kind: 'none' })
    })
    expect(screen.queryByTestId('cues-auto-mark-all')).toBeNull()
  })

  // Several tracks are marked with the same flows as one, so the DJ picks from the same rows.
  it('draws each flow on the example track in the picker for several tracks too', () => {
    setup()
    fireEvent.click(screen.getByTestId('cues-batch-flow'))
    const hots = within(screen.getByTestId(`cues-batch-flow-option-${ONE_AT_32.id}`))
      .getAllByTestId(new RegExp(`^cues-batch-flow-option-${ONE_AT_32.id}-hot-`))
      .map((el) => el.textContent)
    expect(hots).toEqual(['A', 'B'])
    expect(screen.getByTestId(`cues-batch-flow-option-${ONE_AT_32.id}-calls`)).toHaveTextContent(
      '2',
    )
    expect(screen.getByTestId('cues-batch-flow-option-mix-in')).toHaveAccessibleName(
      'Mix in 64. Hot cue 16 bars before. 2 CALLs, 2 hot cues',
    )
  })

  it('draws and counts in the several-track picker what the flow places in the selection’s program', () => {
    setup({}, [
      { contentId: 'serato:/m/a.wav', path: '/m/a.wav', label: 'Maniac' },
      { contentId: 'serato:/m/b.wav', path: '/m/b.wav', label: 'Summer Sky' },
    ])
    fireEvent.click(screen.getByTestId('cues-batch-flow'))
    expect(screen.getByTestId('cues-batch-flow-option-mix-in-3x64-calls')).toHaveTextContent('2')
  })

  // A selection mixing programs is marked with each track's own slots, and one drawing cannot
  // show them all: it never draws a mark some track of the selection would not get.
  describe('on a selection that mixes rekordbox and Traktor', () => {
    const MIXED = [
      { contentId: '103', path: '/m/a.wav', label: 'Maniac' },
      { contentId: 'traktor:HD/:m/:b.wav', path: '/m/b.wav', label: 'Summer Sky' },
    ]
    const eight: CueFlow = {
      ...ONE_AT_32,
      id: 'eight',
      name: 'Ocho',
      rules: [{ ...ONE_AT_32.rules[0], bars: 8, repeat: 4, when: 'always' }],
    }

    it('draws no CALL beside the hot cues, as Traktor places none', () => {
      setup({}, MIXED)
      fireEvent.click(screen.getByTestId('cues-batch-flow'))
      expect(screen.getByTestId('cues-batch-flow-option-mix-in-3x64-calls')).toHaveTextContent('2')
      expect(screen.getByTestId('cues-batch-flow-option-mix-in-3x64-hots')).toHaveTextContent('6')
    })

    it('draws only the seven hot cues Traktor holds of a flow asking for eight', () => {
      setup({}, MIXED).changeSettings({ cueFlows: [...KEPT, eight] })
      fireEvent.click(screen.getByTestId('cues-batch-flow'))
      expect(screen.getByTestId('cues-batch-flow-option-eight-hots')).toHaveTextContent('7')
      expect(screen.queryByTestId('cues-batch-flow-option-eight-hot-H')).toBeNull()
    })

    it('leaves a selection only in rekordbox as rekordbox places it', () => {
      setup()
      fireEvent.click(screen.getByTestId('cues-batch-flow'))
      expect(screen.getByTestId('cues-batch-flow-option-mix-in-3x64-calls')).toHaveTextContent('8')
    })
  })

  // Going through the tracks one by one to accept was the chore, and a second Save after it
  // was one more step for the same answer: accepting writes the cues at once.
  const proposeBoth = () =>
    act(() => {
      keepAutoMark('103', {
        kind: 'proposed',
        proposals: [bar(64), bar(128)].map((ms) => ({ ms, sure: true, quietBars: 8 })),
      })
      keepAutoMark('104', {
        kind: 'proposed',
        proposals: [{ ms: bar(32), sure: true, quietBars: 8 }],
      })
    })

  it('saves the accepted cues straight away and says how many in how many tracks, so there is no second Save step', async () => {
    const { saveRekordboxCues } = setup()
    proposeBoth()
    expect(screen.getByTestId('cues-marks-row-proposed-count')).toHaveTextContent('2')
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    expect(await screen.findByTestId('cues-marks-done')).toHaveTextContent(
      i18n.t('editor.cues.marks.savedIn', {
        cues: i18n.t('editor.cues.marks.saved', { count: 3 }),
        count: 2,
      }),
    )
    expect(saveRekordboxCues).toHaveBeenCalledTimes(1)
    expect([...unsavedCueTracks()]).toEqual([])
    expect(autoMarkOf('103')).toEqual({ kind: 'marked' })
    expect(screen.getByTestId('cues-marks-row-marked-count')).toHaveTextContent('2')
    expect(screen.queryByTestId('cues-batch-save')).toBeNull()
  })

  it('leaves a row in Actividad once the accepted cues are saved, so a long batch can be checked later', async () => {
    const onBatchDone = vi.fn()
    setup({}, TARGETS, {}, [], { onBatchDone })
    proposeBoth()
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    await screen.findByTestId('cues-marks-done')
    expect(onBatchDone).toHaveBeenCalledExactlyOnceWith({
      kind: 'batch',
      labelKey: 'activity.cuesSaved',
      labelParams: { count: 2 },
    })
  })

  it('names the programs the accept reached in its line, so the DJ knows what Deshacer will touch', async () => {
    setup({ '/m/a.wav': { traktor: 'traktor:M/:m/:a.wav' } })
    proposeBoth()
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    expect(await screen.findByTestId('cues-marks-done')).toHaveTextContent(
      new Intl.ListFormat(i18n.language, { type: 'conjunction' }).format(['rekordbox', 'Traktor']),
    )
    expect(screen.queryByTestId('cues-batch-twins')).toBeNull()
  })

  it('counts the programs when the accept reached more than two, so the line stays one line', async () => {
    setup({
      '/m/a.wav': { traktor: 'traktor:M/:m/:a.wav', engine: 'engine:2', serato: 'serato:/m/a.wav' },
    })
    proposeBoth()
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    expect(await screen.findByTestId('cues-marks-done')).toHaveTextContent(
      i18n.t('editor.cues.marks.programs', { count: 4 }),
    )
  })

  it('counts in the line the tracks left pending for a draft of the DJ it could not build on, so none is taken for saved', async () => {
    keepDraft(
      '103',
      cueDraftKey('103', 'old', null),
      startDraft([{ ms: bar(8), kind: 1, color: 1 }], 'mine'),
      { path: '/m/a.wav', label: 'Maniac', fingerprint: 'old' },
    )
    setup()
    proposeBoth()
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    const line = await screen.findByTestId('cues-marks-done')
    expect(line).toHaveTextContent(
      i18n.t('editor.cues.marks.savedIn', {
        cues: i18n.t('editor.cues.marks.saved', { count: 1 }),
        count: 1,
      }),
    )
    expect(line).toHaveTextContent(i18n.t('editor.cues.marks.pending', { count: 1 }))
  })

  // The programs as the save leaves them, so Deshacer reads back the cues it wrote.
  const readBackWrites = (
    save: ReturnType<typeof setup>['saveRekordboxCues'],
    cues: Record<string, TrackCues['cues']>,
  ) =>
    save.mockImplementation(async (reqs) => {
      for (const r of reqs) cues[r.contentId] = r.wanted.map((w, i) => ({ ...w, id: `n${i}` }))
      return { skipped: [] }
    })

  it('puts back what the tracks had from Deshacer and saves it', async () => {
    const cues: Record<string, TrackCues['cues']> = {}
    const { saveRekordboxCues } = setup({}, TARGETS, cues)
    readBackWrites(saveRekordboxCues, cues)
    proposeBoth()
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    const undo = await screen.findByTestId('cues-marks-done-undo')
    expect(undo).toHaveTextContent(i18n.t('editor.cues.marks.undo'))
    fireEvent.click(undo)
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(2))
    expect(saveRekordboxCues.mock.calls[1][0].map((r) => [r.contentId, r.wanted]).sort()).toEqual([
      ['103', []],
      ['104', []],
    ])
    await waitFor(() => expect(screen.queryByTestId('cues-marks-done')).toBeNull())
    expect(screen.getByTestId('cues-marks-row-proposed-count')).toHaveTextContent('2')
    expect(screen.queryByTestId('cues-marks-undo-skipped')).toBeNull()
  })

  it('says how many tracks Deshacer left alone because the DJ changed them since', async () => {
    const cues: Record<string, TrackCues['cues']> = {}
    const { saveRekordboxCues } = setup({}, TARGETS, cues)
    readBackWrites(saveRekordboxCues, cues)
    proposeBoth()
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    const undo = await screen.findByTestId('cues-marks-done-undo')
    act(() =>
      keepDraft(
        '103',
        cueDraftKey('103', 'f0', null),
        startDraft([{ ms: bar(8), kind: 1, color: 1 }], 'mine'),
        { path: '/m/a.wav', label: 'Maniac', fingerprint: 'f0' },
      ),
    )
    fireEvent.click(undo)
    expect(await screen.findByTestId('cues-marks-undo-skipped')).toHaveTextContent(
      i18n.t('editor.cues.marks.undoSkipped', { count: 1 }),
    )
    expect(saveRekordboxCues.mock.calls[1][0].map((r) => r.contentId)).toEqual(['104'])
  })

  // The accepted cues are still in the program after a failed Deshacer, so saying they are
  // not saved would contradict the ✓ line above it.
  it('says the undo failed and the cues are still saved, keeping the line with Deshacer so the DJ can try again', async () => {
    const cues: Record<string, TrackCues['cues']> = {}
    const { saveRekordboxCues } = setup({}, TARGETS, cues)
    readBackWrites(saveRekordboxCues, cues)
    proposeBoth()
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    const undo = await screen.findByTestId('cues-marks-done-undo')
    saveRekordboxCues.mockRejectedValueOnce(new Error('closed'))
    fireEvent.click(undo)
    expect(await screen.findByTestId('cues-marks-undo-failed')).toHaveTextContent(
      i18n.t('editor.cues.marks.undoFailed'),
    )
    expect(screen.queryByTestId('cues-batch-save-failed')).toBeNull()
    expect(screen.getByTestId('cues-marks-done-undo')).toBeEnabled()
  })

  // A Traktor track waits for the collection to be confirmed, not changed: Deshacer stays for it.
  it('keeps the line with Deshacer for a Traktor track it could not undo yet and says to confirm the collection', async () => {
    const T = 'traktor:M/:m/:a.wav'
    const cues: Record<string, TrackCues['cues']> = {}
    const { saveRekordboxCues, changeSettings } = setup(
      {},
      [{ contentId: T, path: '/m/a.wav', label: 'Maniac' }],
      cues,
    )
    readBackWrites(saveRekordboxCues, cues)
    act(() =>
      keepAutoMark(T, { kind: 'proposed', proposals: [{ ms: bar(64), sure: true, quietBars: 8 }] }),
    )
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    await screen.findByTestId('cues-marks-done-undo')
    const canSave = vi.fn(async () => false)
    window.api.traktorCanSave = canSave
    changeSettings({ traktorNmlPath: '/other/collection.nml' })
    await waitFor(() => expect(canSave).toHaveBeenCalled())
    await act(() => new Promise((r) => setTimeout(r, 0)))
    fireEvent.click(screen.getByTestId('cues-marks-done-undo'))
    expect(await screen.findByTestId('cues-marks-undo-locked')).toHaveTextContent(
      i18n.t('editor.playlists.unconfirmed'),
    )
    expect(screen.getByTestId('cues-marks-done-undo')).toBeEnabled()
    expect(screen.queryByTestId('cues-marks-undo-skipped')).toBeNull()
    expect(screen.queryByTestId('cues-marks-undo-failed')).toBeNull()
  })

  // rekordbox open keeps a save waiting in its queue, and Deshacer takes it out from there.
  const queueWritesOf = (
    save: ReturnType<typeof setup>['saveRekordboxCues'],
    cues: Record<string, TrackCues['cues']>,
    waiting: string,
  ) => {
    const queue: Record<string, QueuedCues> = {}
    vi.mocked(window.api.cues.queued).mockImplementation(async (id) => queue[id] ?? null)
    window.api.cues.undo = vi.fn(async () => {
      throw new Error('locked')
    })
    save.mockImplementation(async (reqs) => {
      for (const r of reqs)
        if (r.contentId === waiting) queue[r.contentId] = { wanted: r.wanted, fingerprint: 'f0' }
        else cues[r.contentId] = r.wanted.map((w, i) => ({ ...w, id: `n${i}` }))
      return { skipped: [] }
    })
  }

  it('counts on the line only what Deshacer could not put back, so it never names tracks already back', async () => {
    const cues: Record<string, TrackCues['cues']> = {}
    const { saveRekordboxCues } = setup({}, TARGETS, cues)
    queueWritesOf(saveRekordboxCues, cues, '103')
    proposeBoth()
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    fireEvent.click(await screen.findByTestId('cues-marks-done-undo'))
    await screen.findByTestId('cues-marks-undo-failed')
    expect(screen.getByTestId('cues-marks-done')).toHaveTextContent(
      i18n.t('editor.cues.marks.savedIn', {
        cues: i18n.t('editor.cues.marks.saved', { count: 2 }),
        count: 1,
      }),
    )
  })

  it('names only the program when Deshacer could not put back just a twin, since no selected track keeps saved cues', async () => {
    const T1 = 'traktor:M/:m/:a.wav'
    const cues: Record<string, TrackCues['cues']> = {}
    const { saveRekordboxCues } = setup({ '/m/a.wav': { traktor: T1 } }, TARGETS, cues)
    queueWritesOf(saveRekordboxCues, cues, T1)
    proposeBoth()
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    fireEvent.click(await screen.findByTestId('cues-marks-done-undo'))
    await screen.findByTestId('cues-marks-undo-failed')
    expect(screen.getByTestId('cues-marks-done').textContent).toBe(
      `Traktor${i18n.t('editor.cues.marks.undo')}`,
    )
  })

  // Nothing happened to a twin whose earlier cues were never read: saying it changed since
  // would send the DJ looking for an edit that was never made.
  it('says apart a twin it cannot put back for not knowing what it had, instead of calling it changed', async () => {
    const T1 = 'traktor:M/:m/:a.wav'
    const cues: Record<string, TrackCues['cues']> = {}
    const { saveRekordboxCues, client } = setup({ '/m/a.wav': { traktor: T1 } }, TARGETS, cues)
    saveRekordboxCues.mockImplementation(async (reqs) => {
      client.removeQueries({ queryKey: ['rekordbox-track-cues', T1] })
      for (const r of reqs) cues[r.contentId] = r.wanted.map((w, i) => ({ ...w, id: `n${i}` }))
      return { skipped: [] }
    })
    proposeBoth()
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    fireEvent.click(await screen.findByTestId('cues-marks-done-undo'))
    expect(await screen.findByTestId('cues-marks-undo-unknown')).toHaveTextContent(
      i18n.t('editor.cues.marks.undoUnknown', { count: 1 }),
    )
    expect(screen.queryByTestId('cues-marks-undo-skipped')).toBeNull()
  })

  it('counts a track edited while its save ran among the saved ones, since the program has its cues', async () => {
    const { saveRekordboxCues, takeSave } = setup()
    saveRekordboxCues.mockImplementation(async (reqs) => {
      takeSave(reqs)
      keepDraft(
        '103',
        cueDraftKey('103', 'f0', null),
        startDraft([{ ms: bar(8), kind: 1, color: 1 }], 'mine'),
        { path: '/m/a.wav', label: 'Maniac', fingerprint: 'f0' },
      )
      return { skipped: [] }
    })
    proposeBoth()
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    expect(await screen.findByTestId('cues-marks-done')).toHaveTextContent(
      i18n.t('editor.cues.marks.savedIn', {
        cues: i18n.t('editor.cues.marks.saved', { count: 3 }),
        count: 2,
      }),
    )
  })

  // Quitar pressed while the accept saves would set apart tracks whose cues are being written,
  // and what each track ends up as would depend on which finished first.
  it('turns Quitar off while the accept saves, as every other control of the block', async () => {
    const { saveRekordboxCues } = setup()
    let finish = () => {}
    saveRekordboxCues.mockImplementation(
      () => new Promise((done) => (finish = () => done({ skipped: [] }))),
    )
    proposeBoth()
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    expect(screen.getByTestId('cues-batch-discard')).toBeDisabled()
    await act(async () => finish())
  })

  it('keeps the way back of an earlier accept when the next one saves nothing, since its cues are still in the program', async () => {
    setup()
    act(() =>
      keepAutoMark('104', {
        kind: 'proposed',
        proposals: [{ ms: bar(32), sure: true, quietBars: 8 }],
      }),
    )
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    await screen.findByTestId('cues-marks-done')
    act(() => {
      keepDraft(
        '103',
        cueDraftKey('103', 'old', null),
        startDraft([{ ms: bar(8), kind: 1, color: 1 }], 'mine'),
        { path: '/m/a.wav', label: 'Maniac', fingerprint: 'old' },
      )
      keepAutoMark('103', {
        kind: 'proposed',
        proposals: [{ ms: bar(64), sure: true, quietBars: 8 }],
      })
    })
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    await waitFor(() => expect(screen.getByTestId('cues-batch-accept')).toBeEnabled())
    expect(screen.getByTestId('cues-marks-done-undo')).toBeEnabled()
  })

  it('drops the undo warning once the selection changes, so it does not stay under the section', async () => {
    const cues: Record<string, TrackCues['cues']> = {}
    const { saveRekordboxCues, changeTargets } = setup({}, TARGETS, cues)
    readBackWrites(saveRekordboxCues, cues)
    proposeBoth()
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    const undo = await screen.findByTestId('cues-marks-done-undo')
    act(() =>
      keepDraft(
        '103',
        cueDraftKey('103', 'f0', null),
        startDraft([{ ms: bar(8), kind: 1, color: 1 }], 'mine'),
        { path: '/m/a.wav', label: 'Maniac', fingerprint: 'f0' },
      ),
    )
    fireEvent.click(undo)
    await screen.findByTestId('cues-marks-undo-skipped')
    changeTargets([TARGETS[0]])
    changeTargets(TARGETS)
    expect(screen.queryByTestId('cues-marks-undo-skipped')).toBeNull()
  })

  it('names the program that refused the accept, so a Traktor track is not said to fail in rekordbox', async () => {
    const T = 'traktor:M/:m/:a.wav'
    const { saveRekordboxCues } = setup({}, [{ contentId: T, path: '/m/a.wav', label: 'Maniac' }])
    saveRekordboxCues.mockRejectedValueOnce(new Error('closed'))
    act(() =>
      keepAutoMark(T, { kind: 'proposed', proposals: [{ ms: bar(64), sure: true, quietBars: 8 }] }),
    )
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    expect(await screen.findByTestId('cues-batch-save-failed')).toHaveTextContent(
      i18n.t('editor.cues.traktor.saveFailed'),
    )
  })

  // rekordbox takes a save and may refuse it only once it applies it, such as with too many
  // cues: the line counts the tracks that entered, and the refused one is said apart.
  it('counts only the tracks whose save the program took and says the refused one failed', async () => {
    const { saveRekordboxCues, takeSave } = setup()
    saveRekordboxCues.mockImplementation(async (reqs) => {
      takeSave(reqs.filter((r) => r.contentId !== '104'))
      return { skipped: [] }
    })
    proposeBoth()
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    expect(await screen.findByTestId('cues-marks-done')).toHaveTextContent(
      i18n.t('editor.cues.marks.savedIn', {
        cues: i18n.t('editor.cues.marks.saved', { count: 2 }),
        count: 1,
      }),
    )
    expect(screen.getByTestId('cues-batch-save-failed')).toHaveTextContent(
      i18n.t('editor.cues.saveFailed'),
    )
    expect(screen.getByTestId('cues-marks-row-marked-count')).toHaveTextContent('1')
    expect(screen.getByTestId('cues-marks-row-proposed-count')).toHaveTextContent('1')
  })

  it('names no program when the refused save went to several, since any of them may have refused', async () => {
    const { saveRekordboxCues } = setup({ '/m/a.wav': { traktor: 'traktor:M/:m/:a.wav' } })
    saveRekordboxCues.mockRejectedValueOnce(new Error('closed'))
    proposeBoth()
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    expect(await screen.findByTestId('cues-batch-save-failed')).toHaveTextContent(
      i18n.t('quit.saveFailed'),
    )
  })

  it('keeps the line for the same selection only, and brings it back with that selection', async () => {
    const { changeTargets } = setup()
    proposeBoth()
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    await screen.findByTestId('cues-marks-done')
    changeTargets([TARGETS[0]])
    expect(screen.queryByTestId('cues-marks-done')).toBeNull()
    changeTargets(TARGETS)
    expect(screen.getByTestId('cues-marks-done')).toBeInTheDocument()
  })

  it('says the save failed and leaves the accepted cues for Save when the program refuses', async () => {
    const { saveRekordboxCues } = setup()
    saveRekordboxCues.mockRejectedValueOnce(new Error('closed'))
    proposeBoth()
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    expect(await screen.findByTestId('cues-batch-save-failed')).toHaveTextContent(
      i18n.t('editor.cues.saveFailed'),
    )
    expect(screen.getByTestId('cues-batch-save')).toBeInTheDocument()
    expect([...unsavedCueTracks()].sort()).toEqual(['103', '104'])
    expect(screen.queryByTestId('cues-marks-done')).toBeNull()
  })

  // The cues are only in drafts after a refused save: counting the tracks as Ya marcadas would
  // claim a CALL on every break that no program has, and Marcar would skip them.
  it('counts no track as marked when the program refuses the accept, so the rows say what the programs hold', async () => {
    const { saveRekordboxCues } = setup()
    saveRekordboxCues.mockRejectedValueOnce(new Error('closed'))
    proposeBoth()
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    await screen.findByTestId('cues-batch-save-failed')
    expect(screen.getByTestId('cues-marks-row-marked-count')).toHaveTextContent('0')
    expect(screen.getByTestId('cues-marks-row-proposed-count')).toHaveTextContent('2')
  })

  // The proposals stay after a refused save, so Aceptar is still offered: pressed again, say once
  // the DJ closed the program, it must save the drafts its first press left, not skip them as
  // the DJ's and clear the warning with nothing written.
  it('saves on a second press the cues a refused accept left, and says so', async () => {
    const { saveRekordboxCues } = setup()
    saveRekordboxCues.mockRejectedValueOnce(new Error('closed'))
    proposeBoth()
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    await screen.findByTestId('cues-batch-save-failed')
    await waitFor(() => expect(screen.getByTestId('cues-batch-accept')).toBeEnabled())
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    expect(await screen.findByTestId('cues-marks-done')).toHaveTextContent(
      i18n.t('editor.cues.marks.savedIn', {
        cues: i18n.t('editor.cues.marks.saved', { count: 3 }),
        count: 2,
      }),
    )
    expect(saveRekordboxCues).toHaveBeenCalledTimes(2)
    expect(screen.queryByTestId('cues-batch-save-failed')).toBeNull()
    expect(screen.getByTestId('cues-marks-row-marked-count')).toHaveTextContent('2')
  })

  it('keeps saying the save failed when a second press is refused too', async () => {
    const { saveRekordboxCues } = setup()
    saveRekordboxCues.mockRejectedValue(new Error('closed'))
    proposeBoth()
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    await screen.findByTestId('cues-batch-save-failed')
    await waitFor(() => expect(screen.getByTestId('cues-batch-accept')).toBeEnabled())
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.getByTestId('cues-batch-accept')).toBeEnabled())
    expect(screen.getByTestId('cues-batch-save-failed')).toBeInTheDocument()
  })

  it('keeps Marcar for the tracks not marked yet beside the line, so the result does not hide the rest', async () => {
    const { onMark } = setup({}, [
      ...TARGETS,
      { contentId: '105', path: '/m/c.wav', label: 'Tengo' },
    ])
    proposeBoth()
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    await screen.findByTestId('cues-marks-done')
    expect(screen.queryByTestId('cues-auto-mark-all')).toBeNull()
    fireEvent.click(screen.getByTestId('cues-marks-mark-rest'))
    expect(onMark).toHaveBeenCalledExactlyOnceWith(['105'])
  })

  it('hands what it saved to the phrases, as the Save button does', async () => {
    const onSaved = vi.fn()
    const { saveRekordboxCues } = setup({}, TARGETS, {}, [], { onSaved })
    proposeBoth()
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(1))
    const reqs = saveRekordboxCues.mock.calls[0][0]
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(onSaved.mock.calls.flatMap(([saved]) => saved)).toEqual(
      expect.arrayContaining(
        reqs.map((r) => ({ contentId: r.contentId, cues: r.wanted, grid: READ.grid })),
      ),
    )
    expect(
      onSaved.mock.calls.flatMap(([saved]) => saved.map((x: { contentId: string }) => x.contentId)),
    ).toHaveLength(2)
  })

  // Accepting here is the DJ's answer to these suggestions, as it is in the editor: undone
  // there, the track is empty again, and without this it got the same suggestions on its own.
  it('keeps the tracks it accepted from proposing on their own again', async () => {
    setup()
    act(() =>
      keepAutoMark('103', {
        kind: 'proposed',
        proposals: [bar(64)].map((ms) => ({ ms, sure: true, quietBars: 8 })),
      }),
    )
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    await screen.findByTestId('cues-marks-done')
    expect(autoMarkAnswered('103')).toBe(true)
    expect(autoMarkAnswered('104')).toBe(false)
  })

  it('offers only the sure ones from the button menu and leaves the doubtful ones to review by hand', async () => {
    setup()
    act(() => {
      keepAutoMark('103', {
        kind: 'proposed',
        proposals: [
          { ms: bar(64), sure: true, quietBars: 8 },
          { ms: bar(128), sure: false, quietBars: 1 },
        ],
      })
      keepAutoMark('104', {
        kind: 'proposed',
        proposals: [{ ms: bar(32), sure: false, quietBars: 0 }],
      })
    })
    fireEvent.click(screen.getByTestId('cues-batch-accept-options'))
    expect(screen.getByTestId('cues-batch-accept-all')).toHaveTextContent(
      i18n.t('editor.cues.marks.acceptAll', { count: 3 }),
    )
    expect(screen.getByTestId('cues-batch-accept-sure')).toHaveTextContent(
      i18n.t('editor.cues.marks.acceptSure', { count: 1 }),
    )
    fireEvent.click(screen.getByTestId('cues-batch-accept-sure'))
    await screen.findByTestId('cues-marks-done')
    expect(autoMarkOf('103')).toEqual({
      kind: 'proposed',
      proposals: [{ ms: bar(128), sure: false, quietBars: 1 }],
    })
  })

  // The doubtful ones accepted after Solo los seguros: one Deshacer must still reach the sure
  // ones saved first, or they could only be taken back one track at a time.
  it('joins a second accept on the same selection to the first, so Deshacer puts back what the tracks had before both', async () => {
    const cues: Record<string, TrackCues['cues']> = {}
    const { saveRekordboxCues } = setup({}, TARGETS, cues)
    readBackWrites(saveRekordboxCues, cues)
    const all = [
      { ms: bar(64), sure: true, quietBars: 8 },
      { ms: bar(128), sure: false, quietBars: 1 },
    ]
    act(() => keepAutoMark('103', { kind: 'proposed', proposals: all }))
    fireEvent.click(screen.getByTestId('cues-batch-accept-options'))
    fireEvent.click(screen.getByTestId('cues-batch-accept-sure'))
    await screen.findByTestId('cues-marks-done')
    await waitFor(() => expect(screen.getByTestId('cues-batch-accept')).toBeEnabled())
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(2))
    await waitFor(() =>
      expect(screen.getByTestId('cues-marks-done')).toHaveTextContent(
        i18n.t('editor.cues.marks.savedIn', {
          cues: i18n.t('editor.cues.marks.saved', { count: 2 }),
          count: 1,
        }),
      ),
    )
    fireEvent.click(screen.getByTestId('cues-marks-done-undo'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(3))
    expect(saveRekordboxCues.mock.calls[2][0].map((r) => [r.contentId, r.wanted])).toEqual([
      ['103', []],
    ])
    await waitFor(() => expect(autoMarkOf('103')).toEqual({ kind: 'proposed', proposals: all }))
  })

  // The refusal is said on its own. Without the line, the cues the first accept wrote would stay
  // in the program with no way back.
  it('keeps the way back of an earlier accept when the next one is refused', async () => {
    const { saveRekordboxCues } = setup()
    act(() =>
      keepAutoMark('104', {
        kind: 'proposed',
        proposals: [{ ms: bar(32), sure: true, quietBars: 8 }],
      }),
    )
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    await screen.findByTestId('cues-marks-done')
    saveRekordboxCues.mockRejectedValueOnce(new Error('closed'))
    act(() =>
      keepAutoMark('103', {
        kind: 'proposed',
        proposals: [{ ms: bar(64), sure: true, quietBars: 8 }],
      }),
    )
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    await screen.findByTestId('cues-batch-save-failed')
    expect(screen.getByTestId('cues-marks-done-undo')).toBeEnabled()
  })

  it('says the save failed under the selection it ran on only, and again when that selection comes back', async () => {
    const { saveRekordboxCues, changeTargets } = setup()
    saveRekordboxCues.mockRejectedValueOnce(new Error('closed'))
    proposeBoth()
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    await screen.findByTestId('cues-batch-save-failed')
    changeTargets([TARGETS[0]])
    expect(screen.queryByTestId('cues-batch-save-failed')).toBeNull()
    changeTargets(TARGETS)
    expect(screen.getByTestId('cues-batch-save-failed')).toBeInTheDocument()
  })

  it('accepts every proposal from the menu entry for all of them', async () => {
    setup()
    act(() => {
      keepAutoMark('103', {
        kind: 'proposed',
        proposals: [
          { ms: bar(64), sure: true, quietBars: 8 },
          { ms: bar(128), sure: false, quietBars: 1 },
        ],
      })
    })
    fireEvent.click(screen.getByTestId('cues-batch-accept-options'))
    fireEvent.click(screen.getByTestId('cues-batch-accept-all'))
    await screen.findByTestId('cues-marks-done')
    expect(autoMarkOf('103')).toEqual({ kind: 'marked' })
  })

  it('draws no menu toggle when every proposal is sure, since there is nothing to choose', () => {
    setup()
    act(() => {
      keepAutoMark('103', {
        kind: 'proposed',
        proposals: [{ ms: bar(64), sure: true, quietBars: 8 }],
      })
    })
    expect(screen.queryByTestId('cues-batch-accept-options')).toBeNull()
  })

  it('names the one boxed control by the cues it accepts', () => {
    setup()
    act(() => {
      keepAutoMark('103', {
        kind: 'proposed',
        proposals: [bar(64), bar(128)].map((ms) => ({ ms, sure: true, quietBars: 8 })),
      })
      keepAutoMark('104', {
        kind: 'proposed',
        proposals: [bar(32)].map((ms) => ({ ms, sure: true, quietBars: 8 })),
      })
    })
    expect(screen.getByTestId('cues-batch-accept')).toHaveTextContent(
      i18n.t('editor.cues.marks.accept', { count: 3 }),
    )
    expect(screen.queryByTestId('cues-batch-accept-options')).toBeNull()
    expect(screen.queryByTestId('cues-auto-mark-all')).toBeNull()
  })

  it('offers marking the rest as a word on the Sin marcar row while proposals wait, so the section keeps one boxed button', () => {
    const { onMark } = setup()
    act(() =>
      keepAutoMark('103', {
        kind: 'proposed',
        proposals: [{ ms: bar(64), sure: true, quietBars: 8 }],
      }),
    )
    fireEvent.click(
      within(screen.getByTestId('cues-marks-row-unmarked')).getByTestId('cues-marks-mark-rest'),
    )
    expect(onMark).toHaveBeenCalledExactlyOnceWith(['104'])
  })

  it('has no Marcar word on the Sin marcar row while nothing waits, where the boxed Marcar button does the job', () => {
    setup()
    expect(screen.queryByTestId('cues-marks-mark-rest')).toBeNull()
    expect(screen.getByTestId('cues-auto-mark-all')).toBeInTheDocument()
  })

  it('draws no boxed Marcar button beside the proposals, even with tracks left to mark', () => {
    setup()
    act(() =>
      keepAutoMark('103', {
        kind: 'proposed',
        proposals: [{ ms: bar(64), sure: true, quietBars: 8 }],
      }),
    )
    expect(screen.getByTestId('cues-marks-row-unmarked-count')).toHaveTextContent('1')
    expect(screen.queryByTestId('cues-auto-mark-all')).toBeNull()
  })

  // Its height is the same in both states only on screen: jsdom has no layout, so the 3x
  // visual check covers it. This keeps the one footer in place while its content changes.
  it('keeps the same footer when proposals take the place of the Marcar button', () => {
    setup()
    const footer = screen.getByTestId('cues-marks-footer')
    act(() =>
      keepAutoMark('103', {
        kind: 'proposed',
        proposals: [{ ms: bar(64), sure: true, quietBars: 8 }],
      }),
    )
    expect(screen.getByTestId('cues-marks-footer')).toBe(footer)
  })

  it('counts every selected track in one row, so the rows add up to the selection', () => {
    setup()
    expect(screen.getByTestId('cues-marks-row-unmarked-count')).toHaveTextContent('2')
    expect(screen.getByTestId('cues-marks-row-marked-count')).toHaveTextContent('0')
    act(() => keepAutoMark('103', { kind: 'none' }))
    expect(screen.getByTestId('cues-marks-row-none')).toHaveTextContent(
      i18n.t('editor.cues.marks.none'),
    )
    expect(screen.getByTestId('cues-marks-row-none-count')).toHaveTextContent('1')
    expect(screen.getByTestId('cues-marks-row-unmarked-count')).toHaveTextContent('1')
  })

  it('says how many cues the proposals bring and how many are sure, in the proposals row', () => {
    setup()
    act(() =>
      keepAutoMark('103', {
        kind: 'proposed',
        proposals: [
          { ms: bar(64), sure: true, quietBars: 8 },
          { ms: bar(96), sure: false, quietBars: 1 },
          { ms: bar(128), sure: false, quietBars: 1 },
        ],
      }),
    )
    expect(screen.getByTestId('cues-marks-detail')).toHaveTextContent(
      i18n.t('editor.cues.marks.detail', {
        cues: i18n.t('editor.cues.marks.cues', { count: 3 }),
        sure: i18n.t('editor.cues.marks.sure', { count: 1 }),
      }),
    )
    expect(screen.getByTestId('cues-marks-row-proposed-count')).toHaveTextContent('1')
  })

  it('names only the cues when all of them are sure or none is, since a sure count equal to the total adds nothing', () => {
    setup()
    act(() =>
      keepAutoMark('103', {
        kind: 'proposed',
        proposals: [
          { ms: bar(64), sure: true, quietBars: 8 },
          { ms: bar(96), sure: true, quietBars: 8 },
        ],
      }),
    )
    expect(screen.getByTestId('cues-marks-detail').textContent).toBe(
      i18n.t('editor.cues.marks.cues', { count: 2 }),
    )
    act(() =>
      keepAutoMark('103', {
        kind: 'proposed',
        proposals: [{ ms: bar(64), sure: false, quietBars: 1 }],
      }),
    )
    expect(screen.getByTestId('cues-marks-detail').textContent).toBe(
      i18n.t('editor.cues.marks.cues', { count: 1 }),
    )
  })

  it('opens in the list only the rows that need a look, so a row never shows tracks with nothing to do', () => {
    const { onShowMarked } = setup()
    act(() => {
      keepAutoMark('103', { kind: 'marked' })
      keepAutoMark('104', { kind: 'unanalysed' })
    })
    fireEvent.click(screen.getByTestId('cues-marks-row-unanalysed'))
    expect(onShowMarked).toHaveBeenCalledExactlyOnceWith('unanalysed')
    expect(screen.getByTestId('cues-marks-row-marked').tagName).toBe('DIV')
    expect(screen.queryByTestId('cues-marks-row-proposed')).toBeNull()
    expect(screen.queryByTestId('cues-marks-row-unmarked')).toBeNull()
  })

  // Without setting them apart, «Marcar N pistas» would bring the same proposals back and
  // the DJ's no would be asked again. Opening one in the full-screen editor must not either.
  it('sets the tracks apart as Descartadas on Quitar and leaves them out of Marcar, so the same proposals do not come back', () => {
    const { onMark, onShowMarked } = setup()
    act(() =>
      keepAutoMark('103', {
        kind: 'proposed',
        proposals: [{ ms: bar(64), sure: true, quietBars: 8 }],
      }),
    )
    const quit = screen.getByTestId('cues-batch-discard')
    expect(quit).toHaveTextContent(i18n.t('editor.cues.auto.drop'))
    fireEvent.click(quit)
    expect(autoMarkOf('103')).toEqual({ kind: 'discarded' })
    expect(autoMarkAnswered('103')).toBe(true)
    expect(autoMarkAnswered('104')).toBe(false)
    expect([...unsavedCueTracks()]).toEqual([])
    expect(screen.getByTestId('cues-marks-row-discarded-count')).toHaveTextContent('1')
    fireEvent.click(screen.getByTestId('cues-marks-row-discarded'))
    expect(onShowMarked).toHaveBeenCalledWith('discarded')
    fireEvent.click(screen.getByTestId('cues-auto-mark-all'))
    expect(onMark).toHaveBeenCalledExactlyOnceWith(['104'])
  })

  // Rows come and go while it marks and saves. Without its height held, the grid block jumped
  // 32 px on Marcar and 64 on Aceptar, taking its button from under the pointer.
  it('holds the height of the marks block, so the grid below stays put as rows come and go', () => {
    setup()
    expect(screen.getByTestId('cues-marks')).toHaveClass('min-h-40')
    act(() => keepAutoMark('103', { kind: 'marked' }))
    expect(screen.getByTestId('cues-marks')).toHaveClass('min-h-40')
  })

  // Analysed in the program since, the track reads the same until it is asked again, and the
  // section had no way to ask.
  it('offers to mark again the tracks the program had not analysed', () => {
    const { onMark } = setup()
    act(() => {
      keepAutoMark('103', { kind: 'unanalysed' })
      keepAutoMark('104', { kind: 'marked' })
    })
    fireEvent.click(screen.getByTestId('cues-auto-mark-all'))
    expect(onMark).toHaveBeenCalledExactlyOnceWith(['103'])
  })

  it('leaves tracks marked none, marked or unanalysed as they were on Quitar, since only proposals were thrown away', () => {
    setup({}, [
      ...TARGETS,
      { contentId: '105', path: '/m/c.wav', label: 'C' },
      { contentId: '106', path: '/m/d.wav', label: 'D' },
    ])
    act(() => {
      keepAutoMark('103', {
        kind: 'proposed',
        proposals: [{ ms: bar(64), sure: true, quietBars: 8 }],
      })
      keepAutoMark('104', { kind: 'none' })
      keepAutoMark('105', { kind: 'marked' })
      keepAutoMark('106', { kind: 'unanalysed' })
    })
    fireEvent.click(screen.getByTestId('cues-batch-discard'))
    expect(autoMarkOf('103')).toEqual({ kind: 'discarded' })
    expect(autoMarkOf('104')).toEqual({ kind: 'none' })
    expect(autoMarkOf('105')).toEqual({ kind: 'marked' })
    expect(autoMarkOf('106')).toEqual({ kind: 'unanalysed' })
  })

  // Saving from here writes the selection's cues and nothing else: an unsaved draft on a
  // track the DJ did not select is theirs to save from that track.
  it('saves the unsaved cues of the selected tracks only', async () => {
    const { saveRekordboxCues } = setup()
    const draft = (id: string) =>
      keepDraft(
        id,
        cueDraftKey(id, 'f0', null),
        startDraft([{ ms: bar(64), kind: 0, color: null }], 'mine'),
        {
          path: `/m/${id}.wav`,
          label: id,
          fingerprint: 'f0',
        },
      )
    act(() => {
      draft('103')
      draft('999')
    })
    const save = screen.getByTestId('cues-batch-save')
    expect(save).toHaveTextContent(i18n.t('editor.cues.saveAll', { count: 1 }))
    fireEvent.click(save)
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(1))
    expect(saveRekordboxCues.mock.calls[0][0].map((r) => r.contentId)).toEqual(['103'])
    await waitFor(() => expect([...unsavedCueTracks()]).toEqual(['999']))
  })

  // A draft kept from before the track was told apart sits on a grid and phrases of another
  // audio: the batch's Save leaves it unsaved rather than write it into that analysis.
  it('leaves unsaved the draft of a selected track whose program analysed another audio', async () => {
    const { saveRekordboxCues, client } = setup({}, TARGETS, {}, [], {}, {})
    const draft = (id: string) =>
      keepDraft(
        id,
        cueDraftKey(id, 'f0', null),
        startDraft([{ ms: bar(64), kind: 0, color: null }], 'mine'),
        { path: `/m/${id}.wav`, label: id, fingerprint: 'f0' },
      )
    act(() => {
      client.setQueryData(trackCuesQuery('104').queryKey, {
        ...READ,
        contentId: '104',
        analysisMs: 389_170,
        fileMs: 411_340,
      })
      draft('103')
      draft('104')
    })
    fireEvent.click(screen.getByTestId('cues-batch-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(1))
    expect(saveRekordboxCues.mock.calls[0][0].map((r) => r.contentId)).toEqual(['103'])
    await waitFor(() => expect([...unsavedCueTracks()]).toEqual(['104']))
  })

  // A grid he moved in the editor and saves from the list is his review of it, as when saved
  // from the editor. A fit the batch kept there, untouched, is Surco's grid.
  it('marks the grids he moved for review and not the fit the batch kept', async () => {
    const { saveRekordboxCues } = setup()
    const program = { bpm: 120, anchorMs: 0 }
    const moved = (id: string) => {
      const draft = {
        ...startDraft([{ ms: bar(64), kind: 0, color: null }], 'mine', [], program, '', program),
        grid: { bpm: 120, anchorMs: 5 },
      }
      keepDraft(id, cueDraftKey(id, 'f0', null), draft, {
        path: `/m/${id}.wav`,
        label: id,
        fingerprint: 'f0',
      })
      return draft
    }
    act(() => {
      moved('103')
      keepGridAdjust('104', { kind: 'adjusted', before: null, after: moved('104') })
    })
    fireEvent.click(screen.getByTestId('cues-batch-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(1))
    const marked = Object.fromEntries(
      saveRekordboxCues.mock.calls[0][0].map((r) => [r.contentId, r.handGridIn ?? null]),
    )
    expect(marked).toEqual({ '103': '', '104': null })
  })

  it('forgets every saved draft with one notification, so saving thousands of tracks does not repaint the app once per track', async () => {
    const { saveRekordboxCues } = setup()
    const draft = (id: string) =>
      keepDraft(
        id,
        cueDraftKey(id, 'f0', null),
        startDraft([{ ms: bar(64), kind: 0, color: null }], 'mine'),
        { path: `/m/${id}.wav`, label: id, fingerprint: 'f0' },
      )
    act(() => {
      draft('103')
      draft('104')
    })
    const listener = vi.fn<() => void>()
    const stop = subscribeCueDrafts(listener)
    fireEvent.click(screen.getByTestId('cues-batch-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(1))
    await waitFor(() => expect([...unsavedCueTracks()]).toEqual([]))
    stop()
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('teaches Auto from the marks of the tracks it saved, and only once they are saved', async () => {
    recordCueEdits.mockClear()
    const { saveRekordboxCues } = setup()
    const marked = startDraft([{ ms: bar(64), kind: 0, color: null }], 'mine')
    act(() => {
      keepDraft('103', cueDraftKey('103', 'f0', null), marked, {
        path: '/m/103.wav',
        label: '103',
        fingerprint: 'f0',
      })
    })
    saveRekordboxCues.mockRejectedValueOnce(new Error('closed'))
    fireEvent.click(screen.getByTestId('cues-batch-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(1))
    expect(recordCueEdits).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('cues-batch-save'))
    await waitFor(() => expect(recordCueEdits).toHaveBeenCalledTimes(1))
    expect(recordCueEdits.mock.calls[0][1]).toEqual([{ contentId: '103', draft: marked }])
  })

  // Accepting the sure ones leaves the doubtful ones for the DJ to look at: saved before he
  // does, the track would teach Auto a «no» to suggestions nobody answered.
  it('teaches Auto nothing from a track saved with doubtful suggestions still waiting', async () => {
    recordCueEdits.mockClear()
    const { saveRekordboxCues } = setup()
    act(() => {
      keepAutoMark('103', {
        kind: 'proposed',
        proposals: [
          { ms: bar(64), sure: true, quietBars: 8 },
          { ms: bar(128), sure: false, quietBars: 1 },
        ],
      })
      keepAutoMark('104', {
        kind: 'proposed',
        proposals: [{ ms: bar(32), sure: false, quietBars: 0 }],
      })
    })
    fireEvent.click(screen.getByTestId('cues-batch-accept-options'))
    fireEvent.click(screen.getByTestId('cues-batch-accept-sure'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(1))
    expect(saveRekordboxCues.mock.calls[0][0].map((r) => r.contentId)).toEqual(['103'])
    await waitFor(() => expect(recordCueEdits).toHaveBeenCalledTimes(1))
    expect(recordCueEdits.mock.calls[0][1]).toEqual([])
  })

  // A track goes on listed with its suggestions until its program takes the save, so the save
  // of an accept would read it as unanswered and Auto would never learn from a selection.
  it('teaches Auto from a track whose suggestions were all accepted', async () => {
    recordCueEdits.mockClear()
    setup()
    act(() =>
      keepAutoMark('103', {
        kind: 'proposed',
        proposals: [{ ms: bar(64), sure: true, quietBars: 8 }],
      }),
    )
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    await waitFor(() => expect(recordCueEdits).toHaveBeenCalledTimes(1))
    expect(recordCueEdits.mock.calls[0][1]).toEqual([expect.objectContaining({ contentId: '103' })])
  })

  it('keeps Marcar waiting while a grid run goes on', async () => {
    setup()
    expect(screen.getByTestId('cues-auto-mark-all')).toBeEnabled()
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    window.api.gridReviews.list = () => gate.then(() => ({ entries: [], accepted: {} }))
    let run: Promise<unknown> = Promise.resolve()
    act(() => {
      run = runGridBatch(new QueryClient(), [TARGETS[1]], testSettings)
    })
    await waitFor(() => expect(screen.getByTestId('cues-auto-mark-all')).toBeDisabled())
    await act(async () => {
      release()
      await run
    })
  })

  // Marking thirteen tracks from rekordbox's list reaches Traktor and Engine DJ too, so the
  // DJ sees beforehand how many tracks each program gets and saves them all at once.
  // Accept saves on its own, so only a refused accept leaves cues waiting for this box: these
  // tests start from one.
  it('counts what each program gets and saves the flow in all of them', async () => {
    const T1 = 'traktor:M/:m/:a.wav'
    const T2 = 'traktor:M/:m/:b.wav'
    const { saveRekordboxCues } = setup({
      '/m/a.wav': { traktor: T1 },
      '/m/b.wav': { traktor: T2, engine: 'engine:2' },
    })
    act(() => {
      keepAutoMark('103', {
        kind: 'proposed',
        proposals: [bar(64)].map((ms) => ({ ms, sure: true, quietBars: 8 })),
      })
      keepAutoMark('104', {
        kind: 'proposed',
        proposals: [bar(96)].map((ms) => ({ ms, sure: true, quietBars: 8 })),
      })
    })
    saveRekordboxCues.mockRejectedValueOnce(new Error('closed'))
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    const twins = await screen.findByTestId('cues-batch-twins')
    await waitFor(() =>
      expect(screen.getByTestId('cues-batch-twin-traktor')).toHaveTextContent('2'),
    )
    expect(screen.getByTestId('cues-batch-twin-rekordbox')).toHaveTextContent('2')
    expect(screen.getByTestId('cues-batch-twin-engine')).toHaveTextContent('1')
    expect(twins).toHaveTextContent('Engine DJ')
    expect(screen.getAllByTestId(/^cues-batch-twin-/).map((row) => row.dataset.testid)).toEqual([
      'cues-batch-twin-rekordbox',
      'cues-batch-twin-traktor',
      'cues-batch-twin-engine',
    ])
    const save = screen.getByTestId('cues-batch-save')
    expect(save).toHaveTextContent(i18n.t('editor.cues.saveAllMixed', { count: 2 }))
    fireEvent.click(save)
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(2))
    expect(saveRekordboxCues.mock.calls[1][0].map((r) => r.contentId).sort()).toEqual(
      ['103', '104', 'engine:2', T1, T2].sort(),
    )
  })

  it('asks to close each program the batch save reaches before saving, once per Save', async () => {
    const T1 = 'traktor:M/:m/:a.wav'
    const T2 = 'traktor:M/:m/:b.wav'
    const { askToApply, calls, saveRekordboxCues } = setup({
      '/m/a.wav': { traktor: T1 },
      '/m/b.wav': { traktor: T2, engine: 'engine:2' },
    })
    act(() => {
      keepAutoMark('103', {
        kind: 'proposed',
        proposals: [bar(64)].map((ms) => ({ ms, sure: true, quietBars: 8 })),
      })
      keepAutoMark('104', {
        kind: 'proposed',
        proposals: [bar(96)].map((ms) => ({ ms, sure: true, quietBars: 8 })),
      })
    })
    saveRekordboxCues.mockRejectedValueOnce(new Error('closed'))
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    await screen.findByTestId('cues-batch-twins')
    await waitFor(() => expect(screen.getByTestId('cues-batch-twin-engine')).toHaveTextContent('1'))
    calls.length = 0
    askToApply.mockClear()
    fireEvent.click(screen.getByTestId('cues-batch-save'))
    await waitFor(() => expect(calls).toEqual(['askToApply', 'save']))
    expect(askToApply).toHaveBeenCalledOnce()
    expect([...askToApply.mock.calls[0][0]].sort()).toEqual(['engine', 'rekordbox', 'traktor'])
  })

  it('hands over what the batch saved in its own library, so the automatic phrases reach these tracks too', async () => {
    const T1 = 'traktor:M/:m/:a.wav'
    const onSaved = vi.fn()
    const { saveRekordboxCues } = setup({ '/m/a.wav': { traktor: T1 } }, TARGETS, {}, [], {
      onSaved,
    })
    act(() => {
      keepAutoMark('103', {
        kind: 'proposed',
        proposals: [bar(64)].map((ms) => ({ ms, sure: true, quietBars: 8 })),
      })
      keepAutoMark('104', {
        kind: 'proposed',
        proposals: [bar(96)].map((ms) => ({ ms, sure: true, quietBars: 8 })),
      })
    })
    saveRekordboxCues.mockRejectedValueOnce(new Error('closed'))
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    await screen.findByTestId('cues-batch-twin-traktor')
    fireEvent.click(screen.getByTestId('cues-batch-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(2))
    const reqs = saveRekordboxCues.mock.calls[1][0]
    expect(reqs.map((r) => r.contentId)).toContain(T1)
    await waitFor(() =>
      expect(
        onSaved.mock.calls
          .flatMap(([saved]) => saved.map((x: { contentId: string }) => x.contentId))
          .sort(),
      ).toEqual(['103', '104']),
    )
    expect(onSaved.mock.calls.flatMap(([saved]) => saved)).toEqual(
      expect.arrayContaining(
        reqs
          .filter((r) => r.contentId !== T1)
          .map((r) => ({ contentId: r.contentId, cues: r.wanted, grid: READ.grid })),
      ),
    )
  })

  const keepHotCueDrafts = () => {
    for (const { contentId, path, label } of TARGETS)
      keepDraft(
        contentId,
        cueDraftKey(contentId, 'f0', null),
        startDraft([{ ms: bar(8), kind: 1, color: 1 }], 'mine'),
        { path, label, fingerprint: 'f0' },
      )
  }

  it('keeps the batch save busy until the counts it lacked a grid for are handed over, so nothing started meanwhile is overtaken by them', async () => {
    keepHotCueDrafts()
    const onSaved = vi.fn()
    const { saveRekordboxCues } = setup({}, TARGETS, {}, [], { onSaved })
    const pending = new Map<string, () => void>()
    vi.mocked(window.api.cues.trackCues).mockImplementation(
      (id) => new Promise((resolve) => pending.set(id, () => resolve({ ...READ, contentId: id }))),
    )
    await waitFor(() => expect(screen.getByTestId('cues-batch-save')).toBeEnabled())
    const readsBefore = vi.mocked(window.api.cues.trackCues).mock.calls.length
    fireEvent.click(screen.getByTestId('cues-batch-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(1))
    await waitFor(() =>
      expect(vi.mocked(window.api.cues.trackCues).mock.calls.length).toBeGreaterThan(readsBefore),
    )
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(screen.getByTestId('cues-batch-clear')).toBeDisabled()
    expect(onSaved).not.toHaveBeenCalled()
    for (let i = 0; i < 2; i++) {
      const [id] = vi.mocked(window.api.cues.trackCues).mock.calls.at(-1) ?? []
      await act(async () => pending.get(id as string)?.())
    }
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByTestId('cues-batch-clear')).toBeEnabled())
    expect(onSaved.mock.calls[0][0].map((x: { contentId: string }) => x.contentId)).toEqual(
      saveRekordboxCues.mock.calls[0][0].map((r) => r.contentId),
    )
  })

  it('reads no grid after the batch save when nobody asked for the phrases, so a DJ who does not use them pays nothing', async () => {
    keepHotCueDrafts()
    const { saveRekordboxCues } = setup()
    await waitFor(() => expect(screen.getByTestId('cues-batch-save')).toBeEnabled())
    const readsBefore = vi.mocked(window.api.cues.trackCues).mock.calls.length
    fireEvent.click(screen.getByTestId('cues-batch-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(1))
    await act(() => new Promise((r) => setTimeout(r, 20)))
    expect(vi.mocked(window.api.cues.trackCues).mock.calls.length).toBe(readsBefore)
  })

  it('adjusts the grids of the selection from the same panel that marks its cues', () => {
    const { onShowBadGrid } = setup()
    expect(screen.getByTestId('grid-batch-adjust')).toHaveTextContent(
      i18n.t('editor.cues.gridBatch.adjust', { count: 1 }),
    )
    fireEvent.click(screen.getByTestId('grid-batch-show'))
    expect(onShowBadGrid).toHaveBeenCalled()
  })

  it('counts the Serato tracks of the selection among what each program gets', async () => {
    const S = 'serato:/m/a.wav'
    const T1 = 'traktor:M/:m/:a.wav'
    const { saveRekordboxCues } = setup({ '/m/a.wav': { traktor: T1 } }, [
      { contentId: S, path: '/m/a.wav', label: 'Maniac' },
    ])
    act(() =>
      keepAutoMark(S, {
        kind: 'proposed',
        proposals: [bar(64)].map((ms) => ({ ms, sure: true, quietBars: 8 })),
      }),
    )
    saveRekordboxCues.mockRejectedValueOnce(new Error('closed'))
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    await waitFor(() =>
      expect(screen.getByTestId('cues-batch-twin-traktor')).toHaveTextContent('1'),
    )
    expect(screen.getByTestId('cues-batch-twin-serato')).toHaveTextContent('1')
    expect(screen.getAllByTestId(/^cues-batch-twin-/).map((row) => row.dataset.testid)).toEqual([
      'cues-batch-twin-traktor',
      'cues-batch-twin-serato',
    ])
    expect(screen.getByTestId('cues-batch-twins')).toHaveTextContent('Serato')
  })

  it('counts and saves the same files in Serato, until the DJ takes Serato out of the flows', async () => {
    const S = 'serato:/m/a.wav'
    const { saveRekordboxCues, changeSettings } = setup({ '/m/a.wav': { serato: S } }, [TARGETS[0]])
    act(() =>
      keepAutoMark('103', {
        kind: 'proposed',
        proposals: [bar(64)].map((ms) => ({ ms, sure: true, quietBars: 8 })),
      }),
    )
    saveRekordboxCues.mockRejectedValueOnce(new Error('closed'))
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    await waitFor(() => expect(screen.getByTestId('cues-batch-twin-serato')).toHaveTextContent('1'))
    changeSettings({ cueFlowToSerato: false })
    await waitFor(() => expect(screen.queryByTestId('cues-batch-twin-serato')).toBeNull())
    changeSettings({})
    await waitFor(() => expect(screen.getByTestId('cues-batch-twin-serato')).toHaveTextContent('1'))
    fireEvent.click(screen.getByTestId('cues-batch-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(2))
    expect(saveRekordboxCues.mock.calls[1][0].map((r) => r.contentId)).toEqual(['103', S])
  })

  // Saving works the other programs' cues out again with the flows as they are now, so the
  // count must too: a count kept from the old rules promises tracks the save won't reach.
  it('counts again with the new rules when the DJ changes the flow', async () => {
    const T = 'traktor:M/:m/:a.wav'
    const full = HOT_KINDS.map((kind, i) => ({ id: `r${i}`, ms: bar(150 + i), kind, color: 1 }))
    const { saveRekordboxCues, changeSettings } = setup(
      { '/m/a.wav': { rekordbox: '7' } },
      [{ contentId: T, path: '/m/a.wav', label: 'Maniac' }],
      { '7': full },
    )
    act(() =>
      keepAutoMark(T, {
        kind: 'proposed',
        proposals: [bar(64)].map((ms) => ({ ms, sure: true, quietBars: 8 })),
      }),
    )
    saveRekordboxCues.mockRejectedValueOnce(new Error('closed'))
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    await waitFor(() =>
      expect(screen.getByTestId('cues-batch-twin-rekordbox')).toHaveTextContent('1'),
    )
    changeSettings({ cueFlows: [{ ...MY_FLOW, markPoint: false }, ONE_AT_32] })
    await waitFor(() => expect(screen.queryByTestId('cues-batch-twin-rekordbox')).toBeNull())
    fireEvent.click(screen.getByTestId('cues-batch-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(2))
    expect(saveRekordboxCues.mock.calls[1][0].map((r) => r.contentId)).toEqual([T])
  })

  it('counts again when the cues stop counting as placed by the flow, so the count matches what saving writes', async () => {
    const T = 'traktor:M/:m/:a.wav'
    const { saveRekordboxCues, changeSettings } = setup({ '/m/a.wav': { traktor: T } }, [
      TARGETS[0],
    ])
    act(() =>
      keepAutoMark('103', {
        kind: 'proposed',
        proposals: [bar(64)].map((ms) => ({ ms, sure: true, quietBars: 8 })),
      }),
    )
    saveRekordboxCues.mockRejectedValueOnce(new Error('closed'))
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    await waitFor(() =>
      expect(screen.getByTestId('cues-batch-twin-traktor')).toHaveTextContent('1'),
    )
    const [{ path, label, draft }] = keptDrafts()
    act(() =>
      keepDraft(
        '103',
        cueDraftKey('103', 'f0', null),
        { ...draft, origin: {} },
        { path, label, fingerprint: 'f0' },
      ),
    )
    changeSettings({})
    await waitFor(() => expect(screen.queryByTestId('cues-batch-twin-traktor')).toBeNull())
    fireEvent.click(screen.getByTestId('cues-batch-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(2))
    expect(saveRekordboxCues.mock.calls[1][0].map((r) => r.contentId)).toEqual(['103'])
  })

  it('says how many tracks keep their unsaved changes in the other program', async () => {
    const T1 = 'traktor:M/:m/:a.wav'
    keepDraft(
      T1,
      cueDraftKey(T1, 'f0', null),
      startDraft([{ ms: bar(8), kind: 1, color: 1 }], 'mine'),
      {
        path: '/m/a.wav',
        label: 'Maniac',
        fingerprint: 'f0',
      },
    )
    const { saveRekordboxCues } = setup({ '/m/a.wav': { traktor: T1 } })
    act(() =>
      keepAutoMark('103', {
        kind: 'proposed',
        proposals: [bar(64)].map((ms) => ({ ms, sure: true, quietBars: 8 })),
      }),
    )
    saveRekordboxCues.mockRejectedValueOnce(new Error('closed'))
    fireEvent.click(screen.getByTestId('cues-batch-accept'))
    const traktor = await screen.findByTestId('cues-batch-twin-traktor')
    expect(traktor).toHaveTextContent(i18n.t('editor.cues.batch.twinsUnsaved', { count: 1 }))
    fireEvent.click(screen.getByTestId('cues-batch-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(2))
    expect(saveRekordboxCues.mock.calls[1][0].map((r) => r.contentId)).toEqual(['103'])
  })
  it('holds only the Traktor tracks back while the Traktor collection is not confirmed', async () => {
    const T1 = 'traktor:M/:m/:a.wav'
    const targets = [
      { contentId: '103', path: '/m/a.wav', label: 'Maniac' },
      { contentId: T1, path: '/m/b.wav', label: 'Summer Sky' },
      { contentId: 'engine:2', path: '/m/c.wav', label: 'Tengo' },
    ]
    for (const t of targets)
      keepDraft(
        t.contentId,
        cueDraftKey(t.contentId, 'f0', null),
        startDraft([{ ms: bar(8), kind: 1, color: 1 }], 'mine'),
        { path: t.path, label: t.label, fingerprint: 'f0' },
      )
    const saveRekordboxCues = vi.fn<Api['cues']['save']>(async () => ({ skipped: [] }))
    installApi({
      cues: {
        twins: vi.fn<Api['cues']['twins']>(async () => ({})),
        trackCues: vi.fn<Api['cues']['trackCues']>(async (id) => ({
          ...READ,
          contentId: id,
        })),
        liveCues: vi.fn<Api['cues']['liveCues']>(async (ids) =>
          Object.fromEntries(
            ids.map((id) => [id, { cues: READ.cues, fingerprint: READ.fingerprint }]),
          ),
        ),
        queued: vi.fn<Api['cues']['queued']>(async () => null),
        save: saveRekordboxCues,
      },
      traktorCanSave: async () => false,
    })
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <SettingsProvider settings={{ cueFlows: KEPT, activeCueFlow: 'mine' }}>
          <CuesBatchSection
            targets={targets}
            onMark={vi.fn()}
            onFlow={vi.fn()}
            gridCheckOf={() => ON_BEATS}
            onShowMarked={vi.fn()}
            inReview={false}
            onShowBadGrid={vi.fn()}
            onPhrases={vi.fn()}
            onRestoreComments={vi.fn()}
            onRecomposeComments={vi.fn()}
            onCommentsSaved={vi.fn()}
            onSaveSettings={vi.fn()}
          />
        </SettingsProvider>
      </QueryClientProvider>,
    )
    await waitFor(() =>
      expect(screen.getByTestId('cues-batch-save')).toHaveTextContent(
        i18n.t('editor.cues.saveAllBoth', { count: 2 }),
      ),
    )
    fireEvent.click(screen.getByTestId('cues-batch-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(1))
    expect(saveRekordboxCues.mock.calls[0][0].map((r) => r.contentId).sort()).toEqual([
      '103',
      'engine:2',
    ])
  })

  // A grid run saves the tracks it adjusted by itself at its end. Saved from here meanwhile,
  // the same tracks would go to the program twice, one save on top of the other.
  it('keeps Save waiting while a grid run goes on, which saves its own tracks', async () => {
    keepDraft(
      '103',
      cueDraftKey('103', 'f0', null),
      startDraft([{ ms: bar(8), kind: 1, color: 1 }], 'mine'),
      { path: '/m/a.wav', label: 'Maniac', fingerprint: 'f0' },
    )
    const { saveRekordboxCues } = setup()
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    window.api.gridReviews.list = () => gate.then(() => ({ entries: [], accepted: {} }))
    let run: Promise<unknown> = Promise.resolve()
    act(() => {
      run = runGridBatch(new QueryClient(), [TARGETS[1]], testSettings)
    })
    await waitFor(() => expect(screen.getByTestId('cues-batch-save')).toBeDisabled())
    fireEvent.click(screen.getByTestId('cues-batch-save'))
    expect(saveRekordboxCues).not.toHaveBeenCalled()
    await act(async () => {
      release()
      await run
    })
    await waitFor(() => expect(screen.getByTestId('cues-batch-save')).toBeEnabled())
  })
  // Accepting or clearing writes drafts on the very tracks a grid run is adjusting: the run
  // would then save cues the DJ never saw on the grid it laid, or find them changed under it.
  it.each([
    'cues-batch-accept',
    'cues-batch-accept-options',
    'cues-batch-clear',
    'cues-batch-discard',
    'cues-marks-mark-rest',
    'cues-batch-phrases',
  ])('keeps %s waiting while a grid run goes on', async (testid) => {
    setup()
    act(() => {
      keepAutoMark('103', {
        kind: 'proposed',
        proposals: [
          { ms: bar(64), sure: true, quietBars: 8 },
          { ms: bar(128), sure: false, quietBars: 1 },
        ],
      })
    })
    await waitFor(() => expect(screen.getByTestId(testid)).toBeEnabled())
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    window.api.gridReviews.list = () => gate.then(() => ({ entries: [], accepted: {} }))
    let run: Promise<unknown> = Promise.resolve()
    act(() => {
      run = runGridBatch(new QueryClient(), [TARGETS[1]], testSettings)
    })
    await waitFor(() => expect(screen.getByTestId(testid)).toBeDisabled())
    await act(async () => {
      release()
      await run
    })
    await waitFor(() => expect(screen.getByTestId(testid)).toBeEnabled())
  })
})

describe('Cues over several selected tracks of the programs Surco saves cues to', () => {
  const VDJ = [
    { contentId: 'virtualdj:/m/a.wav', path: '/m/a.wav', label: 'Maniac' },
    { contentId: 'virtualdj:/m/b.wav', path: '/m/b.wav', label: 'Summer Sky' },
  ]

  it('leaves Auto mark enabled on VirtualDJ rows, now that Surco saves their cues', () => {
    const { onMark } = setup({}, VDJ)
    const mark = screen.getByTestId('cues-auto-mark-all')
    expect(mark).toBeEnabled()
    fireEvent.click(mark)
    expect(onMark).toHaveBeenCalled()
  })

  it('leaves Auto mark enabled for a selection that mixes VirtualDJ and rekordbox rows', () => {
    setup({}, [TARGETS[0], VDJ[0]])
    expect(screen.getByTestId('cues-auto-mark-all')).toBeEnabled()
  })

  it('leaves Auto mark enabled on Serato rows, which Surco saves', () => {
    setup({}, [
      { contentId: 'serato:/m/a.mp3', path: '/m/a.mp3', label: 'A' },
      { contentId: 'serato:/m/b.mp3', path: '/m/b.mp3', label: 'B' },
    ])
    expect(screen.getByTestId('cues-auto-mark-all')).toBeEnabled()
  })
})

describe('Clearing the cues of several selected tracks', () => {
  const hot = (id: string, ms: number, kind: number) => ({ id, ms, kind, color: null })
  const loop = (id: string, ms: number) => ({ ...hot(id, ms, 1), loop: true })
  const CUES = {
    '103': [hot('a', 1000, 1), hot('b', 2000, 2), hot('c', 3000, 0), loop('l', 4000)],
    '104': [hot('d', 1000, 1)],
  }

  it('leaves the cleared tracks as unsaved drafts the Save button counts, so nothing is written until the DJ saves', async () => {
    const { saveRekordboxCues } = setup({}, TARGETS, CUES)
    fireEvent.click(screen.getByTestId('cues-batch-clear'))
    const save = await screen.findByTestId('cues-batch-save')
    expect(save).toHaveTextContent(i18n.t('editor.cues.saveAll', { count: 2 }))
    expect(saveRekordboxCues).not.toHaveBeenCalled()
  })

  // Clearing and saving leaves each track as the DJ wants it, empty; opening one in full
  // screen brought the suggestions back onto the track the DJ had just emptied.
  it('keeps the tracks it saved from proposing on their own', async () => {
    const { saveRekordboxCues } = setup({}, TARGETS, CUES)
    fireEvent.click(screen.getByTestId('cues-batch-clear'))
    await clickSave()
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalled())
    await waitFor(() => expect(autoMarkAnswered('103')).toBe(true))
    expect(autoMarkAnswered('104')).toBe(true)
  })

  // Discarding the cleared cues drops drafts of tracks a grid run may be adjusting, under it.
  it('keeps Discard of the cleared cues waiting while a grid run goes on', async () => {
    setup({}, TARGETS, CUES)
    fireEvent.click(screen.getByTestId('cues-batch-clear'))
    const discard = await screen.findByTestId('cues-batch-clear-discard')
    expect(discard).toBeEnabled()
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    window.api.gridReviews.list = () => gate.then(() => ({ entries: [], accepted: {} }))
    let run: Promise<unknown> = Promise.resolve()
    act(() => {
      run = runGridBatch(new QueryClient(), [TARGETS[1]], testSettings)
    })
    await waitFor(() => expect(screen.getByTestId('cues-batch-clear-discard')).toBeDisabled())
    await act(async () => {
      release()
      await run
    })
    await waitFor(() => expect(screen.getByTestId('cues-batch-clear-discard')).toBeEnabled())
  })

  it('puts Borrar todos los cues last, after the grid, so the most destructive action is never next to Marcar', async () => {
    setup({}, TARGETS, CUES)
    const clear = screen.getByTestId('cues-batch-clear')
    expect(
      screen.getByTestId('grid-batch').compareDocumentPosition(clear) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    fireEvent.click(clear)
    const save = await screen.findByTestId('cues-batch-save')
    expect(clear.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(save.parentElement).toContainElement(screen.getByTestId('cues-batch-clear-discard'))
  })

  it('turns the clear button off once it has cleared, so a second click has nothing to do', async () => {
    setup({}, TARGETS, CUES)
    fireEvent.click(screen.getByTestId('cues-batch-clear'))
    const clear = screen.getByTestId('cues-batch-clear')
    expect(clear).toBeDisabled()
    await screen.findByTestId('cues-batch-cleared')
  })

  it('turns the clear button off while it reads the tracks, so a second click does not read them twice', async () => {
    const { saveRekordboxCues } = setup({}, TARGETS, CUES)
    fireEvent.click(screen.getByTestId('cues-batch-clear'))
    expect(screen.getByTestId('cues-batch-clear')).toBeDisabled()
    await screen.findByTestId('cues-batch-cleared')
    expect(saveRekordboxCues).not.toHaveBeenCalled()
  })

  it('tells what goes and what stays, so the DJ knows loops survive before saving', async () => {
    setup({}, TARGETS, CUES)
    fireEvent.click(screen.getByTestId('cues-batch-clear'))
    expect(await screen.findByTestId('cues-batch-cleared-hot')).toHaveTextContent(
      i18n.t('editor.cues.batch.clearedHot', { count: 3 }),
    )
    expect(screen.getByTestId('cues-batch-cleared-calls')).toHaveTextContent(
      i18n.t('editor.cues.batch.clearedCalls', { count: 1 }),
    )
    expect(screen.getByTestId('cues-batch-cleared-loops')).toHaveTextContent(
      i18n.t('editor.cues.batch.clearedLoops', { count: 1 }),
    )
  })

  it('lists only the counts that are not zero, so the tally does not say 0 CALLs', async () => {
    setup({}, [TARGETS[1]], CUES)
    fireEvent.click(screen.getByTestId('cues-batch-clear'))
    await screen.findByTestId('cues-batch-cleared-hot')
    expect(screen.queryByTestId('cues-batch-cleared-calls')).toBeNull()
    expect(screen.queryByTestId('cues-batch-cleared-loops')).toBeNull()
    expect(screen.queryByTestId('cues-batch-cleared-unsaved')).toBeNull()
  })

  it('warns about the tracks with unsaved changes it did not touch, so the DJ does not think they were cleared', async () => {
    setup({}, TARGETS, CUES)
    act(() => {
      keepDraft(
        '103',
        cueDraftKey('103', 'f0', null),
        startDraft([{ ms: bar(64), kind: 1, color: null }], 'mine'),
        { path: '/m/103.wav', label: '103', fingerprint: 'f0' },
      )
    })
    fireEvent.click(screen.getByTestId('cues-batch-clear'))
    const row = await screen.findByTestId('cues-batch-cleared-unsaved')
    expect(row).toHaveTextContent(i18n.t('editor.cues.batch.clearedUnsaved', { count: 1 }))
  })

  it('brings back nothing to save when the DJ discards, so a misclick on Clear costs nothing', async () => {
    setup({}, TARGETS, CUES)
    fireEvent.click(screen.getByTestId('cues-batch-clear'))
    fireEvent.click(await screen.findByTestId('cues-batch-clear-discard'))
    expect([...unsavedCueTracks()]).toEqual([])
    expect(screen.queryByTestId('cues-batch-save')).toBeNull()
    expect(screen.queryByTestId('cues-batch-cleared')).toBeNull()
  })

  it('drops every cleared draft with one notification when the DJ discards, so a big discard does not repaint the app once per track', async () => {
    setup({}, TARGETS, CUES)
    fireEvent.click(screen.getByTestId('cues-batch-clear'))
    const discard = await screen.findByTestId('cues-batch-clear-discard')
    const listener = vi.fn<() => void>()
    const stop = subscribeCueDrafts(listener)
    fireEvent.click(discard)
    stop()
    expect([...unsavedCueTracks()]).toEqual([])
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('offers no discard when every track was left alone, since there is nothing to bring back', async () => {
    setup({}, [TARGETS[0]], CUES)
    act(() => {
      keepDraft(
        '103',
        cueDraftKey('103', 'f0', null),
        startDraft([{ ms: bar(64), kind: 1, color: null }], 'mine'),
        { path: '/m/103.wav', label: '103', fingerprint: 'f0' },
      )
    })
    fireEvent.click(screen.getByTestId('cues-batch-clear'))
    await screen.findByTestId('cues-batch-cleared-unsaved')
    expect(screen.queryByTestId('cues-batch-clear-discard')).toBeNull()
  })

  it('hides the tally once the cleared tracks are saved, so it does not describe work already done', async () => {
    const { saveRekordboxCues } = setup({}, TARGETS, CUES)
    fireEvent.click(screen.getByTestId('cues-batch-clear'))
    await screen.findByTestId('cues-batch-cleared')
    fireEvent.click(screen.getByTestId('cues-batch-save'))
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByTestId('cues-batch-cleared')).toBeNull())
  })

  it('drops the tally and Discard when the selection changes, so Discard never reaches tracks it was not made for', async () => {
    const { changeTargets } = setup({}, TARGETS, CUES)
    fireEvent.click(screen.getByTestId('cues-batch-clear'))
    await screen.findByTestId('cues-batch-clear-discard')
    changeTargets([TARGETS[0]])
    expect(screen.queryByTestId('cues-batch-cleared')).toBeNull()
    expect(screen.queryByTestId('cues-batch-clear-discard')).toBeNull()
  })

  it('never wipes the same track in another program, so one Clear click stays inside the selected track', async () => {
    const T1 = 'traktor:M/:m/:a.wav'
    const { saveRekordboxCues } = setup({ '/m/a.wav': { traktor: T1 } }, [TARGETS[0]], CUES)
    fireEvent.click(screen.getByTestId('cues-batch-clear'))
    await screen.findByTestId('cues-batch-cleared')
    await clickSave()
    await waitFor(() => expect(saveRekordboxCues).toHaveBeenCalledTimes(1))
    const reqs = saveRekordboxCues.mock.calls[0][0]
    expect(reqs.map((r) => r.contentId)).toEqual(['103'])
    expect(reqs[0].wanted).toEqual([{ id: 'l', ms: 4000, kind: 1, color: null }])
  })

  it('turns Clear off while its tally is showing, so a second click cannot replace it with a misleading one', async () => {
    setup({}, TARGETS, CUES)
    fireEvent.click(screen.getByTestId('cues-batch-clear'))
    await screen.findByTestId('cues-batch-clear-discard')
    expect(screen.getByTestId('cues-batch-clear')).toBeDisabled()
    fireEvent.click(screen.getByTestId('cues-batch-clear-discard'))
    expect(screen.getByTestId('cues-batch-clear')).not.toBeDisabled()
  })
})
