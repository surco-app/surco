// @vitest-environment jsdom
import { onlineManager, QueryClient, QueryObserver } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { startDraft } from '../../../shared/cueDraft'
import { type EditableGrid, editableGridOf, gridBeats } from '../../../shared/gridEdit'
import type {
  QueuedCues,
  RekordboxQueueApplied,
  RekordboxQueueNotice,
  TrackCues,
} from '../../../shared/types'
import { gridReviewsQuery } from '../hooks/useGridReviews'
import { queuedCuesQuery, trackCuesQuery } from '../hooks/useTrackCues'
import { installApi, testSettings } from '../test/api'
import { ANSWER_LIMIT_MS } from './answerLimit'
import {
  forgetAutoSavedGrid,
  forgetUndoneAutoSavedGrid,
  keepAutoSavedGrid,
  redoAutoSavedGrid,
  savingOverAutoSavedGrid,
  undoAutoSavedGrid,
} from './autoSavedGrid'
import {
  autoMarkAnswered,
  cueDraftKey,
  forgetDrafts,
  type GridBefore,
  keepDraft,
  keptDrafts,
  resetCueSession,
} from './cueSession'
import { restoreGridReview } from './gridReviewActions'
import { gridTaken, putGridsBack } from './putGridsBack'
import { saveCueDrafts } from './saveCueDrafts'

const DURATION_MS = 300000
const OLD: EditableGrid = { bpm: 145, anchorMs: 102 }
const NEW: EditableGrid = { bpm: 145, anchorMs: 4.3 }
const OLD_CUES = [
  { ms: 20791.7, kind: 1, color: 3 },
  { ms: 124239.9, kind: 2, color: null },
]
const NEW_CUES = OLD_CUES.map((c) => ({ ...c, ms: c.ms - 97.7 }))

const settings = {
  cueFlows: testSettings.cueFlows,
  cueLettersByTime: testSettings.cueLettersByTime,
  cueFlowToRekordbox: false,
  cueFlowToTraktor: false,
  cueFlowToEngine: false,
  cueFlowToSerato: false,
  cueFlowToVirtualdj: false,
}

const itemOf = (contentId: string): GridBefore => ({
  contentId,
  path: `/m/${contentId}.mp3`,
  label: contentId,
  flowId: 'mine',
  grid: OLD,
  cues: OLD_CUES,
  left: { grid: NEW, cues: NEW_CUES.map(({ ms, kind }) => ({ ms, kind })) },
})

// What To review held on the track before Cuadrar.
const REVIEW = {
  collection: 'rekordbox',
  contentId: '201',
  path: '/m/201.mp3',
  label: '201',
  at: 1,
  state: {
    kind: 'adjusted' as const,
    beforeMs: 30,
    afterMs: 12,
    zones: 1,
    was: { grid: OLD, cues: OLD_CUES, flowId: 'mine' },
    left: { grid: { bpm: 145, anchorMs: 60 }, cues: [] },
  },
}

// The track as rekordbox hands it back after Surco's save: whole milliseconds, ids of its own.
const leftRead = (contentId: string): TrackCues => ({
  contentId,
  analysed: true,
  grid: gridBeats(NEW, DURATION_MS).map((b) => ({ ...b, ms: Math.round(b.ms) })),
  strong: [],
  phrases: [],
  cues: NEW_CUES.map((c, n) => ({ ...c, id: `${contentId}-n${n}`, ms: Math.round(c.ms) })),
  wave: null,
  durationMs: DURATION_MS,
  fingerprint: 'f-after',
  gridFingerprint: 'g-after',
})

const queuedLeft: QueuedCues = {
  wanted: NEW_CUES.map((c, n) => ({ ...c, id: `c${n}` })),
  fingerprint: 'f0',
  grid: NEW,
  gridFingerprint: 'g0',
}

afterEach(() => {
  resetCueSession()
  forgetAutoSavedGrid()
})

// The track once the program took the way back: the old grid and cues, as it stores them.
const backRead = (contentId: string): TrackCues => ({
  ...leftRead(contentId),
  grid: gridBeats(OLD, DURATION_MS).map((b) => ({ ...b, ms: Math.round(b.ms) })),
  cues: OLD_CUES.map((c, n) => ({ ...c, id: `${contentId}-n${n}`, ms: Math.round(c.ms) })),
  fingerprint: 'f-back',
  gridFingerprint: 'g-back',
})

function setup(
  reads: Record<string, TrackCues>,
  queued: Record<string, QueuedCues> = {},
  save = vi.fn<Api['cues']['save']>(async (reqs) => {
    for (const { contentId } of reqs) reads[contentId] = backRead(contentId)
    return { skipped: [] }
  }),
) {
  const undo = vi.fn<Api['cues']['undo']>(async () => {})
  installApi({
    cues: {
      trackCues: vi.fn<Api['cues']['trackCues']>(async (id) => reads[id] ?? null),
      queued: vi.fn<Api['cues']['queued']>(async (id) => queued[id] ?? null),
      liveCues: vi.fn<Api['cues']['liveCues']>(async (ids) =>
        Object.fromEntries(
          ids.map((id) => [id, { cues: reads[id].cues, fingerprint: reads[id].fingerprint }]),
        ),
      ),
      save,
      undo,
    },
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return { client, save, undo }
}

const all = () => true

describe('putting back the grids Surco saved', () => {
  // Changes the DJ has not saved yet sit on the grid Surco left. Writing the old grid under
  // them, or replacing them with the way back, would lose that work.
  it('skips a track with changes waiting and leaves them as they are', async () => {
    const read = leftRead('201')
    const { client, save, undo } = setup({ '201': read })
    const hand = startDraft(read.cues, 'mine', [], editableGridOf(read.grid), 'g-after')
    keepDraft('201', cueDraftKey('201', read.fingerprint, null), hand, {
      path: '/m/201.mp3',
      label: '201',
      fingerprint: read.fingerprint,
    })
    expect(await putGridsBack(client, settings, all, [itemOf('201')])).toEqual({
      back: [],
      skipped: ['201'],
      failed: false,
    })
    expect(keptDrafts().map((d) => d.draft)).toEqual([hand])
    expect(keptDrafts()[0].draft).toBe(hand)
    expect(save).not.toHaveBeenCalled()
    expect(undo).not.toHaveBeenCalled()
  })

  // Whatever the track holds now that is not what Surco saved is the DJ's later work.
  it.each([
    [
      'a cue added',
      (r: TrackCues) => ({
        ...r,
        cues: [...r.cues, { id: 'mine', ms: 200000, kind: 3, color: null }],
      }),
    ],
    [
      'a cue moved 20 ms',
      (r: TrackCues) => ({
        ...r,
        cues: r.cues.map((c, n) => (n === 0 ? { ...c, ms: c.ms + 20 } : c)),
      }),
    ],
    [
      'another grid',
      (r: TrackCues) => ({ ...r, grid: gridBeats({ bpm: 145, anchorMs: 30 }, DURATION_MS) }),
    ],
  ])('skips a track that now reads with %s and saves nothing for it', async (_what, changed) => {
    const { client, save } = setup({ '201': changed(leftRead('201')) })
    expect(await putGridsBack(client, settings, all, [itemOf('201')])).toEqual({
      back: [],
      skipped: ['201'],
      failed: false,
    })
    expect(save).not.toHaveBeenCalled()
    expect(keptDrafts()).toEqual([])
  })

  // With the program open the save waits in its queue. Dropping it is the whole way back,
  // but only when it is Surco's save and nothing else: the queue keeps one save per track,
  // and the DJ's later one would go with it.
  it('drops a waiting save that is exactly the one Surco made, and counts it as back', async () => {
    const { client, save, undo } = setup({}, { '201': queuedLeft })
    expect(await putGridsBack(client, settings, all, [itemOf('201')])).toEqual({
      back: ['201'],
      skipped: [],
      failed: false,
    })
    expect(undo).toHaveBeenCalledTimes(1)
    expect(undo).toHaveBeenCalledWith('201')
    expect(save).not.toHaveBeenCalled()
  })

  // Whatever that waiting save was, the track no longer holds what Cuadrar saved there last:
  // its way back would put an old grid over what came after.
  it('leaves no way back of a grid Cuadrar saved on the track whose waiting save it dropped', async () => {
    const { client, undo } = setup({}, { '201': queuedLeft })
    keepAutoSavedGrid(itemOf('201'))
    await putGridsBack(client, settings, all, [itemOf('201')])
    expect(await undoAutoSavedGrid(client, settings, all)).toEqual({
      back: [],
      skipped: [],
      failed: false,
    })
    expect(undo).toHaveBeenCalledTimes(1)
  })

  // Not taken out, the save waiting is still Cuadrar's, and so is its way back.
  it('keeps the way back of a grid Cuadrar saved when the waiting save could not be taken out', async () => {
    const { client, undo } = setup({}, { '201': queuedLeft })
    undo.mockRejectedValueOnce(new Error('queue gone'))
    keepAutoSavedGrid(itemOf('201'))
    expect((await putGridsBack(client, settings, all, [itemOf('201')])).failed).toBe(true)
    expect((await undoAutoSavedGrid(client, settings, all)).back).toEqual(['201'])
    expect(undo).toHaveBeenCalledTimes(2)
  })

  // A save of everything pending that did not write the track leaves it on what Cuadrar saved.
  it.each([
    [
      'refused',
      (save: ReturnType<typeof setup>['save']) => save.mockRejectedValueOnce(new Error('locked')),
    ],
    [
      'turned away for the track',
      (save: ReturnType<typeof setup>['save']) => save.mockResolvedValueOnce({ skipped: ['201'] }),
    ],
  ])(
    'keeps the way back of a grid Cuadrar saved after a save of the track %s',
    async (_, failing) => {
      const read = leftRead('201')
      const { client, save } = setup({ '201': read })
      const hand = startDraft(read.cues, 'mine', [], editableGridOf(read.grid), 'g-after')
      keepDraft('201', cueDraftKey('201', read.fingerprint, null), hand, {
        path: '/m/201.mp3',
        label: '201',
        fingerprint: read.fingerprint,
      })
      keepAutoSavedGrid(itemOf('201'))
      failing(save)
      await saveCueDrafts(client, settings, all, all)
      forgetDrafts(['201'])
      expect((await undoAutoSavedGrid(client, settings, all)).back).toEqual(['201'])
    },
  )

  // Two saves of the track under way: the way back waits for both, and one that wrote is enough.
  it.each([
    ['the first', ['201'], []],
    ['the last', [], ['201']],
  ])(
    'gives up the way back of a grid Cuadrar saved when %s of two saves wrote the track',
    async (_, first, last) => {
      const { client, undo } = setup({}, { '201': queuedLeft })
      keepAutoSavedGrid(itemOf('201'))
      const one = savingOverAutoSavedGrid(['201'])
      const two = savingOverAutoSavedGrid(['201'])
      one(first)
      await undoAutoSavedGrid(client, settings, all)
      two(last)
      await undoAutoSavedGrid(client, settings, all)
      expect(undo).not.toHaveBeenCalled()
    },
  )

  // A save of the track still under way may yet write over what Cuadrar left: until it is
  // known, the way back neither writes nor is given up.
  it('takes nothing back of a grid Cuadrar saved while a save of that track is under way', async () => {
    const read = leftRead('201')
    let answer = (_: { skipped: string[] }) => {}
    const save = vi.fn<Api['cues']['save']>(
      () =>
        new Promise((r) => {
          answer = r
        }),
    )
    const { client, undo } = setup({ '201': read }, {}, save)
    const hand = startDraft(read.cues, 'mine', [], editableGridOf(read.grid), 'g-after')
    keepDraft('201', cueDraftKey('201', read.fingerprint, null), hand, {
      path: '/m/201.mp3',
      label: '201',
      fingerprint: read.fingerprint,
    })
    keepAutoSavedGrid(itemOf('201'))
    const saving = saveCueDrafts(client, settings, all, all)
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(await undoAutoSavedGrid(client, settings, all)).toEqual({
      back: [],
      skipped: [],
      failed: false,
    })
    expect(undo).not.toHaveBeenCalled()
    expect(save).toHaveBeenCalledTimes(1)
    answer({ skipped: [] })
    await saving
  })

  it.each([
    [
      'other cues',
      { ...queuedLeft, wanted: [...queuedLeft.wanted, { ms: 200000, kind: 3, color: null }] },
    ],
    ['another grid', { ...queuedLeft, grid: { bpm: 145, anchorMs: 30 } }],
    ['no grid', { wanted: queuedLeft.wanted, fingerprint: 'f0' }],
  ])('leaves a waiting save with %s in the queue and skips the track', async (_what, queued) => {
    const { client, save, undo } = setup({ '201': leftRead('201') }, { '201': queued })
    expect(await putGridsBack(client, settings, all, [itemOf('201')])).toEqual({
      back: [],
      skipped: ['201'],
      failed: false,
    })
    expect(undo).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
  })

  it('saves the old grid and the cues at their old places, on the ids the program gave them', async () => {
    const { client, save } = setup({ '201': leftRead('201'), '202': leftRead('202') })
    expect(await putGridsBack(client, settings, all, [itemOf('201'), itemOf('202')])).toEqual({
      back: ['201', '202'],
      skipped: [],
      failed: false,
    })
    expect(save).toHaveBeenCalledTimes(1)
    const reqs = save.mock.calls[0][0]
    expect(save.mock.calls[0][1]).toEqual({ restores: true })
    expect(reqs.map((r) => r.contentId)).toEqual(['201', '202'])
    expect(reqs[0].grid).toEqual(OLD)
    expect(reqs[0].gridFingerprint).toBe('g-after')
    expect(reqs[0].fingerprint).toBe('f-after')
    expect(reqs[0].wanted).toEqual(OLD_CUES.map((c, n) => ({ ...c, id: `201-n${n}` })))
    expect(keptDrafts()).toEqual([])
  })

  // A way back left behind as a draft would show the track as edited by the DJ and be saved
  // with their next Save all, and the undo would be gone with nothing undone.
  it('says the save failed, counts no track as back and leaves no draft of its own', async () => {
    const save = vi.fn<Api['cues']['save']>(async () => {
      throw new Error('locked')
    })
    const { client } = setup({ '201': leftRead('201') }, {}, save)
    expect(await putGridsBack(client, settings, all, [itemOf('201')])).toEqual({
      back: [],
      skipped: [],
      failed: true,
    })
    expect(save).toHaveBeenCalledTimes(1)
    expect(keptDrafts()).toEqual([])
  })

  // Half way through the selection the program stops answering. The ways back already made
  // for the tracks before it would stay as unsaved changes nobody made, and go to the program
  // with the DJ's next Save all.
  it('leaves no draft of its own and says it failed when a track cannot be read half way', async () => {
    const { client, save } = setup({ '201': leftRead('201'), '202': leftRead('202') })
    window.api.cues.trackCues = vi.fn<Api['cues']['trackCues']>(async (id) => {
      if (id === '202') throw new Error('locked')
      return leftRead(id)
    })
    expect(await putGridsBack(client, settings, all, [itemOf('201'), itemOf('202')])).toEqual({
      back: [],
      skipped: [],
      failed: true,
    })
    expect(save).not.toHaveBeenCalled()
    expect(keptDrafts()).toEqual([])
  })

  // The save taken out of the queue before the failure is out for good: told as not back,
  // its entry would go on offering an undo that has nothing left to undo.
  it('still counts as back the saves it took out of the queue before the queue stopped answering', async () => {
    const { client, undo } = setup(
      { '203': leftRead('203') },
      { '201': queuedLeft, '202': queuedLeft },
    )
    undo.mockImplementation(async (id) => {
      if (id === '202') throw new Error('gone')
    })
    expect(
      await putGridsBack(client, settings, all, [itemOf('203'), itemOf('201'), itemOf('202')]),
    ).toEqual({ back: ['201'], skipped: [], failed: true })
    expect(keptDrafts()).toEqual([])
  })

  // rekordbox refuses some saves with a notice and no error. Told as back, the entry was
  // removed and the undo forgotten, with Surco's grid still on the track and no way left.
  it('does not count as back a track the program did not take, and says it failed', async () => {
    const refused = vi.fn<Api['cues']['save']>(async (reqs) => {
      for (const { contentId } of reqs)
        if (contentId === '202') reads[contentId] = backRead(contentId)
      return { skipped: [] }
    })
    const reads = { '201': leftRead('201'), '202': leftRead('202') }
    const { client } = setup(reads, {}, refused)
    expect(await putGridsBack(client, settings, all, [itemOf('201'), itemOf('202')])).toEqual({
      back: ['202'],
      skipped: [],
      failed: true,
    })
  })

  // Nobody saw the track hold the old grid: its way back is kept for another try.
  it('does not count as back a track it cannot read after the save', async () => {
    const reads: Record<string, TrackCues> = { '201': leftRead('201') }
    const gone = vi.fn<Api['cues']['save']>(async () => {
      delete reads['201']
      return { skipped: [] }
    })
    const { client } = setup(reads, {}, gone)
    expect(await putGridsBack(client, settings, all, [itemOf('201')])).toEqual({
      back: [],
      skipped: [],
      failed: true,
    })
  })

  // A save counts as the DJ's answer to the suggested cues. This one is Surco taking its own
  // grid back: the DJ decided nothing about the cues, so the suggestions must still come.
  it('does not count its save as the DJ answering the suggested cues', async () => {
    const { client, save } = setup({ '201': leftRead('201') })
    await putGridsBack(client, settings, all, [itemOf('201')])
    expect(save).toHaveBeenCalledTimes(1)
    expect(autoMarkAnswered('201')).toBe(false)
  })
})

// rekordbox answers a save it refuses with a notice, not an error, so a save that resolved
// says nothing about the grid having reached the track.
describe('whether the program took the grid Surco saved', () => {
  const left = itemOf('201').left

  it('is taken when the track reads as saved', async () => {
    const { client } = setup({ '201': leftRead('201') })
    expect(await gridTaken(client, '201', left)).toBe(true)
  })

  it('is not taken when the track still reads as before and no save waits', async () => {
    const before = {
      ...leftRead('201'),
      grid: gridBeats(OLD, DURATION_MS),
      cues: OLD_CUES.map((c, n) => ({ ...c, id: `c${n}` })),
    }
    const { client } = setup({ '201': before })
    expect(await gridTaken(client, '201', left)).toBe(false)
  })

  it('reads the track anew instead of trusting what was read before the save', async () => {
    const reads = { '201': { ...leftRead('201'), grid: gridBeats(OLD, DURATION_MS) } }
    const { client } = setup(reads)
    expect(await gridTaken(client, '201', left)).toBe(false)
    reads['201'] = leftRead('201')
    expect(await gridTaken(client, '201', left)).toBe(true)
  })

  it('is taken while the same save waits for the program to close', async () => {
    const before = { ...leftRead('201'), grid: gridBeats(OLD, DURATION_MS) }
    const { client } = setup({ '201': before }, { '201': queuedLeft })
    expect(await gridTaken(client, '201', left)).toBe(true)
  })

  it('is not taken when the save that waits is another one', async () => {
    const before = { ...leftRead('201'), grid: gridBeats(OLD, DURATION_MS) }
    const other = { ...queuedLeft, grid: { bpm: 145, anchorMs: 30 } }
    const { client } = setup({ '201': before }, { '201': other })
    expect(await gridTaken(client, '201', left)).toBe(false)
  })

  // The save of track 209918178 resolved with rekordbox closed and about to refuse it for its
  // hot cues. Read at once, the save was still in the queue and passed for one that waits.
  it('lets the program be done with the save before taking one in the queue for one that waits', async () => {
    const before = { ...leftRead('201'), grid: gridBeats(OLD, DURATION_MS) }
    const queued: Record<string, QueuedCues> = { '201': queuedLeft }
    const { client } = setup({ '201': before }, queued)
    let refuse = (): void => {}
    const settle = vi.fn<Api['cues']['settle']>(
      () =>
        new Promise((resolve) => {
          refuse = () => {
            delete queued['201']
            resolve()
          }
        }),
    )
    window.api.cues.settle = settle
    const taken = gridTaken(client, '201', left)
    await Promise.resolve()
    expect(settle).toHaveBeenCalledWith('201')
    expect(window.api.cues.queued).not.toHaveBeenCalled()
    expect(window.api.cues.trackCues).not.toHaveBeenCalled()
    refuse()
    expect(await taken).toBe(false)
  })

  // A track that could not be read was not seen to hold another grid: told as not taken,
  // its entry and the way back in it would be thrown away over a locked database.
  it('cannot tell when the track is not read', async () => {
    const { client } = setup({})
    expect(await gridTaken(client, '201', left)).toBeNull()
  })

  it('cannot tell, and does not fail, when the read or the wait for the program fails', async () => {
    const { client } = setup({ '201': leftRead('201') })
    window.api.cues.trackCues = vi.fn<Api['cues']['trackCues']>(async () => {
      throw new Error('locked')
    })
    expect(await gridTaken(client, '201', left)).toBeNull()
    window.api.cues.trackCues = vi.fn<Api['cues']['trackCues']>(async () => leftRead('201'))
    window.api.cues.settle = vi.fn<Api['cues']['settle']>(async () => {
      throw new Error('gone')
    })
    expect(await gridTaken(client, '201', left)).toBeNull()
  })
})

// ⌘Z over a grid Cuadrar saved writes the old one back; ⌘⇧Z writes Cuadrar's again, by the same
// way and with the same care for what the track holds.
describe('redoing the way back of a grid Cuadrar saved', () => {
  const nearNew = (anchorMs: number | undefined) => Math.abs((anchorMs ?? 0) - NEW.anchorMs) < 1
  const undone = async () => {
    const reads: Record<string, TrackCues> = { '201': leftRead('201') }
    const save = vi.fn<Api['cues']['save']>(async (reqs) => {
      for (const { contentId, grid } of reqs)
        reads[contentId] = nearNew(grid?.anchorMs) ? leftRead(contentId) : backRead(contentId)
      return { skipped: [] }
    })
    const { client } = setup(reads, {}, save)
    keepAutoSavedGrid(itemOf('201'))
    expect((await undoAutoSavedGrid(client, settings, all)).back).toEqual(['201'])
    return { client, save, reads }
  }
  const nothing = { back: [], skipped: [], failed: false }

  it('writes the grid and cues Cuadrar saved again, and gives the way back to the old ones', async () => {
    const { client, save } = await undone()
    expect((await redoAutoSavedGrid(client, settings, all)).back).toEqual(['201'])
    expect(save).toHaveBeenCalledTimes(2)
    const [req] = save.mock.calls[1][0]
    expect(req.grid?.anchorMs).toBeCloseTo(NEW.anchorMs)
    expect(req.wanted.map((w) => Math.round(w.ms))).toEqual(NEW_CUES.map((c) => Math.round(c.ms)))
    expect(await redoAutoSavedGrid(client, settings, all)).toEqual(nothing)
    expect((await undoAutoSavedGrid(client, settings, all)).back).toEqual(['201'])
    expect(save).toHaveBeenCalledTimes(3)
  })

  it('skips a track that changed after the undo, and has nothing left to redo there', async () => {
    const { client, save, reads } = await undone()
    const back = reads['201']
    reads['201'] = {
      ...back,
      cues: [...back.cues, { id: 'mine', ms: 200000, kind: 3, color: null }],
    }
    expect((await redoAutoSavedGrid(client, settings, all)).skipped).toEqual(['201'])
    reads['201'] = back
    expect(await redoAutoSavedGrid(client, settings, all)).toEqual(nothing)
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('skips a track with changes waiting in its draft', async () => {
    const { client, save, reads } = await undone()
    const read = reads['201']
    const hand = startDraft(read.cues, 'mine', [], editableGridOf(read.grid), read.gridFingerprint)
    keepDraft('201', cueDraftKey('201', read.fingerprint, null), hand, {
      path: '/m/201.mp3',
      label: '201',
      fingerprint: read.fingerprint,
    })
    expect((await redoAutoSavedGrid(client, settings, all)).skipped).toEqual(['201'])
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('has nothing to redo once a save wrote the track since', async () => {
    const { client, save } = await undone()
    savingOverAutoSavedGrid(['201'])(['201'])
    expect(await redoAutoSavedGrid(client, settings, all)).toEqual(nothing)
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('holds the redo while a save of the track is under way, and keeps it when it wrote nothing', async () => {
    const { client, save } = await undone()
    const saving = savingOverAutoSavedGrid(['201'])
    expect(await redoAutoSavedGrid(client, settings, all)).toEqual(nothing)
    saving([])
    expect((await redoAutoSavedGrid(client, settings, all)).back).toEqual(['201'])
    expect(save).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['the session', () => resetCueSession()],
    ['an edit of the draft', () => forgetUndoneAutoSavedGrid('201')],
    ['Cuadrar saving another track', () => keepAutoSavedGrid(itemOf('202'))],
  ])('has nothing to redo after %s', async (_, after) => {
    const { client, save } = await undone()
    after()
    expect(await redoAutoSavedGrid(client, settings, all)).toEqual(nothing)
    expect(save).toHaveBeenCalledTimes(1)
  })

  // rekordbox refuses a save with a notice: the save resolved, the track still reads as the undo
  // left it, and the redo is there to be tried again, as the undo is.
  it('keeps the redo when the program did not take its save', async () => {
    const { client, save } = await undone()
    save.mockImplementationOnce(async () => ({ skipped: [] }))
    const put = await redoAutoSavedGrid(client, settings, all)
    expect(put.back).toEqual([])
    expect(put.failed).toBe(true)
    expect((await redoAutoSavedGrid(client, settings, all)).back).toEqual(['201'])
    expect(save).toHaveBeenCalledTimes(3)
  })

  // The way back is of the last track Cuadrar saved: a redo left on another one would write
  // its grid, long after, over whatever the DJ saved there since.
  it('leaves nothing to redo when Cuadrar saved another track while the undo went through', async () => {
    const reads: Record<string, TrackCues> = { '201': leftRead('201') }
    const save = vi.fn<Api['cues']['save']>(async (reqs) => {
      for (const { contentId } of reqs) reads[contentId] = backRead(contentId)
      keepAutoSavedGrid(itemOf('202'))
      return { skipped: [] }
    })
    const { client } = setup(reads, {}, save)
    keepAutoSavedGrid(itemOf('201'))
    expect((await undoAutoSavedGrid(client, settings, all)).back).toEqual(['201'])
    expect(await redoAutoSavedGrid(client, settings, all)).toEqual(nothing)
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('leaves the way back of another track Cuadrar saved while the redo went through', async () => {
    const { client, save, reads } = await undone()
    reads['202'] = leftRead('202')
    save.mockImplementationOnce(async (reqs) => {
      for (const { contentId } of reqs) reads[contentId] = leftRead(contentId)
      keepAutoSavedGrid(itemOf('202'))
      return { skipped: [] }
    })
    expect((await redoAutoSavedGrid(client, settings, all)).back).toEqual(['201'])
    expect((await undoAutoSavedGrid(client, settings, all)).back).toEqual(['202'])
  })

  // Cuadrar's save had rewritten the track's entry in To review, and the undo put the one before
  // back: redone, the entry says again what Cuadrar's save left.
  it('gives the entry in To review back as Cuadrar’s save left it', async () => {
    const left = { ...REVIEW, state: { ...REVIEW.state, afterMs: 2, left: itemOf('201').left } }
    const reads: Record<string, TrackCues> = { '201': leftRead('201') }
    const save = vi.fn<Api['cues']['save']>(async (reqs) => {
      for (const { contentId, grid } of reqs)
        reads[contentId] = nearNew(grid?.anchorMs) ? leftRead(contentId) : backRead(contentId)
      return { skipped: [] }
    })
    const { client } = setup(reads, {}, save)
    const add = vi.fn<Api['gridReviews']['add']>(async () => true)
    window.api.gridReviews.add = add
    window.api.gridReviews.list = vi.fn<Api['gridReviews']['list']>(async () => ({
      entries: [left],
      accepted: {},
    }))
    keepAutoSavedGrid({ ...itemOf('201'), review: REVIEW })
    await undoAutoSavedGrid(client, settings, all)
    expect(add).toHaveBeenLastCalledWith([REVIEW])
    await redoAutoSavedGrid(client, settings, all)
    expect(add).toHaveBeenLastCalledWith([left])
  })
})

// An undo holds the ones after it, so one that waited for ever to know what the track holds would
// leave ⌘Z doing nothing in the whole app.
describe('putting a grid back while the program does not answer', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    vi.useRealTimers()
    onlineManager.setOnline(true)
  })
  const FAILED = { back: [], skipped: [], failed: true }
  const held = <T>(value: T) => {
    let answer = (): void => {}
    const promise = new Promise<T>((resolve) => {
      answer = () => resolve(value)
    })
    return { promise, answer: () => answer() }
  }

  it.each(['queued', 'trackCues', 'liveCues'] as const)(
    'writes nothing and says it failed when %s never answers, even once the answer comes late',
    async (read) => {
      const { client, save, undo } = setup({ '201': leftRead('201') })
      const real = await (window.api.cues[read] as (arg: unknown) => Promise<unknown>)(
        read === 'liveCues' ? ['201'] : '201',
      )
      const late = held(real)
      window.api.cues[read] = vi.fn(() => late.promise) as never
      const ended = vi.fn()
      const put = putGridsBack(client, settings, all, [itemOf('201')]).then(ended)
      await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS - 1)
      expect(ended).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(ended).toHaveBeenCalledWith(FAILED)
      late.answer()
      await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS)
      await put
      expect(save).not.toHaveBeenCalled()
      expect(undo).not.toHaveBeenCalled()
      expect(keptDrafts()).toEqual([])
    },
  )

  // What a late answer says of the drafts is from before: the DJ has edited since.
  it('drops no draft of the DJ on a late answer', async () => {
    const read = leftRead('201')
    const { client } = setup({ '201': read, '202': leftRead('202') })
    const queued = window.api.cues.queued
    const late = held(null)
    let asks = 0
    window.api.cues.queued = vi.fn<Api['cues']['queued']>((id) =>
      ++asks === 1 ? queued(id) : late.promise,
    )
    const put = putGridsBack(client, settings, all, [itemOf('201')])
    await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS)
    expect(await put).toEqual(FAILED)
    const other = { ...leftRead('202'), fingerprint: 'f-new' }
    const hand = startDraft(other.cues, 'mine', [], editableGridOf(other.grid), 'g-new')
    keepDraft('201', cueDraftKey('201', 'f-new', null), hand, {
      path: '/m/201.mp3',
      label: '201',
      fingerprint: 'f-new',
    })
    late.answer()
    await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS)
    expect(keptDrafts().map((d) => d.draft)).toEqual([hand])
  })

  it('gives up with the network down, when no read of the app starts', async () => {
    const { client, save } = setup({ '201': leftRead('201') })
    onlineManager.setOnline(false)
    const put = putGridsBack(client, settings, all, [itemOf('201')])
    await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS)
    expect(await put).toEqual(FAILED)
    expect(save).not.toHaveBeenCalled()
  })

  it('puts the grid back as ever when the answer comes in time', async () => {
    const { client, save } = setup({ '201': leftRead('201') })
    const late = held(null)
    window.api.cues.queued = vi.fn<Api['cues']['queued']>(() => late.promise)
    const put = putGridsBack(client, settings, all, [itemOf('201')])
    await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS - 1)
    late.answer()
    expect(await put).toEqual({ back: ['201'], skipped: [], failed: false })
    expect(save).toHaveBeenCalledOnce()
  })

  // Given up on, the write would go on by itself, with another undo writing over it.
  it.each(['save', 'settle'] as const)(
    'waits as long as it takes for a write under way, %s',
    async (step) => {
      const { client } = setup({ '201': leftRead('201') })
      const late = held(undefined)
      const real = window.api.cues[step] as (...args: unknown[]) => Promise<unknown>
      window.api.cues[step] = vi.fn(async (...args: unknown[]) => {
        await late.promise
        return real(...args)
      }) as never
      const ended = vi.fn()
      const put = putGridsBack(client, settings, all, [itemOf('201')]).then(ended)
      await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS * 3)
      expect(ended).not.toHaveBeenCalled()
      late.answer()
      await vi.advanceTimersByTimeAsync(0)
      await put
      expect(ended).toHaveBeenCalledWith({ back: ['201'], skipped: [], failed: false })
    },
  )

  // The open editor watches the track: read again after the write, its file may be on a volume
  // that hangs, and that read is awaited by whoever asked for it.
  describe('with the open editor reading the track', () => {
    // As main tells them (rekordboxQueueIpc.ts), the same for every program: a save it took names
    // the path in cues, and one it turned down only leaves a notice.
    const TOOK: RekordboxQueueApplied = {
      tracks: 1,
      changes: 0,
      notices: [],
      written: [],
      cues: ['/m/201.mp3'],
    }
    const turnedDown = (code: RekordboxQueueNotice['code']): RekordboxQueueApplied => ({
      tracks: 0,
      changes: 0,
      notices: [{ code, track: '201', path: '/m/201.mp3' } as RekordboxQueueNotice],
      written: [],
    })
    const watched = async (
      told: RekordboxQueueApplied[],
      {
        waits = false,
        undo = (client: QueryClient) => putGridsBack(client, settings, all, [itemOf('201')]),
      } = {},
    ) => {
      let hangs = false
      const late = held(leftRead('201'))
      const queued: Record<string, QueuedCues> = {}
      const save = vi.fn<Api['cues']['save']>(async ([req]) => {
        hangs = true
        const { wanted, fingerprint, grid, gridFingerprint } = req
        if (waits) queued['201'] = { wanted, fingerprint, grid, gridFingerprint }
        return { skipped: [] }
      })
      const { client } = setup({ '201': leftRead('201') }, queued, save)
      const read = window.api.cues.trackCues
      window.api.cues.trackCues = vi.fn<Api['cues']['trackCues']>((id) =>
        hangs ? late.promise : read(id),
      )
      const hear = new Set<(applied: RekordboxQueueApplied) => void>()
      window.api.dj.onCueQueueApplied = vi.fn((_program, cb) => {
        hear.add(cb)
        return () => hear.delete(cb)
      })
      window.api.cues.settle = vi.fn<Api['cues']['settle']>(async () => {
        for (const applied of told) for (const cb of hear) cb(applied)
      })
      const stop = new QueryObserver(client, trackCuesQuery('201')).subscribe(() => {})
      await vi.advanceTimersByTimeAsync(0)
      const put = undo(client)
      await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS)
      stop()
      return { client, put, save, hear, answers: late.answer }
    }

    // The program says it wrote the cues of the track: told as failed, the DJ would look for a
    // grid that did go back.
    it('counts the grid as back when the program says it took it and only reading it again hangs', async () => {
      const { put, save, hear } = await watched([TOOK])
      expect(await put).toEqual({ back: ['201'], skipped: [], failed: false })
      expect(save).toHaveBeenCalledOnce()
      expect(hear.size).toBe(0)
    })

    it.each(['cues-changed', 'cues-invalid', 'cues-too-many'] as const)(
      'says it failed when the program turns the save down with the notice %s, so a grid still there is not told as back',
      async (code) => {
        const { put } = await watched([turnedDown(code)])
        expect(await put).toEqual(FAILED)
      },
    )

    it.each<[string, RekordboxQueueApplied[]]>([
      ['refused all it had', [{ refused: 'read-only' }]],
      [
        'wrote others and not this one',
        [{ tracks: 1, changes: 0, notices: [], written: [], rest: 'write-failed' }],
      ],
      [
        'turned it down after writing an older save of the track',
        [TOOK, turnedDown('cues-changed')],
      ],
      ['said nothing', []],
    ])('says it failed when the program %s and no save waits', async (_, told) => {
      const { put } = await watched(told)
      expect(await put).toEqual(FAILED)
    })

    it('counts it as back when the program wrote it and refused the rest of the batch', async () => {
      const { put } = await watched([{ ...TOOK, rest: 'write-failed' }])
      expect((await put).back).toEqual(['201'])
    })

    // An open program says nothing of a save: it waits in the queue, and that is known without
    // reading the track.
    it.each<[string, RekordboxQueueApplied[]]>([
      ['the program to close', []],
      ['a collection that is read-only now', [{ refused: 'read-only' }]],
    ])('counts it as back when the save waits for %s', async (_, told) => {
      const { put } = await watched(told, { waits: true })
      expect(await put).toEqual({ back: ['201'], skipped: [], failed: false })
    })

    it('keeps the way back of the grid Auto saved when the program turned its undo down, so ⌘Z can be pressed again', async () => {
      keepAutoSavedGrid(itemOf('201'))
      const { client, put, save, answers } = await watched([turnedDown('cues-changed')], {
        undo: (c) => undoAutoSavedGrid(c, settings, all),
      })
      expect(await put).toEqual(FAILED)
      answers()
      await vi.advanceTimersByTimeAsync(0)
      const again = undoAutoSavedGrid(client, settings, all)
      await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS)
      await again
      expect(save).toHaveBeenCalledTimes(2)
    })
  })

  // A read that fails is no more of a proof than one that hangs.
  it('counts the grid as back when the track cannot be read but the program says it took it', async () => {
    const { client, save } = setup({ '201': leftRead('201') })
    save.mockImplementation(async () => {
      window.api.cues.trackCues = vi.fn<Api['cues']['trackCues']>(async () => null)
      return { skipped: [] }
    })
    let tell = (_: RekordboxQueueApplied): void => {}
    window.api.dj.onCueQueueApplied = vi.fn((_program, cb) => {
      tell = cb
      return () => {}
    })
    window.api.cues.settle = vi.fn<Api['cues']['settle']>(async () =>
      tell({ tracks: 1, changes: 0, notices: [], written: [], cues: ['/m/201.mp3'] }),
    )
    const put = putGridsBack(client, settings, all, [itemOf('201')])
    await vi.advanceTimersByTimeAsync(0)
    expect(await put).toEqual({ back: ['201'], skipped: [], failed: false })
  })

  // Joined, that read would tell the grid from before the write, or nothing at all.
  it('reads the track anew when the read the editor began before the write has not ended', async () => {
    const { client, save } = setup({ '201': leftRead('201') })
    const stop = new QueryObserver(client, trackCuesQuery('201')).subscribe(() => {})
    await vi.advanceTimersByTimeAsync(0)
    const write = save.getMockImplementation() as Api['cues']['save']
    save.mockImplementation(async (reqs) => {
      vi.mocked(window.api.cues.trackCues).mockReturnValueOnce(new Promise(() => {}))
      void client.invalidateQueries({ queryKey: trackCuesQuery('201').queryKey })
      return write(reqs)
    })
    const ended = vi.fn()
    void putGridsBack(client, settings, all, [itemOf('201')]).then(ended)
    await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS - 1)
    expect(ended).toHaveBeenCalledWith({ back: ['201'], skipped: [], failed: false })
    stop()
  })

  it('does not wait for the open editor to read the queue again once a waiting save is taken out', async () => {
    const { client, undo } = setup({ '201': leftRead('201') }, { '201': queuedLeft })
    const stop = new QueryObserver(client, queuedCuesQuery('201')).subscribe(() => {})
    await vi.advanceTimersByTimeAsync(0)
    undo.mockImplementation(async () => {
      window.api.cues.queued = vi.fn(() => new Promise<never>(() => {}))
    })
    const ended = vi.fn()
    void putGridsBack(client, settings, all, [itemOf('201')]).then(ended)
    await vi.advanceTimersByTimeAsync(0)
    expect(ended).toHaveBeenCalledWith({ back: ['201'], skipped: [], failed: false })
    stop()
  })

  it('does not wait for To review to be read again once its entry is back', async () => {
    const { client } = setup({ '201': leftRead('201') })
    window.api.gridReviews.add = vi.fn<Api['gridReviews']['add']>(async () => true)
    const stop = new QueryObserver(client, gridReviewsQuery).subscribe(() => {})
    await vi.advanceTimersByTimeAsync(0)
    window.api.gridReviews.list = vi.fn(() => new Promise<never>(() => {}))
    const ended = vi.fn()
    void restoreGridReview(client, REVIEW).then(ended)
    await vi.advanceTimersByTimeAsync(0)
    expect(window.api.gridReviews.list).toHaveBeenCalledOnce()
    expect(ended).toHaveBeenCalledOnce()
    stop()
  })

  // The track is back, so there is nothing left to undo there: kept, the way back would be offered
  // on a grid that is no longer Cuadrar's. What is missing from To review is told apart.
  it('ends the undo of the grid Auto saved when the store does not list its entry again', async () => {
    const { client } = setup({ '201': leftRead('201') })
    window.api.gridReviews.add = vi.fn<Api['gridReviews']['add']>(async () => false)
    keepAutoSavedGrid({ ...itemOf('201'), review: REVIEW })
    const nothing = { back: [], skipped: [], failed: false }
    const put = undoAutoSavedGrid(client, settings, all)
    await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS)
    expect(await put).toEqual({ back: ['201'], skipped: [], failed: false, notListed: true })
    expect(await undoAutoSavedGrid(client, settings, all)).toEqual(nothing)
  })

  // The grid went back by then, whatever the note of it in To review can be read as.
  it('ends the undo of the grid Auto saved when To review cannot be read after it', async () => {
    const { client } = setup({ '201': leftRead('201') })
    window.api.gridReviews.list = vi.fn(() => new Promise<never>(() => {}))
    keepAutoSavedGrid({ ...itemOf('201'), review: REVIEW })
    const put = undoAutoSavedGrid(client, settings, all)
    await vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS)
    expect(await put).toEqual({ back: ['201'], skipped: [], failed: false })
  })
})
