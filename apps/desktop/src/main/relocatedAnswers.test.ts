import { describe, expect, it, vi } from 'vitest'
import { type GridRef, gridReviewKey } from '../shared/gridReview'
import type { CuesOp, QueueOp } from './rekordboxQueueOps'
import { answersOf, takeBackAnswers, takeBackUnapplied } from './relocatedAnswers'

const C = '/c/master.db'
const KEY = gridReviewKey({ collection: C, contentId: '105' })
const OTHER = gridReviewKey({ collection: C, contentId: '106' })

const store = (audio: Record<string, string>) => {
  const s = {
    audio: { ...audio },
    list: () => ({ entries: [], accepted: {}, audioReviewed: { ...s.audio } }),
    forgetAudio: vi.fn((refs: GridRef[]) => {
      for (const r of refs) delete s.audio[gridReviewKey(r)]
      return refs.length > 0
    }),
  }
  return s
}

const op = (over: Partial<CuesOp> = {}): CuesOp => ({
  id: 'r',
  kind: 'cues',
  contentId: '105',
  path: '/m/105.wav',
  label: '105',
  wanted: [],
  fingerprint: 'f',
  relocated: [{ fromMs: 0, shiftMs: 132 }],
  answeredBefore: {},
  ...over,
})

// A relocated save answers its track on its audio as soon as the program takes it, while it
// still waits in the queue for rekordbox to close. Left answered once the save is gone without
// being written, Surco would mark and batch the track on an analysis that still sits off the
// file, as if it had been relocated.
describe('takeBackAnswers', () => {
  it('takes back the answer the save gave its track, and no other track’s', () => {
    const s = store({ [KEY]: '389170:389302', [OTHER]: 'x' })
    expect(takeBackAnswers([op()], s)).toBe(true)
    expect(s.audio).toEqual({ [OTHER]: 'x' })
  })

  it('keeps an answer the DJ gave the same audio before the save', () => {
    const s = store({ [KEY]: '389170:389302' })
    expect(takeBackAnswers([op({ answeredBefore: { [KEY]: '389170:389302' } })], s)).toBe(false)
    expect(s.audio).toEqual({ [KEY]: '389170:389302' })
    expect(s.forgetAudio).not.toHaveBeenCalled()
  })

  it('leaves the answers alone for a save that was not relocated, or not of cues', () => {
    const s = store({ [KEY]: '389170:389302' })
    const comment = { id: 'c', kind: 'comment', contentId: '105' } as unknown as QueueOp
    expect(takeBackAnswers([op({ relocated: undefined }), comment], s)).toBe(false)
    expect(s.audio).toEqual({ [KEY]: '389170:389302' })
  })

  // Told twice of the same save (dropped while its write was under way, then refused), the
  // second time finds nothing left to take back.
  it('takes back nothing more the second time', () => {
    const s = store({ [KEY]: '389170:389302' })
    takeBackAnswers([op()], s)
    expect(takeBackAnswers([op()], s)).toBe(false)
  })
})

describe('takeBackUnapplied', () => {
  it('takes back the answer of every relocated save the batch did not write, whatever the reason', () => {
    const s = store({ [KEY]: 'a', [OTHER]: 'b' })
    const ops = [op(), op({ id: 's', contentId: '106' })]
    takeBackUnapplied(
      ops,
      {
        ok: true,
        wrote: true,
        outcomes: [
          { id: 'r', applied: false, reason: 'write-failed', notices: [] },
          { id: 's', applied: true, notices: [] },
        ],
      },
      s,
    )
    expect(s.audio).toEqual({ [OTHER]: 'b' })
  })

  // Refused whole (rekordbox kept open, a copy that could not be made), the saves stay in the
  // queue for the next close: their answers stay with them.
  it('keeps the answers of saves a refused batch leaves queued', () => {
    const s = store({ [KEY]: 'a' })
    takeBackUnapplied([op()], { ok: false, reason: 'cancelled' }, s)
    expect(s.audio).toEqual({ [KEY]: 'a' })
  })
})

describe('answersOf', () => {
  it('gives the answers of one track, by key', () => {
    expect(
      answersOf({ entries: [], accepted: {}, audioReviewed: { [KEY]: 'a', [OTHER]: 'b' } }, '105'),
    ).toEqual({ [KEY]: 'a' })
  })
})
