// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import type { GridReviewEntry } from '../../../shared/gridReview'
import type { ReplacedEntry } from '../../../shared/toReview'
import type { TrackCues } from '../../../shared/types'
import '../i18n'
import { createAppStore } from '../lib/appStore'
import { takeShortcutUndo } from '../lib/shortcutUndo'
import { ToastProvider } from '../lib/toastContext'
import { pushToast } from '../lib/toastQueue'
import { installApi } from '../test/api'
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
  takeShortcutUndo()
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

function setup(grid?: GridReviewEntry, read: TrackCues | null = READ) {
  const reviewReplaced = vi.fn(async () => ENTRY)
  const restoreReplaced = vi.fn(async () => {})
  const gridReviews = {
    list: async () => ({ entries: grid ? [grid] : [], accepted: {} }),
    add: vi.fn<Api['gridReviews']['add']>(async () => true),
    remove: vi.fn<Api['gridReviews']['remove']>(async () => true),
    accept: vi.fn<Api['gridReviews']['accept']>(async () => true),
    replace: async () => true,
    reviewAudio: async () => true,
    onChanged: () => () => {},
  }
  installApi({
    reviewReplaced,
    restoreReplaced,
    gridReviews,
    cues: { trackCues: vi.fn<Api['cues']['trackCues']>(async () => read) },
  })
  const dismiss = vi.fn()
  const reportUndo = vi.fn((_message: string, _onUndo: () => void) => dismiss)
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider value={{ reportError: vi.fn(), reportNotice: vi.fn(), reportUndo }}>
        <ReviewedButton path="/m/new.flac" name="Name" grid={grid} />
      </ToastProvider>
    </QueryClientProvider>,
  )
  return { reviewReplaced, restoreReplaced, reportUndo, dismiss, gridReviews }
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

  // A misclick must cost nothing: Undo brings back the entry with the programs it was
  // still pending in, not a fresh one that would list it everywhere again.
  it('puts the track back exactly as it was when the DJ presses Undo', async () => {
    const { restoreReplaced, reportUndo } = setup()
    fireEvent.click(screen.getByTestId('cues-reviewed'))
    await waitFor(() => expect(reportUndo).toHaveBeenCalled())
    reportUndo.mock.calls[0][1]()
    await waitFor(() => expect(restoreReplaced).toHaveBeenCalledWith(ENTRY))
  })

  // ⌘Z is the same Undo by keyboard, so it must also close the notice: a notice still
  // offering Undo after it was used would invite a second, meaningless restore.
  it('puts it back with ⌘Z too, and closes the notice', async () => {
    const { restoreReplaced, reportUndo, dismiss } = setup()
    fireEvent.click(screen.getByTestId('cues-reviewed'))
    await waitFor(() => expect(reportUndo).toHaveBeenCalled())
    const undo = takeShortcutUndo()
    expect(undo).not.toBeNull()
    undo?.()
    await waitFor(() => expect(restoreReplaced).toHaveBeenCalledWith(ENTRY))
    expect(dismiss).toHaveBeenCalled()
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

  // Two tracks closed one after the other are two steps: the second notice must not
  // replace the first, or the first track could no longer be put back.
  it('keeps one notice per Reviewed, so the first can still be undone after a second', async () => {
    const other: ReplacedEntry = { ...ENTRY, newPath: '/m/other.flac', oldPath: '/m/other.mp3' }
    const restoreReplaced = vi.fn(async () => {})
    installApi({
      reviewReplaced: vi.fn(async (path: string) => (path === ENTRY.newPath ? ENTRY : other)),
      restoreReplaced,
    })
    const store = createAppStore()
    const reportUndo = (
      message: string,
      onUndo: () => void,
      _settle?: () => void,
      key?: string,
    ) => {
      pushToast(store, { key, tone: 'neutral', message, action: { label: '', onAction: onUndo } })
      return () => {}
    }
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider value={{ reportError: vi.fn(), reportNotice: vi.fn(), reportUndo }}>
          <ReviewedButton path={ENTRY.newPath} name="One" />
          <ReviewedButton path={other.newPath} name="Two" />
        </ToastProvider>
      </QueryClientProvider>,
    )
    const [one, two] = screen.getAllByTestId('cues-reviewed')
    fireEvent.click(one)
    await waitFor(() => expect(store.getState().toasts).toHaveLength(1))
    fireEvent.click(two)
    await waitFor(() => expect(store.getState().toasts).toHaveLength(2))
    store.getState().toasts[0].action?.onAction()
    await waitFor(() => expect(restoreReplaced).toHaveBeenCalledWith(ENTRY))
  })
})
