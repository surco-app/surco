import { describe, expect, it } from 'vitest'
import { basicEngine } from './autoCue/basic'
import { acceptOnDraft, dropsOnGrid, proposalsOnGrid } from './autoMarkAccept'
import { quantizePoints } from './cueBeats'
import { type DraftContext, reduceDraft, startDraft, wantedOfDraft } from './cueDraft'
import { MIX_IN, normalizeCueFlows } from './cueFlows'

const GRID = Array.from({ length: 800 }, (_, i) => ({ ms: i * 500, beat: (i % 4) + 1 }))
const bar = (n: number) => n * 2000

const ctx: DraftContext = {
  beats: GRID.map((b) => b.ms),
  snapTo: quantizePoints(GRID, 'beat'),
  strong: [],
  phrases: [{ ms: bar(56), kind: 'up' }],
  flows: normalizeCueFlows(undefined),
  lettersByTime: false,
}

describe('accepting Auto mark suggestions on a draft', () => {
  // The batch accept in the renderer and the save-time marking in main must give a track the
  // very same cues the editor's Accept gives, so both go through this one step.
  it('gives the cues the editor’s accept places with the flow, on the proposals’ breaks', () => {
    const drops = [bar(64), bar(128)]

    const accepted = acceptOnDraft(startDraft([], MIX_IN.id), drops, GRID, ctx, MIX_IN.id, false)

    const editor = reduceDraft(
      startDraft([], MIX_IN.id),
      { type: 'batch', actions: drops.map((ms) => ({ type: 'mark-drop' as const, ms })) },
      ctx,
    )
    expect(wantedOfDraft(accepted.cues)).toEqual(wantedOfDraft(editor.cues))
    expect(accepted.cues.length).toBeGreaterThan(0)
  })
})

describe('snapping proposals to the grid', () => {
  // The bench runs other engines than the one built in, and their proposals must land where
  // the app's own would: on the beat nearest each, not between two.
  it('proposalsOnGrid keeps what dropsOnGrid did', () => {
    const input = {
      grid: GRID,
      phrases: [
        { ms: bar(32) + 130, kind: 'chorus' as const },
        { ms: bar(64), kind: 'down' as const },
        { ms: bar(96) - 180, kind: 'chorus' as const },
      ],
      words: new Uint16Array(0),
    }
    const offGrid = GRID.map((b) => ({ ms: b.ms + 40 }))

    const snapped = proposalsOnGrid(basicEngine.dropProposals(input, null), offGrid, undefined)

    expect(snapped).toEqual(dropsOnGrid(input, offGrid, null, undefined))
    expect(snapped.map((p) => p.ms)).toEqual([bar(32) + 40, bar(96) + 40])
  })
})

describe('a drop proposed before the sound starts', () => {
  // A deck loaded on a CALL where nothing plays starts on silence, and the DJ removes cues more
  // often than adds them: a break heard before the music begins gets no cue at all, rather
  // than one moved to where the engine did not hear it.
  it('is left out, and the first beat that sounds is still proposed', () => {
    const beatBefore = bar(1) - 500
    const proposed = [bar(0), beatBefore, bar(1), bar(32)].map((ms) => ({
      ms,
      sure: true,
      quietBars: 0,
    }))

    const kept = proposalsOnGrid(proposed, GRID, bar(1) - 100)

    expect(kept.map((p) => p.ms)).toEqual([bar(1), bar(32)])
  })
})
