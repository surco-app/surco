import { beforeAll, describe, expect, it } from 'vitest'
import i18n from '../i18n'
import type { GridAdjustResult } from './gridAdjust'
import { gridMoveMs, gridResultView } from './gridResultView'

const REKORDBOX = '201'

beforeAll(async () => {
  await i18n.changeLanguage('es')
})

const viewOf = (
  over: Partial<Parameters<typeof gridResultView>[3]> = {},
  language = 'es',
  contentId = REKORDBOX,
) =>
  gridResultView(i18n.getFixedT(language), language, contentId, {
    result: null,
    measuring: false,
    otherAudio: false,
    gate: null,
    noKicks: false,
    off: null,
    ...over,
  })

const review = (reason: Extract<GridAdjustResult, { kind: 'review' }>['reason']) => ({
  result: { kind: 'review' as const, reason },
})

describe('gridResultView', () => {
  // The button tells its state by the icon alone, so the view carries no words to show beside it.
  it('carries no words, only the sentence', () => {
    for (const over of [{}, { result: { kind: 'fine' as const } }, { off: 18.4 }])
      expect('words' in viewOf(over)).toBe(false)
  })

  // The slot stays on screen with nothing in it: the button beside it is the whole message,
  // and its sentence says what a press does.
  it('says nothing in the slot at rest, while the button still says what it does', () => {
    expect(viewOf()).toEqual({
      kind: 'idle',
      tone: 'muted',
      icon: 'grid',
      sentence: i18n.getFixedT('es')('editor.cues.grid.autoHint'),
    })
  })

  // The owner had to ask what the dot meant. The grid check already read on opening says how
  // far off it is, so the button tells it before any press by its icon, and the tooltip says the figure heard.
  it('tells how far off the beats the grid reads before any press', () => {
    expect(viewOf({ off: 18.4 })).toMatchObject({
      kind: 'off',
      tone: 'warn',
      icon: 'dot',
      sentence: 'La rejilla va 18 ms fuera de los golpes. Pulsa para cuadrarla',
    })
  })

  // A grid on another tempo is the worst fault at a gig, and a press there does real work. The
  // check on opening hears only that the tempo is another, with no figure, so the slot says
  // that much, in the list's sentence for the same reading.
  it('tells a grid the reading on opening hears at another tempo, with no figure it does not have', () => {
    expect(viewOf({ off: 'tempo' })).toMatchObject({
      kind: 'offTempo',
      tone: 'warn',
      icon: 'notEqual',
      sentence: 'El BPM de la rejilla no encaja con el audio',
    })
    expect(
      viewOf({ off: 'tempo', ...review({ kind: 'noBetter', beforeMs: 1, afterMs: 1 }) }).kind,
    ).toBe('noBetter')
  })

  // Pressed, the icon says Surco is at it and the tooltip says what: a dimmed button
  // reads as one that cannot be used.
  it('says it is measuring while the judgement is out, over any earlier reading', () => {
    expect(viewOf({ measuring: true, off: 18, result: { kind: 'fine' } })).toMatchObject({
      kind: 'measuring',
      tone: 'faint',
      icon: 'working',
      sentence: 'Midiendo los golpes de la pista',
    })
  })

  // Green only for what the judgement verified: a grid it read on the kicks.
  it('tells a grid already on the beats in green, and that nothing was touched', () => {
    expect(viewOf({ result: { kind: 'fine' } })).toMatchObject({
      kind: 'on',
      tone: 'good',
      icon: 'check',
      sentence: 'La rejilla ya iba con los golpes. No se ha tocado',
    })
  })

  // The DJ needs to know the grid changed and by how much, with only the figures measured.
  it('tells an adjusted grid with how far off it read before and after', () => {
    const adjusted = (beforeMs: number | null, afterMs: number | null = 2): GridAdjustResult => ({
      kind: 'adjusted',
      draft: {} as never,
      beforeMs,
      afterMs,
    })
    expect(viewOf({ result: adjusted(18) })).toMatchObject({
      kind: 'adjusted',
      tone: 'accent',
      icon: 'check',
      sentence: 'Rejilla cuadrada. Iba a 18 ms de los golpes y ahora a 2 ms',
    })
    expect(viewOf({ result: adjusted(null) })).toMatchObject({
      sentence: 'Rejilla cuadrada. Ahora va a 2 ms de los golpes',
    })
    // A distance nobody measured is not written as a figure.
    expect(viewOf({ result: adjusted(18, null) })).toMatchObject({
      sentence: 'Rejilla cuadrada a los golpes',
    })
  })

  // rekordbox refused the save of a grid Cuadrar adjusted, and the slot went on saying
  // «Cuadrada» with a tick: the grid on screen is the adjusted one, but it is not in the
  // program. The slot says it is not saved, in the editor's own words for that.
  it('tells an adjusted grid whose save failed as not saved, never as done', () => {
    const failed = 'No se pudo guardar en rekordbox. Los cues siguen sin guardar'
    const adjusted = { kind: 'adjusted' as const, draft: {} as never, beforeMs: 47, afterMs: 2 }
    expect(viewOf({ result: adjusted, saveFailed: failed })).toEqual({
      kind: 'unsaved',
      tone: 'warn',
      icon: 'dot',
      sentence: failed,
    })
    expect(viewOf({ result: adjusted }).kind).toBe('adjusted')
    expect(
      viewOf({ saveFailed: failed, ...review({ kind: 'noBetter', beforeMs: 1, afterMs: 1 }) }).kind,
    ).toBe('noBetter')
  })

  // A grid on the beats that a save left unwritten is not «already on the beats» in the program.
  it('tells a grid on the beats whose save was not written as not saved, with no tick', () => {
    const failed = 'No se pudo guardar en rekordbox'
    expect(viewOf({ result: { kind: 'fine' as const }, saveFailed: failed })).toEqual({
      kind: 'unsaved',
      tone: 'warn',
      icon: 'dot',
      sentence: failed,
    })
    expect(viewOf({ result: { kind: 'fine' as const } }).kind).toBe('on')
  })

  it('tells a fit that is no better, in the words the batch already uses for the reason', () => {
    expect(viewOf(review({ kind: 'noBetter', beforeMs: 30, afterMs: 31 }))).toMatchObject({
      kind: 'noBetter',
      tone: 'faint',
      icon: 'equal',
      sentence: 'Cuadrarla no la mejora',
    })
  })

  // Only the batch leaves a track for the editor, yet a verdict of its kind is told in its own
  // words and never as a split, the reason the view would fall to.
  it('tells a track left for the editor as quietly as one no better, in its own words', () => {
    expect(viewOf(review({ kind: 'editor', beforeMs: 60 }))).toMatchObject({
      kind: 'editor',
      tone: 'faint',
      icon: 'equal',
      sentence: 'Cuádrala en el editor',
    })
  })

  // Both tempos, written as the app writes a BPM in the DJ's language.
  it('tells a tempo heard apart from the program with both tempos in the decimals of the language', () => {
    const tempo = review({ kind: 'tempo', heardBpm: 138, programBpm: 146.2 })
    expect(viewOf(tempo)).toMatchObject({
      kind: 'tempo',
      tone: 'warn',
      icon: 'notEqual',
      sentence: 'Surco oye 138 BPM y rekordbox dice 146,2',
    })
    expect(viewOf(tempo, 'en').sentence).toBe('Surco hears 138 BPM and rekordbox says 146.2')
  })

  it('tells a fit that would move a cue, with how far', () => {
    expect(viewOf(review({ kind: 'cueJump', ms: -40.4 }))).toMatchObject({
      kind: 'cueJump',
      tone: 'warn',
      icon: 'cue',
      sentence: 'Un cue se movería 40 ms',
    })
  })

  it('tells a fit that would cut a one-tempo grid into stretches', () => {
    expect(viewOf(review({ kind: 'split' }))).toMatchObject({
      kind: 'split',
      tone: 'warn',
      icon: 'split',
      sentence: 'Cuádrala en el editor',
    })
  })

  // Cuadrar just laid it and, for once, did not save: told to press again, the DJ would not know
  // the grid on screen is still only a draft.
  it('tells a split Cuadrar laid as unsaved and to be looked at', () => {
    expect(viewOf({ ...review({ kind: 'split' }), splitLaid: 'draft' })).toMatchObject({
      kind: 'split',
      tone: 'warn',
      sentence: 'Sin guardar. Mírala antes',
    })
  })

  // The words are about a grid still to be saved: left standing after the DJ's save they would
  // send them to look for a change that is already in the program.
  it('says nothing more of a split once the DJ saved it', () => {
    expect(viewOf({ ...review({ kind: 'split' }), splitLaid: 'saved' })).toEqual(viewOf())
  })

  // Not a warning: nothing is wrong with the grid, there is only nothing to measure.
  it('tells a track with no beats to measure in a quiet tone', () => {
    expect(viewOf({ result: { kind: 'unmeasured' } })).toMatchObject({
      kind: 'unmeasured',
      tone: 'faint',
      icon: 'ring',
      sentence: 'Sin golpes que medir',
    })
  })

  // The program's grid is of another file: no verdict or reading of it means anything, and the
  // only way out is analysing it again in the program, which the sentence asks for.
  it('tells other audio over any verdict or reading, with what mends it', () => {
    expect(
      viewOf({ otherAudio: true, measuring: true, off: 18, result: { kind: 'fine' } }),
    ).toMatchObject({
      kind: 'otherAudio',
      tone: 'warn',
      icon: 'other',
      sentence: 'rekordbox analizó otro audio. Vuelve a analizarla allí.',
    })
  })

  // What the press said wins over the reading taken before it: the slot answers the press.
  it('tells the verdict over the reading taken before the press', () => {
    expect(
      viewOf({ off: 18, ...review({ kind: 'noBetter', beforeMs: 18, afterMs: 18 }) }).kind,
    ).toBe('noBetter')
  })

  // Each reason the editor turns Cuadrar off for is told by a quiet lock icon, and its tooltip
  // and description give the sentence with the program's name.
  it.each([
    ['fixed', 'editor.cues.grid.serato', 'serato:/m/a.mp3', 'Serato'],
    ['fixed', 'editor.cues.grid.virtualdj', 'virtualdj:/m/a.mp3', 'VirtualDJ'],
    ['notYet', 'editor.cues.grid.unmeasured', REKORDBOX, 'rekordbox'],
    ['provisional', 'editor.cues.grid.provisional', REKORDBOX, 'rekordbox'],
    ['draft', 'editor.cues.grid.surcoDraft', REKORDBOX, 'rekordbox'],
    ['varying', 'editor.cues.grid.varying', REKORDBOX, 'rekordbox'],
  ] as const)('tells why Cuadrar is off, %s, in the tooltip', (kind, gate, contentId, program) => {
    const tr = i18n.getFixedT('es')
    expect(
      viewOf({ gate, measuring: true, off: 18, result: { kind: 'fine' } }, 'es', contentId),
    ).toEqual({
      kind,
      tone: 'faint',
      icon: 'lock',
      sentence: tr(gate, { program }),
    })
  })

  // With no kicks there is nothing to fit to, and the button is off for it.
  it('tells a track with no kicks before any press, as the judgement tells it after one', () => {
    expect(viewOf({ noKicks: true, off: 18 })).toMatchObject({
      kind: 'unmeasured',
      sentence: 'Sin golpes que medir',
    })
  })

  // Under a quick review the DJ answered the track, and that answer is what the slot tells while
  // the run moves on: anything older would read as the question still open.
  it('says Squared or Untouched once the DJ decided, before anything else', () => {
    expect(viewOf({ measuring: true, decided: 'accepted' })).toEqual({
      kind: 'squared',
      tone: 'accent',
      icon: 'check',
      sentence: 'Cuadrada',
    })
    expect(viewOf({ otherAudio: true, gate: 'editor.cues.grid.varying', decided: 'left' })).toEqual(
      { kind: 'untouched', tone: 'faint', icon: 'ring', sentence: 'Sin tocar' },
    )
  })
})

// The figure on the wave says how far Cuadrar moved the grid. Read beat against nearest beat a
// move past half a beat wrapped round: a 300 ms move at 130 BPM read «−162 ms».
describe('gridMoveMs', () => {
  const BAR_130 = (4 * 60000) / 130
  const SIX_MIN = 360000

  it('tells a move of a grid of one tempo by its anchors, however far within the bar', () => {
    expect(gridMoveMs({ bpm: 130, anchorMs: 0 }, { bpm: 130, anchorMs: 300 }, SIX_MIN)).toBeCloseTo(
      300,
    )
    expect(gridMoveMs({ bpm: 130, anchorMs: 300 }, { bpm: 130, anchorMs: 0 }, SIX_MIN)).toBeCloseTo(
      -300,
    )
  })

  // The anchor is any downbeat of the grid: two downbeats bars apart are the same bar line.
  it('reads anchors on different bars as the same bar', () => {
    expect(
      gridMoveMs({ bpm: 130, anchorMs: 0 }, { bpm: 130, anchorMs: 3 * BAR_130 + 300 }, SIX_MIN),
    ).toBeCloseTo(300)
  })

  // A fit keeps the tempo to a few decimals, so the figure never showed on a press when the
  // tempos had to match exactly. It is one figure while the move at the first and the last beat
  // differ by under a millisecond: 130.0001 drifts 0.3 ms over six minutes, 130.0017 drifts 4.7.
  it('tells one figure for a tempo a fit changed by less than a millisecond over the track', () => {
    expect(
      gridMoveMs({ bpm: 130, anchorMs: 0 }, { bpm: 130.0001, anchorMs: 45 }, SIX_MIN),
    ).toBeCloseTo(45, 0)
    expect(
      gridMoveMs({ bpm: 130, anchorMs: 0 }, { bpm: 130.0017, anchorMs: 45 }, SIX_MIN),
    ).toBeNull()
  })

  // With another tempo or stretches the move differs along the track: no one figure is true.
  it('has no one figure where the tempo or the stretches differ', () => {
    expect(gridMoveMs({ bpm: 130, anchorMs: 0 }, { bpm: 130.2, anchorMs: 300 }, SIX_MIN)).toBeNull()
    expect(
      gridMoveMs(
        { bpm: 130, anchorMs: 0 },
        { bpm: 130, anchorMs: 300, zones: [{ fromMs: 60000, bpm: 131, anchorMs: 60000 }] },
        SIX_MIN,
      ),
    ).toBeNull()
  })
})
