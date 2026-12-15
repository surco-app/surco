import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  type BenchRun,
  baselinePath,
  compareToBaseline,
  driftMessage,
  gapProblems,
  privateGapsPath,
  runBench,
} from './baseline'
import { type BenchEngine, benchEngines } from './engines'
import { CORE_RECIPES } from './recipes'

const DESKTOP = resolve(__dirname, '../../..')
const brainThere = existsSync(join(DESKTOP, 'brain', 'index.ts'))
const BUDGET_MS = 20_000

let engines: BenchEngine[]
let runs: BenchRun[]
let cpuMs: number

const runOf = (engine: BenchEngine['name']): BenchRun => {
  const run = runs.find((r) => r.engine === engine)
  if (!run) throw new Error(`no ${engine} run`)
  return run
}

const baselineOf = (engine: BenchEngine['name']): BenchRun =>
  JSON.parse(readFileSync(baselinePath(engine), 'utf8'))

function holdsBaseline(engine: BenchEngine['name']): void {
  const drifts = compareToBaseline(runOf(engine), baselineOf(engine), CORE_RECIPES)
  expect(drifts, driftMessage(drifts)).toEqual([])
}

beforeAll(async () => {
  engines = await benchEngines()
  // The time on this thread, not on the wall clock: the suite runs beside other workers and
  // other work on a shared machine, which stretch the wall clock of the same pass severalfold,
  // and the budget is about what the bench itself costs.
  const start = process.threadCpuUsage()
  runs = await runBench(CORE_RECIPES, engines)
  const used = process.threadCpuUsage(start)
  cpuMs = (used.user + used.system) / 1000
}, 600_000)

describe('grid and cue bench', () => {
  it('holds every figure the baseline has', () => {
    holdsBaseline('basic')
  })

  it.skipIf(!brainThere)("holds the private engine's figures when it is there", () => {
    holdsBaseline('brain')
  })

  it('explains every miss with a known gap and marks no gap that is gone', () => {
    const problems = gapProblems(CORE_RECIPES, runOf('basic'))
    expect(problems, problems.join('\n')).toEqual([])
  })

  it.skipIf(!brainThere)('explains every miss of the private engine in its own file', () => {
    const gaps: Record<string, string> = existsSync(privateGapsPath())
      ? JSON.parse(readFileSync(privateGapsPath(), 'utf8'))
      : {}
    const problems = gapProblems(CORE_RECIPES, runOf('brain'), gaps)
    expect(problems, problems.join('\n')).toEqual([])
  })

  // Review Focus 3: a checkout without the private engine runs the public bench alone and its
  // gate passes. The grid and the public engine's cues never depend on the private engine, so
  // the public run above is the run such a checkout makes.
  describe('without the private engine', () => {
    const root = mkdtempSync(join(tmpdir(), 'bench-no-brain-'))
    afterAll(() => rmSync(root, { recursive: true, force: true }))

    it('runs and holds the public baseline alone', async () => {
      const alone = await benchEngines(root)
      expect(alone.map((e) => e.name)).toEqual(['basic'])
      expect(existsSync(baselinePath('brain', root))).toBe(false)
      holdsBaseline('basic')
      expect(gapProblems(CORE_RECIPES, runOf('basic'))).toEqual([])
    })
  })

  it('gives the same figures twice', async () => {
    const three = CORE_RECIPES.filter((r) => ['clean-180', 'half-tempo', 'textbook'].includes(r.id))
    const again = await runBench(three, engines)
    for (const run of again)
      expect(run.recipes).toEqual(
        runOf(run.engine).recipes.filter((r) => three.some((t) => t.id === r.id)),
      )
  }, 120_000)

  // The gate must notice a fix: a recipe still marked as a known gap where the app now does what
  // a correct app does fails until the mark goes, so the fix is recorded with the baseline.
  it('fails a known gap that no longer fails', () => {
    const recipe = CORE_RECIPES.find((r) => r.id === 'clean-128')
    if (!recipe) throw new Error('clean-128 is in the core')
    const marked = { ...recipe, knownGap: { grid: 'a stale reason (gridAudit.ts:1)' } }
    expect(gapProblems([marked], runOf('basic'))).toEqual([
      'clean-128: meets its expectation now; remove knownGap.grid',
    ])
  })

  it('stays fast', () => {
    expect(cpuMs).toBeLessThan(BUDGET_MS)
  })
})
