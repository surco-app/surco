import { autoCue, type DropInput, type DropProposal, type DropTaste } from './autoCue'
import { type CueDraft, type DraftAction, type DraftContext, reduceDraft } from './cueDraft'
import { firstBeatOf, nearestBeat } from './cueRules'

export function withoutCallInBar<T extends { ms: number }>(
  proposed: T[],
  cues: { ms: number; kind: number }[],
  grid: { ms: number; beat: number }[],
): T[] {
  const beats = grid.map((b) => b.ms)
  const barAt = (ms: number) =>
    grid.slice(0, nearestBeat(beats, ms) + 1).filter((b) => b.beat === 1).length
  const calls = cues.filter((c) => c.kind === 0).map((c) => barAt(c.ms))
  return proposed.filter((p) => !calls.includes(barAt(p.ms)))
}

// An engine is not told where the sound starts, and a grid can begin beats before the music. A
// break heard there would get a CALL a deck starts on nothing from, so it is not proposed at
// all, as the DJ removes cues more often than adds them.
export function proposalsOnGrid(
  proposals: DropProposal[],
  grid: { ms: number }[],
  soundFromMs: number | undefined,
): DropProposal[] {
  const beats = grid.map((b) => b.ms)
  const sounding = firstBeatOf({ beats, soundFromMs })
  return proposals
    .map((p) => ({ ...p, ms: beats[nearestBeat(beats, p.ms)] }))
    .filter((p) => p.ms >= sounding)
}

export function dropsOnGrid(
  input: DropInput,
  grid: { ms: number }[],
  taste: DropTaste | null,
  soundFromMs: number | undefined,
): DropProposal[] {
  return proposalsOnGrid(autoCue.dropProposals(input, taste), grid, soundFromMs)
}

export function acceptOnDraft(
  kept: CueDraft,
  proposals: number[],
  grid: { ms: number; beat: number }[],
  ctx: DraftContext,
  flowId: string,
  manual: boolean,
): CueDraft {
  const flowed = manual ? kept : reduceDraft(kept, { type: 'use-flow', flowId }, ctx)
  const open = withoutCallInBar(
    proposals.map((ms) => ({ ms })),
    flowed.cues,
    grid,
  )
  const actions: DraftAction[] = open.map(({ ms }) =>
    manual ? { type: 'add-call', ms } : { type: 'mark-drop', ms },
  )
  return reduceDraft(flowed, { type: 'batch', actions }, ctx)
}
