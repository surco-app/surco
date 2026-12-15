import { existsSync, writeFileSync } from 'node:fs'
import { describe, it } from 'vitest'
import {
  baselineJson,
  baselinePath,
  compareToBaseline,
  driftsByRecipe,
  readBaseline,
  readPrivateGaps,
  runBench,
  unexplainedDrifts,
} from './baseline'
import { benchEngines } from './engines'
import { CORE_RECIPES } from './recipes'

const ACCEPT = 'SURCO_BENCH_ACCEPT'

// The baseline is never written by hand: `npm run bench:update` regenerates it from a run, and
// the private engine's beside it when that engine is checked out. Every drift it accepts is
// printed first, and a figure that moved for the better or just changed on a recipe with no
// known gap is only written with SURCO_BENCH_ACCEPT=1, once someone has read it.
describe.skipIf(process.env.SURCO_BENCH_UPDATE !== '1')('bench baseline', () => {
  it('writes the figures of every engine there is', async () => {
    const runs = await runBench(CORE_RECIPES, await benchEngines())
    const held: string[] = []
    for (const run of runs) {
      const path = baselinePath(run.engine)
      if (!existsSync(path)) continue
      const drifts = compareToBaseline(run, readBaseline(run.engine), CORE_RECIPES)
      const gaps = run.engine === 'brain' ? readPrivateGaps() : {}
      // console.log does not reach the terminal in this suite; stdout does.
      process.stdout.write(`${run.engine}: ${drifts.length} drifts\n${driftsByRecipe(drifts)}\n`)
      const unexplained = unexplainedDrifts(drifts, CORE_RECIPES, gaps)
      if (unexplained.length > 0) held.push(`${run.engine}\n${driftsByRecipe(unexplained)}`)
    }
    if (held.length > 0 && process.env[ACCEPT] !== '1')
      throw new Error(
        [
          'These figures moved for the better or changed on recipes with no known gap to explain them.',
          'A regression can read this way. Read each line, name the commit that explains it, then run',
          `${ACCEPT}=1 npm run bench:update`,
          ...held,
        ].join('\n'),
      )
    for (const run of runs) writeFileSync(baselinePath(run.engine), baselineJson(run))
  }, 600_000)
})
