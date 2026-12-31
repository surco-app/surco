// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import type { GridReviewEntry } from '../../../shared/gridReview'
import { installApi } from '../test/api'
import type { GridBefore } from './cueSession'
import { putGridsBack } from './putGridsBack'
import {
  dispatchRun,
  endReviewRun,
  type ReviewStep,
  reviewRunNow,
  startReviewRun,
} from './reviewRun'
import { undoDecision, undoLastDecision } from './reviewRunActions'

const order: string[] = []

vi.mock('./putGridsBack', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./putGridsBack')>()),
  putGridsBack: vi.fn(),
}))

vi.mock('./gridReviewActions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./gridReviewActions')>()
  return {
    ...actual,
    surcoSavesGrid: (contentId: string) => {
      order.push(`saving ${contentId}`)
      const done = actual.surcoSavesGrid(contentId)
      return () => {
        order.push(`done ${contentId}`)
        done()
      }
    },
  }
})

const putBack = vi.mocked(putGridsBack)
const S = { cueFlowToRekordbox: false } as Parameters<typeof undoDecision>[1]
const ok = () => true

const G = { bpm: 128, anchorMs: 12 }
const ENTRY: GridReviewEntry = {
  collection: '/db/master.db',
  contentId: '101',
  path: '/m/101.mp3',
  label: 'Track 101',
  at: 1,
  state: {
    kind: 'aside',
    reason: { kind: 'split' },
    proposed: { grid: G, heardBpm: 128, on: 'fp1' },
  },
}
const B: GridBefore = {
  contentId: '101',
  path: '/m/101.mp3',
  label: 'Track 101',
  grid: { bpm: 128, anchorMs: 40 },
  cues: [{ ms: 40, kind: 0, color: null }],
  flowId: 'f',
  left: { grid: G, cues: [{ ms: 12, kind: 0 }] },
}
const accepted: ReviewStep = { at: 1, contentId: '101', kind: 'accepted', before: B }

let client: QueryClient
let add: ReturnType<typeof vi.fn<Api['gridReviews']['add']>>

beforeEach(() => {
  order.length = 0
  putBack.mockReset()
  add = vi.fn<Api['gridReviews']['add']>(async () => {
    order.push('add')
    return true
  })
  installApi({
    gridReviews: {
      list: async () => ({ entries: [], accepted: {} }),
      add,
      remove: async () => true,
      accept: async () => true,
      reviewAudio: async () => true,
      replace: async () => true,
      onChanged: () => () => {},
    },
  })
  client = new QueryClient()
})

describe('undoDecision', () => {
  // Undone, the track is back where the review found it: its old grid, and in To review with
  // the proposal, so coming back to it draws it again with nothing measured.
  it('puts back the grid an Accept saved and sets the track aside again, proposal and all', async () => {
    putBack.mockImplementation(async () => {
      order.push('put back')
      return { back: ['101'], skipped: [], failed: false }
    })
    expect(await undoDecision(client, S, ok, accepted, ENTRY)).toBe('undone')
    expect(putBack).toHaveBeenCalledWith(client, S, ok, [B])
    expect(add).toHaveBeenCalledWith([ENTRY])
    // The entry is rewritten only once the grid is back: retired meanwhile, it would be lost.
    expect(order).toEqual(['saving 101', 'put back', 'add', 'done 101'])
  })

  // Adding the entry again is what takes back the acceptance Leave wrote.
  it('sets a track left as it was aside again, which takes its acceptance back', async () => {
    expect(
      await undoDecision(client, S, ok, { at: 1, contentId: '101', kind: 'left' }, ENTRY),
    ).toBe('undone')
    expect(putBack).not.toHaveBeenCalled()
    expect(add).toHaveBeenCalledWith([ENTRY])
  })

  // The program holds the old grid by then: said as failed, the review told the cues were still
  // saved, and one more ⌘Z that the track had changed since.
  it('tells the grid went back when only To review could not be written', async () => {
    putBack.mockResolvedValue({ back: ['101'], skipped: [], failed: false })
    add.mockResolvedValue(false)
    expect(await undoDecision(client, S, ok, accepted, ENTRY)).toBe('notListed')
  })

  // Leave writes nothing but the acceptance, so there are no cues still saved to speak of.
  it('tells a Leave that stays apart from cues that stay saved', async () => {
    add.mockResolvedValue(false)
    expect(
      await undoDecision(client, S, ok, { at: 1, contentId: '101', kind: 'left' }, ENTRY),
    ).toBe('stillLeft')
  })

  // The DJ changed the track in the program after the Accept: writing the old grid would undo
  // their work, and the entry back in To review would tell a grid the track no longer has.
  it('keeps the decision when the program no longer holds what was saved', async () => {
    putBack.mockResolvedValue({ back: [], skipped: ['101'], failed: false })
    expect(await undoDecision(client, S, ok, accepted, ENTRY)).toBe('skipped')
    expect(add).not.toHaveBeenCalled()
    expect(order).toEqual(['saving 101', 'done 101'])
  })

  it('tells a failed put back as failed, and sets nothing aside', async () => {
    putBack.mockResolvedValue({ back: [], skipped: [], failed: true })
    expect(await undoDecision(client, S, ok, accepted, ENTRY)).toBe('failed')
    expect(add).not.toHaveBeenCalled()
  })

  it('lets go of the track when the put back throws', async () => {
    putBack.mockRejectedValue(new Error('locked'))
    await expect(undoDecision(client, S, ok, accepted, ENTRY)).rejects.toThrow('locked')
    expect(order).toEqual(['saving 101', 'done 101'])
  })
})

describe('undoLastDecision', () => {
  // The program answered that Accept once the DJ had already left the next track.
  it('takes back the decision made last, though a slower one was told after it', async () => {
    const other = { ...ENTRY, contentId: '102' }
    startReviewRun([
      { contentId: '101', label: 'Track 101', path: '/m/101.mp3', entry: ENTRY },
      { contentId: '102', label: 'Track 102', path: '/m/102.mp3', entry: other },
    ])
    try {
      dispatchRun({ type: 'decided', step: { at: 2, contentId: '102', kind: 'left' } })
      dispatchRun({ type: 'decided', step: { ...accepted, at: 1 } })
      await undoLastDecision(client, S, ok, () => {})
      expect(reviewRunNow()?.decided).toEqual({ '101': 'accepted' })
      expect(putBack).not.toHaveBeenCalled()
    } finally {
      endReviewRun()
    }
  })

  it('counts as undone a grid that went back with its entry not written, and says so', async () => {
    startReviewRun([{ contentId: '101', label: 'Track 101', path: '/m/101.mp3', entry: ENTRY }])
    dispatchRun({ type: 'decided', step: accepted })
    putBack.mockResolvedValue({ back: ['101'], skipped: [], failed: false })
    add.mockResolvedValue(false)
    const onNotListed = vi.fn()
    try {
      await undoLastDecision(client, S, ok, onNotListed)
      expect(reviewRunNow()?.history).toEqual([])
      expect(reviewRunNow()?.notBack).toBeUndefined()
      expect(onNotListed).toHaveBeenCalledWith('Track 101')
    } finally {
      endReviewRun()
    }
  })

  // Closed and started again, the review on screen knows nothing of that decision.
  it('tells nothing to a review started while the program answered', async () => {
    const queue = [{ contentId: '101', label: 'Track 101', path: '/m/101.mp3', entry: ENTRY }]
    startReviewRun(queue)
    dispatchRun({ type: 'decided', step: accepted })
    putBack.mockImplementation(async () => {
      startReviewRun(queue)
      return { back: [], skipped: ['101'], failed: false }
    })
    try {
      await undoLastDecision(client, S, ok, () => {})
      expect(reviewRunNow()?.notBack).toBeUndefined()
    } finally {
      endReviewRun()
    }
  })
})
