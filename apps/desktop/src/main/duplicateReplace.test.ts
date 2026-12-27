import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { ActivityEvent, LibraryReplaceOutcome } from '../shared/types'
import { createActivity } from './activity'

vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('./settings', () => ({ getSettings: () => ({ traktorNmlPath: '' }) }))

import {
  libraryOutcomes,
  type MeasuredPair,
  outcomeOf,
  type PairMeasure,
  type ReplaceDuplicatesDeps,
  type ReplacePair,
  replaceDuplicates,
  seratoDuplicateStep,
  traktorDuplicateStep,
  virtualdjDuplicateStep,
} from './duplicateReplace'
import { createReplacedStore } from './replacedStore'

const PAIR: ReplacePair = { from: '/m/old.aiff', to: '/m/keep.aiff', shared: false }
const SHARED: ReplacePair = { from: '/m/same.aiff', to: '/m/same2.aiff', shared: true }
const MEASURE: PairMeasure = {
  shift: { moved: 120 },
  replaceAudio: { oldShiftMs: 0, newShiftMs: 0, sampleRateHz: 44100 },
}

const step = (outcome: LibraryReplaceOutcome) =>
  vi.fn(async (pairs: unknown[]) => pairs.map(() => outcome))
// A writer that moves every pair as a Replace, so it takes each one's measure first.
const moving = (outcome: LibraryReplaceOutcome) =>
  vi.fn(async (pairs: MeasuredPair[]) => {
    for (const pair of pairs) await pair.measure?.()
    return pairs.map(() => outcome)
  })

function deps(over: Partial<ReplaceDuplicatesDeps> = {}): ReplaceDuplicatesDeps {
  return {
    libraries: { rekordbox: step('repointed') },
    usedByLibrary: vi.fn().mockResolvedValue(false),
    trash: vi.fn().mockResolvedValue('trash'),
    serial: (task) => task(),
    warn: vi.fn(),
    ...over,
  }
}

describe('replaceDuplicates', () => {
  it('moves every enabled library to the kept copy before trashing the removed file', async () => {
    const calls: string[] = []
    const d = deps({
      libraries: {
        rekordbox: vi.fn(async () => {
          calls.push('rekordbox')
          return ['repointed' as const]
        }),
        traktor: vi.fn(async () => {
          calls.push('traktor')
          return ['replaced' as const]
        }),
        engine: vi.fn(async () => {
          calls.push('engine')
          return ['none' as const]
        }),
      },
      usedByLibrary: vi.fn(async () => {
        calls.push('used')
        return false
      }),
      trash: vi.fn(async () => {
        calls.push('trash')
        return 'trash' as const
      }),
    })
    expect(await replaceDuplicates([PAIR], d)).toEqual([
      {
        from: PAIR.from,
        rekordbox: 'repointed',
        traktor: 'replaced',
        engine: 'none',
        fileTrashed: true,
        keptForLibrary: false,
      },
    ])
    expect(calls).toEqual(['traktor', 'rekordbox', 'engine', 'used', 'trash'])
    expect(d.libraries.rekordbox).toHaveBeenCalledWith([{ from: PAIR.from, to: PAIR.to }])
  })

  // Decoding costs seconds a pair, and only a writer knows, once it has read its library, which
  // pairs it moves as a Replace: each pair carries its measure for the writer to take.
  it('measures a pair only when a library takes its measure', async () => {
    const measure = vi.fn(async () => MEASURE)
    const d = deps({
      measure,
      libraries: { rekordbox: step('repointed'), serato: step('replaced') },
    })
    await replaceDuplicates([PAIR], d)
    expect(measure).not.toHaveBeenCalled()
  })

  // Every library moves its row by the same shift, so the pair is decoded once however many
  // libraries ask, and pairs one after the other so a review never starves the analyses.
  it('decodes each pair once, one pair at a time, however many libraries take its measure', async () => {
    const other: ReplacePair = { from: '/m/old2.aiff', to: '/m/keep2.aiff', shared: false }
    let running = 0
    let most = 0
    const measure = vi.fn(async () => {
      running += 1
      most = Math.max(most, running)
      await new Promise((resolve) => setTimeout(resolve, 5))
      running -= 1
      return MEASURE
    })
    const seen: PairMeasure[] = []
    const taking = vi.fn(async (pairs: MeasuredPair[]) => {
      const found = await Promise.all(pairs.map((p) => p.measure?.()))
      seen.push(...(found as PairMeasure[]))
      return pairs.map(() => 'repointed' as const)
    })
    const d = deps({ measure, libraries: { rekordbox: taking, engine: taking } })
    await replaceDuplicates([PAIR, SHARED, other], d)
    expect(measure.mock.calls).toEqual([
      [{ from: PAIR.from, to: PAIR.to }],
      [{ from: other.from, to: other.to }],
    ])
    expect(most).toBe(1)
    expect(seen).toEqual([MEASURE, MEASURE, MEASURE, MEASURE])
  })

  // Counting the kept file's samples decodes it whole, and only Engine DJ and VirtualDJ store
  // the count: it is taken when such a library asks, once per pair, never beside another decode.
  it("counts the kept file's samples only when a library asks, once, one decode at a time", async () => {
    let running = 0
    let most = 0
    const decode = <T>(value: T) =>
      vi.fn(async () => {
        running += 1
        most = Math.max(most, running)
        await new Promise((resolve) => setTimeout(resolve, 5))
        running -= 1
        return value
      })
    const measure = decode(MEASURE)
    const countSamples = decode(44100 * 61)
    const counting = vi.fn(async (pairs: MeasuredPair[]) => {
      await Promise.all(pairs.map((p) => Promise.all([p.measure?.(), p.samples?.()])))
      return pairs.map(() => 'repointed' as const)
    })
    const other: ReplacePair = { from: '/m/old2.aiff', to: '/m/keep2.aiff', shared: false }
    await replaceDuplicates(
      [PAIR, other],
      deps({ measure, countSamples, libraries: { engine: counting, virtualdj: counting } }),
    )
    expect(countSamples.mock.calls).toEqual([[PAIR.to], [other.to]])
    expect(most).toBe(1)
  })

  it('counts no samples when only libraries that do not store them move the pair', async () => {
    const countSamples = vi.fn(async () => 1)
    await replaceDuplicates(
      [PAIR],
      deps({
        measure: vi.fn(async () => MEASURE),
        countSamples,
        libraries: { rekordbox: moving('repointed'), traktor: moving('repointed') },
      }),
    )
    expect(countSamples).not.toHaveBeenCalled()
  })

  // A file that cannot be decoded is a Replace's unreadable measure: the row still moves, with
  // its analysis cleared and no cue moved, and the DJ is told.
  it('hands on a measure that failed as unreadable', async () => {
    let found: PairMeasure | undefined
    const d = deps({
      measure: vi.fn().mockRejectedValue(new Error('no audio')),
      libraries: {
        rekordbox: async (pairs) => {
          found = await pairs[0].measure?.()
          return ['repointed']
        },
      },
    })
    await replaceDuplicates([PAIR], d)
    expect(found).toEqual({
      shift: { unmoved: 'unreadable' },
      replaceAudio: { oldShiftMs: 0, newShiftMs: 0 },
    })
    expect(d.warn).toHaveBeenCalled()
  })

  // Measured: some Music duplicates are two entries on one file. Trashing it would take the
  // kept copy's audio, and there is nothing for a library to move.
  it('never touches the libraries or the file for a shared file', async () => {
    const d = deps()
    expect(await replaceDuplicates([SHARED], d)).toEqual([
      { from: SHARED.from, fileTrashed: false, keptForLibrary: false },
    ])
    expect(d.libraries.rekordbox).not.toHaveBeenCalled()
    expect(d.trash).not.toHaveBeenCalled()
  })

  // rekordbox and Engine keep the removed copy's track, out of every playlist, so its file
  // is still theirs.
  it.each(['rekordbox', 'engine'] as const)(
    'keeps the file when %s still holds the removed copy',
    async (library) => {
      const d = deps({ libraries: { [library]: step('replaced') } })
      const [r] = await replaceDuplicates([PAIR], d)
      expect(r).toMatchObject({ [library]: 'replaced', fileTrashed: false, keptForLibrary: true })
      expect(d.trash).not.toHaveBeenCalled()
    },
  )

  it('trashes the file when only Traktor replaced the removed copy', async () => {
    const d = deps({ libraries: { traktor: step('replaced') } })
    expect(await replaceDuplicates([PAIR], d)).toEqual([
      { from: PAIR.from, traktor: 'replaced', fileTrashed: true, keptForLibrary: false },
    ])
    expect(d.trash).toHaveBeenCalledWith(PAIR.from)
  })

  // A library left on the removed file would show a missing track if the file went.
  it.each(['skipped', 'failed'] as const)('keeps the file when a library step is %s', async (o) => {
    const d = deps({ libraries: { rekordbox: step('replaced'), engine: step(o) } })
    expect(await replaceDuplicates([PAIR], d)).toEqual([
      {
        from: PAIR.from,
        rekordbox: 'replaced',
        engine: o,
        fileTrashed: false,
        keptForLibrary: true,
      },
    ])
    expect(d.trash).not.toHaveBeenCalled()
  })

  // Serato drops the removed copy's entry when it merges, so nothing there names the file.
  it('trashes a removed copy once Serato has let go of it', async () => {
    const d = deps({ libraries: { serato: step('replaced') } })
    const [result] = await replaceDuplicates([PAIR], d)
    expect(result).toEqual({
      from: PAIR.from,
      serato: 'replaced',
      fileTrashed: true,
      keptForLibrary: false,
    })
    expect(d.trash).toHaveBeenCalledWith(PAIR.from)
  })

  // A crate left on the removed file would play a missing track if the file went.
  it('keeps the file when the Serato step was skipped', async () => {
    const d = deps({ libraries: { serato: step('skipped') } })
    expect(await replaceDuplicates([PAIR], d)).toEqual([
      { from: PAIR.from, serato: 'skipped', fileTrashed: false, keptForLibrary: true },
    ])
    expect(d.trash).not.toHaveBeenCalled()
  })

  it('records a library step that throws as failed and still runs the others', async () => {
    const d = deps({
      libraries: {
        traktor: vi.fn().mockRejectedValue(new Error('boom')),
        rekordbox: step('replaced'),
      },
    })
    const [r] = await replaceDuplicates([PAIR], d)
    expect(r).toMatchObject({ traktor: 'failed', rekordbox: 'replaced', fileTrashed: false })
    expect(d.warn).toHaveBeenCalled()
  })

  it('keeps the file a library still uses afterwards', async () => {
    const d = deps({ usedByLibrary: vi.fn().mockResolvedValue(true) })
    expect(await replaceDuplicates([PAIR], d)).toEqual([
      { from: PAIR.from, rekordbox: 'repointed', fileTrashed: false, keptForLibrary: true },
    ])
    expect(d.trash).not.toHaveBeenCalled()
  })

  it('keeps the file when a library cannot be read to check', async () => {
    const d = deps({ usedByLibrary: vi.fn().mockRejectedValue(new Error('locked')) })
    const [r] = await replaceDuplicates([PAIR], d)
    expect(r).toMatchObject({ fileTrashed: false, keptForLibrary: true })
    expect(d.trash).not.toHaveBeenCalled()
  })

  it('reports a trash that fails without throwing', async () => {
    const d = deps({ trash: vi.fn().mockRejectedValue(new Error('gone')) })
    const [r] = await replaceDuplicates([PAIR], d)
    expect(r).toMatchObject({ fileTrashed: false, keptForLibrary: false })
  })

  it('trashes the file when no library sync is on', async () => {
    const d = deps({ libraries: {} })
    expect(await replaceDuplicates([PAIR], d)).toEqual([
      { from: PAIR.from, fileTrashed: true, keptForLibrary: false },
    ])
  })

  // Conversions and review syncs write the same databases; one at a time.
  it('runs the whole replacement inside the shared library queue', async () => {
    const order: string[] = []
    const d = deps({
      serial: async (task) => {
        order.push('queued')
        const r = await task()
        order.push('released')
        return r
      },
      trash: vi.fn(async () => {
        order.push('trash')
        return 'trash' as const
      }),
    })
    await replaceDuplicates([PAIR], d)
    expect(order).toEqual(['queued', 'trash', 'released'])
  })

  // List review order: the DJ libraries first, then Music lets go, and only then the Trash.
  it('lets Apple Music go between the libraries and the Trash', async () => {
    const calls: string[] = []
    const d = deps({
      libraries: {
        rekordbox: vi.fn(async () => {
          calls.push('rekordbox')
          return ['repointed' as const]
        }),
      },
      usedByLibrary: vi.fn(async () => {
        calls.push('used')
        return false
      }),
      musicStep: vi.fn(async () => {
        calls.push('music')
        return { step: 'removed' as const, playlists: 2 }
      }),
      trash: vi.fn(async () => {
        calls.push('trash')
        return 'trash' as const
      }),
    })
    expect(await replaceDuplicates([PAIR], d)).toEqual([
      {
        from: PAIR.from,
        rekordbox: 'repointed',
        music: 'removed',
        musicPlaylists: 2,
        fileTrashed: true,
        keptForLibrary: false,
      },
    ])
    expect(calls).toEqual(['rekordbox', 'used', 'music', 'trash'])
  })

  // A file Music still points at becomes a dead "!" entry with its playlists stranded.
  it.each(['kept-no-entry', 'ambiguous', 'held', 'mismatch', 'failed'] as const)(
    'keeps the file when Music answers %s',
    async (step) => {
      const d = deps({ musicStep: vi.fn().mockResolvedValue({ step }) })
      expect(await replaceDuplicates([PAIR], d)).toEqual([
        {
          from: PAIR.from,
          rekordbox: 'repointed',
          music: step,
          fileTrashed: false,
          keptForLibrary: false,
          keptForMusic: true,
        },
      ])
      expect(d.trash).not.toHaveBeenCalled()
    },
  )

  it('trashes a file Music never held', async () => {
    const d = deps({ musicStep: vi.fn().mockResolvedValue({ step: 'none' }) })
    expect((await replaceDuplicates([PAIR], d))[0]).toMatchObject({
      music: 'none',
      fileTrashed: true,
    })
  })

  it('keeps the file when the Music step throws', async () => {
    const d = deps({ musicStep: vi.fn().mockRejectedValue(new Error('osascript')) })
    expect((await replaceDuplicates([PAIR], d))[0]).toMatchObject({
      music: 'failed',
      keptForMusic: true,
      fileTrashed: false,
    })
    expect(d.trash).not.toHaveBeenCalled()
  })

  // Music only lets go of a copy whose file is really leaving.
  it('never asks Music when a library keeps the file', async () => {
    const d = deps({ usedByLibrary: vi.fn().mockResolvedValue(true), musicStep: vi.fn() })
    await replaceDuplicates([PAIR], d)
    expect(d.musicStep).not.toHaveBeenCalled()
  })

  it('never asks Music about two paths that may be one file', async () => {
    const d = deps({ musicStep: vi.fn() })
    await replaceDuplicates([SHARED], d)
    expect(d.musicStep).not.toHaveBeenCalled()
  })

  // Music already let go, so the file now sits outside every library: the user has to hear it.
  it('says so when the Trash fails after Music let go', async () => {
    const d = deps({
      musicStep: vi.fn().mockResolvedValue({ step: 'removed', playlists: 0 }),
      trash: vi.fn().mockRejectedValue(new Error('No recoverable trash')),
    })
    expect((await replaceDuplicates([PAIR], d))[0]).toMatchObject({
      music: 'removed',
      fileTrashed: false,
      trashFailed: true,
    })
  })
})

// The kept file may be another download, rip or master, and a Replace onto it would leave the
// track in To review: removing the copy leaves it there the same way, so the DJ checks the cues.
describe('replaceDuplicates in To review', () => {
  async function store() {
    return createReplacedStore(join(await mkdtemp(join(tmpdir(), 'surco-dupreview-')), 'r.json'))
  }
  const measured = (shift: PairMeasure['shift']) => vi.fn(async () => ({ ...MEASURE, shift }))

  it.each([
    ['a measured shift', { moved: 120 }],
    ['no match', { unmoved: 'noMatch' }],
  ] as const)(
    'leaves a moved rekordbox row in To review with %s, as a Replace does',
    async (_, shift) => {
      const review = await store()
      await replaceDuplicates(
        [PAIR],
        deps({ libraries: { rekordbox: moving('repointed') }, measure: measured(shift), review }),
      )
      expect(review.list()).toEqual([
        {
          newPath: PAIR.to,
          oldPath: PAIR.from,
          replacedAt: expect.any(Number),
          shift,
          pending: ['rekordbox'],
        },
      ])
      expect(review.review(PAIR.to, ['rekordbox'])).not.toBeNull()
      expect(review.list()).toEqual([])
    },
  )

  // Engine DJ, VirtualDJ and Traktor move the row by the same measure, and Serato moves it with
  // its cues left in the removed file: the DJ checks the cues there too, in the one entry, since
  // a second entry on the kept file would drop the first one's programs.
  it.each([
    ['Engine DJ', { engine: moving('repointed') }, ['engine']],
    ['VirtualDJ', { virtualdj: moving('repointed') }, ['virtualdj']],
    ['Traktor', { traktor: moving('repointed') }, ['traktor']],
    ['Serato', { serato: moving('repointed') }, ['serato']],
    [
      'rekordbox and Engine DJ',
      { rekordbox: moving('repointed'), engine: moving('repointed') },
      ['rekordbox', 'engine'],
    ],
  ] as const)('leaves a row %s moved in To review', async (_, libraries, pending) => {
    const review = await store()
    await replaceDuplicates(
      [PAIR],
      deps({ libraries, measure: measured({ unmoved: 'noMatch' }), review }),
    )
    expect(review.list()).toEqual([expect.objectContaining({ newPath: PAIR.to, pending })])
  })

  // VirtualDJ moves a removed copy only its lists name, with no song and no cues of its own to
  // check: it must not be told to check cues that a measure moved elsewhere.
  it('leaves out a library that moved the pair without taking its measure', async () => {
    const review = await store()
    await replaceDuplicates(
      [PAIR],
      deps({
        libraries: { rekordbox: moving('repointed'), virtualdj: step('repointed') },
        measure: measured({ moved: 120 }),
        review,
      }),
    )
    expect(review.list()).toEqual([expect.objectContaining({ pending: ['rekordbox'] })])
  })

  // Serato's row moved without its cues, which stayed in the removed file's tags: whatever the
  // measure said, Serato shows not moved, while rekordbox, which moved its cues, keeps the shift.
  it.each([
    ['alone', { serato: moving('repointed') }, ['serato']],
    [
      'with rekordbox',
      { rekordbox: moving('repointed'), serato: moving('repointed') },
      ['rekordbox', 'serato'],
    ],
  ] as const)('marks Serato as having left its cues behind %s', async (_, libraries, pending) => {
    const review = await store()
    await replaceDuplicates([PAIR], deps({ libraries, measure: measured({ moved: 120 }), review }))
    expect(review.list()).toEqual([
      expect.objectContaining({ shift: { moved: 120 }, pending, cuesLeftIn: ['serato'] }),
    ])
  })

  // An earlier duplicate move left Serato's cues behind and still waits there; rekordbox moving
  // the kept file again must not turn Serato's check green.
  it('keeps Serato amber when a later move carries its pending check over', async () => {
    const review = await store()
    review.add({
      newPath: PAIR.from,
      oldPath: '/m/older.mp3',
      replacedAt: 1,
      shift: { moved: 30 },
      pending: ['serato'],
      cuesLeftIn: ['serato'],
    })
    await replaceDuplicates(
      [PAIR],
      deps({
        libraries: { rekordbox: moving('repointed') },
        measure: measured({ moved: 120 }),
        review,
      }),
    )
    expect(review.list()).toEqual([
      expect.objectContaining({ pending: ['rekordbox', 'serato'], cuesLeftIn: ['serato'] }),
    ])
  })

  // The removed file was itself a Replace still waiting for the DJ in Traktor: Traktor's row
  // moved to the kept file too, so its check follows instead of leaving To review unseen.
  it('keeps what an earlier entry of the removed file still had pending', async () => {
    const review = await store()
    review.add({
      newPath: PAIR.from,
      oldPath: '/m/older.mp3',
      replacedAt: 1,
      shift: { moved: 30 },
      pending: ['rekordbox', 'traktor'],
    })
    await replaceDuplicates(
      [PAIR],
      deps({
        libraries: { rekordbox: moving('repointed') },
        measure: measured({ moved: 120 }),
        review,
      }),
    )
    expect(review.list()).toEqual([
      expect.objectContaining({
        newPath: PAIR.to,
        oldPath: PAIR.from,
        shift: { moved: 120 },
        pending: ['rekordbox', 'traktor'],
      }),
    ])
    review.review(PAIR.to, ['rekordbox'])
    expect(review.list()).toEqual([expect.objectContaining({ pending: ['traktor'] })])
  })

  // rekordbox still waits on the kept file for a Replace it never verified, and a duplicate then
  // moves only Traktor's row: rekordbox took none of this pair's measure, so it must not show
  // Traktor's green shift over cues nobody checked.
  it('shows a program carried from an earlier entry with no shift, and the mover with its own', async () => {
    const review = await store()
    review.add({
      newPath: PAIR.to,
      oldPath: '/m/older.mp3',
      replacedAt: 1,
      shift: { unmoved: 'drift' },
      pending: ['rekordbox'],
    })
    await replaceDuplicates(
      [PAIR],
      deps({
        libraries: { traktor: moving('repointed') },
        measure: measured({ moved: 0 }),
        review,
      }),
    )
    // markedIn is how To review shows a program with no shift (shiftShownIn).
    expect(review.list()).toEqual([
      expect.objectContaining({
        shift: { moved: 0 },
        pending: ['rekordbox', 'traktor'],
        markedIn: ['rekordbox'],
      }),
    ])
  })

  // Two removed copies of one kept file, the first moved in rekordbox and the second in
  // Traktor: the second's measure says nothing of the row rekordbox moved by the first.
  it('does not repaint the first copy’s program with the second copy’s shift', async () => {
    const review = await store()
    const second: ReplacePair = { from: '/m/old2.aiff', to: PAIR.to, shared: false }
    const shifts = new Map([
      [PAIR.from, { moved: 30 }],
      [second.from, { moved: 120 }],
    ])
    await replaceDuplicates(
      [PAIR, second],
      deps({
        libraries: {
          rekordbox: vi.fn(async (pairs: MeasuredPair[]) => {
            await pairs[0].measure?.()
            return ['repointed' as const, 'none' as const]
          }),
          traktor: vi.fn(async (pairs: MeasuredPair[]) => {
            await pairs[1].measure?.()
            return ['none' as const, 'repointed' as const]
          }),
        },
        measure: vi.fn(async ({ from }) => ({
          ...MEASURE,
          shift: shifts.get(from) ?? MEASURE.shift,
        })),
        review,
      }),
    )
    expect(review.list()).toEqual([
      expect.objectContaining({
        shift: { moved: 120 },
        pending: ['rekordbox', 'traktor'],
        markedIn: ['rekordbox'],
      }),
    ])
  })

  // Surco marked the kept track in Engine DJ with the DJ's cue flow: those cues are Surco's and
  // still wait for the DJ, whatever rekordbox's move says.
  it('keeps a mark Surco left on the kept track', async () => {
    const review = await store()
    review.markedFor(PAIR.to, 'engine')
    await replaceDuplicates(
      [PAIR],
      deps({
        libraries: { rekordbox: moving('repointed') },
        measure: measured({ moved: 120 }),
        review,
      }),
    )
    expect(review.list()).toEqual([
      expect.objectContaining({
        newPath: PAIR.to,
        oldPath: PAIR.from,
        pending: ['rekordbox', 'engine'],
        markedIn: ['engine'],
      }),
    ])
  })

  // Both copies were there: the kept row has its own cues and analysis, nothing to check. An
  // entry speaks only of a measure some library took.
  it.each([
    ['rekordbox kept both rows', { rekordbox: moving('replaced') }],
    ['Traktor moved the row without taking the measure', { traktor: step('repointed') }],
    ['no library took the measure', { rekordbox: step('repointed') }],
  ])('leaves nothing in To review when %s', async (_, libraries) => {
    const review = await store()
    await replaceDuplicates([PAIR], deps({ libraries, measure: measured({ moved: 0 }), review }))
    expect(review.list()).toEqual([])
  })

  // The libraries have moved: a store that cannot be written costs the entry, never the run.
  it('still trashes the removed copy when To review cannot be written', async () => {
    const add = vi.fn(() => {
      throw new Error('disk full')
    })
    const d = deps({
      libraries: { rekordbox: moving('repointed') },
      measure: measured({ moved: 0 }),
      review: { add, list: () => [] },
    })
    const [r] = await replaceDuplicates([PAIR], d)
    expect(add).toHaveBeenCalled()
    expect(r).toMatchObject({ rekordbox: 'repointed', fileTrashed: true })
    expect(d.warn).toHaveBeenCalled()
  })
})

describe('outcomeOf', () => {
  it('names what a library writer did', () => {
    expect(outcomeOf({ written: true, outcome: 'replaced' })).toBe('replaced')
    expect(outcomeOf({ written: false, reason: 'no-match' })).toBe('none')
    for (const reason of [
      'rekordbox-running',
      'engine-running',
      'traktor-running',
      'backup-failed',
      'unreadable',
      'read-only',
    ])
      expect(outcomeOf({ written: false, reason })).toBe('skipped')
    for (const reason of ['write-failed', 'ambiguous', 'output-missing', 'occupied'])
      expect(outcomeOf({ written: false, reason })).toBe('failed')
  })
})

describe('libraryOutcomes', () => {
  it('reads the outcomes from the writer the flush ran', async () => {
    const write = vi.fn(async () => [
      { written: true as const, outcome: 'repointed' as const },
      { written: false as const, reason: 'no-match' },
    ])
    const outcomes = await libraryOutcomes(
      [PAIR, PAIR],
      async (run) => {
        await run('/db', [PAIR, PAIR])
      },
      write,
    )
    expect(outcomes).toEqual(['repointed', 'none'])
  })

  it('reports skipped when the flush never ran the writer', async () => {
    expect(await libraryOutcomes([PAIR], async () => {}, vi.fn())).toEqual(['skipped'])
  })
})

describe('traktorDuplicateStep', () => {
  it('asks to close Traktor first and skips with a dialog when the user declines', async () => {
    const showBlockedDialog = vi.fn()
    const replace = vi.fn()
    expect(
      await traktorDuplicateStep([PAIR], {
        nmlPath: '/c.nml',
        ensureTraktorClosed: async () => false,
        showBlockedDialog,
        track: vi.fn((_kind, _key, run) => run()),
        replace,
      }),
    ).toEqual(['skipped'])
    expect(showBlockedDialog).toHaveBeenCalled()
    expect(replace).not.toHaveBeenCalled()
  })

  it('leaves a warning row in Activity when the user keeps Traktor open', async () => {
    const activity = createActivity()
    const events: ActivityEvent[] = []
    activity.subscribe((e) => events.push(e))
    await traktorDuplicateStep([PAIR], {
      nmlPath: '/c.nml',
      ensureTraktorClosed: async () => false,
      showBlockedDialog: vi.fn(),
      track: activity.track,
      replace: vi.fn(),
    })
    expect(events.at(-1)).toMatchObject({
      phase: 'warn',
      labelKey: 'activity.traktorSync',
      detailKey: 'activity.traktorSyncTraktorRunning',
    })
  })

  it('writes the collection as an Activity step with Traktor locations', async () => {
    const replace = vi.fn().mockResolvedValue({ written: true, outcomes: ['replaced'] })
    const deps: Parameters<typeof traktorDuplicateStep>[1] = {
      nmlPath: '/c.nml',
      ensureTraktorClosed: async () => true,
      showBlockedDialog: vi.fn(),
      track: vi.fn((_kind, _key, run) => run()),
      replace,
    }
    expect(
      await traktorDuplicateStep([{ ...PAIR, from: '/Volumes/Public/a/old.aiff' }], deps),
    ).toEqual(['replaced'])
    expect(deps.track).toHaveBeenCalledWith(
      'export',
      'activity.traktorSync',
      expect.any(Function),
      expect.anything(),
    )
    expect(replace).toHaveBeenCalledWith('/c.nml', [
      {
        from: { volume: 'Public', dir: '/:a/:', file: 'old.aiff' },
        to: { volume: '', dir: '/:m/:', file: 'keep.aiff' },
      },
    ])
  })

  // The collection moves a lone removed copy's entry by its measure, so the step hands it on.
  it("hands the collection writer each pair's measure", async () => {
    const replace = vi.fn().mockResolvedValue({ written: true, outcomes: ['repointed'] })
    const measure = vi.fn(async () => MEASURE)
    await traktorDuplicateStep([{ ...PAIR, measure }], {
      nmlPath: '/c.nml',
      ensureTraktorClosed: async () => true,
      showBlockedDialog: vi.fn(),
      track: vi.fn((_kind, _key, run) => run()),
      replace,
    })
    expect(replace.mock.calls[0][1][0].measure).toBe(measure)
  })
})

// The second half of a removed copy's Activity row: what became of its file, under the
// row the removal opened.
describe('replaceDuplicates in Activity', () => {
  function logged(over: Partial<ReplaceDuplicatesDeps> = {}) {
    const activity = createActivity()
    const events: ActivityEvent[] = []
    activity.subscribe((e) => events.push(e))
    const copies = new Map([
      [PAIR.from, { group: 'duplicate-OLD', label: 'Old copy' }],
      [SHARED.from, { group: 'duplicate-SAME', label: 'Same copy' }],
    ])
    const d = deps({
      log: { track: activity.track, copyOf: (path) => copies.get(path) },
      ...over,
    })
    return { events, d }
  }
  const end = (events: ActivityEvent[]) => events.find((e) => e.phase !== 'start')

  it('says the file went to the Trash, under the copy it belonged to', async () => {
    const { events, d } = logged({ trash: vi.fn().mockResolvedValue('trash') })
    await replaceDuplicates([PAIR], d)
    expect(events[0]).toMatchObject({
      phase: 'start',
      labelKey: 'activity.reviewDuplicateFile',
      group: 'duplicate-OLD',
      groupLabel: 'Old copy',
    })
    expect(end(events)).toMatchObject({
      phase: 'done',
      detailKey: 'activity.reviewDuplicateFileTrash',
    })
  })

  it('says the file stays because Music could not be checked, not because Music has it', async () => {
    const { events, d } = logged({ musicStep: vi.fn().mockResolvedValue({ step: 'unchecked' }) })
    const [result] = await replaceDuplicates([PAIR], d)
    expect(result).toMatchObject({ music: 'unchecked', keptForMusic: true, fileTrashed: false })
    expect(end(events)).toMatchObject({
      phase: 'warn',
      detailKey: 'activity.reviewDuplicateFileUnchecked',
    })
    expect(d.trash).not.toHaveBeenCalled()
  })

  it('says the file went to Surco’s backup on a disk with no Trash', async () => {
    const { events, d } = logged({ trash: vi.fn().mockResolvedValue('surco') })
    await replaceDuplicates([PAIR], d)
    expect(end(events)).toMatchObject({ detailKey: 'activity.reviewDuplicateFileSurco' })
  })

  // The done sheet names the place the file went: the Trash, or Surco's backups.
  it('marks a file kept in Surco’s backups apart from one in the Trash', async () => {
    const { d } = logged({ trash: vi.fn().mockResolvedValue('surco') })
    const [result] = await replaceDuplicates([PAIR], d)
    expect(result).toMatchObject({ fileTrashed: true, inBackups: true })
    const { d: os } = logged({ trash: vi.fn().mockResolvedValue('trash') })
    const [trashed] = await replaceDuplicates([PAIR], os)
    expect(trashed.inBackups).toBeUndefined()
  })

  it.each([
    ['shared with the kept copy', [SHARED], {}, 'done', 'activity.reviewDuplicateFileShared'],
    [
      'held by a library that was not updated',
      [PAIR],
      { libraries: { rekordbox: step('skipped') } },
      'warn',
      'activity.reviewDuplicateFileUnsettled',
    ],
    [
      'used by a library',
      [PAIR],
      { usedByLibrary: vi.fn().mockResolvedValue(true) },
      'done',
      'activity.reviewDuplicateFileUsed',
    ],
    [
      'not trashable',
      [PAIR],
      { trash: vi.fn().mockRejectedValue(new Error('gone')) },
      'error',
      'activity.reviewDuplicateFileTrashFailed',
    ],
  ] as const)(
    'says why the file stayed when it is %s',
    async (_name, pairs, over, phase, detailKey) => {
      const { events, d } = logged(over)
      await replaceDuplicates([...pairs], d)
      expect(end(events)).toMatchObject({ phase, detailKey })
    },
  )

  it('logs nothing for a file no removed copy owns', async () => {
    const { events, d } = logged()
    await replaceDuplicates([{ ...PAIR, from: '/m/unknown.aiff' }], d)
    expect(events).toEqual([])
  })

  it('says the collection held the track ambiguously rather than not at all', async () => {
    const activity = createActivity()
    const events: ActivityEvent[] = []
    activity.subscribe((e) => events.push(e))
    await traktorDuplicateStep([PAIR], {
      nmlPath: '/c.nml',
      ensureTraktorClosed: async () => true,
      showBlockedDialog: vi.fn(),
      track: activity.track,
      replace: vi.fn().mockResolvedValue({ written: false, outcomes: ['failed'] }),
    })
    expect(events.at(-1)).toMatchObject({ detailKey: 'activity.duplicatesUnsettled' })
  })
})

describe('virtualdjDuplicateStep', () => {
  const events = () => {
    const activity = createActivity()
    const seen: ActivityEvent[] = []
    activity.subscribe((e) => seen.push(e))
    return { track: activity.track, seen }
  }

  it('asks to close VirtualDJ first, and leaves a warning row and the file when the DJ keeps it open', async () => {
    const { track, seen } = events()
    const replace = vi.fn()
    const ensureClosed = vi.fn(async () => false)
    expect(await virtualdjDuplicateStep([PAIR], { ensureClosed, track, replace })).toEqual([
      'skipped',
    ])
    expect(ensureClosed).toHaveBeenCalledTimes(1)
    expect(replace).not.toHaveBeenCalled()
    expect(seen.at(-1)).toMatchObject({
      phase: 'warn',
      labelKey: 'activity.virtualdjSync',
      detailKey: 'activity.virtualdjSyncRunning',
    })
  })

  it('moves VirtualDJ to the kept copies as an Activity step that counts them', async () => {
    const { track, seen } = events()
    const replace = vi.fn(async () => [
      { written: true as const, outcome: 'replaced' as const },
      { written: false as const, reason: 'no-match' },
    ])
    expect(
      await virtualdjDuplicateStep([PAIR, PAIR], {
        ensureClosed: async () => true,
        track,
        replace,
      }),
    ).toEqual(['replaced', 'none'])
    expect(seen.at(-1)).toMatchObject({
      phase: 'done',
      labelKey: 'activity.virtualdjSync',
      detailKey: 'activity.duplicatesReplaced',
      detailParams: { count: 1 },
    })
  })

  it('says why VirtualDJ was left as it was when its write could not happen', async () => {
    const outcomes = async (reason: string) => {
      const { track, seen } = events()
      await virtualdjDuplicateStep([PAIR], {
        ensureClosed: async () => true,
        track,
        replace: async () => [{ written: false, reason }],
      })
      return [seen.at(-1)?.phase, seen.at(-1)?.detailKey]
    }
    expect(await outcomes('virtualdj-running')).toEqual(['warn', 'activity.virtualdjSyncRunning'])
    expect(await outcomes('backup-failed')).toEqual(['warn', 'activity.virtualdjSyncBackupFailed'])
    expect(await outcomes('other-volume')).toEqual(['warn', 'activity.duplicatesUnsettled'])
    expect(await outcomes('no-match')).toEqual(['done', 'activity.virtualdjSyncNothing'])
  })
})

describe('seratoDuplicateStep', () => {
  const events = () => {
    const activity = createActivity()
    const seen: ActivityEvent[] = []
    activity.subscribe((e) => seen.push(e))
    return { track: activity.track, seen }
  }

  // Serato has no quit prompt; its commit refuses while it is open, and a skipped step is what
  // keeps the removed copy's file out of the Trash.
  it('reports Serato open as skipped, so the removed copy stays on disk', async () => {
    const { track, seen } = events()
    const replace = vi.fn(async () => [
      { written: false as const, reason: 'serato-running' },
      { written: false as const, reason: 'serato-running' },
    ])
    expect(await seratoDuplicateStep([PAIR, PAIR], { track, replace })).toEqual([
      'skipped',
      'skipped',
    ])
    expect(seen.at(-1)).toMatchObject({
      phase: 'warn',
      labelKey: 'activity.seratoSync',
      detailKey: 'activity.seratoSyncRunning',
    })
  })

  // The writer keeps no-match and other-volume for pairs it never meant to write, even with
  // Serato open, so the row must still say Serato was open rather than that nothing matched.
  it('says Serato was open when only some pairs were blocked by it', async () => {
    const { track, seen } = events()
    const replace = vi.fn(async () => [
      { written: false as const, reason: 'serato-running' },
      { written: false as const, reason: 'no-match' },
      { written: false as const, reason: 'other-volume' },
    ])
    expect(await seratoDuplicateStep([PAIR, PAIR, PAIR], { track, replace })).toEqual([
      'skipped',
      'none',
      'failed',
    ])
    expect(seen.at(-1)).toMatchObject({
      phase: 'warn',
      detailKey: 'activity.seratoSyncRunning',
    })
  })

  it('counts moved and merged copies in its Activity row', async () => {
    const { track, seen } = events()
    const replace = vi.fn(async () => [
      { written: true as const, outcome: 'repointed' as const },
      { written: true as const, outcome: 'replaced' as const },
      { written: false as const, reason: 'no-match' },
    ])
    expect(await seratoDuplicateStep([PAIR, PAIR, PAIR], { track, replace })).toEqual([
      'repointed',
      'replaced',
      'none',
    ])
    expect(seen.at(-1)).toMatchObject({
      phase: 'done',
      labelKey: 'activity.seratoSync',
      detailKey: 'activity.duplicatesReplaced',
      detailParams: { count: 2 },
    })
  })

  it('says why Serato was left as it was when its write could not happen', async () => {
    const outcomes = async (reason: string) => {
      const { track, seen } = events()
      await seratoDuplicateStep([PAIR], {
        track,
        replace: async () => [{ written: false, reason }],
      })
      return [seen.at(-1)?.phase, seen.at(-1)?.detailKey]
    }
    expect(await outcomes('backup-failed')).toEqual(['warn', 'activity.seratoSyncBackupFailed'])
    expect(await outcomes('unreadable')).toEqual(['warn', 'activity.seratoSyncUnreadable'])
    expect(await outcomes('write-failed')).toEqual(['warn', 'activity.seratoSyncWriteFailed'])
    expect(await outcomes('other-volume')).toEqual(['warn', 'activity.duplicatesUnsettled'])
    expect(await outcomes('no-match')).toEqual(['done', 'activity.seratoSyncNothing'])
  })
})
