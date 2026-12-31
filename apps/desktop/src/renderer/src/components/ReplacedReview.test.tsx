// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import type { GridReviewEntry } from '../../../shared/gridReview'
import type { ReplacedEntry } from '../../../shared/toReview'
import type { TrackCues } from '../../../shared/types'
import { REPLACED_QUERY } from '../hooks/useReplacedTracks'
import '../i18n'
import { useFailureHere } from '../hooks/useFailureHere'
import { ActionLineContext, createActionLineStore } from '../lib/actionLine'
import { takeActionUndo, topActionAt } from '../lib/actionUndo'
import { ToastProvider } from '../lib/toastContext'
import { installApi } from '../test/api'
import { UNDO_REPORTER } from '../test/undoReporter'
import { ReviewedButton } from './ReplacedReview'

const ENTRY: ReplacedEntry = {
  newPath: '/m/new.flac',
  oldPath: '/m/old.mp3',
  replacedAt: 1,
  shift: { moved: 12 },
  pending: ['rekordbox', 'traktor'],
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const GRID = { bpm: 120, anchorMs: 0 }
const REF = { collection: '', contentId: '103' }
const ASIDE: GridReviewEntry = {
  ...REF,
  path: '/m/new.flac',
  label: 'Name',
  at: 1,
  state: { kind: 'aside', reason: { kind: 'cueJump', ms: 41 } },
}
const ADJUSTED: GridReviewEntry = {
  ...ASIDE,
  state: {
    kind: 'adjusted',
    beforeMs: 38,
    afterMs: 3,
    zones: 1,
    was: { grid: GRID, cues: [], flowId: '' },
    left: { grid: GRID, cues: [] },
  },
}
const READ: TrackCues = {
  contentId: '103',
  analysed: true,
  grid: [],
  strong: [],
  phrases: [],
  cues: [],
  wave: null,
  durationMs: 1000,
  fingerprint: 'f0',
  gridFingerprint: 'g-now',
}

const gridStore = (grid?: GridReviewEntry) => ({
  list: async () => ({ entries: grid ? [grid] : [], accepted: {} }),
  add: vi.fn<Api['gridReviews']['add']>(async () => true),
  remove: vi.fn<Api['gridReviews']['remove']>(async () => true),
  accept: vi.fn<Api['gridReviews']['accept']>(async () => true),
  replace: async () => true,
  reviewAudio: async () => true,
  onChanged: () => () => {},
})

function setup(grid?: GridReviewEntry, read: TrackCues | null = READ) {
  const reviewReplaced = vi.fn(async () => ENTRY)
  const restoreReplaced = vi.fn(async () => {})
  const gridReviews = gridStore(grid)
  installApi({
    reviewReplaced,
    restoreReplaced,
    gridReviews,
    cues: { trackCues: vi.fn<Api['cues']['trackCues']>(async () => read) },
  })
  const reportUndo = vi.fn((_message: string, _onUndo: () => unknown) => () => {})
  const client = new QueryClient()
  const line = createActionLineStore()
  render(
    <QueryClientProvider client={client}>
      <ActionLineContext.Provider value={line}>
        <ToastProvider value={{ reportError: vi.fn(), reportNotice: vi.fn(), reportUndo }}>
          <ReviewedButton path="/m/new.flac" name="Name" grid={grid} />
        </ToastProvider>
      </ActionLineContext.Provider>
    </QueryClientProvider>,
  )
  return { client, line, reviewReplaced, restoreReplaced, reportUndo, gridReviews }
}

describe('ReviewedButton', () => {
  // The DJ checked the cues by ear; the track is done in every program. Asking again, or
  // making them review it once per program, is friction for a step Undo already covers.
  it('takes the track out of every program at once, with no question asked', async () => {
    const { reviewReplaced, reportUndo } = setup()
    fireEvent.click(screen.getByTestId('cues-reviewed'))
    await waitFor(() => expect(reportUndo).toHaveBeenCalled())
    expect(reviewReplaced).toHaveBeenCalledWith('/m/new.flac', undefined)
    expect(reportUndo.mock.calls[0][0]).toBe('Reviewed · Name')
  })

  // The mark takes the place of the button's own, so nothing beside it moves.
  it('marks on the button a Reviewed that failed, and raises its words', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ReviewedButton path="/m/new.flac" name="Name" failed="Not marked" />
      </QueryClientProvider>,
    )
    const button = screen.getByTestId('cues-reviewed')
    expect(button).toHaveAccessibleName('Not marked Reviewed')
    expect(button.querySelectorAll('svg')).toHaveLength(1)
    expect(screen.getByRole('tooltip')).toHaveTextContent('Not marked')
  })

  // A misclick must cost nothing: Undo brings back the entry with the programs it was
  // still pending in, not a fresh one that would list it everywhere again.
  it('puts the track back exactly as it was when the DJ presses Undo', async () => {
    const { restoreReplaced, reportUndo } = setup()
    fireEvent.click(screen.getByTestId('cues-reviewed'))
    await waitFor(() => expect(reportUndo).toHaveBeenCalled())
    reportUndo.mock.calls[0][1]()
    await waitFor(() => expect(restoreReplaced).toHaveBeenCalledWith(ENTRY))
  })

  // The next undo waits for this one, so it has to say when it is done writing.
  it('ends its Undo only once the entry is back', async () => {
    const { restoreReplaced, reportUndo } = setup()
    let back = (): void => {}
    restoreReplaced.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          back = resolve
        }),
    )
    fireEvent.click(screen.getByTestId('cues-reviewed'))
    await waitFor(() => expect(reportUndo).toHaveBeenCalled())
    const ended = vi.fn()
    void Promise.resolve(reportUndo.mock.calls[0][1]()).then(ended)
    await waitFor(() => expect(restoreReplaced).toHaveBeenCalled())
    expect(ended).not.toHaveBeenCalled()
    back()
    await waitFor(() => expect(ended).toHaveBeenCalled())
  })

  it('ends its Undo without waiting for To review to be read again', async () => {
    const { client, reportUndo } = setup()
    const replacedTracks = vi.fn(async () => [ENTRY])
    window.api.replacedTracks = replacedTracks
    const stop = new QueryObserver(client, {
      queryKey: REPLACED_QUERY,
      queryFn: () => window.api.replacedTracks(),
    }).subscribe(() => {})
    fireEvent.click(screen.getByTestId('cues-reviewed'))
    await waitFor(() => expect(reportUndo).toHaveBeenCalled())
    window.api.replacedTracks = vi.fn(() => new Promise<never>(() => {}))
    const ended = vi.fn()
    void Promise.resolve(reportUndo.mock.calls[0][1]()).then(ended)
    await waitFor(() => expect(window.api.replacedTracks).toHaveBeenCalled())
    await waitFor(() => expect(ended).toHaveBeenCalled())
    stop()
  })

  // Reviewed means the same on either notice of the track: a grid Surco set aside is taken
  // as it is. Only closed, the next batch and the bad grid filter would flag it again.
  it('accepts the grid the track holds when the track also had a grid set aside', async () => {
    const { reportUndo, gridReviews } = setup(ASIDE)
    fireEvent.click(screen.getByTestId('cues-reviewed'))
    await waitFor(() => expect(reportUndo).toHaveBeenCalled())
    expect(gridReviews.accept).toHaveBeenCalledWith(REF, 'g-now')
    expect(gridReviews.remove).not.toHaveBeenCalled()
  })

  it('only closes the entry of a grid Surco adjusted', async () => {
    const { reportUndo, gridReviews } = setup(ADJUSTED)
    fireEvent.click(screen.getByTestId('cues-reviewed'))
    await waitFor(() => expect(reportUndo).toHaveBeenCalled())
    expect(gridReviews.remove).toHaveBeenCalledWith([REF])
    expect(gridReviews.accept).not.toHaveBeenCalled()
  })

  // The store stops holding a grid as accepted when its entry comes back, so putting the
  // entry back is the whole undo.
  it('puts the grid entry back with Undo', async () => {
    const { reportUndo, gridReviews } = setup(ASIDE)
    fireEvent.click(screen.getByTestId('cues-reviewed'))
    await waitFor(() => expect(reportUndo).toHaveBeenCalled())
    reportUndo.mock.calls[0][1]()
    await waitFor(() => expect(gridReviews.add).toHaveBeenCalledWith([ASIDE]))
  })

  // The conversion is back to review and its grid is not. Told «Undone», nobody would look at the
  // grid, and «Not undone» was false of the conversion.
  it('says only that the grid is not in To review when the store did not take its entry back', async () => {
    const { line, reportUndo, gridReviews } = setup(ASIDE)
    gridReviews.add.mockResolvedValue(false)
    fireEvent.click(screen.getByTestId('cues-reviewed'))
    await waitFor(() => expect(reportUndo).toHaveBeenCalled())
    expect(await reportUndo.mock.calls[0][1]()).toBe(false)
    expect(line.getState().message).toMatchObject({
      text: 'Not back in To review · Name',
      tone: 'warn',
    })
  })

  it('says it was not undone when the conversion could not go back', async () => {
    const { line, reportUndo, restoreReplaced } = setup(ASIDE)
    restoreReplaced.mockRejectedValue(new Error('store is locked'))
    fireEvent.click(screen.getByTestId('cues-reviewed'))
    await waitFor(() => expect(reportUndo).toHaveBeenCalled())
    expect(await reportUndo.mock.calls[0][1]()).toBe(false)
    expect(line.getState().message).toMatchObject({ text: 'Not undone · Reviewed · Name' })
  })

  // Taking a grid as it is needs to know which grid: unread, it stays to review, and Undo
  // has no entry of it to put back.
  it('leaves the grid to review when the track cannot be read, and still closes the conversion', async () => {
    const { reportUndo, restoreReplaced, gridReviews } = setup(ASIDE, null)
    fireEvent.click(screen.getByTestId('cues-reviewed'))
    await waitFor(() => expect(reportUndo).toHaveBeenCalled())
    expect(gridReviews.accept).not.toHaveBeenCalled()
    expect(gridReviews.remove).not.toHaveBeenCalled()
    reportUndo.mock.calls[0][1]()
    await waitFor(() => expect(restoreReplaced).toHaveBeenCalledWith(ENTRY))
    expect(gridReviews.add).not.toHaveBeenCalled()
  })

  // The conversion was already closed by then: with the error let through, the DJ was left with no
  // way back from that half.
  it('still offers the Undo of the conversion when the grid could not be written', async () => {
    const { reportUndo, restoreReplaced, gridReviews } = setup(ASIDE)
    gridReviews.accept.mockRejectedValue(new Error('store is locked'))
    fireEvent.click(screen.getByTestId('cues-reviewed'))
    await waitFor(() => expect(reportUndo).toHaveBeenCalled())
    reportUndo.mock.calls[0][1]()
    await waitFor(() => expect(restoreReplaced).toHaveBeenCalledWith(ENTRY))
    expect(gridReviews.add).not.toHaveBeenCalled()
  })

  it('puts no grid entry back with Undo when the lengths of the audio were not known, as it never left', async () => {
    const { reportUndo, restoreReplaced, gridReviews } = setup({
      ...ASIDE,
      state: { kind: 'aside', reason: { kind: 'shiftedAudio' } },
    })
    fireEvent.click(screen.getByTestId('cues-reviewed'))
    await waitFor(() => expect(reportUndo).toHaveBeenCalled())
    reportUndo.mock.calls[0][1]()
    await waitFor(() => expect(restoreReplaced).toHaveBeenCalledWith(ENTRY))
    expect(gridReviews.add).not.toHaveBeenCalled()
  })

  // Two tracks closed one after the other are two steps: the bar says only the second, and the
  // first track must still be one more undo away.
  it('leaves one step per Reviewed, so the first can still be undone after a second', async () => {
    const other: ReplacedEntry = { ...ENTRY, newPath: '/m/other.flac', oldPath: '/m/other.mp3' }
    const restoreReplaced = vi.fn(async () => {})
    installApi({
      reviewReplaced: vi.fn(async (path: string) => (path === ENTRY.newPath ? ENTRY : other)),
      restoreReplaced,
    })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider value={UNDO_REPORTER}>
          <ReviewedButton path={ENTRY.newPath} name="One" />
          <ReviewedButton path={other.newPath} name="Two" />
        </ToastProvider>
      </QueryClientProvider>,
    )
    const [one, two] = screen.getAllByTestId('cues-reviewed')
    fireEvent.click(one)
    await waitFor(() => expect(topActionAt()).toBeDefined())
    const first = topActionAt()
    fireEvent.click(two)
    await waitFor(() => expect(topActionAt()).not.toBe(first))
    await takeActionUndo()?.()
    expect(restoreReplaced).toHaveBeenLastCalledWith(other)
    await takeActionUndo()?.()
    expect(restoreReplaced).toHaveBeenLastCalledWith(ENTRY)
  })

  // Its grid is still to review, so «Reviewed · Name» was false. The conversion did go through, and
  // its Undo stays with words of that half alone.
  it('speaks only of the conversion when the grid could not be taken', async () => {
    const { reportUndo, gridReviews } = setup(ASIDE)
    gridReviews.accept.mockResolvedValue(false)
    fireEvent.click(screen.getByTestId('cues-reviewed'))
    await waitFor(() => expect(reportUndo).toHaveBeenCalled())
    expect(reportUndo.mock.calls[0][0]).toBe('Conversion reviewed · Name')
  })

  // With the DJ on another track the warning goes to the bar, where the Undo of the same press
  // covered it before it was drawn.
  it('leaves the warning in the bar when the DJ had gone to another track', async () => {
    let answer = (_taken: boolean): void => {}
    const gridReviews = gridStore(ASIDE)
    gridReviews.accept.mockImplementation(
      () =>
        new Promise<boolean>((resolve) => {
          answer = resolve
        }),
    )
    installApi({
      reviewReplaced: async () => ENTRY,
      gridReviews,
      cues: { trackCues: async () => READ },
    })
    const line = createActionLineStore()
    const reporter = {
      ...UNDO_REPORTER,
      reportUndo: (text: string) => line.say({ text, tone: 'done' }),
    }
    function Section(): React.JSX.Element {
      const failure = useFailureHere('103')
      return (
        <ReviewedButton
          path="/m/new.flac"
          name="Name"
          grid={ASIDE}
          onGridKept={() => failure.say('Not marked · Name')}
        />
      )
    }
    const view = render(
      <QueryClientProvider client={new QueryClient()}>
        <ActionLineContext.Provider value={line}>
          <ToastProvider value={reporter}>
            <Section />
          </ToastProvider>
        </ActionLineContext.Provider>
      </QueryClientProvider>,
    )
    fireEvent.click(screen.getByTestId('cues-reviewed'))
    await waitFor(() => expect(gridReviews.accept).toHaveBeenCalled())
    view.unmount()
    answer(false)
    await waitFor(() =>
      expect(line.getState().message).toMatchObject({ text: 'Not marked · Name', tone: 'warn' }),
    )
  })
})
