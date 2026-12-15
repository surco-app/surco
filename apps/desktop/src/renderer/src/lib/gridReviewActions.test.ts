// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { startDraft } from '../../../shared/cueDraft'
import { type EditableGrid, gridBeats } from '../../../shared/gridEdit'
import type { GridReviewEntry, GridReviews } from '../../../shared/gridReview'
import type { SaveCuesRequest, TrackCues } from '../../../shared/types'
import { gridReviewsQuery } from '../hooks/useGridReviews'
import { installApi, testSettings } from '../test/api'
import { gridAdjusts, keepGridAdjust, resetCueSession } from './cueSession'
import { acceptedGrid, forgetGridReviews, putGridBack, reviewGrid } from './gridReviewActions'

const DURATION_MS = 300000
const OLD: EditableGrid = { bpm: 145, anchorMs: 102 }
const NEW: EditableGrid = { bpm: 145, anchorMs: 4.3 }
const OLD_CUES = [{ ms: 20791.7, kind: 1, color: 3 }]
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

const adjusted = (contentId: string): GridReviewEntry => ({
  contentId,
  path: `/m/${contentId}.mp3`,
  label: contentId,
  at: 1,
  state: {
    kind: 'adjusted',
    beforeMs: 38,
    afterMs: 3,
    zones: 1,
    was: { grid: OLD, cues: OLD_CUES, flowId: 'mine' },
    left: { grid: NEW, cues: NEW_CUES.map(({ ms, kind }) => ({ ms, kind })) },
  },
})

const aside = (contentId: string): GridReviewEntry => ({
  contentId,
  path: `/m/${contentId}.mp3`,
  label: contentId,
  at: 1,
  state: { kind: 'aside', reason: { kind: 'cueJump', ms: 40 } },
})

const readOn = (contentId: string, grid: EditableGrid, cues: typeof OLD_CUES): TrackCues => ({
  contentId,
  analysed: true,
  grid: gridBeats(grid, DURATION_MS).map((b) => ({ ...b, ms: Math.round(b.ms) })),
  strong: [],
  phrases: [],
  cues: cues.map((c, n) => ({ ...c, id: `${contentId}-n${n}`, ms: Math.round(c.ms) })),
  wave: null,
  durationMs: DURATION_MS,
  fingerprint: 'f-after',
  gridFingerprint: 'g-after',
})

afterEach(resetCueSession)

function setup(entries: GridReviewEntry[], reads: Record<string, TrackCues> = {}) {
  const reviews: GridReviews = { entries: [...entries], accepted: {} }
  const without = (ids: string[]) => reviews.entries.filter((e) => !ids.includes(e.contentId))
  const save = vi.fn<Api['cues']['save']>(async (reqs: SaveCuesRequest[]) => {
    for (const r of reqs) reads[r.contentId] = readOn(r.contentId, OLD, OLD_CUES)
  })
  const api = installApi({
    gridReviews: {
      list: vi.fn<Api['gridReviews']['list']>(async () => structuredClone(reviews)),
      add: vi.fn<Api['gridReviews']['add']>(async () => {}),
      remove: vi.fn<Api['gridReviews']['remove']>(async (ids) => {
        reviews.entries = without(ids)
      }),
      accept: vi.fn<Api['gridReviews']['accept']>(async (contentId, gridFingerprint) => {
        reviews.entries = without([contentId])
        reviews.accepted[contentId] = gridFingerprint
      }),
      onChanged: () => () => {},
    },
    cues: {
      trackCues: vi.fn<Api['cues']['trackCues']>(async (id) => reads[id] ?? null),
      queued: vi.fn<Api['cues']['queued']>(async () => null),
      liveCues: vi.fn<Api['cues']['liveCues']>(async (ids) =>
        Object.fromEntries(
          ids.map((id) => [id, { cues: reads[id].cues, fingerprint: reads[id].fingerprint }]),
        ),
      ),
      save,
    },
  })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return { client, api, save, reviews }
}

const all = () => true

describe('acceptedGrid', () => {
  // The DJ took that one grid as it is. Any other grid on the track is one nobody has judged.
  it('holds only while the track still has the very grid the DJ accepted', () => {
    const reviews: GridReviews = { entries: [], accepted: { '7': 'g7' } }
    expect(acceptedGrid(reviews, '7', 'g7')).toBe(true)
    expect(acceptedGrid(reviews, '7', 'g8')).toBe(false)
    expect(acceptedGrid(reviews, '8', 'g7')).toBe(false)
  })
})

describe('reviewGrid', () => {
  // The block still held the track as set aside by the batch of this session: reviewed, it
  // is no longer waiting there either.
  it('takes a reviewed track out of what the batch of this session left to look at', async () => {
    const { client } = setup([aside('7')])
    keepGridAdjust('7', { kind: 'review', reason: { kind: 'cueJump', ms: 40 } })
    await reviewGrid(client, aside('7'), 'g7')
    expect(gridAdjusts().has('7')).toBe(false)
  })

  // Reviewed on a grid Surco would not touch is the DJ saying it is fine as it is: without
  // the grid being remembered, the next batch and the filter would flag it again.
  it('accepts a grid set aside as it is, so it is not asked about again while it stays the same', async () => {
    const { client, api, reviews } = setup([aside('7')])
    await client.fetchQuery(gridReviewsQuery)
    await reviewGrid(client, aside('7'), 'g7')
    expect(api.gridReviews.accept).toHaveBeenCalledWith('7', 'g7')
    expect(reviews).toEqual({ entries: [], accepted: { '7': 'g7' } })
    expect(await client.fetchQuery(gridReviewsQuery)).toEqual(reviews)
  })

  // An adjusted grid already measures fine: there is nothing to remember, only an entry to close.
  it('only closes the entry of a grid Surco adjusted', async () => {
    const { client, api, reviews } = setup([adjusted('8'), aside('7')])
    await reviewGrid(client, adjusted('8'), 'g8')
    expect(api.gridReviews.remove).toHaveBeenCalledWith(['8'])
    expect(api.gridReviews.accept).not.toHaveBeenCalled()
    expect(reviews.entries.map((e) => e.contentId)).toEqual(['7'])
  })
})

describe('putGridBack', () => {
  it('saves the grid and the cues the track had and closes its entry', async () => {
    const reads = { '8': readOn('8', NEW, NEW_CUES) }
    const { client, save, reviews } = setup([adjusted('8')], reads)
    keepGridAdjust('8', {
      kind: 'adjusted',
      before: null,
      after: startDraft([], 'mine', [], NEW, 'g-after', NEW),
      saved: true,
    })
    expect(await putGridBack(client, settings, all, [adjusted('8')])).toEqual({
      back: ['8'],
      skipped: [],
      failed: false,
    })
    expect(save.mock.calls[0][0][0]).toMatchObject({ contentId: '8', grid: OLD })
    expect(reviews.entries).toEqual([])
    expect(gridAdjusts().has('8')).toBe(false)
  })

  // The track no longer holds what Surco saved, so what it holds is the DJ's: the old grid
  // is not written over it, and the entry stays for the caller to say so.
  it('writes nothing and keeps the entry of a track that changed since', async () => {
    const reads = { '8': readOn('8', { bpm: 145, anchorMs: 30 }, NEW_CUES) }
    const { client, api, save, reviews } = setup([adjusted('8')], reads)
    expect(await putGridBack(client, settings, all, [adjusted('8')])).toEqual({
      back: [],
      skipped: ['8'],
      failed: false,
    })
    expect(save).not.toHaveBeenCalled()
    expect(api.gridReviews.remove).not.toHaveBeenCalled()
    expect(reviews.entries).toHaveLength(1)
  })

  it('has nothing to put back for a grid Surco only set aside', async () => {
    const { client, save } = setup([aside('7')])
    expect(await putGridBack(client, settings, all, [aside('7')])).toEqual({
      back: [],
      skipped: [],
      failed: false,
    })
    expect(save).not.toHaveBeenCalled()
  })
})

describe('forgetGridReviews', () => {
  // A save from the editor is the DJ's own look at the track: whatever Surco had to say
  // about its grid is answered.
  it('closes the entries of the tracks named and asks nothing of the store for the rest', async () => {
    const { client, api, reviews } = setup([adjusted('8'), aside('7')])
    await forgetGridReviews(client, ['8', '99'])
    expect(api.gridReviews.remove).toHaveBeenCalledWith(['8'])
    expect(reviews.entries.map((e) => e.contentId)).toEqual(['7'])
    await forgetGridReviews(client, ['99'])
    expect(api.gridReviews.remove).toHaveBeenCalledTimes(1)
  })
})
