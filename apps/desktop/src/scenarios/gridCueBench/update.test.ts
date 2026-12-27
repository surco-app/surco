import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { describe, it } from 'vitest'
import {
  baselineJson,
  baselinePath,
  compareToBaseline,
  driftsByRecipe,
  heldDrifts,
  readBaseline,
  runBench,
} from './baseline'
import { benchEngines } from './engines'
import { CORE_RECIPES } from './recipes'

const ACCEPT = 'SURCO_BENCH_ACCEPT'

// The baseline is never written by hand: `npm run bench:update` regenerates it from a run, and
// the private engine's beside it when that engine is checked out. Every drift it accepts is
// printed first, and anything but a new recipe or figure is only written with
// SURCO_BENCH_ACCEPT=1, once someone has read each line and named the commit that explains it.
describe.skipIf(process.env.SURCO_BENCH_UPDATE !== '1')('bench baseline', () => {
  it('writes the figures of every engine there is', async () => {
    const runs = await runBench(CORE_RECIPES, await benchEngines())
    const held: string[] = []
    for (const run of runs) {
      const path = baselinePath(run.engine)
      if (!existsSync(path) && !existsSync(baselinePath(run.engine, undefined, 'main'))) continue
      const drifts = compareToBaseline(run, readBaseline(run.engine), CORE_RECIPES)
      // console.log does not reach the terminal in this suite; stdout does.
      process.stdout.write(`${run.engine}: ${drifts.length} drifts\n${driftsByRecipe(drifts)}\n`)
      const moved = heldDrifts(drifts)
      if (moved.length > 0) held.push(`${run.engine}\n${driftsByRecipe(moved)}`)
    }
    if (held.length > 0 && process.env[ACCEPT] !== '1')
      throw new Error(
        [
          'These figures moved. A regression can read as better or changed, and a marked recipe can',
          'get worse unseen. Read each line, name the commit that explains it, then run',
          `${ACCEPT}=1 npm run bench:update`,
          ...held,
        ].join('\n'),
      )
    for (const run of runs) {
      mkdirSync(dirname(baselinePath(run.engine)), { recursive: true })
      writeFileSync(baselinePath(run.engine), baselineJson(run))
    }
  }, 600_000)
})
