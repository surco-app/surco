import { describe, expect, it } from 'vitest'
import {
  AFTER_THE_DROP,
  BUNDLED_FLOWS,
  CALLS_ONLY,
  type CueFlow,
  type CueRule,
  DROPS_ONLY,
  MIX_IN,
  MY_FLOW,
  ONE_AT_32,
  REKORDBOX_PHRASES,
  START_AND_DROP,
  START_AND_END,
} from './cueFlows'
import {
  diffCues,
  type ExistingCue,
  evaluateFlow,
  type FlowTrack,
  findDrops,
  flowOutcome,
  rejectedCues,
  validWantedSet,
} from './cueRules'

const grid = (bars: number): number[] => Array.from({ length: bars * 4 }, (_, i) => i * 500)
const beat = (bars: number): number => bars * 2000
const track = (over: Partial<FlowTrack> = {}): FlowTrack => ({
  beats: grid(200),
  drops: [beat(64)],
  strong: [],
  phrases: [],
  ...over,
})
const rule = (over: Partial<CueRule> = {}): CueRule => ({
  from: 'drop',
  direction: 'back',
  bars: 16,
  repeat: 1,
  when: 'fits',
  place: 'hot',
  color: { fixed: 1 },
  ...over,
})
const flow = (...rules: CueRule[]): CueFlow => ({ id: 't', name: '', markPoint: true, rules })

describe('evaluateFlow', () => {
  it('runs Mi flujo as the 16, 32, 48 countdown with a colour per repetition', () => {
    expect(evaluateFlow(MY_FLOW, track()).cues).toEqual([
      { ms: beat(16), place: 'both', color: 42, rule: 0, repetition: 3, bars: 48 },
      { ms: beat(32), place: 'both', color: 22, rule: 0, repetition: 2, bars: 32 },
      { ms: beat(48), place: 'both', color: 1, rule: 0, repetition: 1, bars: 16 },
    ])
  })

  it('goes forward from the drop and stops before the next one, so it never lands on it', () => {
    const forward = flow(rule({ direction: 'forward', repeat: 3 }))
    expect(
      evaluateFlow(forward, track({ drops: [beat(64), beat(112)] })).cues.map((c) => c.ms),
    ).toEqual([beat(80), beat(96), beat(128), beat(144), beat(160)])
  })

  it('repeats to the edge of the track when asked, whatever is in the way, with always', () => {
    const edge = flow(rule({ repeat: 'edge', when: 'always', color: { each: [1, 22] } }))
    const cues = evaluateFlow(edge, track()).cues
    expect(cues.map((c) => c.ms)).toEqual([beat(0), beat(16), beat(32), beat(48)])
    expect(cues.map((c) => c.color)).toEqual([22, 22, 22, 1])
  })

  it('counts from each phrase of a type rekordbox analysed', () => {
    const fromChorus = flow(rule({ from: 'chorus', bars: 8, place: 'call' }))
    const phrases = [
      { ms: beat(32), kind: 'chorus' as const },
      { ms: beat(40), kind: 'up' as const },
      { ms: beat(96), kind: 'chorus' as const },
    ]
    expect(evaluateFlow(fromChorus, track({ phrases })).cues).toEqual([
      { ms: beat(24), place: 'call', color: null, rule: 0, repetition: 1, bars: 8 },
      { ms: beat(88), place: 'call', color: null, rule: 0, repetition: 1, bars: 8 },
    ])
  })

  it('places a cue on the first or the last beat with distance zero', () => {
    const ends = flow(
      rule({ from: 'first-beat', bars: 0, when: 'always' }),
      rule({ from: 'last-beat', bars: 0, when: 'always', color: { fixed: 42 } }),
    )
    expect(evaluateFlow(ends, track()).cues.map((c) => [c.ms, c.color])).toEqual([
      [0, 1],
      [grid(200)[799], 42],
    ])
  })

  // A grid can start in the silence before the music (Eternity: three beats of nothing, then
  // the first kick). A hot cue there starts the deck on nothing and puts its phrases beats away
  // from the ones the DJ hears.
  it('puts the first-beat cue on the first beat that sounds, not on a beat of the grid in the silence before it', () => {
    const first = flow(rule({ from: 'first-beat', bars: 0, when: 'always' }))
    const cues = (soundFromMs?: number) =>
      evaluateFlow(first, track({ soundFromMs })).cues.map((c) => c.ms)
    expect(cues(1500)).toEqual([1500])
    expect(cues(1510)).toEqual([1500])
    expect(cues(1300)).toEqual([1500])
    expect(cues(0)).toEqual([0])
    expect(cues()).toEqual([0])
  })

  // A rule can walk forward from a phrase the grid starts in the silence before the music. The
  // repetitions in the silence start the deck on nothing and go, but the walk goes on into the
  // music, where the ones that sound are the cues the DJ asked for.
  it('skips the repetitions of a forward walk that fall before the sound starts and places the ones after', () => {
    const fromIntro = flow(
      rule({ from: 'intro', direction: 'forward', bars: 1, repeat: 4, when: 'always' }),
    )
    const silentIntro = track({ phrases: [{ ms: 0, kind: 'intro' }], soundFromMs: beat(2) })
    expect(evaluateFlow(fromIntro, silentIntro).cues.map((c) => [c.ms, c.repetition])).toEqual([
      [beat(2), 2],
      [beat(3), 3],
      [beat(4), 4],
    ])
    expect(
      rejectedCues(fromIntro, silentIntro)
        .filter((c) => c.ms < beat(8))
        .map((c) => [c.ms, c.reason]),
    ).toEqual([[beat(1), 'start']])
  })

  it('keeps the first beat of the grid when the sound is said to start after its last beat', () => {
    const first = flow(rule({ from: 'first-beat', bars: 0, when: 'always' }))
    expect(evaluateFlow(first, track({ soundFromMs: 9e9 })).cues.map((c) => c.ms)).toEqual([0])
  })

  it('skips a cue that would share a bar with an earlier rule cue, with si no cuadra', () => {
    const clear = flow(
      rule({ bars: 16 }),
      rule({ from: 'first-beat', bars: 0, when: 'clear' }),
      rule({ bars: 0, when: 'clear', place: 'call' }),
    )
    const out = evaluateFlow(clear, track({ drops: [beat(16) + 1500] }))
    expect(out.cues.map((c) => c.rule)).toEqual([0, 2])
  })

  it('crosses a chorus with no mark in it until the previous mark, where if it fits stops', () => {
    const strong = [{ start: beat(16), end: beat(40) }]
    const at = (when: CueRule['when']) =>
      evaluateFlow(flow(rule({ repeat: 3, when })), track({ strong })).cues.map((c) => c.ms)
    expect(at('fits')).toEqual([beat(48)])
    expect(at('previous')).toEqual([beat(16), beat(32), beat(48)])
  })

  it('keeps counting back past the start of the chorus the mark sits in, until the previous mark', () => {
    const strong = [{ start: beat(64), end: beat(100) }]
    const drops = [beat(80)]
    const at = (when: CueRule['when']) =>
      evaluateFlow(flow(rule({ repeat: 3, when })), track({ drops, strong })).cues.map((c) => c.ms)
    expect(at('fits')).toEqual([beat(64)])
    expect(at('previous')).toEqual([beat(32), beat(48), beat(64)])
  })

  it('stops until the previous mark on reaching the chorus that mark sits in', () => {
    const strong = [{ start: beat(32), end: beat(60) }]
    const drops = [beat(40), beat(80)]
    const cues = evaluateFlow(
      flow(rule({ repeat: 3, when: 'previous' })),
      track({ drops, strong }),
    ).cues
    expect(cues.map((c) => c.ms)).toEqual([beat(8), beat(24), beat(64)])
  })

  it('says why until the previous mark left each cue out', () => {
    const strong = [{ start: beat(32), end: beat(60) }]
    const drops = [beat(40), beat(80)]
    const out = rejectedCues(flow(rule({ repeat: 3, when: 'previous' })), track({ drops, strong }))
    expect(out.map((c) => [c.ms, c.reason])).toEqual([
      [beat(-8), 'start'],
      [beat(48), 'strong'],
      [beat(32), 'strong'],
    ])
  })

  it('skips the first beat cue when another cue comes within the bars it looks ahead', () => {
    const first = (drop: number) =>
      evaluateFlow(
        flow(rule({ bars: 16 }), rule({ from: 'first-beat', bars: 0, when: 'room', gap: 8 })),
        track({ drops: [drop] }),
      ).cues.map((c) => c.rule)
    expect(first(beat(23))).toEqual([0])
    expect(first(beat(24))).toEqual([1, 0])
  })

  it('looks ahead only, so a room cue after an earlier one still goes in', () => {
    const out = evaluateFlow(
      flow(
        rule({ from: 'first-beat', bars: 0, when: 'always' }),
        rule({ bars: 0, when: 'room', gap: 8 }),
      ),
      track({ drops: [beat(2)] }),
    )
    expect(out.cues.map((c) => c.rule)).toEqual([0, 1])
  })

  it('keeps the earlier rule when two rules land on the same spot', () => {
    const twice = flow(rule({ color: { fixed: 1 } }), rule({ color: { fixed: 42 } }))
    expect(evaluateFlow(twice, track()).cues.map((c) => c.color)).toEqual([1])
  })

  it('leaves the farthest hot cues out first past 8 and says which', () => {
    const drops = Array.from({ length: 4 }, (_, i) => beat(48 + 48 * i))
    const out = evaluateFlow(MY_FLOW, track({ beats: grid(400), drops }))
    expect(out.cues).toHaveLength(8)
    expect(out.trimmed.map((c) => [c.ms, c.bars])).toEqual([[beat(0), 48]])
  })

  it('never counts loose CALLs against the 8 hot cues', () => {
    const calls = flow(rule({ repeat: 'edge', when: 'always', place: 'call' }))
    const out = evaluateFlow(calls, track({ beats: grid(400), drops: [beat(400) - 500] }))
    expect(out.trimmed).toEqual([])
    expect(out.cues).toHaveLength(24)
    expect(out.cues.every((c) => c.place === 'call')).toBe(true)
  })

  it('plans nothing on a track without a grid', () => {
    expect(evaluateFlow(MY_FLOW, track({ beats: [] }))).toEqual({ cues: [], trimmed: [] })
  })
})

const outcome = (over: Partial<Parameters<typeof flowOutcome>[0]> = {}) =>
  flowOutcome({
    existing: [],
    drops: [beat(64)],
    previousDrops: [],
    beats: grid(200),
    strong: [],
    phrases: [],
    flow: MY_FLOW,
    ...over,
  })

describe('flowOutcome', () => {
  // Tracks marked before Surco looked for the first beat that sounds carry their A on the
  // first beat of the grid, in the silence. Marked again, the track kept that A and gained a
  // second start cue beside it: two letters for one start, and the deck still loaded on nothing.
  describe('on a track whose start cue was left in the silence before the music', () => {
    const START = flow(rule({ from: 'first-beat', bars: 0, when: 'always' }))
    const both = flow(rule({ from: 'first-beat', bars: 0, when: 'always', place: 'both' }))
    const hotA: ExistingCue = { id: 'a', ms: 0, kind: 1, color: 1 }
    const changes = (existing: ExistingCue[], over: Parameters<typeof outcome>[0] = {}) => {
      const out = outcome({ existing, drops: [], flow: START, soundFromMs: 1500, ...over })
      if (out.status !== 'plan') throw new Error(out.status)
      return diffCues(existing, out.wanted)
    }

    it('moves that cue to the first beat that sounds, with no second start cue', () => {
      expect(changes([hotA])).toEqual({
        insert: [],
        update: [{ id: 'a', kind: 1, color: 1, ms: 1500 }],
        remove: [],
      })
    })

    it('moves with it the memory cue paired with that start', () => {
      const memory: ExistingCue = { id: 'm', ms: 0, kind: 0, color: null }
      expect(changes([memory, hotA], { flow: both })).toEqual({
        insert: [],
        update: [
          { id: 'a', kind: 1, color: 1, ms: 1500 },
          { id: 'm', kind: 0, color: null, ms: 1500 },
        ],
        remove: [],
      })
    })

    // Only the cue on the very beat Surco used to put it on is Surco's old start: one the DJ
    // placed elsewhere near the start is theirs and stays.
    it('leaves where it is a cue the DJ put elsewhere before the music', () => {
      const own: ExistingCue = { id: 'a', ms: 700, kind: 1, color: 1 }
      const out = changes([own])
      expect(out.update.filter((u) => u.ms !== undefined)).toEqual([])
      expect(out.remove).toEqual([])
    })

    // Moved under its own id and also kept where it was by the CALL the plan wants there, the
    // one memory cue stood twice in the set and the save was refused whole.
    it('never puts the moved memory cue twice in the set when a CALL is planned where it was', () => {
      const memory: ExistingCue = { id: 'm', ms: 0, kind: 0, color: null }
      const withCall = flow(
        rule({ from: 'first-beat', bars: 0, when: 'always', place: 'both' }),
        rule({ bars: 16, place: 'call' }),
      )
      const existing = [memory, hotA]
      const out = outcome({ existing, drops: [beat(16)], flow: withCall, soundFromMs: 1500 })
      if (out.status !== 'plan') throw new Error(out.status)
      const ids = out.wanted.flatMap((w) => w.id ?? [])
      expect(ids).toEqual([...new Set(ids)])
      expect(validWantedSet(out.wanted, existing)).toEqual({ ok: true })
    })

    // Left behind alone on the grid's first beat, the memory cue reads as a drop marked in
    // the silence the next time the track is marked.
    it('takes away the memory cue of the old start when the new start carries none', () => {
      const memory: ExistingCue = { id: 'm', ms: 0, kind: 0, color: null }
      expect(changes([memory, hotA])).toEqual({
        insert: [],
        update: [{ id: 'a', kind: 1, color: 1, ms: 1500 }],
        remove: ['m'],
      })
    })

    // What the DJ moved or locked there is their word, and a loop cannot be moved at all: the
    // program refuses every cue of a track whose loop changed.
    it('leaves on the first beat of the grid a cue the DJ keeps there, and a loop', () => {
      const still = (existing: ExistingCue[], over: Parameters<typeof outcome>[0] = {}) =>
        changes(existing, over).update.filter((u) => u.ms !== undefined)
      expect(still([hotA], { kept: ['a'] })).toEqual([])
      expect(still([hotA], { byHand: [0] })).toEqual([])
      expect(still([{ ...hotA, loop: true }])).toEqual([])
    })

    // The start Surco itself put on the first beat that sounds, more than 3 s in: the plan of
    // the previous drops was drawn from the grid's first beat, the cue fitted neither plan and
    // the whole track fell to marking by hand.
    it('knows its own start cue under the flow that placed it, however far in the sound starts', () => {
      const withStart = flow(rule({ from: 'first-beat', bars: 0, when: 'always' }), rule())
      const first = outcome({ flow: withStart, soundFromMs: 4000 })
      if (first.status !== 'plan') throw new Error(first.status)
      const existing = first.wanted.map((w, i) => ({ ...w, id: `c${i}` }))
      expect(existing.some((c) => c.kind !== 0 && c.ms === 4000)).toBe(true)
      const again = outcome({
        existing,
        previousDrops: [beat(64)],
        flow: flow(rule()),
        previousFlow: withStart,
        soundFromMs: 4000,
      })
      expect(again.status).toBe('plan')
    })

    it('moves nothing on a grid that starts with the music', () => {
      expect(changes([hotA], { soundFromMs: 0 })).toEqual({ insert: [], update: [], remove: [] })
    })
  })

  it('pairs no CALL with the hot cue of a flow that places only a hot cue', () => {
    expect(outcome({ flow: ONE_AT_32 })).toEqual({
      status: 'plan',
      wanted: [
        { ms: beat(64), kind: 0, color: null },
        { ms: beat(32), kind: 1, color: 22 },
      ],
      hot: [{ ms: beat(32), kind: 1, color: 22 }],
      trimmed: [],
    })
  })

  it('leaves only the CALL of the drop with Solo CALL', () => {
    expect(outcome({ flow: CALLS_ONLY })).toEqual({
      status: 'plan',
      wanted: [{ ms: beat(64), kind: 0, color: null }],
      hot: [],
      trimmed: [],
    })
  })

  it('keeps the rekordbox ID of every cue it keeps, so saving is a diff by identity', () => {
    const existing: ExistingCue[] = [
      { id: 'h', ms: beat(48), kind: 5, color: 1 },
      { id: 'p', ms: beat(48), kind: 0, color: null },
      { id: 'd', ms: beat(64), kind: 0, color: 0 },
    ]
    const out = outcome({ existing, previousDrops: [beat(64)] })
    if (out.status !== 'plan') throw new Error(out.status)
    expect(out.wanted.filter((w) => w.id !== undefined)).toEqual([
      { id: 'p', ms: beat(48), kind: 0, color: null },
      { id: 'd', ms: beat(64), kind: 0, color: 0 },
      { id: 'h', ms: beat(48), kind: 3, color: 1 },
    ])
  })

  it('lists the hot cues the 8 limit leaves out, so the user sees which ones', () => {
    const drops = Array.from({ length: 4 }, (_, i) => beat(48 + 48 * i))
    const out = outcome({ drops, beats: grid(400) })
    expect(out.status === 'plan' && out.trimmed).toEqual([beat(0)])
  })

  it('counts cues of the flow that generated the draft as fitting when switching flows', () => {
    const fromMine = outcome()
    if (fromMine.status !== 'plan') throw new Error(fromMine.status)
    const existing = fromMine.wanted.map((w, i) => ({ ...w, id: `e${i}` }))
    const switched = outcome({
      existing,
      previousDrops: [beat(64)],
      flow: ONE_AT_32,
      previousFlow: MY_FLOW,
    })
    expect(switched.status).toBe('plan')
    expect(switched.status === 'plan' && switched.hot).toEqual([
      { ms: beat(32), kind: 1, color: 22 },
    ])
  })
})

describe('flowOutcome with a rule that places only a CALL', () => {
  const callAt32 = flow(rule({ bars: 32, place: 'call' }))

  it('writes the CALL the rule places, so a CALL rule is not silently dropped', () => {
    expect(outcome({ flow: callAt32 })).toEqual({
      status: 'plan',
      wanted: [
        { ms: beat(64), kind: 0, color: null },
        { ms: beat(32), kind: 0, color: null },
      ],
      hot: [],
      trimmed: [],
    })
  })

  it('keeps the rekordbox CALL already near that spot instead of inserting a second one', () => {
    const existing: ExistingCue[] = [
      { id: 'd', ms: beat(64), kind: 0, color: null },
      { id: 'c', ms: beat(32) + 20, kind: 0, color: null },
    ]
    const out = outcome({ existing, previousDrops: [beat(64)], flow: callAt32 })
    if (out.status !== 'plan') throw new Error(out.status)
    expect(out.wanted).toContainEqual({ id: 'c', ms: beat(32) + 20, kind: 0, color: null })
    expect(diffCues(existing, out.wanted)).toEqual({ insert: [], update: [], remove: [] })
  })
})

describe('flowOutcome run again on its own output', () => {
  const callRules: CueFlow[] = (['back', 'forward'] as const).flatMap((direction) =>
    [4, 8, 16, 32].flatMap((bars) =>
      ([1, 2, 3, 'edge'] as const).flatMap((repeat) =>
        (['fits', 'always'] as const).map((when) =>
          flow(rule({ direction, bars, repeat, when, place: 'call' })),
        ),
      ),
    ),
  )
  const flows: CueFlow[] = [
    ...BUNDLED_FLOWS,
    ...callRules,
    {
      ...MY_FLOW,
      rules: [...MY_FLOW.rules, rule({ direction: 'forward', bars: 8, place: 'call' })],
    },
  ]
  const dropSets = [[beat(64)], [beat(64), beat(128)], [beat(40), beat(112)]]

  it('changes nothing, so a CALL a rule placed never turns into a drop that grows more CALLs', () => {
    for (const f of flows)
      for (const drops of dropSets) {
        let existing: ExistingCue[] = []
        let marked = drops
        for (let round = 0; round < 3; round++) {
          const out = outcome({ existing, drops: marked, previousDrops: marked, flow: f })
          if (out.status !== 'plan') throw new Error(`${out.status} on round ${round}`)
          if (round > 0)
            expect(
              diffCues(existing, out.wanted),
              `${JSON.stringify(f.rules)} ${drops} round ${round}`,
            ).toEqual({ insert: [], update: [], remove: [] })
          existing = out.wanted.map((w, i) => ({ ...w, id: w.id ?? `r${round}-${i}` }))
          marked = findDrops(
            existing.filter((c) => c.kind === 0).map((c) => c.ms),
            existing.filter((c) => c.kind !== 0).map((c) => c.ms),
          )
        }
      }
  })
})

describe('diffCues', () => {
  const existing: ExistingCue[] = [
    { id: 'a', ms: beat(16), kind: 1, color: 1 },
    { id: 'b', ms: beat(16), kind: 0, color: null },
    { id: 'c', ms: beat(64), kind: 0, color: null },
  ]

  it('moves a kept cue in place instead of deleting and inserting it', () => {
    expect(
      diffCues(existing, [
        { id: 'a', ms: beat(20), kind: 1, color: 1 },
        { id: 'b', ms: beat(20), kind: 0, color: null },
        { id: 'c', ms: beat(64), kind: 0, color: null },
      ]),
    ).toEqual({
      insert: [],
      update: [
        { id: 'a', kind: 1, color: 1, ms: beat(20) },
        { id: 'b', kind: 0, color: null, ms: beat(20) },
      ],
      remove: [],
    })
  })

  it('inserts cues without an ID and removes the rekordbox cues the set left out', () => {
    expect(
      diffCues(existing, [
        { id: 'c', ms: beat(64), kind: 0, color: null },
        { ms: beat(48), kind: 1, color: 22 },
      ]),
    ).toEqual({ insert: [{ ms: beat(48), kind: 1, color: 22 }], update: [], remove: ['a', 'b'] })
  })

  it('writes a new letter or colour without a position when the cue did not move', () => {
    expect(diffCues(existing, [{ id: 'a', ms: beat(16), kind: 2, color: 42 }]).update).toEqual([
      { id: 'a', kind: 2, color: 42 },
    ])
  })
})

describe('flowOutcome for a flow that leaves the point unmarked', () => {
  const unmarked = (f: CueFlow): CueFlow => ({ ...f, markPoint: false })

  it('places what the rules draw from the point and no CALL on it, for the DJ who does not mark drops', () => {
    expect(outcome({ flow: unmarked(ONE_AT_32), point: beat(64) })).toEqual({
      status: 'plan',
      wanted: [{ ms: beat(32), kind: 1, color: 22 }],
      hot: [{ ms: beat(32), kind: 1, color: 22 }],
      trimmed: [],
    })
  })

  it('keeps the CALL a rule itself puts on the point, since the flow asked for it', () => {
    const onPoint = unmarked(flow(rule({ bars: 0, place: 'both' })))
    const out = outcome({ flow: onPoint, point: beat(64) })
    expect(out.status === 'plan' && out.wanted).toEqual([
      { ms: beat(64), kind: 1, color: 1 },
      { ms: beat(64), kind: 0, color: null },
    ])
  })

  it('marks the point as before when the flow marks it or no point is being placed', () => {
    expect(outcome({ flow: ONE_AT_32, point: beat(64) })).toEqual(outcome({ flow: ONE_AT_32 }))
    expect(outcome({ flow: unmarked(ONE_AT_32) })).toEqual(outcome({ flow: ONE_AT_32 }))
  })
})

// The track the flow picker draws each shipped flow on: 6 minutes at 128 BPM, sound from the
// first beat, drops at 2:00 and 4:15 and rekordbox's outro at 5:00. What a flow places here is
// what the DJ is promised by its name, so each one is pinned mark by mark.
describe('the shipped flows on the example track', () => {
  const BEAT_MS = 60000 / 128
  const BAR_MS = 4 * BEAT_MS
  const beats = Array.from({ length: (360000 / BEAT_MS) | 0 }, (_, i) => i * BEAT_MS)
  const DROPS = [120000, 255000]
  const OUTRO = 300000
  const phrases = [
    { ms: 0, kind: 'intro' as const },
    { ms: 30000, kind: 'up' as const },
    { ms: DROPS[0], kind: 'chorus' as const },
    { ms: 210000, kind: 'down' as const },
    { ms: DROPS[1], kind: 'chorus' as const },
    { ms: OUTRO, kind: 'outro' as const },
  ]
  const marks = (
    f: CueFlow,
    withPhrases = phrases,
    over: Partial<Parameters<typeof flowOutcome>[0]> = {},
  ) => {
    const out = flowOutcome({
      existing: [],
      drops: DROPS,
      previousDrops: [],
      beats,
      strong: [],
      phrases: withPhrases,
      flow: f,
      soundFromMs: 0,
      soundToMs: 360000,
      ...over,
    })
    if (out.status !== 'plan') throw new Error(out.status)
    return [...out.wanted].sort((a, b) => a.ms - b.ms || a.kind - b.kind)
  }
  const call = (ms: number) => ({ ms, kind: 0, color: null })
  const hot = (ms: number, kind: number, color: number) => ({ ms, kind, color })

  it('puts only a CALL on each drop with Solo drops, for the DJ who keeps the hot cues free', () => {
    expect(marks(DROPS_ONLY)).toEqual([call(DROPS[0]), call(DROPS[1])])
  })

  // A hot cue, not a CALL: Surco reads a lone CALL as a drop, and another flow would count a
  // mix-in cue back from the outro.
  it('adds a red hot cue where rekordbox says the outro starts with Frases de rekordbox', () => {
    expect(marks(REKORDBOX_PHRASES)).toEqual([call(DROPS[0]), call(DROPS[1]), hot(OUTRO, 1, 42)])
  })

  it('marks only where the outro starts when rekordbox splits it into two phrases in a row', () => {
    const split = [...phrases, { ms: OUTRO + 16 * BAR_MS, kind: 'outro' as const }]
    expect(marks(REKORDBOX_PHRASES, split)).toEqual([
      call(DROPS[0]),
      call(DROPS[1]),
      hot(OUTRO, 1, 42),
    ])
  })

  it('still counts from every phrase of a run for a flow of the DJ, as it did before', () => {
    const each = flow(rule({ from: 'outro', bars: 0, when: 'always', place: 'call' }))
    const split = [...phrases, { ms: OUTRO + 16 * BAR_MS, kind: 'outro' as const }]
    expect(evaluateFlow(each, { beats, drops: [], strong: [], phrases: split }).cues).toHaveLength(
      2,
    )
  })

  it('leaves another flow nothing to add before the outro on a track marked with Frases de rekordbox', () => {
    const existing = marks(REKORDBOX_PHRASES).map((c, i) => ({ id: `c${i}`, ...c }))
    const drops = findDrops(
      existing.filter((c) => c.kind === 0).map((c) => c.ms),
      existing.filter((c) => c.kind !== 0).map((c) => c.ms),
    )
    const out = flowOutcome({
      existing,
      drops,
      previousDrops: drops,
      beats,
      strong: [],
      phrases,
      flow: MIX_IN,
      previousFlow: REKORDBOX_PHRASES,
      soundFromMs: 0,
    })
    if (out.status !== 'plan') throw new Error(out.status)
    expect(out.wanted.filter((c) => c.ms > DROPS[1] && c.ms < OUTRO)).toEqual([])
  })

  it('still puts the drop CALLs with Frases de rekordbox on a track rekordbox has no phrases for', () => {
    expect(marks(REKORDBOX_PHRASES, [])).toEqual([call(DROPS[0]), call(DROPS[1])])
  })

  it('puts an orange hot cue 16 bars after each drop with Después del drop', () => {
    expect(marks(AFTER_THE_DROP)).toEqual([
      call(DROPS[0]),
      hot(DROPS[0] + 16 * BAR_MS, 1, 35),
      call(DROPS[1]),
      hot(DROPS[1] + 16 * BAR_MS, 2, 35),
    ])
  })

  // rekordbox leaves a CALL in the first bar of every track it analyses. It is no drop: a hot cue
  // 16 bars into the intro is no cue a DJ asked for. The CALL itself stays as it is.
  describe('with rekordbox’s CALL in the first bar', () => {
    const auto = { id: 'auto', ms: BEAT_MS, kind: 0, color: null }
    const withAuto = { existing: [auto], drops: [BEAT_MS, ...DROPS], previousDrops: [BEAT_MS] }

    it('counts nothing from it with Después del drop', () => {
      expect(marks(AFTER_THE_DROP, phrases, withAuto)).toEqual([
        auto,
        call(DROPS[0]),
        hot(DROPS[0] + 16 * BAR_MS, 1, 35),
        call(DROPS[1]),
        hot(DROPS[1] + 16 * BAR_MS, 2, 35),
      ])
    })

    it('still lets Mix in 64 treat it as before', () => {
      expect(marks(MIX_IN, phrases, withAuto)).toEqual([
        auto,
        hot(DROPS[0] - 16 * BAR_MS, 1, 22),
        call(DROPS[0]),
        hot(DROPS[1] - 16 * BAR_MS, 2, 22),
        call(DROPS[1]),
      ])
    })
  })

  it('starts the track on a yellow A and mixes in 16 bars before each drop with Entrada y drop', () => {
    expect(marks(START_AND_DROP)).toEqual([
      hot(0, 1, 32),
      hot(DROPS[0] - 16 * BAR_MS, 2, 22),
      call(DROPS[0]),
      hot(DROPS[1] - 16 * BAR_MS, 3, 22),
      call(DROPS[1]),
    ])
  })

  describe('with a start cue the DJ already has', () => {
    const blue = { id: 'blue', ms: 1200, kind: 1, color: 1 }

    it('takes it as the start cue as it is, with no yellow one beside it', () => {
      expect(marks(START_AND_DROP, phrases, { existing: [blue] })).toEqual([
        blue,
        hot(DROPS[0] - 16 * BAR_MS, 2, 22),
        call(DROPS[0]),
        hot(DROPS[1] - 16 * BAR_MS, 3, 22),
        call(DROPS[1]),
      ])
    })

    it('keeps its letter and gives the other cues the letters left', () => {
      const c = { ...blue, kind: 3 }
      expect(
        marks(START_AND_DROP, phrases, { existing: [c] })
          .filter((m) => m.kind !== 0)
          .map((m) => [m.ms, m.kind]),
      ).toEqual([
        [1200, 3],
        [DROPS[0] - 16 * BAR_MS, 1],
        [DROPS[1] - 16 * BAR_MS, 2],
      ])
    })

    it('adds nothing on a second pass', () => {
      const first = marks(START_AND_DROP, phrases, { existing: [blue] }).map((c, i) => ({
        ...c,
        id: c.id ?? `n${i}`,
      }))
      const again = marks(START_AND_DROP, phrases, {
        existing: first,
        previousDrops: DROPS,
        previousFlow: START_AND_DROP,
      })
      expect(diffCues(first, again)).toEqual({ insert: [], update: [], remove: [] })
    })

    // The owner's rule for a start cue left on the grid's first beat before the music: it moves
    // to the first beat that sounds. Surco cannot tell its own old start from a cue the DJ put
    // there by hand, so the cue keeps its colour and letter, and the CALL that went with it moves
    // with it rather than being lost.
    it('moves one left on the first beat of the grid in the silence to the first beat that sounds, as it is', () => {
      const silent = { id: 'silent', ms: 0, kind: 2, color: 1 }
      const out = marks(START_AND_DROP, phrases, { existing: [silent], soundFromMs: BEAT_MS * 2 })
      expect(out.filter((c) => c.kind !== 0)).toEqual([
        { id: 'silent', ms: BEAT_MS * 2, kind: 2, color: 1 },
        hot(DROPS[0] - 16 * BAR_MS, 1, 22),
        hot(DROPS[1] - 16 * BAR_MS, 3, 22),
      ])
    })

    it('moves the CALL that went with it along with it', () => {
      const silent = { id: 'silent', ms: 0, kind: 2, color: 1 }
      const pair = { id: 'pair', ms: 0, kind: 0, color: null }
      const out = marks(START_AND_DROP, phrases, {
        existing: [silent, pair],
        soundFromMs: BEAT_MS * 2,
      })
      expect(out.filter((c) => c.ms < BAR_MS)).toEqual([
        { id: 'pair', ms: BEAT_MS * 2, kind: 0, color: null },
        { id: 'silent', ms: BEAT_MS * 2, kind: 2, color: 1 },
      ])
    })

    // With the DJ's own start already in the music, the cue on the grid's first beat is no
    // start Surco needs to move: it is the DJ's, and stays where it is with its CALL.
    it('leaves one on the grid’s first beat in the silence as it is when the DJ already has a start', () => {
      const silent = { id: 'silent', ms: 0, kind: 2, color: 1 }
      const pair = { id: 'pair', ms: 0, kind: 0, color: null }
      const own = { id: 'own', ms: BEAT_MS * 3, kind: 1, color: 5 }
      const out = marks(START_AND_DROP, phrases, {
        existing: [silent, pair, own],
        soundFromMs: BEAT_MS * 2,
      })
      expect(out.filter((c) => c.ms < BAR_MS)).toEqual([pair, silent, own])
    })

    // The window starts where the music does: a cue on the seventh beat is the DJ's own mark
    // inside the music, not a start, and the track still gets its start cue.
    it('places the start cue beside a hot cue a bar and more into the music, and leaves that one as it is', () => {
      const own = { id: 'own', ms: BEAT_MS * 6, kind: 5, color: 1 }
      const out = marks(START_AND_DROP, phrases, { existing: [own] })
      expect(out.filter((c) => c.kind !== 0 && c.ms < BAR_MS * 2)).toEqual([hot(0, 1, 32), own])
    })

    it('does not take a hot cue in the silence before the music as the start', () => {
      const early = { id: 'early', ms: BEAT_MS, kind: 5, color: 1 }
      const out = marks(START_AND_DROP, phrases, { existing: [early], soundFromMs: BEAT_MS * 2 })
      expect(out.filter((c) => c.kind !== 0 && c.ms < BAR_MS)).toEqual([
        early,
        hot(BEAT_MS * 2, 1, 32),
      ])
    })

    // A track that starts sounding past the first seconds: the DJ's start on the second beat
    // that sounds is no cue of the plan and is past those seconds, so the whole track went to
    // manual and the flow was never laid around it. The cue stays where the DJ put it.
    it('lays the flow around the DJ’s own start where the music starts past the first seconds', () => {
      const from = BEAT_MS * 11
      const own = { id: 'own', ms: from + BEAT_MS, kind: 1, color: 5 }
      const out = marks(START_AND_DROP, phrases, { existing: [own], soundFromMs: from })
      expect(out.filter((c) => c.kind !== 0)).toEqual([
        own,
        hot(DROPS[0] - 16 * BAR_MS, 2, 22),
        hot(DROPS[1] - 16 * BAR_MS, 3, 22),
      ])
    })

    it('keeps a hot cue right on the first beat that sounds as the start, with no second one', () => {
      const onIt = { id: 'on', ms: BEAT_MS * 2, kind: 1, color: 1 }
      const out = marks(START_AND_DROP, phrases, { existing: [onIt], soundFromMs: BEAT_MS * 2 })
      expect(out.filter((c) => c.kind !== 0 && c.ms < BAR_MS * 2)).toEqual([onIt])
    })
  })

  // The music stops at 5:37.5 and the last drop is at 5:15: 16 bars after it is past the end.
  it('places no hot cue after a drop whose 16 bars run past the music with Después del drop', () => {
    const late = [DROPS[0], 315000]
    const end = { drops: late, soundToMs: 340000 }
    expect(marks(AFTER_THE_DROP, phrases, end)).toEqual([
      call(DROPS[0]),
      hot(DROPS[0] + 16 * BAR_MS, 1, 35),
      call(late[1]),
    ])
  })

  it('still lets a flow of the DJ walk on into the silence, as it did before', () => {
    const forward = flow(rule({ direction: 'forward', when: 'always' }))
    const late = { beats, drops: [315000], strong: [], phrases: [], soundToMs: 340000 }
    expect(evaluateFlow(forward, late).cues.map((c) => c.ms)).toEqual([345000])
  })

  const startAndDrops = [
    hot(0, 1, 32),
    hot(DROPS[0] - 16 * BAR_MS, 2, 22),
    call(DROPS[0]),
    hot(DROPS[1] - 16 * BAR_MS, 3, 22),
    call(DROPS[1]),
  ]

  // The way out is where rekordbox says the outro starts, the same red hot cue Frases de
  // rekordbox places: it stands on rekordbox's own phrase line, measured by nothing new.
  it('adds a red hot cue where rekordbox says the outro starts to mix out with Entrada y salida', () => {
    expect(marks(START_AND_END)).toEqual([...startAndDrops, hot(OUTRO, 5, 42)])
  })

  it('takes the way out of Entrada y salida from the rule Frases de rekordbox uses', () => {
    expect(START_AND_END.rules[START_AND_END.rules.length - 1]).toBe(REKORDBOX_PHRASES.rules[0])
  })

  it('marks only where the outro starts with Entrada y salida when rekordbox splits it in two', () => {
    const split = [...phrases, { ms: OUTRO + 16 * BAR_MS, kind: 'outro' as const }]
    expect(marks(START_AND_END, split)).toEqual([...startAndDrops, hot(OUTRO, 5, 42)])
  })

  it('places no way out on a track rekordbox has no phrases for, and says nothing of it', () => {
    expect(marks(START_AND_END, [])).toEqual(startAndDrops)
  })

  // The way out is the outro that ends the track. rekordbox may call a stretch mid-track an
  // outro, or break the outro with another phrase and resume it: a cue there cuts the last drop
  // or mixes out before the track does, so only the last run counts, and only after the last drop.
  describe('the way out of Entrada y salida and Frases de rekordbox', () => {
    const MID_OUTRO = 480 * BEAT_MS
    const before = [
      ...phrases.slice(0, 4),
      { ms: MID_OUTRO, kind: 'outro' as const },
      { ms: DROPS[1], kind: 'chorus' as const },
    ]

    it('places none at an outro rekordbox labels before the last drop, with none after it', () => {
      expect(marks(START_AND_END, before)).toEqual(startAndDrops)
      expect(marks(REKORDBOX_PHRASES, before)).toEqual([call(DROPS[0]), call(DROPS[1])])
    })

    it('places it at the start of the last run when the outro is broken and resumed after the last drop', () => {
      const resumed = [
        ...phrases.slice(0, 5),
        { ms: 280000, kind: 'outro' as const },
        { ms: 290000, kind: 'up' as const },
        { ms: OUTRO, kind: 'outro' as const },
      ]
      expect(marks(START_AND_END, resumed)).toEqual([...startAndDrops, hot(OUTRO, 5, 42)])
      expect(marks(REKORDBOX_PHRASES, resumed)).toEqual([
        call(DROPS[0]),
        call(DROPS[1]),
        hot(OUTRO, 1, 42),
      ])
    })

    it('places it on a track with no drops, at the last run of the outro', () => {
      const out = marks(REKORDBOX_PHRASES, [...before, { ms: OUTRO, kind: 'outro' as const }], {
        drops: [],
      })
      expect(out).toEqual([hot(OUTRO, 1, 42)])
    })

    it('still counts from every outro phrase for a flow of the DJ, as it did before', () => {
      const each = flow(rule({ from: 'outro', bars: 0, when: 'always', place: 'call' }))
      const track = { beats, drops: DROPS, strong: [], phrases: [...before, phrases[5]] }
      expect(evaluateFlow(each, track).cues.map((c) => c.ms)).toEqual([MID_OUTRO, OUTRO])
    })
  })
})
