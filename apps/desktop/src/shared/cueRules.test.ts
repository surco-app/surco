import { describe, expect, it } from 'vitest'
import { type CueFlow, MIX_IN, MIX_IN_32, MY_FLOW } from './cueFlows'
import {
  type CueSlots,
  callsFull,
  classify,
  diffCues,
  type ExistingCue,
  findDrops,
  fitsPlan,
  flowOutcome,
  HOT_KINDS,
  isEmptyChange,
  nearestBeat,
  planCues,
  type StrongPart,
  strongParts,
} from './cueRules'
import { CUE_SLOTS } from './cueSlots'

const BPM = 145.0
const BAR_MS = 240000 / BPM
const BEAT_MS = BAR_MS / 4
const grid = (bars: number): number[] =>
  Array.from({ length: bars * 4 }, (_, i) => Math.round(i * BEAT_MS))
const beat = (bars: number): number => Math.round(bars * 4 * BEAT_MS)
const cue = (ms: number, kind: 16 | 32 | 48 | 'inicio') => ({ ms, kind })

describe('findDrops', () => {
  it('memory cue paired with hot cue is not a drop', () => {
    expect(findDrops([105, 26588, 79554], [105, 26588])).toEqual([79554])
  })

  it('drops are sorted because rekordbox returns cues unordered', () => {
    expect(findDrops([90000, 30000], [])).toEqual([30000, 90000])
  })
})

describe('classify', () => {
  it('each distance has its own color so it reads the same in every track', () => {
    const drop = 100 * BAR_MS
    for (const bars of [16, 32, 48] as const)
      expect(classify(drop - bars * BAR_MS, [drop], BPM).kind).toBe(bars)
  })

  it('only the next drop counts', () => {
    expect(classify(104 * BAR_MS, [40 * BAR_MS, 120 * BAR_MS], BPM).kind).toBe(16)
  })

  it('start cue with odd intro length is marked as start', () => {
    expect(classify(77, [12 * BAR_MS + 77], BPM).kind).toBe('inicio')
  })

  it('start cue at exact distance keeps distance color', () => {
    expect(classify(0, [48 * BAR_MS], BPM).kind).toBe(48)
  })

  it('odd distance is left for manual review', () => {
    expect(classify(10000, [10000 + 56 * BAR_MS], BPM).kind).toBeNull()
  })

  it('cue after last drop is left for manual review', () => {
    expect(classify(200000, [100000], BPM).kind).toBeNull()
  })
})

describe('planCues', () => {
  it('long intro gets the full countdown so every drop can be reached from 48 bars', () => {
    expect(planCues([beat(64)], grid(200))).toEqual([
      cue(beat(16), 48),
      cue(beat(32), 32),
      cue(beat(48), 16),
    ])
  })

  it('countdown stops at track start because cues cannot exist before it', () => {
    expect(planCues([beat(40)], grid(200))).toEqual([cue(beat(8), 32), cue(beat(24), 16)])
  })

  it('countdown never reaches the previous drop so it stays detectable as a drop', () => {
    expect(planCues([beat(16), beat(48)], grid(200))).toEqual([cue(beat(0), 16), cue(beat(32), 16)])
  })

  it('intro too short for blue gets a yellow entry point', () => {
    expect(planCues([beat(12)], grid(200))).toEqual([cue(0, 'inicio')])
  })

  it('track without drops is left unmarked so it still looks pending', () => {
    expect(planCues([], grid(200))).toEqual([])
  })

  it('countdown follows the real beatgrid so tempo changes do not misplace cues', () => {
    const beats = [
      ...Array.from({ length: 100 }, (_, i) => i * 500),
      ...Array.from({ length: 200 }, (_, i) => 50000 + i * 400),
    ]
    expect(planCues([beats[164]], beats)).toEqual([cue(beats[36], 32), cue(beats[100], 16)])
  })

  it('blue survives the 8 cue limit because it is the cue that matters most', () => {
    const drops = Array.from({ length: 4 }, (_, i) => beat(48 + 48 * i))
    const plan = planCues(drops, grid(400))
    expect(plan).toHaveLength(8)
    expect(plan.filter((p) => p.kind === 16)).toHaveLength(4)
    expect(plan.map((p) => p.kind)).not.toContain(48)
  })
})

describe('strong parts', () => {
  it('countdown stops inside a strong part because the track has not dropped yet', () => {
    expect(planCues([beat(64)], grid(200), [{ start: beat(0), end: beat(40) }])).toEqual([
      cue(beat(48), 16),
    ])
  })

  it('countdown stops at the first strong part even if earlier cues would be outside it', () => {
    expect(planCues([beat(64)], grid(200), [{ start: beat(24), end: beat(40) }])).toEqual([
      cue(beat(48), 16),
    ])
  })

  it('cue where the break begins is kept', () => {
    expect(planCues([beat(64)], grid(200), [{ start: beat(0), end: beat(32) }])).toEqual([
      cue(beat(32), 32),
      cue(beat(48), 16),
    ])
  })

  it('cue where a strong part begins is kept because the phrase start is where a DJ mixes in, and the countdown stops there', () => {
    expect(planCues([beat(64)], grid(200), [{ start: beat(48), end: beat(56) }])).toEqual([
      cue(beat(48), 16),
    ])
  })

  it('cue where a chorus follows another chorus is not kept because the energy has not dropped yet', () => {
    expect(
      planCues([beat(68)], grid(200), [
        { start: beat(40), end: beat(52) },
        { start: beat(52), end: beat(60) },
      ]),
    ).toEqual([cue(beat(0), 'inicio')])
  })

  it('chorus kind depends on rekordbox mood', () => {
    const beats = grid(200)
    expect(
      strongParts(
        1,
        [
          { beat: 1, kind: 1 },
          { beat: 33, kind: 5 },
          { beat: 65, kind: 3 },
        ],
        beats,
      ),
    ).toEqual([{ start: beats[32], end: beats[64] }])
    expect(
      strongParts(
        2,
        [
          { beat: 1, kind: 1 },
          { beat: 33, kind: 9 },
          { beat: 65, kind: 8 },
        ],
        beats,
      ),
    ).toEqual([{ start: beats[32], end: beats[64] }])
  })

  it('last phrase runs until the end of the track', () => {
    const beats = grid(200)
    expect(
      strongParts(
        1,
        [
          { beat: 1, kind: 1 },
          { beat: 33, kind: 5 },
        ],
        beats,
      ),
    ).toEqual([{ start: beats[32], end: beats[beats.length - 1] }])
  })

  it('phrases beyond the beatgrid are ignored because rekordbox analyses can disagree', () => {
    const beats = grid(10)
    expect(
      strongParts(
        1,
        [
          { beat: 1, kind: 5 },
          { beat: 33, kind: 5 },
          { beat: 65, kind: 5 },
        ],
        beats,
      ),
    ).toEqual([
      { start: beats[0], end: beats[32] },
      { start: beats[32], end: beats[beats.length - 1] },
    ])
  })
})

describe('nearestBeat', () => {
  it('keeps the earlier beat on a tie, as Python min does, so a drop clicked between two beats does not move', () => {
    expect(nearestBeat([0, 100], 50)).toBe(0)
  })

  it('snaps a click before the first beat to the first beat', () => {
    expect(nearestBeat([500, 1000], 0)).toBe(0)
  })

  it('snaps past the last beat to the last beat and lands on the closest one in between', () => {
    const beats = [0, 500, 1000, 1500]
    expect(nearestBeat(beats, 9000)).toBe(3)
    expect(nearestBeat(beats, 1240)).toBe(2)
    expect(nearestBeat(beats, 1260)).toBe(3)
    expect(nearestBeat([], 300)).toBe(0)
  })

  // The cue editor asks for the nearest beat of a whole track's grid on every animation
  // frame of the preview, so walking the thousands of beats one by one is not affordable.
  it('finds the beat in a whole-track grid by halving, reading only a handful of beats', () => {
    const beats = Array.from({ length: 100000 }, (_, i) => i * 500)
    let reads = 0
    const counted = new Proxy(beats, {
      get(target, prop, receiver) {
        if (typeof prop === 'string' && /^\d+$/.test(prop)) reads++
        return Reflect.get(target, prop, receiver)
      },
    })
    expect(nearestBeat(counted, 31_234_100)).toBe(62468)
    expect(reads).toBeLessThan(100)
  })
})

describe('fitsPlan', () => {
  it('existing cues on planned positions can be completed', () => {
    expect(fitsPlan([beat(48) + 1], [cue(beat(16), 48), cue(beat(48), 16)])).toBe(true)
  })

  it('cue placed elsewhere blocks the track so manual work is never overwritten', () => {
    expect(fitsPlan([beat(40)], [cue(beat(16), 48), cue(beat(48), 16)])).toBe(false)
  })

  it('manual yellow at track start is respected', () => {
    expect(fitsPlan([1], [cue(beat(48), 16)])).toBe(true)
  })
})

describe('changes to write for Mi flujo', () => {
  const cueChanges = (
    existing: ExistingCue[],
    drops: number[],
    previousDrops: number[],
    beats: number[],
    strong: StrongPart[],
  ) => {
    const out = flowOutcome({
      existing,
      drops,
      previousDrops,
      beats,
      strong,
      phrases: [],
      flow: MY_FLOW,
    })
    if (out.status === 'too-many') return out
    const changes = diffCues(existing, out.wanted)
    return out.status === 'manual'
      ? { status: out.status, changes }
      : { status: out.status, changes, hot: out.hot }
  }
  let n = 0
  const id = () => `c${++n}`
  const hotAt = (ms: number, kind: number, color: number): ExistingCue => ({
    id: id(),
    ms,
    kind,
    color,
  })
  const memAt = (ms: number): ExistingCue => ({ id: id(), ms, kind: 0, color: null })
  const byMs = <T extends { ms: number; kind: number }>(a: T, b: T) =>
    a.ms - b.ms || a.kind - b.kind

  it('writes the drop and its countdown in A, B, C with their colours and a memory cue under each hot cue on a track without cues', () => {
    const out = cueChanges([], [beat(64)], [], grid(200), [])
    expect(out.status).toBe('plan')
    if (out.status !== 'plan') return
    expect([...out.changes.insert].sort(byMs)).toEqual([
      { ms: beat(16), kind: 0, color: null },
      { ms: beat(16), kind: 1, color: 42 },
      { ms: beat(32), kind: 0, color: null },
      { ms: beat(32), kind: 2, color: 22 },
      { ms: beat(48), kind: 0, color: null },
      { ms: beat(48), kind: 3, color: 1 },
      { ms: beat(64), kind: 0, color: null },
    ])
    expect(out.changes.update).toEqual([])
    expect(out.changes.remove).toEqual([])
    expect(out.hot).toEqual([
      { ms: beat(16), kind: 1, color: 42 },
      { ms: beat(32), kind: 2, color: 22 },
      { ms: beat(48), kind: 3, color: 1 },
    ])
  })

  it('reuses hot cues already on the plan and moves their letters because a new countdown shifts the letters after it', () => {
    const existing = [hotAt(0, 1, 32), hotAt(beat(48), 2, 1), memAt(beat(48)), memAt(beat(64))]
    const out = cueChanges(existing, [beat(64), beat(128)], [beat(64)], grid(200), [])
    if (out.status !== 'plan') throw new Error(out.status)
    expect(out.hot.map((h) => h.kind)).toEqual([1, 2, 3, 5, 6, 7, 8])
    expect(out.changes.update).toEqual([{ id: existing[1].id, kind: 5, color: 1 }])
    expect(out.changes.remove).toEqual([])
    expect(
      out.changes.insert
        .filter((c) => c.kind === 0)
        .map((c) => c.ms)
        .sort((a, b) => a - b),
    ).toEqual([0, beat(16), beat(32), beat(80), beat(96), beat(112), beat(128)])
  })

  it('writes only the drops when a hot cue placed by hand does not fit, so it is never touched', () => {
    const manual = hotAt(beat(40), 1, 1)
    const out = cueChanges([manual], [beat(64)], [], grid(200), [])
    expect(out).toEqual({
      status: 'manual',
      changes: { insert: [{ ms: beat(64), kind: 0, color: null }], update: [], remove: [] },
    })
  })

  it('removes the countdown of a drop the user took away with its paired memory cues so none reads as a new drop', () => {
    const plan = [
      [beat(16), 1, 42],
      [beat(32), 2, 22],
      [beat(48), 3, 1],
      [beat(80), 5, 42],
      [beat(96), 6, 22],
      [beat(112), 7, 1],
    ] as const
    const hot = plan.map(([ms, kind, color]) => hotAt(ms, kind, color))
    const paired = plan.map(([ms]) => memAt(ms))
    const drop64 = memAt(beat(64))
    const drop128 = memAt(beat(128))
    const out = cueChanges(
      [...hot, ...paired, drop64, drop128],
      [beat(64)],
      [beat(64), beat(128)],
      grid(200),
      [],
    )
    if (out.status !== 'plan') throw new Error(out.status)
    expect(out.changes.insert).toEqual([])
    expect(out.changes.update).toEqual([])
    expect([...out.changes.remove].sort()).toEqual(
      [
        hot[3].id,
        hot[4].id,
        hot[5].id,
        paired[3].id,
        paired[4].id,
        paired[5].id,
        drop128.id,
      ].sort(),
    )
  })

  it('keeps the new drop when it is moved onto a cue of the old countdown, writing the countdown with its drop', () => {
    const hot16 = hotAt(beat(16), 1, 42)
    const hot32 = hotAt(beat(32), 2, 22)
    const hot48 = hotAt(beat(48), 3, 1)
    const mem16 = memAt(beat(16))
    const mem32 = memAt(beat(32))
    const mem48 = memAt(beat(48))
    const oldDrop = memAt(beat(64))
    const out = cueChanges(
      [hot16, hot32, hot48, mem16, mem32, mem48, oldDrop],
      [beat(48)],
      [beat(64)],
      grid(200),
      [],
    )
    if (out.status !== 'plan') throw new Error(out.status)
    expect([...out.changes.remove].sort()).toEqual([hot48.id, oldDrop.id].sort())
    expect(out.changes.remove).not.toContain(mem48.id)
    expect(out.changes.insert).toEqual([
      { ms: 0, kind: 1, color: 42 },
      { ms: 0, kind: 0, color: null },
    ])
    expect(out.changes.update).toEqual([
      { id: hot16.id, kind: 2, color: 22 },
      { id: hot32.id, kind: 3, color: 1 },
    ])
    expect(out.hot).toEqual([
      { ms: 0, kind: 1, color: 42 },
      { ms: beat(16), kind: 2, color: 22 },
      { ms: beat(32), kind: 3, color: 1 },
    ])
  })

  it('refuses a plan that needs more than 8 hot cues and writes nothing', () => {
    const drops = Array.from({ length: 4 }, (_, i) => beat(48 + 48 * i))
    expect(cueChanges([hotAt(500, 1, 32)], drops, [], grid(400), [])).toEqual({
      status: 'too-many',
      needed: 9,
    })
  })

  it('changes nothing when the cues already are the plan', () => {
    const existing = [
      hotAt(beat(16), 1, 42),
      hotAt(beat(32), 2, 22),
      hotAt(beat(48), 3, 1),
      memAt(beat(16)),
      memAt(beat(32)),
      memAt(beat(48)),
      memAt(beat(64)),
    ]
    const out = cueChanges(existing, [beat(64)], [beat(64)], grid(200), [])
    expect(out.status === 'plan' && isEmptyChange(out.changes)).toBe(true)
  })
})

describe('flowOutcome on a deck with fewer buttons', () => {
  const plan = (slots?: CueSlots, existing: ExistingCue[] = [], drops = [beat(64), beat(128)]) =>
    flowOutcome({
      existing,
      drops,
      previousDrops: [],
      beats: grid(400),
      strong: [],
      phrases: [],
      flow: MY_FLOW,
      ...(slots ? { slots } : {}),
    })
  const hotOf = (out: ReturnType<typeof plan>) =>
    out.status === 'too-many' ? [] : out.wanted.filter((c) => c.kind !== 0)
  const SEVEN: CueSlots = { kinds: HOT_KINDS.slice(0, 7), pairCalls: false }

  it('never plans a letter the deck has no button for, trimming to the buttons there are', () => {
    const out = plan(SEVEN, [], [beat(64), beat(128), beat(192)])
    expect(hotOf(plan()).length).toBeGreaterThan(0)
    expect(hotOf(plan(undefined, [], [beat(64), beat(128), beat(192)])).length).toBe(8)
    expect(out.status).toBe('plan')
    expect(hotOf(out).length).toBe(7)
    expect(hotOf(out).some((c) => c.kind === HOT_KINDS[7])).toBe(false)
  })

  it('leaves out the CALL twin of each hot cue where the deck shows hot cues as markers already', () => {
    const out = plan(SEVEN)
    const hot = hotOf(out)
    const calls = out.status === 'too-many' ? [] : out.wanted.filter((c) => c.kind === 0)
    expect(hot.length).toBeGreaterThan(0)
    expect(calls.some((c) => hot.some((h) => Math.abs(h.ms - c.ms) < 1))).toBe(false)
  })

  it('still pairs each hot cue with a CALL on a full deck, as rekordbox expects', () => {
    const out = plan()
    const calls = out.status === 'too-many' ? [] : out.wanted.filter((c) => c.kind === 0)
    expect(hotOf(out).every((h) => calls.some((c) => Math.abs(h.ms - c.ms) < 1))).toBe(true)
  })
})

// rekordbox shows only the first 10 memory cues of a track and keeps the rest hidden in its
// database, so a flow that adds an 11th CALL leaves the DJ a mark they never see on the deck.
describe("flowOutcome within rekordbox's ten CALLs", () => {
  const loops: ExistingCue[] = Array.from({ length: 8 }, (_, i) => ({
    id: `l${i}`,
    ms: beat(300 + i * 4),
    kind: 0,
    color: null,
    loop: true,
  }))
  const plan = (slots: CueSlots) =>
    flowOutcome({
      existing: loops,
      drops: [beat(64), beat(128)],
      previousDrops: [],
      beats: grid(400),
      strong: [],
      phrases: [],
      flow: MY_FLOW,
      slots,
    })
  const wanted = (slots: CueSlots) => {
    const out = plan(slots)
    return out.status === 'too-many' ? [] : out.wanted
  }

  it('stops adding CALLs at ten in rekordbox while every hot cue of the flow is still placed', () => {
    const rekordbox = wanted(CUE_SLOTS.rekordbox)
    const engine = wanted(CUE_SLOTS.engine)
    expect(engine.filter((c) => c.kind === 0).length).toBeGreaterThan(10)
    expect(rekordbox.filter((c) => c.kind === 0)).toHaveLength(10)
    expect(rekordbox.filter((c) => c.kind !== 0)).toEqual(engine.filter((c) => c.kind !== 0))
    expect(callsFull(rekordbox, CUE_SLOTS.rekordbox)).toBe(true)
  })

  it('places nothing of a new drop whose own CALL has no room, as the drop would be lost', () => {
    const ten: ExistingCue[] = Array.from({ length: 10 }, (_, i) => ({
      id: `c${i}`,
      ms: beat(200 + i * 4),
      kind: 0,
      color: null,
      loop: true,
    }))
    const out = flowOutcome({
      existing: ten,
      drops: [beat(64)],
      previousDrops: [],
      beats: grid(400),
      strong: [],
      phrases: [],
      flow: MY_FLOW,
      slots: CUE_SLOTS.rekordbox,
    })
    expect(out.status === 'too-many' ? [] : out.wanted).toEqual(
      ten.map(({ id, ms, kind, color }) => ({ id, ms, kind, color })),
    )
  })

  it('keeps every CALL the track already has, even past ten, since rekordbox tracks carry them', () => {
    const many: ExistingCue[] = Array.from({ length: 12 }, (_, i) => ({
      id: `c${i}`,
      ms: beat(200 + i * 4),
      kind: 0,
      color: null,
      loop: true,
    }))
    const out = flowOutcome({
      existing: many,
      drops: [beat(64)],
      previousDrops: [],
      beats: grid(400),
      strong: [],
      phrases: [],
      flow: MY_FLOW,
      slots: CUE_SLOTS.rekordbox,
    })
    const calls = out.status === 'too-many' ? [] : out.wanted.filter((c) => c.kind === 0)
    expect(calls.map((c) => c.id)).toEqual(many.map((c) => c.id))
  })
})

describe('flowOutcome on a grid that starts in silence', () => {
  const hotOf = (out: ReturnType<typeof flowOutcome>) =>
    out.status === 'too-many' ? [] : out.wanted.filter((c) => c.kind !== 0)

  // A drop that sits where the flow's own CALL from the first beat lands is that CALL, so the
  // flow never drew a countdown for it. A hot cue the DJ placed where the flow drew none makes
  // marking the next point leave every cue as it was.
  const own: ExistingCue = { id: 'own', ms: beat(18), kind: 2, color: 22 }
  const markedAfterTheFlowsCall = (extra: ExistingCue[] = []) => {
    const flow: CueFlow = {
      id: 'opener',
      name: '',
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
        {
          from: 'first-beat',
          direction: 'forward',
          bars: 32,
          repeat: 1,
          when: 'always',
          place: 'call',
          color: { fixed: 1 },
        },
        {
          from: 'drop',
          direction: 'back',
          bars: 16,
          repeat: 1,
          when: 'always',
          place: 'hot',
          color: { fixed: 22 },
        },
      ],
    }
    return flowOutcome({
      existing: [
        { id: 'start', ms: beat(2), kind: 1, color: 32 },
        { id: 'call', ms: beat(34), kind: 0, color: null },
        own,
        ...extra,
      ],
      drops: [beat(34), beat(100)],
      previousDrops: [beat(34)],
      beats: grid(400),
      strong: [],
      phrases: [],
      flow,
      soundFromMs: beat(2),
    })
  }

  // The earlier plan has to find the first beat where the sound starts too, or it counts down
  // from that drop and takes a hot cue the DJ placed there for the flow's, removing it when the
  // next point is marked.
  it('keeps a hot cue the DJ placed where the flow drew none, as the earlier plan found the same first beat', () => {
    const out = markedAfterTheFlowsCall()
    expect(out.status).toBe('manual')
    expect(hotOf(out)).toContainEqual(own)
  })

  // Leaving every cue as it was keeps that CALL too: the flow draws it itself, so it is no drop
  // the DJ took away, and deleting it would lose the cue the flow counts on.
  it('keeps the CALL the flow draws from the first beat when it leaves every cue as it was', () => {
    const out = markedAfterTheFlowsCall()
    expect(out.status).toBe('manual')
    expect(out.status === 'too-many' ? [] : out.wanted).toContainEqual({
      id: 'call',
      ms: beat(34),
      kind: 0,
      color: null,
    })
  })

  // Only the flow's own CALLs are spared: a drop the DJ took away goes, even where the plan
  // would draw a countdown hot cue on it.
  it('still removes a drop the DJ took away where the plan draws a hot cue, when it leaves every other cue as it was', () => {
    const out = markedAfterTheFlowsCall([{ id: 'gone', ms: beat(84), kind: 0, color: null }])
    expect(out.status).toBe('manual')
    expect(out.status === 'too-many' ? [] : out.wanted.map((c) => c.id)).not.toContain('gone')
  })

  // Earlier versions put the start cue on the first beat of the grid, which may lie in the
  // silence before the music. Nothing on disk says whether Surco or the DJ put it there, so it
  // is the track's start cue: it stays, and the plan draws no second one on the first beat that
  // sounds, which would also push every letter after it on.
  describe('with a start cue on the silent first beat', () => {
    const opener: CueFlow = {
      id: 'opener',
      name: '',
      markPoint: true,
      rules: [
        { ...MY_FLOW.rules[0] },
        {
          from: 'first-beat',
          direction: 'back',
          bars: 0,
          repeat: 1,
          when: 'always',
          place: 'both',
          color: { fixed: 32 },
        },
      ],
    }
    const callFirst: CueFlow = {
      ...opener,
      rules: [
        opener.rules[0],
        { ...opener.rules[1], place: 'call', color: { fixed: 1 } },
        { ...opener.rules[1], place: 'hot' },
      ],
    }
    const marked = (
      from: number,
      startBars: number | null = 0,
      letters: [number, number, number, number] = [1, 2, 3, 5],
      also: ExistingCue[] = [],
      flow: CueFlow = opener,
      previousFlow?: CueFlow,
    ) => {
      const at = (bars: number) => from + beat(bars)
      const hotAndCall = (id: string, bars: number, kind: number, color: number): ExistingCue[] => [
        { id, ms: at(bars), kind, color },
        { id: `${id}-call`, ms: at(bars), kind: 0, color: null },
      ]
      return flowOutcome({
        existing: [
          ...(startBars === null ? [] : hotAndCall('A', startBars, letters[0], 32)),
          ...hotAndCall('B', 16, letters[1], 42),
          ...hotAndCall('C', 32, letters[2], 22),
          ...hotAndCall('D', 48, letters[3], 1),
          { id: 'drop', ms: at(64), kind: 0, color: null },
          ...also,
        ],
        drops: [at(64), at(128)],
        previousDrops: [at(64)],
        beats: grid(400).map((ms) => from + ms),
        strong: [],
        phrases: [],
        flow,
        previousFlow,
        soundFromMs: at(1),
      })
    }
    const callsOf = (out: ReturnType<typeof flowOutcome>) =>
      out.status === 'too-many'
        ? []
        : out.wanted.filter((c) => c.kind === 0).map((c) => [c.id, c.ms])
    const rest = (at: (bars: number) => number) => [
      ['B', at(16), 2],
      ['C', at(32), 3],
      ['D', at(48), 5],
      [undefined, at(80), 6],
      [undefined, at(96), 7],
      [undefined, at(112), 8],
    ]
    const grids = [
      [0, 'from the top of the file'],
      [4000, 'past the first seconds'],
    ] as const

    it.each(grids)(
      'keeps the start cue the DJ has and draws no second one, with every letter as it was and the new countdown, on a grid starting %i ms in (%s)',
      (from) => {
        const at = (bars: number) => from + beat(bars)
        const out = marked(from)
        expect(out.status).toBe('plan')
        expect(hotOf(out).map((c) => [c.id, c.ms, c.kind])).toEqual([['A', from, 1], ...rest(at)])
      },
    )

    it.each(grids)(
      'keeps the CALL beside the start cue it pairs with, on a grid starting %i ms in (%s)',
      (from) => {
        const at = (bars: number) => from + beat(bars)
        expect(callsOf(marked(from)).filter(([, ms]) => (ms as number) <= at(1))).toEqual([
          ['A-call', from],
        ])
      },
    )

    // A track can hold a start cue on the silent first beat and another on the first beat that
    // sounds. Both are the DJ's: neither goes, moves or changes letter, the one on the sounding
    // beat serves as the plan's start, and the new point still gets its countdown.
    it.each(grids)(
      'keeps both start cues and their letters when one sits on the silent first beat and one where the sound begins, on a grid starting %i ms in (%s)',
      (from) => {
        const at = (bars: number) => from + beat(bars)
        const out = marked(
          from,
          0,
          [1, 3, 5, 6],
          [
            { id: 'S', ms: at(1), kind: 2, color: 32 },
            { id: 'S-call', ms: at(1), kind: 0, color: null },
          ],
        )
        expect(out.status).toBe('plan')
        expect(hotOf(out).map((c) => [c.id, c.ms, c.kind])).toEqual([
          ['A', from, 1],
          ['S', at(1), 2],
          ['B', at(16), 3],
          ['C', at(32), 5],
          ['D', at(48), 6],
          [undefined, at(80), 7],
          [undefined, at(96), 8],
          [undefined, at(112), 9],
        ])
      },
    )

    // A flow can draw the start's CALL by a rule of its own. That CALL belongs beside the
    // track's start cue, so with the start kept on the silent first beat it is the CALL there,
    // not a second one where the sound begins.
    it.each(grids)(
      'keeps the CALL of a separate first-beat rule beside the start cue on the silent first beat, on a grid starting %i ms in (%s)',
      (from) => {
        const at = (bars: number) => from + beat(bars)
        const out = marked(from, 0, undefined, [], callFirst)
        expect(out.status).toBe('plan')
        expect(hotOf(out).map((c) => [c.id, c.ms, c.kind])).toEqual([['A', from, 1], ...rest(at)])
        expect(callsOf(out).filter(([, ms]) => (ms as number) <= at(1))).toEqual([['A-call', from]])
      },
    )

    // The list writes what the plan wants, so the start cue kept on the silent first beat takes
    // the colour of the flow's start rule, as a start cue on a sounding first beat always did.
    it.each(grids)(
      'gives the start cue kept on the silent first beat the colour of the start rule, on a grid starting %i ms in (%s)',
      (from) => {
        const out = marked(from, 0, undefined, [], {
          ...opener,
          rules: [opener.rules[0], { ...opener.rules[1], color: { fixed: 9 } }],
        })
        expect(hotOf(out).find((c) => c.id === 'A')?.color).toBe(9)
      },
    )

    // A CALL has no colour: the start cue takes the colour of the rule that draws hot cues on
    // the first beat, even when a CALL rule on the first beat comes before it.
    it.each(grids)(
      'gives the start cue the colour of the hot start rule, not of a CALL rule on the first beat, on a grid starting %i ms in (%s)',
      (from) => {
        const out = marked(from, 0, undefined, [], callFirst)
        expect(hotOf(out).find((c) => c.id === 'A')?.color).toBe(32)
      },
    )

    // A flow with no start rule would draw no start, so a hot cue on the silent first beat is
    // not its start: past the first seconds it is a cue the plan cannot place, and the track is
    // left as it was rather than losing a cue the earlier flow drew and relettering the rest.
    const noStart: CueFlow = { ...opener, rules: [opener.rules[0]] }
    const eightBefore: CueFlow = {
      ...opener,
      rules: [
        opener.rules[0],
        {
          from: 'drop',
          direction: 'back',
          bars: 8,
          repeat: 1,
          when: 'always',
          place: 'both',
          color: { fixed: 5 },
        },
      ],
    }
    const withEarlierCue = (from: number) => {
      const at = (bars: number) => from + beat(bars)
      const earlier: ExistingCue[] = [
        { id: 'X', ms: at(56), kind: 6, color: 5 },
        { id: 'X-call', ms: at(56), kind: 0, color: null },
      ]
      return marked(from, 0, undefined, earlier, noStart, eightBefore)
    }
    const byId = (out: ReturnType<typeof flowOutcome>) =>
      out.status === 'too-many'
        ? []
        : out.wanted
            .filter((c) => c.id !== undefined)
            .map((c) => [c.id, c.ms, c.kind])
            .sort()

    it('leaves every cue as it was when the flow has no start rule and a hot cue sits on the silent first beat past the first seconds', () => {
      const at = (bars: number) => 4000 + beat(bars)
      const out = withEarlierCue(4000)
      expect(out.status).toBe('manual')
      expect(byId(out)).toEqual(
        [
          ['A', 4000, 1],
          ['A-call', 4000, 0],
          ['B', at(16), 2],
          ['B-call', at(16), 0],
          ['C', at(32), 3],
          ['C-call', at(32), 0],
          ['D', at(48), 5],
          ['D-call', at(48), 0],
          ['drop', at(64), 0],
          ['X', at(56), 6],
          ['X-call', at(56), 0],
        ].sort(),
      )
    })

    // Under the first seconds any hot cue is kept as the DJ's own start, with or without a
    // start rule, so the plan goes on: the flow changed, and the cue only the earlier flow drew
    // goes with its CALL, as before this batch.
    it('keeps a hot cue on the silent first beat of a grid from the top of the file as a start the flow has no rule for', () => {
      const out = withEarlierCue(0)
      expect(out.status).toBe('plan')
      expect(hotOf(out).map((c) => [c.id, c.ms, c.kind])).toEqual([
        ['A', 0, 1],
        ...rest((bars) => beat(bars)),
      ])
      expect(byId(out).map(([id]) => id)).not.toContain('X')
      expect(byId(out).map(([id]) => id)).not.toContain('X-call')
    })

    // The same holds for a start cue on a first beat that sounds: with a CALL rule on the first
    // beat placed before the hot one, the start cue takes the hot rule's colour, not the CALL's.
    it('colours a start cue on a first beat that sounds by the hot start rule, not by a CALL rule before it', () => {
      const out = flowOutcome({
        existing: [
          { id: 'A', ms: 0, kind: 1, color: 9 },
          { id: 'A-call', ms: 0, kind: 0, color: null },
          { id: 'drop', ms: beat(64), kind: 0, color: null },
        ],
        drops: [beat(64)],
        previousDrops: [beat(64)],
        beats: grid(400),
        strong: [],
        phrases: [],
        flow: callFirst,
      })
      expect(hotOf(out).find((c) => c.id === 'A')?.color).toBe(32)
    })

    it('puts the start cue of a track that has none yet on the first beat that sounds', () => {
      const at = (bars: number) => 4000 + beat(bars)
      const out = marked(4000, null)
      expect(out.status).toBe('plan')
      expect(hotOf(out).map((c) => [c.id, c.ms, c.kind])).toEqual([
        [undefined, at(1), 1],
        ...rest(at),
      ])
      expect(callsOf(out).filter(([, ms]) => (ms as number) <= at(1))).toEqual([[undefined, at(1)]])
    })

    it('leaves a start cue already on the first beat that sounds as it is', () => {
      const at = (bars: number) => 4000 + beat(bars)
      const out = marked(4000, 1)
      expect(out.status).toBe('plan')
      expect(hotOf(out).map((c) => [c.id, c.ms, c.kind])).toEqual([['A', at(1), 1], ...rest(at)])
      expect(callsOf(out).filter(([, ms]) => (ms as number) <= at(1))).toEqual([['A-call', at(1)]])
    })

    // A countdown that lands on the silent first beat would draw a second hot cue on top of the
    // start cue kept there, in the silence. The start cue stays as it is and no cue joins it.
    it('keeps the start cue on the silent first beat alone when a countdown would land on it', () => {
      const at = (bars: number) => 4000 + beat(bars)
      const out = flowOutcome({
        existing: [
          { id: 'A', ms: 4000, kind: 1, color: 32 },
          { id: 'A-call', ms: 4000, kind: 0, color: null },
          { id: 'drop', ms: at(16), kind: 0, color: null },
        ],
        drops: [at(16)],
        previousDrops: [at(16)],
        beats: grid(400).map((ms) => 4000 + ms),
        strong: [],
        phrases: [],
        flow: { ...opener, rules: [opener.rules[1], MIX_IN.rules[0]] },
        soundFromMs: at(1),
      })
      expect(out.status).toBe('plan')
      expect(hotOf(out).map((c) => [c.id, c.ms, c.kind])).toEqual([['A', 4000, 1]])
      expect(callsOf(out)).toEqual([
        ['A-call', 4000],
        ['drop', at(16)],
      ])
    })
  })

  // A countdown from an early drop can walk back past where the music starts onto beats the
  // grid draws in the silence before it. A hot cue there starts the deck on nothing, so it is
  // left out as one before the grid's first beat is, and the drop keeps its CALL.
  describe('with a countdown from a drop near the start of the sound', () => {
    const drop = beat(20)
    const out = (flow: CueFlow, soundFromMs?: number) =>
      flowOutcome({
        existing: [],
        drops: [drop],
        previousDrops: [],
        beats: grid(400),
        strong: [],
        phrases: [],
        flow,
        soundFromMs,
      })
    const cuesOf = (o: ReturnType<typeof flowOutcome>) =>
      o.status === 'too-many' ? [] : o.wanted.map((c) => [c.ms, c.kind === 0 ? 'call' : 'hot'])

    it('puts no hot cue where the countdown lands before the sound starts, and keeps the CALL of the drop', () => {
      expect(cuesOf(out(MIX_IN, beat(8)))).toEqual([[drop, 'call']])
    })

    it('puts the hot cue where the countdown lands inside the music', () => {
      expect(cuesOf(out(MIX_IN_32, beat(8)))).toEqual([
        [drop, 'call'],
        [beat(12), 'hot'],
      ])
    })

    // The countdown reads where the sound starts as the start cue does: a beat whose kick sits a
    // few ms before the sound's rise is a beat that sounds.
    it('takes a countdown beat as sounding by the same reach the start cue uses', () => {
      expect(cuesOf(out(MIX_IN, beat(4) + BEAT_MS / 8))).toEqual([
        [drop, 'call'],
        [beat(4), 'hot'],
      ])
      expect(cuesOf(out(MIX_IN, beat(4) + BEAT_MS / 2))).toEqual([[drop, 'call']])
    })

    it('walks the countdown back to the first beat of the grid when the track does not say where the sound starts', () => {
      expect(cuesOf(out(MIX_IN))).toEqual([
        [drop, 'call'],
        [beat(4), 'hot'],
      ])
    })
  })
})
