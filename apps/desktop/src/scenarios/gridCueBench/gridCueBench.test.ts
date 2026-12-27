import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  type BenchRun,
  branchFiguresBeside,
  compareToBaseline,
  driftMessage,
  gapProblems,
  readBaseline,
  readPrivateGaps,
  runBench,
} from './baseline'
import { type BenchEngine, benchEngines } from './engines'
import { CORE_RECIPES } from './recipes'

const DESKTOP = resolve(__dirname, '../../..')
const brainThere = existsSync(join(DESKTOP, 'brain', 'index.ts'))
// The core is meant to cost 20 s of CPU on the idle development machine; the assertion allows 30
// so noise does not fail the suite for everyone, and the figure to watch is printed on every run.
const TARGET_MS = 20_000
const LIMIT_MS = 30_000
// What referenceCpuMs costs on that idle machine. Under the full suite the same work costs twice
// the CPU time (cores shared with other workers, memory bandwidth, efficiency cores), so the bench
// is told apart from the machine's state by how much a fixed workload slowed down around it.
const REFERENCE_IDLE_MS = 500

let engines: BenchEngine[]
let runs: BenchRun[]
let cpuMs: number

// A fixed pass over a 16 MB Float32Array, the bench's kind of work: under load it slows down by
// about what the bench does (×1.5 beside busy cores, ×2.2 beside memory-bound ones), where a
// tight scalar loop barely moves. It shares no code with the bench, so a slower bench still shows.
function referenceCpuMs(): number {
  const start = process.threadCpuUsage()
  const samples = new Float32Array(1 << 22)
  for (let round = 0; round < 20; round++)
    for (let i = 0; i < samples.length; i++)
      samples[i] = Math.sin(i * 0.001 + round) + samples[i] * 0.5
  const used = process.threadCpuUsage(start)
  return (used.user + used.system) / 1000
}

const runOf = (engine: BenchEngine['name']): BenchRun => {
  const run = runs.find((r) => r.engine === engine)
  if (!run) throw new Error(`no ${engine} run`)
  return run
}

function holdsBaseline(engine: BenchEngine['name']): void {
  const drifts = compareToBaseline(runOf(engine), readBaseline(engine), CORE_RECIPES)
  const beside = engine === 'brain' ? branchFiguresBeside() : ''
  expect(drifts, [driftMessage(drifts), beside].filter(Boolean).join('\n')).toEqual([])
}

beforeAll(async () => {
  engines = await benchEngines()
  // The time on this thread, not on the wall clock: the suite runs beside other workers and
  // other work on a shared machine, which stretch the wall clock of the same pass severalfold,
  // and the budget is about what the bench itself costs.
  // That time still grows with the load, so it is scaled by the reference measured twice before
  // and twice after the pass. One sample alone strays by a third under the same steady load, so
  // the middle two stand for the load the pass ran under.
  const references = [referenceCpuMs(), referenceCpuMs()]
  const start = process.threadCpuUsage()
  runs = await runBench(CORE_RECIPES, engines)
  const used = process.threadCpuUsage(start)
  references.push(referenceCpuMs(), referenceCpuMs())
  const [, low, high] = references.sort((a, b) => a - b)
  const slowdown = (low + high) / 2 / REFERENCE_IDLE_MS
  cpuMs = (used.user + used.system) / 1000 / slowdown
  // console.log does not reach the terminal in this suite; stdout does.
  process.stdout.write(
    `grid and cue bench: ${(cpuMs / 1000).toFixed(1)} s of CPU on an idle machine (target ${TARGET_MS / 1000} s; machine ×${slowdown.toFixed(2)})\n`,
  )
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
    const problems = gapProblems(CORE_RECIPES, runOf('brain'), readPrivateGaps())
    expect(problems, problems.join('\n')).toEqual([])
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

  // The budget is a property of the development machine, where the bench runs on every change;
  // a CI runner is slower and shared in ways that say nothing about the bench.
  it.skipIf(process.env.CI)('bounds the core pass to 30 s of CPU', () => {
    expect(cpuMs).toBeLessThan(LIMIT_MS)
  })
})
