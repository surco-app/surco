import { describe, expect, it, vi } from 'vitest'

import type { DjCueQueueMain } from '../shared/djApi'
import type { QueueApply, RekordboxQueue } from './rekordboxQueue'
import { appliedNotice, rekordboxQueueSection } from './rekordboxQueueIpc'

let section: DjCueQueueMain

function register(...args: Parameters<typeof rekordboxQueueSection>): void {
  section = rekordboxQueueSection(...args)
}

const APPLIED: QueueApply = {
  status: 'applied',
  tracks: 3,
  changes: 0,
  notices: [{ code: 'ambiguous', track: 'Ekkah' }],
  written: [{ path: '/m/e.wav', wanted: [{ name: 'Surco prueba A' }] }],
  outcomes: [{ id: 'e', applied: true, createdId: '77', notices: [] }],
}

function queue(result: QueueApply = APPLIED) {
  return {
    enqueue: vi.fn(),
    announce: vi.fn(),
    state: vi.fn(() => ({ tracks: 1, changes: 0, items: [] })),
    isEmpty: vi.fn(() => false),
    dropMany: vi.fn(),
    discard: vi.fn(),
    discardCurrent: vi.fn(),
    drop: vi.fn(),
    cuesOp: vi.fn(),
    holdsRepoint: vi.fn(),
    queuedRepoints: vi.fn(() => []),
    queuedOps: vi.fn(() => []),
    outcomeOf: vi.fn(),
    busy: vi.fn(() => false),
    settled: vi.fn(async () => {}),
    applyNew: vi.fn(),
    apply: vi.fn<RekordboxQueue['apply']>(async (ensureClosed) => {
      await ensureClosed()
      return result
    }),
  }
}

describe('appliedNotice', () => {
  it('tells what was written and what rekordbox kept', () => {
    expect(appliedNotice(APPLIED)).toEqual({
      tracks: 3,
      changes: 0,
      notices: [{ code: 'ambiguous', track: 'Ekkah' }],
      written: [{ path: '/m/e.wav', wanted: [{ name: 'Surco prueba A' }] }],
      created: [{ opId: 'e', createdId: '77' }],
    })
  })

  it('names the playlists a queued create made, so the session waiting on one can open it', () => {
    const notice = appliedNotice({
      ...APPLIED,
      outcomes: [
        { id: 'op1', applied: true, createdId: '9001', notices: [] },
        { id: 'op2', applied: true, notices: [] },
        { id: 'op3', applied: false, reason: 'stale', notices: [] },
      ],
    } as QueueApply)
    expect(notice).toMatchObject({ created: [{ opId: 'op1', createdId: '9001' }] })
  })

  it('passes on the picks a flush could not write', () => {
    const unfiled = [{ path: '/m/a.wav', wanted: [{ id: '3000', name: 'House' }], base: ['2000'] }]
    expect(appliedNotice({ ...APPLIED, unfiled })).toMatchObject({ unfiled })
  })

  it('says nothing when rekordbox is still open or nothing was queued', () => {
    expect(appliedNotice({ status: 'refused', reason: 'cancelled' })).toBeNull()
    expect(appliedNotice({ status: 'refused', reason: 'rekordbox-running' })).toBeNull()
    expect(appliedNotice({ status: 'empty' })).toBeNull()
  })

  // A big rekordbox batch goes in several writes. When a later one fails, the earlier ones'
  // tracks are in rekordbox: one notice tells both, since a refusal said alone reads as
  // nothing changed.
  it('tells what the earlier writes of a failed batch put in, with the refusal of the rest', () => {
    const applied = APPLIED as Extract<QueueApply, { status: 'applied' }>
    expect(appliedNotice({ status: 'refused', reason: 'read-only', applied })).toEqual({
      ...appliedNotice(APPLIED),
      rest: 'read-only',
    })
  })

  it('tells what the earlier writes put in as written when the rest waits or is answered elsewhere', () => {
    const applied = APPLIED as Extract<QueueApply, { status: 'applied' }>
    expect(appliedNotice({ status: 'refused', reason: 'cancelled', applied })).toEqual(
      appliedNotice(APPLIED),
    )
    expect(
      appliedNotice({ status: 'refused', reason: 'write-failed', applied, quiet: true }),
    ).toEqual(appliedNotice(APPLIED))
  })

  it('names a refusal the user has to know about', () => {
    expect(appliedNotice({ status: 'refused', reason: 'backup-failed' })).toEqual({
      refused: 'backup-failed',
    })
  })
})

describe('rekordboxQueueSection', () => {
  it('applies now without asking the DJ anything, and answers with the notice', async () => {
    const q = queue()
    const isClosed = vi.fn(async () => true)
    register(q, { isClosed })
    expect(await section.apply()).toEqual(appliedNotice(APPLIED))
    expect(isClosed).toHaveBeenCalledWith()
    expect(q.apply).toHaveBeenCalledWith(expect.any(Function), { manual: true })
  })

  // Answered like an empty queue, the window would take the press for done.
  it('tells the DJ who pressed that it still waits, with what earlier writes put in', async () => {
    register(queue({ status: 'refused', reason: 'cancelled' }), { isClosed: async () => false })
    expect(await section.apply()).toEqual({ refused: 'cancelled' })
    const applied = APPLIED as Extract<QueueApply, { status: 'applied' }>
    register(queue({ status: 'refused', reason: 'rekordbox-running', applied }), {
      isClosed: async () => false,
    })
    expect(await section.apply()).toEqual({ ...appliedNotice(APPLIED), rest: 'rekordbox-running' })
  })

  it('applying the queue by hand is a queue momento, begun before the queue applies', async () => {
    const order: string[] = []
    const q = queue()
    const apply = q.apply.getMockImplementation()
    q.apply.mockImplementation(async (...args) => {
      order.push('apply')
      return apply ? apply(...args) : APPLIED
    })
    register(q, {
      isClosed: vi.fn(async () => true),
      beginMoment: (r) => order.push(`begin:${r}`),
    })
    await section.apply()
    expect(order).toEqual(['begin:queue', 'apply'])
  })

  it('starts the queue only once the window listens, so the startup apply is never announced to nobody', async () => {
    const onReady = vi.fn()
    register(queue(), {
      isClosed: vi.fn(async () => true),
      onReady,
    })
    expect(onReady).not.toHaveBeenCalled()
    await section.ready()
    expect(onReady).toHaveBeenCalledTimes(1)
  })

  it('wakes the watcher when the apply is cancelled and the work keeps waiting', async () => {
    const onWaiting = vi.fn()
    register(queue({ status: 'refused', reason: 'cancelled' }), {
      isClosed: vi.fn(async () => false),
      onWaiting,
    })
    expect(await section.apply()).toEqual({ refused: 'cancelled' })
    expect(onWaiting).toHaveBeenCalledTimes(1)
  })

  it('does not wake the watcher after a refusal that retrying would only repeat', async () => {
    const onWaiting = vi.fn()
    register(queue({ status: 'refused', reason: 'backup-failed' }), {
      isClosed: vi.fn(async () => true),
      onWaiting,
    })
    await section.apply()
    expect(onWaiting).not.toHaveBeenCalled()
  })

  it('discards and reports the state', async () => {
    const q = queue()
    register(q, {
      isClosed: vi.fn(async () => true),
    })
    await section.discard()
    expect(q.discard).toHaveBeenCalled()
    expect(section.read()).toEqual({ tracks: 1, changes: 0, items: [] })
  })

  // The tracks a conversion left pending on this queue are checked once it applies by hand,
  // and an apply that throws or a discarded queue never leaves them pending.
  it('tells the verification how an apply by hand went', async () => {
    const onSettled = vi.fn()
    register(queue(), {
      isClosed: vi.fn(async () => true),
      onSettled,
    })
    await section.apply()
    expect(onSettled).toHaveBeenCalledWith(APPLIED)
  })

  it('answers with what the earlier writes of a failed batch put in and the refusal of the rest', async () => {
    const applied = APPLIED as Extract<QueueApply, { status: 'applied' }>
    register(queue({ status: 'refused', reason: 'write-failed', applied }), {
      isClosed: vi.fn(async () => true),
    })
    expect(await section.apply()).toEqual({ ...appliedNotice(APPLIED), rest: 'write-failed' })
  })

  it('tells the verification an apply by hand threw', async () => {
    const onSettled = vi.fn()
    const q = queue()
    q.apply.mockRejectedValueOnce(new Error('disk gone'))
    register(q, {
      isClosed: vi.fn(async () => true),
      onSettled,
    })
    await expect(section.apply()).rejects.toThrow('disk gone')
    expect(onSettled).toHaveBeenCalledWith('threw')
  })

  it('tells the verification the queue was discarded', async () => {
    const onDiscarded = vi.fn()
    const q = queue()
    register(q, {
      isClosed: vi.fn(async () => true),
      onDiscarded,
    })
    await section.discard()
    expect(q.discard).toHaveBeenCalled()
    expect(onDiscarded).toHaveBeenCalled()
  })
})
