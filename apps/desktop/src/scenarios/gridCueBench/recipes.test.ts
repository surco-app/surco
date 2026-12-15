import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MY_FLOW_ID } from '../../shared/cueFlows'
import type { Recipe } from './recipe'
import { CORE_RECIPES, SWEEP_RECIPES, sweepOf } from './recipes'
import { synthTrack } from './synth'

const GRID_IDS = [
  'clean-80',
  'clean-128',
  'clean-140',
  'clean-180',
  'shifted-15',
  'half-beat',
  'half-tempo',
  'late-bass-louder',
  'dense-percussion',
  'dense-sixteenth-hats',
  'long-break',
  'splice-in-gap-and-late-outro',
  'splice-in-gap',
  'analog-drift',
  'long-stretch-other-tempo',
  'long-gap-with-noise',
  'pads-intro-5min',
  'tempo-70',
  'tempo-190',
  'three-four',
  'forty-minutes',
  'no-kick',
  'kickless-claps',
]
const CUE_IDS = [
  'textbook',
  'silence-then-early-drop',
  'silent-beats-before-music',
  'slow-rise-intro',
  'bar-on-beat-3',
  'two-breaks-8-and-16',
  'break-labelled-chorus',
  'no-drop',
  'short-intro',
  'grid-15-late',
]

const ALL = [...CORE_RECIPES, ...SWEEP_RECIPES]
const SWEEP = process.env.SURCO_BENCH_SWEEP === '1'
// The sweep recipes are long (forty minutes is some 430 MB of samples): the normal suite only
// synthesizes the core and reads the sweep's length off its bars.
const truths = new Map(
  (SWEEP ? ALL : CORE_RECIPES).map((r) => [r.id, synthTrack(r).truth] as const),
)
const FOUR_MINUTES_MS = 4 * 60000
const BEATS_PER_BAR = { '4/4': 4, '3/4': 3, '6/8': 2 } as const

function steadyDurationMs(recipe: Recipe): number {
  const beats = recipe.sections.reduce(
    (sum, s) => sum + s.bars * BEATS_PER_BAR[recipe.meter ?? '4/4'],
    recipe.pickupBeats ?? 0,
  )
  return (
    (recipe.leadSilenceMs ?? 0) +
    recipe.firstBeatMs +
    (beats * 60000) / recipe.bpm +
    (recipe.tailSilenceMs ?? 0)
  )
}

describe('recipes', () => {
  // The baseline is keyed by id: two recipes with one id would overwrite each other's figures.
  it('every recipe has a unique id', () => {
    expect(new Set(ALL.map((r) => r.id)).size).toBe(ALL.length)
  })

  // A recipe with no beats measures nothing; one with no kick must still have beats to be
  // measured as unmeasured against them.
  it('every recipe synthesizes with a truth that has beats', () => {
    for (const recipe of SWEEP ? ALL : CORE_RECIPES)
      expect(truths.get(recipe.id)?.beats.length, recipe.id).toBeGreaterThan(0)
  })

  // The core runs in npm test under 20 s; its audio is what it costs. 80 minutes since the two
  // phase-jump recipes, which need some 40 s on each side of the jump for Auto to hear a
  // stretch there, and kept the core at 18.3 s of CPU.
  it('the core is short enough', () => {
    const total = CORE_RECIPES.reduce((sum, r) => sum + (truths.get(r.id)?.durationMs ?? 0), 0)
    expect(total).toBeLessThanOrEqual(80 * 60000)
    for (const recipe of CORE_RECIPES)
      expect(truths.get(recipe.id)?.durationMs, recipe.id).toBeLessThan(FOUR_MINUTES_MS)
    for (const recipe of SWEEP_RECIPES) {
      expect(recipe.tempo, recipe.id).toBeUndefined()
      expect(steadyDurationMs(recipe), recipe.id).toBeGreaterThanOrEqual(FOUR_MINUTES_MS)
    }
  })

  // The spec may add recipes but never drop one silently.
  it("the spec's list is all there", () => {
    const ids = ALL.map((r) => r.id)
    for (const id of [...GRID_IDS, ...CUE_IDS]) expect(ids).toContain(id)
    expect(SWEEP_RECIPES.map((r) => r.id).sort()).toEqual(['forty-minutes', 'pads-intro-5min'])
  })

  // Each cue case says what Auto mark should leave, or the gate cannot tell it fixed. Carte
  // Blanche's own cues went wrong on a right grid, so long-break carries them too.
  it('every cue recipe says what Auto mark should leave', () => {
    for (const id of [...CUE_IDS, 'long-break'])
      expect(ALL.find((r) => r.id === id)?.expect.cues, id).toBeDefined()
  })

  // Only a flow with a start cue looks where the sound starts, and the bench judges it only
  // where a DJ wrote what it should leave.
  it('writes what My flow should leave on every recipe with silence before the music', () => {
    for (const recipe of ALL.filter((r) => r.leadSilenceMs))
      expect(recipe.handCues?.[MY_FLOW_ID], recipe.id).toBeDefined()
  })
})

const DESKTOP = resolve(__dirname, '../../..')
const DOCS = join(DESKTOP, '..', '..', 'docs', 'banco-rejilla-cues.md')

// Every src/...:N or src/...:N-M, read from apps/desktop, whose file is missing or shorter.
function brokenCitations(text: string): string[] {
  return [...text.matchAll(/\bsrc\/[\w/.]+\.tsx?:(\d+)(?:-(\d+))?/g)].flatMap((m) => {
    const path = join(DESKTOP, m[0].slice(0, m[0].lastIndexOf(':')))
    const last = Number(m[2] ?? m[1])
    if (!existsSync(path)) return [m[0]]
    return readFileSync(path, 'utf8').split('\n').length < last ? [m[0]] : []
  })
}

describe('known gaps', () => {
  // A gap's mark must say what in the app knocks the recipe down, where, so the fix can start
  // there; a number alone says only that it fails. The reasons are public, so they cite only the
  // app's own sources, never the private engine's.
  it('names the file and line in the app behind every known gap', () => {
    for (const recipe of ALL)
      for (const [side, reason] of Object.entries(recipe.knownGap ?? {}))
        expect(reason, `${recipe.id} ${side}`).toMatch(/\bsrc\/[\w/]+\.tsx?:\d+/)
  })

  // A line that moved or a file that went makes the reason point at nothing, and nobody reads
  // a citation until the day it is needed.
  it('cites files that exist, at lines they have', () => {
    for (const recipe of ALL)
      for (const [side, reason] of Object.entries(recipe.knownGap ?? {}))
        expect(brokenCitations(reason), `${recipe.id} ${side}`).toEqual([])
  })

  it('cites files that exist, at lines they have, in the bench docs', () => {
    expect(brokenCitations(readFileSync(DOCS, 'utf8'))).toEqual([])
  })
})

const byId = (id: string): Recipe => {
  const recipe = ALL.find((r) => r.id === id)
  if (!recipe) throw new Error(`${id} is a recipe`)
  return recipe
}

// How far each true beat sits from the tempo printed on the record, counted from the first.
const offPrinted = (id: string) => {
  const recipe = byId(id)
  const beats = truths.get(id)?.beats ?? []
  return (bar: number) => beats[bar * 4].ms - beats[0].ms - (bar * 4 * 60000) / recipe.bpm
}

describe('the real cases', () => {
  // Symbol: the tempo climbs across the end of the break into the outro, then holds, so the
  // outro sits ~22 ms ahead all the way to the end, and the climb is a bend, not a step.
  it('speeds Symbol up through its last break and holds the outro ahead', () => {
    const off = offPrinted('splice-in-gap-and-late-outro')
    expect(Math.abs(off(96))).toBeLessThan(1)
    for (const bar of [110, 120, 127]) {
      expect(off(bar)).toBeLessThan(-18)
      expect(off(bar)).toBeGreaterThan(-26)
    }
    expect(byId('splice-in-gap-and-late-outro').tempo?.some((c) => c.kind === 'splice')).toBe(false)
    expect(byId('splice-in-gap-and-late-outro').expect.jumpAfterMaxMs).toBe(2)
  })

  // Blackhole: one instant step in the middle of a break, the kicks after it all 13 ms later.
  it('splices Blackhole once in its break and holds the step', () => {
    const off = offPrinted('splice-in-gap')
    expect(Math.abs(off(30))).toBeLessThan(1)
    for (const bar of [50, 70, 85]) expect(off(bar)).toBeCloseTo(13, 0)
  })

  // Rachel Auburn: the master wanders some 10 ms either side of the tempo on the record, back and
  // forth and centred on it, then its outro runs ahead.
  it('ripples the analog master around its printed tempo and speeds up its outro', () => {
    const off = offPrinted('analog-drift')
    const body = Array.from({ length: 89 }, (_, bar) => off(bar))
    const turns = body
      .slice(2)
      .filter((x, i) => Math.sign(x - body[i + 1]) !== Math.sign(body[i + 1] - body[i])).length
    expect(turns).toBeGreaterThanOrEqual(4)
    expect(Math.max(...body) - Math.min(...body)).toBeGreaterThan(12)
    expect(Math.max(...body.map(Math.abs))).toBeLessThan(25)
    expect(Math.abs(body.reduce((a, b) => a + b, 0) / body.length)).toBeLessThan(3)
    expect(off(103) - off(88)).toBeLessThan(-20)
  })

  // The silence recipe only tests silence while the first drop's 16-bar countdown lands inside
  // the file and before the sound; a tempo edit must not quietly move it out.
  it('lands the countdown of the early drop in the lead silence', () => {
    const recipe = byId('silence-then-early-drop')
    const truth = truths.get(recipe.id)
    if (!truth) throw new Error('silence-then-early-drop is in the core')
    const countdownMs = truth.drops[0] - (16 * 4 * 60000) / recipe.bpm
    expect(countdownMs).toBeGreaterThan(0)
    expect(countdownMs).toBeLessThan(truth.soundFromMs)
  })
})

describe('sweepOf', () => {
  const textbook = CORE_RECIPES.find((r) => r.id === 'textbook')
  if (!textbook) throw new Error('textbook is in the core')
  const variants = sweepOf(textbook)

  it('runs a recipe through every tempo, first beat offset and seed', () => {
    expect(variants).toHaveLength(5 * 3 * 3)
    expect(new Set(variants.map((r) => r.id)).size).toBe(variants.length)
    expect(new Set(variants.map((r) => r.bpm))).toEqual(new Set([124, 128, 138, 140, 150]))
    expect(new Set(variants.map((r) => r.firstBeatMs - textbook.firstBeatMs))).toEqual(
      new Set([0, 137, 411]),
    )
    expect(new Set(variants.map((r) => r.seed))).toEqual(new Set([1, 2, 3]))
  })

  // A part at another tempo is a ratio of the track's: swept to 124, a zone at 138.65 in a
  // 138.93 track must stay a slight slowdown, not become a jump to another track's tempo.
  it('keeps every tempo change in proportion to the swept tempo', () => {
    const eternity = CORE_RECIPES.find((r) => r.id === 'long-stretch-other-tempo')
    if (!eternity) throw new Error('long-stretch-other-tempo is in the core')
    const zoneOf = (r: typeof eternity) => r.tempo?.find((c) => c.kind === 'zone')
    const original = zoneOf(eternity)
    for (const variant of sweepOf(eternity)) {
      const zone = zoneOf(variant)
      if (zone?.kind !== 'zone' || original?.kind !== 'zone') throw new Error('zone kept')
      expect(zone.bpm / variant.bpm).toBeCloseTo(original.bpm / eternity.bpm, 9)
    }
  })
})
