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
  // The slot stays on screen with nothing in it: the button beside it is the whole message,
  // and its sentence says what a press does.
  it('says nothing in the slot at rest, while the button still says what it does', () => {
    expect(viewOf()).toEqual({
      kind: 'idle',
      tone: 'muted',
      icon: 'grid',
      words: '',
      sentence: i18n.getFixedT('es')('editor.cues.grid.autoHint'),
    })
  })

  // The owner had to ask what the dot meant. The grid check already read on opening says how
  // far off it is, so the button says it before any press, beside its word, with the figure heard.
  it('tells how far off the beats the grid reads before any press', () => {
    expect(viewOf({ off: 18.4 })).toMatchObject({
      kind: 'off',
      tone: 'warn',
      icon: 'dot',
      words: '18 ms',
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
      words: 'Otro tempo',
      sentence: 'El BPM de la rejilla no encaja con el audio',
    })
    expect(viewOf({ off: 'tempo' }, 'en').words).toBe('Other tempo')
    expect(
      viewOf({ off: 'tempo', ...review({ kind: 'noBetter', beforeMs: 1, afterMs: 1 }) }).kind,
    ).toBe('noBetter')
  })

  // Pressed, the word on the button stays and the slot says Surco is at it: a dimmed button
  // reads as one that cannot be used.
  it('says it is measuring while the judgement is out, over any earlier word', () => {
    expect(viewOf({ measuring: true, off: 18, result: { kind: 'fine' } })).toMatchObject({
      kind: 'measuring',
      tone: 'faint',
      icon: 'working',
      words: 'Midiendo',
      sentence: 'Midiendo los golpes de la pista',
    })
  })

  // Green only for what the judgement verified: a grid it read on the kicks.
  it('tells a grid already on the beats in green, and that nothing was touched', () => {
    expect(viewOf({ result: { kind: 'fine' } })).toMatchObject({
      kind: 'on',
      tone: 'good',
      icon: 'check',
      words: 'Ya cuadra',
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
      words: 'Cuadrada, 18 → 2 ms',
      sentence: 'Rejilla cuadrada. Iba a 18 ms de los golpes y ahora a 2 ms',
    })
    expect(viewOf({ result: adjusted(null) })).toMatchObject({
      words: 'Cuadrada, 2 ms',
      sentence: 'Rejilla cuadrada. Ahora va a 2 ms de los golpes',
    })
    // A distance nobody measured is not written as a figure.
    expect(viewOf({ result: adjusted(18, null) })).toMatchObject({
      words: 'Cuadrada',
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
      words: 'Sin guardar',
      sentence: failed,
    })
    expect(viewOf({ result: adjusted }).kind).toBe('adjusted')
    expect(
      viewOf({ saveFailed: failed, ...review({ kind: 'noBetter', beforeMs: 1, afterMs: 1 }) }).kind,
    ).toBe('noBetter')
  })

  it('tells a fit that is no better, in the words the batch already uses for the reason', () => {
    expect(viewOf(review({ kind: 'noBetter', beforeMs: 30, afterMs: 31 }))).toMatchObject({
      kind: 'noBetter',
      tone: 'faint',
      icon: 'equal',
      words: 'No mejora',
      sentence: 'Cuadrarla no la mejora',
    })
  })

  // Both tempos, written as the app writes a BPM in the DJ's language.
  it('tells a tempo heard apart from the program with both tempos in the decimals of the language', () => {
    const tempo = review({ kind: 'tempo', heardBpm: 138, programBpm: 146.2 })
    expect(viewOf(tempo)).toMatchObject({
      kind: 'tempo',
      tone: 'warn',
      icon: 'notEqual',
      words: 'Suena a 138, no a 146,2',
      sentence: 'Surco oye 138 BPM y rekordbox dice 146,2',
    })
    expect(viewOf(tempo, 'en').words).toBe('Sounds 138, not 146.2')
  })

  it('tells a fit that would move a cue, with how far', () => {
    expect(viewOf(review({ kind: 'cueJump', ms: -40.4 }))).toMatchObject({
      kind: 'cueJump',
      tone: 'warn',
      icon: 'cue',
      words: 'Movería un cue 40 ms',
      sentence: 'Un cue se movería 40 ms',
    })
  })

  it('tells a fit that would cut a one-tempo grid into stretches', () => {
    expect(viewOf(review({ kind: 'split' }))).toMatchObject({
      kind: 'split',
      tone: 'warn',
      icon: 'split',
      words: 'Pide tramos',
      sentence: 'Cuadrarla la parte en tramos',
    })
  })

  // Not a warning: nothing is wrong with the grid, there is only nothing to measure.
  it('tells a track with no beats to measure in a quiet tone', () => {
    expect(viewOf({ result: { kind: 'unmeasured' } })).toMatchObject({
      kind: 'unmeasured',
      tone: 'faint',
      icon: 'ring',
      words: 'Sin golpes',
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
      words: 'Otro audio',
      sentence: 'rekordbox analizó otro audio. Vuelve a analizarla allí.',
    })
  })

  // What the press said wins over the reading taken before it: the slot answers the press.
  it('tells the verdict over the reading taken before the press', () => {
    expect(
      viewOf({ off: 18, ...review({ kind: 'noBetter', beforeMs: 18, afterMs: 18 }) }).kind,
    ).toBe('noBetter')
  })

  // An off button with an empty slot left the reason to a tooltip nobody hovers. Each reason
  // the editor turns Cuadrar off for is told beside it, quiet, as the sketch's «Bloqueada».
  it.each([
    ['fixed', 'editor.cues.grid.serato', 'serato:/m/a.mp3', 'Se cambia en Serato'],
    ['fixed', 'editor.cues.grid.virtualdj', 'virtualdj:/m/a.mp3', 'Se cambia en VirtualDJ'],
    ['notYet', 'editor.cues.grid.unmeasured', REKORDBOX, 'Aún no se puede'],
    ['provisional', 'editor.cues.grid.provisional', REKORDBOX, 'Sin analizar'],
    ['draft', 'editor.cues.grid.surcoDraft', REKORDBOX, 'Guarda o descarta'],
    ['varying', 'editor.cues.grid.varying', REKORDBOX, 'Varios tempos'],
  ] as const)('tells why Cuadrar is off, %s, beside it', (kind, gate, contentId, words) => {
    const tr = i18n.getFixedT('es')
    expect(
      viewOf({ gate, measuring: true, off: 18, result: { kind: 'fine' } }, 'es', contentId),
    ).toEqual({
      kind,
      tone: 'faint',
      icon: 'lock',
      words,
      sentence: tr(gate, {
        program: contentId === REKORDBOX ? 'rekordbox' : words.split(' ').at(-1),
      }),
    })
  })

  // With no kicks there is nothing to fit to, and the button is off for it.
  it('tells a track with no kicks before any press, as the judgement tells it after one', () => {
    expect(viewOf({ noKicks: true, off: 18 })).toMatchObject({
      kind: 'unmeasured',
      words: 'Sin golpes',
      sentence: 'Sin golpes que medir',
    })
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
