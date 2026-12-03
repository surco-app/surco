import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DropInput, DropProposal, DropTaste } from '../shared/autoCue'
import { MIX_IN, normalizeCueFlows } from '../shared/cueFlows'
import type { DjProgram } from '../shared/djProgram'
import type { RekordboxQueueState, TrackCues } from '../shared/types'
import type { AutoMarkDeps } from './autoMarkNew'
import { createAutoMarkPending } from './autoMarkPending'
import { createAutoMarker } from './autoMarkWiring'
import type { CueSource } from './cueSource'
import type { QueueApply, QueueStore } from './rekordboxQueue'
import type { QueueOp } from './rekordboxQueueOps'

const dropProposals = vi.hoisted(() =>
  vi.fn<(input: DropInput, taste: DropTaste | null) => DropProposal[]>(),
)
vi.mock('../shared/autoCue', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../shared/autoCue')>()
  return { ...actual, autoCue: { ...actual.autoCue, dropProposals } }
})

function memoryStore(): QueueStore {
  let text: string | null = null
  return {
    read: () => text,
    write: (t) => {
      text = t
    },
    setAside: () => {
      text = null
    },
  }
}

const GRID = Array.from({ length: 800 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 }))
const WORDS = new Uint16Array(3000)
const EMPTY: RekordboxQueueState = { tracks: 0, changes: 0, items: [] }
const PATH = '/music/Artist - Song.aiff'

const read: TrackCues = {
  contentId: '101',
  analysed: true,
  grid: GRID,
  strong: [],
  phrases: [],
  cues: [],
  wave: null,
  durationMs: 400_000,
  fingerprint: 'fp-1',
  gridFingerprint: 'g-1',
}

function setup(
  over: { enabled?: boolean; tracksOf?: AutoMarkDeps['tracksOf']; store?: QueueStore } = {},
) {
  const pending = createAutoMarkPending(over.store ?? memoryStore())
  const source = {
    trackCues: vi.fn(async () => read),
    waveDetail: vi.fn(async () => WORDS),
    dropInput: vi.fn(async () => ({ grid: GRID, phrases: [], words: WORDS })),
    surcoGrid: vi.fn(async () => null),
  } as unknown as CueSource
  const queued: QueueOp[] = []
  const queue = {
    enqueue: vi.fn((ops: QueueOp[]) => {
      queued.push(...ops)
    }),
    queuedOps: vi.fn(() => queued),
    cuesOp: vi.fn(() => undefined),
    state: vi.fn(() => EMPTY),
    busy: vi.fn(() => false),
    applyQuietly: vi.fn(),
  }
  const review = { markedFor: vi.fn() }
  const poke = vi.fn<(program: DjProgram) => void>()
  const listed = vi.fn()
  let ids = 0
  const tracksOf = vi.fn(
    over.tracksOf ??
      (async (paths: string[]) => ({
        found: new Map(paths.map((p) => [p, '101'])),
        ambiguous: new Set<string>(),
      })),
  )
  const marker = createAutoMarker({
    enabled: () => over.enabled ?? true,
    settings: () => ({
      activeCueFlow: MIX_IN.id,
      cueFlows: normalizeCueFlows(undefined),
      cueQuantize: 'bar',
      cueLettersByTime: false,
    }),
    pending,
    tracksOf,
    exists: async () => true,
    source: () => source,
    queue: () => queue,
    taste: () => null,
    unsaved: () => new Set(),
    provisional: { add: vi.fn() },
    newId: () => `op-${++ids}`,
    review,
    listed,
    poke,
    now: () => 7,
  })
  return { marker, pending, queue, review, listed, poke, tracksOf }
}

const applied = (over: Partial<Extract<QueueApply, { status: 'applied' }>> = {}): QueueApply => ({
  status: 'applied',
  tracks: 0,
  changes: 0,
  notices: [],
  written: [],
  outcomes: [],
  ...over,
})

beforeEach(() => {
  dropProposals.mockReset().mockReturnValue([{ ms: 64 * 2000, sure: true, quietBars: 8 }])
})

describe('createAutoMarker', () => {
  it('keeps every track a flush added waiting in its program and marks the programs that got one', async () => {
    const { marker, pending, poke, tracksOf } = setup()
    await marker.afterFlush({ rekordbox: [PATH], traktor: ['/music/b.mp3'], engine: [] })
    expect(pending.all()).toEqual([
      { path: PATH, program: 'rekordbox', addedAt: 7, opId: expect.any(String) },
      { path: '/music/b.mp3', program: 'traktor', addedAt: 7, opId: expect.any(String) },
    ])
    expect(tracksOf.mock.calls.map(([, program]) => program).sort()).toEqual([
      'rekordbox',
      'traktor',
    ])
    expect(poke.mock.calls.map(([program]) => program).sort()).toEqual(['rekordbox', 'traktor'])
  })

  it('keeps nothing from a flush while the setting is off, so no track is marked behind the DJ’s back', async () => {
    const { marker, pending, tracksOf } = setup({ enabled: false })
    await marker.afterFlush({ rekordbox: [PATH] })
    expect(pending.all()).toEqual([])
    expect(tracksOf).not.toHaveBeenCalled()
  })

  it('marks one program at a time, so a flush and a settle firing together queue a track once', async () => {
    let release: (tracks: Awaited<ReturnType<AutoMarkDeps['tracksOf']>>) => void = () => {}
    const first = new Promise<Awaited<ReturnType<AutoMarkDeps['tracksOf']>>>((resolve) => {
      release = resolve
    })
    const { marker, pending, queue, tracksOf } = setup({
      tracksOf: vi
        .fn<AutoMarkDeps['tracksOf']>()
        .mockImplementationOnce(() => first)
        .mockResolvedValue({ found: new Map([[PATH, '101']]), ambiguous: new Set() }),
    })
    pending.add([{ path: PATH, program: 'rekordbox', addedAt: 1 }])
    const one = marker.mark('rekordbox')
    const two = marker.mark('rekordbox')
    await Promise.resolve()
    expect(tracksOf).toHaveBeenCalledTimes(1)
    release({ found: new Map([[PATH, '101']]), ambiguous: new Set() })
    await Promise.all([one, two])
    expect(queue.enqueue).toHaveBeenCalledTimes(1)
  })

  it('never rejects into the queue or the flush that called it', async () => {
    const { marker, pending, queue } = setup()
    pending.add([{ path: PATH, program: 'engine', addedAt: 1 }])
    queue.state.mockImplementation(() => {
      throw new Error('boom')
    })
    await expect(marker.mark('engine')).resolves.toBeUndefined()
    queue.state.mockImplementation(() => EMPTY)
    await marker.mark('engine')
    expect(queue.enqueue).toHaveBeenCalledTimes(1)
  })

  it('lists an applied mark in To review once the queue settles', async () => {
    const { marker, pending, review } = setup()
    pending.add([{ path: PATH, program: 'serato', addedAt: 1 }])
    pending.queued(PATH, 'serato', 'op-9')
    await marker.settled(
      'serato',
      applied({ outcomes: [{ id: 'op-9', applied: true, notices: [] }] }),
    )
    expect(review.markedFor).toHaveBeenCalledWith(PATH, 'serato')
    expect(pending.all()).toEqual([])
  })

  it('tells the window To review changed once a mark is listed, since it keeps its list until told', async () => {
    const { marker, pending, listed } = setup()
    pending.add([{ path: PATH, program: 'serato', addedAt: 1 }])
    pending.queued(PATH, 'serato', 'op-9')
    await marker.settled(
      'serato',
      applied({ outcomes: [{ id: 'other', applied: true, notices: [] }] }),
    )
    expect(listed).not.toHaveBeenCalled()
    await marker.settled(
      'serato',
      applied({ outcomes: [{ id: 'op-9', applied: true, notices: [] }] }),
    )
    expect(listed).toHaveBeenCalledTimes(1)
  })

  it('marks a waiting track once its program’s queue has added it, since only then can it be found', async () => {
    const { marker, pending, queue } = setup()
    pending.add([{ path: PATH, program: 'rekordbox', addedAt: 1 }])
    await marker.settled('rekordbox', applied({ written: [{ path: PATH, wanted: [] }] }))
    expect(queue.enqueue).toHaveBeenCalledTimes(1)
  })

  it('reads no library after an apply that added none of the waiting tracks', async () => {
    const { marker, pending, tracksOf } = setup()
    pending.add([{ path: PATH, program: 'rekordbox', addedAt: 1 }])
    await marker.settled(
      'rekordbox',
      applied({ written: [{ path: '/music/other.mp3', wanted: [] }] }),
    )
    await marker.settled('rekordbox', 'threw')
    await marker.settled('rekordbox', { status: 'refused', reason: 'rekordbox-running' })
    expect(tracksOf).not.toHaveBeenCalled()
  })

  it('keeps watching a program while a track waits there, so its close can mark it', () => {
    const { marker, pending } = setup()
    pending.add([{ path: PATH, program: 'traktor', addedAt: 1 }])
    expect(marker.waiting('traktor')).toBe(true)
    expect(marker.waiting('engine')).toBe(false)
  })

  it('stops watching for a track once the setting was turned off, even on another Mac, but not for cues already queued', () => {
    const { marker, pending, queue } = setup({ enabled: false })
    queue.enqueue([
      {
        id: 'op-q',
        kind: 'cues',
        contentId: '7',
        path: '/music/q.mp3',
        label: 'q',
        fingerprint: 'f',
      },
    ])
    pending.add([
      { path: PATH, program: 'traktor', addedAt: 1 },
      { path: '/music/q.mp3', program: 'engine', addedAt: 1 },
    ])
    pending.queued('/music/q.mp3', 'engine', 'op-q')
    expect(marker.waiting('traktor')).toBe(false)
    expect(marker.waiting('engine')).toBe(true)
  })

  it('with the setting off, a mark whose cues were discarded leaves the list and stops the watch', () => {
    const { marker, pending } = setup({ enabled: false })
    pending.add([{ path: PATH, program: 'traktor', addedAt: 1 }])
    pending.queued(PATH, 'traktor', 'discarded')
    expect(marker.waiting('traktor')).toBe(false)
    expect(pending.all()).toEqual([])
  })

  it('discarding Surco’s queued cues forgets the track, since the DJ threw those marks away', async () => {
    const { marker, pending, queue } = setup()
    pending.add([
      { path: PATH, program: 'rekordbox', addedAt: 1 },
      { path: '/music/b.mp3', program: 'rekordbox', addedAt: 1 },
    ])
    pending.queued(PATH, 'rekordbox', 'op-q')
    pending.queued('/music/b.mp3', 'rekordbox', 'op-kept')
    queue.enqueue([
      {
        id: 'op-kept',
        kind: 'cues',
        contentId: '102',
        path: '/music/b.mp3',
        label: 'b',
        fingerprint: 'f',
      },
    ])
    marker.discarded('rekordbox', ['op-q'])
    await marker.mark('rekordbox')
    expect(pending.all().map((m) => m.path)).toEqual(['/music/b.mp3'])
    expect(queue.enqueue).toHaveBeenCalledTimes(1)
  })

  it('never rejects into the flush or the queue when the waiting list cannot be saved', async () => {
    const store = memoryStore()
    const { marker } = setup({ store })
    store.write = () => {
      throw new Error('disk full')
    }
    await expect(marker.afterFlush({ rekordbox: [PATH] })).resolves.toBeUndefined()
    await expect(
      marker.settled('rekordbox', applied({ written: [{ path: PATH, wanted: [] }] })),
    ).resolves.toBeUndefined()
  })
})
