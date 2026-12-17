import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DJ_CUE_QUEUE_APPLIED } from '../shared/djApi'
import type { LibraryRepointResult } from './libraryRepointFlush'
import { createProgramQueue, type ProgramQueueDeps, type ProgramQueueSpec } from './programQueue'
import type { RekordboxRepoint } from './rekordboxBatch'
import type { QueueApply, QueueDeps } from './rekordboxQueue'
import { appliedNotice } from './rekordboxQueueIpc'
import type { CuesOp } from './rekordboxQueueOps'

vi.mock('electron-log/main', () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))

const REPOINT: RekordboxRepoint = { from: '/m/a.mp3', to: '/m/a.wav' }

function spySerial() {
  const calls = vi.fn()
  const serial: ProgramQueueDeps['serial'] = (task) => {
    calls()
    return task()
  }
  return { serial, calls }
}

function setup(over: Partial<ProgramQueueSpec<RekordboxRepoint>> = {}) {
  const running = { now: true }
  const collection = { path: '/engine/Database2' }
  const order: string[] = []
  const repoint = vi.fn<QueueDeps['repoint']>(async (_c, list) => {
    order.push('repoint')
    return list.map((): LibraryRepointResult => ({ written: true }))
  })
  const serial = spySerial()
  const deps = {
    broadcast: vi.fn<ProgramQueueDeps['broadcast']>(),
    settled: vi.fn<ProgramQueueDeps['settled']>(),
    discarded: vi.fn<NonNullable<ProgramQueueDeps['discarded']>>(),
    dropped: vi.fn<NonNullable<ProgramQueueDeps['dropped']>>(),
    moments: {
      begin: vi.fn<ProgramQueueDeps['moments']['begin']>(() => {
        order.push('begin')
      }),
    },
    serial: serial.serial,
    processes: {
      rekordbox: { isRunning: async () => false },
      traktor: { isRunning: async () => false },
      engine: { isRunning: vi.fn(async () => running.now) },
      serato: { isRunning: vi.fn(async () => running.now) },
      virtualdj: { isRunning: async () => false },
    } satisfies ProgramQueueDeps['processes'],
  }
  const spec: ProgramQueueSpec<RekordboxRepoint> = {
    program: 'engine',
    queue: {
      store: { read: () => null, write: () => {}, setAside: () => {} },
      collection: () => collection.path,
      applyBatch: async () => ({ ok: true, wrote: true, outcomes: [] }),
      repoint,
      nodeStamps: async () => ({}),
      onChange: () => {},
    },
    ...over,
  }
  const pq = createProgramQueue(spec, deps)
  return { pq, deps, serialCalls: serial.calls, running, collection, repoint, order }
}

const appliedBroadcasts = (broadcast: ReturnType<typeof setup>['deps']['broadcast']) =>
  broadcast.mock.calls.filter(([channel]) => channel === DJ_CUE_QUEUE_APPLIED)

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('createProgramQueue', () => {
  it('watches again when a quiet apply finds the program open, so what waits lands once it closes', async () => {
    const { pq, deps, running } = setup()
    pq.queue.enqueue([], [REPOINT])
    pq.applyQuietly()
    await vi.advanceTimersByTimeAsync(0)
    expect(deps.settled).toHaveBeenCalledWith('engine', { status: 'refused', reason: 'cancelled' })
    expect(appliedBroadcasts(deps.broadcast)).toEqual([])
    running.now = false
    await vi.advanceTimersByTimeAsync(5000)
    expect(pq.queue.isEmpty()).toBe(true)
    expect(appliedBroadcasts(deps.broadcast)).toHaveLength(1)
    pq.watch.stop()
  })

  it('tells which ops a discard dropped, so the new tracks waiting on them are forgotten', () => {
    const { pq, deps } = setup()
    const op: CuesOp = {
      id: 'op-1',
      kind: 'cues',
      contentId: 'engine:1',
      path: '/m/a.mp3',
      label: 'a',
      fingerprint: 'f',
    }
    pq.queue.enqueue([op])
    pq.queue.discard()
    expect(deps.discarded).toHaveBeenCalledWith('engine', [op])
  })

  // A transfer waits on its ops: one the DJ takes out by hand would otherwise never be heard of.
  it('tells which op the DJ took out of the queue, and nothing for an op it does not hold', () => {
    const { pq, deps } = setup()
    const op: CuesOp = {
      id: 'op-1',
      kind: 'cues',
      contentId: 'engine:1',
      path: '/m/a.mp3',
      label: 'a',
      fingerprint: 'f',
    }
    pq.queue.enqueue([op])
    pq.queue.drop('other')
    expect(deps.dropped).not.toHaveBeenCalled()
    pq.queue.drop('op-1')
    expect(deps.dropped).toHaveBeenCalledWith('engine', op)
    expect(pq.queue.isEmpty()).toBe(true)
  })

  it('does not watch after a quiet apply that wrote, because polling costs a process listing every 5 s', async () => {
    const { pq, deps, running } = setup()
    running.now = false
    pq.queue.enqueue([], [REPOINT])
    pq.applyQuietly()
    await vi.advanceTimersByTimeAsync(0)
    expect(pq.queue.isEmpty()).toBe(true)
    const checks = deps.processes.engine.isRunning.mock.calls.length
    await vi.advanceTimersByTimeAsync(20000)
    expect(deps.processes.engine.isRunning.mock.calls.length).toBe(checks)
  })

  // The USB export reads the collection right after it: it has to know the write is done.
  it('lets a caller wait for a quiet apply to write what was held', async () => {
    const { pq, deps, running } = setup()
    running.now = false
    pq.queue.enqueue([], [REPOINT])
    const done = pq.applyNow()
    await vi.advanceTimersByTimeAsync(0)
    await done
    expect(pq.queue.isEmpty()).toBe(true)
    expect(appliedBroadcasts(deps.broadcast)).toHaveLength(1)
  })

  // The USB export applies this way. Without its own moment the write reuses one whose copy
  // was taken long before, and the collection has no dated copy from just before it.
  it("opens the program's copy moment inside the serial before an apply it waits for writes", async () => {
    const { pq, deps, running, order } = setup()
    running.now = false
    const later: ProgramQueueDeps['serial'] = (task) => {
      order.push('serial')
      return task()
    }
    await pq.applyNow(later)
    expect(deps.moments.begin).not.toHaveBeenCalled()
    pq.queue.enqueue([], [REPOINT])
    await pq.applyNow(later)
    expect(deps.moments.begin).toHaveBeenCalledWith('queue', ['engine'])
    expect(order).toEqual(['serial', 'serial', 'begin', 'repoint'])
  })

  // A transfer writes in several applies; each opening its own moment would leave Deshacer
  // only the copy from before the last pass.
  it('keeps the moment a caller opened while it holds the queue, and opens its own again once released', async () => {
    const { pq, deps, running } = setup()
    running.now = false
    pq.hold(true)
    pq.queue.enqueue([], [REPOINT])
    await pq.applyNow()
    expect(deps.moments.begin).not.toHaveBeenCalled()
    pq.hold(false)
    pq.queue.enqueue([], [REPOINT])
    await pq.applyNow()
    expect(deps.moments.begin).toHaveBeenCalledWith('queue', ['engine'])
  })

  it('runs a quiet apply through the serial it is given, so a run flush can hold it behind its own writes', async () => {
    const { pq, serialCalls, running } = setup()
    running.now = false
    pq.queue.enqueue([], [REPOINT])
    const later = spySerial()
    pq.applyQuietly(later.serial)
    await vi.advanceTimersByTimeAsync(0)
    expect(later.calls).toHaveBeenCalledTimes(1)
    expect(serialCalls).not.toHaveBeenCalled()
  })

  it('only watches when the collection is not there, since there is nothing to write to yet', async () => {
    const { pq, deps, serialCalls, repoint, collection } = setup()
    collection.path = ''
    pq.queue.enqueue([], [REPOINT])
    pq.applyQuietly()
    await vi.advanceTimersByTimeAsync(0)
    expect(serialCalls).not.toHaveBeenCalled()
    expect(repoint).not.toHaveBeenCalled()
    expect(deps.processes.engine.isRunning).not.toHaveBeenCalled()
    collection.path = '/engine/Database2'
    await vi.advanceTimersByTimeAsync(5000)
    expect(deps.processes.engine.isRunning).toHaveBeenCalled()
    pq.watch.stop()
  })

  // The USB export reads master.db right after: a write that did not happen must stop it,
  // not pass as done.
  it('tells the caller what the apply did, including a refusal and a throw', async () => {
    const { pq, running, repoint } = setup()
    pq.queue.enqueue([], [REPOINT])
    const refused = pq.applyNow()
    await vi.advanceTimersByTimeAsync(0)
    expect(await refused).toEqual({ status: 'refused', reason: 'cancelled' })
    pq.watch.stop()
    running.now = false
    repoint.mockRejectedValueOnce(new Error('disk gone'))
    const threw = pq.applyNow()
    await vi.advanceTimersByTimeAsync(0)
    expect(await threw).toBe('threw')
    const applied = pq.applyNow()
    await vi.advanceTimersByTimeAsync(0)
    expect(await applied).toMatchObject({ status: 'applied' })
    const empty = pq.applyNow()
    await vi.advanceTimersByTimeAsync(0)
    expect(await empty).toEqual({ status: 'empty' })
  })

  it('says nothing was written when the collection is not there, unless nothing waits', async () => {
    const { pq, collection } = setup()
    collection.path = ''
    expect(await pq.applyNow()).toEqual({ status: 'empty' })
    pq.queue.enqueue([], [REPOINT])
    expect(await pq.applyNow()).toEqual({ status: 'refused', reason: 'unreadable' })
    pq.watch.stop()
  })

  it('marks the apply as thrown when writing throws, so the held tracks read as failed and not pending', async () => {
    const { pq, deps, running, repoint } = setup()
    running.now = false
    repoint.mockRejectedValueOnce(new Error('disk gone'))
    pq.queue.enqueue([], [REPOINT])
    pq.applyQuietly()
    await vi.advanceTimersByTimeAsync(0)
    expect(deps.settled).toHaveBeenCalledWith('engine', 'threw')
    expect(deps.settled).toHaveBeenCalledTimes(1)
  })

  // A cue save only starts its apply. Read right after it, a save the program is about to
  // refuse still sits in the queue and passes for one waiting for the program to close.
  it('lets a caller wait for the quiet apply going on, without starting another', async () => {
    const { pq, running, repoint } = setup()
    running.now = false
    let written = (): void => {}
    repoint.mockImplementationOnce(
      (_c, list) =>
        new Promise((resolve) => {
          written = () => resolve(list.map(() => ({ written: true })))
        }),
    )
    pq.queue.enqueue([], [REPOINT])
    pq.applyQuietly()
    let settled = false
    void pq.settle().then(() => {
      settled = true
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toBe(false)
    written()
    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toBe(true)
    expect(repoint).toHaveBeenCalledTimes(1)
  })

  // The program closes while a save waits: the watcher writes it, with nobody having asked.
  // A cue save checked meanwhile read the track before that write ended, and a save about to
  // be refused passed for one the program had taken.
  it('lets a caller wait for the apply the watcher started when the program closed', async () => {
    const { pq, running, repoint } = setup()
    pq.queue.enqueue([], [REPOINT])
    pq.watch.poke()
    await vi.advanceTimersByTimeAsync(0)
    running.now = false
    let written = (): void => {}
    repoint.mockImplementationOnce(
      (_c, list) =>
        new Promise((resolve) => {
          written = () => resolve(list.map(() => ({ written: true })))
        }),
    )
    await vi.advanceTimersByTimeAsync(5000)
    expect(repoint).toHaveBeenCalledTimes(1)
    let settled = false
    void pq.settle().then(() => {
      settled = true
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toBe(false)
    written()
    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toBe(true)
    pq.watch.stop()
  })

  it('settles after an apply that threw too, and at once when none is going on', async () => {
    const { pq, running, repoint } = setup()
    await expect(pq.settle()).resolves.toBeUndefined()
    running.now = false
    repoint.mockRejectedValueOnce(new Error('disk gone'))
    pq.queue.enqueue([], [REPOINT])
    pq.applyQuietly()
    const settling = pq.settle()
    await vi.advanceTimersByTimeAsync(0)
    await expect(settling).resolves.toBeUndefined()
  })

  it("announces on the shared channel under the program's name and settles the program's checks with the result", () => {
    const { pq, deps } = setup()
    const result = { status: 'refused', reason: 'write-failed' } as const
    pq.announceApplied(result)
    expect(deps.broadcast).toHaveBeenCalledWith(DJ_CUE_QUEUE_APPLIED, {
      program: 'engine',
      value: { refused: 'write-failed' },
    })
    expect(deps.settled).toHaveBeenCalledWith('engine', result)
  })

  // A big rekordbox batch goes in several writes: what the earlier ones put in is told as a
  // batch of its own would be, before the refusal of the one that failed.
  it('announces what the earlier writes of a failed batch put in, then the refusal', () => {
    const { pq, deps } = setup()
    const applied: Extract<QueueApply, { status: 'applied' }> = {
      status: 'applied',
      tracks: 1,
      changes: 0,
      notices: [],
      written: [{ path: '/m/a.wav', wanted: [] }],
      outcomes: [{ id: 'a', applied: true, notices: [] }],
    }
    const result: QueueApply = { status: 'refused', reason: 'write-failed', applied }
    pq.announceApplied(result)
    expect(appliedBroadcasts(deps.broadcast).map(([, payload]) => payload)).toEqual([
      { program: 'engine', value: appliedNotice(applied) },
      { program: 'engine', value: { refused: 'write-failed' } },
    ])
    expect(deps.settled).toHaveBeenCalledWith('engine', result)
  })

  it('announces nothing for a queue still waiting, yet settles it so the checks show it pending', () => {
    const { pq, deps } = setup()
    const result = { status: 'refused', reason: 'cancelled' } as const
    pq.announceApplied(result)
    expect(deps.broadcast).not.toHaveBeenCalled()
    expect(deps.settled).toHaveBeenCalledWith('engine', result)
  })

  it("opens the program's copy moment before the watch writes, so the backup is taken first", async () => {
    const { pq, deps, serialCalls, running, order } = setup()
    pq.queue.enqueue([], [REPOINT])
    pq.watch.poke()
    await vi.advanceTimersByTimeAsync(0)
    expect(deps.moments.begin).not.toHaveBeenCalled()
    running.now = false
    await vi.advanceTimersByTimeAsync(5000)
    expect(deps.moments.begin).toHaveBeenCalledWith('queue', ['engine'])
    expect(order).toEqual(['begin', 'repoint'])
    expect(serialCalls).toHaveBeenCalledTimes(1)
    expect(appliedBroadcasts(deps.broadcast)).toHaveLength(1)
    pq.watch.stop()
  })

  it('keeps watching an empty queue when the spec says to, as rekordbox does to complete cues on close', async () => {
    const onClosed = vi.fn()
    const { pq, running } = setup({ alwaysWatch: () => true, onClosed })
    pq.watch.poke()
    await vi.advanceTimersByTimeAsync(0)
    running.now = false
    await vi.advanceTimersByTimeAsync(5000)
    expect(onClosed).toHaveBeenCalledTimes(1)
    pq.watch.stop()
  })

  it('tells the spec every tick rekordbox stays closed after its close, so a settle that failed is tried again', async () => {
    const onStillClosed = vi.fn()
    const { pq, running } = setup({ alwaysWatch: () => true, onClosed: vi.fn(), onStillClosed })
    pq.watch.poke()
    await vi.advanceTimersByTimeAsync(0)
    running.now = false
    await vi.advanceTimersByTimeAsync(5000)
    expect(onStillClosed).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(5000)
    expect(onStillClosed).toHaveBeenCalledTimes(1)
    pq.watch.stop()
  })

  it('files everything under the program its spec names, so one queue never answers for another', async () => {
    const { pq, deps } = setup({ program: 'traktor' })
    expect(pq.program).toBe('traktor')
    pq.queue.enqueue([], [REPOINT])
    pq.watch.poke()
    await vi.advanceTimersByTimeAsync(0)
    expect(deps.moments.begin).toHaveBeenCalledWith('queue', ['traktor'])
    expect(deps.broadcast).toHaveBeenCalledWith(DJ_CUE_QUEUE_APPLIED, {
      program: 'traktor',
      value: expect.anything(),
    })
    expect(deps.settled).toHaveBeenCalledWith(
      'traktor',
      expect.objectContaining({ status: 'applied' }),
    )
    pq.queue.enqueue([], [REPOINT])
    pq.applyQuietly()
    await vi.advanceTimersByTimeAsync(0)
    expect(pq.queue.isEmpty()).toBe(true)
    expect(deps.settled).toHaveBeenCalledTimes(2)
    expect(deps.settled.mock.calls.map(([program]) => program)).toEqual(['traktor', 'traktor'])
    expect(deps.processes.engine.isRunning).not.toHaveBeenCalled()
    pq.watch.stop()
  })

  it('does not watch an empty queue without that, so idle programs are never polled', async () => {
    const { pq, deps } = setup()
    pq.watch.poke()
    await vi.advanceTimersByTimeAsync(10000)
    expect(deps.processes.engine.isRunning).not.toHaveBeenCalled()
  })

  // The check waits for the Serato queue to move a replacement, so it hears how each apply went.
  it('writes Serato saves only once Serato is closed, without asking it to quit, and tells the checks', async () => {
    const applyBatch = vi.fn<QueueDeps['applyBatch']>(async (_c, ops, ensureClosed) => {
      if (!(await ensureClosed())) return { ok: false, reason: 'cancelled' }
      return {
        ok: true,
        wrote: true,
        outcomes: ops.map((o) => ({ id: o.id, applied: true, notices: [] })),
      }
    })
    const { pq, deps, running } = setup({
      program: 'serato',
      queue: {
        store: { read: () => null, write: () => {}, setAside: () => {} },
        collection: () => '/Users/dj/Music/_Serato_',
        applyBatch,
        repoint: async () => [],
        nodeStamps: async () => ({}),
        onChange: () => {},
        addsTracks: false,
      },
    })
    const save: CuesOp = {
      id: 'c1',
      kind: 'cues',
      contentId: 'serato:/m/a.wav',
      path: '/m/a.wav',
      label: 'a',
      wanted: [],
      fingerprint: 'F',
    }
    pq.queue.enqueue([save])
    pq.applyQuietly()
    await vi.advanceTimersByTimeAsync(0)
    expect(pq.queue.isEmpty()).toBe(false)
    expect(deps.processes.serato.isRunning).toHaveBeenCalled()
    running.now = false
    await vi.advanceTimersByTimeAsync(5000)
    expect(pq.queue.isEmpty()).toBe(true)
    expect(deps.broadcast).toHaveBeenCalledWith(DJ_CUE_QUEUE_APPLIED, {
      program: 'serato',
      value: expect.objectContaining({ tracks: 1 }),
    })
    expect(deps.settled).toHaveBeenLastCalledWith(
      'serato',
      expect.objectContaining({ status: 'applied' }),
    )
    expect(deps.processes.engine.isRunning).not.toHaveBeenCalled()
    pq.watch.stop()
  })

  it('opens a Serato copy before its queue writes, so Copias holds the crates as they were', async () => {
    const { pq, deps, running } = setup({
      program: 'serato',
      queue: {
        store: { read: () => null, write: () => {}, setAside: () => {} },
        collection: () => '/Users/dj/Music/_Serato_',
        applyBatch: async () => ({ ok: true, wrote: true, outcomes: [] }),
        repoint: async () => [],
        nodeStamps: async () => ({}),
        onChange: () => {},
        addsTracks: false,
      },
    })
    running.now = false
    await pq.applyNow()
    expect(deps.moments.begin).not.toHaveBeenCalled()
    pq.queue.enqueue([], [REPOINT])
    await pq.applyNow()
    expect(deps.moments.begin).toHaveBeenCalledWith('queue', ['serato'])
  })
})

// The DJ's hand-saved grid is taken as reviewed where the program's write is reported. Every
// program's queue reports it there, whether it writes at once or once the program closes.
describe('the grids the DJ saved by hand, as a write reports them', () => {
  const marked = (contentId: string): CuesOp => ({
    id: `op-${contentId}`,
    kind: 'cues',
    contentId,
    path: '/m/a.wav',
    label: 'a',
    fingerprint: 'f',
    grid: { bpm: 128, anchorMs: 5.3 },
    handGridIn: '/c',
  })
  const queueOf = (program: 'engine' | 'rekordbox', running: { now: boolean }) => {
    const settled = vi.fn<ProgramQueueDeps['settled']>()
    const isRunning = async () => running.now
    const pq = createProgramQueue(
      {
        program,
        queue: {
          store: { read: () => null, write: () => {}, setAside: () => {} },
          collection: () => '/c',
          applyBatch: async (_c, ops, ensureClosed) =>
            (await ensureClosed())
              ? {
                  ok: true,
                  wrote: true,
                  outcomes: ops.map((o) => ({ id: o.id, applied: true, notices: [] })),
                }
              : { ok: false, reason: 'rekordbox-running' },
          repoint: async () => [],
          nodeStamps: async () => ({}),
          onChange: () => {},
        },
      },
      {
        broadcast: vi.fn(),
        settled,
        moments: { begin: vi.fn() },
        serial: (task) => task(),
        processes: {
          rekordbox: { isRunning },
          traktor: { isRunning },
          engine: { isRunning },
          serato: { isRunning },
          virtualdj: { isRunning },
        },
      },
    )
    return { pq, settled }
  }
  const handGridsOf = (settled: ReturnType<typeof queueOf>['settled']) =>
    settled.mock.calls.flatMap(([, result]) =>
      result !== 'threw' && result.status === 'applied' ? (result.handGrids ?? []) : [],
    )

  it('reports the grid Engine DJ wrote at once', async () => {
    const { pq, settled } = queueOf('engine', { now: false })
    pq.queue.enqueue([marked('engine:1')])
    await pq.applyNow()
    expect(handGridsOf(settled)).toEqual([
      { ref: { collection: '/c', contentId: 'engine:1' }, grid: { bpm: 128, anchorMs: 5.3 } },
    ])
  })

  it('reports the grid the watcher wrote once rekordbox closed', async () => {
    const running = { now: true }
    const { pq, settled } = queueOf('rekordbox', running)
    pq.queue.enqueue([marked('103')])
    pq.applyQuietly()
    await vi.advanceTimersByTimeAsync(0)
    expect(handGridsOf(settled)).toEqual([])
    running.now = false
    await vi.advanceTimersByTimeAsync(5000)
    expect(handGridsOf(settled)).toEqual([
      { ref: { collection: '/c', contentId: '103' }, grid: { bpm: 128, anchorMs: 5.3 } },
    ])
    pq.watch.stop()
  })
})
