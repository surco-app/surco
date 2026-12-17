import { describe, expect, it, vi } from 'vitest'
import type { DjProgram } from '../shared/djProgram'
import type { TransferPlan } from '../shared/transferPlan'
import type { LibraryCopy, RekordboxPlaylistEdit, SourceNode, TrackCues } from '../shared/types'
import type { QueueApply } from './rekordboxQueue'
import type { OpOutcome, QueueOp } from './rekordboxQueueOps'
import { createTransferRunner, type TransferEvent, type TransferRunDeps } from './transferRun'

vi.mock('electron-log/main', () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))

const META = {
  title: 'B',
  artist: 'Artist',
  album: '',
  albumArtist: '',
  genre: '',
  label: '',
  remixer: '',
  comment: '',
  year: '',
  trackNumber: '',
  discNumber: '',
}

const cuesOf = (contentId: string): TrackCues => ({
  contentId,
  analysed: true,
  grid: [],
  strong: [],
  phrases: [],
  cues: [],
  wave: null,
  durationMs: 60000,
  fingerprint: `fp-${contentId}`,
  gridFingerprint: `grid-${contentId}`,
})

const GRID = { firstBeatMs: 100, bpm: 120 } as unknown as NonNullable<
  TransferPlan['added'][number]['grid']
>

const plan = (over: Partial<TransferPlan> = {}): TransferPlan => ({
  existing: [
    {
      path: '/m/a.mp3',
      wanted: [{ ms: 1000, kind: 1, color: null }],
      grid: GRID,
      contentId: 'a1',
      fingerprint: 'fp-a',
      gridFingerprint: 'grid-a',
    },
  ],
  added: [{ path: '/m/b.mp3', wanted: [{ ms: 2000, kind: 2, color: null }], grid: GRID }],
  playlists: [],
  counts: { tracks: 2, existing: 1, added: 1, playlists: 0 },
  warnings: { missing: [], ambiguous: [], noGrid: [], calls: 0, slots: 0 },
  ...over,
})

interface World {
  library: Record<string, string>
  tree: SourceNode[]
  running: boolean
  copies: LibraryCopy[]
  hidden: string[]
  noCues: string[]
  treeFails: boolean
}

function setup(world: Partial<World> = {}, saved: { text: string | null } = { text: null }) {
  const w: World = {
    library: { '/m/a.mp3': 'a1' },
    tree: [],
    running: false,
    copies: [],
    hidden: [],
    noCues: [],
    treeFails: false,
    ...world,
  }
  const queued: QueueOp[] = []
  const enqueued: QueueOp[][] = []
  const events: TransferEvent[] = []
  const hold = vi.fn<(on: boolean) => void>()
  const applyQuietly = vi.fn()
  const begin = vi.fn<TransferRunDeps['moments']['begin']>()
  const restore = vi.fn<TransferRunDeps['restore']>(async () => ({ ok: true }))
  let ids = 0
  let made = 0
  const deps: TransferRunDeps = {
    queue: () => ({
      enqueue: (ops) => {
        enqueued.push(ops)
        queued.push(...ops)
      },
      queuedOps: () => [...queued],
      applyQuietly,
      hold,
    }),
    moments: { begin },
    isRunning: async () => w.running,
    tracksIn: async (_program, paths) => ({
      found: new Map(
        paths.filter((p) => w.library[p] && !w.hidden.includes(p)).map((p) => [p, w.library[p]]),
      ),
      ambiguous: new Set(),
    }),
    cues: Object.fromEntries(
      (['rekordbox', 'traktor', 'engine', 'serato', 'virtualdj'] as DjProgram[]).map((p) => [
        p,
        {
          trackCues: async (contentId: string) =>
            w.noCues.includes(contentId) ? null : cuesOf(contentId),
        },
      ]),
    ) as TransferRunDeps['cues'],
    read: Object.fromEntries(
      (['rekordbox', 'traktor', 'engine', 'serato', 'virtualdj'] as DjProgram[]).map((p) => [
        p,
        {
          tree: async () => {
            if (w.treeFails) throw new Error('locked')
            return w.tree
          },
        },
      ]),
    ) as TransferRunDeps['read'],
    meta: async () => META,
    facts: async (path, meta) =>
      ({ path, meta }) as unknown as Awaited<ReturnType<TransferRunDeps['facts']>>,
    copies: async () => w.copies,
    restore,
    store: {
      read: () => saved.text,
      write: (text) => {
        saved.text = text
      },
    },
    emit: (event) => events.push(event),
    now: () => 1000,
    newId: () => `op${++ids}`,
  }
  const runner = createTransferRunner(deps)
  // The destination's queue writes everything waiting: new tracks get ids, created playlists
  // get ids, and each op answers as the writer would.
  const apply = async (
    program: DjProgram,
    answer: (op: QueueOp) => Partial<OpOutcome> = () => ({}),
  ): Promise<void> => {
    const ops = queued.splice(0)
    const outcomes = ops.map((op): OpOutcome => {
      const outcome: OpOutcome = { id: op.id, applied: true, notices: [], ...answer(op) }
      if (outcome.applied && op.kind === 'track') w.library[op.path] = `new-${op.path}`
      if (outcome.applied && op.kind === 'edit' && op.edit.kind === 'create')
        outcome.createdId = `made${++made}`
      return outcome
    })
    const result: QueueApply = {
      status: 'applied',
      tracks: 0,
      changes: 0,
      notices: [],
      written: [],
      outcomes,
    }
    await runner.settled(program, result)
  }
  return { runner, deps, w, queued, enqueued, events, hold, applyQuietly, begin, restore, apply }
}

const edits = (ops: QueueOp[]): RekordboxPlaylistEdit[] =>
  ops.flatMap((op) => (op.kind === 'edit' ? [op.edit] : []))

describe('createTransferRunner', () => {
  it('pass 1 adds new tracks and writes cues of tracks already there', async () => {
    const { runner, enqueued, applyQuietly, begin, hold, events } = setup()
    await runner.start(plan(), 'rekordbox')
    expect(hold).toHaveBeenCalledWith(true)
    expect(begin).toHaveBeenCalledWith('transfer', ['rekordbox'])
    expect(enqueued).toHaveLength(1)
    const [track, cues] = [
      enqueued[0].find((op) => op.kind === 'track'),
      enqueued[0].find((op) => op.kind === 'cues'),
    ]
    expect(track).toMatchObject({
      kind: 'track',
      path: '/m/b.mp3',
      add: true,
      meta: META,
      facts: { path: '/m/b.mp3' },
    })
    expect(cues).toMatchObject({
      kind: 'cues',
      contentId: 'a1',
      path: '/m/a.mp3',
      wanted: [{ ms: 1000, kind: 1, color: null }],
      grid: GRID,
      fingerprint: 'fp-a',
      gridFingerprint: 'grid-a',
    })
    expect(applyQuietly).toHaveBeenCalled()
    expect(events).toEqual([{ phase: 'writing', to: 'rekordbox' }])
  })

  it('adds through the libraryTrackOps shape, without rekordbox facts, in the other programs', async () => {
    const { runner, enqueued } = setup()
    await runner.start(plan(), 'traktor')
    expect(enqueued[0].find((op) => op.kind === 'track')).toMatchObject({
      facts: null,
      meta: META,
      add: true,
    })
  })

  it('pass 2 waits for pass 1 to be applied', async () => {
    const { runner, enqueued, apply, events, w } = setup({ running: true })
    await runner.start(plan(), 'engine')
    expect(events).toEqual([{ phase: 'waiting', to: 'engine' }])
    await runner.settled('engine', { status: 'refused', reason: 'rekordbox-running' })
    await runner.settled('rekordbox', {
      status: 'applied',
      tracks: 0,
      changes: 0,
      notices: [],
      written: [],
      outcomes: [],
    })
    expect(enqueued).toHaveLength(1)
    expect(events).toEqual([{ phase: 'waiting', to: 'engine' }])
    w.running = false
    await apply('engine')
    expect(enqueued).toHaveLength(2)
  })

  it('new tracks get their cues in pass 2 under their new ids', async () => {
    const { runner, enqueued, apply, events } = setup()
    await runner.start(plan(), 'rekordbox')
    await apply('rekordbox')
    expect(enqueued[1]).toEqual([
      expect.objectContaining({
        kind: 'cues',
        contentId: 'new-/m/b.mp3',
        path: '/m/b.mp3',
        wanted: [{ ms: 2000, kind: 2, color: null }],
        grid: GRID,
        fingerprint: 'fp-new-/m/b.mp3',
        gridFingerprint: 'grid-new-/m/b.mp3',
      }),
    ])
    await apply('rekordbox')
    expect(events.at(-1)).toEqual({
      phase: 'done',
      to: 'rekordbox',
      tracks: 2,
      playlists: 0,
      notFound: [],
      refused: [],
    })
  })

  it('lists a new track the program does not hold after pass 1 as not found', async () => {
    const { runner, apply, events } = setup({ hidden: ['/m/b.mp3'] })
    await runner.start(plan(), 'serato')
    await apply('serato')
    expect(events.at(-1)).toMatchObject({ phase: 'done', notFound: ['/m/b.mp3'], refused: [] })
  })

  it('lists a new track whose cues the program cannot read as not found', async () => {
    const { runner, apply, events } = setup({ noCues: ['new-/m/b.mp3'] })
    await runner.start(plan(), 'serato')
    await apply('serato')
    expect(events.at(-1)).toMatchObject({ phase: 'done', notFound: ['/m/b.mp3'] })
  })

  it('does not end pass 1 on an apply that began before its ops joined the queue', async () => {
    const { runner, enqueued, events } = setup()
    await runner.start(plan(), 'rekordbox')
    await runner.settled('rekordbox', {
      status: 'applied',
      tracks: 0,
      changes: 0,
      notices: [],
      written: [],
      outcomes: [],
    })
    expect(enqueued).toHaveLength(1)
    expect(events).toEqual([{ phase: 'writing', to: 'rekordbox' }])
  })

  it('keeps what pass 1 wrote when pass 2 cannot read the library, and goes on from there on the next start', async () => {
    const saved = { text: null as string | null }
    const first = setup({ treeFails: true }, saved)
    await first.runner.start(
      plan({ playlists: [{ path: ['Peak'], tracks: ['/m/a.mp3'], replaces: false }] }),
      'rekordbox',
    )
    await first.apply('rekordbox')
    expect(first.events.at(-1)).toEqual({ phase: 'failed', reason: 'unreadable' })
    const next = setup({ library: first.w.library }, saved)
    await next.runner.resume()
    await next.apply('rekordbox')
    await next.apply('rekordbox')
    expect(next.events.at(-1)).toMatchObject({
      phase: 'done',
      tracks: 2,
      playlists: 1,
      refused: [],
    })
  })

  it('lists a new track the writer refused to add as refused only', async () => {
    const { runner, apply, events } = setup()
    await runner.start(plan(), 'serato')
    await apply('serato', (op) => (op.kind === 'track' ? { applied: false } : {}))
    expect(events.at(-1)).toMatchObject({
      phase: 'done',
      tracks: 1,
      notFound: [],
      refused: ['/m/b.mp3'],
    })
  })

  it('builds folders before the playlists in them, under the ids the program gave', async () => {
    const tree: SourceNode[] = [{ id: 'f1', name: 'Club', kind: 'folder', children: [] }]
    const { runner, enqueued, apply, events } = setup({ tree })
    await runner.start(
      plan({
        playlists: [
          { path: ['Club', 'Peak'], tracks: ['/m/a.mp3'], replaces: false },
          { path: ['Home', 'Warm', 'Early'], tracks: ['/m/a.mp3', '/m/b.mp3'], replaces: false },
        ],
      }),
      'traktor',
    )
    await apply('traktor')
    await apply('traktor')
    expect(edits(enqueued[2])).toEqual([
      { kind: 'create', parentId: 'root', name: 'Home', folder: true },
    ])
    await apply('traktor')
    expect(edits(enqueued[3])).toEqual([
      {
        kind: 'create',
        parentId: 'f1',
        name: 'Peak',
        folder: false,
        tracks: [{ paths: ['/m/a.mp3'] }],
      },
      { kind: 'create', parentId: 'made1', name: 'Warm', folder: true },
    ])
    await apply('traktor')
    expect(edits(enqueued[4])).toEqual([
      {
        kind: 'create',
        parentId: 'made3',
        name: 'Early',
        folder: false,
        tracks: [{ paths: ['/m/a.mp3'] }, { paths: ['/m/b.mp3'] }],
      },
    ])
    await apply('traktor')
    expect(events.at(-1)).toMatchObject({ phase: 'done', playlists: 2 })
  })

  it('a replaced playlist is deleted before it is created again', async () => {
    const tree: SourceNode[] = [
      { id: 's1', name: 'Peak', kind: 'playlist', smart: true },
      { id: 'p9', name: 'Peak', kind: 'playlist' },
    ]
    const { runner, enqueued, apply } = setup({ tree })
    await runner.start(
      plan({ playlists: [{ path: ['Peak'], tracks: ['/m/a.mp3'], replaces: true }] }),
      'virtualdj',
    )
    await apply('virtualdj')
    expect(edits(enqueued[1])).toEqual([{ kind: 'delete', playlistId: 'p9' }])
    await apply('virtualdj')
    expect(edits(enqueued[2])).toEqual([
      {
        kind: 'create',
        parentId: 'root',
        name: 'Peak',
        folder: false,
        tracks: [{ paths: ['/m/a.mp3'] }],
      },
    ])
  })

  it('keeps a playlist whose deletion was refused rather than making a second one', async () => {
    const tree: SourceNode[] = [{ id: 'p9', name: 'Peak', kind: 'playlist' }]
    const { runner, enqueued, apply, events } = setup({ tree })
    await runner.start(
      plan({ playlists: [{ path: ['Peak'], tracks: ['/m/a.mp3'], replaces: true }] }),
      'engine',
    )
    await apply('engine')
    await apply('engine', (op) => (op.kind === 'edit' ? { applied: false } : {}))
    expect(enqueued).toHaveLength(2)
    expect(events.at(-1)).toMatchObject({ phase: 'done', playlists: 0, refused: ['Peak'] })
  })

  it('quitting between passes runs pass 2 on the next start', async () => {
    const saved = { text: null as string | null }
    const first = setup({ running: true }, saved)
    await first.runner.start(plan(), 'rekordbox')
    const next = setup({ library: first.w.library }, saved)
    next.queued.push(...first.queued)
    await next.runner.resume()
    expect(next.hold).toHaveBeenCalledWith(true)
    expect(next.begin).toHaveBeenCalledWith('transfer', ['rekordbox'])
    expect(next.applyQuietly).toHaveBeenCalled()
    expect(next.events).toEqual([{ phase: 'writing', to: 'rekordbox' }])
    await next.apply('rekordbox')
    expect(next.enqueued[0]).toEqual([
      expect.objectContaining({ kind: 'cues', contentId: 'new-/m/b.mp3', path: '/m/b.mp3' }),
    ])
    await next.apply('rekordbox')
    expect(next.events.at(-1)).toMatchObject({ phase: 'done', to: 'rekordbox', tracks: 2 })
    expect(next.hold).toHaveBeenLastCalledWith(false)
    const after = setup({}, saved)
    await after.runner.resume()
    expect(after.enqueued).toHaveLength(0)
    expect(after.hold).not.toHaveBeenCalled()
  })

  it('on the next start waits for pass 2 when its ops were queued before the quit', async () => {
    const saved = { text: null as string | null }
    const first = setup({}, saved)
    await first.runner.start(plan(), 'rekordbox')
    await first.apply('rekordbox')
    const next = setup({ library: first.w.library, running: true }, saved)
    next.queued.push(...first.queued)
    await next.runner.resume()
    expect(next.enqueued).toHaveLength(0)
    expect(next.events).toEqual([{ phase: 'waiting', to: 'rekordbox' }])
    next.w.running = false
    await next.apply('rekordbox')
    expect(next.events.at(-1)).toMatchObject({ phase: 'done', tracks: 2, refused: [] })
  })

  it('reads again the new tracks of a pass that left the queue unheard, and lists its cues as refused', async () => {
    const saved = { text: null as string | null }
    const first = setup({}, saved)
    await first.runner.start(plan(), 'rekordbox')
    first.queued.splice(0)
    first.w.library['/m/b.mp3'] = 'b7'
    const next = setup({ library: first.w.library }, saved)
    await next.runner.resume()
    expect(next.enqueued[0]).toEqual([
      expect.objectContaining({ kind: 'cues', contentId: 'b7', path: '/m/b.mp3' }),
    ])
    await next.apply('rekordbox')
    expect(next.events.at(-1)).toMatchObject({ phase: 'done', tracks: 1, refused: ['/m/a.mp3'] })
  })

  it('cues the DJ changed in the program meanwhile are refused and listed, not reported done', async () => {
    const { runner, apply, events } = setup()
    await runner.start(plan(), 'rekordbox')
    await apply('rekordbox', (op) =>
      op.kind === 'cues'
        ? {
            applied: false,
            notices: [{ code: 'cues-changed', track: 'a' }] as OpOutcome['notices'],
          }
        : {},
    )
    await apply('rekordbox')
    expect(events.at(-1)).toEqual({
      phase: 'done',
      to: 'rekordbox',
      tracks: 1,
      playlists: 0,
      notFound: [],
      refused: ['/m/a.mp3'],
    })
  })

  it('tells when the queue could not write, and carries on once it does', async () => {
    const { runner, apply, events } = setup()
    await runner.start(plan(), 'rekordbox')
    await runner.settled('rekordbox', { status: 'refused', reason: 'backup-failed' })
    expect(events.at(-1)).toEqual({ phase: 'failed', reason: 'backup-failed' })
    await apply('rekordbox')
    await apply('rekordbox')
    expect(events.at(-1)).toMatchObject({ phase: 'done' })
  })

  it('undo restores the copy taken at start', async () => {
    const copy = (id: string, takenAt: number, reason: LibraryCopy['reason']): LibraryCopy => ({
      id,
      collectionPath: '/rb/master.db',
      takenAt,
      reason,
      files: [],
    })
    const { runner, apply, restore } = setup({
      copies: [
        copy('later', 3000, 'transfer'),
        copy('first', 2000, 'transfer'),
        copy('before', 500, 'transfer'),
        copy('other', 1500, 'cues'),
      ],
    })
    await runner.start(plan(), 'rekordbox')
    await apply('rekordbox')
    await apply('rekordbox')
    await expect(runner.undo()).resolves.toEqual({ ok: true })
    expect(restore).toHaveBeenCalledWith('rekordbox', 'first')
  })

  it('has nothing to undo when the transfer wrote nothing', async () => {
    const { runner, restore } = setup()
    await expect(runner.undo()).resolves.toEqual({ ok: false, reason: 'not-found' })
    expect(restore).not.toHaveBeenCalled()
  })
})
