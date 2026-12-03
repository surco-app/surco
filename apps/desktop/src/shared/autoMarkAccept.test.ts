import { describe, expect, it } from 'vitest'
import { acceptOnDraft } from './autoMarkAccept'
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
