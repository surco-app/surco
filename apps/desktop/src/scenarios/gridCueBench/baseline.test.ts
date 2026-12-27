import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { basicEngine } from '../../shared/autoCue/basic'
import { basicGridEngine } from '../../shared/gridEngine/basic'
import { fixtureGridEngine } from '../../shared/gridEngine/fixture'
import {
  type BenchRun,
  baselineJson,
  baselinePath,
  branchFiguresBeside,
  compareToBaseline,
  cueRunsOf,
  driftMessage,
  driftsByRecipe,
  gapProblems,
  heldDrifts,
  meetsExpectation,
  type RecipeRun,
  readBaseline,
  readPrivateGaps,
  runBench,
} from './baseline'
import type { CueMetrics } from './cueRun'
import type { BenchEngine } from './engines'
import type { GridMetrics } from './gridRun'
import type { Recipe } from './recipe'
import { CORE_RECIPES } from './recipes'

const grid = (over: Partial<GridMetrics> = {}): GridMetrics => ({
  before: 'fine',
  outcome: 'untouched',
  kept: true,
  errorBeforeMs: { p50: 0, p90: 0, max: 0 },
  errorAfterMs: null,
  missBeforeMs: { p50: 0, p90: 0, max: 0 },
  missAfterMs: null,
  jumpBeforeMs: 0,
  jumpAfterMs: null,
  barKept: null,
  savedWorse: false,
  secondPassMoves: false,
  own: null,
  ...over,
})

const saved = (p90: number, over: Partial<GridMetrics> = {}): GridMetrics =>
  grid({
    before: 'shifted',
    outcome: 'saved',
    kept: false,
    errorBeforeMs: { p50: 15, p90: 15, max: 15 },
    missBeforeMs: { p50: 15, p90: 15, max: 15 },
    errorAfterMs: { p50: p90, p90, max: p90 },
    missAfterMs: { p50: p90, p90, max: p90 },
    jumpBeforeMs: 0,
    jumpAfterMs: 0,
    barKept: true,
    ...over,
  })

// Left for review with the grid Auto would lay measured as if it were saved.
const laid = (
  review: NonNullable<GridMetrics['review']>,
  p90 = 2,
  over: Partial<GridMetrics> = {},
): GridMetrics => saved(p90, { outcome: 'review', review, kept: true, ...over })

const splitRun = (p90: number, over: Partial<GridMetrics> = {}): RecipeRun['grid'] => ({
  'zones-batch': laid('split', p90),
  'zones-editor': laid('split', p90, over),
})

const cues = (over: Partial<CueMetrics['cues']> = {}, perfect = true): CueMetrics => ({
  drops: { expected: 2, found: 2, right: 2, sure: 0, sureRight: 0 },
  cues: {
    expected: 4,
    exact: 4,
    otherBeat: 0,
    barsOff: { 8: 0, 16: 0, 32: 0 },
    inSilence: 0,
    extra: 0,
    missing: 0,
    offDownbeat: 0,
    outside: 0,
    ...over,
  },
  perfect,
})

const recipe = (id: string, over: Partial<Recipe> = {}): Recipe => ({
  id,
  bpm: 128,
  firstBeatMs: 250,
  sections: [{ kind: 'kicks', bars: 16 }],
  programGrid: { kind: 'shifted', ms: 15 },
  expect: { before: 'shifted', outcome: 'saved' },
  ...over,
})

const recipeRun = (id: string, over: Partial<RecipeRun> = {}): RecipeRun => ({
  id,
  grid: { 'zones-batch': saved(2), 'single-batch': saved(2) },
  cues: { 'mix-in/program/all': cues() },
  ...over,
})

const benchRun = (recipes: RecipeRun[], engine: BenchRun['engine'] = 'basic'): BenchRun => ({
  engine,
  recipes,
  summary: {
    gridP90Ms: 2,
    barKeptShare: 1,
    savedWorse: 0,
    wrongBefore: 0,
    wrongOutcome: 0,
    cuesExactShare: 1,
    cuesInSilence: 0,
    cuesExtra: 0,
    perfectTracks: 1,
  },
})

const RECIPES = [recipe('a'), recipe('b')]

describe('cueRunsOf', () => {
  const NEW_FLOWS = [
    'solo-drops',
    'frases-rekordbox',
    'despues-del-drop',
    'entrada-y-drop',
    'entrada-y-salida',
  ]
  const phrased = recipe('a', { phrases: [{ bar: 8, kind: 'chorus' }] })
  const keysOf = (r: Recipe, engine: 'basic' | 'brain') =>
    cueRunsOf(r, engine).map((o) => `${o.flowId}/${o.grid}/${o.accept}`)

  // The private engine's figures live in its own repo, so the flows shipped after Mix in run on
  // the public engine alone and the private file keeps the figures it has.
  it('runs the flows shipped after Mix in on the public engine only, on both grids', () => {
    const added = keysOf(phrased, 'basic').filter((k) => !keysOf(phrased, 'brain').includes(k))
    expect(added).toEqual(NEW_FLOWS.flatMap((id) => [`${id}/truth/all`, `${id}/program/all`]))
  })

  it('asks those runs, and only those, for a second Auto mark', () => {
    const asked = cueRunsOf(phrased, 'basic').filter((o) => o.secondPass)
    expect(asked.map((o) => o.flowId)).toEqual(NEW_FLOWS.flatMap((id) => [id, id]))
  })

  // The public engine proposes only from rekordbox phrases: on a recipe without them it places
  // nothing for any flow, and the runs would add only empty figures.
  it('leaves them out of a recipe with no phrases', () => {
    expect(keysOf(recipe('b'), 'basic')).toEqual(keysOf(recipe('b'), 'brain'))
  })
})

describe('compareToBaseline', () => {
  it('finds nothing between a run and itself', () => {
    const run = benchRun([recipeRun('a'), recipeRun('b')])
    expect(compareToBaseline(run, structuredClone(run), RECIPES)).toEqual([])
  })

  // The gate is a ratchet: a figure that gets worse by more than the slack fails it.
  it('calls a p90 that rises 2 ms worse', () => {
    const baseline = benchRun([recipeRun('a')])
    const run = benchRun([recipeRun('a', { grid: { 'zones-batch': saved(4) } })])
    const drifts = compareToBaseline(run, baseline, RECIPES)
    expect(drifts).toContainEqual({
      recipe: 'a',
      metric: 'grid.zones-batch.errorAfterMs.p90',
      was: 2,
      now: 4,
      kind: 'worse',
    })
  })

  // An improvement fails the gate too, so it is recorded in the commit that made it.
  it('calls a p90 that falls 2 ms better', () => {
    const baseline = benchRun([recipeRun('a', { grid: { 'zones-batch': saved(4) } })])
    const run = benchRun([recipeRun('a', { grid: { 'zones-batch': saved(2) } })])
    const drifts = compareToBaseline(run, baseline, RECIPES)
    expect(drifts.map((d) => [d.metric, d.kind])).toContainEqual([
      'grid.zones-batch.errorAfterMs.p90',
      'better',
    ])
    expect(drifts.every((d) => d.kind === 'better')).toBe(true)
  })

  // The detector moves a figure by hundredths between harmless edits; only past the slack is it
  // a change anyone should look at.
  it('lets a millisecond figure move within the slack', () => {
    const baseline = benchRun([recipeRun('a', { grid: { 'zones-batch': saved(2) } })])
    const run = benchRun([recipeRun('a', { grid: { 'zones-batch': saved(2.4) } })])
    expect(compareToBaseline(run, baseline, RECIPES)).toEqual([])
  })

  // A run keeps its figures as computed and the file keeps hundredths: a share the file rounded
  // is no change, a share that moves a hundredth is one.
  it('compares a figure that is not in ms at the hundredth the file keeps', () => {
    const share = (exact: number) =>
      benchRun([recipeRun('a', { cues: { 'mix-in/program/all': cues({ exact }) } })])
    expect(compareToBaseline(share(3.004), share(3), RECIPES)).toEqual([])
    expect(compareToBaseline(share(3.01), share(3), RECIPES)).toHaveLength(1)
  })

  it('calls any change in a count, however small', () => {
    const baseline = benchRun([recipeRun('a')])
    const run = benchRun([recipeRun('a', { cues: { 'mix-in/program/all': cues({ extra: 1 }) } })])
    expect(compareToBaseline(run, baseline, RECIPES)).toContainEqual({
      recipe: 'a',
      metric: 'cues.mix-in/program/all.cues.extra',
      was: 0,
      now: 1,
      kind: 'worse',
    })
  })

  // A verdict has no size: it is better when it reaches what a correct app says, worse when it
  // leaves it.
  it("judges a verdict by whether it comes closer to the recipe's expectation", () => {
    const right = benchRun([recipeRun('a')])
    const wrong = benchRun([
      recipeRun('a', { grid: { 'zones-batch': saved(2, { before: 'fine' }) } }),
    ])
    const metric = 'grid.zones-batch.before'
    const kindOf = (run: BenchRun, baseline: BenchRun) =>
      compareToBaseline(run, baseline, RECIPES).find((d) => d.metric === metric)?.kind
    expect(kindOf(wrong, right)).toBe('worse')
    expect(kindOf(right, wrong)).toBe('better')
  })

  it('always calls a save that now reads worse worse', () => {
    const baseline = benchRun([recipeRun('a')])
    const run = benchRun([
      recipeRun('a', { grid: { 'zones-batch': saved(2, { savedWorse: true }) } }),
    ])
    expect(compareToBaseline(run, baseline, RECIPES)).toContainEqual(
      expect.objectContaining({ metric: 'grid.zones-batch.savedWorse', kind: 'worse' }),
    )
  })

  // A recipe added without regenerating the baseline, or one removed, names
  // itself so the message can say which.
  it('names a recipe the baseline lacks as missing and one the run lacks as orphan', () => {
    const baseline = benchRun([recipeRun('a'), recipeRun('gone')])
    const run = benchRun([recipeRun('a'), recipeRun('new')])
    const drifts = compareToBaseline(run, baseline, RECIPES)
    expect(drifts).toContainEqual(expect.objectContaining({ recipe: 'new', kind: 'missing' }))
    expect(drifts).toContainEqual(expect.objectContaining({ recipe: 'gone', kind: 'orphan' }))
    expect(drifts).toHaveLength(2)
  })

  // The summary is what a reviewer reads first; a mean that moves must show in the gate too.
  it('calls a summary figure that moves', () => {
    const baseline = benchRun([recipeRun('a')])
    const run = benchRun([recipeRun('a')])
    run.summary = { ...run.summary, gridP90Ms: 4, perfectTracks: 0, cuesExtra: 0 }
    expect(compareToBaseline(run, baseline, RECIPES)).toEqual([
      { recipe: 'summary', metric: 'gridP90Ms', was: 2, now: 4, kind: 'worse' },
      { recipe: 'summary', metric: 'perfectTracks', was: 1, now: 0, kind: 'worse' },
    ])
  })

  it('ends its message with the script that regenerates the baseline', () => {
    const message = driftMessage([
      { recipe: 'new', metric: '*', was: '', now: '', kind: 'missing' },
    ])
    expect(message).toContain('new')
    expect(message.trimEnd().endsWith('npm run bench:update')).toBe(true)
  })
})

describe('before an update', () => {
  const drift = (recipe: string, kind: string, metric = 'cues.mix-in/program/all.cues.exact') =>
    ({ recipe, metric, was: 1, now: 2, kind }) as Parameters<typeof driftsByRecipe>[0][number]

  it('lists every drift it is about to accept under its recipe', () => {
    const text = driftsByRecipe([
      drift('a', 'worse'),
      drift('b', 'better'),
      drift('a', 'changed', 'grid.zones-batch.kept'),
    ])
    expect(text.split('\n')).toEqual([
      'a',
      '  cues.mix-in/program/all.cues.exact: 1 -> 2 (worse)',
      '  grid.zones-batch.kept: 1 -> 2 (changed)',
      'b',
      '  cues.mix-in/program/all.cues.exact: 1 -> 2 (better)',
    ])
  })

  // The gate cannot make anyone explain a worse figure on a recipe that still meets its
  // expectation or is already marked, and a regression can read as better or changed (a looser
  // audit flips a known gap and moves the rest the other way), so every figure that moved is
  // accepted on purpose, mark or not. Only a recipe or figure the baseline has never seen is new
  // and nothing to compare.
  it.each([['worse'], ['better'], ['changed'], ['orphan']] as const)(
    'holds back a %s figure',
    (kind) => {
      expect(heldDrifts([drift('a', kind), drift('new', 'missing', 'recipe')])).toEqual([
        drift('a', kind),
      ])
    },
  )

  it('lets through a recipe or figure the baseline does not have yet', () => {
    expect(heldDrifts([drift('new', 'missing', 'recipe'), drift('a', 'missing')])).toEqual([])
  })

  it('lets the summary move when only new recipes or figures moved it', () => {
    const summary = drift('summary', 'better', 'perfectTracks')
    expect(heldDrifts([summary, drift('new', 'missing', 'recipe')])).toEqual([])
    expect(heldDrifts([summary, drift('new', 'missing', 'recipe'), drift('a', 'changed')])).toEqual(
      [summary, drift('a', 'changed')],
    )
  })
})

describe('meetsExpectation', () => {
  it('meets a saved grid that lands within the tolerance', () => {
    expect(meetsExpectation(recipe('a'), recipeRun('a'), 'grid')).toEqual({ met: true, why: [] })
  })

  // A grid saved 20 ms off is not what a correct app leaves: saving is not enough.
  it('misses a grid saved further from the kicks than the tolerance', () => {
    const run = recipeRun('a', {
      grid: { 'zones-batch': saved(10.8, { missAfterMs: { p50: 2, p90: 2, max: 2 } }) },
    })
    const verdict = meetsExpectation(recipe('a'), run, 'grid')
    expect(verdict.met).toBe(false)
    expect(verdict.why.join(' ')).toContain('10.8')
  })

  // The file rounds to hundredths; the rule reads the figure as the run computed it.
  it('misses a grid saved a few thousandths over the tolerance', () => {
    const run = recipeRun('a', { grid: { 'zones-batch': saved(10.004) } })
    expect(meetsExpectation(recipe('a'), run, 'grid').met).toBe(false)
  })

  it('misses a grid that missed a true beat by more than the tolerance', () => {
    const run = recipeRun('a', {
      grid: { 'zones-batch': saved(2, { missAfterMs: { p50: 0, p90: 466.6, max: 469 } }) },
    })
    expect(meetsExpectation(recipe('a'), run, 'grid').met).toBe(false)
  })

  it('misses a saved grid that steps where the recipe allows only a bend', () => {
    const run = recipeRun('a', { grid: { 'zones-batch': saved(2, { jumpAfterMs: 30.5 }) } })
    const bent = recipe('a', { expect: { before: 'shifted', outcome: 'saved', jumpAfterMaxMs: 2 } })
    expect(meetsExpectation(bent, run, 'grid').met).toBe(false)
    expect(meetsExpectation(recipe('a'), run, 'grid').met).toBe(true)
  })

  it('misses a wrong verdict and a save that reads worse', () => {
    const wrong = recipeRun('a', { grid: { 'zones-batch': saved(2, { before: 'fine' }) } })
    const worse = recipeRun('a', { grid: { 'zones-batch': saved(2, { savedWorse: true }) } })
    expect(meetsExpectation(recipe('a'), wrong, 'grid').met).toBe(false)
    expect(meetsExpectation(recipe('a'), worse, 'grid').met).toBe(false)
  })

  // A DJ who presses Auto in the editor on a track that was fine is left with a worse grid, so a
  // save that reads worse misses whichever caller made it.
  it('misses a save that reads worse on any caller and names it', () => {
    const run = recipeRun('a', {
      grid: { 'zones-batch': saved(2), 'single-editor-0': saved(2, { savedWorse: true }) },
    })
    const verdict = meetsExpectation(recipe('a'), run, 'grid')
    expect(verdict.met).toBe(false)
    expect(verdict.why.join(' ')).toContain('single-editor-0')
  })

  // A recipe set aside for the split must not start going to review for another reason unseen.
  it('misses a review for another reason than the one the recipe expects', () => {
    const split = recipe('a', { expect: { before: 'shifted', outcome: 'review', review: 'split' } })
    const run = recipeRun('a', {
      grid: {
        'zones-batch': laid('noBetter'),
        'zones-editor': laid('split', 2),
      },
    })
    const verdict = meetsExpectation(split, run, 'grid')
    expect(verdict.met).toBe(false)
    expect(verdict.why.join(' ')).toContain('noBetter')
    expect(meetsExpectation(split, recipeRun('a', { grid: splitRun(2) }), 'grid').met).toBe(true)
  })

  // The batch leaves the split for the DJ, and one Save writes the grid the editor laid: that
  // grid is held to the tolerance and the step a saved one is.
  it('holds the split the editor lays to what a saved grid must meet', () => {
    const split = recipe('a', {
      expect: { before: 'shifted', outcome: 'review', review: 'split', jumpAfterMaxMs: 2 },
    })
    const far = meetsExpectation(split, recipeRun('a', { grid: splitRun(19.9) }), 'grid')
    expect(far.met).toBe(false)
    expect(far.why.join(' ')).toContain('19.9')
    const stepped = recipeRun('a', { grid: splitRun(2, { jumpAfterMs: 30.5 }) })
    expect(meetsExpectation(split, stepped, 'grid').met).toBe(false)
    const missing = recipeRun('a', { grid: { 'zones-batch': laid('split', 2) } })
    expect(meetsExpectation(split, missing, 'grid').met).toBe(false)
  })

  it('reads only the reference caller for the rest of the rule', () => {
    const run = recipeRun('a', { grid: { 'zones-batch': saved(2), 'single-batch': saved(20) } })
    expect(meetsExpectation(recipe('a'), run, 'grid').met).toBe(true)
  })

  it("holds Auto mark to the recipe's cue expectation", () => {
    const marked = recipe('a', {
      expect: { before: 'shifted', outcome: 'saved', cues: { perfect: true, inSilence: 0 } },
    })
    const inSilence = recipeRun('a', {
      cues: { 'mix-in/program/all': cues({ inSilence: 1 }, false) },
    })
    expect(meetsExpectation(marked, recipeRun('a'), 'cues').met).toBe(true)
    expect(meetsExpectation(marked, inSilence, 'cues')).toEqual({
      met: false,
      why: expect.arrayContaining([expect.stringContaining('inSilence')]),
    })
  })

  // My flow runs only where there is silence before the music, to see its start cue land on
  // the first beat that sounds; there it is held to the same expectation as the default flow.
  it('holds My flow to the cue expectation where it ran', () => {
    const marked = recipe('a', {
      expect: { before: 'shifted', outcome: 'saved', cues: { perfect: true, inSilence: 0 } },
    })
    const startInSilence = recipeRun('a', {
      cues: { 'mix-in/program/all': cues(), 'mine/program/all': cues({ inSilence: 1 }, false) },
    })
    expect(meetsExpectation(marked, startInSilence, 'cues')).toEqual({
      met: false,
      why: [
        'mine/program/all: perfect false, expected true',
        'mine/program/all: inSilence 1, expected 0',
      ],
    })
  })

  it('meets the cue side of a recipe that expects nothing of Auto mark', () => {
    const run = recipeRun('a', { cues: { 'mix-in/program/all': cues({ extra: 3 }, false) } })
    expect(meetsExpectation(recipe('a'), run, 'cues').met).toBe(true)
  })
})

describe('gapProblems', () => {
  const failing = recipeRun('a', { grid: { 'zones-batch': saved(10.8) } })

  it('asks for a reason where a recipe misses and carries no mark', () => {
    const problems = gapProblems([recipe('a')], benchRun([failing]))
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('a')
    expect(problems[0]).toContain('knownGap.grid')
  })

  it('asks to remove the mark where a known gap now meets its expectation', () => {
    const marked = recipe('a', { knownGap: { grid: 'the audit folds it (beatGrid.ts:381)' } })
    const problems = gapProblems([marked], benchRun([recipeRun('a')]))
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatch(/remove knownGap\.grid/)
  })

  it('accepts a known gap that still misses', () => {
    const marked = recipe('a', { knownGap: { grid: 'the audit folds it (beatGrid.ts:381)' } })
    expect(gapProblems([marked], benchRun([failing]))).toEqual([])
  })

  // The two engines differ and the private engine's reasons stay in its own repo, so its marks
  // come from that file; the grid is judged once, on the public run, as it does not depend on
  // the engine.
  it("reads the private engine's marks from its own file and the grid mark only once", () => {
    const marked = recipe('a', {
      expect: { before: 'shifted', outcome: 'saved', cues: { perfect: true, inSilence: 0 } },
    })
    const gaps = { a: 'misses a drop (engine.rs:1)' }
    const brainMiss = recipeRun('a', {
      grid: { 'zones-batch': saved(10.8) },
      cues: { 'mix-in/program/all': cues({ exact: 2 }, false) },
    })
    expect(gapProblems([marked], benchRun([brainMiss], 'brain'), gaps)).toEqual([])
    expect(gapProblems([marked], benchRun([brainMiss], 'brain'))[0]).toMatch(
      /add its entry in brain\/bench-gaps\.json/,
    )
    expect(gapProblems([marked], benchRun([recipeRun('a')], 'brain'), gaps)[0]).toMatch(
      /remove its entry in brain\/bench-gaps\.json/,
    )
  })

  it('names an entry of the private file that is no recipe', () => {
    const problems = gapProblems([recipe('a')], benchRun([recipeRun('a')], 'brain'), {
      gone: 'a reason (engine.rs:1)',
    })
    expect(problems).toEqual(['gone: not a recipe; remove its entry in brain/bench-gaps.json'])
  })
})

// A checkout with the private engine but without its two files is one where nobody ran the
// update yet: the gate says what to run, not that a file is not there.
describe('reading the committed files', () => {
  const root = mkdtempSync(join(tmpdir(), 'bench-files-'))
  mkdirSync(join(root, 'brain'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  it("names the update script when the private engine's baseline is not there", () => {
    expect(() => readBaseline('brain', root, 'main')).toThrow(/npm run bench:update/)
  })

  it('names the update script, the path and the shape when the gaps file is not there', () => {
    expect(() => readPrivateGaps(root)).toThrow(/npm run bench:update/)
    expect(() => readPrivateGaps(root)).toThrow(join(root, 'brain', 'bench-gaps.json'))
    expect(() => readPrivateGaps(root)).toThrow(/recipe id/)
  })
})

// The private engine is one checkout shared by every worktree, so its figures are kept per
// branch: a thread that accepts new figures on its branch leaves main's and every other
// thread's as they were, and a branch that accepted none reads main's.
describe("the private engine's figures per branch", () => {
  const root = mkdtempSync(join(tmpdir(), 'bench-branches-'))
  const baselines = join(root, 'brain', 'baselines')
  mkdirSync(baselines, { recursive: true })
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  const figures = (engine: string) => JSON.stringify({ engine, recipes: [], summary: {} })
  writeFileSync(join(baselines, 'main.json'), figures('main'))
  writeFileSync(join(baselines, 'auto-ui-flujos.json'), figures('branch'))

  it('writes a branch to its own file, a slash in its name kept out of the path', () => {
    expect(baselinePath('brain', root, 'auto-ui-flujos')).toBe(
      join(baselines, 'auto-ui-flujos.json'),
    )
    expect(baselinePath('brain', root, 'fix/grid')).toBe(join(baselines, 'fix-grid.json'))
  })

  // A copy of the app outside git, with the private engine beside it, has no branch to ask.
  it("reads main's figures where git cannot name a branch", () => {
    expect(baselinePath('brain', root)).toBe(join(baselines, 'main.json'))
  })

  it("reads a branch's own figures, and main's for a branch that accepted none", () => {
    expect(readBaseline('brain', root, 'auto-ui-flujos').engine).toBe('branch')
    expect(readBaseline('brain', root, 'zonas-sin-salto').engine).toBe('main')
  })

  it('names on main the branches whose figures it may have merged, and on a branch none', () => {
    expect(branchFiguresBeside(root, 'main')).toMatch(/auto-ui-flujos\.json/)
    expect(branchFiguresBeside(root, 'main')).toMatch(/main\.json/)
    expect(branchFiguresBeside(root, 'auto-ui-flujos')).toBe('')
  })
})

describe('baselineJson', () => {
  // Two runs on different days must give the same bytes, and a reviewer reads its diff.
  it('sorts recipes by id, orders keys and rounds to hundredths', () => {
    const run = benchRun([
      recipeRun('b', { grid: { 'zones-batch': saved(2.123456) } }),
      recipeRun('a'),
    ])
    const shuffled = benchRun([
      recipeRun('a', { grid: { 'single-batch': saved(2), 'zones-batch': saved(2) } }),
      recipeRun('b', { grid: { 'zones-batch': saved(2.12) } }),
    ])
    const json = baselineJson(run)
    expect(json).toBe(baselineJson(shuffled))
    expect(json.indexOf('"id": "a"')).toBeLessThan(json.indexOf('"id": "b"'))
    expect(json).toContain('"p90": 2.12')
    expect(json).not.toContain('2.1234')
    expect(json.endsWith('\n')).toBe(true)
  })

  // biome formats every JSON file under src: a list of plain values stays on one line there.
  it('writes a list of plain values on one line', () => {
    const own = { p90: 1, barRight: true, signals: null }
    const signals = {
      phaseScore: 1,
      slopeMsPerMin: 0,
      kickWindows: 4,
      heardShare: 1,
      spreadP50Ms: 0,
      spreadP90Ms: 0,
      spreadMaxMs: 0,
      kickReturns: [1, 0, 0, 0],
    }
    const run = benchRun([
      recipeRun('a', { grid: { 'zones-batch': saved(2, { own: { ...own, signals } }) } }),
    ])
    expect(baselineJson(run)).toContain('"kickReturns": [1, 0, 0, 0],')
    expect(JSON.parse(baselineJson(run))).toEqual(run)
  })
})

// The grid is run with each engine's grid engine, and costs the bench its CPU: two engines that
// lay the grid with the very same one carry one run of it, while one that lays it otherwise is
// measured on its own.
describe('runBench with grid engines', () => {
  const short = CORE_RECIPES.filter((r) => r.id === 'clean-180')
  const engine = (name: BenchEngine['name'], grid: BenchEngine['grid']): BenchEngine => ({
    name,
    engine: basicEngine,
    grid,
  })

  it('runs the grid once for engines that share a grid engine, and apart for one that does not', async () => {
    const shared = await runBench(short, [
      engine('basic', basicGridEngine),
      engine('brain', basicGridEngine),
    ])
    expect(shared[1].recipes[0].grid).toBe(shared[0].recipes[0].grid)
    const apart = await runBench(short, [
      engine('basic', basicGridEngine),
      engine('brain', fixtureGridEngine),
    ])
    expect(apart[1].recipes[0].grid).not.toBe(apart[0].recipes[0].grid)
    expect(apart[0].recipes[0].grid).toEqual(shared[0].recipes[0].grid)
  }, 120_000)
})
