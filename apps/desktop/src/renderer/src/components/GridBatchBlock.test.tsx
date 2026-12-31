// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { startDraft } from '../../../shared/cueDraft'
import type { GridCheck } from '../../../shared/gridAudit'
import { type GridAside, type GridReviewEntry, gridReviewKey } from '../../../shared/gridReview'
import type { readGridsAgain as ReadGridsAgain } from '../hooks/useGridChecks'
import { trackCuesQuery } from '../hooks/useTrackCues'
import i18n from '../i18n'
import { ActionLineContext, createActionLineStore } from '../lib/actionLine'
import { SECONDARY_BUTTON_SMALL } from '../lib/buttons'
import type { AutoMarkTarget } from '../lib/cueAutoMark'
import type {
  adjustGrids as AdjustGrids,
  saveAdjustedGrids as SaveAdjustedGrids,
  undoAdjustedGrids as UndoAdjustedGrids,
} from '../lib/cueGridBatch'
import {
  forgetDraft,
  keepDraft,
  keepGridAdjust,
  resetCueSession,
  undoGridAdjusts,
} from '../lib/cueSession'
import { runGridAction, runGridBatch } from '../lib/gridBatchRun'
import type { putGridBack as PutGridBack, reviewGrid as ReviewGrid } from '../lib/gridReviewActions'
import { endReviewRun, reviewRunNow } from '../lib/reviewRun'
import { SettingsProvider } from '../lib/settingsContext'
import type { ShiftedRead } from '../lib/shiftedAudioHeld'
import { installApi, testSettings } from '../test/api'
import { GridBatchBlock } from './GridBatchBlock'

const adjustGrids = vi.hoisted(() => vi.fn<typeof AdjustGrids>())
const saveAdjustedGrids = vi.hoisted(() => vi.fn<typeof SaveAdjustedGrids>())
const undoAdjustedGrids = vi.hoisted(() => vi.fn<typeof UndoAdjustedGrids>())
vi.mock('../lib/cueGridBatch', () => ({
  adjustGrids,
  keepGridAsides: async () => {},
  saveAdjustedGrids,
  savableOf: async () => () => true,
  undoAdjustedGrids,
}))

const putGridBack = vi.hoisted(() => vi.fn<typeof PutGridBack>())
const reviewGrid = vi.hoisted(() => vi.fn<typeof ReviewGrid>())
vi.mock('../lib/gridReviewActions', async (original) => ({
  ...(await original<typeof import('../lib/gridReviewActions')>()),
  putGridBack,
  reviewGrid,
}))

// What the batch does to a track: the grids it saves and the ones it sets aside are told by
// their entries in To review, the ones it leaves pending by the draft of the session.
type Outcome = 'saved' | 'pending' | GridAside

const fingerprints = vi.hoisted(() => new Map<string, string>())
const readGridsAgain = vi.hoisted(() => vi.fn<typeof ReadGridsAgain>())
vi.mock('../hooks/useGridChecks', () => ({
  gridFingerprintOf: (contentId: string) => fingerprints.get(contentId),
  readGridsAgain,
}))

const ON_BEATS: GridCheck = { kind: 'measured', medianMs: 2, sustainedMs: -3 }
const LATE: GridCheck = { kind: 'measured', medianMs: -102, sustainedMs: -101 }

const TARGETS: AutoMarkTarget[] = [
  { contentId: '201', path: '/m/club.wav', label: 'Club Robbers' },
  { contentId: '202', path: '/m/maniac.wav', label: 'Maniac' },
  { contentId: '203', path: '/m/sky.wav', label: 'Summer Sky' },
]
const SIX: AutoMarkTarget[] = [
  ...TARGETS,
  { contentId: '204', path: '/m/four.wav', label: 'Four' },
  { contentId: '205', path: '/m/five.wav', label: 'Five' },
  { contentId: '206', path: '/m/six.wav', label: 'Six' },
]
const NO_BETTER: GridAside = { kind: 'noBetter', beforeMs: 40, afterMs: 45 }

const targetOf = (contentId: string) => SIX.find((t) => t.contentId === contentId) ?? SIX[0]
const adjustedEntry = (contentId: string, collection = ''): GridReviewEntry => ({
  collection,
  ...targetOf(contentId),
  at: 1,
  state: {
    kind: 'adjusted',
    beforeMs: 38,
    afterMs: 3,
    zones: 1,
    was: { grid: { bpm: 145, anchorMs: 40 }, cues: [], flowId: 'mine' },
    left: { grid: { bpm: 145, anchorMs: 0 }, cues: [] },
  },
})
const asideEntry = (contentId: string, reason: GridAside = NO_BETTER): GridReviewEntry => ({
  collection: '',
  ...targetOf(contentId),
  at: 1,
  state: { kind: 'aside', reason },
})

const AFTER = startDraft([], 'mine', [], { bpm: 145, anchorMs: 0 }, 'g0')

beforeAll(() => i18n.changeLanguage('es'))

afterEach(() => {
  cleanup()
  resetCueSession()
  endReviewRun()
  readGridsAgain.mockReset()
  adjustGrids.mockReset()
  saveAdjustedGrids.mockReset()
  undoAdjustedGrids.mockReset()
  putGridBack.mockReset()
  reviewGrid.mockReset()
  fingerprints.clear()
})

function setup({
  checks = { '201': LATE, '202': ON_BEATS, '203': ON_BEATS },
  results = {},
  targets = TARGETS,
  accepted = {},
  entries = [],
  toReview = false,
  reviewComing = false,
  inReview = false,
  gridFingerprint,
  reads = {},
}: {
  checks?: Record<string, GridCheck | null | undefined>
  results?: Record<string, Outcome>
  targets?: AutoMarkTarget[]
  accepted?: Record<string, string>
  entries?: GridReviewEntry[]
  toReview?: boolean
  reviewComing?: boolean
  inReview?: boolean
  gridFingerprint?: string
  reads?: Record<string, ShiftedRead>
} = {}) {
  // The store of the main process, which tells its windows of every change.
  let stored = [...entries]
  const heard = new Set<() => void>()
  const store = (next: GridReviewEntry[]) => {
    stored = next
    for (const listener of heard) listener()
    return true
  }
  const without = (ids: string[]) => stored.filter((e) => !ids.includes(e.contentId))
  installApi({
    gridReviews: {
      list: async () => ({
        entries: stored,
        accepted: Object.fromEntries(
          Object.entries(accepted).map(([contentId, fingerprint]) => [
            gridReviewKey({ collection: '', contentId }),
            fingerprint,
          ]),
        ),
      }),
      add: async (added) => store([...without(added.map((e) => e.contentId)), ...added]),
      remove: async (refs) => store(without(refs.map((ref) => ref.contentId))),
      accept: async (ref) => store(without([ref.contentId])),
      replace: async () => true,
      reviewAudio: async () => true,
      onChanged: (listener) => {
        heard.add(listener)
        return () => heard.delete(listener)
      },
    },
    cues: {
      trackCues: async (contentId) =>
        gridFingerprint === undefined
          ? null
          : {
              contentId,
              analysed: true,
              grid: [],
              strong: [],
              phrases: [],
              cues: [],
              wave: null,
              durationMs: 1000,
              fingerprint: 'f0',
              gridFingerprint,
            },
    },
  })
  putGridBack.mockImplementation(async () => ({ back: [], skipped: [], failed: false }))
  reviewGrid.mockImplementation(async () => true)
  const keepPending = (t: AutoMarkTarget) => {
    keepDraft(t.contentId, `k${t.contentId}`, AFTER, { ...t, fingerprint: 'f0' })
    keepGridAdjust(t.contentId, { kind: 'adjusted', before: null, after: AFTER })
  }
  adjustGrids.mockImplementation(async (_client, picked) => {
    // A batch reads every track before it writes anything, long after the block first
    // asked the store for its entries.
    await new Promise((resolve) => setTimeout(resolve, 0))
    const added: GridReviewEntry[] = []
    for (const t of picked) {
      const result = results[t.contentId]
      if (result === undefined) keepGridAdjust(t.contentId, { kind: 'fine' })
      else if (result === 'pending') keepPending(t)
      else if (result === 'saved') added.push(adjustedEntry(t.contentId))
      else added.push(asideEntry(t.contentId, result))
    }
    if (added.length > 0) await window.api.gridReviews.add(added)
  })
  saveAdjustedGrids.mockImplementation(async () => ({ saved: null, notListed: 0 }))
  undoAdjustedGrids.mockImplementation(async (_client, ids) => {
    undoGridAdjusts(ids)
    await window.api.gridReviews.remove(ids.map((contentId) => ({ collection: '', contentId })))
    return { back: [], skipped: [], failed: false }
  })
  const onShowInList = vi.fn()
  const onShowReview = vi.fn()
  const onOpen = vi.fn()
  const client = new QueryClient()
  for (const [contentId, read] of Object.entries(reads))
    client.setQueryData(trackCuesQuery(contentId).queryKey, read)
  const line = createActionLineStore()
  const tree = () => (
    <QueryClientProvider client={client}>
      <ActionLineContext.Provider value={line}>
        <SettingsProvider settings={{ cueGridTolerance: 10 }}>
          <GridBatchBlock
            targets={targets}
            checkOf={(contentId) => checks[contentId]}
            onShowInList={onShowInList}
            onShowReview={toReview ? onShowReview : undefined}
            reviewComing={reviewComing}
            onOpen={onOpen}
            inReview={inReview}
          />
        </SettingsProvider>
      </ActionLineContext.Provider>
    </QueryClientProvider>
  )
  let mounted = render(tree())
  return {
    line,
    showReview: () => {
      toReview = true
      reviewComing = false
      mounted.rerender(tree())
    },
    onShowInList,
    onShowReview,
    onOpen,
    keepPending,
    rerenderBlock: () => mounted.rerender(tree()),
    remountBlock: () => {
      mounted.unmount()
      mounted = render(tree())
    },
  }
}

describe('Grid over several selected tracks', () => {
  // One filled button per view: beside Marcar or Aceptar, a second fill read as a rival main action.
  it('offers to adjust as a word, leaving the fill to the marks above', () => {
    setup()
    expect(screen.getByTestId('grid-batch-adjust')).toHaveClass(
      ...SECONDARY_BUTTON_SMALL.split(' '),
    )
  })

  it('offers to adjust only the tracks that need it', () => {
    setup()
    expect(screen.getByTestId('grid-batch-adjust')).toHaveTextContent('Cuadrar 1 pista')
    expect(screen.getByTestId('grid-batch-show')).toHaveTextContent('Fuera de los golpes1')
    expect(screen.getByTestId('grid-batch-on')).toHaveTextContent('Con los golpes2')
  })

  // The DJ reviewed that grid and took it as it is: the block asking to adjust it again
  // would undo their answer. Another grid on the same track is one nobody accepted.
  it('counts a grid the DJ accepted with the ones on the beats, while the track still has that grid', async () => {
    fingerprints.set('201', 'g-201')
    fingerprints.set('202', 'g-202-now')
    setup({
      checks: { '201': LATE, '202': LATE, '203': ON_BEATS },
      accepted: { '201': 'g-201', '202': 'g-202-before' },
    })
    await waitFor(() =>
      expect(screen.getByTestId('grid-batch-show')).toHaveTextContent('Fuera de los golpes1'),
    )
    expect(screen.getByTestId('grid-batch-on')).toHaveTextContent('Con los golpes2')
    expect(screen.getByTestId('grid-batch-adjust')).toHaveTextContent('Cuadrar 1 pista')
  })

  // Accepted once, the grid was of the audio the row had then: a file replaced in place keeps
  // that fingerprint, and the DJ's answer said nothing about the audio that plays now.
  it('sets aside a grid the DJ accepted once its analysis is told of another audio', async () => {
    fingerprints.set('201', 'g-201')
    fingerprints.set('202', 'g-202')
    setup({
      checks: { '201': { kind: 'otherAudio' }, '202': LATE, '203': ON_BEATS },
      accepted: { '201': 'g-201', '202': 'g-202' },
      results: { '201': { kind: 'otherAudio' } },
    })
    await waitFor(() =>
      expect(screen.getByTestId('grid-batch-on')).toHaveTextContent('Con los golpes2'),
    )
    expect(screen.getByTestId('grid-batch-show')).toHaveTextContent('Fuera de los golpes1')
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    expect(await screen.findByTestId('grid-batch-aside')).toHaveTextContent(
      'Sin tocar, para revisar a mano1',
    )
    expect(adjustGrids.mock.calls[0][1].map((t: AutoMarkTarget) => t.contentId)).toEqual(['201'])
  })

  // Its grid can read on the beats against the file while the analysis sits a few frames off
  // it: Auto walks it so it is set aside, and the DJ finds it in To review with its Revisada.
  it('walks a track whose analysis sits a few frames off its file, its grid on the beats or not', async () => {
    setup({
      reads: { '202': { analysisMs: 389_170, fileMs: 389_302, format: 'lossless' } },
      results: { '202': { kind: 'shiftedAudio' } },
    })
    expect(screen.getByTestId('grid-batch-adjust')).toHaveTextContent('Cuadrar 2 pistas')
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    expect(await screen.findByTestId('grid-batch-aside')).toHaveTextContent(
      'Sin tocar, para revisar a mano1',
    )
    expect(adjustGrids.mock.calls[0][1].map((t: AutoMarkTarget) => t.contentId)).toEqual([
      '201',
      '202',
    ])
  })

  it('says every track already sits on the beats and offers nothing to adjust', () => {
    setup({ checks: { '201': ON_BEATS, '202': ON_BEATS, '203': ON_BEATS } })
    expect(screen.getByTestId('grid-batch-on')).toHaveTextContent('Con los golpes3')
    expect(screen.queryByTestId('grid-batch-show')).not.toBeInTheDocument()
    expect(screen.queryByTestId('grid-batch-adjust')).not.toBeInTheDocument()
  })

  // After analysing or moving grids in rekordbox with Surco open, the DJ wants to be sure the
  // counts are of the grids the program holds now.
  it('checks every selected track again, saying how far along it is in place of the word', async () => {
    let step: (done: number) => void = () => {}
    let finish: () => void = () => {}
    readGridsAgain.mockImplementation(async (_client, _ids, onStep) => {
      step = onStep
      await new Promise<void>((resolve) => {
        finish = resolve
      })
    })
    setup()
    fireEvent.click(screen.getByTestId('grid-batch-check-again'))
    expect(readGridsAgain.mock.calls[0][1]).toEqual(['201', '202', '203'])
    expect(screen.queryByTestId('grid-batch-check-again')).not.toBeInTheDocument()
    expect(screen.getByTestId('grid-batch-checking')).toHaveTextContent('1 de 3')
    act(() => step(1))
    expect(screen.getByTestId('grid-batch-checking')).toHaveTextContent('2 de 3')
    await act(async () => finish())
    expect(screen.queryByTestId('grid-batch-checking')).not.toBeInTheDocument()
    expect(screen.getByTestId('grid-batch-check-again')).toBeEnabled()
  })

  // A check that broke halfway must not leave the block counting forever, with Adjust off.
  it('gives the word back, and logs why, when checking again breaks', async () => {
    const logError = vi.fn()
    readGridsAgain.mockRejectedValueOnce(new Error('library gone'))
    setup()
    window.api.logError = logError
    fireEvent.click(screen.getByTestId('grid-batch-check-again'))
    expect(await screen.findByTestId('grid-batch-check-again')).toBeEnabled()
    expect(logError).toHaveBeenCalledWith(expect.stringContaining('library gone'))
    expect(screen.getByTestId('grid-batch-adjust')).toBeEnabled()
  })

  it('checks nothing again while measuring or while a batch runs, so two readings never cross', () => {
    setup({ checks: { '201': LATE, '202': undefined, '203': ON_BEATS } })
    expect(screen.getByTestId('grid-batch-check-again')).toBeDisabled()
  })

  it('waits while measuring so nobody adjusts half a playlist', () => {
    setup({ checks: { '201': LATE, '202': undefined, '203': ON_BEATS } })
    expect(screen.getByTestId('grid-batch-adjust')).toBeDisabled()
    expect(screen.getByTestId('grid-batch-measuring')).toHaveTextContent(
      'Midiendo la rejilla… 2 de 3',
    )
  })

  // 38 fine above and "7 were already fine" below: the count of a past run sat under the
  // count of the grids as they are, and the two never agreed.
  it('counts every track in one row only, so the rows add up to the selection', async () => {
    setup({ results: { '201': NO_BETTER } })
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    expect(await screen.findByTestId('grid-batch-aside')).toHaveTextContent(
      'Sin tocar, para revisar a mano1',
    )
    expect(screen.queryByTestId('grid-batch-show')).not.toBeInTheDocument()
    expect(screen.queryByTestId('grid-batch-adjust')).not.toBeInTheDocument()
    expect(screen.getByTestId('grid-batch-on')).toHaveTextContent('Ya iban con los golpes2')
  })

  // At a 1,080 px window with the results open the panel is 197 px, and «Sin tocar, para
  // revisar a mano» lost its last words in six languages. A label that does not fit takes a
  // second line inside its row, whole, and the row keeps its height.
  it('keeps every row label whole, on two lines inside the row where one is not enough', async () => {
    setup({ results: { '201': NO_BETTER } })
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    const row = await screen.findByTestId('grid-batch-aside')
    const label = screen.getByTestId('grid-batch-aside-label')
    expect(row).toContainElement(label)
    expect(label).toHaveTextContent(/^Sin tocar, para revisar a mano$/)
    expect(label.className).not.toMatch(/truncate/)
    expect(label.className).toMatch(/whitespace-normal/)
    expect(label.className).toMatch(/leading-tight/)
    expect(label.className).toMatch(/line-clamp-2/)
    expect(row.className).toMatch(/\bh-8\b/)
    expect(screen.getByTestId('grid-batch-on-label').className).not.toMatch(/truncate/)
  })

  // 257 tracks off a NAS take minutes, and the greyed button alone read as a press that did nothing.
  it('says which track it is on and how far along while it adjusts, and clears it when done', async () => {
    let release = () => {}
    setup({ checks: { '201': LATE, '202': LATE, '203': LATE } })
    adjustGrids.mockImplementation(async (_client, picked, _settings, onTrack) => {
      onTrack?.(1, picked[1])
      await new Promise<void>((resolve) => {
        release = resolve
      })
    })
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    await waitFor(() =>
      expect(screen.getByTestId('grid-batch-progress-track')).toHaveTextContent('Maniac'),
    )
    expect(screen.getByTestId('grid-batch-progress')).toHaveTextContent('2 de 3')
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1')
    expect(screen.getByRole('progressbar')).toHaveAccessibleName('2 de 3')
    await act(async () => release())
    await waitFor(() => expect(screen.queryByTestId('grid-batch-progress')).toBeNull())
  })

  // Leaving the selection and coming back mounts the block anew. With the run kept in the
  // block, it came back idle over a batch still going, and a second press ran it twice.
  it('still says how far along it is, with the button off, when mounted again mid-run', async () => {
    let release = () => {}
    const { remountBlock } = setup({ checks: { '201': LATE, '202': LATE, '203': LATE } })
    adjustGrids.mockImplementation(async (_client, picked, _settings, onTrack) => {
      onTrack?.(1, picked[1])
      await new Promise<void>((resolve) => {
        release = resolve
      })
    })
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    await waitFor(() =>
      expect(screen.getByTestId('grid-batch-progress-track')).toHaveTextContent('Maniac'),
    )
    remountBlock()
    expect(screen.getByTestId('grid-batch-progress')).toHaveTextContent('2 de 3')
    expect(screen.getByTestId('grid-batch-adjust')).toBeDisabled()
    await act(async () => release())
    await waitFor(() => expect(screen.queryByTestId('grid-batch-progress')).toBeNull())
    expect(screen.getByTestId('grid-batch-adjust')).toBeEnabled()
  })

  // The list's reading said the grid was off the beats; the batch, hearing it again, judged it
  // on them and neither saved it nor set it aside. «Cuadrar 1 pista» stayed offered, and each
  // press judged it the same and did nothing.
  // The batch's word holds only for the grid it heard: a grid changed since is asked about anew.
  it('offers no adjustment again for a track the batch judged on the beats', async () => {
    fingerprints.set('201', 'g0')
    const { rerenderBlock } = setup()
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    await waitFor(() => expect(adjustGrids).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByTestId('grid-batch-progress')).toBeNull())
    expect(screen.queryByTestId('grid-batch-adjust')).toBeNull()
    expect(screen.queryByTestId('grid-batch-show')).toBeNull()
    expect(screen.getByTestId('grid-batch-on')).toHaveTextContent('Con los golpes3')
    fingerprints.set('201', 'g1')
    rerenderBlock()
    expect(screen.getByTestId('grid-batch-adjust')).toHaveTextContent('Cuadrar 1 pista')
    expect(screen.getByTestId('grid-batch-show')).toHaveTextContent('Fuera de los golpes1')
  })

  it('counts a track the batch could not measure as one with no kicks to measure', async () => {
    const { rerenderBlock } = setup()
    adjustGrids.mockImplementationOnce(async () => {
      keepGridAdjust('201', { kind: 'unmeasured' })
    })
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    await waitFor(() => expect(screen.queryByTestId('grid-batch-progress')).toBeNull())
    rerenderBlock()
    expect(screen.queryByTestId('grid-batch-adjust')).toBeNull()
    expect(screen.getByTestId('grid-batch-unmeasurable')).toHaveTextContent('1')
  })

  // Adjusted below and saved with the button of the section above, the two read as unrelated.
  it('saves what it adjusted once the last track is done, and says so when the save fails', async () => {
    setup()
    saveAdjustedGrids.mockImplementation(async () => ({ saved: false, notListed: 0 }))
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    await waitFor(() => expect(saveAdjustedGrids).toHaveBeenCalledTimes(1))
    expect(saveAdjustedGrids.mock.calls[0][1]).toEqual([TARGETS[0]])
    expect(await screen.findByTestId('grid-batch-save-failed')).toBeInTheDocument()
  })

  // The run keeps each grid it adjusted as a draft and saves them all once the last track is
  // done. Those drafts showed as adjusted and unsaved, with a Save greyed by the run, for the
  // moment before its own save: a state nobody could act on.
  it('shows the tracks it walks as they were until the run is over, never as pending', async () => {
    let saveNow = () => {}
    const { keepPending } = setup()
    adjustGrids.mockImplementation(async (_client, picked) => keepPending(picked[0]))
    saveAdjustedGrids.mockImplementation(async () => {
      await new Promise<void>((resolve) => {
        saveNow = resolve
      })
      forgetDraft('201')
      await window.api.gridReviews.add([adjustedEntry('201')])
      return { saved: true, notListed: 0 }
    })
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    await waitFor(() => expect(saveAdjustedGrids).toHaveBeenCalled())
    expect(screen.queryByTestId('grid-batch-pending')).toBeNull()
    expect(screen.getByTestId('grid-batch-show')).toHaveTextContent('Fuera de los golpes1')
    await act(async () => saveNow())
    expect(await screen.findByTestId('grid-batch-adjusted')).toHaveTextContent(
      'Cuadradas y guardadas1',
    )
  })

  // Saved, a grid is told by its entry in To review, which the block reads again only once the
  // store says it changed. Between the end of the run and that reading the saved track showed
  // as off the beats again.
  it('ends the run only once it has read back the entries of what it saved', async () => {
    let readNow = () => {}
    setup()
    saveAdjustedGrids.mockImplementation(async () => {
      const list = window.api.gridReviews.list
      window.api.gridReviews.list = async () => {
        await new Promise<void>((resolve) => {
          readNow = resolve
        })
        return list()
      }
      await window.api.gridReviews.add([adjustedEntry('201')])
      return { saved: true, notListed: 0 }
    })
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    await waitFor(() => expect(saveAdjustedGrids).toHaveBeenCalled())
    await act(async () => {})
    expect(screen.getByTestId('grid-batch-progress')).toBeInTheDocument()
    await act(async () => readNow())
    await waitFor(() => expect(screen.queryByTestId('grid-batch-progress')).toBeNull())
    expect(screen.getByTestId('grid-batch-adjusted')).toBeInTheDocument()
    expect(screen.queryByTestId('grid-batch-show')).toBeNull()
  })

  // The grids are saved in the program and To review knows nothing of them: the block is the
  // only place left to say so.
  it('says how many saved grids could not be written down in To review, until the next run', async () => {
    const { remountBlock } = setup()
    saveAdjustedGrids.mockImplementation(async () => ({ saved: true, notListed: 2 }))
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    expect(await screen.findByTestId('grid-batch-not-listed')).toHaveTextContent(
      '2 guardadas no se pudieron anotar en Para revisar',
    )
    remountBlock()
    expect(screen.getByTestId('grid-batch-not-listed')).toBeInTheDocument()
    saveAdjustedGrids.mockImplementation(async () => ({ saved: true, notListed: 0 }))
    fingerprints.set('201', 'g1')
    remountBlock()
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    await waitFor(() => expect(screen.queryByTestId('grid-batch-not-listed')).toBeNull())
    await waitFor(() => expect(screen.queryByTestId('grid-batch-progress')).toBeNull())
  })

  it('says it of the pending ones saved on the DJ’s word too', async () => {
    setup({ results: { '201': 'pending' } })
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    const save = await screen.findByTestId('grid-batch-save')
    await waitFor(() => expect(save).toBeEnabled())
    saveAdjustedGrids.mockImplementation(async () => ({ saved: true, notListed: 1 }))
    fireEvent.click(save)
    expect(await screen.findByTestId('grid-batch-not-listed')).toHaveTextContent(
      '1 guardada no se pudo anotar en Para revisar',
    )
  })

  // Nobody waits for what these words start: a rejection there was heard by no one, and the
  // block went on as if the undo had been done.
  it('says it failed, and logs why, when an action of the block breaks', async () => {
    const logError = vi.fn()
    setup({ results: { '201': 'pending' } })
    window.api.logError = logError
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    const undo = await screen.findByTestId('grid-batch-undo')
    await waitFor(() => expect(undo).toBeEnabled())
    undoAdjustedGrids.mockRejectedValueOnce(new Error('ipc gone'))
    fireEvent.click(undo)
    expect(await screen.findByTestId('grid-batch-save-failed')).toBeInTheDocument()
    expect(logError).toHaveBeenCalledWith(expect.stringContaining('ipc gone'))
    expect(undo).toBeEnabled()
  })

  it('counts apart the grids it saved from the ones left pending', async () => {
    setup({
      results: { '201': 'saved', '202': 'pending' },
      checks: { '201': LATE, '202': LATE, '203': ON_BEATS },
    })
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    expect(await screen.findByTestId('grid-batch-adjusted')).toHaveTextContent(
      'Cuadradas y guardadas1',
    )
    expect(screen.getByTestId('grid-batch-pending')).toHaveTextContent('Cuadradas sin guardar')
    expect(screen.getByTestId('grid-batch-pending')).toHaveTextContent(/1$/)
  })

  it('takes back the saved grids too when the adjustment is undone', async () => {
    setup({ results: { '201': 'pending' } })
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    fireEvent.click(await screen.findByTestId('grid-batch-undo'))
    await waitFor(() => expect(undoAdjustedGrids).toHaveBeenCalledTimes(1))
    expect(undoAdjustedGrids.mock.calls[0][1]).toEqual(['201', '202', '203'])
    expect(screen.queryByTestId('grid-batch-save-failed')).toBeNull()
  })

  // A track the DJ changed after the batch is left as they have it. Saying nothing, the undo
  // read as done for every track and the grids that stayed adjusted went unnoticed.
  it('says how many tracks could not be put back because they were changed afterwards', async () => {
    setup({ results: { '201': 'pending' } })
    undoAdjustedGrids.mockImplementation(async () => ({
      back: ['201'],
      skipped: ['202', '203'],
      failed: false,
    }))
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    fireEvent.click(await screen.findByTestId('grid-batch-undo'))
    expect(await screen.findByTestId('grid-batch-not-back')).toHaveTextContent(
      '2 no se pudieron devolver porque cambiaron después',
    )
    expect(screen.queryByTestId('grid-batch-save-failed')).toBeNull()
    undoAdjustedGrids.mockImplementation(async () => ({
      back: [],
      skipped: ['202'],
      failed: false,
    }))
    fireEvent.click(screen.getByTestId('grid-batch-undo'))
    await waitFor(() =>
      expect(screen.getByTestId('grid-batch-not-back')).toHaveTextContent(
        '1 no se pudo devolver porque cambió después',
      ),
    )
  })

  // The block mounts anew whenever the selection is left and come back to. Its own word of
  // being busy went with it, so the undo could be pressed again while the first one was
  // still saving, or a batch started on top of it.
  it('holds every control, and starts nothing twice, when mounted again while an undo goes on', async () => {
    let release = (_: { back: string[]; skipped: string[]; failed: boolean }) => {}
    const { remountBlock, keepPending } = setup({
      checks: { '201': LATE, '202': LATE, '203': ON_BEATS },
    })
    act(() => keepPending(TARGETS[1]))
    undoAdjustedGrids.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve
        }),
    )
    fireEvent.click(await screen.findByTestId('grid-batch-undo'))
    await waitFor(() => expect(undoAdjustedGrids).toHaveBeenCalledTimes(1))
    remountBlock()
    expect(screen.getByTestId('grid-batch-undo')).toBeDisabled()
    expect(screen.getByTestId('grid-batch-save')).toBeDisabled()
    expect(screen.getByTestId('grid-batch-adjust')).toBeDisabled()
    const again = vi.fn(async () => ({ failed: false }))
    await act(async () => {
      void runGridAction(again)
      void runGridBatch(new QueryClient(), TARGETS, testSettings)
    })
    expect(again).not.toHaveBeenCalled()
    expect(adjustGrids).not.toHaveBeenCalled()
    await act(async () => release({ back: [], skipped: ['202'], failed: false }))
    await waitFor(() => expect(screen.getByTestId('grid-batch-undo')).toBeEnabled())
    expect(screen.getByTestId('grid-batch-not-back')).toHaveTextContent(
      '1 no se pudo devolver porque cambió después',
    )
  })

  it('starts no action of the block while a batch runs', async () => {
    let release = () => {}
    setup()
    adjustGrids.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          release = resolve
        }),
    )
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    await screen.findByTestId('grid-batch-progress')
    const action = vi.fn(async () => ({ failed: false }))
    await act(async () => {
      void runGridAction(action)
    })
    expect(action).not.toHaveBeenCalled()
    await act(async () => release())
    await waitFor(() => expect(screen.queryByTestId('grid-batch-progress')).toBeNull())
  })

  it('says nothing about tracks left as they are when every one went back', async () => {
    setup({ results: { '201': 'pending' } })
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    fireEvent.click(await screen.findByTestId('grid-batch-undo'))
    await waitFor(() => expect(undoAdjustedGrids).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByTestId('grid-batch-undo')).toBeNull())
    expect(screen.queryByTestId('grid-batch-not-back')).toBeNull()
  })

  it('says the save failed when the grids could not be saved back', async () => {
    setup({ results: { '201': 'pending' } })
    undoAdjustedGrids.mockImplementation(async () => ({ back: [], skipped: [], failed: true }))
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    fireEvent.click(await screen.findByTestId('grid-batch-undo'))
    expect(await screen.findByTestId('grid-batch-save-failed')).toBeInTheDocument()
    expect(screen.queryByTestId('grid-batch-not-back')).toBeNull()
  })

  // Out of To review the block keeps no place for a note, and one that opened there would push the
  // rest down.
  it('says in the bar how many went back with the undo and are still in To review', async () => {
    const { line } = setup({ results: { '201': 'pending' } })
    undoAdjustedGrids.mockImplementation(async () => ({
      back: ['201'],
      skipped: [],
      failed: false,
      stillListed: 1,
    }))
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    fireEvent.click(await screen.findByTestId('grid-batch-undo'))
    await waitFor(() =>
      expect(line.getState().message).toMatchObject({
        text: i18n.t('editor.cues.gridBatch.stillListed', { count: 1 }),
        tone: 'warn',
      }),
    )
  })

  // Saved from the editor or with Save all, an adjusted track is no longer waiting, and the
  // line went on counting it as unsaved.
  it('stops counting as unsaved an adjusted track once it is saved from somewhere else', async () => {
    setup({
      checks: { '201': LATE, '202': LATE, '203': ON_BEATS },
      results: { '201': 'pending', '202': 'pending' },
    })
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    expect(await screen.findByTestId('grid-batch-pending')).toHaveTextContent(/2$/)
    act(() => forgetDraft('201'))
    expect(screen.getByTestId('grid-batch-pending')).toHaveTextContent(/1$/)
    act(() => forgetDraft('202'))
    expect(screen.queryByTestId('grid-batch-pending')).toBeNull()
  })

  it('turns on the bad grid filter from the panel', () => {
    const { onShowInList } = setup()
    fireEvent.click(screen.getByTestId('grid-batch-show'))
    expect(onShowInList).toHaveBeenCalled()
  })

  it('offers to undo only while a selected track holds an adjustment', async () => {
    setup({ results: { '201': 'pending' } })
    expect(screen.queryByTestId('grid-batch-undo')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    fireEvent.click(await screen.findByTestId('grid-batch-undo'))
    await waitFor(() => expect(screen.queryByTestId('grid-batch-undo')).not.toBeInTheDocument())
  })

  it('drops the undo once the adjusted draft is saved, since there is nothing left to give back', async () => {
    setup({ results: { '201': 'pending' } })
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    await screen.findByTestId('grid-batch-undo')
    act(() => forgetDraft('201'))
    expect(screen.queryByTestId('grid-batch-undo')).not.toBeInTheDocument()
  })

  it('drops the undo once every adjusted track was retouched in the editor, which undo leaves as it is', async () => {
    const { rerenderBlock } = setup({
      checks: { '201': LATE, '202': LATE, '203': ON_BEATS },
      results: { '201': 'pending', '202': 'pending' },
    })
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    await screen.findByTestId('grid-batch-undo')
    const retouch = (contentId: string) =>
      keepDraft(contentId, `k${contentId}`, { ...AFTER }, { ...TARGETS[0], fingerprint: 'f0' })
    act(() => retouch('201'))
    rerenderBlock()
    expect(screen.getByTestId('grid-batch-undo')).toBeInTheDocument()
    act(() => retouch('202'))
    rerenderBlock()
    expect(screen.queryByTestId('grid-batch-undo')).not.toBeInTheDocument()
  })

  it('counts the tracks with no beats to measure apart from the ones on the beats', () => {
    setup({ checks: { '201': LATE, '202': null, '203': ON_BEATS } })
    expect(screen.getByTestId('grid-batch-show')).toHaveTextContent('Fuera de los golpes1')
    expect(screen.getByTestId('grid-batch-on')).toHaveTextContent('Con los golpes1')
    expect(screen.getByTestId('grid-batch-unmeasurable')).toHaveTextContent('Sin golpes que medir1')
  })

  it('never counts as on the beats a track that could not be measured', () => {
    setup({ checks: { '201': ON_BEATS, '202': null, '203': ON_BEATS } })
    expect(screen.getByTestId('grid-batch-on')).toHaveTextContent('Con los golpes2')
    expect(screen.getByTestId('grid-batch-unmeasurable')).toHaveTextContent('Sin golpes que medir1')
    expect(screen.queryByTestId('grid-batch-adjust')).not.toBeInTheDocument()
  })

  it('shows only the unmeasurable row when no track could be measured', () => {
    setup({ checks: { '201': null, '202': null, '203': null } })
    expect(screen.queryByTestId('grid-batch-on')).not.toBeInTheDocument()
    expect(screen.getByTestId('grid-batch-unmeasurable')).toHaveTextContent('Sin golpes que medir3')
  })

  it('stays out of a selection whose grids all come from Serato', () => {
    setup({
      targets: [{ contentId: 'serato:/m/a.mp3', path: '/m/a.mp3', label: 'A' }],
      checks: { 'serato:/m/a.mp3': null },
    })
    expect(screen.queryByTestId('grid-batch')).not.toBeInTheDocument()
  })

  // With To review hidden in Settings there is no list to go to: the block said «1» and the
  // DJ had no way to learn which track Surco had left, or why.
  it('names each track set aside, with its reason, when To review is hidden', async () => {
    const { onOpen } = setup({
      checks: { '201': LATE, '202': LATE, '203': ON_BEATS },
      entries: [asideEntry('201'), asideEntry('202', { kind: 'locked' })],
    })
    expect(screen.queryByTestId('grid-batch-aside-list')).not.toBeInTheDocument()
    fireEvent.click(await screen.findByTestId('grid-batch-aside'))
    const items = screen.getAllByTestId('grid-batch-aside-item')
    expect(items.map((i) => i.textContent)).toEqual([
      'Club RobbersCuadrarla no la mejoraVerla',
      'ManiacBloqueada en rekordboxVerla',
    ])
    fireEvent.click(screen.getAllByTestId('grid-batch-aside-open')[1])
    expect(onOpen).toHaveBeenCalledWith('202')
  })

  // A track the batch would not square by itself is squared by Cuadrar in the editor: the row
  // says so, and opens it there as any other.
  it('sends a track the batch left for the editor to the editor, by its row', async () => {
    const { onOpen } = setup({
      checks: { '201': LATE, '202': LATE, '203': ON_BEATS },
      entries: [asideEntry('201', { kind: 'editor', beforeMs: 60 })],
    })
    fireEvent.click(await screen.findByTestId('grid-batch-aside'))
    const [item] = screen.getAllByTestId('grid-batch-aside-item')
    expect(item).toHaveTextContent('Club RobbersCuádrala en el editorVerla')
    fireEvent.click(screen.getByTestId('grid-batch-aside-open'))
    expect(onOpen).toHaveBeenCalledWith('201')
  })

  // Where To review is shown the row takes the DJ there, the one place that lists them.
  it('goes to To review from the row, with no list of its own, when it is shown', async () => {
    const { onShowReview } = setup({ entries: [asideEntry('201')], toReview: true })
    fireEvent.click(await screen.findByTestId('grid-batch-aside'))
    expect(onShowReview).toHaveBeenCalled()
    expect(screen.queryByTestId('grid-batch-aside-list')).not.toBeInTheDocument()
  })

  // «1 ajustada y guardada» was all the block said of a batch: nothing of the ones it would
  // not touch, and nothing at all once Surco was opened again.
  it('counts each of six tracks in the one row that says what happened to it', async () => {
    const { keepPending } = setup({
      targets: SIX,
      checks: { '201': LATE, '202': LATE, '203': LATE, '204': LATE, '205': ON_BEATS, '206': null },
      entries: [adjustedEntry('201'), asideEntry('202')],
    })
    act(() => keepPending(SIX[2]))
    expect(await screen.findByTestId('grid-batch-adjusted')).toHaveTextContent(
      'Cuadradas y guardadas1',
    )
    expect(screen.getByTestId('grid-batch-aside')).toHaveTextContent(
      'Sin tocar, para revisar a mano1',
    )
    expect(screen.getByTestId('grid-batch-pending')).toHaveTextContent(
      'Cuadradas sin guardarGuardar1',
    )
    expect(screen.getByTestId('grid-batch-show')).toHaveTextContent('Fuera de los golpes1')
    expect(screen.getByTestId('grid-batch-on')).toHaveTextContent('Ya iban con los golpes1')
    expect(screen.getByTestId('grid-batch-unmeasurable')).toHaveTextContent('Sin golpes que medir1')
    expect(screen.getByTestId('grid-batch-adjust')).toHaveTextContent('Cuadrar 1 pista')
  })

  // A track set aside still measures off the beats. Counted there too, the button offered
  // to adjust again the very grid Surco had just said it would not touch.
  it('keeps a track with an entry out of the rows of the grids as they measure', async () => {
    setup({
      checks: { '201': LATE, '202': null, '203': ON_BEATS },
      entries: [asideEntry('201'), adjustedEntry('202')],
    })
    await screen.findByTestId('grid-batch-aside')
    expect(screen.queryByTestId('grid-batch-show')).not.toBeInTheDocument()
    expect(screen.queryByTestId('grid-batch-unmeasurable')).not.toBeInTheDocument()
    expect(screen.queryByTestId('grid-batch-adjust')).not.toBeInTheDocument()
  })

  // Content id 201 of the rekordbox database open before is another track: what Surco did to
  // that one says nothing of this one, which still measures off the beats.
  it('does not count for a track the entry its content id has in another collection', async () => {
    setup({ entries: [adjustedEntry('201', '/db/other/master.db')] })
    await waitFor(() => expect(screen.getByTestId('grid-batch-on')).toBeInTheDocument())
    await act(async () => {})
    expect(screen.queryByTestId('grid-batch-adjusted')).not.toBeInTheDocument()
    expect(screen.getByTestId('grid-batch-show')).toHaveTextContent('Fuera de los golpes1')
  })

  it('takes the DJ to To review from what the batch saved or set aside', async () => {
    const { onShowReview } = setup({
      toReview: true,
      entries: [adjustedEntry('201'), asideEntry('202')],
    })
    fireEvent.click(await screen.findByTestId('grid-batch-adjusted'))
    fireEvent.click(screen.getByTestId('grid-batch-aside'))
    expect(screen.getByTestId('grid-batch-in-review')).toHaveTextContent(
      'Las 2 están en Para revisarRevisar',
    )
    fireEvent.click(screen.getByTestId('grid-batch-in-review'))
    expect(onShowReview).toHaveBeenCalledTimes(2)
    expect(reviewRunNow()?.queue.map((i) => i.contentId)).toEqual(['202'])
  })

  // The line is where the DJ lands after a batch: with tracks set aside, what they want next is
  // to go through them, not to look at a list of them.
  it('starts a review of the tracks it set aside from its line, in the order of the selection', async () => {
    setup({ toReview: true, entries: [adjustedEntry('201'), asideEntry('203'), asideEntry('202')] })
    fireEvent.click(await screen.findByTestId('grid-batch-in-review'))
    expect(reviewRunNow()?.queue.map((i) => i.contentId)).toEqual(['202', '203'])
  })

  it('still shows To review from its line when nothing was set aside', async () => {
    const { onShowReview } = setup({ toReview: true, entries: [adjustedEntry('201')] })
    expect(await screen.findByTestId('grid-batch-in-review')).toHaveTextContent(
      'Está en Para revisarVerla',
    )
    fireEvent.click(screen.getByTestId('grid-batch-in-review'))
    expect(onShowReview).toHaveBeenCalled()
    expect(reviewRunNow()).toBeNull()
  })

  // «Las 2 están en Para revisar» was cut beside Verlas in the 197 px panel: whole, on two lines.
  it('keeps the To review line whole beside its link', async () => {
    setup({ toReview: true, entries: [asideEntry('202')] })
    const label = within(await screen.findByTestId('grid-batch-in-review')).getByTestId(
      'grid-batch-in-review-label',
    )
    expect(label.className).not.toMatch(/truncate/)
    expect(label.className).toMatch(/whitespace-normal/)
  })

  // At 197 px no language has room for the line and its links on one line, and the undo comes
  // and goes beside them: under 19rem the words take their own line and the links the one
  // under it, undo or not, so the block keeps its height as the batch goes on.
  it('gives the To review words a line of their own and the links the next in a narrow block', async () => {
    setup({ toReview: true, entries: [asideEntry('202')] })
    const link = await screen.findByTestId('grid-batch-in-review')
    expect(screen.getByTestId('grid-batch')).toHaveClass('@container')
    expect(link).toHaveClass('@max-[19rem]:flex-col', '@max-[19rem]:items-start')
    expect(link.parentElement).toHaveClass('relative', '@max-[19rem]:min-h-[34px]')
  })

  it('puts Undo in the links’ line of a narrow block, off the words’ line', async () => {
    setup({ results: { '201': 'pending' } })
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    const undo = await screen.findByTestId('grid-batch-undo')
    expect(undo).toHaveClass(
      '@max-[19rem]:absolute',
      '@max-[19rem]:right-0',
      '@max-[19rem]:bottom-0',
    )
  })

  // In the 197 px panel «Ausgerichtet, nicht gespeichert» had 58 px beside Speichern: the
  // button keeps its icon there, named by its word, and the label its two lines.
  it('keeps Save to its icon in a narrow block, named by its word', async () => {
    setup({ results: { '201': 'pending' } })
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    const save = await screen.findByTestId('grid-batch-save')
    expect(save).toHaveAccessibleName('Guardar')
    const word = within(save).getByTestId('grid-batch-save-word')
    expect(word).toHaveTextContent('Guardar')
    expect(word).toHaveClass('hidden', '@[19rem]:inline')
    expect(within(save).getByTestId('grid-batch-save-icon').getAttribute('class')).toMatch(
      /@\[19rem\]:hidden/,
    )
  })

  it('speaks of the one track when a single one is in To review', async () => {
    setup({ toReview: true, entries: [asideEntry('202')] })
    expect(await screen.findByTestId('grid-batch-in-review')).toHaveTextContent(
      'Está en Para revisarRevisar',
    )
  })

  // To review shows up once the whole collection is read, about a second after the editor: the
  // line arrived then and pushed down everything under the block.
  it('keeps the place of the line to To review while the list is still being read', async () => {
    const { showReview, onShowReview } = setup({ reviewComing: true, entries: [asideEntry('202')] })
    const waiting = await screen.findByTestId('grid-batch-in-review')
    expect(waiting).toBeDisabled()
    expect(waiting).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByTestId('grid-batch-aside')).not.toHaveAttribute('aria-expanded')
    fireEvent.click(screen.getByTestId('grid-batch-aside'))
    expect(screen.queryByTestId('grid-batch-aside-list')).not.toBeInTheDocument()

    showReview()

    expect(screen.getByTestId('grid-batch-in-review')).toBe(waiting)
    expect(waiting).toBeEnabled()
    expect(waiting).not.toHaveAttribute('aria-hidden')
    fireEvent.click(waiting)
    expect(reviewRunNow()?.queue.map((i) => i.contentId)).toEqual(['202'])
    expect(onShowReview).not.toHaveBeenCalled()
  })

  // With To review hidden in Settings the entries are kept all the same, but a link to a
  // list that is not there goes nowhere. The ones set aside unfold in the block itself.
  it('offers no way to a list the DJ has hidden', async () => {
    const { onShowReview } = setup({ entries: [adjustedEntry('201'), asideEntry('202')] })
    expect((await screen.findByTestId('grid-batch-adjusted')).tagName).toBe('DIV')
    fireEvent.click(screen.getByTestId('grid-batch-aside'))
    expect(onShowReview).not.toHaveBeenCalled()
    expect(screen.queryByTestId('grid-batch-in-review')).not.toBeInTheDocument()
  })

  // The way back lived in the session, so closing Surco made every batch permanent.
  it('offers to undo the grids of an earlier session, known by their entries alone', async () => {
    setup({ entries: [adjustedEntry('201')] })
    fireEvent.click(await screen.findByTestId('grid-batch-undo'))
    await waitFor(() => expect(undoAdjustedGrids).toHaveBeenCalledTimes(1))
    expect(undoAdjustedGrids.mock.calls[0][1]).toEqual(['201', '202', '203'])
    await waitFor(() => expect(screen.queryByTestId('grid-batch-undo')).not.toBeInTheDocument())
    expect(screen.queryByTestId('grid-batch-adjusted')).not.toBeInTheDocument()
  })

  it('offers no undo over grids Surco only set aside', async () => {
    setup({ entries: [asideEntry('201')] })
    await screen.findByTestId('grid-batch-aside')
    expect(screen.queryByTestId('grid-batch-undo')).not.toBeInTheDocument()
  })

  // Pending are the adjustments the batch would not save by itself, over changes of the DJ.
  it('saves the pending ones on the DJ’s word, and says so when that save fails', async () => {
    setup({ results: { '201': 'pending' } })
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    const save = await screen.findByTestId('grid-batch-save')
    await waitFor(() => expect(save).toBeEnabled())
    saveAdjustedGrids.mockClear()
    saveAdjustedGrids.mockImplementation(async () => ({ saved: false, notListed: 0 }))
    fireEvent.click(save)
    await waitFor(() => expect(saveAdjustedGrids).toHaveBeenCalledTimes(1))
    expect(saveAdjustedGrids.mock.calls[0][1]).toEqual(TARGETS)
    expect(saveAdjustedGrids.mock.calls[0][3]).toBe('pending')
    expect(await screen.findByTestId('grid-batch-save-failed')).toBeInTheDocument()
  })

  // The block that started the run was gone by the time its save failed, and the one
  // mounted in its place never heard of it.
  it('says the save failed in a block mounted while the batch ran, until the next run', async () => {
    let release = () => {}
    const { remountBlock } = setup()
    adjustGrids.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          release = resolve
        }),
    )
    saveAdjustedGrids.mockImplementation(async () => ({ saved: false, notListed: 0 }))
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    await screen.findByTestId('grid-batch-progress')
    remountBlock()
    await act(async () => release())
    expect(await screen.findByTestId('grid-batch-save-failed')).toBeInTheDocument()
    remountBlock()
    expect(screen.getByTestId('grid-batch-save-failed')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    await waitFor(() => expect(screen.queryByTestId('grid-batch-save-failed')).toBeNull())
    await act(async () => release())
  })
})

// A selection inside To review is the tracks Surco is asking about. One of them is answered
// with «Volver a la anterior» and «Revisada» on its notice, and several get the same two.
describe('Grid over several tracks selected in To review', () => {
  const IN_REVIEW = {
    inReview: true,
    checks: { '201': ON_BEATS, '202': LATE, '203': LATE },
    entries: [adjustedEntry('201'), asideEntry('202')],
  }

  it('offers the two answers of one track in place of the undo', async () => {
    setup(IN_REVIEW)
    expect(await screen.findByTestId('grid-batch-back')).toHaveTextContent('Volver a la anterior')
    expect(screen.getByTestId('grid-batch-done')).toHaveTextContent('Revisadas')
    expect(screen.queryByTestId('grid-batch-undo')).not.toBeInTheDocument()
  })

  // A track is in To review for its conversion too, with a grid nobody has touched. The row
  // said «Fuera de los golpes 1» and nothing there could put it right.
  it('still offers to adjust the grids off the beats that Surco has not touched', async () => {
    setup(IN_REVIEW)
    await screen.findByTestId('grid-batch-done')
    expect(screen.getByTestId('grid-batch-show')).toHaveTextContent('Fuera de los golpes1')
    expect(screen.getByTestId('grid-batch-adjust')).toHaveTextContent('Cuadrar 1 pista')
    fireEvent.click(screen.getByTestId('grid-batch-adjust'))
    await waitFor(() => expect(adjustGrids).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByTestId('grid-batch-progress')).toBeNull())
  })

  it('offers no adjustment there when every grid off the beats is one Surco already answered for', async () => {
    setup({ ...IN_REVIEW, checks: { '201': ON_BEATS, '202': LATE, '203': ON_BEATS } })
    await screen.findByTestId('grid-batch-done')
    expect(screen.queryByTestId('grid-batch-adjust')).not.toBeInTheDocument()
  })

  it('speaks of one grid when only one of the selected tracks has an entry', async () => {
    setup({ ...IN_REVIEW, entries: [asideEntry('202')] })
    expect(await screen.findByTestId('grid-batch-done')).toHaveTextContent(/^Revisada$/)
  })

  // There is no grid to go back to on a track Surco did not touch.
  it('offers no way back when Surco adjusted none of them', async () => {
    setup({ ...IN_REVIEW, entries: [asideEntry('202')] })
    await screen.findByTestId('grid-batch-done')
    expect(screen.queryByTestId('grid-batch-back')).not.toBeInTheDocument()
  })

  it('offers neither over tracks that are in To review for something else', async () => {
    setup({ ...IN_REVIEW, entries: [] })
    await screen.findByTestId('grid-batch-show')
    expect(screen.queryByTestId('grid-batch-back')).not.toBeInTheDocument()
    expect(screen.queryByTestId('grid-batch-done')).not.toBeInTheDocument()
  })

  it('puts back the grids Surco adjusted, holding both answers while it saves, and counts the ones the DJ changed since', async () => {
    let release = (_: { back: string[]; skipped: string[]; failed: boolean }) => {}
    setup(IN_REVIEW)
    putGridBack.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve
        }),
    )
    fireEvent.click(await screen.findByTestId('grid-batch-back'))
    await waitFor(() => expect(putGridBack).toHaveBeenCalledTimes(1))
    expect(putGridBack.mock.calls[0][3]).toEqual([adjustedEntry('201'), asideEntry('202')])
    expect(screen.getByTestId('grid-batch-back')).toBeDisabled()
    expect(screen.getByTestId('grid-batch-done')).toBeDisabled()
    await act(async () => release({ back: [], skipped: ['201'], failed: false }))
    expect(await screen.findByTestId('grid-batch-not-back')).toHaveTextContent(
      '1 no se pudo devolver porque cambió después',
    )
    expect(screen.getByTestId('grid-batch-back')).toBeEnabled()
  })

  it('says the save failed when the grids could not be saved back', async () => {
    setup(IN_REVIEW)
    putGridBack.mockImplementation(async () => ({ back: [], skipped: [], failed: true }))
    fireEvent.click(await screen.findByTestId('grid-batch-back'))
    expect(await screen.findByTestId('grid-batch-save-failed')).toBeInTheDocument()
  })

  // Said as a save that failed, the DJ would save again grids that are already back.
  // The note is one line of a narrow panel, so the sentence is only read aloud.
  it('says how many went back and are still in To review', async () => {
    const { line } = setup(IN_REVIEW)
    putGridBack.mockImplementation(async () => ({
      back: ['201'],
      skipped: [],
      failed: false,
      stillListed: 1,
    }))
    fireEvent.click(await screen.findByTestId('grid-batch-back'))
    expect(await screen.findByTestId('grid-batch-not-reviewed')).toHaveTextContent(
      /^1 sigue en Para revisar$/,
    )
    expect(line.getState().announcements.at(-1)?.text).toBe(
      i18n.t('editor.cues.gridBatch.stillListed', { count: 1 }),
    )
    expect(screen.queryByTestId('grid-batch-save-failed')).toBeNull()
  })

  // Reviewed on a grid set aside takes it as it is, so each goes with the grid its track has.
  it('reviews every selected grid, each with the grid its track holds', async () => {
    fingerprints.set('201', 'g-201')
    fingerprints.set('202', 'g-202')
    setup(IN_REVIEW)
    fireEvent.click(await screen.findByTestId('grid-batch-done'))
    await waitFor(() => expect(reviewGrid).toHaveBeenCalledTimes(2))
    expect(reviewGrid.mock.calls.map(([, entry, fingerprint]) => [entry, fingerprint])).toEqual([
      [adjustedEntry('201'), 'g-201'],
      [asideEntry('202'), 'g-202'],
    ])
  })

  // Only a new analysis in the program mends a track analysed on another audio: taken as it is,
  // it would leave To review still wrong. Its entry, or the sweep telling it apart before the
  // entry says so, keeps it out of Reviewed.
  it('reviews none of the selected tracks analysed on another audio, counting only the rest', async () => {
    fingerprints.set('201', 'g-201')
    fingerprints.set('202', 'g-202')
    fingerprints.set('203', 'g-203')
    setup({
      inReview: true,
      checks: { '201': ON_BEATS, '202': LATE, '203': { kind: 'otherAudio' } },
      entries: [asideEntry('201', { kind: 'otherAudio' }), asideEntry('202'), asideEntry('203')],
    })
    expect(await screen.findByTestId('grid-batch-done')).toHaveTextContent(/^Revisada$/)
    fireEvent.click(screen.getByTestId('grid-batch-done'))
    await waitFor(() => expect(reviewGrid).toHaveBeenCalledTimes(1))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(reviewGrid.mock.calls.map(([, entry]) => entry)).toEqual([asideEntry('202')])
  })

  it('offers no Reviewed when every selected track is analysed on another audio', async () => {
    setup({
      inReview: true,
      checks: { '201': ON_BEATS, '202': LATE, '203': { kind: 'otherAudio' } },
      entries: [asideEntry('201', { kind: 'otherAudio' }), asideEntry('203')],
    })
    expect(await screen.findByTestId('grid-batch-aside')).toHaveTextContent('2')
    expect(screen.queryByTestId('grid-batch-done')).not.toBeInTheDocument()
  })

  it('reads the grid of a track nobody measured before taking it as it is', async () => {
    setup({ ...IN_REVIEW, entries: [asideEntry('202')], gridFingerprint: 'g-read' })
    fireEvent.click(await screen.findByTestId('grid-batch-done'))
    await waitFor(() => expect(reviewGrid).toHaveBeenCalledTimes(1))
    expect(reviewGrid.mock.calls[0][2]).toBe('g-read')
  })

  // Accepted without knowing which grid, any grid the track ever had would pass for it.
  it('leaves to review a grid set aside on a track that cannot be read', async () => {
    setup({ ...IN_REVIEW, entries: [asideEntry('202')] })
    const done = await screen.findByTestId('grid-batch-done')
    fireEvent.click(done)
    await waitFor(() => expect(done).toBeDisabled())
    await waitFor(() => expect(done).toBeEnabled())
    expect(reviewGrid).not.toHaveBeenCalled()
  })

  // Pressed, the button lit up again and nothing said why some of them were still there.
  // In the narrow panel the whole sentence was cut before what it says, so it is only read aloud.
  it('says under the answers how many could not be reviewed, until the next one', async () => {
    fingerprints.set('201', 'g-201')
    fingerprints.set('202', 'g-202')
    setup(IN_REVIEW)
    reviewGrid.mockImplementation(async () => {
      throw new Error('store is locked')
    })
    fireEvent.click(await screen.findByTestId('grid-batch-done'))
    const said = await screen.findByTestId('grid-batch-not-reviewed')
    expect(said).toHaveTextContent(/^2 sin revisar$/)
    expect(screen.getByTestId('grid-batch-note-line')).toContainElement(said)
    expect(screen.queryByTestId('grid-batch-save-failed')).toBeNull()

    reviewGrid.mockImplementation(async (_client, entry) => entry.contentId === '201')
    fireEvent.click(screen.getByTestId('grid-batch-done'))
    await waitFor(() =>
      expect(screen.getByTestId('grid-batch-not-reviewed')).toHaveTextContent('1 sin revisar'),
    )
    reviewGrid.mockImplementation(async () => true)
    fireEvent.click(screen.getByTestId('grid-batch-done'))
    await waitFor(() => expect(screen.queryByTestId('grid-batch-not-reviewed')).toBeNull())
    // Its line stays without it, or what is below would jump with each try.
    expect(screen.getByTestId('grid-batch-note-line')).toBeInTheDocument()
  })

  // 2,424 tracks selected and «Adjust 121»: the run walked all of them, twenty times longer,
  // with the bar counting over the whole selection.
  describe('the tracks the run receives', () => {
    const OFF_AT_TWO_AND_FOUR = {
      '201': ON_BEATS,
      '202': LATE,
      '203': ON_BEATS,
      '204': LATE,
      '205': ON_BEATS,
    }
    const FIVE = SIX.slice(0, 5)

    it('walks only the tracks the button counts, and the bar counts over them', async () => {
      let release = () => {}
      setup({ targets: FIVE, checks: OFF_AT_TWO_AND_FOUR })
      adjustGrids.mockImplementation(async (_client, picked, _settings, onTrack) => {
        onTrack?.(0, picked[0])
        await new Promise<void>((resolve) => {
          release = resolve
        })
      })
      expect(screen.getByTestId('grid-batch-adjust')).toHaveTextContent('Cuadrar 2 pistas')
      fireEvent.click(screen.getByTestId('grid-batch-adjust'))
      await waitFor(() =>
        expect(screen.getByTestId('grid-batch-progress')).toHaveTextContent('1 de 2'),
      )
      expect(adjustGrids.mock.calls[0][1].map((t) => t.contentId)).toEqual(['202', '204'])
      expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuemax', '2')
      await act(async () => release())
      await waitFor(() => expect(screen.queryByTestId('grid-batch-progress')).toBeNull())
    })

    it('leaves out what an earlier pass adjusted, set aside or the DJ took as it is', async () => {
      fingerprints.set('205', 'g-205')
      setup({
        targets: FIVE,
        checks: { '201': LATE, '202': LATE, '203': LATE, '204': LATE, '205': LATE },
        entries: [adjustedEntry('201'), asideEntry('202')],
        accepted: { '205': 'g-205' },
      })
      await screen.findByTestId('grid-batch-aside')
      fireEvent.click(screen.getByTestId('grid-batch-adjust'))
      await waitFor(() => expect(adjustGrids).toHaveBeenCalledTimes(1))
      expect(adjustGrids.mock.calls[0][1].map((t) => t.contentId)).toEqual(['203', '204'])
    })

    it('takes a track still being measured on the next press, once it reads off', async () => {
      const checks: Record<string, GridCheck | null | undefined> = {
        ...OFF_AT_TWO_AND_FOUR,
        '204': undefined,
      }
      const { rerenderBlock } = setup({ targets: FIVE, checks })
      expect(screen.getByTestId('grid-batch-adjust')).toBeDisabled()
      checks['204'] = ON_BEATS
      rerenderBlock()
      fireEvent.click(screen.getByTestId('grid-batch-adjust'))
      await waitFor(() => expect(adjustGrids).toHaveBeenCalledTimes(1))
      await waitFor(() => expect(screen.queryByTestId('grid-batch-progress')).toBeNull())
      expect(adjustGrids.mock.calls[0][1].map((t) => t.contentId)).toEqual(['202'])
      checks['204'] = LATE
      rerenderBlock()
      expect(screen.getByTestId('grid-batch-adjust')).toHaveTextContent('Cuadrar 1 pista')
      fireEvent.click(screen.getByTestId('grid-batch-adjust'))
      await waitFor(() => expect(adjustGrids).toHaveBeenCalledTimes(2))
      expect(adjustGrids.mock.calls[1][1].map((t) => t.contentId)).toEqual(['204'])
    })

    it('walks exactly the tracks the button counts, whatever mix the selection holds', async () => {
      fingerprints.set('206', 'g-206')
      setup({
        targets: SIX,
        checks: {
          '201': LATE,
          '202': LATE,
          '203': LATE,
          '204': ON_BEATS,
          '205': null,
          '206': LATE,
        },
        entries: [asideEntry('202')],
        accepted: { '206': 'g-206' },
      })
      await screen.findByTestId('grid-batch-aside')
      const counted = Number(
        screen.getByTestId('grid-batch-show').textContent?.match(/(\d+)$/)?.[1],
      )
      fireEvent.click(screen.getByTestId('grid-batch-adjust'))
      await waitFor(() => expect(adjustGrids).toHaveBeenCalledTimes(1))
      const walked = adjustGrids.mock.calls[0][1].map((t) => t.contentId)
      expect(walked).toEqual(['201', '203'])
      expect(walked).toHaveLength(counted)
    })

    it('still saves the pending ones over the whole selection', async () => {
      const { keepPending } = setup({ targets: FIVE, checks: OFF_AT_TWO_AND_FOUR })
      act(() => keepPending(FIVE[0]))
      fireEvent.click(await screen.findByTestId('grid-batch-save'))
      await waitFor(() => expect(saveAdjustedGrids).toHaveBeenCalledTimes(1))
      expect(saveAdjustedGrids.mock.calls[0][1]).toEqual(FIVE)
      expect(saveAdjustedGrids.mock.calls[0][3]).toBe('pending')
    })
  })
})
