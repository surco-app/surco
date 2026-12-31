// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { startDraft } from '../../../shared/cueDraft'
import type { GridCheck } from '../../../shared/gridAudit'
import { type EditableGrid, gridBeats } from '../../../shared/gridEdit'
import {
  type GridAside,
  type GridRef,
  type GridReviewEntry,
  type GridReviews,
  gridReviewKey,
  reviewedAudioOf,
} from '../../../shared/gridReview'
import { traktorContentId } from '../../../shared/traktorContent'
import type { SaveCuesRequest, TrackCues } from '../../../shared/types'
import { gridReviewsQuery } from '../hooks/useGridReviews'
import { installApi, testSettings } from '../test/api'
import { gridAdjusts, keepGridAdjust, resetCueSession } from './cueSession'
import { forgetGridReviews } from './forgetGridReviews'
import { gridReviewsHere } from './gridCollection'
import {
  acceptedGrid,
  leftAnew,
  putGridBack,
  rejudgeAside,
  restoreGridReview,
  retireIfChanged,
  reviewGrid,
  surcoSavesGrid,
} from './gridReviewActions'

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

const adjusted = (contentId: string, collection = ''): GridReviewEntry => ({
  collection,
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

const aside = (contentId: string, collection = ''): GridReviewEntry => ({
  collection,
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
  const without = (refs: GridRef[]) => {
    const keys = refs.map(gridReviewKey)
    return reviews.entries.filter((e) => !keys.includes(gridReviewKey(e)))
  }
  const save = vi.fn<Api['cues']['save']>(async (reqs: SaveCuesRequest[]) => {
    for (const r of reqs) reads[r.contentId] = readOn(r.contentId, OLD, OLD_CUES)
    return { skipped: [] }
  })
  const api = installApi({
    gridReviews: {
      list: vi.fn<Api['gridReviews']['list']>(async () => structuredClone(reviews)),
      add: vi.fn<Api['gridReviews']['add']>(async (added) => {
        reviews.entries = [...without(added), ...added]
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
      reviewAudio: vi.fn<Api['gridReviews']['reviewAudio']>(async (ref, audio) => {
        reviews.entries = without([ref])
        reviews.audioReviewed = { ...reviews.audioReviewed, [gridReviewKey(ref)]: audio }
        return true
      }),
      replace: vi.fn<Api['gridReviews']['replace']>(async (expected, next) => {
        const at = reviews.entries.findIndex((e) => gridReviewKey(e) === gridReviewKey(expected))
        if (at === -1 || JSON.stringify(reviews.entries[at]) !== JSON.stringify(expected))
          return false
        reviews.entries = next
          ? reviews.entries.map((e, i) => (i === at ? next : e))
          : without([expected])
        return true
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
const key = (contentId: string, collection = '') => gridReviewKey({ collection, contentId })
const ref = (contentId: string, collection = ''): GridRef => ({ collection, contentId })

describe('acceptedGrid', () => {
  // The DJ took that one grid as it is. Any other grid on the track is one nobody has judged.
  it('holds only while the track still has the very grid the DJ accepted', () => {
    const reviews = gridReviewsHere({ entries: [], accepted: { [key('7')]: 'g7' } }, {})
    expect(acceptedGrid(reviews, '7', 'g7')).toBe(true)
    expect(acceptedGrid(reviews, '7', 'g8')).toBe(false)
    expect(acceptedGrid(reviews, '8', 'g7')).toBe(false)
  })

  // The id 7 of another rekordbox database is another track: its grid was never judged.
  it('does not hold for the same content id in another collection', () => {
    const stored = { entries: [], accepted: { [key('7', '/db/a/master.db')]: 'g7' } }
    const inA = gridReviewsHere(stored, { rekordboxDbPath: '/db/a/master.db' })
    const inB = gridReviewsHere(stored, { rekordboxDbPath: '/db/b/master.db' })
    expect(acceptedGrid(inA, '7', 'g7')).toBe(true)
    expect(acceptedGrid(inB, '7', 'g7')).toBe(false)
  })
})

describe('gridReviewsHere', () => {
  // Each program has its own collection: changing rekordbox's database says nothing of the
  // Traktor tracks, whose entries must stay.
  it('keeps the entries of each program whose collection is the one open now', () => {
    const inTraktor = aside(traktorContentId('k'), '/t/collection.nml')
    const stored = {
      entries: [aside('7', '/db/a/master.db'), aside('7', '/db/b/master.db'), inTraktor],
      accepted: {},
    }
    const here = gridReviewsHere(stored, {
      rekordboxDbPath: '/db/b/master.db',
      traktorNmlPath: '/t/collection.nml',
    })
    expect(here.entries).toEqual([aside('7', '/db/b/master.db'), inTraktor])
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
    expect(api.gridReviews.accept).toHaveBeenCalledWith(ref('7'), 'g7')
    expect(reviews).toEqual({ entries: [], accepted: { [key('7')]: 'g7' } })
    expect(await client.fetchQuery(gridReviewsQuery)).toEqual(reviews)
  })

  // An adjusted grid already measures fine: there is nothing to remember, only an entry to close.
  it('only closes the entry of a grid Surco adjusted', async () => {
    const { client, api, reviews } = setup([adjusted('8'), aside('7')])
    await reviewGrid(client, adjusted('8'), 'g8')
    expect(api.gridReviews.remove).toHaveBeenCalledWith([ref('8')])
    expect(api.gridReviews.accept).not.toHaveBeenCalled()
    expect(reviews.entries.map((e) => e.contentId)).toEqual(['7'])
  })

  // A full disk or a store nobody can read answers that nothing was written: taken as reviewed,
  // the track was told as done and was still in To review.
  it('says a review the store did not write was not taken, and keeps the track waiting', async () => {
    const shifted: GridReviewEntry = {
      ...aside('9'),
      state: { kind: 'aside', reason: { kind: 'shiftedAudio' } },
    }
    const read: TrackCues = {
      ...readOn('9', OLD, OLD_CUES),
      analysisMs: 389_170,
      fileMs: 389_302,
      format: 'lossless',
    }
    const { client } = setup([aside('7'), adjusted('8'), shifted], { '9': read })
    vi.mocked(window.api.gridReviews.accept).mockResolvedValue(false)
    vi.mocked(window.api.gridReviews.remove).mockResolvedValue(false)
    vi.mocked(window.api.gridReviews.reviewAudio).mockResolvedValue(false)
    for (const entry of [aside('7'), adjusted('8'), shifted]) {
      keepGridAdjust(entry.contentId, { kind: 'review', reason: { kind: 'cueJump', ms: 40 } })
      expect(await reviewGrid(client, entry, 'g')).toBe(false)
      expect(gridAdjusts().has(entry.contentId)).toBe(true)
    }
  })

  // Revisada on a track whose analysis sits a few frames off its file says the DJ heard it there
  // and it does not matter: kept for that file and that analysis, and no grid taken as it is,
  // so the batch goes on working the grid.
  describe('on a track set aside for sitting a few frames off its file', () => {
    const shiftedAside: GridReviewEntry = {
      ...aside('7'),
      state: { kind: 'aside', reason: { kind: 'shiftedAudio' } },
    }
    const shiftedRead: TrackCues = {
      ...readOn('7', OLD, OLD_CUES),
      analysisMs: 389_170,
      fileMs: 389_302,
      format: 'lossless',
    }

    it('remembers the file and analysis it was reviewed on, and accepts no grid', async () => {
      const { client, api, reviews } = setup([shiftedAside, aside('8')], { '7': shiftedRead })
      await reviewGrid(client, shiftedAside, 'g7')
      expect(api.gridReviews.reviewAudio).toHaveBeenCalledWith(
        ref('7'),
        reviewedAudioOf(shiftedRead),
      )
      expect(api.gridReviews.accept).not.toHaveBeenCalled()
      expect(reviews.entries.map((e) => e.contentId)).toEqual(['8'])
    })

    // Which audio was reviewed has to be known: unread, the track stays to review.
    it('keeps the entry of a track that could not be read', async () => {
      const { client, api, reviews } = setup([shiftedAside])
      await reviewGrid(client, shiftedAside, 'g7')
      expect(api.gridReviews.reviewAudio).not.toHaveBeenCalled()
      expect(reviews.entries).toEqual([shiftedAside])
    })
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

  // To review would go on listing a track said to be back as it was.
  it('tells of a track that went back and the store did not take out of To review', async () => {
    const { client, api, reviews } = setup([adjusted('8')], { '8': readOn('8', NEW, NEW_CUES) })
    vi.mocked(api.gridReviews.remove).mockResolvedValue(false)
    expect(await putGridBack(client, settings, all, [adjusted('8')])).toMatchObject({
      back: ['8'],
      stillListed: true,
    })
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

describe('restoreGridReview', () => {
  // Told as done, the DJ takes for back in To review a track the store never listed again.
  it('fails when the store did not write the entry back', async () => {
    const { client, api } = setup([])
    vi.mocked(api.gridReviews.add).mockResolvedValue(false)
    await expect(restoreGridReview(client, aside('7'))).rejects.toThrow('7')
  })
})

describe('retireIfChanged', () => {
  const entry = adjusted('8')
  const retire = (client: QueryClient) =>
    entry.state.kind === 'adjusted'
      ? retireIfChanged(client, { ...entry, state: entry.state })
      : Promise.resolve()

  it('retires the entry of a track seen to hold another grid', async () => {
    const reads = { '8': readOn('8', { bpm: 145, anchorMs: 30 }, NEW_CUES) }
    const { client, reviews } = setup([entry], reads)
    await retire(client)
    expect(reviews.entries).toEqual([])
  })

  // Not read is not changed: the entry is the only way back to the grid the track had.
  it('keeps the entry of a track that could not be read', async () => {
    const { client, api, reviews } = setup([entry])
    await retire(client)
    expect(api.gridReviews.remove).not.toHaveBeenCalled()
    expect(reviews.entries).toEqual([entry])
  })
})

describe('forgetGridReviews', () => {
  // A save from the editor is the DJ's own look at the track: whatever Surco had to say
  // about its grid is answered.
  it('closes the entries of the tracks named and asks nothing of the store for the rest', async () => {
    const { client, api, reviews } = setup([adjusted('8'), aside('7')])
    await forgetGridReviews(client, {}, ['8', '99'])
    expect(api.gridReviews.remove).toHaveBeenCalledWith([ref('8')])
    expect(reviews.entries.map((e) => e.contentId)).toEqual(['7'])
    await forgetGridReviews(client, {}, ['99'])
    expect(api.gridReviews.remove).toHaveBeenCalledTimes(1)
  })

  // A grid Auto saved by itself is nobody's look at the track. The entry of a grid Surco
  // adjusted before holds the only way back to the grid the DJ had: closed there, the grid
  // and cues of before Surco could not be recovered.
  it('keeps the entry of an adjusted track on a save nobody asked for, and still closes what was set aside', async () => {
    const { client, api, reviews } = setup([adjusted('8'), aside('7')])
    await forgetGridReviews(client, {}, ['8', '7'], { keepAdjusted: '8' })
    expect(api.gridReviews.remove).toHaveBeenCalledWith([ref('7')])
    expect(reviews.entries.map((e) => e.contentId)).toEqual(['8'])
    await forgetGridReviews(client, {}, ['8'], { keepAdjusted: '7' })
    expect(reviews.entries).toEqual([])
  })

  // Saving track 8 of this database says nothing about track 8 of another one.
  it('leaves the entry the same content id has in another collection', async () => {
    const { client, api, reviews } = setup([adjusted('8', '/db/other/master.db')])
    await forgetGridReviews(client, { rekordboxDbPath: '/db/mine/master.db' }, ['8'])
    expect(api.gridReviews.remove).not.toHaveBeenCalled()
    expect(reviews.entries).toHaveLength(1)
  })
})

describe('leftAnew', () => {
  const entry = adjusted('8')
  const left = { grid: { bpm: 145, anchorMs: 3.1 }, cues: [{ ms: 20692.8, kind: 1 }] }

  // The way back goes ahead only on a track that reads as the entry says Surco left it.
  // After Auto saved another grid there, the entry would be taken for a track changed since
  // and retired, and with it the grid the DJ had before Surco.
  it('tells the grid just saved as what Surco left, and keeps the grid to go back to', async () => {
    const { client, reviews } = setup([entry, aside('7')])
    if (entry.state.kind === 'adjusted')
      await leftAnew(client, { ...entry, state: entry.state }, left, 1)
    const kept = reviews.entries.find((e) => e.contentId === '8')
    expect(kept?.state).toMatchObject({ kind: 'adjusted', afterMs: 1, left, was: { grid: OLD } })
    expect(reviews.entries).toHaveLength(2)
  })

  // While Surco saves a grid of its own the track stops reading as its entry says, and the
  // entry is only told so once the save is seen taken. Retired in between, the new entry
  // was written and then removed by a retire that had read the store before it.
  it('is not retired while Surco is saving a grid of its own on the track', async () => {
    const reads = { '8': readOn('8', left.grid, [{ ...OLD_CUES[0], ms: left.cues[0].ms }]) }
    const { client, api, reviews } = setup([entry], reads)
    if (entry.state.kind !== 'adjusted') return
    const done = surcoSavesGrid('8')
    await retireIfChanged(client, { ...entry, state: entry.state })
    expect(api.gridReviews.remove).not.toHaveBeenCalled()
    done()
    await retireIfChanged(client, { ...entry, state: entry.state })
    expect(reviews.entries).toEqual([])
  })

  // The editor sees the track no longer reads as the entry it holds says, and goes to retire
  // it. By then the entry in the store tells the grid Surco has just saved.
  it('is not retired by whoever still holds the entry as it was before', async () => {
    const reads = { '8': readOn('8', left.grid, [{ ...OLD_CUES[0], ms: left.cues[0].ms }]) }
    const { client, api, reviews } = setup([entry], reads)
    if (entry.state.kind !== 'adjusted') return
    await leftAnew(client, { ...entry, state: entry.state }, left, 1)
    await retireIfChanged(client, { ...entry, state: entry.state })
    expect(api.gridReviews.remove).not.toHaveBeenCalled()
    expect(reviews.entries).toHaveLength(1)
  })
})

// After the reading was made continuous and rekordbox's grid heard with its fractions, the library
// was heard again once: what Auto set aside for its tempo or for doing no better had been judged
// on the readings of before.
describe('rejudgeAside', () => {
  const FINE: GridCheck = { kind: 'measured', medianMs: 2, sustainedMs: 3 }
  const OFF: GridCheck = { kind: 'measured', medianMs: -6, sustainedMs: 14 }
  const withReason = (reason: GridAside, contentId = '9'): GridReviewEntry => ({
    ...aside(contentId),
    state: { kind: 'aside', reason },
  })
  const noBetter = withReason({ kind: 'noBetter', beforeMs: 22, afterMs: 18 })
  const tempo = withReason({ kind: 'tempo', heardBpm: 140.6, programBpm: 128 })

  it('takes out an entry set aside for doing no better once its grid reads fine', async () => {
    const { reviews } = setup([noBetter])
    await rejudgeAside(noBetter, FINE, 10)
    expect(reviews.entries).toEqual([])
  })

  it('takes out an entry set aside for its tempo once its grid reads fine', async () => {
    const { reviews } = setup([tempo])
    await rejudgeAside(tempo, FINE, 10)
    expect(reviews.entries).toEqual([])
  })

  // The old figure was heard otherwise, on whole milliseconds or by the older detector: a
  // smaller one now is no improvement, it is the same grid read better.
  it('keeps an entry whose grid still reads off, with the figure read now', async () => {
    const { reviews } = setup([noBetter])
    await rejudgeAside(noBetter, OFF, 10)
    expect(reviews.entries).toEqual([withReason({ kind: 'noBetter', beforeMs: 14, afterMs: 18 })])
  })

  it('keeps an entry set aside for its tempo with the tempo heard now', async () => {
    const { api, reviews } = setup([tempo])
    api.cues.gridFit = vi.fn<Api['cues']['gridFit']>(async () => ({ bpm: 141, firstMs: 0 }))
    await rejudgeAside(tempo, OFF, 10)
    expect(api.cues.gridFit).toHaveBeenCalledWith('9', 'low')
    expect(reviews.entries).toEqual([withReason({ kind: 'tempo', heardBpm: 141, programBpm: 128 })])
  })

  // A fit the older detector left (the file cannot be heard now) is no tempo heard now.
  it('keeps the tempo an entry has while only an older detector’s fit is there', async () => {
    const { api, reviews } = setup([tempo])
    api.cues.gridFit = vi.fn<Api['cues']['gridFit']>(async () => ({
      bpm: 141,
      firstMs: 0,
      stale: true,
    }))
    await rejudgeAside(tempo, OFF, 10)
    expect(api.gridReviews.replace).not.toHaveBeenCalled()
    expect(reviews.entries).toEqual([tempo])
  })

  // Written, it would say rekordbox and Surco hear the same tempo as the reason to look at it.
  it('leaves a tempo entry as it was when the tempo heard now is the grid’s', async () => {
    const { api, reviews } = setup([tempo])
    api.cues.gridFit = vi.fn<Api['cues']['gridFit']>(async () => ({ bpm: 128.2, firstMs: 0 }))
    await rejudgeAside(tempo, OFF, 10)
    expect(api.gridReviews.replace).not.toHaveBeenCalled()
    expect(reviews.entries).toEqual([tempo])
  })

  // Squared in the editor and saved, or still off: the entry left for the editor goes and stays
  // as one set aside for doing no better does, or To review keeps a track squared since.
  it('takes out an entry left for the editor once its grid reads fine, and keeps it with the figure read now', async () => {
    const editor = withReason({ kind: 'editor', beforeMs: 60 })
    const { reviews } = setup([editor])
    await rejudgeAside(editor, OFF, 10)
    expect(reviews.entries).toEqual([withReason({ kind: 'editor', beforeMs: 14 })])
    await rejudgeAside(reviews.entries[0], FINE, 10)
    expect(reviews.entries).toEqual([])
  })

  it('writes nothing when the figures read now are the ones the entry has', async () => {
    const same = withReason({ kind: 'noBetter', beforeMs: 14, afterMs: 18 })
    const { api } = setup([same])
    await rejudgeAside(same, OFF, 10)
    expect(api.gridReviews.replace).not.toHaveBeenCalled()
  })

  // A cue that would jump, a split, a gate, a save to undo: none was judged on the reading.
  it('leaves every other entry as it is', async () => {
    const others = [
      aside('1'),
      withReason({ kind: 'split' }, '2'),
      withReason({ kind: 'unsaved' }, '3'),
      adjusted('4'),
    ]
    const { api } = setup(others)
    for (const entry of others) await rejudgeAside(entry, FINE, 10)
    expect(api.gridReviews.replace).not.toHaveBeenCalled()
  })

  // Heard at all, the track was no longer told apart as analysed on another audio: the DJ had
  // the program analyse it again, and the one thing the entry asked for is done. Whatever its
  // grid reads now is the list's and the batch's to say.
  it('takes out an entry set aside for another audio once the track is heard', async () => {
    const other = withReason({ kind: 'otherAudio' })
    const { reviews } = setup([other])
    await rejudgeAside(other, OFF, 10, { analysisMs: 411_300, fileMs: 411_340 })
    expect(reviews.entries).toEqual([])
  })

  // Nothing of the grid heard, only an entry for another audio can be judged, on its lengths.
  it('leaves alone an entry set aside for another reason when nothing was heard', async () => {
    const { api } = setup([tempo])
    await rejudgeAside(tempo, null, 10, { analysisMs: 411_300, fileMs: 411_340 })
    expect(api.gridReviews.replace).not.toHaveBeenCalled()
  })

  // The file replaced in place has no wave of Surco's yet, or its cache was pruned: the track is
  // not told apart, and not because the program analysed it again.
  it('keeps an entry set aside for another audio while the length of the file is unknown', async () => {
    const other = withReason({ kind: 'otherAudio' })
    const { api } = setup([other])
    await rejudgeAside(other, OFF, 10, { analysisMs: 389_170 })
    await rejudgeAside(other, OFF, 10)
    expect(api.gridReviews.replace).not.toHaveBeenCalled()
  })

  it('keeps an entry set aside for another audio while the track still is', async () => {
    const other = withReason({ kind: 'otherAudio' })
    const { api } = setup([other])
    await rejudgeAside(other, { kind: 'otherAudio' }, 10, { analysisMs: 389_170, fileMs: 411_340 })
    expect(api.gridReviews.replace).not.toHaveBeenCalled()
  })

  // Set aside for its tempo, or for anything else, before Surco told the track apart: the one
  // reason true now is the analysis of another audio, and To review says it from the entry.
  it('turns an entry set aside for another reason into other audio once the track is told apart', async () => {
    const { reviews } = setup([tempo])
    await rejudgeAside(tempo, { kind: 'otherAudio' }, 10, { analysisMs: 389_170, fileMs: 411_340 })
    expect(reviews.entries).toEqual([withReason({ kind: 'otherAudio' })])
  })

  it('leaves a grid Surco adjusted as it is when the track is told apart', async () => {
    const entry = adjusted('9')
    const { api } = setup([entry])
    await rejudgeAside(entry, { kind: 'otherAudio' }, 10, { analysisMs: 389_170, fileMs: 411_340 })
    expect(api.gridReviews.replace).not.toHaveBeenCalled()
  })

  describe('set aside for sitting a few frames off its file', () => {
    const shifted = withReason({ kind: 'shiftedAudio' })

    // Relocated and saved, the analysis now spans the file (or rekordbox analysed it again):
    // what the entry asked for is done.
    it('is taken out once the analysis spans the file', async () => {
      const { reviews } = setup([shifted])
      await rejudgeAside(shifted, OFF, 10, {
        analysisMs: 389_300,
        fileMs: 389_302,
        format: 'lossless',
      })
      expect(reviews.entries).toEqual([])
    })

    it('stays while it still sits off, or while the file is not known well enough to tell', async () => {
      const { api } = setup([shifted])
      await rejudgeAside(shifted, OFF, 10, {
        analysisMs: 389_170,
        fileMs: 389_302,
        format: 'lossless',
      })
      await rejudgeAside(shifted, null, 10, { analysisMs: 389_300, fileMs: 389_302 })
      await rejudgeAside(shifted, FINE, 10, { analysisMs: 389_300, format: 'lossless' })
      await rejudgeAside(shifted, FINE, 10)
      expect(api.gridReviews.replace).not.toHaveBeenCalled()
    })

    it('turns into other audio once the track is told apart as that', async () => {
      const { reviews } = setup([shifted])
      await rejudgeAside(shifted, { kind: 'otherAudio' }, 10, {
        analysisMs: 389_170,
        fileMs: 411_340,
        format: 'lossless',
      })
      expect(reviews.entries).toEqual([withReason({ kind: 'otherAudio' })])
    })
  })

  // The batch may judge the track while its reading is on the way: what it wrote stands.
  it('leaves an entry the store no longer holds as it was read', async () => {
    const newer = { ...noBetter, at: 2 }
    const { api, reviews } = setup([newer])
    await rejudgeAside(noBetter, FINE, 10)
    expect(api.gridReviews.remove).not.toHaveBeenCalled()
    expect(api.gridReviews.add).not.toHaveBeenCalled()
    expect(reviews.entries).toEqual([newer])
  })
})
