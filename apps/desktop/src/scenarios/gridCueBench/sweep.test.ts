import { describe, it } from 'vitest'
import { type BenchRun, runBench } from './baseline'
import { benchEngines } from './engines'
import { CORE_RECIPES, SWEEP_RECIPES, sweepOf } from './recipes'

// The app's grid tolerances, finest to widest: the default (10) and both ends a DJ can pick.
const TOLERANCES_MS = [5, 10, 20]

const COLUMNS: (keyof BenchRun['summary'])[] = [
  'gridP90Ms',
  'barKeptShare',
  'savedWorse',
  'wrongBefore',
  'wrongOutcome',
  'cuesExactShare',
  'cuesInSilence',
  'cuesExtra',
  'perfectTracks',
]

// Every core recipe across tempos, first beats and seeds, plus the long ones: too slow for every
// test run, so `npm run bench:sweep` runs it and prints the figures without a baseline to hold.
describe.skipIf(process.env.SURCO_BENCH_SWEEP !== '1')('bench sweep', () => {
  it(
    'prints the summary at every tolerance',
    async () => {
      const recipes = [...SWEEP_RECIPES, ...CORE_RECIPES.flatMap(sweepOf)]
      const engines = await benchEngines()
      const rows = [`| tolerance | engine | recipes | ${COLUMNS.join(' | ')} |`]
      for (const toleranceMs of TOLERANCES_MS)
        for (const run of await runBench(recipes, engines, toleranceMs))
          rows.push(
            `| ${toleranceMs} | ${run.engine} | ${run.recipes.length} | ${COLUMNS.map((c) => run.summary[c]).join(' | ')} |`,
          )
      // console.log does not reach the terminal in this suite; stdout does.
      process.stdout.write(`${rows.join('\n')}\n`)
    },
    4 * 3600_000,
  )
})
