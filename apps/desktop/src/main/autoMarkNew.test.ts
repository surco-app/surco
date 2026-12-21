import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DropInput, DropProposal, DropTaste } from '../shared/autoCue'
import { type CueFlow, MANUAL_CUE_FLOW, MIX_IN, normalizeCueFlows } from '../shared/cueFlows'
import type { DjProgram } from '../shared/djProgram'
import { gridReviewKey, reviewedAudioOf } from '../shared/gridReview'
import { type ProposalRefusal, refusalTrackOf } from '../shared/proposalRefusals'
import type { RekordboxQueueState, SurcoGrid, TrackCues } from '../shared/types'
import { type AutoMarkDeps, markPending, settleMarks } from './autoMarkNew'
import { createAutoMarkPending } from './autoMarkPending'
import type { CueSource } from './cueSource'
import type { QueueStore } from './rekordboxQueue'
import type { CuesOp, OpOutcome, QueueOp } from './rekordboxQueueOps'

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
const bar = (n: number) => n * 2000
const WORDS = new Uint16Array(3000)
const EMPTY: RekordboxQueueState = { tracks: 0, changes: 0, items: [] }
const PATH = '/music/Artist - Song.aiff'

const read = (over: Partial<TrackCues> = {}): TrackCues => ({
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
  ...over,
})

function setup(
  program: DjProgram,
  over: {
    read?: TrackCues | null
    surco?: SurcoGrid | null
    djCues?: boolean
    trackOf?: string | undefined
    ambiguous?: string[]
    queuedOps?: QueueOp[]
    busy?: boolean
    cuesOp?: CuesOp
    unsaved?: string[]
    enabled?: boolean
    activeCueFlow?: string
    cueFlows?: CueFlow[]
    state?: RekordboxQueueState
    ownAnalysed?: string[]
    audioReviewed?: Record<string, string>
    refused?: ProposalRefusal[]
  } = {},
) {
  const pending = createAutoMarkPending(memoryStore())
  pending.add([{ path: PATH, program }])
  const source = {
    trackCues: vi.fn(async () =>
      over.read !== undefined
        ? over.read
        : program === 'rekordbox' && (over.ownAnalysed ?? []).includes('101')
          ? read({ ownAnalysed: true })
          : read(),
    ),
    waveDetail: vi.fn(async () => WORDS),
    dropInput: vi.fn(async () => ({ grid: GRID, phrases: [], words: WORDS })),
    surcoGrid: vi.fn(async () => over.surco ?? null),
    ...(over.djCues === undefined ? {} : { djCues: vi.fn(async () => over.djCues as boolean) }),
  } as unknown as CueSource
  const queue = {
    enqueue: vi.fn(),
    queuedOps: vi.fn(() => over.queuedOps ?? []),
    cuesOp: vi.fn(() => over.cuesOp),
    state: vi.fn(() => over.state ?? EMPTY),
    busy: vi.fn(() => over.busy ?? false),
    applyQuietly: vi.fn(),
  }
  const provisional = { add: vi.fn() }
  const deps: AutoMarkDeps = {
    enabled: () => over.enabled ?? true,
    settings: () => ({
      activeCueFlow: over.activeCueFlow ?? MIX_IN.id,
      cueFlows: over.cueFlows ?? normalizeCueFlows(undefined),
      cueQuantize: 'bar',
      cueLettersByTime: false,
    }),
    pending,
    tracksOf: vi.fn(async (paths: string[]) => {
      const id = 'trackOf' in over ? over.trackOf : '101'
      return {
        found: new Map(id === undefined ? [] : paths.map((p) => [p, id])),
        ambiguous: new Set(over.ambiguous ?? []),
      }
    }),
    exists: vi.fn(async () => true),
    source: () => source,
    queue: () => queue,
    taste: () => null,
    refused: () => over.refused ?? [],
    unsaved: () => new Set(over.unsaved ?? []),
    reviews: () => ({
      entries: [],
      accepted: {},
      ...(over.audioReviewed ? { audioReviewed: over.audioReviewed } : {}),
    }),
    provisional,
    newId: () => 'op-1',
  }
  return { deps, pending, source, queue, provisional }
}

beforeEach(() => {
  dropProposals.mockReset().mockReturnValue([{ ms: bar(64), sure: true, quietBars: 8 }])
})

describe('markPending', () => {
  it('marks an unanalysed rekordbox track on Surco’s grid as provisional, so rekordbox’s own grid moves the cues later', async () => {
    const { deps, pending, queue, provisional } = setup('rekordbox', {
      read: read({ analysed: false, grid: [] }),
      surco: { bpm: 120, grid: GRID, words: WORDS },
    })
    await markPending('rekordbox', deps)
    expect(queue.enqueue).toHaveBeenCalledTimes(1)
    const [[ops]] = queue.enqueue.mock.calls as unknown as [[CuesOp[]]]
    expect(ops).toHaveLength(1)
    expect(ops[0]).toMatchObject({
      id: 'op-1',
      kind: 'cues',
      contentId: '101',
      path: PATH,
      label: 'Artist - Song',
      fingerprint: 'fp-1',
      provisional: true,
    })
    expect(ops[0].wanted?.length).toBeGreaterThan(0)
    expect(provisional.add).toHaveBeenCalledWith({
      contentId: '101',
      label: 'Artist - Song',
      wanted: ops[0].wanted,
    })
    expect(pending.of('rekordbox')[0].opId).toBe('op-1')
    expect(queue.applyQuietly).toHaveBeenCalledTimes(1)
  })

  it('analyses in the background at low priority, so what the DJ opens in the editor is measured first', async () => {
    const unanalysed = setup('rekordbox', {
      read: read({ analysed: false, grid: [] }),
      surco: { bpm: 120, grid: GRID, words: WORDS },
    })
    await markPending('rekordbox', unanalysed.deps)
    expect(unanalysed.source.surcoGrid).toHaveBeenCalledWith('101', 'low')
    const analysed = setup('engine')
    await markPending('engine', analysed.deps)
    expect(analysed.source.dropInput).toHaveBeenCalledWith('101', 'low')
  })

  it('snaps to beats on Surco’s grid, because its bars are only guessed', async () => {
    dropProposals.mockReturnValue([{ ms: bar(64) + 500, sure: true, quietBars: 8 }])
    const { deps, queue } = setup('rekordbox', {
      read: read({ analysed: false, grid: [] }),
      surco: { bpm: 120, grid: GRID, words: WORDS },
    })
    await markPending('rekordbox', deps)
    const [[ops]] = queue.enqueue.mock.calls as unknown as [[CuesOp[]]]
    expect(ops[0].wanted?.map((c) => c.ms)).toContain(bar(64) + 500)
  })

  it('snaps cues to beats on a track Surco analysed itself, because its bars are only guessed', async () => {
    dropProposals.mockReturnValue([{ ms: bar(64) + 500, sure: true, quietBars: 8 }])
    const { deps, queue, provisional } = setup('rekordbox', { ownAnalysed: ['101'] })
    await markPending('rekordbox', deps)
    const [[ops]] = queue.enqueue.mock.calls as unknown as [[CuesOp[]]]
    expect(ops[0].wanted?.map((c) => c.ms)).toContain(bar(64) + 500)
    expect(ops[0].provisional).toBeUndefined()
    expect(provisional.add).not.toHaveBeenCalled()
  })

  it('still snaps to bars on a track rekordbox analysed, so an empty own list changes nothing', async () => {
    dropProposals.mockReturnValue([{ ms: bar(64) + 500, sure: true, quietBars: 8 }])
    const { deps, queue } = setup('rekordbox', { ownAnalysed: ['202'] })
    await markPending('rekordbox', deps)
    const [[ops]] = queue.enqueue.mock.calls as unknown as [[CuesOp[]]]
    expect(ops[0].wanted?.map((c) => c.ms)).not.toContain(bar(64) + 500)
    expect(ops[0].provisional).toBeUndefined()
  })

  it('never takes another program’s track for one Surco analysed in rekordbox', async () => {
    dropProposals.mockReturnValue([{ ms: bar(64) + 500, sure: true, quietBars: 8 }])
    const { deps, queue } = setup('engine', { ownAnalysed: ['101'] })
    await markPending('engine', deps)
    const [[ops]] = queue.enqueue.mock.calls as unknown as [[CuesOp[]]]
    expect(ops[0].wanted?.map((c) => c.ms)).not.toContain(bar(64) + 500)
  })

  // Opened while it waited, a ✕ there answers that break for the track: marked on its own
  // afterwards, it must not get back what the DJ removed.
  it('leaves out what the DJ removed with its ✕ on that track, a second of length either way', async () => {
    dropProposals.mockReturnValue([
      { ms: bar(64), sure: true, quietBars: 8 },
      { ms: bar(128), sure: true, quietBars: 8 },
    ])
    const { deps, queue } = setup('rekordbox', {
      refused: [
        { track: refusalTrackOf('101', 401_000), ms: bar(64) },
        { track: refusalTrackOf('102', 400_000), ms: bar(128) },
      ],
    })
    await markPending('rekordbox', deps)
    const [[ops]] = queue.enqueue.mock.calls as unknown as [[CuesOp[]]]
    const calls = ops[0].wanted?.filter((c) => c.kind === 0).map((c) => c.ms)
    expect(calls).not.toContain(bar(64))
    expect(calls).toContain(bar(128))
  })

  it('marks an analysed track on its program’s grid without calling it provisional', async () => {
    const { deps, queue, provisional } = setup('engine')
    await markPending('engine', deps)
    const [[ops]] = queue.enqueue.mock.calls as unknown as [[CuesOp[]]]
    expect(ops[0].provisional).toBeUndefined()
    expect(provisional.add).not.toHaveBeenCalled()
  })

  // Eternity: rekordbox's grid starts three beats before the music. Marked from the list the
  // start cue lands on the first beat that sounds, so a new track must get the same.
  it('puts the start cue of an analysed track on the first beat that sounds, as marking it from the list does', async () => {
    const opener: CueFlow = {
      id: 'opener',
      name: 'Opener',
      markPoint: true,
      rules: [
        {
          from: 'first-beat',
          direction: 'back',
          bars: 0,
          repeat: 1,
          when: 'always',
          place: 'hot',
          color: { fixed: 32 },
        },
      ],
    }
    const { deps, queue } = setup('rekordbox', {
      read: read({ soundFromMs: 1500 }),
      activeCueFlow: opener.id,
      cueFlows: [...normalizeCueFlows(undefined), opener],
    })
    await markPending('rekordbox', deps)
    const [[ops]] = queue.enqueue.mock.calls as unknown as [[CuesOp[]]]
    expect(ops[0].wanted?.filter((c) => c.kind !== 0).map((c) => c.ms)).toEqual([1500])
  })

  it('waits while the add is still queued, because the program has not got the track yet', async () => {
    const add: QueueOp = {
      id: 't',
      kind: 'track',
      path: PATH,
      label: 'x',
      facts: null,
      wanted: [],
      known: [],
      stamps: {},
      add: true,
    }
    const { deps, pending, queue } = setup('rekordbox', { trackOf: undefined, queuedOps: [add] })
    await markPending('rekordbox', deps)
    expect(queue.enqueue).not.toHaveBeenCalled()
    expect(pending.of('rekordbox')).toHaveLength(1)
  })

  it('drops an entry whose track left the program while its file is still there, so it never waits forever', async () => {
    const { deps, pending, queue } = setup('rekordbox', { trackOf: undefined })
    await markPending('rekordbox', deps)
    expect(deps.exists).toHaveBeenCalledWith(PATH)
    expect(queue.enqueue).not.toHaveBeenCalled()
    expect(pending.all()).toEqual([])
  })

  it('a track on an unplugged drive keeps waiting even when its library reads fine without it', async () => {
    const { deps, pending } = setup('virtualdj', { trackOf: undefined })
    deps.exists = vi.fn(async () => false)
    await markPending('virtualdj', deps)
    expect(deps.exists).toHaveBeenCalledWith(PATH)
    expect(pending.of('virtualdj')).toHaveLength(1)
  })

  it('keeps waiting a track its library holds twice, since there is no one track to mark and dropping it would lose the mark for good', async () => {
    const { deps, pending, queue } = setup('rekordbox', { trackOf: undefined, ambiguous: [PATH] })
    await markPending('rekordbox', deps)
    expect(queue.enqueue).not.toHaveBeenCalled()
    expect(pending.of('rekordbox')).toHaveLength(1)
  })

  it('leaves every track waiting when its program’s library cannot be read, since only a library that was read can show a track is gone', async () => {
    const { deps, pending, queue } = setup('engine')
    deps.tracksOf = async () => {
      throw new Error('Engine disk unplugged')
    }
    await markPending('engine', deps)
    expect(queue.enqueue).not.toHaveBeenCalled()
    expect(pending.of('engine')).toHaveLength(1)
  })

  it('reads the program’s library once for all its waiting tracks, so a long list does not load the main process per track', async () => {
    const { deps, pending, queue } = setup('engine')
    pending.add([{ path: '/music/Other.mp3', program: 'engine' }])
    await markPending('engine', deps)
    expect(deps.tracksOf).toHaveBeenCalledTimes(1)
    expect(deps.tracksOf).toHaveBeenCalledWith([PATH, '/music/Other.mp3'], 'engine')
    expect(queue.enqueue).toHaveBeenCalledTimes(2)
  })

  it('leaves a track the DJ already marked, so their own cues are never overwritten', async () => {
    const { deps, pending, queue } = setup('rekordbox', {
      read: read({ cues: [{ id: 'c', ms: bar(32), kind: 1, color: null }] }),
    })
    await markPending('rekordbox', deps)
    expect(queue.enqueue).not.toHaveBeenCalled()
    expect(pending.all()).toEqual([])
  })

  it('asks Traktor for the DJ’s cues, because its read hides the ones without a button', async () => {
    const { deps, pending, queue } = setup('traktor', { djCues: true })
    await markPending('traktor', deps)
    expect(queue.enqueue).not.toHaveBeenCalled()
    expect(pending.all()).toEqual([])
  })

  it('waits for an unsaved draft, so writing does not throw away what the DJ is editing', async () => {
    const { deps, pending, queue } = setup('rekordbox', { unsaved: ['101'] })
    await markPending('rekordbox', deps)
    expect(queue.enqueue).not.toHaveBeenCalled()
    expect(pending.of('rekordbox')).toHaveLength(1)
  })

  it('waits while cues for the track are already queued', async () => {
    const queued: CuesOp = {
      id: 'q',
      kind: 'cues',
      contentId: '101',
      path: PATH,
      label: 'x',
      fingerprint: 'fp-1',
    }
    const { deps, pending, queue } = setup('rekordbox', { cuesOp: queued })
    await markPending('rekordbox', deps)
    expect(queue.enqueue).not.toHaveBeenCalled()
    expect(pending.of('rekordbox')).toHaveLength(1)
  })

  // Its phrases and grid are of another master: cues placed on them miss the breaks of the file
  // that plays. Analysed again in the program, the track is marked then.
  it('waits for rekordbox to analyse again a track whose analysis is of another audio, writing nothing', async () => {
    const { deps, pending, queue } = setup('rekordbox', {
      read: read({ analysisMs: 389_170, fileMs: 411_340 }),
    })
    await markPending('rekordbox', deps)
    expect(queue.enqueue).not.toHaveBeenCalled()
    expect(pending.of('rekordbox')).toHaveLength(1)
  })

  // Its analysis sits a few frames off the file, edited since: cues placed on it land off the
  // music by as much. Reviewed by the DJ on this file and analysis, it is marked as any track.
  it('waits on a track a few frames off its file until the DJ reviews it', async () => {
    const fine = { analysisMs: 389_170, fileMs: 389_302, format: 'lossless' as const }
    const held = setup('rekordbox', { read: read(fine) })
    await markPending('rekordbox', held.deps)
    expect(held.queue.enqueue).not.toHaveBeenCalled()
    expect(held.pending.of('rekordbox')).toHaveLength(1)
    const reviewed = setup('rekordbox', {
      read: read(fine),
      audioReviewed: {
        [gridReviewKey({ collection: '/c', contentId: '101' })]: reviewedAudioOf(fine),
      },
    })
    await markPending('rekordbox', reviewed.deps)
    expect(reviewed.queue.enqueue).toHaveBeenCalledOnce()
  })

  // rekordbox's marks are read from its own wave, decoding nothing that could give the file's
  // length; waiting on a header that gives none would never end.
  it('marks a track whose file length is not known, rather than waiting on it forever', async () => {
    const { deps, queue } = setup('rekordbox', { read: read({ analysisMs: 389_170 }) })
    await markPending('rekordbox', deps)
    expect(queue.enqueue).toHaveBeenCalledOnce()
  })

  it('waits for Traktor to analyse, since there is no grid to mark on yet', async () => {
    const { deps, pending, queue } = setup('traktor', {
      read: read({ analysed: false, grid: [] }),
      djCues: false,
    })
    await markPending('traktor', deps)
    expect(queue.enqueue).not.toHaveBeenCalled()
    expect(pending.of('traktor')).toHaveLength(1)
  })

  describe('while the track is read and analysed, which can take seconds', () => {
    const meanwhile = (change: (deps: AutoMarkDeps) => void) => {
      const { deps, pending, source, queue, provisional } = setup('rekordbox')
      vi.mocked(source.waveDetail).mockImplementation(async () => {
        change(deps)
        return WORDS
      })
      return { deps, pending, queue, provisional }
    }

    it('queues nothing once the DJ opened the track in the editor, so their draft is not overwritten', async () => {
      const { deps, pending, queue } = meanwhile((deps) => {
        deps.unsaved = () => new Set(['101'])
      })
      await markPending('rekordbox', deps)
      expect(queue.enqueue).not.toHaveBeenCalled()
      expect(pending.of('rekordbox')).toEqual([{ path: PATH, program: 'rekordbox' }])
    })

    it('queues nothing once the DJ queued cues for the track, so theirs are not replaced', async () => {
      const { deps, queue } = meanwhile((deps) => {
        vi.mocked(deps.queue('rekordbox').cuesOp).mockReturnValue({
          id: 'dj',
          kind: 'cues',
          contentId: '101',
          path: PATH,
          label: 'x',
          fingerprint: 'fp-1',
        })
      })
      await markPending('rekordbox', deps)
      expect(queue.enqueue).not.toHaveBeenCalled()
    })

    it('queues nothing once the setting was turned off, since the cues would land with no To review row', async () => {
      const { deps, pending, queue, provisional } = meanwhile((deps) => {
        deps.enabled = () => false
        deps.pending.clearWaiting()
      })
      await markPending('rekordbox', deps)
      expect(queue.enqueue).not.toHaveBeenCalled()
      expect(provisional.add).not.toHaveBeenCalled()
      expect(pending.all()).toEqual([])
    })

    it('queues nothing once the track left the waiting list', async () => {
      const { deps, queue } = meanwhile((deps) => {
        deps.pending.remove(PATH, 'rekordbox')
      })
      await markPending('rekordbox', deps)
      expect(queue.enqueue).not.toHaveBeenCalled()
    })
  })

  it('waits while the queue is halted, so nothing piles on a queue the DJ has to sort out', async () => {
    const { deps, pending, queue } = setup('rekordbox', { state: { ...EMPTY, halted: true } })
    await markPending('rekordbox', deps)
    expect(queue.enqueue).not.toHaveBeenCalled()
    expect(pending.of('rekordbox')).toHaveLength(1)
  })

  it('manual flow drops the entry and writes nothing, since the DJ chose to mark by hand', async () => {
    const { deps, pending, queue } = setup('rekordbox', { activeCueFlow: MANUAL_CUE_FLOW })
    await markPending('rekordbox', deps)
    expect(queue.enqueue).not.toHaveBeenCalled()
    expect(pending.all()).toEqual([])
  })

  it('with the setting off forgets the tracks still waiting, even when it was turned off on another Mac, but keeps the queued ones so they still reach To review', async () => {
    const { deps, pending, queue } = setup('rekordbox', {
      enabled: false,
      queuedOps: [
        { id: 'q', kind: 'cues', contentId: '7', path: '/q.mp3', label: 'q', fingerprint: 'f' },
      ],
    })
    pending.add([{ path: '/q.mp3', program: 'rekordbox' }])
    pending.queued('/q.mp3', 'rekordbox', 'q')
    await markPending('rekordbox', deps)
    expect(queue.enqueue).not.toHaveBeenCalled()
    expect(pending.all().map((m) => m.path)).toEqual(['/q.mp3'])
  })

  it('with the setting off, a mark whose cues were discarded leaves the list, so it is not marked if the setting comes back on months later', async () => {
    const { deps, pending, queue } = setup('rekordbox', { enabled: false })
    pending.queued(PATH, 'rekordbox', 'discarded')
    await markPending('rekordbox', deps)
    expect(queue.enqueue).not.toHaveBeenCalled()
    expect(pending.all()).toEqual([])
  })

  it('forgets a track whose queued cues the DJ undid or saved over, so their undo is not reversed by marking it again', async () => {
    const { deps, pending, queue, source } = setup('rekordbox')
    pending.queued(PATH, 'rekordbox', 'gone')
    await markPending('rekordbox', deps)
    expect(queue.enqueue).not.toHaveBeenCalled()
    expect(source.trackCues).not.toHaveBeenCalled()
    expect(pending.all()).toEqual([])
  })

  it('keeps a queued mark while an apply runs, because the queue drops its ops before they settle', async () => {
    const { deps, pending, queue } = setup('rekordbox', { busy: true })
    pending.queued(PATH, 'rekordbox', 'writing')
    await markPending('rekordbox', deps)
    expect(queue.enqueue).not.toHaveBeenCalled()
    expect(pending.of('rekordbox')[0].opId).toBe('writing')
  })

  it('keeps waiting when the queued add is written while the library is read, so the track found next time is still marked', async () => {
    const add: QueueOp = {
      id: 't',
      kind: 'track',
      path: PATH,
      label: 'x',
      facts: null,
      wanted: [],
      known: [],
      stamps: {},
      add: true,
    }
    const { deps, pending, queue } = setup('rekordbox')
    let written = false
    queue.queuedOps.mockImplementation(() => (written ? [] : [add]))
    deps.tracksOf = async () => {
      written = true
      return { found: new Map(), ambiguous: new Set<string>() }
    }
    await markPending('rekordbox', deps)
    expect(pending.of('rekordbox')).toHaveLength(1)
  })

  it('drops a track where nothing is found, so it is not retried forever', async () => {
    dropProposals.mockReturnValue([])
    const { deps, pending, queue } = setup('rekordbox')
    await markPending('rekordbox', deps)
    expect(queue.enqueue).not.toHaveBeenCalled()
    expect(queue.applyQuietly).not.toHaveBeenCalled()
    expect(pending.all()).toEqual([])
  })

  it('leaves an entry waiting when its read throws, so one bad track does not stop the rest', async () => {
    const { deps, pending, source, queue } = setup('rekordbox')
    pending.add([{ path: '/music/Other.mp3', program: 'rekordbox' }])
    vi.mocked(source.trackCues).mockRejectedValueOnce(new Error('locked'))
    await markPending('rekordbox', deps)
    expect(queue.enqueue).toHaveBeenCalledTimes(1)
    expect(pending.of('rekordbox').find((m) => m.path === PATH)?.opId).toBeUndefined()
    expect(pending.of('rekordbox').find((m) => m.path === '/music/Other.mp3')?.opId).toBe('op-1')
  })

  it('skips an entry already queued, so a track is not marked twice', async () => {
    const { deps, pending, queue, source } = setup('rekordbox', {
      queuedOps: [
        { id: 'earlier', kind: 'cues', contentId: '101', path: PATH, label: 'x', fingerprint: 'f' },
      ],
    })
    pending.queued(PATH, 'rekordbox', 'earlier')
    await markPending('rekordbox', deps)
    expect(source.trackCues).not.toHaveBeenCalled()
    expect(queue.enqueue).not.toHaveBeenCalled()
  })
})

describe('settleMarks', () => {
  const outcome = (over: Partial<OpOutcome> = {}): OpOutcome => ({
    id: 'op-1',
    applied: true,
    notices: [],
    ...over,
  })

  it('settle lists an applied mark in To review, so the DJ checks what Surco marked alone', () => {
    const pending = createAutoMarkPending(memoryStore())
    pending.add([{ path: PATH, program: 'rekordbox' }])
    pending.queued(PATH, 'rekordbox', 'op-1')
    const review = { markedFor: vi.fn() }
    settleMarks('rekordbox', [outcome()], { pending, review })
    expect(review.markedFor).toHaveBeenCalledWith(PATH, 'rekordbox')
    expect(pending.all()).toEqual([])
  })

  it('settle drops a mark the program refused as invalid without listing it, since writing it again would be refused again', () => {
    const pending = createAutoMarkPending(memoryStore())
    pending.add([{ path: PATH, program: 'rekordbox' }])
    pending.queued(PATH, 'rekordbox', 'op-1')
    const review = { markedFor: vi.fn() }
    settleMarks(
      'rekordbox',
      [outcome({ applied: false, notices: [{ code: 'cues-invalid', track: 'Song' }] })],
      { pending, review },
    )
    expect(review.markedFor).not.toHaveBeenCalled()
    expect(pending.all()).toEqual([])
  })

  it('settle keeps waiting a mark refused because the track’s cues changed, so the next read decides whether the DJ marked it or it still needs marking', () => {
    const pending = createAutoMarkPending(memoryStore())
    pending.add([{ path: PATH, program: 'rekordbox' }])
    pending.queued(PATH, 'rekordbox', 'op-1')
    const review = { markedFor: vi.fn() }
    settleMarks(
      'rekordbox',
      [outcome({ applied: false, notices: [{ code: 'cues-changed', track: 'Song' }] })],
      { pending, review },
    )
    expect(review.markedFor).not.toHaveBeenCalled()
    expect(pending.all()).toEqual([{ path: PATH, program: 'rekordbox' }])
  })

  it('settle ignores outcomes of ops it did not queue', () => {
    const pending = createAutoMarkPending(memoryStore())
    pending.add([{ path: PATH, program: 'rekordbox' }])
    pending.queued(PATH, 'rekordbox', 'op-1')
    const review = { markedFor: vi.fn() }
    settleMarks('rekordbox', [outcome({ id: 'other' })], { pending, review })
    expect(review.markedFor).not.toHaveBeenCalled()
    expect(pending.all()).toHaveLength(1)
  })
})
