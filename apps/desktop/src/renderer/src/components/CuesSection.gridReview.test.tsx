// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { startDraft } from '../../../shared/cueDraft'
import { type CueFlow, MY_FLOW, ONE_AT_32 } from '../../../shared/cueFlows'
import { type EditableGrid, gridBeats } from '../../../shared/gridEdit'
import {
  type GridRef,
  type GridReviewEntry,
  type GridReviews,
  gridReviewKey,
} from '../../../shared/gridReview'
import type { ReplacedEntry } from '../../../shared/toReview'
import type { QueuedCues, SaveCuesRequest, TrackCues } from '../../../shared/types'
import { resetEditorSections } from '../hooks/useEditorSections'
import i18n from '../i18n'
import { ActionLineContext, createActionLineStore } from '../lib/actionLine'
import { clearActionUndo } from '../lib/actionUndo'
import {
  cueDraftKey,
  keepAutoTold,
  keepDraft,
  keepGridAdjust,
  resetCueSession,
} from '../lib/cueSession'
import { SettingsProvider } from '../lib/settingsContext'
import { ToastProvider } from '../lib/toastContext'
import { type ApiOverrides, installApi } from '../test/api'
import { findInNotice, inNotice } from '../test/gridReviewNotice'
import { UNDO_REPORTER } from '../test/undoReporter'
import { CuesSection } from './CuesSection'

const KEPT: CueFlow[] = [MY_FLOW, ONE_AT_32]
const DURATION_MS = 400000
const OLD: EditableGrid = { bpm: 120, anchorMs: 40 }
const NEW: EditableGrid = { bpm: 120, anchorMs: 0 }

const readOn = (grid: EditableGrid, cueMs: number, fingerprint: string): TrackCues => ({
  contentId: '103',
  analysed: true,
  grid: gridBeats(grid, DURATION_MS),
  strong: [],
  phrases: [],
  cues: [{ id: 'c1', ms: cueMs, kind: 1, color: 0 }],
  wave: null,
  durationMs: DURATION_MS,
  fingerprint,
  gridFingerprint: `g-${fingerprint}`,
})
const AS_LEFT = readOn(NEW, 32000, 'left')
const AS_BEFORE = readOn(OLD, 32040, 'before')

const REF: GridRef = { collection: '', contentId: '103' }

const ADJUSTED: GridReviewEntry = {
  collection: '',
  contentId: '103',
  path: '/m/g.wav',
  label: 'Gowan',
  at: new Date(2026, 11, 15, 10).getTime(),
  state: {
    kind: 'adjusted',
    beforeMs: 38,
    afterMs: 3,
    zones: 1,
    was: { grid: OLD, cues: [{ ms: 32040, kind: 1, color: 0 }], flowId: 'mine' },
    left: { grid: NEW, cues: [{ ms: 32000, kind: 1 }] },
  },
}
const ASIDE: GridReviewEntry = {
  collection: '',
  contentId: '103',
  path: '/m/g.wav',
  label: 'Gowan',
  at: 1,
  state: { kind: 'aside', reason: { kind: 'cueJump', ms: 41 } },
}
const OF_ANOTHER: GridReviewEntry = { ...ASIDE, contentId: '999', path: '/m/other.wav' }

afterEach(() => {
  cleanup()
  clearActionUndo()
  resetCueSession()
  resetEditorSections()
})

beforeEach(() => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    width: 400,
    height: 80,
    right: 400,
    bottom: 80,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  })
})

function setup({
  entries,
  read = AS_LEFT,
  queued = null,
  save,
  settle,
  api = {},
}: {
  entries: GridReviewEntry[]
  read?: TrackCues | (() => TrackCues)
  queued?: QueuedCues | null
  save?: Api['cues']['save']
  settle?: Api['cues']['settle']
  api?: ApiOverrides
}) {
  const reviews: GridReviews = { entries: [...entries], accepted: {} }
  const without = (refs: GridRef[]) => {
    const keys = refs.map(gridReviewKey)
    return reviews.entries.filter((e) => !keys.includes(gridReviewKey(e)))
  }
  let now = typeof read === 'function' ? read() : read
  const reading = () => {
    if (typeof read === 'function') now = read()
    return now
  }
  // The program takes the save: the track reads from then on as it was written.
  const saved = vi.fn<Api['cues']['save']>(
    save ??
      (async (reqs: SaveCuesRequest[]) => {
        if (reqs[0].grid?.anchorMs === OLD.anchorMs) now = AS_BEFORE
        return { skipped: [] }
      }),
  )
  const gridReviews = {
    list: vi.fn<Api['gridReviews']['list']>(async () => structuredClone(reviews)),
    add: vi.fn<Api['gridReviews']['add']>(async (added) => {
      reviews.entries = [...without(added), ...added]
      for (const entry of added) delete reviews.accepted[gridReviewKey(entry)]
      return true
    }),
    remove: vi.fn<Api['gridReviews']['remove']>(async (refs) => {
      reviews.entries = without(refs)
      return true
    }),
    accept: vi.fn<Api['gridReviews']['accept']>(async (ref, gridFingerprint) => {
      reviews.entries = without([ref])
      reviews.accepted[gridReviewKey(ref)] = gridFingerprint
      return true
    }),
    replace: async () => true,
    reviewAudio: async () => true,
    onChanged: () => () => {},
  }
  installApi({
    ...api,
    gridReviews,
    cues: {
      trackCues: vi.fn<Api['cues']['trackCues']>(async () => reading()),
      queued: vi.fn<Api['cues']['queued']>(async () => queued),
      liveCues: vi.fn<Api['cues']['liveCues']>(async (ids) =>
        Object.fromEntries(ids.map((id) => [id, { cues: now.cues, fingerprint: now.fingerprint }])),
      ),
      save: saved,
      ...(settle ? { settle } : {}),
    },
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const line = createActionLineStore()
  render(
    <QueryClientProvider client={client}>
      <ActionLineContext.Provider value={line}>
        <ToastProvider value={UNDO_REPORTER}>
          <SettingsProvider settings={{ cueFlows: KEPT, activeCueFlow: 'mine' }}>
            <CuesSection
              cue={{ contentId: '103', path: '/m/g.wav', label: 'Gowan' }}
              open
              onToggle={vi.fn()}
            />
          </SettingsProvider>
        </ToastProvider>
      </ActionLineContext.Provider>
    </QueryClientProvider>,
  )
  return { line, reviews, gridReviews, save: saved }
}

const ready = () => waitFor(() => expect(screen.getByTestId('cue-wave')).toBeInTheDocument())
const notice = () => screen.findByTestId('grid-review-notice')
const settled = () => new Promise((resolve) => setTimeout(resolve, 20))

describe('the grid Surco adjusted or set aside, on the open track', () => {
  // Surco saved this grid with nobody watching. Open, the track itself has to say so: folded,
  // by a pill beside the title, where its coming and going moves nothing (as a row over the
  // wave it pushed the wave 36 px down).
  it('says what Surco did beside the folded editor’s title, with nothing over the wave', async () => {
    const { gridReviews } = setup({ entries: [OF_ANOTHER, ADJUSTED] })
    await ready()
    expect(await notice()).toHaveAttribute('data-state', 'adjusted')
    expect(screen.getByTestId('grid-review-pill')).toHaveTextContent('38 → 3 ms')
    expect(screen.getByTestId('section-title-aside')).toContainElement(await notice())
    expect(screen.getByTestId('cues-bars-layer')).not.toContainElement(await notice())
    await settled()
    expect(gridReviews.remove).not.toHaveBeenCalled()
  })

  // The batch set the track aside for a cue it would move, and Cuadrar, pressed on the same
  // grid, shows it by its icon alone, so the line stays the only words for the reason in both
  // editors, with the pill and Reviewed.
  it('keeps the reason line where Cuadrar’s slot shows the same reason', async () => {
    keepAutoTold('103', {
      grid: NEW,
      result: { kind: 'review', reason: { kind: 'cueJump', ms: 41 } },
    })
    setup({ entries: [ASIDE] })
    await ready()
    await notice()
    await waitFor(() =>
      expect(screen.getByTestId('cues-fit-grid-slot')).toHaveAttribute('data-kind', 'cueJump'),
    )
    expect(inNotice('grid-review-line').className).not.toMatch(/:hidden/)
    expect(screen.getByTestId('grid-review-pill').className).not.toMatch(/:hidden/)
    expect(inNotice('grid-review-done')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() =>
      expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'true'),
    )
    expect(inNotice('grid-review-line').className).not.toMatch(/:hidden/)
  })

  it('says it in the notices of the full editor too, where there is no header to hold it', async () => {
    setup({ entries: [ASIDE] })
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    await waitFor(() =>
      expect(screen.getByTestId('cues-editor')).toHaveAttribute('data-maximized', 'true'),
    )
    expect(screen.getByTestId('cues-notices')).toContainElement(await notice())
    expect(inNotice('grid-review-line')).toHaveTextContent('A cue would move 41 ms')
  })

  // Content id 103 of another rekordbox database is another track: its notice here would
  // offer to write that track's old grid over this one.
  it('shows nothing for the entry its content id has in another collection', async () => {
    const { gridReviews } = setup({
      entries: [{ ...ADJUSTED, collection: '/db/other/master.db' }],
      read: readOn(OLD, 32000, 'x'),
    })
    await ready()
    await settled()
    expect(screen.queryByTestId('grid-review-notice')).toBeNull()
    expect(gridReviews.remove).not.toHaveBeenCalled()
  })

  it('shows nothing on a track with no entry of its own', async () => {
    setup({ entries: [OF_ANOTHER] })
    await ready()
    await settled()
    expect(screen.queryByTestId('grid-review-notice')).toBeNull()
  })

  // The grid was changed since, in the program or by a save that never reached it: the entry
  // no longer describes the track, and its way back would write a grid over somebody's work.
  it('retires without a word the entry of a track that no longer reads as Surco left it', async () => {
    const { gridReviews, reviews } = setup({ entries: [ADJUSTED], read: readOn(OLD, 32000, 'x') })
    await ready()
    await waitFor(() => expect(gridReviews.remove).toHaveBeenCalledWith([REF]))
    expect(reviews.entries).toEqual([])
    expect(screen.queryByTestId('grid-review-notice')).toBeNull()
  })

  it('offers no way back on such a track, not even while its entry is still stored', async () => {
    const { gridReviews, reviews } = setup({ entries: [ADJUSTED], read: readOn(OLD, 32000, 'x') })
    gridReviews.remove.mockImplementation(async () => true)
    await ready()
    await waitFor(() => expect(gridReviews.remove).toHaveBeenCalledWith([REF]))
    await settled()
    expect(reviews.entries).toEqual([ADJUSTED])
    expect(screen.queryByTestId('grid-review-notice')).toBeNull()
  })

  // The editor can open on a read taken a moment before the program took Surco's save from
  // its queue. Retiring the entry on that read would lose a grid Surco did save.
  it('asks the track again before retiring, and keeps the entry of one that did take the grid', async () => {
    let applied = false
    const settle = vi.fn<Api['cues']['settle']>(async () => {
      applied = true
    })
    const { gridReviews } = setup({
      entries: [ADJUSTED],
      read: () => (applied ? AS_LEFT : AS_BEFORE),
      settle,
    })
    expect(await notice()).toBeInTheDocument()
    expect(settle).toHaveBeenCalledWith('103')
    await settled()
    expect(gridReviews.remove).not.toHaveBeenCalled()
    expect(inNotice('grid-review-back')).toBeEnabled()
  })

  // Changes of the DJ's still unsaved sit on the grid Surco left: the track reads otherwise
  // only on screen, and the entry is still true of what the program holds.
  it('keeps the entry while the DJ has unsaved changes on the track', async () => {
    const read = readOn(OLD, 32000, 'x')
    keepDraft(
      '103',
      cueDraftKey('103', read.fingerprint, null),
      startDraft([{ id: 'c1', ms: 64000, kind: 1, color: 0 }], 'mine', [], OLD, 'g-x', OLD),
      { path: '/m/g.wav', label: 'Gowan', fingerprint: read.fingerprint },
    )
    const { gridReviews } = setup({ entries: [ADJUSTED], read })
    await ready()
    expect(await notice()).toBeInTheDocument()
    await settled()
    expect(gridReviews.remove).not.toHaveBeenCalled()
  })

  // With the program open Surco's save waits in its queue: the track still reads as before,
  // and the entry is what will be true once the program closes.
  it('keeps the entry while a save waits in the queue, and tells the DJ when the way back is not theirs to take', async () => {
    const queued: QueuedCues = {
      wanted: [{ id: 'c1', ms: 48000, kind: 1, color: 0 }],
      fingerprint: 'before',
      grid: NEW,
      gridFingerprint: 'g-before',
    }
    const { gridReviews, save } = setup({ entries: [ADJUSTED], read: AS_BEFORE, queued })
    await ready()
    expect(await notice()).toBeInTheDocument()
    await settled()
    expect(gridReviews.remove).not.toHaveBeenCalled()
    fireEvent.click(inNotice('grid-review-back'))
    expect(await findInNotice('grid-review-not-back')).toBeInTheDocument()
    expect(save).not.toHaveBeenCalled()
    expect(gridReviews.remove).not.toHaveBeenCalled()
    expect(screen.queryByTestId('cues-save-failed')).toBeNull()
  })

  it('puts back the grid and the cues the track had and closes the entry, with both actions held while it saves', async () => {
    let taken: () => void = () => {}
    // The program holds the old grid once it is done with the save.
    let held = AS_LEFT
    const { gridReviews, save, reviews } = setup({
      entries: [ADJUSTED],
      read: () => held,
      save: () =>
        new Promise((resolve) => {
          taken = () => {
            held = AS_BEFORE
            resolve({ skipped: [] })
          }
        }),
    })
    await ready()
    await notice()
    fireEvent.click(inNotice('grid-review-back'))
    await waitFor(() => expect(save).toHaveBeenCalled())
    expect(save.mock.calls[0][0][0]).toMatchObject({
      contentId: '103',
      grid: OLD,
      wanted: [{ id: 'c1', ms: 32040, kind: 1 }],
    })
    expect(inNotice('grid-review-back')).toHaveAttribute('aria-disabled', 'true')
    expect(inNotice('grid-review-done')).toHaveAttribute('aria-disabled', 'true')
    taken()
    await waitFor(() => expect(gridReviews.remove).toHaveBeenCalledWith([REF]))
    expect(reviews.entries).toEqual([])
    await waitFor(() => expect(screen.queryByTestId('grid-review-notice')).toBeNull())
  })

  // A way back that did not reach the program has to read as a failed save, and stay there
  // to be tried again.
  it('says the save failed and keeps the way back when the program refuses it', async () => {
    const { gridReviews } = setup({
      entries: [ADJUSTED],
      save: async () => {
        throw new Error('locked')
      },
    })
    await ready()
    await notice()
    fireEvent.click(inNotice('grid-review-back'))
    expect(await screen.findByTestId('cues-save-failed')).toBeInTheDocument()
    expect(gridReviews.remove).not.toHaveBeenCalled()
    expect(inNotice('grid-review-back')).toBeEnabled()
    expect(screen.queryByTestId('grid-review-not-back')).toBeNull()
  })

  // The track has its old grid again and To review still lists it. Its notice is gone by then, so
  // the bar says it, and never as a save that failed: the cues are already in the program.
  it('says the track is still in To review when its entry could not be closed after going back', async () => {
    const { line, gridReviews } = setup({ entries: [ADJUSTED] })
    gridReviews.remove.mockResolvedValue(false)
    await ready()
    await notice()
    fireEvent.click(inNotice('grid-review-back'))
    await waitFor(() =>
      expect(line.getState().message).toMatchObject({
        text: i18n.t('editor.cues.gridBatch.stillListed', { count: 1 }),
        tone: 'warn',
      }),
    )
    expect(screen.queryByTestId('cues-save-failed')).toBeNull()
  })

  // Reviewed on a grid Surco would not touch is the DJ taking that grid as it is.
  it('accepts the grid the track holds when a grid set aside is reviewed', async () => {
    const { gridReviews } = setup({ entries: [ASIDE] })
    await ready()
    await notice()
    inNotice('grid-review-done').focus()
    fireEvent.click(inNotice('grid-review-done'))
    await waitFor(() => expect(gridReviews.accept).toHaveBeenCalledWith(REF, 'g-left'))
    await waitFor(() => expect(screen.queryByTestId('grid-review-notice')).toBeNull())
    expect(document.activeElement).toBe(screen.getByTestId('cues-editor'))
  })

  // With the editor half out of view the browser scrolled the panel 159 px to the focus it was
  // handed, and what the DJ had just pressed went from under the pointer.
  it('takes the focus back to the editor without scrolling the panel', async () => {
    setup({ entries: [ASIDE] })
    await ready()
    await notice()
    const focus = vi.spyOn(screen.getByTestId('cues-editor'), 'focus')
    fireEvent.click(inNotice('grid-review-done'))
    await waitFor(() => expect(focus).toHaveBeenCalled())
    for (const [options] of focus.mock.calls) expect(options).toEqual({ preventScroll: true })
  })

  it('only closes the entry when an adjusted grid is reviewed, and writes nothing to the track', async () => {
    const { gridReviews, save } = setup({ entries: [ADJUSTED] })
    await ready()
    await notice()
    fireEvent.click(inNotice('grid-review-done'))
    await waitFor(() => expect(gridReviews.remove).toHaveBeenCalledWith([REF]))
    await waitFor(() => expect(screen.queryByTestId('grid-review-notice')).toBeNull())
    expect(gridReviews.accept).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
  })

  // A save from the editor is the DJ's own look at the track, grid included.
  it('closes the entry when the DJ saves the track from the editor', async () => {
    const { gridReviews, save } = setup({ entries: [OF_ANOTHER, ASIDE] })
    await ready()
    await notice()
    fireEvent.mouseDown(screen.getByTestId('cue-wave'), { button: 0, clientX: 128 })
    fireEvent.mouseUp(window, { clientX: 128 })
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'Enter' })
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(save).toHaveBeenCalled())
    await waitFor(() => expect(gridReviews.remove).toHaveBeenCalledWith([REF]))
    await waitFor(() => expect(screen.queryByTestId('grid-review-notice')).toBeNull())
  })

  it('leaves the entry alone when the save from the editor failed', async () => {
    const { gridReviews, save } = setup({
      entries: [ASIDE],
      save: async () => {
        throw new Error('locked')
      },
    })
    await ready()
    await notice()
    fireEvent.mouseDown(screen.getByTestId('cue-wave'), { button: 0, clientX: 128 })
    fireEvent.mouseUp(window, { clientX: 128 })
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'Enter' })
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(save).toHaveBeenCalled())
    expect(await screen.findByTestId('cues-save-failed')).toBeInTheDocument()
    expect(gridReviews.remove).not.toHaveBeenCalled()
  })

  // Reviewed on a converted track says the DJ has looked at it: both things Surco had to say
  // about it are answered, and taking Reviewed back brings both again.
  it('closes the grid entry with the Reviewed of a conversion, and its undo brings it back', async () => {
    let listed: ReplacedEntry[] = [
      {
        newPath: '/m/g.wav',
        oldPath: '/m/g.mp3',
        replacedAt: 1,
        shift: { moved: 120 },
        pending: ['rekordbox'],
      },
    ]
    const restoreReplaced = vi.fn<Api['restoreReplaced']>(async () => {})
    const { gridReviews, reviews } = setup({
      entries: [ASIDE],
      api: {
        replacedTracks: async () => listed,
        reviewReplaced: async () => {
          const [was] = listed
          listed = []
          return was
        },
        restoreReplaced,
      },
    })
    await ready()
    await notice()
    fireEvent.click(await screen.findByTestId('cues-reviewed'))
    await waitFor(() => expect(gridReviews.accept).toHaveBeenCalledWith(REF, 'g-left'))
    expect(gridReviews.remove).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByTestId('grid-review-notice')).toBeNull())
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'z', metaKey: true })
    await waitFor(() => expect(restoreReplaced).toHaveBeenCalledOnce())
    await waitFor(() => expect(gridReviews.add).toHaveBeenCalledWith([ASIDE]))
    expect(reviews).toEqual({ entries: [ASIDE], accepted: {} })
  })

  // Pressed, the notice stayed as it was: as if the press had not landed.
  it('says on the notice that its Reviewed failed, until the next try', async () => {
    const { gridReviews } = setup({ entries: [ASIDE] })
    gridReviews.accept.mockRejectedValueOnce(new Error('store is locked'))
    await ready()
    await notice()
    fireEvent.click(inNotice('grid-review-done'))
    expect(await findInNotice('grid-review-not-reviewed')).toHaveTextContent(
      "Couldn't mark it as reviewed",
    )
    fireEvent.click(inNotice('grid-review-done'))
    await waitFor(() => expect(screen.queryByTestId('grid-review-notice')).toBeNull())
  })

  // The conversion is answered and its button goes with it, so what is left of that press, a grid
  // nobody could take, is said where the grid still is.
  it('says on the grid notice that the Reviewed of a conversion could not take the grid', async () => {
    let listed: ReplacedEntry[] = [
      {
        newPath: '/m/g.wav',
        oldPath: '/m/g.mp3',
        replacedAt: 1,
        shift: { moved: 120 },
        pending: ['rekordbox'],
      },
    ]
    const { gridReviews } = setup({
      entries: [ASIDE],
      api: {
        replacedTracks: async () => listed,
        reviewReplaced: async () => {
          const [was] = listed
          listed = []
          return was
        },
      },
    })
    gridReviews.accept.mockRejectedValueOnce(new Error('store is locked'))
    await ready()
    await notice()
    fireEvent.click(await screen.findByTestId('cues-reviewed'))
    await waitFor(() => expect(screen.queryByTestId('cues-reviewed')).toBeNull())
    expect(await findInNotice('grid-review-not-reviewed')).toBeInTheDocument()
  })

  // Only the log knew: the button stayed, as if the press had not landed.
  it.each([
    ['its own Reviewed', 'cues-reviewed'],
    ['the Reviewed of the grid', 'grid-review-done'],
  ])(
    'says on the conversion that %s could not close it, until the next try',
    async (_, pressed) => {
      const entry: ReplacedEntry = {
        newPath: '/m/g.wav',
        oldPath: '/m/g.mp3',
        replacedAt: 1,
        shift: { moved: 120 },
        pending: ['rekordbox'],
      }
      let listed = [entry]
      const reviewReplaced = vi.fn<Api['reviewReplaced']>(async () => {
        listed = []
        return entry
      })
      reviewReplaced.mockRejectedValueOnce(new Error('disk full'))
      const { line } = setup({
        entries: [ASIDE],
        api: { replacedTracks: async () => listed, reviewReplaced },
      })
      await ready()
      await notice()
      const own = await screen.findByTestId('cues-reviewed')
      fireEvent.click(pressed === 'cues-reviewed' ? own : inNotice('grid-review-done'))
      await waitFor(() =>
        expect(screen.getByTestId('cues-reviewed')).toHaveAccessibleName(
          "Couldn't mark it as reviewed Reviewed",
        ),
      )
      expect(line.getState().announcements.map((a) => a.text)).toEqual([
        "Couldn't mark it as reviewed · Gowan",
      ])
      fireEvent.click(screen.getByTestId('cues-reviewed'))
      await waitFor(() => expect(screen.queryByTestId('cues-reviewed')).toBeNull())
    },
  )

  // One press, one failure: the same words on both notices, and read aloud twice, spoke of two.
  it('says once a Reviewed of the grid that closed neither the grid nor the conversion', async () => {
    const entry: ReplacedEntry = {
      newPath: '/m/g.wav',
      oldPath: '/m/g.mp3',
      replacedAt: 1,
      shift: { moved: 120 },
      pending: ['rekordbox'],
    }
    const { line, gridReviews } = setup({
      entries: [ASIDE],
      api: {
        replacedTracks: async () => [entry],
        reviewReplaced: async () => {
          throw new Error('disk full')
        },
      },
    })
    gridReviews.accept.mockResolvedValue(false)
    await ready()
    await notice()
    await screen.findByTestId('cues-reviewed')
    fireEvent.click(inNotice('grid-review-done'))
    expect(await findInNotice('grid-review-not-reviewed')).toBeInTheDocument()
    await settled()
    expect(line.getState().announcements).toHaveLength(1)
    expect(screen.getByTestId('cues-reviewed')).toHaveAccessibleName('Reviewed')
  })

  // Either Reviewed is the DJ saying they have looked at the track. The grid's closed the
  // grid alone, and the track stayed in To review for a conversion already looked at.
  it('closes the conversion entry with the Reviewed of the grid notice', async () => {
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
    const { gridReviews } = setup({
      entries: [ASIDE],
      api: { replacedTracks: async () => listed, reviewReplaced },
    })
    await ready()
    await notice()
    await screen.findByTestId('cues-reviewed')
    fireEvent.click(inNotice('grid-review-done'))
    await waitFor(() => expect(gridReviews.accept).toHaveBeenCalledWith(REF, 'g-left'))
    await waitFor(() => expect(reviewReplaced).toHaveBeenCalledWith('/m/g.wav', undefined))
    await waitFor(() => expect(screen.queryByTestId('cues-reviewed')).toBeNull())
  })

  it('reviews no conversion from the grid notice of a track that was not converted', async () => {
    const reviewReplaced = vi.fn<Api['reviewReplaced']>(async () => null)
    const { gridReviews } = setup({ entries: [ASIDE], api: { reviewReplaced } })
    await ready()
    await notice()
    fireEvent.click(inNotice('grid-review-done'))
    await waitFor(() => expect(gridReviews.accept).toHaveBeenCalled())
    expect(reviewReplaced).not.toHaveBeenCalled()
  })
})

// A grid the DJ moved and saved himself is his look at it: the next batch must not lay its own
// fit over it. The save carries the mark, and main takes the grid as reviewed once the program
// has written it (handGridReview.ts), which with the program open is only after it closes.
describe('a grid the DJ saved by hand', () => {
  const SPLIT: GridReviewEntry = { ...ASIDE, state: { kind: 'aside', reason: { kind: 'split' } } }
  const MOVED: EditableGrid = { bpm: 120, anchorMs: 5 }
  const moveAndSave = async () => {
    await ready()
    fireEvent.click(screen.getByTestId('section-maximize'))
    fireEvent.click(await screen.findByTestId('cues-grid-right'))
  }

  // The store as the code before the mark left it after his Save is the reference: the entry
  // of the track gone, every other entry kept, nothing accepted from here, one save. The mark
  // on the request is all that may differ.
  it.each([
    ['no entry', []],
    ['an adjusted entry', [ADJUSTED]],
    ['an entry set aside', [ASIDE]],
    ['an entry set aside for a split', [SPLIT]],
  ])(
    'marks his grid and loses nothing the save did not lose already on a track with %s',
    async (_, own) => {
      const { gridReviews, reviews, save } = setup({ entries: [OF_ANOTHER, ...own] })
      await moveAndSave()
      fireEvent.click(screen.getByTestId('cues-save'))
      await waitFor(() => expect(save).toHaveBeenCalled())
      await settled()
      await settled()
      expect(reviews.entries).toEqual([OF_ANOTHER])
      expect(reviews.accepted).toEqual({})
      expect(gridReviews.accept).not.toHaveBeenCalled()
      expect(save).toHaveBeenCalledTimes(1)
      expect(save.mock.calls[0][0]).toEqual([
        expect.objectContaining({ contentId: '103', grid: MOVED, handGridIn: '' }),
      ])
    },
  )

  it('marks nothing on a save of cues alone', async () => {
    const { save } = setup({ entries: [ASIDE] })
    await ready()
    fireEvent.mouseDown(screen.getByTestId('cue-wave'), { button: 0, clientX: 128 })
    fireEvent.mouseUp(window, { clientX: 128 })
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'Enter' })
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(save).toHaveBeenCalled())
    expect(save.mock.calls[0][0][0].grid).toBeUndefined()
    expect(save.mock.calls[0][0][0].handGridIn).toBeUndefined()
  })

  // Save all writes the tracks he left changes on too: each grid he moved there is his.
  // Save all writes the tracks he left changes on too: each grid he moved there is his. A
  // fit the batch kept on a track, untouched since, is Surco's grid and nobody looked at it.
  it('marks every grid he moved among the tracks Save all writes, and neither the batch fit nor a track of cues alone', async () => {
    const kept = (id: string, grid: EditableGrid) => {
      const draft = {
        ...startDraft([{ id: 'c1', ms: 64000, kind: 1, color: 0 }], 'mine', [], NEW, 'g-f0', NEW),
        grid,
      }
      keepDraft(id, cueDraftKey(id, AS_LEFT.fingerprint, null), draft, {
        path: `/m/${id}.wav`,
        label: id,
        fingerprint: AS_LEFT.fingerprint,
      })
      return draft
    }
    kept('104', MOVED)
    kept('105', NEW)
    keepGridAdjust('106', { kind: 'adjusted', before: null, after: kept('106', MOVED) })
    const { save } = setup({ entries: [] })
    await moveAndSave()
    fireEvent.click(screen.getByTestId('cues-save-more'))
    fireEvent.click(screen.getByTestId('cues-save-all'))
    await waitFor(() => expect(save).toHaveBeenCalled())
    const marked = Object.fromEntries(
      save.mock.calls[0][0].map((r) => [r.contentId, r.handGridIn ?? null]),
    )
    expect(marked).toEqual({ '103': '', '104': '', '105': null, '106': null })
  })

  // With rekordbox open, Auto's grid waits in the queue and the track opens on it. A save of
  // his cues carries that grid, which is still Auto's.
  it("marks nothing on a save of his cues over Auto's grid waiting in the queue", async () => {
    const queued: QueuedCues = {
      wanted: [{ id: 'c1', ms: 32000, kind: 1, color: 0 }],
      fingerprint: AS_LEFT.fingerprint,
      grid: MOVED,
      gridFingerprint: 'g-left',
    }
    const { save } = setup({ entries: [], queued })
    await ready()
    fireEvent.mouseDown(screen.getByTestId('cue-wave'), { button: 0, clientX: 128 })
    fireEvent.mouseUp(window, { clientX: 128 })
    fireEvent.keyDown(screen.getByTestId('cues-editor'), { key: 'Enter' })
    fireEvent.click(screen.getByTestId('cues-save'))
    await waitFor(() => expect(save).toHaveBeenCalled())
    expect(save.mock.calls[0][0][0].grid).toEqual(MOVED)
    expect(save.mock.calls[0][0][0].handGridIn).toBeUndefined()
  })
})
