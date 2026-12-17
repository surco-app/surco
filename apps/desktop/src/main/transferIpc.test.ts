import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() },
  BrowserWindow: { fromWebContents: () => null },
}))
vi.mock('electron-log/main', () => ({ default: { warn: vi.fn(), info: vi.fn() } }))

const reads = vi.hoisted(() => ({ plan: vi.fn() }))
vi.mock('./transferRead', () => ({ readTransfer: reads.plan }))

import { ipcMain } from 'electron'
import type { TransferPlan, TransferRequest } from '../shared/transferPlan'
import type { QueueOp } from './rekordboxQueueOps'
import { registerTransferIpc, type TransferIpcHost } from './transferIpc'
import type { TransferReadDeps } from './transferRead'

function handlerFor(channel: string): (e: unknown, ...args: unknown[]) => Promise<unknown> {
  const call = vi.mocked(ipcMain.handle).mock.calls.findLast(([ch]) => ch === channel)
  if (!call) throw new Error(`no handler registered for ${channel}`)
  return call[1] as never
}

const REQ: TransferRequest = { from: 'traktor', to: 'rekordbox', paths: ['/m/a.mp3'] }

const planOf = (contentId: string): TransferPlan => ({
  existing: [
    {
      path: '/m/a.mp3',
      wanted: [{ ms: 1000, kind: 1, color: null }],
      contentId,
      fingerprint: 'fp',
      gridFingerprint: 'grid',
    },
  ],
  added: [],
  playlists: [],
  counts: { tracks: 1, existing: 1, added: 0, playlists: 0 },
  warnings: { missing: [], unreadable: [], ambiguous: [], noGrid: [], calls: 0, slots: 0 },
})

function setup() {
  const queued: QueueOp[] = []
  const broadcast = vi.fn<TransferIpcHost['broadcast']>()
  const host: TransferIpcHost = {
    read: {} as TransferReadDeps,
    run: {
      queue: () => ({
        enqueue: (ops: QueueOp[]) => queued.push(...ops),
        queuedOps: () => [...queued],
        dropMany: () => {},
        settled: async () => {},
        busy: () => false,
        applyQuietly: () => {},
        hold: () => {},
      }),
      moments: { begin: () => {}, hold: () => {} },
      isRunning: async () => true,
      store: { read: () => null, write: () => {} },
      copies: async () => [],
    } as unknown as TransferIpcHost['run'],
    restore: vi.fn(async () => ({ ok: true as const })),
    broadcast,
  }
  registerTransferIpc(host)
  return { queued, broadcast }
}

describe('registerTransferIpc', () => {
  beforeEach(() => {
    vi.mocked(ipcMain.handle).mockClear()
    reads.plan.mockReset()
  })

  // The renderer only ever sends what the DJ picked: a plan it held may be stale, since the
  // libraries can change while the modal is open.
  it('start re-plans in main', async () => {
    const { queued } = setup()
    reads.plan.mockResolvedValueOnce(planOf('old')).mockResolvedValueOnce(planOf('now'))
    await handlerFor('transfer:plan')({}, REQ)
    await expect(handlerFor('transfer:start')({}, REQ)).resolves.toEqual({ ok: true })
    expect(reads.plan).toHaveBeenCalledTimes(2)
    expect(reads.plan).toHaveBeenLastCalledWith(REQ, expect.anything())
    expect(queued).toMatchObject([{ kind: 'cues', contentId: 'now' }])
  })

  it('a second start while one runs is refused as busy', async () => {
    const { queued } = setup()
    reads.plan.mockResolvedValue(planOf('a1'))
    await expect(handlerFor('transfer:start')({}, REQ)).resolves.toEqual({ ok: true })
    await expect(handlerFor('transfer:start')({}, REQ)).resolves.toEqual({
      ok: false,
      reason: 'busy',
    })
    expect(queued).toHaveLength(1)
  })

  // Reading a whole collection takes seconds, wasted on a start that is refused anyway.
  it('refuses a second start before reading the libraries again', async () => {
    setup()
    reads.plan.mockResolvedValue(planOf('a1'))
    await handlerFor('transfer:start')({}, REQ)
    await expect(handlerFor('transfer:start')({}, REQ)).resolves.toEqual({
      ok: false,
      reason: 'busy',
    })
    expect(reads.plan).toHaveBeenCalledTimes(1)
  })

  it('events reach the renderer', async () => {
    const { broadcast } = setup()
    reads.plan.mockResolvedValue(planOf('a1'))
    await handlerFor('transfer:start')({}, REQ)
    expect(broadcast).toHaveBeenCalledWith('transfer:event', {
      phase: 'waiting',
      to: 'rekordbox',
      from: REQ.from,
      tracks: 1,
      copied: false,
    })
  })

  // Two clicks on Llevar must not read both libraries twice before one of them is refused.
  it('refuses a start that comes while another is still reading', async () => {
    setup()
    let answer = (_plan: TransferPlan) => {}
    reads.plan.mockReturnValueOnce(
      new Promise<TransferPlan>((resolve) => {
        answer = resolve
      }),
    )
    const first = handlerFor('transfer:start')({}, REQ)
    await expect(handlerFor('transfer:start')({}, REQ)).resolves.toEqual({
      ok: false,
      reason: 'busy',
    })
    expect(reads.plan).toHaveBeenCalledTimes(1)
    answer(planOf('a1'))
    await expect(first).resolves.toEqual({ ok: true })
  })

  it('lets a start through once one that could not read has answered', async () => {
    setup()
    reads.plan.mockRejectedValueOnce(new Error('destination-unreadable'))
    await handlerFor('transfer:start')({}, REQ)
    reads.plan.mockResolvedValueOnce(planOf('a1'))
    await expect(handlerFor('transfer:start')({}, REQ)).resolves.toEqual({ ok: true })
  })

  it('answers what the libraries could not tell as an error, not a plan', async () => {
    setup()
    reads.plan.mockRejectedValue(new Error('unmeasured-clock'))
    await expect(handlerFor('transfer:plan')({}, REQ)).resolves.toEqual({
      error: 'unmeasured-clock',
    })
    await expect(handlerFor('transfer:start')({}, REQ)).resolves.toEqual({
      ok: false,
      reason: 'unmeasured-clock',
    })
  })

  it('undo of a transfer not written yet answers that it was cancelled', async () => {
    setup()
    reads.plan.mockResolvedValue(planOf('a1'))
    await handlerFor('transfer:start')({}, REQ)
    await expect(handlerFor('transfer:undo')({ sender: {} })).resolves.toEqual({
      ok: true,
      cancelled: true,
    })
  })
})
