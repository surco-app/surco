import { describe, expect, it } from 'vitest'
import { relocatedGrid } from './analysisShift'
import { quantizePoints } from './cueBeats'
import {
  type CueDraft,
  type DraftAction,
  type DraftContext,
  type DraftCue,
  draftDrops,
  draftGridChanged,
  draftGridEdited,
  draftPoints,
  dropFits,
  freeLetters,
  ghostOf,
  gridRequestOf,
  reduceDraft,
  startDraft,
  wantedOfDraft,
} from './cueDraft'
import {
  CALLS_ONLY,
  type CueFlow,
  MIX_IN_3X64,
  MY_FLOW,
  ONE_AT_32,
  START_AND_END,
} from './cueFlows'
import { callsFull, type ExistingCue, HOT_KINDS, validWantedSet } from './cueRules'
import { CUE_SLOTS } from './cueSlots'
import {
  autoFitGrid,
  type EditableGrid,
  gridBeats,
  pinGrid,
  readsOnOwnLines,
  shiftGrid,
} from './gridEdit'
import { fixtureGridEngine } from './gridEngine/fixture'
import { TRAKTOR_SLOTS } from './traktorContent'

const beats = Array.from({ length: 800 }, (_, i) => i * 500)
const bar = (n: number) => n * 2000
const KEPT: CueFlow[] = [MY_FLOW, ONE_AT_32, CALLS_ONLY]
const ctx = { beats, snapTo: beats, strong: [], phrases: [], flows: KEPT }
const run = (state: CueDraft, ...actions: DraftAction[]) =>
  actions.reduce((s, a) => reduceDraft(s, a, ctx), state)
const empty = () => startDraft([], 'mine')
const at = (s: CueDraft, ms: number, hot: boolean) =>
  s.cues.find((c) => c.ms === ms && (c.kind !== 0) === hot)

const hotOf = (s: { cues: DraftCue[] }) =>
  s.cues
    .filter((c) => c.kind !== 0)
    .sort((a, b) => a.ms - b.ms)
    .map((c) => [c.ms, c.kind, c.color])

describe('reduceDraft', () => {
  it('marks a drop on the nearest beat and lets the flow draw the countdown', () => {
    const s = run(empty(), { type: 'mark-drop', ms: bar(64) + 120 })
    expect(draftDrops(s.cues)).toEqual([bar(64)])
    expect(s.cues.filter((c) => c.kind !== 0).map((c) => [c.ms, c.kind, c.color])).toEqual([
      [bar(16), 1, 42],
      [bar(32), 2, 22],
      [bar(48), 3, 1],
    ])
  })

  it('draws with the bundled flow when the flow of the draft was deleted, since that is the flow Surco falls back to', () => {
    const s = reduceDraft(startDraft([], 'gone'), { type: 'mark-drop', ms: bar(80) }, ctx)
    expect(s.cues.filter((c) => c.kind !== 0).map((c) => [c.ms, c.color])).toEqual([[bar(64), 22]])
  })

  it('keeps one drop when the same position is marked twice', () => {
    const s = run(
      empty(),
      { type: 'mark-drop', ms: bar(64) },
      { type: 'mark-drop', ms: bar(64) + 10 },
    )
    expect(draftDrops(s.cues)).toEqual([bar(64)])
  })

  it('marking a point after moving a countdown cue keeps the move and adds the new point’s cues into the free letters', () => {
    const marked = run(empty(), { type: 'mark-drop', ms: bar(64) })
    const a = at(marked, bar(16), true)
    const moved = run(marked, { type: 'move', key: a?.key as string, ms: bar(20) })
    const s = run(moved, { type: 'mark-drop', ms: bar(128) })
    expect(s.notice).toBeNull()
    expect(draftDrops(s.cues)).toEqual([bar(64), bar(128)])
    expect(hotOf(s)).toEqual([
      [bar(20), 1, 42],
      [bar(32), 2, 22],
      [bar(48), 3, 1],
      [bar(80), 5, 42],
      [bar(96), 6, 22],
      [bar(112), 7, 1],
    ])
    for (const ms of [bar(80), bar(96), bar(112), bar(128)]) expect(at(s, ms, false)).toBeDefined()
  })

  describe('a track with hand-placed hot cues the flow does not match', () => {
    const hand = (...cues: [string, number, number, number][]) =>
      startDraft(
        cues.map(([id, ms, kind, color]) => ({ id, ms, kind, color })),
        'mine',
      )

    it('adds the flow’s missing hot cues with their CALLs into the free letters and never touches a hand cue', () => {
      const start = hand(['h', bar(40), 2, 9])
      const s = run(start, { type: 'mark-drop', ms: bar(64) })
      expect(s.notice).toBeNull()
      expect(s.cues.find((c) => c.key === 'h')).toEqual({
        key: 'h',
        id: 'h',
        ms: bar(40),
        kind: 2,
        color: 9,
      })
      expect(hotOf(s)).toEqual([
        [bar(16), 1, 42],
        [bar(32), 3, 22],
        [bar(40), 2, 9],
        [bar(48), 5, 1],
      ])
      for (const ms of [bar(16), bar(32), bar(48), bar(64)]) expect(at(s, ms, false)).toBeDefined()
    })

    it('skips a flow hot cue where a hand cue already sits, keeping that one with its letter and colour and adding no CALL under it', () => {
      const s = run(hand(['h', bar(40), 2, 9], ['k', bar(48), 5, 7]), {
        type: 'mark-drop',
        ms: bar(64),
      })
      expect(hotOf(s)).toEqual([
        [bar(16), 1, 42],
        [bar(32), 3, 22],
        [bar(40), 2, 9],
        [bar(48), 5, 7],
      ])
      expect(at(s, bar(48), false)).toBeUndefined()
    })

    it('places what fits nearest the point when the free letters run out and says which were left out', () => {
      const start = hand(
        ['a', bar(2), 1, 9],
        ['b', bar(4), 2, 9],
        ['c', bar(6), 3, 9],
        ['d', bar(8), 5, 9],
        ['e', bar(10), 6, 9],
        ['f', bar(12), 7, 9],
      )
      const s = run(start, { type: 'mark-drop', ms: bar(64) })
      expect(s.notice).toBeNull()
      expect(hotOf(s).slice(6)).toEqual([
        [bar(32), 8, 22],
        [bar(48), 9, 1],
      ])
      expect(s.trimmed).toEqual([bar(16)])
      expect(at(s, bar(16), false)).toBeUndefined()
      expect(at(s, bar(64), false)).toBeDefined()
    })
  })

  it('marks a drop on a countdown cue and keeps that CALL as the drop', () => {
    const marked = run(empty(), { type: 'mark-drop', ms: bar(64) })
    const s = run(marked, { type: 'mark-drop', ms: bar(48) })
    expect(s).not.toBe(marked)
    expect(draftDrops(s.cues)).toContain(bar(48))
    expect(at(s, bar(48), false)).toBeDefined()
  })

  it('moves a hot cue with the CALL under it, snapped to the beat, and keeps its letter', () => {
    const marked = run(empty(), { type: 'mark-drop', ms: bar(64) })
    const b = at(marked, bar(32), true)
    const s = run(marked, { type: 'move', key: b?.key as string, ms: bar(36) + 200 })
    expect(at(s, bar(36), true)).toMatchObject({ kind: 2, color: 22 })
    expect(at(s, bar(36), false)).toBeDefined()
    expect(at(s, bar(32), false)).toBeUndefined()
  })

  it('keeps a hot cue the DJ moved, recoloured or relettered when the next drop regenerates the flow', () => {
    const marked = run(empty(), { type: 'mark-drop', ms: bar(64) })
    const a = at(marked, bar(16), true)?.key as string
    const b = at(marked, bar(32), true)?.key as string
    const c = at(marked, bar(48), true)?.key as string
    const edited = run(
      marked,
      { type: 'move', key: a, ms: bar(0) },
      { type: 'recolour', key: b, color: 5 },
      { type: 'reletter', key: c, kind: 7 },
    )
    const s = run(edited, { type: 'mark-drop', ms: bar(128) })
    expect(s.cues.find((x) => x.key === a)).toMatchObject({ ms: bar(0), kind: 1, color: 42 })
    expect(s.cues.find((x) => x.key === b)).toMatchObject({ ms: bar(32), kind: 2, color: 5 })
    expect(s.cues.find((x) => x.key === c)).toMatchObject({ ms: bar(48), kind: 7, color: 1 })
    const hot = s.cues.filter((x) => x.kind !== 0)
    expect(new Set(hot.map((x) => x.kind)).size).toBe(hot.length)
    expect(validWantedSet(wantedOfDraft(s.cues), [])).toEqual({ ok: true })
  })

  it('clears every hot cue and CALL but the loops in one undoable step, leaving a valid set', () => {
    const live = [
      { id: 'l', ms: bar(16), kind: 1, color: 1 },
      { id: 'm', ms: bar(80), kind: 0, color: null },
    ]
    const marked = run(
      startDraft(live, 'mine', ['l', 'm']),
      { type: 'mark-drop', ms: bar(64) },
      { type: 'add-hot', ms: bar(20) },
      { type: 'add-call', ms: bar(24) },
    )
    const cleared = run(marked, { type: 'clear' })
    expect(cleared.cues.map((c) => c.key).sort()).toEqual(['l', 'm'])
    expect(cleared.edited).toEqual([])
    expect(cleared.placed).toEqual([])
    expect(
      validWantedSet(
        wantedOfDraft(cleared.cues),
        live.map((c) => ({ ...c, loop: true })),
      ),
    ).toEqual({
      ok: true,
    })
    const undone = run(cleared, { type: 'undo' })
    expect(undone.cues).toEqual(marked.cues)
    expect(undone.edited).toEqual(marked.edited)
    expect(undone.placed).toEqual(marked.placed)
  })

  it('has nothing to clear when only loops remain, so no undo step is recorded', () => {
    const s = startDraft([{ id: 'l', ms: bar(16), kind: 1, color: 1 }], 'mine', ['l'])
    expect(run(s, { type: 'clear' })).toBe(s)
  })

  it('leaves a loop as rekordbox holds it, whatever the DJ or the flow tries', () => {
    const live = [
      { id: 'l', ms: bar(16), kind: 1, color: 1 },
      { id: 'm', ms: bar(80), kind: 0, color: null },
    ]
    const s = startDraft(live, 'mine', ['l', 'm'])
    for (const a of [
      { type: 'move', key: 'l', ms: bar(20) },
      { type: 'remove', key: 'l' },
      { type: 'recolour', key: 'l', color: 5 },
      { type: 'reletter', key: 'l', kind: 9 },
      { type: 'move', key: 'm', ms: bar(84) },
      { type: 'remove', key: 'm' },
    ] as DraftAction[])
      expect(run(s, a)).toBe(s)
    const marked = run(
      s,
      { type: 'mark-drop', ms: bar(64) },
      { type: 'use-flow', flowId: 'one-at-32' },
      { type: 'mark-drop', ms: bar(160) },
    )
    expect(marked.cues.find((c) => c.key === 'l')).toMatchObject({ ms: bar(16), kind: 1, color: 1 })
    expect(marked.cues.find((c) => c.key === 'm')).toMatchObject({ ms: bar(80), kind: 0 })
  })

  it('never reads a memory loop as a drop, so no flow counts down to it', () => {
    const s = startDraft([{ id: 'm', ms: bar(100), kind: 0, color: null }], 'mine', ['m'])
    expect(draftDrops(s.cues, s.locked)).toEqual([])
    const marked = run(s, { type: 'mark-drop', ms: bar(64) })
    expect(draftDrops(marked.cues, marked.locked)).toEqual([bar(64)])
    expect(marked.cues.filter((c) => c.kind !== 0).map((c) => c.ms)).toEqual([
      bar(16),
      bar(32),
      bar(48),
    ])
    expect(marked.cues.find((c) => c.key === 'm')).toMatchObject({ ms: bar(100), kind: 0 })
  })

  it('refuses a move onto another hot cue so two never share a spot', () => {
    const marked = run(empty(), { type: 'mark-drop', ms: bar(64) })
    const a = at(marked, bar(16), true)
    expect(run(marked, { type: 'move', key: a?.key as string, ms: bar(32) })).toBe(marked)
  })

  it('deletes a hot cue with its CALL, so the CALL never reads as a drop', () => {
    const marked = run(empty(), { type: 'mark-drop', ms: bar(64) })
    const c = at(marked, bar(48), true)
    const s = run(marked, { type: 'remove', key: c?.key as string })
    expect(at(s, bar(48), true)).toBeUndefined()
    expect(at(s, bar(48), false)).toBeUndefined()
    expect(draftDrops(s.cues)).toEqual([bar(64)])
  })

  it('deletes a CALL under a hot cue and leaves the hot cue', () => {
    const marked = run(empty(), { type: 'mark-drop', ms: bar(64) })
    const call = at(marked, bar(48), false)
    const s = run(marked, { type: 'remove', key: call?.key as string })
    expect(at(s, bar(48), true)).toBeDefined()
    expect(at(s, bar(48), false)).toBeUndefined()
  })

  it('recolours and reletters hot cues only', () => {
    const marked = run(empty(), { type: 'mark-drop', ms: bar(64) })
    const a = at(marked, bar(16), true)?.key as string
    const call = at(marked, bar(16), false)?.key as string
    const s = run(
      marked,
      { type: 'recolour', key: a, color: 5 },
      { type: 'reletter', key: a, kind: 9 },
      { type: 'recolour', key: call, color: 5 },
      { type: 'reletter', key: call, kind: 8 },
    )
    expect(at(s, bar(16), true)).toMatchObject({ kind: 9, color: 5 })
    expect(at(s, bar(16), false)).toMatchObject({ kind: 0, color: null })
    expect(freeLetters(s.cues)).toEqual([1, 5, 6, 7, 8])
  })

  it('swaps letters when a hot cue takes one already in use, so a DJ with fixed pads can trade two without a free letter in between', () => {
    const s = startDraft(
      [
        { id: 'a', ms: bar(16), kind: 1, color: 1 },
        { id: 'b', ms: bar(32), kind: 2, color: 5 },
      ],
      'mine',
    )
    const swapped = run(s, { type: 'reletter', key: 'a', kind: 2 })
    expect(hotOf(swapped)).toEqual([
      [bar(16), 2, 1],
      [bar(32), 1, 5],
    ])
    expect(swapped.edited).toEqual(expect.arrayContaining(['a', 'b']))
    expect(hotOf(run(swapped, { type: 'undo' }))).toEqual(hotOf(s))
  })

  it('never takes the letter of a loop, since a loop is never changed', () => {
    const s = startDraft(
      [
        { id: 'a', ms: bar(16), kind: 1, color: 1 },
        { id: 'l', ms: bar(32), kind: 2, color: 5 },
      ],
      'mine',
      ['l'],
    )
    expect(run(s, { type: 'reletter', key: 'a', kind: 2 })).toBe(s)
  })

  it('adds a hot cue on the first free letter in the default colour, never a ninth', () => {
    let s = run(empty(), { type: 'add-hot', ms: bar(10) })
    expect(at(s, bar(10), true)).toMatchObject({ kind: 1, color: 22 })
    for (let i = 1; i < 8; i++) s = run(s, { type: 'add-hot', ms: bar(10 + 4 * i) })
    expect(run(s, { type: 'add-hot', ms: bar(100) })).toBe(s)
  })

  it('puts a hot cue on the letter the DJ pressed, on the beat under the playhead, in the default colour', () => {
    const s = run(empty(), { type: 'add-hot', ms: bar(10) + 120, kind: 5 })
    const d = at(s, bar(10), true)
    expect(d).toMatchObject({ kind: 5, color: 22 })
    expect(s.selected).toBe(d?.key)
  })

  it('never puts a second cue on a letter in use, nor a letter rekordbox has no pad for', () => {
    const placed = run(empty(), { type: 'add-hot', ms: bar(10), kind: 1 })
    expect(run(placed, { type: 'add-hot', ms: bar(20), kind: 1 })).toBe(placed)
    expect(run(placed, { type: 'add-hot', ms: bar(20), kind: 4 })).toBe(placed)
    expect(run(placed, { type: 'add-hot', ms: bar(20), kind: 10 })).toBe(placed)
  })

  it('keeps every set main accepts when the pads place cues by letter', () => {
    let s = startDraft([], 'mine')
    for (const kind of [9, 1, 5, 2]) {
      s = reduceDraft(s, { type: 'add-hot', ms: bar(8 * kind), kind }, ctx)
      expect(validWantedSet(wantedOfDraft(s.cues), [])).toEqual({ ok: true })
    }
    expect(s.cues.map((c) => c.kind).sort()).toEqual([1, 2, 5, 9])
  })

  it('keeps a hot cue the DJ placed by letter when the next drop regenerates the plan', () => {
    const placed = run(empty(), { type: 'add-hot', ms: bar(48), kind: 5 })
    const own = at(placed, bar(48), true)?.key as string
    const marked = run(placed, { type: 'mark-drop', ms: bar(64) })
    expect(marked.cues.find((x) => x.key === own)).toMatchObject({
      ms: bar(48),
      kind: 5,
      color: 22,
    })
    const hot = marked.cues.filter((x) => x.kind !== 0)
    expect(new Set(hot.map((x) => x.kind)).size).toBe(hot.length)
    expect(validWantedSet(wantedOfDraft(marked.cues), [])).toEqual({ ok: true })
  })

  it('keeps a valid set when a letter placed by the DJ meets a loop holding another letter', () => {
    const live = [{ id: 'l', ms: bar(16), kind: 2, color: 1 }]
    let s = startDraft(live, 'mine', ['l'])
    s = run(s, { type: 'add-hot', ms: bar(100), kind: 2 })
    expect(s.cues).toHaveLength(1)
    s = run(s, { type: 'add-hot', ms: bar(100), kind: 3 }, { type: 'mark-drop', ms: bar(64) })
    expect(validWantedSet(wantedOfDraft(s.cues), [])).toEqual({ ok: true })
    expect(s.cues.find((c) => c.key === 'l')).toMatchObject({ kind: 2 })
  })

  it('adds a CALL without asking the flow for anything', () => {
    const s = run(empty(), { type: 'add-call', ms: bar(64) })
    expect(s.cues.map((c) => [c.ms, c.kind])).toEqual([[bar(64), 0]])
  })

  it('switches to a flow chosen in Settings without touching the draft, and places the next point with it alone', () => {
    const marked = run(empty(), { type: 'mark-drop', ms: bar(64) })
    const switched = run(marked, { type: 'use-flow', flowId: 'one-at-32' })
    expect(switched.cues).toBe(marked.cues)
    expect(switched.past).toBe(marked.past)
    const s = run(switched, { type: 'mark-drop', ms: bar(160) })
    expect(s.notice).toBeNull()
    expect(s.flowId).toBe('one-at-32')
    expect(s.cues.filter((c) => c.kind !== 0).map((c) => [c.ms, c.color])).toEqual([
      [bar(16), 42],
      [bar(32), 22],
      [bar(48), 1],
      [bar(128), 22],
    ])
  })

  it('places a point with another flow picked without touching the points already marked, since picking a flow changes nothing by itself', () => {
    const marked = run(empty(), { type: 'mark-drop', ms: bar(64) })
    const switched = run(marked, { type: 'use-flow', flowId: 'one-at-32' })
    const action: DraftAction = { type: 'mark-drop', ms: bar(160) }
    const s = run(switched, action)
    expect(s.cues).toEqual(expect.arrayContaining(marked.cues))
    const added = s.cues.filter((c) => !marked.cues.includes(c))
    expect(added.map((c) => [c.ms, c.kind !== 0, c.color]).sort()).toEqual(
      [
        [bar(128), true, 22],
        [bar(160), false, null],
      ].sort(),
    )
    const g = ghostOf(switched, action, ctx)
    expect(g.gone).toEqual([])
    expect(g.added).toEqual(added)
    expect(validWantedSet(wantedOfDraft(s.cues), [])).toEqual({ ok: true })
    expect(run(s, { type: 'undo' }).cues).toEqual(marked.cues)
  })

  it('says a plan needs more than 8 hot cues and changes nothing', () => {
    let s = startDraft([{ id: 'y', ms: 500, kind: 1, color: 32 }], 'mine')
    for (const n of [48, 96, 144]) s = run(s, { type: 'mark-drop', ms: bar(n) })
    const before = s.cues
    const after = run(s, { type: 'mark-drop', ms: bar(192) })
    expect(after.notice).toBe('too-many')
    expect(after.cues).toBe(before)
  })

  it('redoes what was undone, one step at a time, until a new change drops what is left to redo', () => {
    const one = run(empty(), { type: 'mark-drop', ms: bar(64) })
    const two = run(one, { type: 'mark-drop', ms: bar(128) })
    const back = run(two, { type: 'undo' }, { type: 'undo' })
    expect(back.cues).toEqual([])
    const again = run(back, { type: 'redo' })
    expect(again.cues).toEqual(one.cues)
    expect(run(again, { type: 'redo' }).cues).toEqual(two.cues)
    const changed = run(again, { type: 'mark-drop', ms: bar(200) })
    expect(run(changed, { type: 'redo' })).toBe(changed)
    expect(run(empty(), { type: 'redo' }).cues).toEqual([])
  })

  it('undoes one step at a time and never undoes a selection', () => {
    const marked = run(empty(), { type: 'mark-drop', ms: bar(64) })
    const selected = run(marked, { type: 'select', key: marked.cues[0].key })
    const removed = run(selected, { type: 'remove', key: marked.cues[0].key })
    expect(run(removed, { type: 'undo' }).cues).toEqual(marked.cues)
    expect(run(removed, { type: 'undo' }, { type: 'undo' }).cues).toEqual([])
  })

  it('keeps the rekordbox ID of a cue it moves, so the save is a move and not a new cue', () => {
    const s = startDraft(
      [
        { id: '70001', ms: bar(16), kind: 1, color: 1 },
        { id: '70002', ms: bar(16), kind: 0, color: null },
      ],
      'mine',
    )
    const moved = run(s, { type: 'move', key: '70001', ms: bar(20) })
    expect(moved.cues.map((c) => [c.id, c.ms])).toEqual([
      ['70001', bar(20)],
      ['70002', bar(20)],
    ])
  })

  it('clears the trimmed cues once a manual edit makes them stale', () => {
    let s = startDraft([{ id: 'y', ms: 500, kind: 1, color: 32 }], 'mine')
    for (const n of [48, 96]) s = run(s, { type: 'mark-drop', ms: bar(n) })
    s = { ...s, trimmed: [bar(1)] }
    expect(run(s, { type: 'add-call', ms: bar(7) }).trimmed).toEqual([])
  })

  it('refuses to move an unpaired hot cue onto a drop', () => {
    const s = run(empty(), { type: 'add-call', ms: bar(64) }, { type: 'add-hot', ms: bar(10) })
    const hot = at(s, bar(10), true)
    expect(run(s, { type: 'move', key: hot?.key as string, ms: bar(64) })).toBe(s)
  })

  it('does nothing that needs a beat when the track has no grid', () => {
    const bare = { ...ctx, beats: [] as number[] }
    const s = empty()
    for (const a of [
      { type: 'mark-drop', ms: 1000 },
      { type: 'add-hot', ms: 1000 },
      { type: 'add-call', ms: 1000 },
    ] as DraftAction[])
      expect(reduceDraft(s, a, bare)).toBe(s)
  })

  it('never hands main a set it refuses, whatever the editing sequence', () => {
    const live: ExistingCue[] = [
      { id: '1', ms: bar(16), kind: 1, color: 0 as unknown as number },
      { id: '2', ms: bar(16), kind: 0, color: null },
      { id: '3', ms: bar(30), kind: 10, color: 5 },
      { id: '4', ms: bar(64), kind: 0, color: null },
    ]
    let s = startDraft(live, 'mine')
    const check = () => expect(validWantedSet(wantedOfDraft(s.cues), live)).toEqual({ ok: true })
    const step = (a: DraftAction) => {
      s = reduceDraft(s, a, ctx)
      check()
    }
    check()
    step({ type: 'mark-drop', ms: bar(100) })
    step({ type: 'move', key: '1', ms: bar(20) })
    step({ type: 'reletter', key: '1', kind: 2 })
    step({ type: 'recolour', key: '1', color: 9 })
    step({ type: 'add-hot', ms: bar(12) })
    step({ type: 'add-call', ms: bar(13) })
    step({ type: 'remove', key: '2' })
    step({ type: 'use-flow', flowId: 'one-at-32' })
    step({ type: 'mark-drop', ms: bar(140) })
    step({ type: 'undo' })
  })

  it('drops the editor keys and keeps every other field of a cue', () => {
    const s = startDraft([{ id: '7', ms: 10, kind: 1, color: 4 }], 'mine')
    expect(wantedOfDraft(s.cues)).toEqual([{ id: '7', ms: 10, kind: 1, color: 4 }])
  })
})

const QUIET: CueFlow = { ...ONE_AT_32, id: 'quiet', markPoint: false }
const MIXED: CueFlow = {
  id: 'mixed',
  name: '',
  markPoint: false,
  rules: [ONE_AT_32.rules[0], { ...MY_FLOW.rules[1], when: 'always' }],
}
const CHORUS: CueFlow = {
  id: 'chorus',
  name: '',
  markPoint: false,
  rules: [
    {
      from: 'chorus',
      direction: 'back',
      bars: 0,
      repeat: 1,
      when: 'always',
      place: 'hot',
      color: { fixed: 5 },
    },
  ],
}
const BOTH: CueFlow = { ...MY_FLOW, id: 'qb', markPoint: false }
const MANY: CueFlow = {
  id: 'many',
  name: '',
  markPoint: false,
  rules: Array.from({ length: 9 }, (_, i) => ({
    ...ONE_AT_32.rules[0],
    bars: 4 * (i + 1),
    when: 'always' as const,
  })),
}
const wide = {
  ...ctx,
  flows: [...KEPT, QUIET, MIXED, CHORUS, BOTH, MANY],
  phrases: [
    { ms: bar(64), kind: 'chorus' as const },
    { ms: bar(128), kind: 'chorus' as const },
  ],
}
const runWide = (state: CueDraft, ...actions: DraftAction[]) =>
  actions.reduce((s, a) => reduceDraft(s, a, wide), state)
const shape = (cues: DraftCue[]) => cues.map((c) => `${c.key} ${c.ms} ${c.kind} ${c.color}`).sort()
const throughGhost = (s: CueDraft, a: DraftAction) => {
  const g = ghostOf(s, a, wide)
  return [...s.cues.filter((c) => !g.gone.includes(c.key)), ...g.added]
}

describe('a flow that leaves the point unmarked', () => {
  it('places the cues of the point with no CALL on it, so nothing reads as a point afterwards', () => {
    const s = runWide(startDraft([], 'quiet'), { type: 'mark-drop', ms: bar(64) + 120 })
    expect(hotOf(s)).toEqual([[bar(32), 1, 22]])
    expect(s.cues.filter((c) => c.kind === 0)).toEqual([])
    expect(draftDrops(s.cues)).toEqual([])
  })

  it('places again after a placement that left no CALL, so a DJ who does not mark the point can place on every part of the track', () => {
    const s = runWide(
      startDraft([], 'quiet'),
      { type: 'mark-drop', ms: bar(64) },
      { type: 'mark-drop', ms: bar(160) },
    )
    expect(hotOf(s)).toEqual([
      [bar(32), 1, 22],
      [bar(128), 2, 22],
    ])
    expect(s.notice).toBeNull()
    expect(s.cues.filter((c) => c.kind === 0)).toEqual([])
    expect(draftDrops(s.cues)).toEqual([])
  })

  it('places the cues of a mixed flow that do not depend on the point too, in time order of letters', () => {
    const s = runWide(startDraft([], 'mixed'), { type: 'mark-drop', ms: bar(64) })
    expect(hotOf(s)).toEqual([
      [0, 1, 32],
      [bar(32), 2, 22],
    ])
    expect(s.cues.filter((c) => c.kind === 0).map((c) => c.ms)).toEqual([0])
  })

  it('skips a spot already taken and keeps what is there, as a cue placed by hand would', () => {
    const s = runWide(startDraft([{ id: 'h', ms: bar(32), kind: 5, color: 1 }], 'quiet'), {
      type: 'mark-drop',
      ms: bar(64),
    })
    expect(s.cues).toHaveLength(1)
    expect(s.past).toHaveLength(0)
  })

  it('leaves out the CALL of a hot cue it skips, so the hand-placed hot cue does not gain a CALL nobody asked for', () => {
    const s = runWide(startDraft([{ id: 'h', ms: bar(32), kind: 5, color: 1 }], 'qb'), {
      type: 'mark-drop',
      ms: bar(64),
    })
    expect(s.cues.some((c) => c.kind === 0 && c.ms === bar(32))).toBe(false)
    expect(s.cues.some((c) => c.kind === 0 && c.ms === bar(16))).toBe(true)
  })

  it('counts the placed hot cues as edited, so applying a flow later keeps them like any cue placed by hand', () => {
    const s = runWide(startDraft([], 'mixed'), { type: 'mark-drop', ms: bar(64) })
    expect([...s.edited].sort()).toEqual(
      s.cues
        .filter((c) => c.kind !== 0)
        .map((c) => c.key)
        .sort(),
    )
    expect(s.edited).toHaveLength(2)
  })

  it('warns and changes nothing when the free letters cannot hold the placement', () => {
    const start = startDraft(
      [1, 2, 3, 5, 6, 7, 8].map((kind, i) => ({
        id: `h${kind}`,
        ms: bar(200 + 8 * i),
        kind,
        color: 1,
      })),
      'qb',
    )
    const s = runWide(start, { type: 'mark-drop', ms: bar(64) })
    expect(s.notice).toBe('too-many')
    expect(s.cues).toEqual(start.cues)
    expect(s.past).toEqual(start.past)
  })

  it('warns when the flow alone asks for more hot cues than rekordbox has letters', () => {
    const start = startDraft([], 'many')
    const s = runWide(start, { type: 'mark-drop', ms: bar(64) })
    expect(s.notice).toBe('too-many')
    expect(s.cues).toEqual([])
  })

  it('takes the whole placement away with one undo', () => {
    const placed = runWide(startDraft([], 'mixed'), { type: 'mark-drop', ms: bar(64) })
    expect(placed.cues).toHaveLength(3)
    expect(placed.past).toHaveLength(1)
    const s = reduceDraft(placed, { type: 'undo' }, wide)
    expect(s.cues).toEqual([])
    expect(s.past).toEqual([])
  })

  it('draws Mi flujo for a point marked after unmarked placements, keeping those as the DJ placed them', () => {
    const s = runWide(
      startDraft([], 'quiet'),
      { type: 'mark-drop', ms: bar(64) },
      { type: 'mark-drop', ms: bar(160) },
      { type: 'use-flow', flowId: 'mine' },
      { type: 'mark-drop', ms: bar(192) },
    )
    expect(s.notice).toBeNull()
    expect(draftDrops(s.cues)).toEqual([bar(192)])
    expect(hotOf(s).map(([ms]) => ms)).toEqual([bar(32), bar(128), bar(144), bar(160), bar(176)])
    expect(hotOf(s).slice(0, 2)).toEqual([
      [bar(32), 1, 22],
      [bar(128), 2, 22],
    ])
    expect(validWantedSet(wantedOfDraft(s.cues), [])).toEqual({ ok: true })
  })

  it('keeps every set main accepts after two unmarked placements', () => {
    const s = runWide(
      startDraft([], 'mixed'),
      { type: 'mark-drop', ms: bar(64) },
      { type: 'mark-drop', ms: bar(160) },
    )
    expect(wantedOfDraft(s.cues)).toHaveLength(4)
    expect(validWantedSet(wantedOfDraft(s.cues), [])).toEqual({ ok: true })
  })
})

describe('ghostOf', () => {
  it('shows what a click would place with Mi flujo, the CALL of the point and each hot cue with its CALL, and the click places exactly that', () => {
    const action: DraftAction = { type: 'mark-drop', ms: bar(64) }
    const g = ghostOf(empty(), action, wide)
    expect(g.gone).toEqual([])
    expect(g.added).toHaveLength(7)
    expect(shape(throughGhost(empty(), action))).toEqual(
      shape(reduceDraft(empty(), action, wide).cues),
    )
  })

  it('shows only the CALL of the point and the hot cue 32 bars before with Una cue a 32', () => {
    const one = startDraft([], 'one-at-32')
    const g = ghostOf(one, { type: 'mark-drop', ms: bar(64) }, wide)
    expect(g.added.map((c) => [c.ms, c.kind]).sort((a, b) => a[0] - b[0])).toEqual([
      [bar(32), 1],
      [bar(64), 0],
    ])
  })

  it.each([
    ['a flow that leaves the point unmarked', 'quiet'],
    ['a flow mixing rules from the point and from the track', 'mixed'],
  ])('equals the commit for %s', (_name, flowId) => {
    const action: DraftAction = { type: 'mark-drop', ms: bar(64) }
    const s = startDraft([], flowId)
    expect(shape(throughGhost(s, action))).toEqual(shape(reduceDraft(s, action, wide).cues))
  })

  it('shows and places the whole result of a flow that does not depend on the point wherever the mark lands', () => {
    const s = startDraft([], 'chorus')
    const action: DraftAction = { type: 'mark-drop', ms: bar(200) }
    expect(ghostOf(s, action, wide).added.map((c) => c.ms)).toEqual([bar(64), bar(128)])
    expect(shape(throughGhost(s, action))).toEqual(shape(reduceDraft(s, action, wide).cues))
  })

  it('shows nothing over a point that is already marked, where a click changes nothing', () => {
    const marked = runWide(empty(), { type: 'mark-drop', ms: bar(64) })
    expect(ghostOf(marked, { type: 'mark-drop', ms: bar(64) + 10 }, wide)).toEqual({
      added: [],
      gone: [],
      rejected: [],
    })
  })
})

describe('quantize of hand-placed cues', () => {
  const grid = beats.map((ms, i) => ({ ms, beat: (i % 4) + 1 }))
  const quantized = (unit: 'bar' | 'beat') => ({ ...ctx, snapTo: quantizePoints(grid, unit) })
  const runWith = (unit: 'bar' | 'beat', state: CueDraft, ...actions: DraftAction[]) =>
    actions.reduce((s, a) => reduceDraft(s, a, quantized(unit)), state)

  it('draws the flow on the bar start under the cursor, where the click will put it', () => {
    const g = ghostOf(empty(), { type: 'mark-drop', ms: bar(64) + 600 }, quantized('bar'))
    expect(g.added.filter((c) => c.kind === 0).map((c) => c.ms)).toContain(bar(64))
    expect(g.added.some((c) => c.ms === bar(64) + 500)).toBe(false)
  })

  it('marks a drop on the nearest bar start when quantizing to the bar, because drops start phrases', () => {
    expect(
      draftDrops(runWith('bar', empty(), { type: 'mark-drop', ms: bar(64) + 600 }).cues),
    ).toEqual([bar(64)])
    expect(
      draftDrops(runWith('bar', empty(), { type: 'mark-drop', ms: bar(64) + 1500 }).cues),
    ).toEqual([bar(65)])
  })

  it('marks a drop on the nearest beat when quantizing to the beat', () => {
    expect(
      draftDrops(runWith('beat', empty(), { type: 'mark-drop', ms: bar(64) + 600 }).cues),
    ).toEqual([bar(64) + 500])
  })

  it('adds a CALL on the bar line instead of between two bar lines', () => {
    expect(
      at(runWith('bar', empty(), { type: 'add-call', ms: bar(10) + 900 }), bar(10), false),
    ).toBeDefined()
    expect(
      at(runWith('beat', empty(), { type: 'add-call', ms: bar(10) + 900 }), bar(10) + 1000, false),
    ).toBeDefined()
  })

  it('adds a hot cue on the nearest bar start or the nearest beat', () => {
    expect(
      at(runWith('bar', empty(), { type: 'add-hot', ms: bar(10) + 1100 }), bar(11), true),
    ).toBeDefined()
    expect(
      at(runWith('beat', empty(), { type: 'add-hot', ms: bar(10) + 1100 }), bar(10) + 1000, true),
    ).toBeDefined()
  })

  it('drops a dragged mark on the nearest bar start or the nearest beat', () => {
    const s = startDraft([{ id: 'a', ms: bar(8), kind: 1, color: 4 }], 'mine')
    expect(runWith('bar', s, { type: 'move', key: 'a', ms: bar(20) + 700 }).cues[0].ms).toBe(
      bar(20),
    )
    expect(runWith('beat', s, { type: 'move', key: 'a', ms: bar(20) + 700 }).cues[0].ms).toBe(
      bar(20) + 500,
    )
  })

  it('leaves the cues read from rekordbox where they are, even off the bar', () => {
    const live = [{ id: 'r', ms: bar(5) + 500, kind: 1, color: 4 }]
    const s = runWith('bar', startDraft(live, 'mine'), { type: 'add-call', ms: bar(30) })
    expect(at(s, bar(5) + 500, true)).toBeDefined()
    expect(validWantedSet(wantedOfDraft(s.cues), live)).toEqual({ ok: true })
  })
})

describe('a point marked with few letters left', () => {
  // Vicent's own flow: up to three hot cues back from each point and one on the first beat.
  const countdown: CueFlow = {
    id: 'countdown',
    name: 'Countdown',
    markPoint: true,
    rules: [
      {
        from: 'drop',
        direction: 'back',
        bars: 16,
        repeat: 3,
        when: 'previous',
        place: 'both',
        color: { each: [1, 22, 42] },
      },
      {
        from: 'first-beat',
        direction: 'back',
        bars: 0,
        repeat: 1,
        when: 'room',
        place: 'hot',
        color: { fixed: 32 },
        gap: 32,
      },
    ],
  }
  const long = Array.from({ length: 1200 }, (_, i) => i * 500)
  const own = {
    ...ctx,
    beats: long,
    snapTo: long,
    flows: [...KEPT, countdown],
    lettersByTime: true,
  }
  const mark = (ms: number): DraftAction => ({ type: 'mark-drop', ms, byHand: true })
  const hotMs = (s: CueDraft) =>
    s.cues
      .filter((c) => c.kind !== 0)
      .map((c) => c.ms)
      .sort((a, b) => a - b)
  const seven = () =>
    [bar(64), bar(128), bar(160)].reduce(
      (s, ms) => reduceDraft(s, mark(ms), own),
      startDraft([], 'countdown'),
    )

  // Seven hot cues on the track and a fourth point that asks for three more: the track lost
  // hot cues of its earlier points to make room, cues the DJ had already placed.
  it('takes only the letters left, nearest the point first, and never a hot cue the track already had', () => {
    const before = seven()
    expect(hotMs(before)).toHaveLength(7)
    const after = reduceDraft(before, mark(bar(240)), own)
    expect(hotMs(after)).toEqual([...hotMs(before), bar(224)])
    expect(after.trimmed).toEqual([bar(192), bar(208)])
  })

  it('shows in the ghost what the click will place and nothing left out by the limit, so the DJ is not offered cues that cannot go in', () => {
    const g = ghostOf(seven(), mark(bar(240)), own)
    expect(g.added.filter((c) => c.kind !== 0).map((c) => c.ms)).toEqual([bar(224)])
    expect(g.gone).toEqual([])
    expect(g.rejected.map((c) => c.reason)).not.toContain('limit')
  })
})

describe('ghostOf rejected', () => {
  const strong = { ...ctx, strong: [{ start: bar(30), end: bar(40) }] }
  const reasons = (g: { rejected: { ms: number; reason: string }[] }) =>
    g.rejected.map((c) => [c.ms, c.reason])

  it('lists what the flow drops at the hovered point and why, so the ghost can show it', () => {
    const g = ghostOf(empty(), { type: 'mark-drop', ms: bar(64) }, strong)
    expect(reasons(g)).toEqual([
      [bar(32), 'strong'],
      [bar(16), 'strong'],
    ])
  })

  it('lists only what the new point drops, not what earlier points already dropped', () => {
    const s = reduceDraft(empty(), { type: 'mark-drop', ms: bar(64) }, strong)
    expect(reasons(ghostOf(s, { type: 'mark-drop', ms: bar(160) }, strong))).toEqual([])
  })

  it('lists the drops of a flow that leaves the point unmarked even when it places nothing there', () => {
    const quiet: CueFlow = { ...ONE_AT_32, id: 'quiet', markPoint: false }
    const g = ghostOf(
      startDraft([], 'quiet'),
      { type: 'mark-drop', ms: bar(64) },
      { ...strong, flows: [...KEPT, quiet] },
    )
    expect(g.added).toEqual([])
    expect(reasons(g)).toEqual([[bar(32), 'strong']])
  })

  it('lists nothing on a point already marked, where a click changes nothing', () => {
    const s = reduceDraft(empty(), { type: 'mark-drop', ms: bar(64) }, strong)
    expect(ghostOf(s, { type: 'mark-drop', ms: bar(64) }, strong).rejected).toEqual([])
  })
})

describe('a point marked by hand', () => {
  const chorus = { ...ctx, strong: [{ start: bar(44), end: bar(56) }] }
  const mixIn = () => startDraft([], 'mix-in')
  const hand = (ms: number): DraftAction => ({ type: 'mark-drop', ms, byHand: true })
  const hot = (s: CueDraft) => hotOf(s).map(([ms]) => ms)
  const pointAt = (s: CueDraft, ms: number) => at(s, ms, false)?.key as string

  it('gets its cue even inside a chorus, since only Auto mark is meant to judge whether it fits', () => {
    expect(hot(reduceDraft(mixIn(), { type: 'mark-drop', ms: bar(64) }, chorus))).toEqual([])
    expect(hot(reduceDraft(mixIn(), hand(bar(64)), chorus))).toEqual([bar(48)])
  })

  it('previews the cue it will get, not a rejection', () => {
    const g = ghostOf(mixIn(), hand(bar(64)), chorus)
    expect(g.added.filter((c) => c.kind !== 0).map((c) => c.ms)).toEqual([bar(48)])
    expect(g.rejected).toEqual([])
  })

  it('keeps its cue when another point is marked, which redraws the whole flow', () => {
    const s = [hand(bar(64)), hand(bar(160))].reduce((d, a) => reduceDraft(d, a, chorus), mixIn())
    expect(hot(s)).toEqual([bar(48), bar(144)])
  })

  it('stays marked by hand when it is moved', () => {
    const s = reduceDraft(mixIn(), hand(bar(64)), chorus)
    const moved = reduceDraft(
      s,
      { type: 'move-point', key: pointAt(s, bar(64)), ms: bar(66) },
      chorus,
    )
    expect(hot(moved)).toEqual([bar(50)])
  })

  it('gets no cue when the cue would fall before the start of the track', () => {
    const s = reduceDraft(mixIn(), hand(bar(10)), chorus)
    expect(draftDrops(s.cues)).toEqual([bar(10)])
    expect(hot(s)).toEqual([])
  })
})

describe('a cue the DJ deleted', () => {
  const subidon: CueFlow = {
    id: 'subidon',
    name: 'Subidón',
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
  const own = { ...ctx, flows: [...KEPT, subidon] }
  const hand = (ms: number): DraftAction => ({ type: 'mark-drop', ms, byHand: true })
  const go = (s: CueDraft, ...actions: DraftAction[]) =>
    actions.reduce((d, a) => reduceDraft(d, a, own), s)
  const first = () => go(startDraft([], 'subidon'), hand(bar(64)))

  it('stays deleted when the next point is marked, since the DJ took it out on purpose', () => {
    const marked = first()
    expect(hotOf(marked).map(([ms]) => ms)).toEqual([0, bar(16), bar(32), bar(48)])
    const start = at(marked, 0, true)?.key as string
    const s = go(marked, { type: 'remove', key: start }, hand(bar(160)))
    expect(hotOf(s).map(([ms]) => ms)).toEqual([
      bar(16),
      bar(32),
      bar(48),
      bar(112),
      bar(128),
      bar(144),
    ])
    expect(at(s, 0, false)).toBeUndefined()
  })

  // Eternity: the grid starts three beats before the music, and the cue for the first beat was
  // left in that silence when the DJ marked the drop.
  it('puts the first-beat cue on the first beat that sounds when the DJ marks a point on a grid that starts in silence', () => {
    const silentStart = { ...own, soundFromMs: bar(1) }
    const marked = reduceDraft(startDraft([], 'subidon'), hand(bar(64)), silentStart)
    expect(hotOf(marked).map(([ms]) => ms)).toEqual([bar(1), bar(16), bar(32), bar(48)])
  })

  it('leaves no gap in the letters where the deleted cue was', () => {
    const marked = first()
    const start = at(marked, 0, true)?.key as string
    const s = go(marked, { type: 'remove', key: start }, hand(bar(160)))
    expect(hotOf(s).map(([, kind]) => kind)).toEqual(HOT_KINDS.slice(0, 6))
  })

  it('comes back when the point it came from is marked again after clearing', () => {
    const marked = first()
    const start = at(marked, 0, true)?.key as string
    const s = go(marked, { type: 'remove', key: start }, { type: 'clear' }, hand(bar(64)))
    expect(hotOf(s).map(([ms]) => ms)).toEqual([0, bar(16), bar(32), bar(48)])
  })
})

describe('a start cue the flow no longer wants', () => {
  const roomy: CueFlow = {
    id: 'roomy',
    name: 'Subidón',
    markPoint: true,
    rules: [
      { ...MY_FLOW.rules[0], when: 'previous' },
      {
        from: 'first-beat',
        direction: 'back',
        bars: 0,
        repeat: 1,
        when: 'room',
        gap: 32,
        place: 'hot',
        color: { fixed: 32 },
      },
    ],
  }
  const own = { ...ctx, flows: [...KEPT, roomy] }
  const mark = (...drops: number[]) =>
    reduceDraft(
      startDraft([], 'roomy'),
      { type: 'batch', actions: drops.map((ms) => ({ type: 'mark-drop' as const, ms })) },
      own,
    )

  it('goes away when a later point brings a countdown to the start, so the order the breaks are marked in never leaves a cue on the silence before the music', () => {
    const lateFirst = mark(bar(160), bar(17))
    expect(hotOf(lateFirst).map(([ms]) => ms)).toEqual(
      hotOf(mark(bar(17), bar(160))).map(([ms]) => ms),
    )
    expect(at(lateFirst, 0, true)).toBeUndefined()
  })

  // The start cue already on the first beat that sounds must still be read as the one the flow
  // drew for the earlier points, or the plan gives up and leaves it beside the new countdown.
  it('goes away the same on a grid that starts in silence, where the start cue sits on the first beat that sounds', () => {
    const silentStart = { ...own, soundFromMs: bar(2) }
    const markOn = (...drops: number[]) =>
      drops.reduce(
        (s, ms) => reduceDraft(s, { type: 'mark-drop', ms }, silentStart),
        startDraft([], 'roomy'),
      )
    expect(hotOf(markOn(bar(160))).map(([ms]) => ms)).toContain(bar(2))
    const lateFirst = markOn(bar(160), bar(40))
    expect(hotOf(lateFirst).map(([ms]) => ms)).toEqual(
      hotOf(markOn(bar(40), bar(160))).map(([ms]) => ms),
    )
    expect(at(lateFirst, bar(2), true)).toBeUndefined()
  })
})

describe('a start cue the flow still wants', () => {
  // The DJ loads the deck from the start cue on a CDJ's CALL list as often as from its pad, so
  // marking the next break must leave both halves of it.
  it('keeps its CALL beside its hot cue when a second drop is marked', () => {
    const one = run(empty(), { type: 'mark-drop', ms: bar(8) })
    expect(at(one, 0, true)).toBeDefined()
    expect(at(one, 0, false)).toBeDefined()
    const two = run(one, { type: 'mark-drop', ms: bar(48) })
    expect(draftDrops(two.cues)).toEqual([bar(8), bar(48)])
    expect(at(two, 0, true)).toBeDefined()
    expect(at(two, 0, false)).toBeDefined()
  })

  it('keeps the CALL of a countdown in the first seconds when a second drop is marked, with a flow that has no start rule', () => {
    const own = { ...ctx, flows: [MIX_IN_3X64] }
    const mark = (s: CueDraft, ms: number) => reduceDraft(s, { type: 'mark-drop', ms }, own)
    const two = mark(mark(startDraft([], MIX_IN_3X64.id), bar(49)), bar(100))
    expect(at(two, bar(1), true)).toBeDefined()
    expect(at(two, bar(1), false)).toBeDefined()
  })

  // Traktor draws no CALL under a hot cue, so a CALL on the start cue there is one the DJ placed
  // himself: the flow redrawing its start cue must leave it as it is.
  it('keeps a CALL the DJ placed on the start cue when a second drop is marked', () => {
    const tk = { ...ctx, slots: TRAKTOR_SLOTS }
    const go = (s: CueDraft, a: DraftAction) => reduceDraft(s, a, tk)
    const one = go(go(empty(), { type: 'mark-drop', ms: bar(8) }), { type: 'add-call', ms: 0 })
    const own = at(one, 0, false)?.key as string
    expect(one.placed).toContain(own)
    const two = go(one, { type: 'mark-drop', ms: bar(48) })
    expect(at(two, 0, true)).toBeDefined()
    expect(at(two, 0, false)?.key).toBe(own)
  })
})

describe('correcting a point', () => {
  const shape = (s: CueDraft) =>
    s.cues
      .map((c) => `${c.ms}:${c.kind}:${c.color}`)
      .sort()
      .join(' ')
  const callAt = (s: CueDraft, ms: number) =>
    s.cues.find((c) => c.kind === 0 && c.ms === ms)?.key as string
  const intro = { ...ctx, strong: [{ start: bar(40), end: bar(60) }] }

  it('takes away the cues the flow generated from a point when its CALL is deleted, in one undo step', () => {
    const placed = run(empty(), { type: 'mark-drop', ms: bar(64) })
    const s = run(placed, { type: 'remove-point', key: callAt(placed, bar(64)) })
    expect(s.cues).toEqual([])
    expect(shape(run(s, { type: 'undo' }))).toBe(shape(placed))
  })

  it('keeps what the DJ placed or edited by hand, the loops and the cues of the other points', () => {
    const loop = { id: 'L', ms: bar(100), kind: 0, color: null }
    const two = run(
      startDraft([loop], 'mine', ['L']),
      { type: 'mark-drop', ms: bar(64) },
      { type: 'mark-drop', ms: bar(160) },
      { type: 'add-call', ms: bar(56) },
    )
    const b = at(two, bar(32), true) as DraftCue
    const recoloured = run(two, { type: 'recolour', key: b.key, color: 5 })
    const s = run(recoloured, { type: 'remove-point', key: callAt(recoloured, bar(64)) })
    expect(at(s, bar(32), true)?.color).toBe(5)
    expect(at(s, bar(32), false)).toBeDefined()
    expect(at(s, bar(16), true)).toBeUndefined()
    expect(at(s, bar(48), true)).toBeUndefined()
    expect(at(s, bar(56), false)).toBeDefined()
    expect(at(s, bar(100), false)).toBeDefined()
    expect(at(s, bar(64), false)).toBeUndefined()
    expect(draftDrops(s.cues, s.locked)).toEqual([bar(56), bar(160)])
    expect(s.cues.filter((c) => c.kind !== 0)).toHaveLength(4)
  })

  it('leaves no orphan after place, delete the CALL, place elsewhere, so the result is a clean placement', () => {
    const placed = reduceDraft(empty(), { type: 'mark-drop', ms: bar(64) }, intro)
    expect(at(placed, 0, true)).toBeDefined()
    const gone = reduceDraft(placed, { type: 'remove-point', key: callAt(placed, bar(64)) }, intro)
    const again = reduceDraft(gone, { type: 'mark-drop', ms: bar(66) }, intro)
    const clean = reduceDraft(empty(), { type: 'mark-drop', ms: bar(66) }, intro)
    expect(shape(again)).toBe(shape(clean))
  })

  it('moves a point by its CALL to the quantized beat and regenerates its cues as a clean placement there, in one undo step', () => {
    const placed = run(empty(), { type: 'mark-drop', ms: bar(64) })
    const s = run(placed, { type: 'move-point', key: callAt(placed, bar(64)), ms: bar(80) + 200 })
    expect(shape(s)).toBe(shape(run(empty(), { type: 'mark-drop', ms: bar(80) })))
    expect(shape(run(s, { type: 'undo' }))).toBe(shape(placed))
  })

  // A point belongs to the flow that placed it: moving it must not redraw it with whatever
  // flow is chosen now, and a flow that leaves the point unmarked would make it vanish.
  it('moves a point with the flow that placed it, not the one chosen since', () => {
    const quiet = { ...ctx, flows: [...KEPT, QUIET] }
    const placed = reduceDraft(empty(), { type: 'mark-drop', ms: bar(64) }, quiet)
    const switched = reduceDraft(placed, { type: 'use-flow', flowId: QUIET.id }, quiet)
    const s = reduceDraft(
      switched,
      { type: 'move-point', key: callAt(placed, bar(64)), ms: bar(80) },
      quiet,
    )
    expect(shape(s)).toBe(shape(run(empty(), { type: 'mark-drop', ms: bar(80) })))
    expect(s.flowId).toBe(QUIET.id)
  })

  it('moves and deletes a CALL that is no point as before, so a hot cue’s CALL never takes the countdown with it', () => {
    const placed = run(empty(), { type: 'mark-drop', ms: bar(64) })
    const paired = callAt(placed, bar(32))
    const removed = run(placed, { type: 'remove-point', key: paired })
    expect(shape(removed)).toBe(shape(run(placed, { type: 'remove', key: paired })))
    const hot = at(placed, bar(32), true) as DraftCue
    const moved = run(placed, { type: 'move-point', key: hot.key, ms: bar(36) })
    expect(shape(moved)).toBe(shape(run(placed, { type: 'move', key: hot.key, ms: bar(36) })))
  })
})

describe('correcting a point, by provenance', () => {
  const callAt = (s: CueDraft, ms: number) =>
    s.cues.find((c) => c.kind === 0 && c.ms === ms)?.key as string
  const ahead: CueFlow = {
    id: 'ahead',
    name: '',
    markPoint: true,
    rules: [
      {
        from: 'drop',
        direction: 'forward',
        bars: 16,
        repeat: 1,
        when: 'fits',
        place: 'hot',
        color: { fixed: 5 },
      },
    ],
  }
  const withAhead = { ...ctx, flows: [...KEPT, ahead] }

  it('takes away only what the flow that placed the point generated, not what the flow now chosen would', () => {
    const two = [
      { type: 'mark-drop', ms: bar(64) },
      { type: 'mark-drop', ms: bar(128) },
      { type: 'use-flow', flowId: 'ahead' },
    ] as const
    const s = two.reduce((d, a) => reduceDraft(d, a, withAhead), empty())
    expect(at(s, bar(80), true)).toBeDefined()
    const gone = reduceDraft(s, { type: 'remove-point', key: callAt(s, bar(64)) }, withAhead)
    expect(at(gone, bar(80), true)).toBeDefined()
    expect(at(gone, bar(48), true)).toBeUndefined()
  })

  it('never takes away cues the track came with from rekordbox, only the point’s own CALL', () => {
    const saved = [
      { id: 'd', ms: bar(64), kind: 0, color: null },
      ...[16, 32, 48].flatMap((n, i) => [
        { id: `h${n}`, ms: bar(n), kind: i + 1, color: 1 },
        { id: `c${n}`, ms: bar(n), kind: 0, color: null },
      ]),
    ]
    const s = run(startDraft(saved, 'mine'), { type: 'remove-point', key: 'd' })
    expect(s.cues.map((c) => c.key).sort()).toEqual(
      saved
        .filter((c) => c.id !== 'd')
        .map((c) => c.id)
        .sort(),
    )
    const moved = run(startDraft(saved, 'mine'), { type: 'move-point', key: 'd', ms: bar(80) })
    expect(at(moved, bar(16), true)?.key).toBe('h16')
    expect(at(moved, bar(48), true)?.key).toBe('h48')
  })
})

describe('a point move that cannot land', () => {
  it('keeps the point where it was and says why, instead of snapping back in silence', () => {
    const s = run(
      startDraft([], 'calls-only'),
      { type: 'use-flow', flowId: 'one-at-32' },
      { type: 'mark-drop', ms: bar(20) },
      ...Array.from({ length: 8 }, (_, i): DraftAction => ({ type: 'add-hot', ms: bar(30 + i) })),
    )
    const key = s.cues.find((c) => c.kind === 0 && c.ms === bar(20))?.key as string
    const moved = run(s, { type: 'move-point', key, ms: bar(100) })
    expect(moved.cues).toEqual(s.cues)
    expect(moved.notice).toBe('too-many')
    expect(moved.past).toHaveLength(s.past.length)
  })
})

describe('draftPoints', () => {
  const calls: CueFlow = {
    id: 'calls16',
    name: '',
    markPoint: true,
    rules: [
      {
        from: 'drop',
        direction: 'back',
        bars: 16,
        repeat: 2,
        when: 'always',
        place: 'call',
        color: { fixed: 1 },
      },
    ],
  }
  const withCalls = { ...ctx, flows: [...KEPT, calls] }

  it('names as points only the CALLs the flow keeps as points, not the countdown CALLs it generates', () => {
    const s = reduceDraft(startDraft([], 'calls16'), { type: 'mark-drop', ms: bar(64) }, withCalls)
    expect(draftDrops(s.cues, s.locked)).toEqual([bar(32), bar(48), bar(64)])
    expect(draftPoints(s, withCalls)).toEqual([bar(64)])
  })
})

describe('letters in track order', () => {
  const on = { ...ctx, lettersByTime: true }
  const fromRekordbox = [{ id: 'a', ms: bar(32), kind: 1, color: 5 }]
  const letters = (s: CueDraft) =>
    s.cues
      .filter((c) => c.kind !== 0)
      .sort((x, y) => x.ms - y.ms)
      .map((c) => [c.ms, c.kind])

  it('makes a cue placed before A the new A and moves the old A to B, so A is always the first cue', () => {
    const s = reduceDraft(startDraft(fromRekordbox, 'mine'), { type: 'add-hot', ms: bar(16) }, on)
    expect(letters(s)).toEqual([
      [bar(16), 1],
      [bar(32), 2],
    ])
    expect(s.cues.find((c) => c.key === 'a')?.color).toBe(5)
  })

  it('leaves every letter where it was when the order is off, so a fixed pad stays its pad', () => {
    const s = run(startDraft(fromRekordbox, 'mine'), { type: 'add-hot', ms: bar(16) })
    expect(letters(s)).toEqual([
      [bar(16), 2],
      [bar(32), 1],
    ])
  })

  it('keeps the letter of a loop and fills the other letters in track order around it', () => {
    const loop = { id: 'L', ms: bar(8), kind: 2, color: 1 }
    const s = reduceDraft(
      startDraft([loop, ...fromRekordbox], 'mine', ['L']),
      { type: 'add-hot', ms: bar(16) },
      on,
    )
    expect(letters(s)).toEqual([
      [bar(8), 2],
      [bar(16), 1],
      [bar(32), 3],
    ])
  })

  it('takes the new cue and the new letters away together with one undo', () => {
    const start = startDraft(fromRekordbox, 'mine')
    const s = reduceDraft(start, { type: 'add-hot', ms: bar(16) }, on)
    expect(reduceDraft(s, { type: 'undo' }, on).cues).toEqual(start.cues)
  })

  it('moves the letters up when the first cue is deleted or moved after another', () => {
    const two = startDraft([...fromRekordbox, { id: 'b', ms: bar(48), kind: 2, color: 5 }], 'mine')
    expect(letters(reduceDraft(two, { type: 'remove', key: 'a' }, on))).toEqual([[bar(48), 1]])
    expect(letters(reduceDraft(two, { type: 'move', key: 'a', ms: bar(56) }, on))).toEqual([
      [bar(48), 1],
      [bar(56), 2],
    ])
  })
})

describe('several placements at once', () => {
  const both: DraftAction = {
    type: 'batch',
    actions: [
      { type: 'mark-drop', ms: bar(64) },
      { type: 'mark-drop', ms: bar(128) },
    ],
  }

  it('places each point as if the DJ had placed them one after the other by hand', () => {
    const byHand = run(
      empty(),
      { type: 'mark-drop', ms: bar(64) },
      { type: 'mark-drop', ms: bar(128) },
    )
    expect(run(empty(), both).cues).toEqual(byHand.cues)
  })

  it('takes every placement back with one undo, so accepting all is one step', () => {
    const placed = run(empty(), both)
    expect(placed.past).toHaveLength(1)
    expect(run(placed, { type: 'undo' }).cues).toEqual([])
    expect(run(placed, { type: 'undo' }, { type: 'redo' }).cues).toEqual(placed.cues)
  })

  it('records no undo step when every point is already there', () => {
    const placed = run(empty(), both)
    expect(run(placed, both).past).toHaveLength(1)
  })

  it('shows as ghost exactly what accepting them places', () => {
    const ghost = ghostOf(empty(), both, ctx)
    expect(ghost.added).toEqual(run(empty(), both).cues)
    expect(ghost.gone).toEqual([])
  })
})

describe('reduceDraft on a Traktor deck', () => {
  const tk = { ...ctx, slots: TRAKTOR_SLOTS, lettersByTime: true }
  const load = { id: 'load', ms: bar(2), kind: HOT_KINDS[0], color: 3 }
  const drops = [bar(64), bar(128), bar(192)]
  const marked = () =>
    drops.reduce(
      (s, ms) => reduceDraft(s, { type: 'mark-drop', ms }, tk),
      startDraft([load], 'mine', ['load']),
    )

  it('fills the seven buttons around the DJ load cue and never gives out H, which Traktor has no button for', () => {
    const s = marked()
    const hot = s.cues.filter((c) => c.kind !== 0)
    expect(hot.find((c) => c.key === 'load')?.kind).toBe(HOT_KINDS[0])
    expect(hot.length).toBeLessThanOrEqual(7)
    expect(hot.some((c) => c.kind === HOT_KINDS[7])).toBe(false)
    expect(new Set(hot.map((c) => c.kind)).size).toBe(hot.length)
  })

  it('writes no CALL on top of a hot cue, since Traktor already draws the hot cue', () => {
    const s = marked()
    const hot = s.cues.filter((c) => c.kind !== 0)
    const calls = s.cues.filter((c) => c.kind === 0)
    expect(calls.some((c) => hot.some((h) => Math.abs(h.ms - c.ms) < 1))).toBe(false)
  })

  it('refuses cue H by hand', () => {
    const s = startDraft([], 'mine')
    expect(reduceDraft(s, { type: 'add-hot', ms: bar(8), kind: HOT_KINDS[7] }, tk)).toBe(s)
  })
})

describe('the beat grid in the draft', () => {
  const withGrid = () => startDraft([], 'mine', [], { bpm: 150, anchorMs: 46 })

  it('starts with the grid the program has', () => {
    expect(withGrid().grid).toEqual({ bpm: 150, anchorMs: 46 })
    expect(empty().grid).toBeNull()
  })

  const OPEN_UP = { bpm: 139.06, anchorMs: 3 }
  const period = 60000 / OPEN_UP.bpm
  const onBeats = (grid: { bpm: number; anchorMs: number }, n: number[], locked: string[] = []) =>
    startDraft(
      n.map((k, i) => ({
        id: `c${i}`,
        ms: grid.anchorMs + k * (60000 / grid.bpm),
        kind: i % 2 ? 0 : HOT_KINDS[i % 7],
        color: null,
      })),
      'mine',
      locked,
      grid,
    )

  it('undoes a fit and the cues it carried in one step, as one press placed both', () => {
    const start = startDraft([], 'mine', [], { bpm: 120, anchorMs: 0 })
    const fitted = run(
      start,
      { type: 'set-grid', grid: { bpm: 120, anchorMs: 40 } },
      { type: 'batch', actions: [{ type: 'mark-drop', ms: bar(64) + 40 }], joinLast: true },
    )
    expect(draftDrops(fitted.cues)).toEqual([bar(64)])
    const back = run(fitted, { type: 'undo' })
    expect(back.cues).toEqual(start.cues)
    expect(back.grid).toEqual(start.grid)
    expect(back.past).toEqual(start.past)
  })

  it('leaves the cue the DJ placed before a fit that lands on the grid already there, since that fit is still its own step', () => {
    const grid = { bpm: 120, anchorMs: 0 }
    const start = startDraft([], 'mine', [], grid)
    const placed = run(start, { type: 'mark-drop', ms: bar(32) })
    const accepted = run(
      placed,
      { type: 'fit-grid', grid, beats: beats.map((b) => b) },
      { type: 'batch', actions: [{ type: 'mark-drop', ms: bar(64) }], joinLast: true },
    )
    const back = run(accepted, { type: 'undo' })
    expect(back.cues).toBe(placed.cues)
    expect(draftDrops(back.cues)).toEqual([bar(32)])
  })

  it('carries the cues that sat on the old grid to the same beat of the new one, since a flow placed them on that grid', () => {
    const moved = run(onBeats(OPEN_UP, [0, 64, 128]), {
      type: 'set-grid',
      grid: { ...OPEN_UP, anchorMs: 236 },
    })
    expect(moved.cues.map((c) => Math.round(c.ms))).toEqual([
      236,
      Math.round(236 + 64 * period),
      Math.round(236 + 128 * period),
    ])
  })

  it('keeps a downbeat on the downbeat when the grid moves more than half a beat, where the nearest beat would be the 4', () => {
    const moved = run(onBeats(OPEN_UP, [64]), {
      type: 'set-grid',
      grid: { ...OPEN_UP, anchorMs: 3 + 0.54 * period },
    })
    const beat = (moved.cues[0].ms - (3 + 0.54 * period)) / period
    expect(beat).toBeCloseTo(64, 6)
  })

  it('stretches the cues with the tempo, each staying on its beat', () => {
    const grid = { bpm: 120, anchorMs: 0 }
    const moved = run(onBeats(grid, [256]), { type: 'set-grid', grid: { bpm: 121, anchorMs: 0 } })
    expect(moved.cues[0].ms).toBeCloseTo(256 * (60000 / 121), 6)
  })

  it('keeps the cues in place when the grid is doubled or halved, since only the beats in between change', () => {
    const grid = { bpm: 120, anchorMs: 0 }
    const start = onBeats(grid, [64, 128])
    for (const bpm of [240, 60]) {
      const moved = run(start, { type: 'set-grid', grid: { bpm, anchorMs: 0 } })
      expect(moved.cues.map((c) => c.ms)).toEqual(start.cues.map((c) => c.ms))
    }
  })

  it('leaves a cue set between beats where it is, since it marks the audio and not the grid', () => {
    const grid = { bpm: 120, anchorMs: 0 }
    const off = startDraft(
      [{ id: 'x', ms: 32250, kind: HOT_KINDS[0], color: null }],
      'mine',
      [],
      grid,
    )
    const moved = run(off, { type: 'set-grid', grid: { bpm: 120, anchorMs: 40 } })
    expect(moved.cues).toBe(off.cues)
  })

  it('leaves a cue the DJ kept as it was alone', () => {
    const start = onBeats({ bpm: 120, anchorMs: 0 }, [64], ['c0'])
    const moved = run(start, { type: 'set-grid', grid: { bpm: 120, anchorMs: 40 } })
    expect(moved.cues[0].ms).toBe(start.cues[0].ms)
  })

  describe('a grid gesture', () => {
    const step = (anchorMs: number, gesture?: number): DraftAction => ({
      type: 'set-grid',
      grid: { ...OPEN_UP, anchorMs },
      gesture,
    })

    it('one grid gesture is one step back', () => {
      const start = onBeats(OPEN_UP, [0, 64])
      const back = run(start, step(10, 1), step(20, 1), step(30, 1), { type: 'undo' })
      expect(back.grid).toEqual(start.grid)
      expect(back.cues).toEqual(start.cues)
    })

    it('brings a cue on the first beat back with the grid when a drag pushes that beat past the start of the track and returns, instead of leaving it stuck at 0:00 in the silence', () => {
      const grid = { bpm: 145, anchorMs: 416 }
      const start = onBeats(grid, [0, 64])
      const to = (anchorMs: number) =>
        ({ type: 'set-grid', grid: { ...grid, anchorMs }, gesture: 1 }) as const
      const out = run(start, ...[216, 16, -84].map(to))
      expect(out.cues[0].ms).toBe(16)
      const moved = run(out, ...[216, 416].map(to))
      expect(moved.grid).toEqual(grid)
      expect(moved.cues.map((c) => c.ms)).toEqual(start.cues.map((c) => c.ms))
      expect(moved.edited).toEqual([])
    })

    it('keeps one gesture going when a cue is selected in the middle of it, since a selection changes nothing to undo', () => {
      const start = onBeats(OPEN_UP, [0, 64])
      const back = run(start, step(10, 1), { type: 'select', key: 'c0' }, step(20, 1), {
        type: 'undo',
      })
      expect(back.grid).toEqual(start.grid)
      expect(back.cues).toEqual(start.cues)
    })

    it('a new gesture is its own step', () => {
      const start = onBeats(OPEN_UP, [0, 64])
      const back = run(start, step(10, 1), step(20, 2), { type: 'undo' })
      expect(back.grid).toEqual({ ...OPEN_UP, anchorMs: 10 })
    })

    it('an edit between two steps of the same id splits them', () => {
      const start = onBeats(OPEN_UP, [0, 64])
      const call = { type: 'add-call', ms: bar(7) } as const
      const edited = run(start, step(10, 1), call, step(20, 1))
      const once = run(edited, { type: 'undo' })
      expect(once.grid).toEqual({ ...OPEN_UP, anchorMs: 10 })
      expect(once.cues.some((c) => c.ms === bar(7))).toBe(true)
      const twice = run(once, { type: 'undo' })
      expect(twice.grid).toEqual({ ...OPEN_UP, anchorMs: 10 })
      expect(twice.cues.some((c) => c.ms === bar(7))).toBe(false)
      const thrice = run(twice, { type: 'undo' })
      expect(thrice.grid).toEqual(start.grid)
      expect(thrice.cues).toEqual(start.cues)
    })

    it('a coalesced step leaves the same state as a step of its own, except the history', () => {
      const start = onBeats(OPEN_UP, [0, 64])
      const coalesced = run(start, step(10, 1), step(20, 1))
      const alone = run(start, step(10, 1), step(20, 2))
      const { past: coalescedPast, future: coalescedFuture, ...coalescedRest } = coalesced
      const { past: alonePast, future: aloneFuture, ...aloneRest } = alone
      expect({ ...coalescedRest, gridGesture: 0 }).toEqual({ ...aloneRest, gridGesture: 0 })
      expect(coalescedPast).toHaveLength(1)
      expect(alonePast).toHaveLength(2)
      expect(coalescedFuture).toEqual(aloneFuture)
    })

    it('undo and redo end the gesture so the next step starts a new one', () => {
      const start = onBeats(OPEN_UP, [0, 64])
      const back = run(start, step(10, 1), { type: 'undo' }, { type: 'redo' }, step(20, 1), {
        type: 'undo',
      })
      expect(back.grid).toEqual({ ...OPEN_UP, anchorMs: 10 })
    })

    it('cancelling the open gesture puts the draft back as it was before it, history included, and leaves nothing to redo', () => {
      const start = run(onBeats(OPEN_UP, [0, 64]), step(5))
      const cancel = { type: 'cancel-grid-gesture', depth: start.past.length } as const
      const cancelled = run(start, step(10, 1), step(20, 1), step(30, 1), cancel)
      expect(cancelled).toEqual(start)
      expect(run(cancelled, { type: 'redo' })).toEqual(start)
    })

    // Escape means "this drag never happened": a cue key or a selection pressed mid-drag
    // splits the gesture into several undo steps, and the cancel must still undo all of them.
    it('cancelling a gesture with a selection and a cue action in the middle puts back the draft from before the gesture', () => {
      const start = run(onBeats(OPEN_UP, [0, 64]), step(5))
      const cancel = { type: 'cancel-grid-gesture', depth: start.past.length } as const
      const cancelled = run(
        start,
        step(10, 1),
        step(20, 1),
        { type: 'select', key: start.cues[0].key },
        step(25, 1),
        { type: 'add-call', ms: bar(7) },
        step(30, 1),
        step(40, 1),
        cancel,
      )
      expect({ ...cancelled, selected: null, nextKey: start.nextKey }).toEqual(start)
      expect(cancelled.past).toEqual(start.past)
      expect(cancelled.future).toEqual([])
      expect(cancelled.gridGesture).toBeUndefined()
      expect(run(cancelled, { type: 'redo' })).toBe(cancelled)
    })

    it('cancelling a gesture whose steps were already undone changes nothing', () => {
      const start = onBeats(OPEN_UP, [0, 64])
      const cancel = { type: 'cancel-grid-gesture', depth: start.past.length } as const
      const undone = run(start, step(10, 1), { type: 'undo' })
      expect(run(undone, cancel)).toBe(undone)
    })

    // A drag steps the grid on every mouse move; listing the same cues again each time grew the
    // draft by thousands of entries over a few seconds.
    it('lists each cue the grid carried once, however many steps the gesture took', () => {
      const start = onBeats(OPEN_UP, [0, 64])
      const steps = Array.from({ length: 50 }, (_, i) => step(i + 1, 1))
      const dragged = run(start, ...steps)
      expect(dragged.edited).toHaveLength(new Set(dragged.edited).size)
      expect([...dragged.edited].sort()).toEqual(['c0', 'c1'])
    })

    it('set-grid without gesture keeps stepping one by one', () => {
      const start = onBeats(OPEN_UP, [0, 64])
      const back = run(start, step(10), step(20), { type: 'undo' })
      expect(back.grid).toEqual({ ...OPEN_UP, anchorMs: 10 })
    })
  })

  it('takes the grid and the carried cues back in one undo', () => {
    const start = onBeats(OPEN_UP, [0, 64])
    const back = run(
      start,
      { type: 'set-grid', grid: { ...OPEN_UP, anchorMs: 236 } },
      { type: 'undo' },
    )
    expect(back.grid).toEqual(start.grid)
    expect(back.cues).toEqual(start.cues)
  })

  it('undoes and redoes a grid change like a cue change', () => {
    const moved = run(withGrid(), { type: 'set-grid', grid: { bpm: 150, anchorMs: 6 } })
    const undone = run(moved, { type: 'undo' })
    expect(undone.grid).toEqual({ bpm: 150, anchorMs: 46 })
    expect(run(undone, { type: 'redo' }).grid).toEqual({ bpm: 150, anchorMs: 6 })
  })

  it('undoes the grid first and the cue after when the cue moved before the grid', () => {
    const marked = run(withGrid(), { type: 'mark-drop', ms: bar(32) })
    const both = run(marked, { type: 'set-grid', grid: { bpm: 150, anchorMs: 6 } })
    const once = run(both, { type: 'undo' })
    expect(once.grid).toEqual({ bpm: 150, anchorMs: 46 })
    expect(once.cues).toBe(marked.cues)
    expect(run(once, { type: 'undo' }).cues).toHaveLength(0)
  })

  it('tells a moved grid from the one it started on, and calls a move undone by hand no change', () => {
    const start = withGrid()
    expect(draftGridChanged(start)).toBe(false)
    const moved = run(start, { type: 'set-grid', grid: { bpm: 150, anchorMs: 46.1 } })
    expect(draftGridChanged(moved)).toBe(true)
    const back = run(moved, { type: 'set-grid', grid: { bpm: 150, anchorMs: 46.1 - 0.1 } })
    expect(draftGridChanged(back)).toBe(false)
  })

  it('never calls a grid changed when there was none to start from', () => {
    expect(draftGridChanged(empty())).toBe(false)
  })

  it('asks to write the grid only once it moved, together with the fingerprint of the grid it started from', () => {
    const start = startDraft([], 'mine', [], { bpm: 150, anchorMs: 46 }, 'g0')
    expect(gridRequestOf(start)).toEqual({})
    const moved = run(start, { type: 'set-grid', grid: { bpm: 150, anchorMs: 6 } })
    expect(gridRequestOf(moved)).toEqual({ grid: { bpm: 150, anchorMs: 6 }, gridFingerprint: 'g0' })
  })

  it('starts from a queued grid as already saved but still writes it, since the queue would lose it otherwise', () => {
    const program = { bpm: 150, anchorMs: 46 }
    const queued = { bpm: 150, anchorMs: 6 }
    const start = startDraft([], 'mine', [], queued, 'g0', program)
    expect(draftGridEdited(start)).toBe(false)
    expect(draftGridChanged(start)).toBe(true)
    expect(gridRequestOf(start)).toEqual({ grid: queued, gridFingerprint: 'g0' })
    const moved = run(start, { type: 'set-grid', grid: program })
    expect(draftGridEdited(moved)).toBe(true)
    expect(gridRequestOf(moved)).toEqual({})
  })
})

describe('bringing cues onto their beat', () => {
  const offBeat = (): CueDraft =>
    startDraft(
      [
        { id: 'call', ms: 31986, kind: 0, color: null },
        { id: 'b', ms: 64008, kind: 2, color: 22 },
        { id: 'bcall', ms: 64008, kind: 0, color: null },
        { id: 'loop', ms: 95990, kind: 3, color: 1 },
      ],
      'mine',
      ['loop'],
    )

  it('puts each named cue on its nearest beat, however close it already was, since a few ms is what the DJ hears', () => {
    const s = run(offBeat(), { type: 'snap-to-beat', keys: ['call', 'b', 'bcall'] })
    expect(s.cues.map((c) => [c.key, c.ms])).toEqual([
      ['call', 32000],
      ['b', 64000],
      ['bcall', 64000],
      ['loop', 95990],
    ])
  })

  it('lands on the beat, not on the bar the quantize would pick', () => {
    const s = run(offBeat(), { type: 'snap-to-beat', keys: ['call'] })
    expect(s.cues.find((c) => c.key === 'call')?.ms).toBe(32000)
    const midBar = startDraft([{ id: 'x', ms: bar(8) + 1510, kind: 0, color: null }], 'mine')
    const onBars = { ...ctx, snapTo: beats.filter((_, i) => i % 4 === 0) }
    expect(reduceDraft(midBar, { type: 'snap-to-beat', keys: ['x'] }, onBars).cues[0].ms).toBe(
      bar(8) + 1500,
    )
  })

  // The beats of a grid that starts at 400 ms go on back to -100: no program saves a cue there,
  // and Engine DJ refused the whole set, the cues that were fine included.
  it('takes a cue ahead of the first beat to one inside the file, never before its start', () => {
    const late = { ...ctx, beats: [400, 900, 1400] }
    const start = startDraft([{ id: 'a', ms: 40, kind: 1, color: 22 }], 'mine')
    expect(reduceDraft(start, { type: 'snap-to-beat', keys: ['a'] }, late).cues[0].ms).toBe(400)
  })

  it('takes it to the nearest beat of the file even when the program lists its beats from further in', () => {
    const later = { ...ctx, beats: [900, 1400, 1900] }
    const start = startDraft([{ id: 'a', ms: 100, kind: 1, color: 22 }], 'mine')
    expect(reduceDraft(start, { type: 'snap-to-beat', keys: ['a'] }, later).cues[0].ms).toBe(400)
  })

  it('keeps on the start of the file a cue whose kick was cut a few ms before it', () => {
    const cut = { ...ctx, beats: [490, 990, 1490] }
    const start = startDraft([{ id: 'a', ms: 30, kind: 1, color: 22 }], 'mine')
    expect(reduceDraft(start, { type: 'snap-to-beat', keys: ['a'] }, cut).cues[0].ms).toBe(0)
  })

  it('leaves a locked loop where it is', () => {
    const s = run(offBeat(), { type: 'snap-to-beat', keys: ['loop'] })
    expect(s.cues.find((c) => c.key === 'loop')?.ms).toBe(95990)
  })

  it('takes all the moves back in one undo', () => {
    const start = offBeat()
    const s = run(start, { type: 'snap-to-beat', keys: ['call', 'b', 'bcall'] }, { type: 'undo' })
    expect(s.cues).toEqual(start.cues)
  })
})

describe('fitting the grid to the beats', () => {
  const onOldGrid = (): CueDraft =>
    startDraft(
      [
        { id: 'call', ms: 32000, kind: 0, color: null },
        { id: 'b', ms: 64000, kind: 2, color: 22 },
        { id: 'loop', ms: 96000, kind: 3, color: 1 },
      ],
      'mine',
      ['loop'],
      { bpm: 120, anchorMs: 0 },
    )
  const fitted = { bpm: 120, anchorMs: 46 }
  const fittedBeats = beats.map((ms) => ms + 46)

  it('carries the cues onto the fitted beats, since a cue set on the old grid misses the beat the DJ now hears', () => {
    const s = run(onOldGrid(), { type: 'fit-grid', grid: fitted, beats: fittedBeats })
    expect(s.grid).toEqual(fitted)
    expect(s.cues.map((c) => [c.key, c.ms])).toEqual([
      ['call', 32046],
      ['b', 64046],
      ['loop', 96000],
    ])
  })

  it('carries a cue on the old grid by its beat, not to the nearest one, when Auto moves the grid more than half a beat', () => {
    const start = startDraft(
      [{ id: 'a', ms: 32000, kind: HOT_KINDS[0], color: null }],
      'mine',
      [],
      {
        bpm: 120,
        anchorMs: 0,
      },
    )
    const far = { bpm: 120, anchorMs: 300 }
    const s = run(start, { type: 'fit-grid', grid: far, beats: beats.map((ms) => ms + 300) })
    expect(s.cues[0].ms).toBe(32300)
  })

  // 0 ms is a real position that reads as false: a cue on the first beat carried there must
  // stay carried, not fall back to the nearest fitted beat as if it had no beat to keep.
  it('carries a cue on the first beat to 0:00.000 when the fit moves the grid back there', () => {
    const start = startDraft([{ id: 'a', ms: 300, kind: HOT_KINDS[0], color: null }], 'mine', [], {
      bpm: 120,
      anchorMs: 300,
    })
    const s = run(start, { type: 'fit-grid', grid: { bpm: 120, anchorMs: 0 }, beats })
    expect(s.cues[0].ms).toBe(0)
  })

  // A track that starts on the kick, with its grid moved 45 ms late by hand: the fit's first line
  // falls 1.6 ms before 0:00, and rekordbox refuses any cue there. A cue on that first beat is
  // laid at 0:00, closer to the kick than the strictest tolerance a DJ can pick, so the track is
  // squared instead of set aside.
  it('lays at 0:00 a cue the fit carries a hair before the start of the track', () => {
    const start = startDraft([{ id: 'a', ms: 43.4, kind: HOT_KINDS[0], color: null }], 'mine', [], {
      bpm: 128,
      anchorMs: 43.4,
    })
    const fit = { bpm: 128, anchorMs: -1.6 }
    const s = run(start, {
      type: 'fit-grid',
      grid: fit,
      beats: gridBeats(fit, 300000).map((b) => b.ms),
    })
    expect(s.cues[0].ms).toBe(0)
  })

  // Laid at 0:00 a cue that far before the start would sit off its kick by more than a DJ allows,
  // so it is left where the fit carries it, for the judgement of the fit to set aside.
  it('leaves before the start a cue the fit carries further back than the strictest tolerance', () => {
    const start = startDraft([{ id: 'a', ms: 43.4, kind: HOT_KINDS[0], color: null }], 'mine', [], {
      bpm: 128,
      anchorMs: 43.4,
    })
    const fit = { bpm: 128, anchorMs: -5.6 }
    const s = run(start, {
      type: 'fit-grid',
      grid: fit,
      beats: gridBeats(fit, 300000).map((b) => b.ms),
    })
    expect(s.cues[0].ms).toBeCloseTo(-5.6, 6)
  })

  // Engine DJ can hold a hot cue before the start. No program takes it back there once moved, so
  // a fit that took it along to the first beat could never be undone.
  it('leaves where it is a cue the program already holds before the start', () => {
    const start = startDraft([{ id: 'a', ms: -30, kind: HOT_KINDS[0], color: null }], 'mine', [], {
      bpm: 120,
      anchorMs: 0,
    })
    const s = run(start, { type: 'fit-grid', grid: fitted, beats: fittedBeats })
    expect(s.grid).toEqual(fitted)
    expect(s.cues[0].ms).toBe(-30)
  })

  it('still puts a cue that was off the old grid on the nearest fitted beat', () => {
    const start = startDraft(
      [{ id: 'a', ms: 32180, kind: HOT_KINDS[0], color: null }],
      'mine',
      [],
      {
        bpm: 120,
        anchorMs: 0,
      },
    )
    const s = run(start, { type: 'fit-grid', grid: fitted, beats: fittedBeats })
    expect(s.cues[0].ms).toBe(32046)
  })

  it('takes the grid and the cues back in one undo', () => {
    const start = onOldGrid()
    const s = run(start, { type: 'fit-grid', grid: fitted, beats: fittedBeats }, { type: 'undo' })
    expect(s.grid).toEqual(start.grid)
    expect(s.cues).toEqual(start.cues)
  })
})

// rekordbox shows only the first 10 memory cues of a track; the rest stay in its database but
// never reach the deck. The CALL twin under each hot cue counts too, though the editor draws it
// behind the letter, so a DJ at 6 twins and 6 loose CALLs would lose the two newest unseen.
describe("reduceDraft within rekordbox's ten CALLs", () => {
  const rb = { ...ctx, slots: CUE_SLOTS.rekordbox }
  const calls = (s: CueDraft) => s.cues.filter((c) => c.kind === 0)
  const twinsAndLoose = (hot: number, loose: number): CueDraft =>
    startDraft(
      [
        ...HOT_KINDS.slice(0, hot).flatMap((kind, i) => [
          { id: `h${i}`, ms: bar(8 + i * 8), kind, color: 1 },
          { id: `t${i}`, ms: bar(8 + i * 8), kind: 0, color: null },
        ]),
        ...Array.from({ length: loose }, (_, i) => ({
          id: `c${i}`,
          ms: bar(200 + i * 8),
          kind: 0,
          color: null,
        })),
      ],
      'mine',
    )

  it('counts the twins under the hot cues towards the ten', () => {
    expect(callsFull(twinsAndLoose(5, 5).cues, CUE_SLOTS.rekordbox)).toBe(true)
    expect(callsFull(twinsAndLoose(5, 4).cues, CUE_SLOTS.rekordbox)).toBe(false)
    expect(callsFull(twinsAndLoose(5, 5).cues, CUE_SLOTS.engine)).toBe(false)
  })

  it('adds no 11th CALL in rekordbox, where it would be hidden, but does elsewhere', () => {
    const full = twinsAndLoose(6, 4)
    expect(reduceDraft(full, { type: 'add-call', ms: bar(300) }, rb)).toBe(full)
    expect(calls(reduceDraft(full, { type: 'add-call', ms: bar(300) }, ctx))).toHaveLength(11)
  })

  it('still places the hot cues of a marked drop, adding its CALLs only up to ten', () => {
    const loops = Array.from({ length: 8 }, (_, i) => ({
      id: `l${i}`,
      ms: bar(300 + i * 8),
      kind: 0,
      color: null,
    }))
    const start = startDraft(
      loops,
      'mine',
      loops.map((l) => l.id),
    )
    const s = reduceDraft(start, { type: 'mark-drop', ms: bar(64) }, rb)
    expect(hotOf(s)).toEqual(hotOf(run(start, { type: 'mark-drop', ms: bar(64) })))
    expect(hotOf(s).length).toBeGreaterThan(0)
    expect(calls(s)).toHaveLength(10)
  })

  it('leaves the draft and its undo alone when a marked point would only add a hidden CALL', () => {
    const loops = Array.from({ length: 10 }, (_, i) => ({
      id: `l${i}`,
      ms: bar(300 + i * 8),
      kind: 0,
      color: null,
    }))
    const start = run(
      startDraft(
        loops,
        'mine',
        loops.map((l) => l.id),
      ),
      { type: 'use-flow', flowId: CALLS_ONLY.id },
    )
    expect(reduceDraft(start, { type: 'mark-drop', ms: bar(64) }, rb)).toBe(start)
  })

  // Converting is a remove and an add in one step: at ten, the add of the CALL is refused, and
  // applying the remove alone would lose the hot cue the DJ only meant to turn into a CALL.
  it('keeps the hot cue when turning it into a CALL is refused at ten', () => {
    const full = twinsAndLoose(0, 10)
    const hot = run(full, { type: 'add-hot', ms: bar(100) })
    const start = startDraft(wantedOfDraft(hot.cues), 'mine')
    const target = start.cues.find((c) => c.kind !== 0) as DraftCue
    const convert: DraftAction = {
      type: 'batch',
      whole: true,
      actions: [
        { type: 'remove', key: target.key },
        { type: 'add-call', ms: target.ms },
      ],
    }
    expect(reduceDraft(start, convert, rb)).toBe(start)
  })

  it('keeps the CALL when turning it into a hot cue is refused with the 8 letters taken', () => {
    const start = twinsAndLoose(8, 1)
    const call = start.cues.find((c) => c.id === 'c0') as DraftCue
    const convert: DraftAction = {
      type: 'batch',
      whole: true,
      actions: [
        { type: 'remove', key: call.key },
        { type: 'add-hot', ms: call.ms },
      ],
    }
    expect(reduceDraft(start, convert, ctx)).toBe(start)
  })

  // The drop's own CALL is what keeps the drop: a countdown without it would lose the break.
  it('places nothing of a drop whose own CALL has no room, with either way of placing it', () => {
    const loops = Array.from({ length: 10 }, (_, i) => ({
      id: `l${i}`,
      ms: bar(300 + i * 8),
      kind: 0,
      color: null,
    }))
    const start = startDraft(
      loops,
      'mine',
      loops.map((l) => l.id),
    )
    expect(dropFits(start, rb)).toBe(false)
    expect(dropFits(start, ctx)).toBe(true)
    expect(reduceDraft(start, { type: 'mark-drop', ms: bar(64) }, rb)).toBe(start)
    const flows = [...KEPT, MIX_IN_3X64]
    const other = run(start, { type: 'use-flow', flowId: MIX_IN_3X64.id })
    expect(reduceDraft(other, { type: 'mark-drop', ms: bar(64) }, { ...rb, flows })).toBe(other)
  })

  it('still marks a drop at ten with a flow that leaves the point without a CALL', () => {
    const start = run(twinsAndLoose(0, 10), { type: 'use-flow', flowId: 'unmarked' })
    const flows = [...KEPT, { ...MIX_IN_3X64, id: 'unmarked', markPoint: false }]
    expect(dropFits(start, { ...rb, flows })).toBe(true)
  })

  // rekordbox tracks already carry 11 or 12 CALLs: dragging a point there moves a CALL and adds
  // none, so the limit must not stop it.
  it('moves a point on a track already past ten CALLs', () => {
    const loops = Array.from({ length: 10 }, (_, i) => ({
      id: `l${i}`,
      ms: bar(300 + i * 8),
      kind: 0,
      color: null,
    }))
    const marked = run(
      startDraft(
        loops,
        'mine',
        loops.map((l) => l.id),
      ),
      { type: 'mark-drop', ms: bar(64) },
    )
    const point = at(marked, bar(64), false) as DraftCue
    expect(calls(marked).length).toBeGreaterThan(10)
    const moved = reduceDraft(marked, { type: 'move-point', key: point.key, ms: bar(80) }, rb)
    expect(draftDrops(moved.cues, moved.locked)).toEqual([bar(80)])
    expect(calls(moved)).toHaveLength(calls(marked).length)
  })

  it('caps the CALLs of a drop placed by a flow other than the one that drew the draft', () => {
    const loops = Array.from({ length: 9 }, (_, i) => ({
      id: `l${i}`,
      ms: bar(300 + i * 8),
      kind: 0,
      color: null,
    }))
    const flows = [...KEPT, MIX_IN_3X64]
    const start = run(
      startDraft(
        loops,
        'mine',
        loops.map((l) => l.id),
      ),
      { type: 'use-flow', flowId: MIX_IN_3X64.id },
    )
    const s = reduceDraft(start, { type: 'mark-drop', ms: bar(64) }, { ...rb, flows })
    const anywhere = reduceDraft(start, { type: 'mark-drop', ms: bar(64) }, { ...ctx, flows })
    expect(calls(anywhere).length).toBeGreaterThan(10)
    expect(hotOf(s)).toEqual(hotOf(anywhere))
    expect(hotOf(s).length).toBeGreaterThan(0)
    expect(calls(s)).toHaveLength(10)
  })
})

describe('the way out of a track', () => {
  // rekordbox puts the outro at bar 148, 32 bars before the music ends at 6:00.
  const outro: DraftContext = {
    ...ctx,
    phrases: [{ ms: bar(148), kind: 'outro' }],
    flows: [START_AND_END],
  }
  const mark = (c: DraftContext) =>
    reduceDraft(startDraft([], START_AND_END.id), { type: 'mark-drop', ms: bar(64) }, c)

  it('goes where rekordbox’s outro starts when the DJ marks a drop', () => {
    expect(hotOf(mark(outro)).map(([ms]) => ms)).toEqual([0, bar(48), bar(148)])
  })

  it('is left out where rekordbox has no phrases for the track', () => {
    expect(hotOf(mark({ ...outro, phrases: [] })).map(([ms]) => ms)).toEqual([0, bar(48)])
  })
})

describe('relocate', () => {
  const pieces = [
    { fromMs: 0, shiftMs: -75 },
    { fromMs: 159000, shiftMs: 70 },
  ]
  const stored = { bpm: 151, anchorMs: 200 }
  const cues = [
    { id: 'a', ms: 100000, kind: 1, color: 1 },
    { id: 'b', ms: 200000, kind: 0, color: null },
    { id: 'l', ms: 158000, kind: 2, color: 1 },
  ]

  it('moves each cue with the piece of audio it marks, onto where that audio sounds today', () => {
    const s = run(startDraft(cues, 'mine', ['l'], stored), {
      type: 'relocate',
      pieces,
      grid: stored,
    })
    expect(s.cues.find((c) => c.key === 'a')?.ms).toBe(99925)
    expect(s.cues.find((c) => c.key === 'b')?.ms).toBe(200070)
    expect(s.relocated).toEqual(pieces)
  })

  // The save moves the loop's end with its own piece (158 s to 166 s here: −75 and +70).
  it('moves a loop with the piece of audio its start marks, in a save that takes it', () => {
    const s = run(startDraft(cues, 'mine', ['l'], stored), {
      type: 'relocate',
      pieces,
      grid: stored,
    })
    expect(s.cues.find((c) => c.key === 'l')?.ms).toBe(157925)
    expect(
      validWantedSet(wantedOfDraft(s.cues), [{ ...cues[2], loop: true }], s.relocated),
    ).toEqual({ ok: true })
  })

  it('keeps a cue at the very start at 0, since no program takes a position before the track', () => {
    const s = run(startDraft([{ id: 'z', ms: 30, kind: 1, color: 1 }], 'mine', [], stored), {
      type: 'relocate',
      pieces,
      grid: stored,
    })
    expect(s.cues[0].ms).toBe(0)
  })

  // Main reindexes rekordbox's phrases onto the grid a relocated save writes, and refuses one
  // that brings none: the relocated grid goes with the save even where it reads as the base.
  it('sends its grid with every relocated save', () => {
    const s = run(startDraft(cues, 'mine', ['l'], relocatedGrid(stored, pieces), 'g0'), {
      type: 'relocate',
      pieces,
      grid: stored,
    })
    expect(gridRequestOf(s)).toEqual({
      grid: relocatedGrid(stored, pieces),
      gridFingerprint: 'g0',
      relocated: pieces,
    })
  })

  it('relocates the grid stored in the program, not one Auto put in the draft, so nothing moves twice', () => {
    const autoFitted = { bpm: 150, anchorMs: 40 }
    const s = run(startDraft(cues, 'mine', ['l'], autoFitted), {
      type: 'relocate',
      pieces,
      grid: stored,
    })
    expect(s.grid).toEqual(relocatedGrid(stored, pieces))
  })

  it('relocates a cue Auto already carried onto today’s audio from its stored beat, so it lands on its beat and moves once', () => {
    const period = 60000 / 151
    const onBeat = 200 + 251 * period
    const today = { bpm: 151, anchorMs: 125 }
    const autoed = run(
      startDraft([{ id: 'a', ms: onBeat, kind: 1, color: 1 }], 'mine', [], stored),
      {
        type: 'fit-grid',
        grid: today,
        beats: gridBeats(today, 240000).map((b) => b.ms),
      },
    )
    expect(autoed.cues[0].ms).toBeCloseTo(onBeat - 75, 6)
    const s = run(autoed, { type: 'relocate', pieces, grid: stored })
    expect(s.cues[0].ms).toBeCloseTo(onBeat - 75, 6)
  })

  it('relocates a cue on a beat Auto added at twice the stored tempo once, from between its stored beats', () => {
    const half = { bpm: 120, anchorMs: 0 }
    const double = { bpm: 240, anchorMs: -75 }
    const doubleBeats = gridBeats(double, 240000).map((b) => b.ms)
    const onDouble = { ...ctx, beats: doubleBeats, snapTo: doubleBeats }
    const autoed = reduceDraft(
      startDraft([], 'mine', [], half),
      { type: 'fit-grid', grid: double, beats: doubleBeats },
      onDouble,
    )
    const offBeat = -75 + 401 * 250
    const placed = reduceDraft(autoed, { type: 'add-hot', ms: offBeat }, onDouble)
    expect(placed.cues.map((c) => c.ms)).toEqual([offBeat])
    const s = reduceDraft(
      placed,
      { type: 'relocate', pieces: [{ fromMs: 0, shiftMs: -75 }], grid: half },
      onDouble,
    )
    expect(s.cues[0].ms).toBeCloseTo(offBeat, 6)
  })

  it('does nothing when the draft is already relocated, since a second press would move everything again', () => {
    const once = run(startDraft(cues, 'mine', ['l'], stored), {
      type: 'relocate',
      pieces,
      grid: stored,
    })
    expect(run(once, { type: 'relocate', pieces, grid: stored })).toBe(once)
  })

  it('sends the relocation with the save, so the queued draft reopens knowing it was relocated', () => {
    const s = run(startDraft(cues, 'mine', ['l'], stored), {
      type: 'relocate',
      pieces,
      grid: stored,
    })
    expect(gridRequestOf(s).relocated).toEqual(pieces)
    expect(gridRequestOf(startDraft(cues, 'mine', ['l'], stored)).relocated).toBeUndefined()
  })

  it('takes cues, grid and the relocation back with one undo, like any edit', () => {
    const start = startDraft(cues, 'mine', ['l'], stored)
    const relocated = run(start, { type: 'relocate', pieces, grid: stored })
    const back = run(relocated, { type: 'undo' })
    expect(back.cues).toEqual(start.cues)
    expect(back.grid).toEqual(start.grid)
    expect(back.relocated).toBeUndefined()
    expect(run(back, { type: 'redo' }).relocated).toEqual(pieces)
  })
})

// The editor reads the grid Cuadrar laid on its own lines that way for as long as that grid is
// the draft's: through an undo and its redo, and through the DJ's touch-ups, but not once he moves
// it to another beat.
describe('the grid Cuadrar laid on its own lines', () => {
  const phases = Array.from({ length: 40 }, (_, i) => ({ ms: 9000 * (i + 1), firstMs: 0 }))
  const program = { bpm: 120, anchorMs: 187.5 }
  const laid = autoFitGrid(
    program,
    { bpm: 120, firstMs: 0, phases, engineData: { lays: 1 } },
    0,
    gridBeats(program, 400000).map((b) => b.ms),
    false,
    null,
    { engine: fixtureGridEngine, watched: true },
  )
  const fitted = () =>
    run(startDraft([], 'mine', [], program), {
      type: 'fit-grid',
      grid: laid,
      beats: gridBeats(laid, 400000).map((b) => b.ms),
    })

  it('is the grid the draft holds once fitted', () => {
    expect(readsOnOwnLines(fitted().grid)).toBe(true)
  })

  it('comes back with the redo after an undo', () => {
    const undone = run(fitted(), { type: 'undo' })
    expect(readsOnOwnLines(undone.grid)).toBe(false)
    expect(readsOnOwnLines(run(undone, { type: 'redo' }).grid)).toBe(true)
  })

  it('is no longer the grid once the DJ moves it half a beat, by a step or a drag', () => {
    const moved = shiftGrid(laid, 250)
    expect(readsOnOwnLines(run(fitted(), { type: 'set-grid', grid: moved }).grid)).toBe(false)
    expect(readsOnOwnLines(run(fitted(), { type: 'set-grid', grid: moved, gesture: 1 }).grid)).toBe(
      false,
    )
  })

  // A nudge keeps the lines it was read on, so the reading stays with them.
  it('stays read on its own lines through a nudge, by a step or a drag', () => {
    const moved = shiftGrid(laid, 5)
    expect(readsOnOwnLines(run(fitted(), { type: 'set-grid', grid: moved }).grid)).toBe(true)
    expect(readsOnOwnLines(run(fitted(), { type: 'set-grid', grid: moved, gesture: 1 }).grid)).toBe(
      true,
    )
  })

  // A drag is measured from where it began, so small steps never add up to another beat.
  it('is no longer the grid once a drag takes it half a beat in small steps', () => {
    let draft = fitted()
    for (let ms = 10; ms <= 250; ms += 10)
      draft = run(draft, { type: 'set-grid', grid: shiftGrid(laid, ms), gesture: 1 })
    expect(readsOnOwnLines(draft.grid)).toBe(false)
  })

  // The flag rides with the save into the program's queue, where the grid waits as data, so it
  // comes back from there read on its own lines too.
  it('is saved with the flag that reads it on its own lines, and a grid moved off them with none', () => {
    expect(gridRequestOf(fitted())).toMatchObject({ grid: laid, ownLines: true })
    const moved = run(fitted(), { type: 'set-grid', grid: shiftGrid(laid, 250) })
    expect(gridRequestOf(moved).grid).toEqual(shiftGrid(laid, 250))
    expect(gridRequestOf(moved)).not.toHaveProperty('ownLines')
  })

  // With zones, once two points are pinned in a zone, the next G pins an anchor at the nearer one
  // and bends the grid on from it onto the new point. The lines stay within a quarter beat of where
  // they were read, so the reading stays.
  it('stays read on its own lines through G pinning an anchor with zones', () => {
    const pins = [10000, 20002, 30001]
    const steps: EditableGrid[] = []
    for (const [i, ms] of pins.entries()) {
      const next = pinGrid(steps[i - 1] ?? laid, pins.slice(0, i), ms, true)
      if (!next) throw new Error(`G pins ${ms}`)
      steps.push(next)
    }
    expect(steps[2].zones).toHaveLength((laid.zones?.length ?? 0) + 1)
    const pinned = steps.reduce((draft, grid) => run(draft, { type: 'set-grid', grid }), fitted())
    expect(readsOnOwnLines(pinned.grid)).toBe(true)
  })

  it('stays read on its own lines through a second nudge after the first', () => {
    const once = run(fitted(), { type: 'set-grid', grid: shiftGrid(laid, 5) })
    const twice = run(once, { type: 'set-grid', grid: shiftGrid(laid, 10) })
    expect(readsOnOwnLines(twice.grid)).toBe(true)
  })
})
