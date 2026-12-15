import { writeFileSync } from 'node:fs'
import { describe, it } from 'vitest'
import { baselineJson, baselinePath, runBench } from './baseline'
import { benchEngines } from './engines'
import { CORE_RECIPES } from './recipes'

// The baseline is never written by hand: `npm run bench:update` regenerates it from a run, and
// the private engine's beside it when that engine is checked out.
describe.skipIf(process.env.SURCO_BENCH_UPDATE !== '1')('bench baseline', () => {
  it('writes the figures of every engine there is', async () => {
    const runs = await runBench(CORE_RECIPES, await benchEngines())
    for (const run of runs) writeFileSync(baselinePath(run.engine), baselineJson(run))
  }, 600_000)
})
