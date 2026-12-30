import { describe, expect, it } from 'vitest'
import { type CueDraft, type DraftContext, startDraft } from '../../../shared/cueDraft'
import { MY_FLOW } from '../../../shared/cueFlows'
import { HOT_KINDS } from '../../../shared/cueRules'
import { checkOfAudit, type GridCheck } from '../../../shared/gridAudit'
import {
  autoFitGrid,
  type EditableGrid,
  type GridFit,
  gridBeats,
  readsOnOwnLines,
} from '../../../shared/gridEdit'
import type { GridEngine } from '../../../shared/gridEngine/engine'
import { fixtureGridEngine } from '../../../shared/gridEngine/fixture'
import type { GridProposal } from '../../../shared/gridReview'
import { adjustGrid, editorFitOf, judgeAuto, judgeFitted } from './gridAdjust'

const BPM = 145
const DURATION_MS = 300000
const TOLERANCE_MS = 10
// Measured on adjustGrid before it could keep a proposal.
const SPLIT_READS_TODAY = 3

const beatsOf = (bpm: number, from: number) =>
  Array.from(
    { length: Math.floor(DURATION_MS / (60000 / bpm)) },
    (_, i) => from + (i * 60000) / bpm,
  )

type GriddedDraft = CueDraft & { grid: EditableGrid }

const draftOn = (
  grid: EditableGrid,
  beatIndexes: number[],
  locked: string[] = [],
): GriddedDraft => {
  const beats = gridBeats(grid, DURATION_MS).map((b) => b.ms)
  const draft = startDraft(
    beatIndexes.map((i, n) => ({ id: `c${n}`, ms: beats[i], kind: HOT_KINDS[n], color: null })),
    MY_FLOW.id,
    locked,
    grid,
  )
  return { ...draft, grid }
}

const ctxOf = (draft: GriddedDraft): DraftContext => {
  const beats = gridBeats(draft.grid, DURATION_MS).map((b) => b.ms)
  return { beats, snapTo: beats, strong: [], phrases: [], flows: [MY_FLOW] }
}

const heardOn = (fit: GridFit, kicks: number[]) => async (beats: number[]) => {
  const period = 60000 / fit.bpm
  const windows = beats
    .filter((_, i) => i % 8 === 0)
    .map((ms) => {
      const near = (fit.phases ?? []).reduce<{ ms: number; firstMs: number } | null>(
        (a, p) => (a && Math.abs(a.ms - ms) <= Math.abs(p.ms - ms) ? a : p),
        null,
      )
      const first = near?.firstMs ?? fit.firstMs
      const hit = first + Math.round((ms - first) / period) * period
      return { ms, offsetMs: hit - ms }
    })
  return checkOfAudit(
    { windows, total: windows.length, periodMs: period, heardPerMinute: 30 },
    kicks,
  )
}

const adjust = (
  draft: GriddedDraft,
  fit: GridFit,
  kicks: number[],
  zones: boolean,
  beats: number[] = ctxOf(draft).beats,
  more: Partial<Parameters<typeof adjustGrid>[0]> = {},
) =>
  adjustGrid({
    draft,
    ctx: ctxOf(draft),
    beats,
    fitOf: async () => fit,
    kicks,
    durationMs: DURATION_MS,
    toleranceMs: TOLERANCE_MS,
    zones,
    checkOf: heardOn(fit, kicks),
    ...more,
  })

const PROPOSE = { bars: null, on: 'fp1' }

const msByKey = (draft: CueDraft) => new Map(draft.cues.map((c) => [c.key, c.ms]))

describe('judgeFitted', () => {
  // To review shows them as «38 → 3 ms»: the figure is what tells a DJ which grids to hear first.
  it('hands back how far off the beats the grid was and is now, in whole milliseconds', async () => {
    const draft = draftOn({ bpm: BPM, anchorMs: 38 }, [32, 160])
    const result = await judgeFitted({
      draft,
      ctx: ctxOf(draft),
      was: ctxOf(draft).beats,
      grid: { bpm: BPM, anchorMs: 0 },
      before: { kind: 'measured', medianMs: -37.6, sustainedMs: 12.2 },
      otherTempo: false,
      heardBpm: BPM,
      durationMs: DURATION_MS,
      toleranceMs: TOLERANCE_MS,
      checkOf: async () => ({ kind: 'measured', medianMs: 1.1, sustainedMs: -3.4 }),
    })
    expect(result).toMatchObject({ kind: 'adjusted', beforeMs: 38, afterMs: 3 })
  })

  // A figure nobody measured cannot be told as a number: an Infinity there is refused by the
  // store, and the grid Surco saved would have no entry in To review and no way back.
  it('hands back no figure for a grid whose tempo was what was off, so its entry can be stored', async () => {
    const draft = draftOn({ bpm: BPM, anchorMs: 38 }, [32, 160])
    const result = await judgeFitted({
      draft,
      ctx: ctxOf(draft),
      was: ctxOf(draft).beats,
      grid: { bpm: BPM, anchorMs: 0 },
      before: { kind: 'tempo' },
      otherTempo: false,
      heardBpm: BPM,
      durationMs: DURATION_MS,
      toleranceMs: TOLERANCE_MS,
      checkOf: async () => ({ kind: 'measured', medianMs: 1.1, sustainedMs: -3.4 }),
    })
    expect(result).toMatchObject({ kind: 'adjusted', beforeMs: null, afterMs: 3 })
  })

  // rekordbox keeps a beat as the whole millisecond below it. «I Believe In Dreams» read as off tempo on
  // them and on the kicks on the fit, which was those same beats with their decimals. Saved,
  // the file did not change, and every run told the DJ it had adjusted and saved the grid.
  const storedOf = (anchorMs: number) =>
    gridBeats({ bpm: BPM, anchorMs }, DURATION_MS).map((b) => Math.round(b.ms))

  // The fit would write the very beats the program holds, so what the DJ is left with is the
  // grid that read off before. Nothing to save is no adjustment: the batch, the filter and the
  // editor all say Auto cannot make it better, and how far off it still reads.
  it('sets aside a fit whose beats fall on the very milliseconds the program stores', async () => {
    const draft = draftOn({ bpm: BPM, anchorMs: 15 }, [32, 160])
    const result = await judgeFitted({
      draft,
      ctx: ctxOf(draft),
      was: ctxOf(draft).beats,
      stored: storedOf(15.2),
      grid: { bpm: BPM, anchorMs: 15.2 },
      before: { kind: 'measured', medianMs: 9, sustainedMs: 14 },
      otherTempo: false,
      heardBpm: BPM,
      durationMs: DURATION_MS,
      toleranceMs: TOLERANCE_MS,
      checkOf: async () => ({ kind: 'measured', medianMs: 1.1, sustainedMs: -0.4 }),
    })
    expect(result).toEqual({
      kind: 'review',
      reason: { kind: 'noBetter', beforeMs: 14, afterMs: 14 },
    })
  })

  // Under a millisecond apart and still another file: some beat is stored a millisecond on.
  it('adjusts a grid when a single beat would be stored a millisecond away', async () => {
    const draft = draftOn({ bpm: BPM, anchorMs: 15 }, [32, 160])
    const result = await judgeFitted({
      draft,
      ctx: ctxOf(draft),
      was: ctxOf(draft).beats,
      stored: storedOf(15.2),
      grid: { bpm: BPM, anchorMs: 15.6 },
      before: { kind: 'tempo' },
      otherTempo: false,
      heardBpm: BPM,
      durationMs: DURATION_MS,
      toleranceMs: TOLERANCE_MS,
      checkOf: async () => ({ kind: 'measured', medianMs: 1.1, sustainedMs: -0.4 }),
    })
    expect(result).toMatchObject({ kind: 'adjusted', beforeMs: null, afterMs: 1 })
  })

  // Beats that stay put do not make a grid good: one still off them goes to the DJ.
  it('sets aside a grid the fit leaves as stored and still off the beats', async () => {
    const draft = draftOn({ bpm: BPM, anchorMs: 15 }, [32, 160])
    const result = await judgeFitted({
      draft,
      ctx: ctxOf(draft),
      was: ctxOf(draft).beats,
      stored: storedOf(15.2),
      grid: { bpm: BPM, anchorMs: 15.2 },
      before: { kind: 'tempo' },
      otherTempo: false,
      heardBpm: BPM,
      durationMs: DURATION_MS,
      toleranceMs: TOLERANCE_MS,
      checkOf: async () => ({ kind: 'measured', medianMs: 25, sustainedMs: 0 }),
    })
    expect(result).toMatchObject({ kind: 'review', reason: { kind: 'noBetter' } })
  })

  // Traktor keeps the decimals, so there every fit is a grid of its own.
  it('adjusts a grid stored with decimals, where no fit is written as it was', async () => {
    const draft = draftOn({ bpm: BPM, anchorMs: 15 }, [32, 160])
    const result = await judgeFitted({
      draft,
      ctx: ctxOf(draft),
      was: ctxOf(draft).beats,
      stored: gridBeats({ bpm: BPM, anchorMs: 15.2 }, DURATION_MS).map((b) => b.ms + 0.05),
      grid: { bpm: BPM, anchorMs: 15.2 },
      before: { kind: 'tempo' },
      otherTempo: false,
      heardBpm: BPM,
      durationMs: DURATION_MS,
      toleranceMs: TOLERANCE_MS,
      checkOf: async () => ({ kind: 'measured', medianMs: 1.1, sustainedMs: -0.4 }),
    })
    expect(result).toMatchObject({ kind: 'adjusted' })
  })

  // A grid that covers only part of the track is not the one the fit lays to its end.
  it('adjusts a grid stored for fewer beats than the fit lays', async () => {
    const draft = draftOn({ bpm: BPM, anchorMs: 15 }, [32, 160])
    const result = await judgeFitted({
      draft,
      ctx: ctxOf(draft),
      was: ctxOf(draft).beats,
      stored: storedOf(15.2).slice(0, -10),
      grid: { bpm: BPM, anchorMs: 15.2 },
      before: { kind: 'tempo' },
      otherTempo: false,
      heardBpm: BPM,
      durationMs: DURATION_MS,
      toleranceMs: TOLERANCE_MS,
      checkOf: async () => ({ kind: 'measured', medianMs: 1.1, sustainedMs: -0.4 }),
    })
    expect(result).toMatchObject({ kind: 'adjusted' })
  })

  // In the editor the draft may hold a grid the DJ moved: nothing stored to compare with.
  it('adjusts when it is not told what the program stores', async () => {
    const draft = draftOn({ bpm: BPM, anchorMs: 15 }, [32, 160])
    const result = await judgeFitted({
      draft,
      ctx: ctxOf(draft),
      was: ctxOf(draft).beats,
      grid: { bpm: BPM, anchorMs: 15.2 },
      before: { kind: 'tempo' },
      otherTempo: false,
      heardBpm: BPM,
      durationMs: DURATION_MS,
      toleranceMs: TOLERANCE_MS,
      checkOf: async () => ({ kind: 'measured', medianMs: 1.1, sustainedMs: -0.4 }),
    })
    expect(result).toMatchObject({ kind: 'adjusted' })
  })

  // rekordbox writes each beat rounded to the millisecond. A track read 11 ms off on its
  // stored beats and 5 ms off on the fit with its decimals, yet the fit's beats rounded as the
  // save writes them read 11 again: saved, the grid stayed off and the DJ was told adjusted.
  const OFF = { kind: 'measured', medianMs: -1.1, sustainedMs: 11.4 } as const
  const ON = { kind: 'measured', medianMs: -1.1, sustainedMs: -5.3 } as const

  it('sets aside a fit whose beats, rounded as rekordbox stores them, read no better', async () => {
    const draft = draftOn({ bpm: BPM, anchorMs: 15 }, [32, 160])
    const result = await judgeFitted({
      draft,
      ctx: ctxOf(draft),
      was: ctxOf(draft).beats.map(Math.floor),
      grid: { bpm: BPM, anchorMs: 15.3 },
      before: OFF,
      otherTempo: false,
      heardBpm: BPM,
      durationMs: DURATION_MS,
      toleranceMs: TOLERANCE_MS,
      wholeMs: true,
      checkOf: async (beats) => (beats.every(Number.isInteger) ? OFF : ON),
    })
    expect(result).toEqual({
      kind: 'review',
      reason: { kind: 'noBetter', beforeMs: 11.4, afterMs: 11.4 },
    })
  })

  // Auto handed back the very grid the editor held. Its line read on the kicks and the beats
  // rekordbox stores, the millisecond below it, read off: saving it writes no grid at all, so
  // only the cues were written again and the DJ was told the grid was adjusted and saved.
  it('sets aside a fit that is the grid it was given, since saving it moves no stored beat', async () => {
    const draft = draftOn({ bpm: BPM, anchorMs: 15.3 }, [32, 160])
    const stored = ctxOf(draft).beats.map(Math.floor)
    const result = await judgeFitted({
      draft,
      ctx: ctxOf(draft),
      was: stored,
      grid: draft.grid,
      before: OFF,
      otherTempo: false,
      heardBpm: BPM,
      durationMs: DURATION_MS,
      toleranceMs: TOLERANCE_MS,
      wholeMs: true,
      checkOf: async (beats) => (beats.every((b, i) => b === stored[i]) ? OFF : ON),
    })
    expect(result).toEqual({
      kind: 'review',
      reason: { kind: 'noBetter', beforeMs: 11.4, afterMs: 11.4 },
    })
  })

  // A fit that is the grid it was given writes nothing, whatever a reading says: the beats the
  // editor hands over may carry a cut first beat the program's do not, and read better there.
  it('sets aside a fit that is the grid it was given without reading it again', async () => {
    const draft = draftOn({ bpm: BPM, anchorMs: 15.3 }, [32, 160])
    let asked = 0
    const result = await judgeFitted({
      draft,
      ctx: ctxOf(draft),
      was: ctxOf(draft).beats,
      grid: draft.grid,
      before: OFF,
      otherTempo: false,
      heardBpm: BPM,
      durationMs: DURATION_MS,
      toleranceMs: TOLERANCE_MS,
      checkOf: async () => {
        asked++
        return ON
      },
    })
    expect(result).toEqual({
      kind: 'review',
      reason: { kind: 'noBetter', beforeMs: 11.4, afterMs: 11.4 },
    })
    expect(asked).toBe(0)
  })

  // Once saved, the editor and the list read the grid on the beats the program then holds, not
  // on the ones it replaced: that reading is the one that tells whether the save helped.
  it('reads the fit as stored on its own beats, as Surco reads it once saved', async () => {
    const draft = draftOn({ bpm: BPM, anchorMs: 15 }, [32, 160])
    const result = await judgeFitted({
      draft,
      ctx: ctxOf(draft),
      was: ctxOf(draft).beats.map(Math.floor),
      grid: { bpm: BPM, anchorMs: 15.3 },
      before: OFF,
      otherTempo: false,
      heardBpm: BPM,
      durationMs: DURATION_MS,
      toleranceMs: TOLERANCE_MS,
      wholeMs: true,
      checkOf: async (beats, kicks) =>
        !beats.every(Number.isInteger) || kicks === beats ? ON : OFF,
    })
    expect(result).toMatchObject({ kind: 'adjusted', afterMs: 5 })
  })

  // rekordbox's stored grid is heard with the fractions of PQT2, and a save writes them as zero: a
  // fit is read as it will be written, or one that rounds to the stored milliseconds would be
  // judged on fractions the save throws away.
  it('reads a fit as Surco would write it, and the grid it replaces as the program holds it', async () => {
    const draft = draftOn({ bpm: BPM, anchorMs: 15 }, [32, 160])
    const asked: { beats: number[]; asWritten: boolean | undefined }[] = []
    await judgeAuto({
      draft,
      ctx: ctxOf(draft),
      was: ctxOf(draft).beats.map(Math.floor),
      fitted: async () => ({ grid: { bpm: BPM, anchorMs: 15.3 }, heardBpm: BPM }),
      durationMs: DURATION_MS,
      toleranceMs: TOLERANCE_MS,
      wholeMs: true,
      checkOf: async (beats, _kicks, asWritten) => {
        asked.push({ beats, asWritten })
        return asked.length === 1 ? OFF : ON
      },
    })
    expect(asked.map((a) => a.asWritten ?? false)).toEqual([false, true, true])
  })

  // Traktor and Engine keep the decimals, and the list still reads a saved grid on the beats
  // it then holds, not on the old grid's: a fit that reads on the kicks only measured on the
  // beats it replaces would be saved and go on reading off.
  it('reads the fit on its own beats in a program that keeps the decimals too', async () => {
    const draft = draftOn({ bpm: BPM, anchorMs: 15 }, [32, 160])
    const result = await judgeFitted({
      draft,
      ctx: ctxOf(draft),
      was: ctxOf(draft).beats,
      grid: { bpm: BPM, anchorMs: 15.3 },
      before: OFF,
      otherTempo: false,
      heardBpm: BPM,
      durationMs: DURATION_MS,
      toleranceMs: TOLERANCE_MS,
      wholeMs: false,
      checkOf: async (beats, kicks) => (kicks === beats ? OFF : ON),
    })
    expect(result).toMatchObject({ kind: 'review', reason: { kind: 'noBetter' } })
  })

  it('hands back no figure for a fitted grid that could not be measured', async () => {
    const draft = draftOn({ bpm: BPM, anchorMs: 38 }, [32, 160])
    const result = await judgeFitted({
      draft,
      ctx: ctxOf(draft),
      was: ctxOf(draft).beats,
      grid: { bpm: BPM, anchorMs: 0 },
      before: { kind: 'measured', medianMs: -37.6, sustainedMs: 12.2 },
      otherTempo: false,
      heardBpm: BPM,
      durationMs: DURATION_MS,
      toleranceMs: TOLERANCE_MS,
      checkOf: async () => null,
    })
    expect(result).toEqual({
      kind: 'review',
      reason: { kind: 'noBetter', beforeMs: 37.6, afterMs: null },
    })
  })
})

describe('judgeFitted on a stretch that read on the kicks', () => {
  const WINDOW_MS = (8 * 60000) / BPM
  const STEP_MS = 27000
  // One reading every eight beats, as the audit takes them, each offset by what offsetAt says.
  const heardAs = (
    offsetAt: (ms: number) => number,
    medianMs: number,
    sustainedMs: number,
  ): Extract<GridCheck, { kind: 'measured' }> => ({
    kind: 'measured',
    medianMs,
    sustainedMs,
    heard: {
      periodMs: 60000 / BPM,
      windows: Array.from({ length: Math.floor(DURATION_MS / WINDOW_MS) }, (_, i) => {
        const ms = (i + 1) * WINDOW_MS
        return { ms, offsetMs: offsetAt(ms) }
      }),
    },
  })
  const without = (check: ReturnType<typeof heardAs>, nth: number) => ({
    ...check,
    heard: check.heard && {
      ...check.heard,
      windows: check.heard.windows.filter((_, i) => i !== nth - 1),
    },
  })
  // The recording jumps 60 ms late 27 s in: the program's grid is on the kicks before it.
  const STEPPED = heardAs((ms) => (ms < STEP_MS ? 0 : 60), 60, 60)

  const judgeOn = (before: GridCheck, after: GridCheck) => {
    const draft = draftOn({ bpm: BPM, anchorMs: 0 }, [32, 160])
    return judgeFitted({
      draft,
      ctx: ctxOf(draft),
      was: ctxOf(draft).beats,
      grid: { bpm: BPM, anchorMs: 59 },
      before,
      otherTempo: false,
      heardBpm: BPM,
      durationMs: DURATION_MS,
      toleranceMs: TOLERANCE_MS,
      checkOf: async () => after,
    })
  }

  // The fit lines up with the music after the jump and reads on the kicks over most of the
  // track, so it reads closer than the grid it replaces. Saved, the 27 s a DJ mixes in on,
  // right before, would sit 59 ms off: a grid Auto made worse where it was good.
  it('sets aside a fit that puts off the kicks a stretch the grid it replaces had on them', async () => {
    const result = await judgeOn(
      STEPPED,
      heardAs((ms) => (ms < STEP_MS ? -59 : 1), 1, 1),
    )
    expect(result).toEqual({
      kind: 'review',
      reason: { kind: 'noBetter', beforeMs: 60, afterMs: 1 },
    })
  })

  it('adjusts a fit that reads on the kicks over the whole track', async () => {
    const result = await judgeOn(
      STEPPED,
      heardAs(() => 1, 1, 1),
    )
    expect(result).toMatchObject({ kind: 'adjusted', beforeMs: 60, afterMs: 1 })
  })

  // That stretch was already off: the fit leaves it off, but less, and puts nothing off that
  // was on. Auto adjusts it as it did.
  it('adjusts a fit that leaves a stretch off that already read off before', async () => {
    const before = heardAs((ms) => (ms < STEP_MS ? 40 : 60), 60, 60)
    const result = await judgeOn(
      before,
      heardAs((ms) => (ms < STEP_MS ? 20 : 1), 1, 1),
    )
    expect(result).toMatchObject({ kind: 'adjusted', beforeMs: 60, afterMs: 1 })
  })

  // Under four readings in a row is another instrument taking over for a while, which the
  // sustained reading drops too.
  it('adjusts a fit that puts off fewer readings in a row than a sustained reading takes', async () => {
    const short = 3 * WINDOW_MS + WINDOW_MS / 2
    const result = await judgeOn(
      STEPPED,
      heardAs((ms) => (ms < short ? -20 : 1), 1, 1),
    )
    expect(result).toMatchObject({ kind: 'adjusted', beforeMs: 60, afterMs: 1 })
  })

  // Nothing was heard on the old grid over the intro, so nobody knows it was on there: the
  // reading on the kicks just after it speaks for itself alone.
  it('adjusts a fit that puts off a stretch where the grid it replaces was not heard', async () => {
    const stepped = heardAs((ms) => (ms < 40000 ? 0 : 60), 60, 60)
    const before = {
      ...stepped,
      heard: stepped.heard && {
        ...stepped.heard,
        windows: stepped.heard.windows.filter((w) => w.ms > STEP_MS),
      },
    }
    const result = await judgeOn(
      before,
      heardAs((ms) => (ms < STEP_MS ? -59 : 1), 1, 1),
    )
    expect(result).toMatchObject({ kind: 'adjusted', beforeMs: 60, afterMs: 1 })
  })

  // Seven readings on the kicks, then 40 ms off: past the tolerance and short of another beat.
  const SEVEN_MS = 7.5 * WINDOW_MS
  const sevenOff = (offMs: number) => heardAs((ms) => (ms < SEVEN_MS ? offMs : 1), 1, 1)
  const SEVEN_ON = heardAs((ms) => (ms < SEVEN_MS ? 0 : 60), 60, 60)

  // A reading the old grid missed in the middle of the stretch says nothing about it: the
  // stretch around it was on, and the fit puts all of it off.
  it('sets aside a fit that puts off a stretch the old grid has one reading missing in', async () => {
    const result = await judgeOn(without(SEVEN_ON, 4), sevenOff(-40))
    expect(result).toMatchObject({ kind: 'review', reason: { kind: 'noBetter' } })
  })

  it('sets aside a fit that puts off a stretch it has one reading missing in', async () => {
    const result = await judgeOn(SEVEN_ON, without(sevenOff(-40), 4))
    expect(result).toMatchObject({ kind: 'review', reason: { kind: 'noBetter' } })
  })

  // Where the old grid has no reading the fit's own reading still counts when it is on the
  // kicks: off on either side of it is two stretches of two, never four off in a row.
  it('adjusts a fit on the kicks where the old grid has no reading, between two readings off', async () => {
    const fiveMs = 5.5 * WINDOW_MS
    const third = (ms: number) => ms > 2.5 * WINDOW_MS && ms < 3.5 * WINDOW_MS
    const before = without(
      heardAs((ms) => (ms < fiveMs ? 0 : 60), 60, 60),
      3,
    )
    const after = heardAs((ms) => (third(ms) ? 0 : ms < fiveMs ? 15 : 1), 1, 1)
    const result = await judgeOn(before, after)
    expect(result).toMatchObject({ kind: 'adjusted', beforeMs: 60, afterMs: 1 })
  })

  // Three readings are a short intro, but 100 ms is past an eighth of a beat, where the kick
  // reads as another beat's: a DJ mixing in there hears the grid plainly wrong. The old grid
  // read on the kicks for 21 readings, and the fit puts the first three of them off.
  const THREE_MS = 3.5 * WINDOW_MS
  const ON_RUN_MS = 21.5 * WINDOW_MS
  const threeOn = heardAs((ms) => (ms < ON_RUN_MS ? 0 : 60), 60, 60)
  const threeOff = (offMs: number) =>
    heardAs((ms) => (ms < THREE_MS ? offMs : ms < ON_RUN_MS ? 0 : 1), 1, 1)

  it('sets aside a fit that puts three readings that were on past an eighth of a beat', async () => {
    const result = await judgeOn(threeOn, threeOff(100))
    expect(result).toMatchObject({ kind: 'review', reason: { kind: 'noBetter' } })
  })

  // The program's grid sits 102 ms late on the kicks, and over a short passage a stab lying on
  // its line is the steepest rise, so those readings read on it. The fit lays the grid on the
  // kicks and the stab reads 100 ms off it: the grid was never on the kicks there.
  const stabbed = (readings: number) => {
    const stab = (ms: number) => ms > 40 * WINDOW_MS && ms < (40 + readings + 0.5) * WINDOW_MS
    return {
      before: heardAs((ms) => (stab(ms) ? 0 : 102), 102, 102),
      after: heardAs((ms) => (stab(ms) ? -100 : 0), 0, 0),
    }
  }

  it('adjusts a fit that puts off a passage of three readings the old grid read on', async () => {
    const { before, after } = stabbed(3)
    const result = await judgeOn(before, after)
    expect(result).toMatchObject({ kind: 'adjusted', beforeMs: 102, afterMs: 0 })
  })

  // Four readings on in a row are what the sustained reading takes as the grid on the kicks, so
  // such a passage is taken for a stretch that was on, whatever sits on the line there. The
  // fix it blocks goes to To review and the track is left as it was: never worse.
  it('sets aside a fit that puts off a passage of four readings the old grid read on', async () => {
    const { before, after } = stabbed(4)
    const result = await judgeOn(before, after)
    expect(result).toMatchObject({ kind: 'review', reason: { kind: 'noBetter' } })
  })

  // Two readings on, a minute the old grid was not heard, then three more: two passages, neither
  // as long as a sustained reading, not one run of five.
  it('adjusts a fit that puts off three readings on that a minute unheard keeps from two more', async () => {
    const passage = (ms: number) =>
      ms < 2.5 * WINDOW_MS || (ms > GAP_TO_MS && ms < GAP_TO_MS + 3 * WINDOW_MS)
    const heardBefore = heardAs((ms) => (passage(ms) ? 0 : 60), 60, 60)
    const before = unheardBetween(heardBefore, 2.5 * WINDOW_MS, GAP_TO_MS)
    const after = heardAs((ms) => (ms > GAP_TO_MS && passage(ms) ? 100 : 0), 0, 0)
    const result = await judgeOn(before, after)
    expect(result).toMatchObject({ kind: 'adjusted', beforeMs: 60, afterMs: 0 })
  })

  it('sets aside a fit that puts off seven readings that were on before 23 that were off', async () => {
    const sevenOnly = (offsetAt: (ms: number) => number, median: number) => {
      const check = heardAs(offsetAt, median, median)
      return {
        ...check,
        heard: check.heard && { ...check.heard, windows: check.heard.windows.slice(0, 30) },
      }
    }
    const result = await judgeOn(
      sevenOnly((ms) => (ms < SEVEN_MS ? 0 : 59), 59),
      sevenOnly((ms) => (ms < SEVEN_MS ? -59 : 0), 0),
    )
    expect(result).toMatchObject({ kind: 'review', reason: { kind: 'noBetter' } })
  })

  // A minute with no reading after, as where the kick test drops a drop's windows, keeps two
  // stretches apart: two readings off here and two there are no run of four.
  const unheardBetween = (check: ReturnType<typeof heardAs>, fromMs: number, toMs: number) => ({
    ...check,
    heard: check.heard && {
      ...check.heard,
      windows: check.heard.windows.filter((w) => w.ms < fromMs || w.ms > toMs),
    },
  })
  const GAP_FROM_MS = 2.5 * WINDOW_MS
  const GAP_TO_MS = GAP_FROM_MS + 60000
  const aroundGap = (ms: number) => ms < GAP_TO_MS + 2 * WINDOW_MS

  it('adjusts a fit that puts off two readings on each side of a minute with none', async () => {
    const before = heardAs((ms) => (aroundGap(ms) ? 0 : 60), 60, 60)
    const after = heardAs((ms) => (aroundGap(ms) ? 15 : 1), 1, 1)
    const result = await judgeOn(before, unheardBetween(after, GAP_FROM_MS, GAP_TO_MS))
    expect(result).toMatchObject({ kind: 'adjusted', beforeMs: 60, afterMs: 1 })
  })

  it('sets aside a fit that puts an intro of three readings 100 ms off before a minute with none', async () => {
    const before = heardAs((ms) => (ms < THREE_MS || aroundGap(ms) ? 0 : 60), 60, 60)
    const after = heardAs((ms) => (ms < THREE_MS ? 100 : aroundGap(ms) ? 15 : 1), 1, 1)
    const result = await judgeOn(before, unheardBetween(after, THREE_MS, GAP_TO_MS))
    expect(result).toMatchObject({ kind: 'review', reason: { kind: 'noBetter' } })
  })

  // The detector moves a reading by a few milliseconds from one grid to the next: a stretch on
  // the edge of the tolerance that crosses it by less than that is the same stretch.
  const FOUR_MS = 4.5 * WINDOW_MS
  const fourAt = (offMs: number, restMs: number, median: number) =>
    heardAs((ms) => (ms < FOUR_MS ? offMs : restMs), median, median)

  it('adjusts a fit that moves four readings on the edge of the tolerance just past it', async () => {
    const result = await judgeOn(fourAt(10.4, 60, 60), fourAt(10.6, 1, 1))
    expect(result).toMatchObject({ kind: 'adjusted', beforeMs: 60, afterMs: 1 })
  })

  it('sets aside a fit that puts four readings from 8 ms to 14 ms', async () => {
    const result = await judgeOn(fourAt(8, 60, 60), fourAt(14, 1, 1))
    expect(result).toMatchObject({ kind: 'review', reason: { kind: 'noBetter' } })
  })

  it('adjusts a fit that puts only two readings that were on past an eighth of a beat', async () => {
    const two = 2.5 * WINDOW_MS
    const result = await judgeOn(
      threeOn,
      heardAs((ms) => (ms < two ? 100 : 1), 1, 1),
    )
    expect(result).toMatchObject({ kind: 'adjusted', beforeMs: 60, afterMs: 1 })
  })

  it('adjusts a fit that puts three readings that were on off by less than an eighth of a beat', async () => {
    const result = await judgeOn(threeOn, threeOff(15))
    expect(result).toMatchObject({ kind: 'adjusted', beforeMs: 60, afterMs: 1 })
  })
})

describe('adjustGrid', () => {
  it('fixes a grid 102 ms late and carries its cues about 100 ms, like Alfonso Nicolás', async () => {
    const draft = draftOn({ bpm: BPM, anchorMs: 102 }, [32, 160, 400])
    const result = await adjust(draft, { bpm: BPM, firstMs: 0 }, beatsOf(BPM, 0), true)
    expect(result.kind).toBe('adjusted')
    if (result.kind !== 'adjusted') return
    const before = msByKey(draft)
    for (const cue of result.draft.cues)
      expect(cue.ms - (before.get(cue.key) as number)).toBeCloseTo(-102, 0)
  })

  // A 128 BPM grid moved 45 ms late by hand and saved: its first line sits at 43.4 ms, and the
  // line Auto puts back before it falls at -1.6 ms, before the track starts. rekordbox refuses a
  // cue before 0:00, and a track that starts on the kick should not be set aside for 1.6 ms: the
  // cue on that first beat is laid at 0:00 and the fit goes ahead.
  it.each([
    ['a hot cue', 1],
    ['a memory cue', 0],
  ])(
    'fixes a grid whose fit would carry %s on the first beat a hair before the start, laying it at 0:00',
    async (_cue, kind) => {
      const bpm = 128
      const grid = { bpm, anchorMs: 43.4 }
      const beats = gridBeats(grid, DURATION_MS).map((b) => b.ms)
      const draft: GriddedDraft = {
        ...startDraft([{ id: 'c0', ms: beats[0], kind, color: null }], MY_FLOW.id, [], grid),
        grid,
      }
      const result = await adjust(draft, { bpm, firstMs: -1.6 }, beats, true)
      expect(result.kind).toBe('adjusted')
      if (result.kind !== 'adjusted') return
      expect(result.draft.cues[0].ms).toBe(0)
    },
  )

  // 5.6 ms before the start is further off the kick than the strictest tolerance a DJ can pick,
  // so laying the cue at 0:00 would put it off its beat: the fit is set aside, as rekordbox
  // would refuse the cue where the fit carries it.
  it.each([
    ['a hot cue', 1],
    ['a memory cue', 0],
  ])(
    'sets aside a fit that would carry %s on the first beat further before the start than a hair',
    async (_cue, kind) => {
      const bpm = 128
      const grid = { bpm, anchorMs: 43.4 }
      const beats = gridBeats(grid, DURATION_MS).map((b) => b.ms)
      const draft: GriddedDraft = {
        ...startDraft([{ id: 'c0', ms: beats[0], kind, color: null }], MY_FLOW.id, [], grid),
        grid,
      }
      const result = await adjust(draft, { bpm, firstMs: -5.6 }, beats, true)
      expect(result.kind === 'review' && result.reason.kind).toBe('cueJump')
    },
  )

  it('fixes the grid of a track with a cue the program already holds before the start, leaving that cue', async () => {
    const bpm = 128
    const grid = { bpm, anchorMs: 43.4 }
    const beats = gridBeats(grid, DURATION_MS).map((b) => b.ms)
    const draft: GriddedDraft = {
      ...startDraft([{ id: 'c0', ms: -30, kind: 1, color: null }], MY_FLOW.id, [], grid),
      grid,
    }
    const result = await adjust(draft, { bpm, firstMs: -1.6 }, beats, true)
    expect(result.kind).toBe('adjusted')
    if (result.kind !== 'adjusted') return
    expect(result.draft.cues[0].ms).toBe(-30)
  })

  it('fixes a grid moved late by hand whose cues all stay inside the track', async () => {
    const bpm = 128
    const grid = { bpm, anchorMs: 43.4 }
    const beats = gridBeats(grid, DURATION_MS).map((b) => b.ms)
    const draft: GriddedDraft = {
      ...startDraft([{ id: 'c0', ms: beats[4], kind: 1, color: null }], MY_FLOW.id, [], grid),
      grid,
    }
    const result = await adjust(draft, { bpm, firstMs: -1.6 }, beats, true)
    expect(result.kind).toBe('adjusted')
    if (result.kind !== 'adjusted') return
    expect(result.draft.cues[0].ms).toBeCloseTo(beats[4] - 45, 0)
  })

  it('sets aside a track whose heard tempo disagrees with the program, like Club Robbers', async () => {
    const draft = draftOn(
      {
        bpm: BPM,
        anchorMs: 0,
        zones: [
          { fromMs: 100000, bpm: BPM, anchorMs: 100300 },
          { fromMs: 200000, bpm: BPM, anchorMs: 200600 },
        ],
      },
      [50, 300, 600],
    )
    const cues = draft.cues
    const snapshot = structuredClone(draft)
    const result = await adjust(draft, { bpm: 137.9, firstMs: 0 }, beatsOf(137.9, 0), true)
    expect(result).toEqual({
      kind: 'review',
      reason: { kind: 'tempo', heardBpm: 137.9, programBpm: BPM },
    })
    expect(draft.cues).toBe(cues)
    expect(draft).toEqual(snapshot)
  })

  // Without zones the fit takes the tempo its drift points to, and hands back the grid when
  // that tempo is unrelated. The tempo heard is still the program's, so it is not a tempo case.
  it('does not call it another tempo when only the drift-corrected tempo leaves the band, on a program without zones', async () => {
    const draft = draftOn({ bpm: BPM, anchorMs: 102 }, [32, 160])
    const drifting: GridFit = {
      bpm: BPM,
      firstMs: 0,
      phases: Array.from({ length: 10 }, (_, i) => ({ ms: i * 1000, firstMs: -48 + i * 11 })),
    }
    const result = await adjust(draft, drifting, beatsOf(BPM, 0), false)
    expect(result.kind === 'review' && result.reason.kind).not.toBe('tempo')
    expect(result.kind).toBe('review')
  })

  it('sets aside a track whose zones Auto would flatten at the same tempo, since its cues would move more than half a beat', async () => {
    const draft = draftOn(
      { bpm: BPM, anchorMs: 0, zones: [{ fromMs: 100000, bpm: BPM, anchorMs: 100300 }] },
      [50, 300],
    )
    const result = await adjust(draft, { bpm: BPM, firstMs: 0 }, beatsOf(BPM, 0), true)
    expect(result.kind === 'review' && result.reason.kind).toBe('cueJump')
    if (result.kind !== 'review' || result.reason.kind !== 'cueJump') return
    expect(Math.abs(result.reason.ms)).toBeGreaterThan(30000 / BPM)
  })

  // Cuadrar refuses these too: a proposal kept for them would let one key save what the
  // editor itself would not.
  it('keeps no proposal for a cue that would move or another tempo', async () => {
    const zoned = draftOn(
      { bpm: BPM, anchorMs: 0, zones: [{ fromMs: 100000, bpm: BPM, anchorMs: 100300 }] },
      [50, 300],
    )
    const jump = await adjust(zoned, { bpm: BPM, firstMs: 0 }, beatsOf(BPM, 0), true, undefined, {
      propose: PROPOSE,
    })
    expect(jump).toMatchObject({ kind: 'review', reason: { kind: 'cueJump' } })
    expect(jump).not.toHaveProperty('proposed')
    const tempo = await adjust(
      draftOn({ bpm: BPM, anchorMs: 0 }, [50, 300]),
      { bpm: 137.9, firstMs: 0 },
      beatsOf(137.9, 0),
      true,
      undefined,
      { propose: PROPOSE },
    )
    expect(tempo).toMatchObject({ kind: 'review', reason: { kind: 'tempo' } })
    expect(tempo).not.toHaveProperty('proposed')
  })

  it('sets aside a track the fit does not improve, like Then Jerico', async () => {
    const phases = Array.from({ length: 46 }, (_, i) => ({
      ms: 3200 + i * 6400,
      firstMs: i < 15 ? 0 : 19,
    }))
    const draft = draftOn({ bpm: BPM, anchorMs: 15 }, [32, 160])
    const result = await adjust(draft, { bpm: BPM, firstMs: 0, phases }, beatsOf(BPM, 0), false)
    expect(result.kind === 'review' && result.reason.kind).toBe('noBetter')
  })

  it('leaves a track it cannot hear for the DJ to look at, never adjusting it blind', async () => {
    const draft = draftOn({ bpm: BPM, anchorMs: 102 }, [32, 160])
    const result = await adjustGrid({
      draft,
      ctx: ctxOf(draft),
      beats: ctxOf(draft).beats,
      fitOf: async () => ({ bpm: BPM, firstMs: 0 }),
      kicks: beatsOf(BPM, 0),
      durationMs: DURATION_MS,
      toleranceMs: TOLERANCE_MS,
      zones: true,
      checkOf: async () => null,
    })
    expect(result).toEqual({ kind: 'unmeasured' })
  })

  it('leaves a grid already on the kicks untouched so a rerun never churns zones', async () => {
    const draft = draftOn({ bpm: BPM, anchorMs: 4 }, [32, 160])
    const result = await adjust(draft, { bpm: BPM, firstMs: 0 }, beatsOf(BPM, 0), true)
    expect(result).toEqual({ kind: 'fine' })
  })

  it('keeps locked loops in place', async () => {
    const draft = draftOn({ bpm: BPM, anchorMs: 102 }, [32, 160], ['c1'])
    const result = await adjust(draft, { bpm: BPM, firstMs: 0 }, beatsOf(BPM, 0), true)
    expect(result.kind).toBe('adjusted')
    if (result.kind !== 'adjusted') return
    const before = msByKey(draft)
    const after = msByKey(result.draft)
    expect(after.get('c1')).toBe(before.get('c1'))
    expect(after.get('c0')).not.toBe(before.get('c0'))
  })

  it('measures the stored beats before adjusting, as the filter does, so a borderline track the filter calls fine stays fine', async () => {
    const draft = draftOn({ bpm: BPM, anchorMs: 11 }, [32, 160, 400])
    const stored = beatsOf(BPM, 0)
    const result = await adjust(draft, { bpm: BPM, firstMs: 0 }, stored, true, stored)
    expect(result).toEqual({ kind: 'fine' })
  })

  // The batch saves with nobody looking, so it judges the beats rekordbox will hold too.
  it('sets aside in the batch a fit whose beats, rounded as rekordbox stores them, read off', async () => {
    const draft = draftOn({ bpm: BPM, anchorMs: 102 }, [32, 160])
    const fit = { bpm: BPM, firstMs: 0.3 }
    const kicks = beatsOf(BPM, 0.3)
    const onKicks = heardOn(fit, kicks)
    const result = await adjustGrid({
      draft,
      ctx: ctxOf(draft),
      beats: ctxOf(draft).beats,
      fitOf: async () => fit,
      kicks,
      durationMs: DURATION_MS,
      toleranceMs: TOLERANCE_MS,
      zones: true,
      wholeMs: true,
      checkOf: async (beats) =>
        beats.every(Number.isInteger)
          ? { kind: 'measured', medianMs: 12, sustainedMs: 12 }
          : onKicks(beats),
    })
    expect(result).toMatchObject({ kind: 'review', reason: { kind: 'noBetter', afterMs: 12 } })
  })

  it('sets a cue aside when the old grid has too few beats to size half a beat', async () => {
    const shortMs = 300
    const grid = { bpm: BPM, anchorMs: 102 }
    const draft = startDraft(
      [{ id: 'c0', ms: 102, kind: HOT_KINDS[0], color: null }],
      MY_FLOW.id,
      [],
      grid,
    )
    const gridded = { ...draft, grid }
    const beats = gridBeats(grid, shortMs).map((b) => b.ms)
    const result = await adjustGrid({
      draft: gridded,
      beats,
      ctx: { beats, snapTo: beats, strong: [], phrases: [], flows: [MY_FLOW] },
      fitOf: async () => ({ bpm: BPM, firstMs: 0 }),
      kicks: beatsOf(BPM, 0),
      durationMs: shortMs,
      toleranceMs: TOLERANCE_MS,
      zones: true,
      checkOf: heardOn({ bpm: BPM, firstMs: 0 }, beatsOf(BPM, 0)),
    })
    expect(beats.length).toBeLessThan(2)
    expect(result.kind).not.toBe('adjusted')
  })
})

// A rip that holds 142.1 BPM for three minutes and then speeds up: following the kicks takes a
// second stretch of tempo from there on.
describe('a fit that would split the grid into stretches', () => {
  const SPLIT_BPM = 142.104
  const speedsUp: GridFit = {
    bpm: SPLIT_BPM,
    firstMs: 244,
    phases: Array.from({ length: Math.floor((DURATION_MS - 6800) / 6757) + 1 }, (_, i) => {
      const ms = 6800 + i * 6757
      return { ms, firstMs: 244 + (ms < 180000 ? 0 : (-(ms - 180000) * 50) / 108000) }
    }),
  }
  const single = { bpm: 142.13, anchorMs: 270 }
  const period = 60000 / single.bpm
  const twoStretches = {
    ...single,
    zones: [
      {
        fromMs: 100000,
        bpm: single.bpm,
        anchorMs: single.anchorMs + Math.round((100000 - single.anchorMs) / period) * period,
      },
    ],
  }
  const kicksOf = (grid: EditableGrid) => gridBeats(grid, DURATION_MS).map((b) => b.ms)

  // The DJ plays many tracks on the fixed grid the program gave them. Saved with nobody
  // looking, a grid cut into stretches of tempo moves a synced deck at each cut.
  it('sets aside in the batch a grid of one tempo the fit would split', async () => {
    const draft = draftOn(single, [32, 160, 400])
    const result = await adjust(draft, speedsUp, kicksOf(single), true)
    expect(result).toEqual({ kind: 'review', reason: { kind: 'split' } })
  })

  // In the editor the DJ is looking at the track and decides: Auto still lays the split.
  it('still adjusts the same grid in the editor, splitting it', async () => {
    const draft = draftOn(single, [32, 160, 400])
    const kicks = kicksOf(single)
    const result = await judgeAuto({
      draft,
      ctx: ctxOf(draft),
      was: ctxOf(draft).beats,
      fitted: async () => ({
        grid: autoFitGrid(single, speedsUp, 0, kicks, true, single),
        heardBpm: speedsUp.bpm,
      }),
      durationMs: DURATION_MS,
      toleranceMs: TOLERANCE_MS,
      checkOf: heardOn(speedsUp, kicks),
    })
    expect(result.kind).toBe('adjusted')
    if (result.kind !== 'adjusted') return
    expect(result.draft.grid?.zones?.length).toBeGreaterThan(0)
  })

  // The quick review draws this proposal and Accept saves it: it has to be the very grid
  // Cuadrar would lay, and one Cuadrar's own judgement would take.
  it('keeps for a split the grid Cuadrar would lay, judged as Cuadrar judges it', async () => {
    const draft = draftOn(single, [32, 160, 400])
    const kicks = kicksOf(single)
    const result = await adjust(draft, speedsUp, kicks, true, undefined, {
      propose: { bars: single, on: 'fp1' },
    })
    expect(result).toMatchObject({
      kind: 'review',
      reason: { kind: 'split' },
      proposed: { heardBpm: speedsUp.bpm, on: 'fp1' },
    })
    const { grid } = (result as { proposed: GridProposal }).proposed
    expect(grid).toEqual(editorFitOf(single, speedsUp, 0, kicks, true, single))
    expect(grid.zones?.length).toBeGreaterThan(0)
  })

  // Every batch reads each track it sets aside: one more reading only for a proposal nobody
  // asked for would slow every run down.
  it('reads nothing more and keeps no proposal without propose, as before', async () => {
    const draft = draftOn(single, [32, 160, 400])
    const kicks = kicksOf(single)
    let reads = 0
    const heard = heardOn(speedsUp, kicks)
    const checkOf = (beats: number[]) => {
      reads++
      return heard(beats)
    }
    expect(await adjust(draft, speedsUp, kicks, true, undefined, { checkOf })).toEqual({
      kind: 'review',
      reason: { kind: 'split' },
    })
    expect(reads).toBe(SPLIT_READS_TODAY)
  })

  // A grid the program already had in stretches is not one the DJ plays as fixed.
  it('still saves in the batch a grid that already had stretches', async () => {
    const draft = draftOn(twoStretches, [32, 160, 400])
    const result = await adjust(draft, speedsUp, kicksOf(twoStretches), true)
    expect(result.kind).toBe('adjusted')
  })
})

// The judgement settles each half of the beat on the program's lines. A grid the engine laid
// across them in front of the DJ sits half a beat off those lines however well it sits on the
// beat heard, and read that way it was never taken. The grid tells it reads on its own lines,
// and then the grid before and the fit are both read against those.
describe('a grid the engine laid on its own lines', () => {
  const period = 60000 / BPM
  const fit: GridFit = {
    bpm: BPM,
    firstMs: 0,
    phases: Array.from({ length: 40 }, (_, i) => ({ ms: 6800 * (i + 1), firstMs: 0 })),
    engineData: { lays: 1 },
  }
  const judgeIn = async (laidOf: (draft: GriddedDraft, program: number[]) => EditableGrid) => {
    const share = 3 / 8
    const draft = draftOn({ bpm: BPM, anchorMs: share * period }, [32, 160])
    const program = ctxOf(draft).beats
    const grid = laidOf(draft, program)
    const asked: (number[] | undefined)[] = []
    const verdict = await judgeAuto({
      draft,
      ctx: ctxOf(draft),
      was: program,
      fitted: async () => ({ grid, heardBpm: fit.bpm }),
      durationMs: DURATION_MS,
      toleranceMs: TOLERANCE_MS,
      checkOf: (beats, kicks) => {
        asked.push(kicks)
        return heardOn(fit, kicks ?? program)(beats)
      },
    })
    return { draft, grid, verdict, asked }
  }
  const laidInEditor = (draft: GriddedDraft, program: number[]) =>
    autoFitGrid(draft.grid, fit, 0, program, false, null, {
      engine: fixtureGridEngine,
      watched: true,
    })

  it('is taken with the grid before read on its lines, and tells how far off it really was', async () => {
    const { draft, grid, verdict, asked } = await judgeIn(laidInEditor)
    expect(readsOnOwnLines(grid)).toBe(true)
    expect(verdict).toMatchObject({ kind: 'adjusted', beforeMs: Math.round((3 / 8) * period) })
    if (verdict.kind !== 'adjusted') return
    expect(verdict.draft.grid?.anchorMs).toBeCloseTo(0, 3)
    expect(verdict.afterMs).toBeLessThanOrEqual(1)
    const own = gridBeats(grid, DURATION_MS).map((b) => b.ms)
    expect(asked.slice(1, 3)).toEqual([own, own])
    const was = msByKey(draft)
    for (const [key, ms] of msByKey(verdict.draft))
      expect(ms - (was.get(key) ?? 0)).toBeCloseTo(-(3 / 8) * period, 3)
  })

  it('is set aside when the same grid does not tell it reads on its own lines', async () => {
    const { grid, verdict } = await judgeIn((draft, program) => ({
      ...laidInEditor(draft, program),
    }))
    expect(readsOnOwnLines(grid)).toBe(false)
    expect(verdict).toMatchObject({ kind: 'review', reason: { kind: 'noBetter' } })
  })

  // Pressed again on the grid it laid, Cuadrar reads that grid on its own lines too: it sits on
  // the beat, and read on the program's lines it would look half a beat off and say no better.
  it('reads the grid it laid as fine on a second press', async () => {
    const program = { bpm: BPM, anchorMs: (3 / 8) * period }
    const first = draftOn(program, [32, 160])
    const programBeats = ctxOf(first).beats
    const laid = laidInEditor(first, programBeats)
    const draft = { ...first, grid: laid }
    const own = gridBeats(laid, DURATION_MS).map((b) => b.ms)
    const verdict = await judgeAuto({
      draft,
      ctx: { ...ctxOf(first), beats: own },
      was: own,
      fitted: async () => ({ grid: laidInEditor(draft, programBeats), heardBpm: fit.bpm }),
      durationMs: DURATION_MS,
      toleranceMs: TOLERANCE_MS,
      checkOf: (beats, kicks) => heardOn(fit, kicks ?? programBeats)(beats),
    })
    expect(verdict).toEqual({ kind: 'fine' })
  })

  // A batch saves with nobody looking: the engine handed to adjustGrid leaves the grid where it
  // was, which without it would have been moved. Told as no better, the DJ read a lie over a
  // Cuadrar that does square it: the reason sends them to the editor, with how far off the batch
  // read it.
  it('leaves the grid as it was in a batch run with the engine, for the editor to square', async () => {
    const draft = draftOn({ bpm: BPM, anchorMs: (3 / 8) * period }, [32, 160])
    const kicks = ctxOf(draft).beats
    const run = (engine?: GridEngine) =>
      adjustGrid({
        draft,
        ctx: ctxOf(draft),
        beats: kicks,
        fitOf: async () => fit,
        kicks,
        durationMs: DURATION_MS,
        toleranceMs: TOLERANCE_MS,
        zones: false,
        checkOf: heardOn(fit, kicks),
        engine,
      })
    expect(await run(fixtureGridEngine)).toEqual({
      kind: 'review',
      reason: { kind: 'editor', beforeMs: expect.closeTo((1 / 8) * period, 0) },
    })
    expect(await run()).not.toMatchObject({ kind: 'review', reason: { kind: 'noBetter' } })
  })

  const editorCase = (
    checkOf: Parameters<typeof adjustGrid>[0]['checkOf'],
    bars: EditableGrid | null = null,
  ) => {
    const draft = draftOn({ bpm: BPM, anchorMs: (3 / 8) * period }, [32, 160])
    const kicks = ctxOf(draft).beats
    return {
      draft,
      kicks,
      result: adjustGrid({
        draft,
        ctx: ctxOf(draft),
        beats: kicks,
        fitOf: async () => fit,
        kicks,
        durationMs: DURATION_MS,
        toleranceMs: TOLERANCE_MS,
        zones: false,
        checkOf,
        engine: fixtureGridEngine,
        propose: { bars, on: 'fp1' },
      }),
    }
  }

  it('keeps for a grid left to the editor the fit Cuadrar lays there, once judged adjusted', async () => {
    const program = ctxOf(draftOn({ bpm: BPM, anchorMs: (3 / 8) * period }, [])).beats
    const onOwnLines: Parameters<typeof adjustGrid>[0]['checkOf'] = (beats, kicks) =>
      heardOn(fit, kicks ?? program)(beats)
    const { draft, kicks, result } = editorCase(onOwnLines)
    expect(await result).toEqual({
      kind: 'review',
      reason: { kind: 'editor', beforeMs: expect.any(Number) },
      proposed: {
        grid: editorFitOf(draft.grid, fit, 0, kicks, false, null, fixtureGridEngine),
        heardBpm: fit.bpm,
        on: 'fp1',
      },
    })
    // Cuadrar keeps the bar where the program counts it, and here that bar moves the cues: the
    // judgement refuses that fit, so the batch keeps nothing either.
    const bars = { bpm: BPM, anchorMs: (5 / 8) * period }
    expect(await editorCase(onOwnLines, bars).result).toEqual({
      kind: 'review',
      reason: { kind: 'editor', beforeMs: expect.any(Number) },
    })
  })

  // Read on the program's lines, the fit Cuadrar lays sits half a beat off: Cuadrar's own
  // judgement would not take it, so there is nothing for Accept to save.
  it('keeps no proposal for a grid left to the editor that Cuadrar would not adjust either', async () => {
    const draft = draftOn({ bpm: BPM, anchorMs: (3 / 8) * period }, [32, 160])
    const { result } = editorCase(heardOn(fit, ctxOf(draft).beats))
    expect(await result).toEqual({
      kind: 'review',
      reason: { kind: 'editor', beforeMs: expect.any(Number) },
    })
  })

  // Where the batch lays the very grid the editor would, the editor cannot do better either:
  // sending the DJ there would be the lie the other way round.
  it('still tells no better where the editor would lay the grid the batch laid', async () => {
    const draft = draftOn({ bpm: BPM, anchorMs: 40 }, [32, 160])
    const kicks = ctxOf(draft).beats
    const before = heardOn(fit, kicks)
    const result = await adjustGrid({
      draft,
      ctx: ctxOf(draft),
      beats: kicks,
      fitOf: async () => fit,
      kicks,
      durationMs: DURATION_MS,
      toleranceMs: TOLERANCE_MS,
      zones: false,
      checkOf: () => before(kicks),
      engine: fixtureGridEngine,
    })
    expect(result).toMatchObject({ kind: 'review', reason: { kind: 'noBetter' } })
  })
})
