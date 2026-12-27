import { describe, expect, it } from 'vitest'
import {
  AFTER_THE_DROP,
  type CueFlow,
  DROPS_ONLY,
  MIX_IN,
  MIX_IN_3X64,
  MIX_IN_32,
  REKORDBOX_PHRASES,
  START_AND_DROP,
  START_AND_END,
} from '../../../shared/cueFlows'
import { HOT_KINDS } from '../../../shared/cueRules'
import { CUE_SLOTS } from '../../../shared/cueSlots'
import { flowTimeline } from './flowTimeline'
import { cueLetter } from './rowCues'

const BAR_MS = (4 * 60000) / 128
const DROPS = [120000, 255000]
const OUTRO = 300000
const hot = (ms: number, kind: number, color: number) => ({ ms, kind, color })
const onRekordbox = (flow: CueFlow) => flowTimeline(flow, CUE_SLOTS.rekordbox)

// The picker promises each flow by what it draws on the example track, so the drawing is the
// engine's own plan for that track, mark by mark, the marks the flows' own tests pin.
describe('flowTimeline', () => {
  it('draws only the drop CALLs for Solo drops', () => {
    expect(onRekordbox(DROPS_ONLY)).toEqual({ calls: DROPS, hots: [], needsPhrases: false })
  })

  it('draws the red outro hot cue of Frases de rekordbox and says it needs rekordbox’s phrases', () => {
    expect(onRekordbox(REKORDBOX_PHRASES)).toEqual({
      calls: DROPS,
      hots: [hot(OUTRO, 1, 42)],
      needsPhrases: true,
    })
  })

  it('draws a hot cue 8 bars before each drop for Mix in 32', () => {
    expect(onRekordbox(MIX_IN_32)).toEqual({
      calls: DROPS,
      hots: [hot(DROPS[0] - 8 * BAR_MS, 1, 22), hot(DROPS[1] - 8 * BAR_MS, 2, 22)],
      needsPhrases: false,
    })
  })

  it('draws a hot cue 16 bars before each drop for Mix in 64', () => {
    expect(onRekordbox(MIX_IN)).toEqual({
      calls: DROPS,
      hots: [hot(DROPS[0] - 16 * BAR_MS, 1, 22), hot(DROPS[1] - 16 * BAR_MS, 2, 22)],
      needsPhrases: false,
    })
  })

  it('draws an orange hot cue 16 bars after each drop for Después del drop', () => {
    expect(onRekordbox(AFTER_THE_DROP)).toEqual({
      calls: DROPS,
      hots: [hot(DROPS[0] + 16 * BAR_MS, 1, 35), hot(DROPS[1] + 16 * BAR_MS, 2, 35)],
      needsPhrases: false,
    })
  })

  const startAndDrops = [
    hot(0, 1, 32),
    hot(DROPS[0] - 16 * BAR_MS, 2, 22),
    hot(DROPS[1] - 16 * BAR_MS, 3, 22),
  ]

  it('draws the yellow start and the mix-in before each drop for Entrada y drop', () => {
    expect(onRekordbox(START_AND_DROP)).toEqual({
      calls: DROPS,
      hots: startAndDrops,
      needsPhrases: false,
    })
  })

  it('adds the red way out at the outro for Entrada y salida and says it needs rekordbox’s phrases', () => {
    expect(onRekordbox(START_AND_END)).toEqual({
      calls: DROPS,
      hots: [...startAndDrops, hot(OUTRO, 5, 42)],
      needsPhrases: true,
    })
  })

  it('draws the 16, 32 and 48 bar countdown with a CALL on each hot cue for Mix in 64 ×3', () => {
    const back = (drop: number, bars: number) => drop - bars * BAR_MS
    const timeline = onRekordbox(MIX_IN_3X64)
    expect(timeline.calls).toEqual(DROPS.flatMap((d) => [back(d, 48), back(d, 32), back(d, 16), d]))
    expect(timeline.hots.map((h) => [h.ms, h.color])).toEqual(
      DROPS.flatMap((d) => [
        [back(d, 48), 42],
        [back(d, 32), 22],
        [back(d, 16), 1],
      ]),
    )
    expect(timeline.hots.map((h) => cueLetter(h.kind)).join('')).toBe('ABCDEF')
  })

  it('draws a flow of the DJ from the same plan Auto marcar runs', () => {
    const mine: CueFlow = {
      ...MIX_IN,
      id: 'custom',
      name: 'Subidón',
      rules: [{ ...MIX_IN.rules[0], bars: 32, color: { fixed: 5 } }],
    }
    expect(onRekordbox(mine)).toEqual({
      calls: DROPS,
      hots: [hot(DROPS[0] - 32 * BAR_MS, 1, 5), hot(DROPS[1] - 32 * BAR_MS, 2, 5)],
      needsPhrases: false,
    })
  })

  // Settings hands the editor a fresh copy of every flow on any change it saves, and planning
  // runs the rule engine twice a flow: a copy with the same rules is the same plan.
  it('plans a flow once for its rules, whatever copy of it comes', () => {
    expect(onRekordbox(structuredClone(START_AND_END))).toBe(onRekordbox(START_AND_END))
    expect(onRekordbox({ ...START_AND_END, id: 'renamed', name: 'Salida' })).toBe(
      onRekordbox(START_AND_END),
    )
    const kept = { at: 0, rule: { from: 'energy' } }
    expect(onRekordbox({ ...START_AND_END, foreign: [kept] })).toBe(onRekordbox(START_AND_END))
  })

  // The picker shows what Auto marcar would place on a track of the program being edited:
  // Serato and VirtualDJ take no CALL beside a hot cue, Traktor has seven hot cue letters.
  it('draws for Serato the hot cues without the CALL beside each one', () => {
    const plan = flowTimeline(MIX_IN_3X64, CUE_SLOTS.serato)
    expect(plan.calls).toEqual(DROPS)
    expect(plan.hots.map((h) => h.ms)).toEqual(onRekordbox(MIX_IN_3X64).hots.map((h) => h.ms))
  })

  // Trimmed by the program, the row shows and counts only what is placed, never what the
  // flow would have asked for.
  it('draws for Traktor only the hot cues its seven letters hold', () => {
    const eight: CueFlow = {
      ...MIX_IN,
      id: 'eight',
      rules: [{ ...MIX_IN.rules[0], bars: 8, repeat: 4, when: 'always' }],
    }
    expect(onRekordbox(eight).hots).toHaveLength(HOT_KINDS.length)
    const plan = flowTimeline(eight, CUE_SLOTS.traktor)
    expect(plan.hots.map((h) => cueLetter(h.kind)).join('')).toBe('ABCDEFG')
    expect(plan.calls).toEqual(DROPS)
  })
})
