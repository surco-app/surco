import { type CueDraft, type DraftContext, reduceDraft } from '../../../shared/cueDraft'
import { type GridCheck, needsGridFix, putsOffWhatWasOn } from '../../../shared/gridAudit'
import {
  autoFitGrid,
  type EditableGrid,
  type GridFit,
  gridBeats,
  readsOnOwnLines,
  SAME_TEMPO_RATIO,
  sameGrid,
} from '../../../shared/gridEdit'
import type { GridEngine } from '../../../shared/gridEngine'
import type { GridProposal, GridReview } from '../../../shared/gridReview'

type Fitted =
  // How far off the beats the grid was and is now, in whole milliseconds. Null where no
  // distance was measured: as a number it would be a figure nobody heard.
  | { kind: 'adjusted'; draft: CueDraft; beforeMs: number | null; afterMs: number | null }
  | { kind: 'review'; reason: GridReview; proposed?: GridProposal }

export type GridAdjustResult = { kind: 'fine' } | { kind: 'unmeasured' } | Fitted

// The fit runs to the end of the audio, and the stored grid may stop a beat sooner or later.
const TAIL_BEATS = 2

// A grid save rounds each beat to the millisecond before writing it (applyGrid's beats in
// main/rekordboxPlaylistWrite.ts), so what it would store is the rounded beat and not the
// floor rekordbox's own analysis keeps. A fit whose beats round to the very milliseconds the
// program holds would be written as the file the track has. A program that keeps the
// decimals stores every fit as something new, so this never matches there.
const storedMs = (ms: number): number => Math.round(ms)

// What a grid read back may differ by from the beats written and still be them: the half
// millisecond rekordbox's rounding allows. Traktor keeps the tempo to six decimals and the
// first downbeat to the microsecond, Engine each beat in samples.
export const READ_BACK_MS = 0.5

export const storesTheSame = (stored: number[], beats: number[]): boolean => {
  if (Math.abs(stored.length - beats.length) > TAIL_BEATS) return false
  const shared = Math.min(stored.length, beats.length)
  for (let i = 0; i < shared; i++) if (storedMs(beats[i]) !== stored[i]) return false
  return shared > 0
}

function halfBeatAt(beats: number[], ms: number): number {
  const after = beats.findIndex((b) => b > ms)
  const i = Math.min(Math.max(after < 0 ? beats.length - 1 : after, 1), beats.length - 1)
  return (beats[i] - beats[i - 1]) / 2
}

export const worstMsOf = (check: GridCheck | null): number | null =>
  check?.kind === 'measured'
    ? Math.max(Math.abs(check.medianMs), Math.abs(check.sustainedMs))
    : null

const stretchesOf = (grid: EditableGrid | null): number => (grid?.zones?.length ?? 0) + 1

// A DJ plays many tracks on the one tempo the program gave them, and a grid cut into stretches
// moves a synced deck at each cut. Three-stretch grids saved with nobody looking landed on
// tracks played fixed, so such a split is never saved unless the DJ saves it. A grid that had
// stretches already may get others.
export const splitsOneTempo = (was: EditableGrid, fitted: EditableGrid | null): boolean =>
  stretchesOf(was) === 1 && stretchesOf(fitted) > 1

// The fit the editor's Cuadrar lays: the DJ is watching, and the bars are the program's.
export function editorFitOf(
  grid: EditableGrid,
  fit: GridFit,
  atMs: number,
  programBeats: number[],
  rekordboxGrid: boolean,
  programGrid: EditableGrid | null,
  engine?: GridEngine,
): EditableGrid {
  return autoFitGrid(grid, fit, atMs, programBeats, rekordboxGrid, programGrid, {
    watched: true,
    engine,
  })
}

export async function adjustGrid(input: {
  draft: CueDraft & { grid: EditableGrid }
  ctx: DraftContext
  beats: number[]
  // The beats the program holds, when the draft's grid is still that one.
  stored?: number[]
  fitOf: () => Promise<GridFit | null>
  kicks: number[]
  durationMs: number
  toleranceMs: number
  zones: boolean
  wholeMs?: boolean
  checkOf: (beats: number[], kicks?: number[], asWritten?: boolean) => Promise<GridCheck | null>
  engine?: GridEngine
  // Keep on a track left to the DJ the grid Cuadrar would lay there, bars being the program's
  // grid and on its fingerprint, for a review to draw it without measuring again.
  propose?: { bars: EditableGrid | null; on: string }
}): Promise<GridAdjustResult> {
  const { draft, beats, fitOf, kicks, zones, engine, propose, ...rest } = input
  let heard = null as GridFit | null
  const result = await judgeAuto({
    ...rest,
    draft,
    was: beats,
    fitted: async () => {
      const fit = await fitOf()
      // A fit an older detector left is no fit to save on with nobody looking.
      if (!fit || fit.stale) return null
      heard = fit
      return {
        grid: autoFitGrid(draft.grid, fit, 0, kicks, zones, null, { engine }),
        heardBpm: fit.bpm,
      }
    },
  })
  // Kept only where Cuadrar's own judgement takes it, so accepting it saves nothing the editor
  // would not have saved.
  const asideFor = async (reason: GridReview): Promise<GridAdjustResult> => {
    if (!propose || heard === null) return { kind: 'review', reason }
    const heardBpm = heard.bpm
    const grid = editorFitOf(draft.grid, heard, 0, kicks, zones, propose.bars, engine)
    const verdict = await judgeAuto({
      ...rest,
      draft,
      was: beats,
      fitted: async () => ({ grid, heardBpm }),
    })
    return verdict.kind === 'adjusted'
      ? { kind: 'review', reason, proposed: { grid, heardBpm, on: propose.on } }
      : { kind: 'review', reason }
  }
  // The batch leaves the split for the DJ to see in the editor.
  if (result.kind === 'adjusted' && splitsOneTempo(draft.grid, result.draft.grid))
    return asideFor({ kind: 'split' })
  // A grid the batch leaves as it is because only Cuadrar, in front of the DJ, may lay it: told
  // as no better it would read false over the very button that squares it.
  if (
    result.kind === 'review' &&
    result.reason.kind === 'noBetter' &&
    heard !== null &&
    readsOnOwnLines(editorFitOf(draft.grid, heard, 0, kicks, zones, null, engine))
  )
    return asideFor({ kind: 'editor', beforeMs: result.reason.beforeMs })
  return result
}

const hearsOtherTempo = (heardBpm: number, programBpm: number) =>
  Math.abs(heardBpm - programBpm) / programBpm >= SAME_TEMPO_RATIO

// Auto hands back the grid it was given when the tempo heard has nothing to do with it. That
// needs no reading of the grid, so Accept tells it without waiting for one.
export function leftForTempo(
  was: EditableGrid,
  fitted: EditableGrid,
  heardBpm: number,
): GridAdjustResult | null {
  if (fitted !== was || !hearsOtherTempo(heardBpm, was.bpm)) return null
  return { kind: 'review', reason: { kind: 'tempo', heardBpm, programBpm: was.bpm } }
}

// The one judgement of Auto, for the batch and for the editor's button, which lays its fit
// its own way: a grid that reads on the kicks is never touched, and a fit is handed back to
// be applied only when it is safe to save with nobody looking at it.
export async function judgeAuto(input: {
  draft: CueDraft & { grid: EditableGrid }
  ctx: DraftContext
  was: number[]
  stored?: number[]
  fitted: () => Promise<{ grid: EditableGrid; heardBpm: number } | null>
  durationMs: number
  toleranceMs: number
  wholeMs?: boolean
  checkOf: (beats: number[], kicks?: number[], asWritten?: boolean) => Promise<GridCheck | null>
}): Promise<GridAdjustResult> {
  const { draft, ctx, was, stored, fitted, durationMs, toleranceMs, wholeMs, checkOf } = input
  // A draft's grid read on its own lines is read so here too: on the program's lines it would sit
  // half a beat off however well it sits on the beat.
  const before = await (readsOnOwnLines(draft.grid) ? checkOf(was, was) : checkOf(was))
  if (before === null) return { kind: 'unmeasured' }
  if (!needsGridFix(before, toleranceMs)) return { kind: 'fine' }
  // Asked only now: the reading above heard the track and kept the fit of that same decode, so
  // a track that needs nothing is never decoded for its fit.
  const fit = await fitted()
  if (!fit) return { kind: 'unmeasured' }
  const { grid, heardBpm } = fit
  // Told by the fit that laid the grid, and not worked out again here.
  const ownLines = readsOnOwnLines(grid)
  const left = leftForTempo(draft.grid, grid, heardBpm)
  if (left) return left
  const otherTempo = hearsOtherTempo(heardBpm, draft.grid.bpm)
  // The audit settles each half of the beat on the lines it is given, the program's by default,
  // and a fit laid across them then reads half a beat off however well it sits. Read against the
  // fit's own lines, the grid before shows how far off it really was.
  const judgedBefore = ownLines
    ? await checkOf(
        was,
        gridBeats(grid, durationMs).map((b) => b.ms),
      )
    : before
  if (judgedBefore === null) return { kind: 'unmeasured' }
  return judgeFitted({
    draft,
    ctx,
    was,
    stored,
    grid,
    before: judgedBefore,
    ownLines,
    otherTempo,
    heardBpm,
    durationMs,
    toleranceMs,
    wholeMs,
    checkOf,
  })
}

// Whether a fitted grid is safe to save with nobody looking at it: no cue leaves its beat, and
// the grid reads on the kicks and closer to them than the one it replaces.
export async function judgeFitted(input: {
  draft: CueDraft & { grid: EditableGrid }
  ctx: DraftContext
  was: number[]
  stored?: number[]
  grid: EditableGrid
  before: GridCheck
  // The grid reads on its own lines, not on the program's (readsOnOwnLines).
  ownLines?: boolean
  otherTempo: boolean
  heardBpm: number
  durationMs: number
  toleranceMs: number
  // The program keeps each beat as a whole millisecond, rounded as Surco writes them for rekordbox.
  wholeMs?: boolean
  checkOf: (beats: number[], kicks?: number[], asWritten?: boolean) => Promise<GridCheck | null>
}): Promise<Fitted> {
  const {
    draft,
    ctx,
    was,
    stored,
    grid,
    before,
    ownLines,
    otherTempo,
    heardBpm,
    durationMs,
    toleranceMs,
    wholeMs,
    checkOf,
  } = input
  const programBpm = draft.grid.bpm
  const beats = gridBeats(grid, durationMs).map((b) => b.ms)
  const next = reduceDraft(draft, { type: 'fit-grid', grid, beats }, ctx)
  const from = new Map(draft.cues.map((c) => [c.key, c.ms]))
  // A cue carried before the start of the track has no beat left to sit on: its first line fell
  // before 0:00, and rekordbox refuses the save of a cue there. Told as a cue that would move,
  // never handed out as an adjustment whose save then fails.
  const jumps = next.cues
    .map((c) => {
      const ms = from.get(c.key) ?? c.ms
      return { ms: c.ms - ms, half: halfBeatAt(was, ms), gone: c.ms < 0 && c.ms !== ms }
    })
    .filter((j) => j.gone || !(Math.abs(j.ms) <= j.half))
  if (jumps.length > 0) {
    if (otherTempo) return { kind: 'review', reason: { kind: 'tempo', heardBpm, programBpm } }
    const worst = jumps.reduce((a, b) => (Math.abs(b.ms) > Math.abs(a.ms) ? b : a))
    return { kind: 'review', reason: { kind: 'cueJump', ms: worst.ms } }
  }
  const beforeMs = worstMsOf(before)
  // A fit that is the grid it was given writes no grid, and the program goes on holding the
  // beats that read off. No reading can change that, and the beats the editor hands over may
  // carry a cut first beat the program's lack, which could read better than what is held.
  if (sameGrid(grid, draft.grid))
    return { kind: 'review', reason: { kind: 'noBetter', beforeMs, afterMs: beforeMs } }
  // How far off a fitted grid reads, or why it is set aside when that is no adjustment. Closer
  // on the whole is no adjustment where it puts off the kicks a stretch that was on them.
  const closerMs = (after: GridCheck | null) => {
    const afterMs = worstMsOf(after)
    return after === null ||
      afterMs === null ||
      needsGridFix(after, toleranceMs) ||
      (beforeMs !== null && afterMs >= beforeMs) ||
      putsOffWhatWasOn(before, after, toleranceMs)
      ? { kind: 'review' as const, reason: { kind: 'noBetter' as const, beforeMs, afterMs } }
      : afterMs
  }
  // A fit is heard as Surco would write it: rekordbox's stored grid is heard with the fractions of
  // PQT2, which a save sets to zero, so a fit on the stored milliseconds must not borrow them.
  const fitted = closerMs(await checkOf(beats, ownLines ? beats : undefined, true))
  if (typeof fitted !== 'number') return fitted
  // «I Believe In Dreams» read as off tempo on the stored beats and on the kicks on the fit,
  // which was those beats with their decimals. Saved, nothing changed, and told as adjusted
  // the track was adjusted again on every run. Nothing to save leaves the DJ with the beats
  // the program holds, the very grid that read off before: Auto cannot make it better.
  if (stored && storesTheSame(stored, beats))
    return { kind: 'review', reason: { kind: 'noBetter', beforeMs, afterMs: beforeMs } }
  // A grid read 5 ms off the kicks on its beats with their decimals and 11 on the same beats
  // rounded to the millisecond, so what is judged is what the save leaves in the program, read
  // as Surco reads it once saved: on its own beats.
  const kept = wholeMs ? beats.map(storedMs) : beats
  const left = closerMs(await checkOf(kept, kept, true))
  if (typeof left !== 'number') return left
  return {
    kind: 'adjusted',
    draft: next,
    beforeMs: beforeMs === null ? null : Math.round(beforeMs),
    afterMs: Math.round(left),
  }
}
