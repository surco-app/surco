import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  AFTER_THE_DROP,
  DEFAULT_CUE_FLOW_ID,
  DROPS_ONLY,
  MIX_IN,
  MIX_IN_3X64,
  MIX_IN_32,
  MY_FLOW_ID,
  REKORDBOX_PHRASES,
  START_AND_DROP,
  START_AND_END,
} from '../../shared/cueFlows'
import { DEFAULT_CUE_GRID_TOLERANCE } from '../../shared/cueGrid'
import type { GridEngine } from '../../shared/gridEngine/engine'
import { type CueMetrics, type CueRunOptions, runCues } from './cueRun'
import type { BenchEngine } from './engines'
import { type GridMetrics, type GridRunOptions, runGrid } from './gridRun'
import type { Recipe, RecipeExpectation } from './recipe'
import { synthTrack } from './synth'

export interface RecipeRun {
  id: string
  grid: Record<string, GridMetrics>
  cues: Record<string, CueMetrics>
}
interface BenchSummary {
  gridP90Ms: number
  barKeptShare: number
  savedWorse: number
  wrongBefore: number
  wrongOutcome: number
  cuesExactShare: number
  cuesInSilence: number
  cuesExtra: number
  perfectTracks: number
}
export interface BenchRun {
  engine: BenchEngine['name']
  recipes: RecipeRun[]
  summary: BenchSummary
}
// 'changed' is a figure with no better side, such as how many drops the truth has.
type Drift = {
  recipe: string
  metric: string
  was: number | string
  now: number | string
  kind: 'worse' | 'better' | 'changed' | 'missing' | 'orphan'
}
interface Verdict {
  met: boolean
  why: string[]
}

// Far under what anyone hears and the app's finest tolerance, and over the hundredths the
// baseline file keeps.
const DRIFT_SLACK_MS = 0.5
const BENCH_UPDATE = 'npm run bench:update'
const DESKTOP = resolve(__dirname, '../../..')
const MAIN = 'main'
// The worktree's branch; a detached checkout (a release gate) and a copy outside git read
// main's figures.
const currentBranch = (root: string): string => {
  try {
    const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim()
    return branch === 'HEAD' ? MAIN : branch
  } catch {
    return MAIN
  }
}
const branchFigures = (root: string): string => join(root, 'brain', 'baselines')
// The public engine's figures live with the bench; the private engine's live in its own repo,
// since its figures say how it hears drops. That repo is one checkout every worktree shares, so
// they are kept per branch: one written by a thread on its branch would otherwise fail main's
// gate and every other thread's until that branch is merged.
export const baselinePath = (
  engine: BenchEngine['name'],
  root: string = DESKTOP,
  branch?: string,
): string =>
  engine === 'basic'
    ? join(root, 'src', 'scenarios', 'gridCueBench', 'baseline.json')
    : join(branchFigures(root), `${(branch ?? currentBranch(root)).replaceAll('/', '-')}.json`)
const PRIVATE_GAPS = 'brain/bench-gaps.json'
const privateGapsPath = (root: string = DESKTOP): string => join(root, PRIVATE_GAPS)

// A branch that accepted no figures of its own holds main's.
export function readBaseline(
  engine: BenchEngine['name'],
  root: string = DESKTOP,
  branch?: string,
): BenchRun {
  const own = baselinePath(engine, root, branch)
  const path = existsSync(own) ? own : baselinePath(engine, root, MAIN)
  if (!existsSync(path))
    throw new Error(`${path} is not there: write it with ${BENCH_UPDATE} from apps/desktop`)
  return JSON.parse(readFileSync(path, 'utf8'))
}

// Said when the private figures move on main: a merged branch that accepted its own leaves them
// in its file, to be taken as main's once they are the ones main now gives.
export function branchFiguresBeside(root: string = DESKTOP, branch?: string): string {
  if ((branch ?? currentBranch(root)) !== MAIN || !existsSync(branchFigures(root))) return ''
  const files = readdirSync(branchFigures(root)).filter((f) => f.endsWith('.json'))
  return `Each branch keeps its own private figures in ${branchFigures(root)} (${files.join(', ')}): if a merged branch accepted these, copy its file over main.json.`
}

export function readPrivateGaps(root: string = DESKTOP): Record<string, string> {
  const path = privateGapsPath(root)
  if (!existsSync(path))
    throw new Error(
      `${path} is not there: run ${BENCH_UPDATE} from apps/desktop, then write in it, as {"recipe id": "the reason it misses, with file:line"}, every recipe the private engine misses`,
    )
  return JSON.parse(readFileSync(path, 'utf8'))
}
// The batch with zones is how most tracks get their grid fixed (rekordbox, every track at once),
// and the default flow on the program's own grid, every proposal accepted, is what Auto mark
// does to a new track: those two are what a recipe's expectation speaks of.
const REFERENCE_GRID = 'zones-batch'
const REFERENCE_CUES = `${DEFAULT_CUE_FLOW_ID}/program/all`
// My flow is the one shipped flow with a first-beat rule, kept for users who still use it, and
// that rule is the only one that reads where the sound starts, so it runs, as Auto mark runs
// it, where the music starts after silence.
const START_CUES = `${MY_FLOW_ID}/program/all`

// The two callers as they are today, with zones as rekordbox and with one tempo as Traktor and
// Engine, and the editor's playhead at the start and in the middle, since the editor fits there.
function gridVariants(durationMs: number, toleranceMs: number): Record<string, GridRunOptions> {
  return {
    'zones-batch': { zones: true, caller: 'batch', toleranceMs },
    'zones-editor': { zones: true, caller: 'editor', toleranceMs },
    'single-batch': { zones: false, caller: 'batch', toleranceMs },
    'single-editor-0': { zones: false, caller: 'editor', atMs: 0, toleranceMs },
    'single-editor-mid': { zones: false, caller: 'editor', atMs: durationMs / 2, toleranceMs },
  }
}

// The three Mix in flows the baseline and the recipes' hand-written cues were measured on.
const CUE_RUNS: CueRunOptions[] = [MIX_IN, MIX_IN_32, MIX_IN_3X64].flatMap((flow) =>
  (['truth', 'program'] as const).flatMap((grid) =>
    (['sure', 'all'] as const).map((accept) => ({ flowId: flow.id, grid, accept })),
  ),
)
// The flows shipped after them run on the public engine alone: the private engine's figures live
// in its own repo and keep the ones they have. That engine never calls a proposal sure, so only
// 'all' places anything, and it proposes only from rekordbox phrases, so only a recipe with them
// gets these runs. Each asks for a second Auto mark, which must change nothing.
const NEW_FLOW_RUNS: CueRunOptions[] = [
  DROPS_ONLY,
  REKORDBOX_PHRASES,
  AFTER_THE_DROP,
  START_AND_DROP,
  START_AND_END,
].flatMap((flow) =>
  (['truth', 'program'] as const).map((grid) => ({
    flowId: flow.id,
    grid,
    accept: 'all' as const,
    secondPass: true,
  })),
)
export const cueRunsOf = (recipe: Recipe, engine: BenchEngine['name']): CueRunOptions[] => [
  ...CUE_RUNS,
  ...(recipe.leadSilenceMs
    ? [{ flowId: MY_FLOW_ID, grid: 'program' as const, accept: 'all' as const }]
    : []),
  ...(engine === 'basic' && recipe.phrases ? NEW_FLOW_RUNS : []),
]

const hundredths = (x: number): number => Math.round(x * 100) / 100 + 0

// The file keeps figures to the hundredth, so a reviewer reads them and two runs give the same
// bytes; a run keeps them as computed, and the expectation is judged on those.
function rounded<T>(value: T): T {
  if (typeof value === 'number') return hundredths(value) as T
  if (Array.isArray(value)) return value.map(rounded) as T
  if (value !== null && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rounded(v)])) as T
  return value
}

const finalP90 = (m: GridMetrics): number | undefined =>
  (m.outcome === 'saved' ? m.errorAfterMs : m.errorBeforeMs)?.p90

function summaryOf(recipes: Recipe[], runs: RecipeRun[]): BenchSummary {
  const expectOf = new Map(recipes.map((r) => [r.id, r.expect]))
  const reference = runs.flatMap((r) => {
    const m = r.grid[REFERENCE_GRID]
    const expect = expectOf.get(r.id)
    return m && expect ? [{ m, expect }] : []
  })
  const p90s = reference.flatMap(({ m }) => finalP90(m) ?? [])
  const bars = reference.flatMap(({ m }) => (m.barKept === null ? [] : [m.barKept]))
  const marked = runs.flatMap((r) => r.cues[REFERENCE_CUES] ?? [])
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
  const expected = sum(marked.map((c) => c.cues.expected))
  return {
    // The mean, not a percentile: one recipe going badly wrong must move it.
    gridP90Ms: p90s.length ? sum(p90s) / p90s.length : 0,
    barKeptShare: bars.length ? bars.filter(Boolean).length / bars.length : 0,
    savedWorse: sum(runs.map((r) => Object.values(r.grid).filter((m) => m.savedWorse).length)),
    wrongBefore: reference.filter(({ m, expect }) => m.before !== expect.before).length,
    wrongOutcome: reference.filter(({ m, expect }) => m.outcome !== expect.outcome).length,
    cuesExactShare: expected ? sum(marked.map((c) => c.cues.exact)) / expected : 0,
    cuesInSilence: sum(marked.map((c) => c.cues.inSilence)),
    cuesExtra: sum(marked.map((c) => c.cues.extra)),
    perfectTracks: marked.filter((c) => c.perfect).length,
  }
}

// One track at a time, each synthesized once, and a long track is let go before the next. The
// grid is run once for each grid engine, and engines that share one carry the same grid run.
export async function runBench(
  recipes: Recipe[],
  engines: BenchEngine[],
  toleranceMs: number = DEFAULT_CUE_GRID_TOLERANCE,
): Promise<BenchRun[]> {
  const sorted = [...recipes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const runs = engines.map((): RecipeRun[] => [])
  for (const recipe of sorted) {
    const track = synthTrack(recipe)
    const grids = new Map<GridEngine, Record<string, GridMetrics>>()
    for (const [i, { name, engine, grid: gridEngine }] of engines.entries()) {
      let grid = grids.get(gridEngine)
      if (!grid) {
        const variants = gridVariants(track.truth.durationMs, toleranceMs)
        const ran: Record<string, GridMetrics> = {}
        for (const [variant, options] of Object.entries(variants))
          ran[variant] = await runGrid(track, recipe, options, gridEngine)
        grids.set(gridEngine, ran)
        grid = ran
      }
      const cues: Record<string, CueMetrics> = {}
      for (const options of cueRunsOf(recipe, name))
        cues[`${options.flowId}/${options.grid}/${options.accept}`] = runCues(
          track,
          recipe,
          engine,
          options,
        )
      runs[i].push({ id: recipe.id, grid, cues })
    }
  }
  return engines.map(({ name }, i) => ({
    engine: name,
    recipes: runs[i],
    summary: summaryOf(recipes, runs[i]),
  }))
}

type Figure = number | string | boolean | null

function figuresOf(value: unknown, path: string[] = [], out = new Map<string, Figure>()) {
  if (value !== null && typeof value === 'object')
    for (const [k, v] of Object.entries(value)) figuresOf(v, [...path, k], out)
  else out.set(path.join('.'), value as Figure)
  return out
}

const UP_BETTER = new Set([
  'barKeptShare',
  'cuesExactShare',
  'perfectTracks',
  'exact',
  'found',
  'right',
  'sureRight',
  'perfect',
  'barKept',
  'barRight',
])
const UP_WORSE = new Set([
  'otherBeat',
  '8',
  '16',
  '32',
  'inSilence',
  'extra',
  'missing',
  'offDownbeat',
  'outside',
  'savedWorse',
  'secondPassMoves',
  'secondPassChanges',
  'wrongBefore',
  'wrongOutcome',
  'cuesInSilence',
  'cuesExtra',
])

// Every figure in milliseconds is a distance from the truth, except Surco's own grid's signals,
// which are noted without a verdict.
const inMs = (path: string[]): boolean =>
  !path.includes('signals') &&
  (path.some((p) => p.endsWith('Ms')) || (path.at(-2) === 'own' && path.at(-1) === 'p90'))

function directionOf(path: string[]): 'upBetter' | 'upWorse' | null {
  if (path.includes('signals')) return null
  const leaf = path.at(-1) ?? ''
  if (UP_BETTER.has(leaf)) return 'upBetter'
  if (UP_WORSE.has(leaf) || inMs(path)) return 'upWorse'
  return null
}

function verdictKind(path: string[], was: Figure, now: Figure, recipe?: Recipe): Drift['kind'] {
  const [side, variant, field] = path
  if (side !== 'grid' || variant !== REFERENCE_GRID || !recipe) return 'changed'
  if (field !== 'before' && field !== 'outcome') return 'changed'
  const wanted = recipe.expect[field]
  if (now === wanted) return 'better'
  if (was === wanted) return 'worse'
  return 'changed'
}

function driftKind(path: string[], was: Figure, now: Figure, recipe?: Recipe): Drift['kind'] {
  if (typeof was === 'string' || typeof now === 'string') return verdictKind(path, was, now, recipe)
  if (was === null || now === null) return 'changed'
  const direction = directionOf(path)
  if (direction === null) return 'changed'
  const up = Number(now) > Number(was)
  return up === (direction === 'upBetter') ? 'better' : 'worse'
}

// The baseline holds hundredths and a run holds the figures as computed, so any other figure is
// compared at the hundredth the file keeps.
function moved(path: string[], was: Figure, now: Figure): boolean {
  if (typeof was === 'number' && typeof now === 'number')
    return inMs(path) ? Math.abs(now - was) > DRIFT_SLACK_MS : hundredths(now) !== hundredths(was)
  return was !== now
}

const shown = (x: Figure | undefined): number | string =>
  typeof x === 'number' || typeof x === 'string' ? x : String(x)

export function compareToBaseline(run: BenchRun, baseline: BenchRun, recipes: Recipe[]): Drift[] {
  const recipeOf = new Map(recipes.map((r) => [r.id, r]))
  const was = new Map(baseline.recipes.map((r) => [r.id, r]))
  const now = new Map(run.recipes.map((r) => [r.id, r]))
  const drifts: Drift[] = []
  const summaryWas = figuresOf(baseline.summary)
  for (const [metric, value] of figuresOf(run.summary)) {
    const old = summaryWas.get(metric) ?? null
    if (moved([metric], old, value))
      drifts.push({
        recipe: 'summary',
        metric,
        was: shown(old),
        now: shown(value),
        kind: driftKind([metric], old, value),
      })
  }
  for (const [id, current] of now) {
    const previous = was.get(id)
    if (!previous) {
      drifts.push({ recipe: id, metric: 'recipe', was: '', now: '', kind: 'missing' })
      continue
    }
    const before = figuresOf({ grid: previous.grid, cues: previous.cues })
    const after = figuresOf({ grid: current.grid, cues: current.cues })
    for (const [metric, value] of after) {
      const path = metric.split('.')
      if (!before.has(metric))
        drifts.push({ recipe: id, metric, was: '', now: shown(value), kind: 'missing' })
      else if (moved(path, before.get(metric) ?? null, value)) {
        const old = before.get(metric) ?? null
        const kind = driftKind(path, old, value, recipeOf.get(id))
        drifts.push({ recipe: id, metric, was: shown(old), now: shown(value), kind })
      }
    }
    for (const [metric, value] of before)
      if (!after.has(metric))
        drifts.push({ recipe: id, metric, was: shown(value), now: '', kind: 'orphan' })
  }
  for (const id of was.keys())
    if (!now.has(id))
      drifts.push({ recipe: id, metric: 'recipe', was: '', now: '', kind: 'orphan' })
  return drifts
}

export function driftMessage(drifts: Drift[]): string {
  const lines = drifts.map((d) =>
    d.metric === 'recipe'
      ? `${d.recipe}: ${d.kind === 'missing' ? 'not in the baseline' : 'in the baseline only'} (${d.kind})`
      : `${d.recipe} ${d.metric}: ${d.was} -> ${d.now} (${d.kind})`,
  )
  return [
    ...lines,
    'A figure moved: if the change is meant, regenerate the baseline with',
    BENCH_UPDATE,
  ].join('\n')
}

// What an update is about to accept, recipe by recipe, so nothing enters the baseline unread.
export function driftsByRecipe(drifts: Drift[]): string {
  const recipes = [...new Set(drifts.map((d) => d.recipe))]
  return recipes
    .flatMap((recipe) => [
      recipe,
      ...drifts
        .filter((d) => d.recipe === recipe)
        .map((d) => `  ${d.metric}: ${d.was} -> ${d.now} (${d.kind})`),
    ])
    .join('\n')
}

// The gate does not make anyone explain a worse figure on a recipe that still meets its
// expectation or is already marked, and a regression can read as better or changed: a looser
// audit flips a known gap and every other figure it moves reads better. So an update holds every
// figure that moved, mark or not, until it is accepted on purpose. A recipe or figure the
// baseline has never seen is new, and the summary may move with it as long as nothing else did.
export function heldDrifts(drifts: Drift[]): Drift[] {
  const onlyNew = drifts.every((d) => d.recipe === 'summary' || d.kind === 'missing')
  return drifts.filter((d) => d.kind !== 'missing' && (d.recipe !== 'summary' || !onlyNew))
}

// Where the editor lays a split of a grid of one tempo, as rekordbox does.
const SPLIT_GRID = 'zones-editor'

// A grid saved 20 ms off the kicks is not what a correct app leaves: it must land within the
// app's default tolerance, both ways, and not step where the audio only bends.
function landed(m: GridMetrics, expect: RecipeExpectation, label: string): string[] {
  const tolerance = DEFAULT_CUE_GRID_TOLERANCE
  const error = m.errorAfterMs?.p90
  const miss = m.missAfterMs?.p90
  const most = expect.jumpAfterMaxMs
  return [
    ...(error === undefined || error > tolerance
      ? [`${label}error p90 after ${error ?? 'none'} ms, over ${tolerance}`]
      : []),
    ...(miss === undefined || miss > tolerance
      ? [`${label}miss p90 after ${miss ?? 'none'} ms, over ${tolerance}`]
      : []),
    ...(most !== undefined && (m.jumpAfterMs ?? 0) > most
      ? [`${label}jump after ${m.jumpAfterMs} ms, over ${most}`]
      : []),
  ]
}

function gridVerdict(recipe: Recipe, variants: Record<string, GridMetrics>): Verdict {
  // Whichever caller saves it, a grid worse than the one it replaced is a grid the DJ must undo.
  const worse = Object.entries(variants)
    .filter(([, v]) => v.savedWorse)
    .map(([name]) => `${name} saves a grid that reads worse than the one it replaced`)
  const m = variants[REFERENCE_GRID]
  if (!m) return { met: false, why: [`no ${REFERENCE_GRID} run`, ...worse] }
  const { expect } = recipe
  const why: string[] = []
  if (m.before !== expect.before) why.push(`before ${m.before}, expected ${expect.before}`)
  if (m.outcome !== expect.outcome) why.push(`outcome ${m.outcome}, expected ${expect.outcome}`)
  if (expect.review !== undefined && m.review !== expect.review)
    why.push(`review ${m.review ?? 'none'}, expected ${expect.review}`)
  why.push(...worse)
  if (m.outcome === 'saved') why.push(...landed(m, expect, ''))
  // The batch leaves the split to the DJ, and one Save in the editor writes the grid Auto laid
  // there, so that grid is held to what a saved one must meet.
  if (expect.review === 'split') {
    const laid = variants[SPLIT_GRID]
    why.push(...(laid ? landed(laid, expect, `${SPLIT_GRID} `) : [`no ${SPLIT_GRID} run`]))
  }
  return { met: why.length === 0, why }
}

function cueVerdict(recipe: Recipe, runs: Record<string, CueMetrics>): Verdict {
  const wanted = recipe.expect.cues
  if (!wanted) return { met: true, why: [] }
  const m = runs[REFERENCE_CUES]
  if (!m) return { met: false, why: [`no ${REFERENCE_CUES} run`] }
  const judged: [string, CueMetrics][] = [['', m]]
  const start = runs[START_CUES]
  if (start) judged.push([`${START_CUES}: `, start])
  const why = judged.flatMap(([label, c]) => [
    ...(c.perfect !== wanted.perfect
      ? [`${label}perfect ${c.perfect}, expected ${wanted.perfect}`]
      : []),
    ...(c.cues.inSilence !== wanted.inSilence
      ? [`${label}inSilence ${c.cues.inSilence}, expected ${wanted.inSilence}`]
      : []),
  ])
  return { met: why.length === 0, why }
}

// Whether the app meets what the recipe says a correct app does. The cue side is the engine's
// whose run this is.
export function meetsExpectation(recipe: Recipe, run: RecipeRun, side: 'grid' | 'cues'): Verdict {
  return side === 'grid' ? gridVerdict(recipe, run.grid) : cueVerdict(recipe, run.cues)
}

type GapField = keyof NonNullable<Recipe['knownGap']>

// A known gap that now meets its expectation must lose its mark, so the fix is recorded; a miss
// without a mark must gain one with its reason, so no failure passes unexplained. The grid does
// not depend on the engine and is judged on the public run. The private engine's marks are the
// entries of brain/bench-gaps.json, recipe id to reason, kept in its own repo.
export function gapProblems(
  recipes: Recipe[],
  run: BenchRun,
  privateGaps: Record<string, string> = {},
): string[] {
  const where = (field: GapField | null) =>
    field ? `knownGap.${field}` : `its entry in ${PRIVATE_GAPS}`
  const sides: [GapField | null, 'grid' | 'cues'][] =
    run.engine === 'basic'
      ? [
          ['grid', 'grid'],
          ['cuesBasic', 'cues'],
        ]
      : [[null, 'cues']]
  const runOf = new Map(run.recipes.map((r) => [r.id, r]))
  const strays =
    run.engine === 'basic'
      ? []
      : Object.keys(privateGaps)
          .filter((id) => !recipes.some((r) => r.id === id))
          .map((id) => `${id}: not a recipe; remove ${where(null)}`)
  return [
    ...strays,
    ...recipes.flatMap((recipe) => {
      const recipeRun = runOf.get(recipe.id)
      if (!recipeRun) return []
      return sides.flatMap(([field, side]) => {
        const { met, why } = meetsExpectation(recipe, recipeRun, side)
        const mark = field ? recipe.knownGap?.[field] : privateGaps[recipe.id]
        if (met && mark) return [`${recipe.id}: meets its expectation now; remove ${where(field)}`]
        if (!met && !mark)
          return [
            `${recipe.id}: misses its expectation (${why.join('; ')}); add ${where(field)} with the reason`,
          ]
        return []
      })
    }),
  ]
}

// Keys in one order whatever order a run built them in, and a list of plain values on one line
// as the repo's formatter writes it, so the file it writes is the file biome keeps.
function canonicalJson(value: unknown, indent = ''): string {
  const inner = `${indent}  `
  if (Array.isArray(value)) {
    if (value.every((v) => v === null || typeof v !== 'object'))
      return `[${value.map((v) => JSON.stringify(v)).join(', ')}]`
    return `[\n${value.map((v) => inner + canonicalJson(v, inner)).join(',\n')}\n${indent}]`
  }
  if (value !== null && typeof value === 'object') {
    const keys = Object.keys(value).sort()
    if (keys.length === 0) return '{}'
    const entries = keys.map(
      (k) =>
        `${inner}${JSON.stringify(k)}: ${canonicalJson((value as Record<string, unknown>)[k], inner)}`,
    )
    return `{\n${entries.join(',\n')}\n${indent}}`
  }
  return JSON.stringify(value)
}

export function baselineJson(run: BenchRun): string {
  const recipes = [...run.recipes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return `${canonicalJson(rounded({ ...run, recipes }))}\n`
}
