import { describe, expect, it, vi } from 'vitest'
import type { DjProgram } from '../shared/djProgram'
import type { TransferEvent } from '../shared/transferApi'
import type { TransferPlan } from '../shared/transferPlan'
import type { LibraryCopy, RekordboxPlaylistEdit, SourceNode, TrackCues } from '../shared/types'
import type { QueueApply } from './rekordboxQueue'
import type { OpOutcome, QueueOp } from './rekordboxQueueOps'
import { createTransferRunner, type TransferRunDeps } from './transferRun'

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
  warnings: {
    missing: [],
    unreadable: [],
    ambiguous: [],
    noGrid: [],
    unanalysed: [],
    unknownDisk: [],
    networkPath: [],
    readOnlyDisk: [],
    formatRefused: [],
    silentDisk: [],
    unmeasuredFrom: [],
    unmeasuredTo: [],
    calls: 0,
    slots: 0,
    callsIn: [],
    slotsIn: [],
    repeats: 0,
    repeatsIn: [],
  },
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
  surco: string[]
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
    surco: [],
    ...world,
  }
  const queued: QueueOp[] = []
  const enqueued: QueueOp[][] = []
  const replacing = vi.fn()
  const events: TransferEvent[] = []
  const dropMany: { ids: string[]; pending: unknown }[] = []
  const hold = vi.fn<(on: boolean) => void>()
  const applyQuietly = vi.fn()
  const begin = vi.fn<TransferRunDeps['moments']['begin']>()
  const momentHold = vi.fn<TransferRunDeps['moments']['hold']>()
  const restore = vi.fn<TransferRunDeps['restore']>(async () => ({ ok: true }))
  let ids = 0
  let made = 0
  const batch: { writing: Promise<void>; busy: boolean } = {
    writing: Promise.resolve(),
    busy: false,
  }
  const deps: TransferRunDeps = {
    queue: (program) => ({
      // As the real queue, a later save of a track's cues takes the place of the earlier one,
      // and so does a later add of a file, but in rekordbox's ordered queue.
      enqueue: (ops) => {
        enqueued.push(ops)
        for (const op of ops) {
          const at = queued.findIndex(
            (q) =>
              (op.kind === 'cues' && q.kind === 'cues' && q.contentId === op.contentId) ||
              (program !== 'rekordbox' &&
                op.kind === 'track' &&
                q.kind === 'track' &&
                q.path === op.path),
          )
          if (at === -1) queued.push(op)
          else queued[at] = op
        }
      },
      queuedOps: () => [...queued],
      dropMany: (ids) => {
        dropMany.push({ ids, pending: JSON.parse(saved.text ?? '{}').run ?? null })
        const gone = new Set(ids)
        const kept = queued.filter((op) => !gone.has(op.id))
        queued.splice(0, queued.length, ...kept)
      },
      settled: () => batch.writing,
      busy: () => batch.busy,
      applyQuietly,
      hold,
    }),
    moments: { begin, hold: momentHold },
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
    smartListIds: () => new Set(w.surco),
    replacing,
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
  return {
    runner,
    replacing,
    deps,
    w,
    queued,
    enqueued,
    events,
    hold,
    applyQuietly,
    begin,
    restore,
    apply,
    batch,
    dropMany,
    momentHold,
  }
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
    expect(events).toEqual([{ phase: 'writing', to: 'rekordbox', tracks: 2, copied: false }])
  })

  // A playlist edit while the transfer waits writes its ops too, and must not do it under the
  // old copy of a loose moment.
  it('holds its moment from the start until it ends, so its first write takes its own copy', async () => {
    const { runner, momentHold, begin } = setup({ running: true })
    await runner.start(plan(), 'rekordbox')
    expect(begin).toHaveBeenCalledWith('transfer', ['rekordbox'])
    expect(momentHold.mock.calls).toEqual([[['rekordbox'], true]])
    await runner.undo()
    expect(momentHold.mock.calls).toEqual([
      [['rekordbox'], true],
      [['rekordbox'], false],
    ])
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

  // Llevar a takes the DJ's own audio as it is: its files, on a NAS another program reads
  // too, keep their dates whatever program they go to.
  it('marks every track it adds as carried, so no writer touches its file', async () => {
    const { runner, enqueued } = setup()
    await runner.start(plan(), 'traktor')
    expect(enqueued[0].find((op) => op.kind === 'track')).toMatchObject({ carried: true })
  })

  // With no track to write, «0 pistas» while it waits reads as nothing to take: the window
  // leads with the playlists, and after a relaunch only this event tells it how many.
  it('tells how many playlists it takes along with the tracks', async () => {
    const { runner, events } = setup({ running: true })
    await runner.start(
      plan({
        existing: [],
        added: [],
        playlists: [
          { path: ['Peak'], tracks: ['/m/a.mp3'], replaces: false },
          { path: ['Warm up'], tracks: ['/m/a.mp3'], replaces: false },
        ],
        counts: { tracks: 0, existing: 0, added: 0, playlists: 2 },
      }),
      'engine',
    )
    expect(events).toEqual([
      { phase: 'waiting', to: 'engine', tracks: 0, playlists: 2, copied: false },
    ])
  })

  it('pass 2 waits for pass 1 to be applied', async () => {
    const { runner, enqueued, apply, events, w } = setup({ running: true })
    await runner.start(plan(), 'engine')
    expect(events).toEqual([{ phase: 'waiting', to: 'engine', tracks: 2, copied: false }])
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
    expect(events).toEqual([{ phase: 'waiting', to: 'engine', tracks: 2, copied: false }])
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
      unreadable: [],
      refused: [],
      refusedPlaylists: [],
      cannotAdd: {},
      failed: [],
      failedPlaylists: [],
      incompletePlaylists: [],
      warnings: plan().warnings,
    })
  })

  // Engine refuses cues on a track it has not analysed, so one added bare gets no cue write.
  it('queues no cues in pass 2 for a track added bare, and finishes', async () => {
    const { runner, enqueued, apply, events } = setup()
    await runner.start(
      plan({ existing: [], added: [{ path: '/m/b.flac', wanted: [], bare: true }] }),
      'engine',
    )
    await apply('engine')
    expect(enqueued).toHaveLength(1)
    expect(events.at(-1)).toMatchObject({ phase: 'done', tracks: 1, notFound: [], refused: [] })
  })

  // The plan's headline counts only the tracks something is written for; a track Engine holds
  // unanalysed is only listed, and the result must not count it either.
  it('counts in the result only the tracks the plan counts, not those it only lists', async () => {
    const { runner, apply, events } = setup()
    await runner.start(
      plan({
        existing: [],
        added: [{ path: '/m/b.flac', wanted: [], bare: true }],
        warnings: { ...plan().warnings, unanalysed: ['/m/b.flac', '/m/held.flac'] },
      }),
      'engine',
    )
    await apply('engine')
    expect(events.at(-1)).toMatchObject({ phase: 'done', tracks: 1 })
  })

  it('lists a new track the program does not hold after pass 1 as not found', async () => {
    const { runner, apply, events } = setup({ hidden: ['/m/b.mp3'] })
    await runner.start(plan(), 'serato')
    await apply('serato')
    expect(events.at(-1)).toMatchObject({ phase: 'done', notFound: ['/m/b.mp3'], refused: [] })
  })

  // The program holds the track: it is there, its cues just could not be read.
  it('lists a new track whose cues the program cannot read as unreadable, not as not found', async () => {
    const { runner, apply, events } = setup({ noCues: ['new-/m/b.mp3'] })
    await runner.start(plan(), 'serato')
    await apply('serato')
    expect(events.at(-1)).toMatchObject({
      phase: 'done',
      notFound: [],
      unreadable: ['/m/b.mp3'],
      refused: [],
    })
  })

  // Nothing changed in the destination: the file's own tags could not be read.
  it('lists a new track whose tags cannot be read as unreadable, not as changed', async () => {
    const { runner, apply, events, deps } = setup()
    deps.meta = async (path) => (path === '/m/b.mp3' ? null : META)
    await runner.start(plan(), 'rekordbox')
    await apply('rekordbox')
    expect(events.at(-1)).toMatchObject({ phase: 'done', refused: [], unreadable: ['/m/b.mp3'] })
  })

  // The backup is only there once the first write settled; ticked before, it would promise a
  // way back that may not exist.
  it('tells the copy was taken only once the first write settled', async () => {
    const { runner, apply, events } = setup({
      copies: [copyAt('first', 2000)],
    })
    await runner.start(
      plan({ playlists: [{ path: ['Peak'], tracks: ['/m/a.mp3'], replaces: false }] }),
      'rekordbox',
    )
    expect(events.at(-1)).toMatchObject({ phase: 'writing', copied: false })
    await apply('rekordbox')
    expect(events.at(-1)).toMatchObject({ phase: 'writing', copied: true })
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
    expect(events).toEqual([{ phase: 'writing', to: 'rekordbox', tracks: 2, copied: false }])
  })

  it('leaves nothing to carry on at the next start once pass 2 could not read the library', async () => {
    const saved = { text: null as string | null }
    const first = setup({ treeFails: true }, saved)
    await first.runner.start(
      plan({ playlists: [{ path: ['Peak'], tracks: ['/m/a.mp3'], replaces: false }] }),
      'rekordbox',
    )
    await first.apply('rekordbox')
    expect(first.events.at(-1)).toEqual({
      phase: 'failed',
      reason: 'unreadable',
      wrote: true,
      landed: 2,
    })
    const next = setup({ library: first.w.library }, saved)
    await next.runner.resume()
    expect(next.enqueued).toEqual([])
    expect(next.events).toEqual([])
  })

  // Nothing changed in the program: telling the DJ so would send him looking for an edit.
  it('lists a new track the writer refused to add as not written, not as changed', async () => {
    const { runner, apply, events } = setup()
    await runner.start(plan(), 'serato')
    await apply('serato', (op) => (op.kind === 'track' ? { applied: false } : {}))
    expect(events.at(-1)).toMatchObject({
      phase: 'done',
      tracks: 1,
      notFound: [],
      refused: [],
      failed: ['/m/b.mp3'],
    })
  })

  it('lists a new track the writer could not read as unreadable', async () => {
    const { runner, apply, events } = setup()
    await runner.start(plan(), 'engine')
    await apply('engine', (op) =>
      op.kind === 'track'
        ? { applied: false, notices: [{ code: 'not-added', track: 'b' }] as OpOutcome['notices'] }
        : {},
    )
    expect(events.at(-1)).toMatchObject({ unreadable: ['/m/b.mp3'], refused: [], failed: [] })
  })

  // The file reads fine: what is missing is a library on its disk, and «could not read» or
  // «could not write» would send the DJ looking at the file or at the program instead.
  it('lists a new track refused for a disk the program does not know under that reason', async () => {
    const { runner, apply, events } = setup()
    await runner.start(plan(), 'traktor')
    await apply('traktor', (op) =>
      op.kind === 'track'
        ? {
            applied: false,
            notices: [{ code: 'disk-unknown', track: 'b' }] as OpOutcome['notices'],
          }
        : {},
    )
    await apply('traktor')
    expect(events.at(-1)).toMatchObject({
      phase: 'done',
      cannotAdd: { unknownDisk: ['/m/b.mp3'] },
      unreadable: [],
      failed: [],
      notFound: [],
    })
  })

  // A disk macOS mounts read-only (NTFS, a locked card, a read-only share) is no fault of the
  // file nor of the program: the DJ has to see it is the disk.
  it('lists a new track refused for a disk Surco cannot write on under that reason', async () => {
    const { runner, apply, events } = setup()
    await runner.start(plan(), 'serato')
    await apply('serato', (op) =>
      op.kind === 'track'
        ? {
            applied: false,
            notices: [{ code: 'disk-read-only', track: 'b' }] as OpOutcome['notices'],
          }
        : {},
    )
    await apply('serato')
    expect(events.at(-1)).toMatchObject({
      phase: 'done',
      cannotAdd: { readOnlyDisk: ['/m/b.mp3'] },
      unreadable: [],
      failed: [],
      notFound: [],
    })
  })

  // A playlist the destination made without some of its tracks is not done: counted as made,
  // it reached the program short of rows and nothing told the DJ which. It was written, so
  // it is told as incomplete, never as not written.
  describe('a playlist made short of rows', () => {
    const short = (report: Partial<OpOutcome['report']>) => (op: QueueOp) =>
      op.kind === 'edit' && op.edit.kind === 'create'
        ? {
            report: { added: 0, already: 0, notInCollection: 0, ambiguous: 0, ...report },
          }
        : {}
    const peak = plan({
      playlists: [{ path: ['Peak'], tracks: ['/m/a.mp3', '/m/b.mp3'], replaces: false }],
    })
    const run = async (world: Partial<World>, answer: (op: QueueOp) => Partial<OpOutcome>) => {
      const s = setup(world)
      await s.runner.start(peak, 'traktor')
      while (s.queued.length > 0) await s.apply('traktor', answer)
      return s
    }

    it('tells the rows the destination does not hold as not found, and the playlist as incomplete', async () => {
      const hidden: string[] = []
      const s = await run({ hidden }, (op) => {
        if (op.kind === 'edit') hidden.push('/m/b.mp3')
        return short({ added: 1, notInCollection: 1 })(op)
      })
      expect(s.events.at(-1)).toMatchObject({
        phase: 'done',
        playlists: 0,
        notFound: ['/m/b.mp3'],
        failedPlaylists: [],
        incompletePlaylists: ['Peak'],
      })
    })

    // A track its add placed in the program travelled, even when its path no longer finds it
    // there (the disk's name stopped answering): telling it as not found too says both.
    it('never tells a track its add placed in the program as not found', async () => {
      const s = await run({ hidden: ['/m/b.mp3'] }, (op) =>
        op.kind === 'track'
          ? { contentId: 'b-entry' }
          : short({ added: 1, notInCollection: 1 })(op),
      )
      expect(s.events.at(-1)).toMatchObject({
        phase: 'done',
        notFound: [],
        incompletePlaylists: ['Peak'],
      })
    })

    // A repeat a Serato crate cannot hold has its own line in the plan: it is no lost row.
    it('counts the playlist made when the destination left out only the rows it repeats', async () => {
      const s = setup()
      await s.runner.start(
        plan({
          playlists: [{ path: ['Peak'], tracks: ['/m/a.mp3', '/m/a.mp3'], replaces: false }],
        }),
        'serato',
      )
      while (s.queued.length > 0) await s.apply('serato', short({ added: 1, already: 1 }))
      expect(s.events.at(-1)).toMatchObject({
        phase: 'done',
        playlists: 1,
        incompletePlaylists: [],
      })
    })

    it('tells the playlist as incomplete when the rows it lost are held after all', async () => {
      const s = await run({}, short({ added: 1, notInCollection: 1 }))
      expect(s.events.at(-1)).toMatchObject({
        phase: 'done',
        playlists: 0,
        notFound: [],
        failedPlaylists: [],
        incompletePlaylists: ['Peak'],
      })
    })

    // A warning that travels with a track (no grid, no cues to carry…) says nothing of a row
    // missing: the most common plan carries one, and the line kept quiet.
    it('tells the playlist as incomplete when the row it lost is of a track with a warning that travels', async () => {
      const s = setup()
      const warned = plan({
        playlists: peak.playlists,
        warnings: { ...peak.warnings, noGrid: ['/m/b.mp3'], unanalysed: ['/m/b.mp3'] },
      })
      await s.runner.start(warned, 'traktor')
      while (s.queued.length > 0) await s.apply('traktor', short({ added: 1, notInCollection: 1 }))
      expect(s.events.at(-1)).toMatchObject({
        phase: 'done',
        playlists: 0,
        incompletePlaylists: ['Peak'],
      })
    })

    it('counts the playlist made when the rows it lacks were already told for their reason', async () => {
      const s = await run({}, (op) =>
        op.kind === 'track'
          ? {
              applied: false,
              notices: [{ code: 'disk-read-only', track: 'b' }] as OpOutcome['notices'],
            }
          : short({ added: 1, notInCollection: 1 })(op),
      )
      expect(s.events.at(-1)).toMatchObject({
        phase: 'done',
        playlists: 1,
        cannotAdd: { readOnlyDisk: ['/m/b.mp3'] },
        failedPlaylists: [],
        incompletePlaylists: [],
      })
    })
  })

  it('lists a new track on a network path under that reason', async () => {
    const { runner, apply, events } = setup()
    await runner.start(plan(), 'traktor')
    await apply('traktor', (op) =>
      op.kind === 'track'
        ? {
            applied: false,
            notices: [{ code: 'network-path', track: 'b' }] as OpOutcome['notices'],
          }
        : {},
    )
    await apply('traktor')
    expect(events.at(-1)).toMatchObject({ cannotAdd: { networkPath: ['/m/b.mp3'] }, failed: [] })
  })

  it('lists a new track on a disk that did not answer under that reason', async () => {
    const { runner, apply, events } = setup()
    await runner.start(plan(), 'traktor')
    await apply('traktor', (op) =>
      op.kind === 'track'
        ? {
            applied: false,
            notices: [{ code: 'disk-not-answering', track: 'b' }] as OpOutcome['notices'],
          }
        : {},
    )
    await apply('traktor')
    expect(events.at(-1)).toMatchObject({ cannotAdd: { silentDisk: ['/m/b.mp3'] }, failed: [] })
  })

  it('lists a new track refused for its format under that reason', async () => {
    const { runner, apply, events } = setup()
    await runner.start(plan(), 'serato')
    await apply('serato', (op) =>
      op.kind === 'track'
        ? {
            applied: false,
            notices: [{ code: 'format-refused', track: 'b' }] as OpOutcome['notices'],
          }
        : {},
    )
    await apply('serato')
    expect(events.at(-1)).toMatchObject({
      cannotAdd: { formatRefused: ['/m/b.mp3'] },
      unreadable: [],
      failed: [],
    })
  })

  it('lists a new track whose file went missing before the write as not found, once', async () => {
    const { runner, apply, events } = setup()
    await runner.start(plan(), 'virtualdj')
    await apply('virtualdj', (op) =>
      op.kind === 'track'
        ? {
            applied: false,
            notices: [{ code: 'file-missing', track: 'b' }] as OpOutcome['notices'],
          }
        : {},
    )
    await apply('virtualdj')
    expect(events.at(-1)).toMatchObject({ phase: 'done', notFound: ['/m/b.mp3'], failed: [] })
  })

  it('tells cues refused as changed apart from cues the writer could not take', async () => {
    const { runner, apply, events } = setup()
    await runner.start(
      plan({
        existing: [
          { ...plan().existing[0], path: '/m/a.mp3', contentId: 'a1' },
          { ...plan().existing[0], path: '/m/c.mp3', contentId: 'c1' },
        ],
        added: [],
      }),
      'rekordbox',
    )
    await apply('rekordbox', (op) =>
      op.kind === 'cues'
        ? {
            applied: false,
            notices: [
              { code: op.contentId === 'a1' ? 'cues-changed' : 'cues-invalid', track: 'x' },
            ] as OpOutcome['notices'],
          }
        : {},
    )
    expect(events.at(-1)).toMatchObject({
      tracks: 0,
      refused: ['/m/a.mp3'],
      failed: ['/m/c.mp3'],
    })
  })

  // A file a NAS kept busy past every retry needs only another go: told as «could not write»
  // it sends the DJ to the file.
  it('tells cues whose file stayed busy apart from cues the writer could not take', async () => {
    const { runner, apply, events } = setup()
    await runner.start(
      plan({
        existing: [
          { ...plan().existing[0], path: '/m/a.mp3', contentId: 'a1' },
          { ...plan().existing[0], path: '/m/c.mp3', contentId: 'c1' },
        ],
        added: [],
      }),
      'serato',
    )
    await apply('serato', (op) =>
      op.kind === 'cues'
        ? {
            applied: false,
            notices: [
              { code: op.contentId === 'a1' ? 'cues-file-busy' : 'cues-write-failed', track: 'x' },
            ] as OpOutcome['notices'],
          }
        : {},
    )
    expect(events.at(-1)).toMatchObject({ busy: ['/m/a.mp3'], failed: ['/m/c.mp3'] })
  })

  // The headline counts what is in the program now, so a new track counts once it is there,
  // whether or not its cues could follow.
  it('counts a new track once it is in the program, even with its cues refused', async () => {
    const { runner, apply, events } = setup()
    await runner.start(plan({ existing: [] }), 'rekordbox')
    await apply('rekordbox')
    await apply('rekordbox', () => ({
      applied: false,
      notices: [{ code: 'cues-changed', track: 'b' }] as OpOutcome['notices'],
    }))
    expect(events.at(-1)).toMatchObject({ tracks: 1, refused: ['/m/b.mp3'] })
  })

  it('tells a playlist the program changed meanwhile apart from one it could not make', async () => {
    const { runner, apply, events } = setup()
    await runner.start(
      plan({
        playlists: [
          { path: ['Peak'], tracks: ['/m/a.mp3'], replaces: false },
          { path: ['Warm'], tracks: ['/m/a.mp3'], replaces: false },
        ],
      }),
      'engine',
    )
    await apply('engine')
    await apply('engine')
    await apply('engine', (op) =>
      op.kind === 'edit' && op.edit.kind === 'create'
        ? { applied: false, reason: op.edit.name === 'Peak' ? 'stale' : 'bad-name' }
        : {},
    )
    expect(events.at(-1)).toMatchObject({ refusedPlaylists: ['Peak'], failedPlaylists: ['Warm'] })
  })

  // What did not fit was counted in the plan and is listed again on the result.
  it("hands the plan's warnings on to the result", async () => {
    const { runner, apply, events } = setup()
    const warnings = { ...plan().warnings, noGrid: ['/m/a.mp3'], slots: 1 }
    await runner.start(plan({ warnings }), 'traktor')
    await apply('traktor')
    await apply('traktor')
    expect(events.at(-1)).toMatchObject({ phase: 'done', warnings })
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
        repeats: true,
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
        repeats: true,
      },
    ])
    await apply('traktor')
    expect(events.at(-1)).toMatchObject({ phase: 'done', playlists: 2 })
  })

  // Two playlists of the same name in the same folder can only make one there.
  it('makes one playlist of two at the same place, and lists the other as not written', async () => {
    const tree: SourceNode[] = [{ id: 'p9', name: 'Peak', kind: 'playlist' }]
    const { runner, apply, enqueued, events } = setup({ tree })
    await runner.start(
      plan({
        playlists: [
          { path: ['Peak'], tracks: ['/m/a.mp3'], replaces: true },
          { path: ['Peak'], tracks: ['/m/b.mp3'], replaces: true },
        ],
      }),
      'rekordbox',
    )
    await apply('rekordbox')
    await apply('rekordbox')
    await apply('rekordbox')
    expect(edits(enqueued.flat())).toMatchObject([
      { kind: 'delete', playlistId: 'p9' },
      { kind: 'create', name: 'Peak', tracks: [{ paths: ['/m/a.mp3'] }] },
    ])
    expect(events.at(-1)).toMatchObject({ phase: 'done', playlists: 1, failedPlaylists: ['Peak'] })
  })

  it('lists a playlist that has the name of a folder made at the same place', async () => {
    const { runner, apply, events } = setup()
    await runner.start(
      plan({
        playlists: [
          { path: ['Club', 'Peak'], tracks: ['/m/a.mp3'], replaces: false },
          { path: ['Club'], tracks: ['/m/b.mp3'], replaces: false },
        ],
      }),
      'traktor',
    )
    await apply('traktor')
    await apply('traktor')
    await apply('traktor')
    await apply('traktor')
    expect(events.at(-1)).toMatchObject({ phase: 'done', playlists: 1, failedPlaylists: ['Club'] })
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
        repeats: true,
      },
    ])
  })

  // Surco keeps that list filled from its rules in every program: replaced, it would come back
  // empty of the travelling tracks at the next sync, so the travelling playlist lands beside it.
  it('never replaces a Surco smart list that shares the travelling playlist’s name', async () => {
    const tree: SourceNode[] = [{ id: 'p9', name: 'Peak', kind: 'playlist' }]
    const { runner, enqueued, apply } = setup({ tree, surco: ['p9'] })
    await runner.start(
      plan({ playlists: [{ path: ['Peak'], tracks: ['/m/a.mp3'], replaces: true }] }),
      'virtualdj',
    )
    await apply('virtualdj')
    await apply('virtualdj')
    const all = enqueued.flatMap((ops) => edits(ops))
    expect(all).not.toContainEqual(expect.objectContaining({ kind: 'delete' }))
    expect(all).toContainEqual(expect.objectContaining({ kind: 'create', name: 'Peak' }))
  })

  // With the destination's sync off the playlist a smart list left there is the DJ's, and so
  // replaced. In Serato and VirtualDJ the new one takes the same id: still linked, the list
  // filled it by its rules once the sync was on again, and the tracks brought over were gone.
  it('tells of each playlist it replaces, so a smart list linked to it lets go', async () => {
    const tree: SourceNode[] = [
      { id: 'p9', name: 'Peak', kind: 'playlist' },
      { id: 'p3', name: 'Warm', kind: 'playlist' },
    ]
    const { runner, replacing, apply } = setup({ tree })
    await runner.start(
      plan({
        playlists: [
          { path: ['Peak'], tracks: ['/m/a.mp3'], replaces: true },
          { path: ['Warm'], tracks: ['/m/a.mp3'], replaces: false },
        ],
      }),
      'virtualdj',
    )
    await apply('virtualdj')
    expect(replacing.mock.calls).toEqual([['virtualdj', 'p9']])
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
    expect(events.at(-1)).toMatchObject({
      phase: 'done',
      playlists: 0,
      refused: [],
      failedPlaylists: ['Peak'],
    })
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
    expect(next.events).toEqual([{ phase: 'writing', to: 'rekordbox', tracks: 2, copied: false }])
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

  // A run an earlier Surco left halfway holds none of the plan's newer lists, and the window
  // reads every one of them to show the result.
  it('tells the result of a run an earlier Surco saved with fewer warning lists, those lists empty', async () => {
    const saved = { text: null as string | null }
    const first = setup({ running: true }, saved)
    await first.runner.start(plan(), 'rekordbox')
    const stored = JSON.parse(saved.text ?? '{}')
    for (const kind of [
      'unknownDisk',
      'networkPath',
      'readOnlyDisk',
      'formatRefused',
      'silentDisk',
    ])
      delete stored.run.warnings[kind]
    saved.text = JSON.stringify(stored)
    const next = setup({ library: first.w.library }, saved)
    next.queued.push(...first.queued)
    await next.runner.resume()
    await next.apply('rekordbox')
    await next.apply('rekordbox')
    expect(next.events.at(-1)).toMatchObject({
      phase: 'done',
      warnings: {
        unknownDisk: [],
        networkPath: [],
        readOnlyDisk: [],
        formatRefused: [],
        silentDisk: [],
      },
    })
  })

  // Reopened after a relaunch, the window has no reading of its own to take the numbers from.
  // The queue can answer as Surco opens, before the resumed run's turn: what it answered is
  // still the resumed run's news.
  it('hears an apply told between the call to resume and its turn', async () => {
    const saved = { text: null as string | null }
    const first = setup({}, saved)
    await first.runner.start(plan(), 'rekordbox')
    const next = setup({}, saved)
    const ops = first.queued.splice(0)
    next.w.library['/m/b.mp3'] = 'b9'
    const resumed = next.runner.resume()
    const heard = next.runner.settled('rekordbox', {
      status: 'applied',
      tracks: 1,
      changes: 0,
      notices: [],
      written: [],
      outcomes: ops.map((op) =>
        op.kind === 'cues'
          ? { id: op.id, applied: false, reason: 'stale' as const, notices: [] }
          : { id: op.id, applied: true, notices: [] },
      ),
    })
    await resumed
    await heard
    await next.apply('rekordbox')
    expect(next.events.at(-1)).toMatchObject({ phase: 'done', refused: ['/m/a.mp3'], failed: [] })
  })

  it('hears an apply told while two resumes wait for their turns as news of the resumed run', async () => {
    const saved = { text: null as string | null }
    const first = setup({}, saved)
    await first.runner.start(plan(), 'rekordbox')
    const next = setup({}, saved)
    const ops = first.queued.splice(0)
    next.w.library['/m/b.mp3'] = 'b9'
    const resumed = [next.runner.resume(), next.runner.resume()]
    const heard = next.runner.settled('rekordbox', {
      status: 'applied',
      tracks: 1,
      changes: 0,
      notices: [],
      written: [],
      outcomes: ops.map((op) =>
        op.kind === 'cues'
          ? { id: op.id, applied: false, reason: 'stale' as const, notices: [] }
          : { id: op.id, applied: true, notices: [] },
      ),
    })
    await Promise.all(resumed)
    await heard
    await next.apply('rekordbox')
    expect(next.events.at(-1)).toMatchObject({ phase: 'done', refused: ['/m/a.mp3'], failed: [] })
  })

  it('does not take an event heard before a resume that found nothing as news of a later start', async () => {
    const { runner, events } = setup()
    const resumed = runner.resume()
    const cleared = runner.cleared('rekordbox')
    const started = runner.start(plan(), 'rekordbox')
    await resumed
    await cleared
    await started
    expect(events).not.toContainEqual({ phase: 'failed', reason: 'discarded' })
    expect(runner.running()).toBe(true)
  })

  it('tells where it goes from and how many tracks on the next start', async () => {
    const saved = { text: null as string | null }
    const first = setup({ running: true }, saved)
    await first.runner.start(plan(), 'rekordbox', 'traktor')
    const next = setup({ library: first.w.library, running: true }, saved)
    next.queued.push(...first.queued)
    await next.runner.resume()
    expect(next.events).toEqual([
      { phase: 'waiting', to: 'rekordbox', from: 'traktor', tracks: 2, copied: false },
    ])
  })

  // A pending file written before the count was kept still names its tracks.
  it('counts the tracks of a pending file kept without its count', async () => {
    const saved = { text: null as string | null }
    const first = setup({ running: true }, saved)
    await first.runner.start(plan(), 'rekordbox')
    const file = JSON.parse(saved.text ?? '{}')
    delete file.run.total
    saved.text = JSON.stringify(file)
    const next = setup({ library: first.w.library, running: true }, saved)
    next.queued.push(...first.queued)
    await next.runner.resume()
    expect(next.events).toEqual([{ phase: 'waiting', to: 'rekordbox', tracks: 2, copied: false }])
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
    expect(next.events).toEqual([{ phase: 'waiting', to: 'rekordbox', tracks: 2, copied: false }])
    next.w.running = false
    await next.apply('rekordbox')
    expect(next.events.at(-1)).toMatchObject({ phase: 'done', tracks: 2, refused: [] })
  })

  it('reads again the new tracks of a pass that left the queue unheard, and lists its cues as not written', async () => {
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
    expect(next.events.at(-1)).toMatchObject({ phase: 'done', tracks: 1, failed: ['/m/a.mp3'] })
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
      unreadable: [],
      refused: ['/m/a.mp3'],
      refusedPlaylists: [],
      cannotAdd: {},
      failed: [],
      failedPlaylists: [],
      incompletePlaylists: [],
      warnings: plan().warnings,
    })
  })

  // rekordbox writes a big batch in several: what the earlier writes put in has left the queue
  // when a later one is refused, and is heard then.
  it('hears what earlier writes put in when a later one waits for rekordbox, and counts it once the rest is written', async () => {
    const { runner, queued, apply, events } = setup()
    await runner.start(plan(), 'rekordbox')
    const cues = queued.find((op) => op.kind === 'cues')
    if (!cues) throw new Error('no cues op')
    queued.splice(queued.indexOf(cues), 1)
    await runner.settled('rekordbox', {
      status: 'refused',
      reason: 'rekordbox-running',
      applied: {
        status: 'applied',
        tracks: 1,
        changes: 0,
        notices: [],
        written: [],
        outcomes: [{ id: cues.id, applied: true, notices: [] }],
      },
    })
    await apply('rekordbox')
    await apply('rekordbox')
    expect(events.at(-1)).toMatchObject({ phase: 'done', failed: [], tracks: 2 })
  })

  it('offers Deshacer when a later write of the batch fails after earlier ones wrote', async () => {
    const { runner, queued, events } = setup()
    await runner.start(plan(), 'rekordbox')
    const track = queued.find((op) => op.kind === 'track')
    if (!track) throw new Error('no track op')
    queued.splice(queued.indexOf(track), 1)
    await runner.settled('rekordbox', {
      status: 'refused',
      reason: 'write-failed',
      applied: {
        status: 'applied',
        tracks: 1,
        changes: 0,
        notices: [],
        written: [],
        outcomes: [{ id: track.id, applied: true, notices: [] }],
      },
    })
    expect(events.at(-1)).toEqual({
      phase: 'failed',
      reason: 'write-failed',
      wrote: true,
      landed: 1,
    })
  })

  // Held after a failure, the DJ's own writes would get no copy of their own.
  it('lets go of the queue when the queue could not write', async () => {
    const { runner, hold, begin } = setup()
    await runner.start(plan(), 'rekordbox')
    await runner.settled('rekordbox', { status: 'refused', reason: 'backup-failed' })
    expect(hold.mock.calls).toEqual([[true], [false]])
    expect(begin).toHaveBeenCalledTimes(1)
  })

  it('lets go of the queue when pass 2 cannot read the library', async () => {
    const { runner, apply, hold } = setup({ treeFails: true })
    await runner.start(
      plan({ playlists: [{ path: ['Peak'], tracks: ['/m/a.mp3'], replaces: false }] }),
      'rekordbox',
    )
    await apply('rekordbox')
    expect(hold).toHaveBeenLastCalledWith(false)
  })

  it('refuses to start while another transfer has not finished, so its pass 2 is not lost', async () => {
    const saved = { text: null as string | null }
    const first = setup({}, saved)
    await expect(first.runner.start(plan(), 'rekordbox')).resolves.toBe('started')
    await expect(first.runner.start(plan(), 'traktor')).resolves.toBe('busy')
    expect(first.enqueued).toHaveLength(1)
    const next = setup({}, saved)
    await expect(next.runner.start(plan(), 'traktor')).resolves.toBe('busy')
    expect(next.enqueued).toHaveLength(0)
  })

  it('tells a transfer is under way while one is held or saved, and none once it ends', async () => {
    const saved = { text: null as string | null }
    const { runner } = setup({ running: true }, saved)
    expect(runner.running()).toBe(false)
    await runner.start(plan(), 'rekordbox')
    expect(runner.running()).toBe(true)
    expect(setup({}, saved).runner.running()).toBe(true)
    await runner.undo()
    expect(runner.running()).toBe(false)
  })

  it('takes a transfer that wrote nothing yet out of the queue instead of restoring a copy', async () => {
    const saved = { text: null as string | null }
    const { runner, queued, hold, restore, events } = setup({ running: true }, saved)
    await runner.start(plan(), 'rekordbox')
    await expect(runner.undo()).resolves.toEqual({ ok: true, cancelled: true })
    expect(queued).toEqual([])
    expect(restore).not.toHaveBeenCalled()
    expect(hold).toHaveBeenLastCalledWith(false)
    expect(JSON.parse(saved.text ?? '{}').run).toBeNull()
    await expect(runner.start(plan(), 'rekordbox')).resolves.toBe('started')
    expect(events.at(-1)).toEqual({ phase: 'waiting', to: 'rekordbox', tracks: 2, copied: false })
  })

  // One save and one broadcast for thousands of ops, and a force-quit while they go cannot
  // resume a transfer already cancelled.
  it('cancels with one take-out of the queue, after the pending file is cleared', async () => {
    const saved = { text: null as string | null }
    const { runner, queued, dropMany } = setup({ running: true }, saved)
    await runner.start(plan(), 'rekordbox')
    const ids = queued.map((op) => op.id)
    await runner.undo()
    expect(dropMany).toEqual([{ ids: expect.arrayContaining(ids), pending: null }])
  })

  const copyAt = (id: string, takenAt: number): LibraryCopy => ({
    id,
    collectionPath: '/rb/master.db',
    takenAt,
    reason: 'transfer',
    files: [],
  })

  it('restores, not cancels, once pass 1 wrote and pass 2 could not read the library', async () => {
    const { runner, apply, restore } = setup({ treeFails: true, copies: [copyAt('first', 2000)] })
    await runner.start(
      plan({ playlists: [{ path: ['Peak'], tracks: ['/m/a.mp3'], replaces: false }] }),
      'rekordbox',
    )
    await apply('rekordbox')
    await expect(runner.undo()).resolves.toEqual({ ok: true })
    expect(restore).toHaveBeenCalledWith('rekordbox', 'first')
  })

  it('restores, not cancels, once part of pass 1 wrote and the rest still waits', async () => {
    const { runner, queued, restore } = setup({ copies: [copyAt('first', 2000)] })
    await runner.start(plan(), 'rekordbox')
    const [written, ...waiting] = queued.splice(0)
    queued.push(...waiting)
    await runner.settled('rekordbox', {
      status: 'applied',
      tracks: 1,
      changes: 0,
      notices: [],
      written: [],
      outcomes: [{ id: written.id, applied: true, notices: [] }],
    })
    await expect(runner.undo()).resolves.toEqual({ ok: true })
    expect(restore).toHaveBeenCalledWith('rekordbox', 'first')
  })

  // With nothing for pass 1 and pass 2 never queued, nothing reached the library.
  it('clears a transfer whose pass 2 could not start and whose pass 1 had nothing to write', async () => {
    const saved = { text: null as string | null }
    const { runner, restore, events } = setup(
      { treeFails: true, copies: [copyAt('other', 2000)] },
      saved,
    )
    await runner.start(
      plan({
        existing: [],
        added: [],
        playlists: [{ path: ['Peak'], tracks: [], replaces: false }],
      }),
      'rekordbox',
    )
    expect(events.at(-1)).toEqual({ phase: 'failed', reason: 'unreadable' })
    await expect(runner.undo()).resolves.toEqual({ ok: false, reason: 'not-found' })
    expect(restore).not.toHaveBeenCalled()
    expect(JSON.parse(saved.text ?? '{}').run).toBeNull()
  })

  it('waits for a batch being written before telling whether undo cancels or restores', async () => {
    const { runner, queued, restore, batch } = setup({ copies: [copyAt('first', 2000)] })
    await runner.start(plan(), 'rekordbox')
    let land = () => {}
    batch.writing = new Promise((resolve) => {
      land = resolve
    })
    const undone = runner.undo()
    await Promise.resolve()
    queued.splice(0)
    land()
    await expect(undone).resolves.toEqual({ ok: true })
    expect(restore).toHaveBeenCalledWith('rekordbox', 'first')
  })

  // The op that took the place of the DJ's carries the transfer's cues: left queued it would
  // write them with nothing to undo. Cancel puts the DJ's own back instead.
  it("cancels the whole transfer and puts back the DJ's own queued change it took the place of", async () => {
    const dj: QueueOp = {
      id: 'dj',
      kind: 'cues',
      contentId: 'a1',
      path: '/m/a.mp3',
      label: 'a',
      wanted: [],
      fingerprint: 'fp-a',
    }
    const { runner, queued, restore } = setup({ running: true })
    queued.push(dj)
    await runner.start(plan(), 'rekordbox')
    expect(queued).toHaveLength(2)
    await expect(runner.undo()).resolves.toEqual({ ok: true, cancelled: true })
    expect(restore).not.toHaveBeenCalled()
    expect(queued).toEqual([dj])
    expect(runner.running()).toBe(false)
  })

  it("puts back the DJ's own queued add of a file the transfer adds too", async () => {
    const dj: QueueOp = {
      id: 'dj',
      kind: 'track',
      path: '/m/b.mp3',
      label: 'b',
      facts: null,
      meta: { artist: 'dj', title: 'b' } as never,
      wanted: [],
      known: [],
      stamps: {},
      add: true,
    }
    const { runner, queued } = setup({ running: true })
    queued.push(dj)
    await runner.start(plan(), 'traktor')
    expect(queued.map((op) => op.id)).not.toContain('dj')
    await expect(runner.undo()).resolves.toEqual({ ok: true, cancelled: true })
    expect(queued).toEqual([dj])
  })

  // A quit between Llevar and Cancelar still finds the DJ's op to put back.
  it("puts back the DJ's own queued change after a relaunch", async () => {
    const dj: QueueOp = {
      id: 'dj',
      kind: 'cues',
      contentId: 'a1',
      path: '/m/a.mp3',
      label: 'a',
      wanted: [],
      fingerprint: 'fp-a',
    }
    const saved = { text: null as string | null }
    const first = setup({ running: true }, saved)
    first.queued.push(dj)
    await first.runner.start(plan(), 'rekordbox')
    const next = setup({ running: true }, saved)
    next.queued.push(...first.queued)
    await next.runner.resume()
    await expect(next.runner.undo()).resolves.toEqual({ ok: true, cancelled: true })
    expect(next.queued).toEqual([dj])
  })

  it('cancels a transfer saved by an earlier build with its merged flag', async () => {
    const saved = { text: null as string | null }
    const first = setup({ running: true }, saved)
    await first.runner.start(plan(), 'rekordbox')
    const file = JSON.parse(saved.text ?? '{}')
    saved.text = JSON.stringify({ ...file, run: { ...file.run, merged: true } })
    const next = setup({ running: true }, saved)
    next.queued.push(...first.queued)
    await next.runner.resume()
    await expect(next.runner.undo()).resolves.toEqual({ ok: true, cancelled: true })
  })

  it("leaves the DJ's other queued changes as they were on cancel", async () => {
    const dj: QueueOp = {
      id: 'dj',
      kind: 'cues',
      contentId: 'z9',
      path: '/m/z.mp3',
      label: 'z',
      wanted: [],
      fingerprint: 'fp-z',
    }
    const { runner, queued } = setup({ running: true })
    queued.push(dj)
    await runner.start(plan(), 'rekordbox')
    await expect(runner.undo()).resolves.toEqual({ ok: true, cancelled: true })
    expect(queued).toEqual([dj])
  })

  it('ends a transfer whose pass 1 the DJ discarded from the queue, and undo then tells it was cancelled', async () => {
    const saved = { text: null as string | null }
    const { runner, queued, hold, restore, events } = setup({ running: true }, saved)
    await runner.start(plan(), 'rekordbox')
    const dropped = queued.splice(0)
    await runner.discarded('rekordbox', dropped)
    expect(events.at(-1)).toEqual({ phase: 'failed', reason: 'discarded' })
    expect(hold).toHaveBeenLastCalledWith(false)
    expect(JSON.parse(saved.text ?? '{}').run).toBeNull()
    await expect(runner.undo()).resolves.toEqual({ ok: true, cancelled: true })
    expect(restore).not.toHaveBeenCalled()
    await expect(runner.start(plan(), 'rekordbox')).resolves.toBe('started')
  })

  it('takes the rest of pass 1 out of the queue when the DJ discarded part of it', async () => {
    const { runner, queued, events } = setup({ running: true })
    await runner.start(plan(), 'rekordbox')
    const [first] = queued.splice(0, 1)
    await runner.discarded('rekordbox', [first])
    expect(events.at(-1)).toEqual({ phase: 'failed', reason: 'discarded' })
    expect(queued).toEqual([])
  })

  it('ends a transfer discarded after part of pass 1 was written, and keeps it undoable', async () => {
    const saved = { text: null as string | null }
    const { runner, queued, events, enqueued, restore } = setup(
      { copies: [copyAt('first', 2000)] },
      saved,
    )
    await runner.start(plan(), 'rekordbox')
    const [written, ...rest] = queued.splice(0)
    queued.push(...rest)
    await runner.settled('rekordbox', {
      status: 'applied',
      tracks: 1,
      changes: 0,
      notices: [],
      written: [],
      outcomes: [{ id: written.id, applied: true, notices: [] }],
    })
    await runner.discarded('rekordbox', queued.splice(0))
    expect(events.at(-1)).toEqual({ phase: 'failed', reason: 'discarded', wrote: true, landed: 1 })
    expect(enqueued).toHaveLength(1)
    expect(JSON.parse(saved.text ?? '{}').run).toBeNull()
    await expect(runner.undo()).resolves.toEqual({ ok: true })
    expect(restore).toHaveBeenCalledWith('rekordbox', 'first')
  })

  // A batch under way may have written some of what the discard took.
  it('ends a transfer discarded while a batch was being written, as one that may have written', async () => {
    const saved = { text: null as string | null }
    const { runner, queued, events, batch } = setup({}, saved)
    await runner.start(plan(), 'rekordbox')
    batch.busy = true
    await runner.discarded('rekordbox', queued.splice(0))
    expect(events.at(-1)).toEqual({ phase: 'failed', reason: 'discarded', wrote: true })
    expect(JSON.parse(saved.text ?? '{}').run).toBeNull()
  })

  // The DJ threw away what waited, or put a copy back: building on what is left would make
  // playlists in a library the DJ just restored.
  it('ends a transfer whose pass 2 the DJ discarded, so nothing more is queued', async () => {
    const { runner, queued, events, enqueued, apply } = setup({ copies: [copyAt('first', 2000)] })
    await runner.start(
      plan({ playlists: [{ path: ['Peak'], tracks: ['/m/a.mp3'], replaces: false }] }),
      'rekordbox',
    )
    await apply('rekordbox')
    expect(enqueued).toHaveLength(2)
    await runner.discarded('rekordbox', queued.splice(0))
    expect(events.at(-1)).toEqual({ phase: 'failed', reason: 'discarded', wrote: true, landed: 2 })
    expect(enqueued).toHaveLength(2)
    expect(runner.running()).toBe(false)
  })

  it('ends a transfer whose program was restored while it had nothing queued', async () => {
    const { runner, queued, events } = setup({ copies: [copyAt('first', 2000)] })
    await runner.start(plan(), 'rekordbox')
    await runner.cleared('traktor')
    expect(events).not.toContainEqual(expect.objectContaining({ phase: 'failed' }))
    await runner.cleared('rekordbox')
    expect(events.at(-1)).toMatchObject({ phase: 'failed', reason: 'discarded' })
    expect(queued).toEqual([])
    expect(runner.running()).toBe(false)
  })

  it('ignores a discard of another program or of ops that are not its own', async () => {
    const saved = { text: null as string | null }
    const { runner, queued, events } = setup({ running: true }, saved)
    await runner.start(plan(), 'rekordbox')
    await runner.discarded('traktor', [...queued])
    const dj: QueueOp = {
      id: 'dj',
      kind: 'cues',
      contentId: 'z',
      path: '/m/z.mp3',
      label: 'z',
      wanted: [],
      fingerprint: 'f',
    }
    await runner.discarded('rekordbox', [dj])
    expect(events).not.toContainEqual({ phase: 'failed', reason: 'discarded' })
    expect(queued).toHaveLength(2)
    expect(JSON.parse(saved.text ?? '{}').run).not.toBeNull()
  })

  it('ends a transfer whose pass 1 the DJ took out of the queue op by op, so another can start', async () => {
    const saved = { text: null as string | null }
    const { runner, queued, hold, restore, events } = setup({ running: true }, saved)
    await runner.start(plan(), 'rekordbox')
    const [one, two] = queued.splice(0)
    queued.push(two)
    await runner.dropped('rekordbox', one)
    expect(events).not.toContainEqual({ phase: 'failed', reason: 'discarded' })
    expect(queued).toEqual([two])
    queued.splice(0)
    await runner.dropped('rekordbox', two)
    expect(events.at(-1)).toEqual({ phase: 'failed', reason: 'discarded' })
    expect(hold).toHaveBeenLastCalledWith(false)
    expect(JSON.parse(saved.text ?? '{}').run).toBeNull()
    await expect(runner.undo()).resolves.toEqual({ ok: true, cancelled: true })
    expect(restore).not.toHaveBeenCalled()
    await expect(runner.start(plan(), 'rekordbox')).resolves.toBe('started')
  })

  it('goes on to pass 2 once the DJ took out of the queue what was left of a pass 1 that wrote', async () => {
    const { runner, queued, enqueued, events, w } = setup({ running: true })
    await runner.start(plan(), 'rekordbox')
    const [track, cues] = queued.splice(0)
    queued.push(cues)
    w.library['/m/b.mp3'] = 'b9'
    await runner.settled('rekordbox', {
      status: 'applied',
      tracks: 1,
      changes: 0,
      notices: [],
      written: [],
      outcomes: [{ id: track.id, applied: true, notices: [] }],
    })
    queued.splice(0)
    await runner.dropped('rekordbox', cues)
    expect(events).not.toContainEqual({ phase: 'failed', reason: 'discarded' })
    expect(enqueued).toHaveLength(2)
    expect(enqueued[1]).toMatchObject([{ kind: 'cues', contentId: 'b9', path: '/m/b.mp3' }])
  })

  it('finishes once the DJ took the last op of pass 2 out of the queue', async () => {
    const { runner, queued, apply, events } = setup({ running: true })
    await runner.start(plan(), 'rekordbox')
    await apply('rekordbox')
    const [cues] = queued.splice(0)
    await runner.dropped('rekordbox', cues)
    expect(events.at(-1)).toMatchObject({ phase: 'done', tracks: 2, failed: [] })
  })

  // The DJ took them out on purpose: «could not be written» would blame the program for it.
  it('does not list as not written the ops the writer answered cancelled', async () => {
    const { runner, apply, events } = setup()
    await runner.start(plan(), 'rekordbox')
    await apply('rekordbox', (op) =>
      op.kind === 'cues' ? { applied: false, reason: 'cancelled' } : {},
    )
    await apply('rekordbox')
    expect(events.at(-1)).toMatchObject({ phase: 'done', tracks: 1, failed: [], notFound: [] })
  })

  it('does not look for a new track whose add the writer answered cancelled', async () => {
    const { runner, apply, events } = setup()
    await runner.start(plan(), 'rekordbox')
    await apply('rekordbox', (op) =>
      op.kind === 'track' ? { applied: false, reason: 'cancelled' } : {},
    )
    expect(events.at(-1)).toMatchObject({ phase: 'done', tracks: 1, failed: [], notFound: [] })
  })

  // A batch under way may have written the op before it was taken out; its outcome tells.
  it('goes on with a transfer whose ops were taken out while a batch was being written', async () => {
    const saved = { text: null as string | null }
    const { runner, queued, events, batch } = setup({}, saved)
    await runner.start(plan(), 'rekordbox')
    batch.busy = true
    for (const op of queued.splice(0)) await runner.dropped('rekordbox', op)
    expect(events).not.toContainEqual({ phase: 'failed', reason: 'discarded' })
    expect(JSON.parse(saved.text ?? '{}').run).not.toBeNull()
  })

  it('ends a transfer whose every op of pass 1 the writer answered cancelled', async () => {
    const saved = { text: null as string | null }
    const { runner, queued, enqueued, events, restore } = setup({ running: true }, saved)
    await runner.start(plan(), 'rekordbox')
    const ops = queued.splice(0)
    await runner.settled('rekordbox', {
      status: 'applied',
      tracks: 0,
      changes: 0,
      notices: [],
      written: [],
      outcomes: ops.map((op) => ({
        id: op.id,
        applied: false,
        reason: 'cancelled' as const,
        notices: [],
      })),
    })
    expect(events.at(-1)).toEqual({ phase: 'failed', reason: 'discarded' })
    expect(enqueued).toHaveLength(1)
    expect(JSON.parse(saved.text ?? '{}').run).toBeNull()
    await expect(runner.undo()).resolves.toEqual({ ok: true, cancelled: true })
    expect(restore).not.toHaveBeenCalled()
  })

  // Ops gone from the queue may have been written with the outcome not heard yet, so a
  // transfer is only cancelled while every op of pass 1 still waits.
  it('does not cancel a transfer whose pass 1 left the queue unheard when no copy is listed', async () => {
    const saved = { text: null as string | null }
    const { runner, queued, restore } = setup({}, saved)
    await runner.start(plan(), 'rekordbox')
    queued.splice(0)
    await expect(runner.undo()).resolves.toEqual({ ok: false, reason: 'not-found' })
    expect(restore).not.toHaveBeenCalled()
    expect(JSON.parse(saved.text ?? '{}').run).not.toBeNull()
  })

  // The queue tells the runner of the batch only after undo's turn, so wrote is not set yet.
  it('does not cancel a transfer whose pass 1 landed while undo waited for the batch', async () => {
    const { runner, queued, restore, batch } = setup()
    await runner.start(plan(), 'rekordbox')
    let land = () => {}
    batch.writing = new Promise((resolve) => {
      land = resolve
    })
    const undone = runner.undo()
    await Promise.resolve()
    const written = queued.splice(0)
    const heard = runner.settled('rekordbox', {
      status: 'applied',
      tracks: 2,
      changes: 0,
      notices: [],
      written: [],
      outcomes: written.map((op) => ({ id: op.id, applied: true, notices: [] })),
    })
    land()
    await expect(undone).resolves.toEqual({ ok: false, reason: 'not-found' })
    await heard
    expect(restore).not.toHaveBeenCalled()
  })

  // Written while Surco was closed, pass 1's outcomes are never heard on the next start.
  it('does not cancel a transfer resumed after pass 1 was written while Surco was closed', async () => {
    const saved = { text: null as string | null }
    const first = setup({}, saved)
    await first.runner.start(plan(), 'rekordbox')
    const next = setup({ library: { ...first.w.library, '/m/b.mp3': 'b9' } }, saved)
    await next.runner.resume()
    await expect(next.runner.undo()).resolves.toEqual({ ok: false, reason: 'not-found' })
    expect(next.restore).not.toHaveBeenCalled()
  })

  // A copy listed only after the transfer ended was taken for a later write: restoring it would
  // say undone and leave the transfer's tracks and playlists in the program.
  it('never takes a copy listed after it ended for the one its first write took', async () => {
    const { runner, apply, w, restore, events } = setup()
    await runner.start(plan(), 'rekordbox')
    await apply('rekordbox')
    await apply('rekordbox')
    expect(events.at(-1)).toMatchObject({ phase: 'done' })
    w.copies = [copyAt('later', 5000)]
    await expect(runner.undo()).resolves.toEqual({ ok: false, reason: 'not-found' })
    expect(restore).not.toHaveBeenCalled()
  })

  // A listing that failed when it ended told nothing: the copy may well be there.
  it('looks for its copy again at Deshacer when the copies could not be listed as it ended', async () => {
    const { runner, apply, w, deps, restore } = setup()
    await runner.start(plan(), 'rekordbox')
    w.copies = [copyAt('first', 2000)]
    const copies = deps.copies
    deps.copies = async () => {
      throw new Error('busy')
    }
    await apply('rekordbox')
    await apply('rekordbox')
    deps.copies = copies
    await expect(runner.undo()).resolves.toEqual({ ok: true })
    expect(restore).toHaveBeenCalledWith('rekordbox', 'first')
  })

  it('never takes a copy listed after it failed for the one its first write took', async () => {
    const { runner, apply, w, restore } = setup({ treeFails: true })
    await runner.start(
      plan({ playlists: [{ path: ['Peak'], tracks: ['/m/a.mp3'], replaces: false }] }),
      'rekordbox',
    )
    await apply('rekordbox')
    w.copies = [copyAt('later', 5000)]
    await expect(runner.undo()).resolves.toEqual({ ok: false, reason: 'not-found' })
    expect(restore).not.toHaveBeenCalled()
  })

  // Its copy pruned by later ones, a transfer that wrote cannot be undone, nor called cancelled.
  it('answers not-found, not cancelled, for a transfer that wrote once its copy is gone', async () => {
    const { runner, apply, queued } = setup()
    await runner.start(plan(), 'rekordbox')
    await apply('rekordbox')
    await expect(runner.undo()).resolves.toEqual({ ok: false, reason: 'not-found' })
    expect(queued).toHaveLength(1)
  })

  // The restore discards the queue itself, inside the same turn as its write; the run ends once
  // the copy is back.
  it('ends a transfer under way once its copy is put back', async () => {
    const saved = { text: null as string | null }
    const { runner, apply, queued, restore, hold } = setup(
      { copies: [copyAt('first', 2000)] },
      saved,
    )
    await runner.start(plan(), 'rekordbox')
    await apply('rekordbox')
    expect(queued).toHaveLength(1)
    await expect(runner.undo()).resolves.toEqual({ ok: true })
    expect(restore).toHaveBeenCalledWith('rekordbox', 'first')
    expect(queued).toEqual([])
    expect(hold).toHaveBeenLastCalledWith(false)
    expect(JSON.parse(saved.text ?? '{}').run).toBeNull()
  })

  // Ended before a restore the DJ refused, the transfer would sit at waiting forever.
  it('keeps a transfer under way going when its copy could not be put back', async () => {
    const saved = { text: null as string | null }
    const { runner, apply, queued, restore, events } = setup(
      { copies: [copyAt('first', 2000)] },
      saved,
    )
    await runner.start(plan(), 'rekordbox')
    await apply('rekordbox')
    restore.mockResolvedValueOnce({ ok: false, reason: 'running' })
    await expect(runner.undo()).resolves.toEqual({ ok: false, reason: 'running' })
    expect(queued).toHaveLength(1)
    expect(runner.running()).toBe(true)
    await apply('rekordbox')
    expect(events.at(-1)).toMatchObject({ phase: 'done', tracks: 2 })
  })

  // Traktor's built-ins are never replaced, so one of the same name stays beside the new one.
  it('on the next start does not take a playlist that was already there as made by an unheard create', async () => {
    const saved = { text: null as string | null }
    const tree: SourceNode[] = [{ id: 'p9', name: 'Preparation', kind: 'playlist' }]
    const first = setup({ tree }, saved)
    await first.runner.start(
      plan({
        added: [],
        playlists: [
          { path: ['Preparation'], tracks: ['/m/a.mp3'], replaces: false },
          { path: ['Warm'], tracks: ['/m/a.mp3'], replaces: false },
        ],
      }),
      'traktor',
    )
    await first.apply('traktor')
    first.queued.splice(0)
    const next = setup(
      { library: first.w.library, tree: [...tree, { id: 'w1', name: 'Warm', kind: 'playlist' }] },
      saved,
    )
    await next.runner.resume()
    expect(next.events.at(-1)).toMatchObject({
      phase: 'done',
      playlists: 1,
      failedPlaylists: ['Preparation'],
    })
  })

  // The queue pill and a cue save open their own moment, so pass 1 may land under 'queue'.
  it('undo restores the first copy since the start whatever moment took it', async () => {
    const copy = (id: string, takenAt: number, reason: LibraryCopy['reason']): LibraryCopy => ({
      id,
      collectionPath: '/rb/master.db',
      takenAt,
      reason,
      files: [],
    })
    const { runner, apply, restore } = setup({
      copies: [copy('pill', 1500, 'queue'), copy('before', 500, 'transfer')],
    })
    await runner.start(plan(), 'rekordbox')
    await apply('rekordbox')
    await apply('rekordbox')
    await expect(runner.undo()).resolves.toEqual({ ok: true })
    expect(restore).toHaveBeenCalledWith('rekordbox', 'pill')
  })

  it('on the next start reads the tree to tell whether an unheard delete landed', async () => {
    for (const landed of [true, false]) {
      const saved = { text: null as string | null }
      const tree: SourceNode[] = [{ id: 'p9', name: 'Peak', kind: 'playlist' }]
      const first = setup({ tree }, saved)
      await first.runner.start(
        plan({ playlists: [{ path: ['Peak'], tracks: ['/m/a.mp3'], replaces: true }] }),
        'engine',
      )
      await first.apply('engine')
      first.queued.splice(0)
      const next = setup({ library: first.w.library, tree: landed ? [] : tree }, saved)
      await next.runner.resume()
      expect(edits(next.enqueued[0] ?? [])).toEqual(
        landed
          ? [
              {
                kind: 'create',
                parentId: 'root',
                name: 'Peak',
                folder: false,
                tracks: [{ paths: ['/m/a.mp3'] }],
                repeats: true,
              },
            ]
          : [],
      )
      if (!landed)
        expect(next.events.at(-1)).toMatchObject({ phase: 'done', failedPlaylists: ['Peak'] })
    }
  })

  it('on the next start takes an unheard folder from the tree, so what goes in it is still made', async () => {
    const saved = { text: null as string | null }
    const first = setup({}, saved)
    await first.runner.start(
      plan({ playlists: [{ path: ['Club', 'Peak'], tracks: ['/m/a.mp3'], replaces: false }] }),
      'traktor',
    )
    await first.apply('traktor')
    await first.apply('traktor')
    first.queued.splice(0)
    const next = setup(
      {
        library: first.w.library,
        tree: [{ id: 'f7', name: 'Club', kind: 'folder', children: [] }],
      },
      saved,
    )
    await next.runner.resume()
    expect(edits(next.enqueued[0])).toEqual([
      {
        kind: 'create',
        parentId: 'f7',
        name: 'Peak',
        folder: false,
        tracks: [{ paths: ['/m/a.mp3'] }],
        repeats: true,
      },
    ])
  })

  // Engine reads a list with nothing in it yet as a playlist, and that is what a folder it
  // made is until the playlists inside it are.
  it('on the next start takes an unheard Engine folder that reads as an empty list', async () => {
    const saved = { text: null as string | null }
    const first = setup({}, saved)
    await first.runner.start(
      plan({ playlists: [{ path: ['Club', 'Peak'], tracks: ['/m/a.mp3'], replaces: false }] }),
      'engine',
    )
    await first.apply('engine')
    await first.apply('engine')
    first.queued.splice(0)
    const next = setup(
      {
        library: first.w.library,
        tree: [{ id: '7', name: 'Club', kind: 'playlist', count: 0 }],
      },
      saved,
    )
    await next.runner.resume()
    expect(edits(next.enqueued[0])).toMatchObject([
      { kind: 'create', parentId: '7', name: 'Peak', folder: false },
    ])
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
        copy('other', 900, 'cues'),
      ],
    })
    await runner.start(plan(), 'rekordbox')
    await apply('rekordbox')
    await apply('rekordbox')
    await expect(runner.undo()).resolves.toEqual({ ok: true })
    expect(restore).toHaveBeenCalledWith('rekordbox', 'first')
  })

  // Copias keeps only the last few: once the transfer's own copy is pruned, the oldest left
  // since the start is a later one, and putting it back would keep what the transfer wrote.
  it('undo puts back the copy the first write took, and nothing else once it is pruned', async () => {
    const { runner, apply, restore, w } = setup({ copies: [copyAt('first', 2000)] })
    await runner.start(plan(), 'rekordbox')
    await apply('rekordbox')
    w.copies = [copyAt('later', 3000), copyAt('latest', 4000)]
    await apply('rekordbox')
    await expect(runner.undo()).resolves.toEqual({ ok: false, reason: 'not-found' })
    expect(restore).not.toHaveBeenCalled()
  })

  it('undo puts back the copy the first write took while it is still kept', async () => {
    const { runner, apply, restore, w } = setup({ copies: [copyAt('first', 2000)] })
    await runner.start(plan(), 'rekordbox')
    await apply('rekordbox')
    w.copies = [copyAt('later', 3000), copyAt('first', 2000)]
    await apply('rekordbox')
    await expect(runner.undo()).resolves.toEqual({ ok: true })
    expect(restore).toHaveBeenCalledWith('rekordbox', 'first')
  })

  // A failed run kept would answer busy to every new transfer until Surco restarts.
  it('a failed transfer that wrote stays undoable without holding up the next one', async () => {
    const { runner, apply, restore, events, queued } = setup({
      treeFails: true,
      copies: [copyAt('first', 2000)],
    })
    await runner.start(
      plan({ playlists: [{ path: ['Peak'], tracks: ['/m/a.mp3'], replaces: false }] }),
      'rekordbox',
    )
    await apply('rekordbox')
    expect(events.at(-1)).toEqual({ phase: 'failed', reason: 'unreadable', wrote: true, landed: 2 })
    expect(runner.running()).toBe(false)
    expect(queued).toEqual([])
    await expect(runner.undo()).resolves.toEqual({ ok: true })
    expect(restore).toHaveBeenCalledWith('rekordbox', 'first')
  })

  it('a failed transfer that wrote nothing is cleared, its ops out of the queue', async () => {
    const saved = { text: null as string | null }
    const { runner, events, queued } = setup({ copies: [copyAt('first', 2000)] }, saved)
    await runner.start(plan(), 'rekordbox')
    await runner.settled('rekordbox', { status: 'refused', reason: 'backup-failed' })
    expect(events.at(-1)).toEqual({ phase: 'failed', reason: 'backup-failed' })
    expect(queued).toEqual([])
    expect(JSON.parse(saved.text ?? '{}').run).toBeNull()
    await expect(runner.undo()).resolves.toEqual({ ok: false, reason: 'not-found' })
    await expect(runner.start(plan(), 'rekordbox')).resolves.toBe('started')
  })

  // Without the transfer the queue would have kept the DJ's save to try again; a transfer that
  // took its place and then could not write must not lose it.
  describe("the DJ's own queued change a failed transfer took the place of", () => {
    const dj: QueueOp = {
      id: 'dj',
      kind: 'cues',
      contentId: 'a1',
      path: '/m/a.mp3',
      label: 'a',
      wanted: [],
      fingerprint: 'fp-a',
    }

    it('waits in the queue again once the write was refused', async () => {
      const { runner, queued } = setup()
      queued.push(dj)
      await runner.start(plan(), 'rekordbox')
      await runner.settled('rekordbox', { status: 'refused', reason: 'backup-failed' })
      expect(queued).toEqual([dj])
    })

    it('waits in the queue again once the write threw', async () => {
      const { runner, queued } = setup()
      queued.push(dj)
      await runner.start(plan(), 'rekordbox')
      await runner.settled('rekordbox', 'threw')
      expect(queued).toEqual([dj])
    })

    it('stays out once the transfer wrote in its place', async () => {
      const { runner, queued, apply } = setup()
      queued.push(dj)
      await runner.start(plan(), 'rekordbox')
      await apply('rekordbox')
      await runner.settled('rekordbox', { status: 'refused', reason: 'backup-failed' })
      expect(queued).toEqual([])
    })

    it('stays out once the DJ discarded the queue', async () => {
      const { runner, queued } = setup()
      queued.push(dj)
      await runner.start(plan(), 'rekordbox')
      await runner.cleared('rekordbox')
      expect(queued).toEqual([])
    })
  })

  // Llevar reads every track's tags before it queues anything, 94 s for 8.000 in rekordbox: what
  // the queue tells meanwhile is about what it held before, never about the run being made.
  describe('a queue event heard while a start still reads its tracks', () => {
    const slowStart = () => {
      const world = setup({ copies: [copyAt('later', 5000)] })
      let release = (): void => {}
      const reading = new Promise<void>((resolve) => {
        release = resolve
      })
      const meta = world.deps.meta
      world.deps.meta = async (path) => {
        await reading
        return meta(path)
      }
      return { ...world, release }
    }

    it('does not end the run when the DJ discarded the queue', async () => {
      const { runner, events, queued, release } = slowStart()
      const started = runner.start(plan(), 'rekordbox')
      const cleared = runner.cleared('rekordbox')
      release()
      await started
      await cleared
      expect(events).not.toContainEqual({ phase: 'failed', reason: 'discarded' })
      expect(runner.running()).toBe(true)
      expect(queued).toHaveLength(2)
    })

    it('does not take a write that threw as its own, nor a copy taken after it', async () => {
      const { runner, events, release, restore } = slowStart()
      const started = runner.start(plan(), 'rekordbox')
      const threw = runner.settled('rekordbox', 'threw')
      release()
      await started
      await threw
      expect(events.map((e) => e.phase)).not.toContain('failed')
      await expect(runner.undo()).resolves.toEqual({ ok: true, cancelled: true })
      expect(restore).not.toHaveBeenCalled()
    })
  })

  it('takes a write that threw as one that may have written', async () => {
    const { runner, events } = setup({ copies: [copyAt('first', 2000)] })
    await runner.start(plan(), 'rekordbox')
    await runner.settled('rekordbox', 'threw')
    expect(events.at(-1)).toEqual({ phase: 'failed', reason: 'write-failed', wrote: true })
    expect(runner.running()).toBe(false)
  })

  it('has nothing to undo when the transfer wrote nothing', async () => {
    const { runner, restore } = setup()
    await expect(runner.undo()).resolves.toEqual({ ok: false, reason: 'not-found' })
    expect(restore).not.toHaveBeenCalled()
  })
})
