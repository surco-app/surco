import log from 'electron-log/main'
import { describe, expect, it, vi } from 'vitest'
import { type EditableGrid, gridBeats, gridFingerprint } from '../shared/gridEdit'
import type { GridRef } from '../shared/gridReview'
import type { RekordboxQueueState } from '../shared/types'
import { createHandGridReview } from './handGridReview'
import type { LibraryRepointResult } from './libraryRepointFlush'
import { createRekordboxQueue, type QueueDeps, type QueueStore } from './rekordboxQueue'
import type { CuesOp } from './rekordboxQueueOps'

vi.mock('electron-log/main', () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))

const DURATION_MS = 300000
const COLLECTION = '/c/master.db'
const REF: GridRef = { collection: COLLECTION, contentId: '103' }
const HELD: EditableGrid = { bpm: 128, anchorMs: 40 }
const MOVED: EditableGrid = { bpm: 128, anchorMs: 5.3 }
const MOVED_AGAIN: EditableGrid = { bpm: 128, anchorMs: 12 }

// rekordbox keeps each beat as a whole millisecond, rounded down.
const stored = (grid: EditableGrid) =>
  gridBeats(grid, DURATION_MS).map((b) => ({ ms: Math.floor(b.ms), beat: b.beat }))

function memoryStore(): QueueStore {
  const store = {
    text: null as string | null,
    read: () => store.text,
    write: (text: string) => {
      store.text = text
    },
    setAside: () => {
      store.text = null
    },
  }
  return store
}

// A program that refuses every write while it runs and, closed, takes each cues op's grid.
function program() {
  const state = {
    running: false,
    grids: { '103': stored(HELD) } as Record<string, ReturnType<typeof stored>>,
  }
  const applyBatch = vi.fn<QueueDeps['applyBatch']>(async (_c, ops, ensureClosed) => {
    if (state.running || !(await ensureClosed())) return { ok: false, reason: 'rekordbox-running' }
    for (const op of ops)
      if (op.kind === 'cues' && op.grid) state.grids[op.contentId] = stored(op.grid)
    return {
      ok: true,
      wrote: true,
      outcomes: ops.map((o) => ({ id: o.id, applied: true, notices: [] })),
    }
  })
  const deps = (store: QueueStore): QueueDeps => ({
    store,
    collection: () => COLLECTION,
    applyBatch,
    repoint: async (_c, list) => list.map((): LibraryRepointResult => ({ written: true })),
    nodeStamps: async () => ({}),
    onChange: vi.fn<(s: RekordboxQueueState) => void>(),
  })
  const accept = vi.fn<(ref: GridRef, fingerprint: string) => boolean>(() => true)
  const changed = vi.fn()
  const review = createHandGridReview({
    read: async (contentId) => {
      const grid = state.grids[contentId]
      return grid ? { grid, gridFingerprint: gridFingerprint(grid) } : null
    },
    accept,
    changed,
  })
  return { state, deps, accept, changed, review, applyBatch }
}

let opId = 0
const save = (grid: EditableGrid, hand: boolean): CuesOp => ({
  id: `op${++opId}`,
  kind: 'cues',
  contentId: '103',
  path: '/m/g.wav',
  label: 'Gowan',
  wanted: [],
  fingerprint: 'f',
  grid,
  ...(hand ? { handGridIn: COLLECTION } : {}),
})
const closed = async () => true

describe('a grid the DJ saved himself, taken as reviewed when the program writes it', () => {
  // The DJ works with rekordbox open: his save waits in the queue, and nothing read at the
  // moment he saved holds his grid yet.
  it('takes it once rekordbox closes and the queue writes it, with the grid read after', async () => {
    const p = program()
    const q = createRekordboxQueue(p.deps(memoryStore()))
    p.state.running = true
    q.enqueue([save(MOVED, true)])
    await p.review(await q.apply(closed))
    expect(p.accept).not.toHaveBeenCalled()
    p.state.running = false
    await p.review(await q.apply(closed))
    expect(p.accept).toHaveBeenCalledTimes(1)
    expect(p.accept).toHaveBeenCalledWith(REF, gridFingerprint(stored(MOVED)))
    expect(p.changed).toHaveBeenCalledTimes(1)
  })

  // Auto's own save of the track replaces his in the queue: what gets written is Surco's grid,
  // which nobody looked at.
  it('takes nothing when Auto saved the track over his save before it was written', async () => {
    const p = program()
    const q = createRekordboxQueue(p.deps(memoryStore()))
    q.enqueue([save(MOVED, true)])
    q.enqueue([save(MOVED_AGAIN, false)])
    await p.review(await q.apply(closed))
    expect(p.state.grids['103']).toEqual(stored(MOVED_AGAIN))
    expect(p.accept).not.toHaveBeenCalled()
  })

  it('takes his last save when he saved the track twice before it was written', async () => {
    const p = program()
    const q = createRekordboxQueue(p.deps(memoryStore()))
    q.enqueue([save(MOVED, true)])
    q.enqueue([save(MOVED_AGAIN, true)])
    await p.review(await q.apply(closed))
    expect(p.accept).toHaveBeenCalledTimes(1)
    expect(p.accept).toHaveBeenCalledWith(REF, gridFingerprint(stored(MOVED_AGAIN)))
  })

  // His later save of cues alone carries the grid he queued, now with no mark of its own:
  // replacing his save in the queue, it must not take his review away with it.
  it('takes it when a save of his cues alone replaced his queued save of the grid', async () => {
    const p = program()
    const q = createRekordboxQueue(p.deps(memoryStore()))
    q.enqueue([save(MOVED, true)])
    q.enqueue([save(MOVED, false)])
    await p.review(await q.apply(closed))
    expect(p.accept).toHaveBeenCalledWith(REF, gridFingerprint(stored(MOVED)))
  })

  // Undone while a write that already holds it was in flight: he took the save back, and
  // what the program ends up with is not his answer.
  it('takes nothing when he took the save back while the program was writing it', async () => {
    const p = program()
    const q = createRekordboxQueue(p.deps(memoryStore()))
    const mine = save(MOVED, true)
    q.enqueue([mine])
    const write = p.applyBatch.getMockImplementation()
    p.applyBatch.mockImplementationOnce(async (...args) => {
      q.drop(mine.id)
      return write ? write(...args) : { ok: false, reason: 'write-failed' }
    })
    await p.review(await q.apply(closed))
    expect(p.state.grids['103']).toEqual(stored(MOVED))
    expect(p.accept).not.toHaveBeenCalled()
  })

  it('takes nothing when the queue was discarded before it wrote', async () => {
    const p = program()
    const q = createRekordboxQueue(p.deps(memoryStore()))
    q.enqueue([save(MOVED, true)])
    q.discard()
    await p.review(await q.apply(closed))
    expect(p.accept).not.toHaveBeenCalled()
  })

  it('takes nothing when the program did not take the save', async () => {
    const p = program()
    p.applyBatch.mockImplementation(async (_c, ops) => ({
      ok: true,
      wrote: false,
      outcomes: ops.map((o) => ({ id: o.id, applied: false, notices: [] })),
    }))
    const q = createRekordboxQueue(p.deps(memoryStore()))
    q.enqueue([save(MOVED, true)])
    await p.review(await q.apply(closed))
    expect(p.accept).not.toHaveBeenCalled()
  })

  // What waits for rekordbox to close outlives Surco, and so does what the DJ meant by it.
  it('takes it when the save was still queued at a restart and is written after', async () => {
    const p = program()
    const store = memoryStore()
    createRekordboxQueue(p.deps(store)).enqueue([save(MOVED, true)])
    const again = createRekordboxQueue(p.deps(store))
    await p.review(await again.apply(closed))
    expect(p.accept).toHaveBeenCalledWith(REF, gridFingerprint(stored(MOVED)))
  })

  it('takes it once when the program writes it at once', async () => {
    const p = program()
    const q = createRekordboxQueue(p.deps(memoryStore()))
    q.enqueue([save(MOVED, true)])
    await p.review(await q.apply(closed))
    await p.review(await q.apply(closed))
    expect(p.accept).toHaveBeenCalledTimes(1)
  })

  // The program can change the grid between the write and the read, by an analysis of its own:
  // that grid is not the one he saved.
  it('takes nothing when the track reads another grid after the write', async () => {
    const p = program()
    p.applyBatch.mockImplementation(async (_c, ops) => ({
      ok: true,
      wrote: true,
      outcomes: ops.map((o) => ({ id: o.id, applied: true, notices: [] })),
    }))
    const q = createRekordboxQueue(p.deps(memoryStore()))
    q.enqueue([save(MOVED, true)])
    await p.review(await q.apply(closed))
    expect(p.accept).not.toHaveBeenCalled()
  })

  it('says so in the log when the track cannot be read after the write', async () => {
    const review = createHandGridReview({
      read: async () => {
        throw new Error('locked')
      },
      accept: vi.fn(() => true),
      changed: vi.fn(),
    })
    vi.mocked(log.warn).mockClear()
    await review({
      status: 'applied',
      tracks: 1,
      changes: 0,
      notices: [],
      written: [],
      outcomes: [],
      handGrids: [{ ref: REF, grid: MOVED }],
    })
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('locked'))
  })
})
