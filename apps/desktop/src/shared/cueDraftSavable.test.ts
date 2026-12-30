import { describe, expect, it } from 'vitest'
import { quantizePoints, withCutFirstBeat } from './cueBeats'
import { type CueDraft, type DraftAction, reduceDraft, startDraft, wantedOfDraft } from './cueDraft'
import { CALLS_ONLY, MY_FLOW, ONE_AT_32 } from './cueFlows'
import { type ExistingCue, HOT_KINDS, validWantedSet, type WantedCue } from './cueRules'
import { type EditableGrid, gridBeats, shiftGrid } from './gridEdit'

// One cue the program would refuse takes the whole save down with it, the cues that were fine
// included, and the DJ is told nothing they can act on. So whatever the DJ does in the editor,
// what it holds must be a set the writers take. Gestures are drawn from a fixed seed: a failure
// names the round, and the same round fails again.
const LENGTH_MS = 20000
const ROUNDS = 400
const GESTURES = 25

const seeded = (seed: number) => {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296
    return s / 4294967296
  }
}

// Cues at both ends of the file and off the beat; Engine DJ can hold one before the start.
const EDGES = [-30, 0, 0.4, 3, 40, 99.7, 130, 7003, LENGTH_MS - 40, LENGTH_MS]

describe('what the cue editor holds can always be saved', () => {
  it('after any run of gestures on cues and grids at the edges of the file', () => {
    const refused: string[] = []
    for (let round = 0; round < ROUNDS; round++) {
      const next = seeded(round + 1)
      const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]
      const start: EditableGrid = {
        bpm: pick([61.3, 120, 127.99, 174]),
        anchorMs: pick([0, 0.3, 4, 60, 400, 499.9]),
      }
      const existing: ExistingCue[] = [
        ...HOT_KINDS.slice(0, 4).map((kind, i) => ({
          id: `h${i}`,
          ms: pick(EDGES),
          kind,
          color: 22,
        })),
        { id: 'loop', ms: pick(EDGES), kind: HOT_KINDS[6], color: 1, loop: true },
      ]
      const wanted: WantedCue[] = existing.map(({ id, ms, kind, color }) => ({
        id,
        ms,
        kind,
        color,
      }))
      let draft: CueDraft = startDraft(wanted, MY_FLOW.id, ['loop'], start)
      const trail: string[] = []
      for (let n = 0; n < GESTURES; n++) {
        const grid = draft.grid ?? start
        const placed = withCutFirstBeat(gridBeats(grid, LENGTH_MS))
        const keys = draft.cues.map((c) => c.key)
        const ms = pick([...EDGES, next() * LENGTH_MS])
        const action = pick<() => DraftAction>([
          () => ({ type: 'mark-drop', ms }),
          () => ({ type: 'move', key: pick(keys), ms }),
          () => ({ type: 'move-point', key: pick(keys), ms }),
          () => ({ type: 'add-hot', ms }),
          () => ({ type: 'add-call', ms }),
          () => ({ type: 'remove', key: pick(keys) }),
          () => ({ type: 'reletter', key: pick(keys), kind: pick(HOT_KINDS) }),
          () => ({ type: 'snap-to-beat', keys }),
          () => ({
            type: 'set-grid',
            grid: shiftGrid(grid, pick([-250, -7, -1, 1, 7, 250])),
            gesture: pick([undefined, 1]),
          }),
          () => ({ type: 'set-grid', grid: { ...grid, bpm: pick([60, 119.7, 128, 175]) } }),
          () => {
            const fitted = shiftGrid(grid, pick([-45, -3, 3, 45]))
            const beats = gridBeats(fitted, LENGTH_MS).map((b) => b.ms)
            return { type: 'fit-grid', grid: fitted, beats }
          },
          () => ({ type: 'undo' }),
          () => ({ type: 'redo' }),
        ])()
        trail.push(action.type)
        const stepped = reduceDraft(draft, action, {
          beats: placed.map((b) => b.ms),
          snapTo: quantizePoints(placed, 'beat'),
          strong: [],
          phrases: [],
          flows: [MY_FLOW, ONE_AT_32, CALLS_ONLY],
        })
        // A fit that carries a cue before the start never reaches the editor: judgeFitted sets it
        // aside. A cue already there is not carried, and does not count.
        const held = new Map(draft.cues.map((c) => [c.key, c.ms]))
        if (
          action.type === 'fit-grid' &&
          stepped.cues.some((c) => c.ms < 0 && c.ms !== held.get(c.key))
        )
          continue
        draft = stepped
        const valid = validWantedSet(wantedOfDraft(draft.cues), existing)
        if (valid.ok) continue
        refused.push(`round ${round}: ${valid.reason} after ${trail.join(', ')}`)
        break
      }
    }
    expect(refused).toEqual([])
  })
})
