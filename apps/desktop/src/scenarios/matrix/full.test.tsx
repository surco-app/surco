// @vitest-environment jsdom
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', async () => (await import('../electronFake')).electronFake())
vi.mock('../../main/applemusic', async (original) => ({
  ...(await import('../fakeMusic')).appleMusicModule(await original()),
  scenarioFake: true,
}))
vi.mock('../../main/appleMusicPlaylists', async () =>
  (await import('../fakeMusic')).playlistsModule(),
)
vi.mock('../../main/appleMusicArtwork', async (original) =>
  (await import('../fakeMusic')).artworkModule(await original()),
)
vi.mock('../../main/rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))
vi.mock('../../main/engineProcess', () => ({ isEngineDjRunning: vi.fn(async () => false) }))
vi.mock('../../main/traktorProcess', () => ({ isTraktorRunning: vi.fn(async () => false) }))
vi.mock('../../main/virtualdjProcess', () => ({
  isVirtualdjRunning: vi.fn(async () => false),
  waitForVirtualdjExit: vi.fn(async () => true),
}))

import { CELLS, groupsOf } from './cells'
import { agreement, brokenAsDeclared, type CellOutcome, cellFailure, writeReport } from './report'
import { runGroup } from './run'

// The whole matrix takes minutes, too long for every test run; `npm run matrix` runs it
// before a release so every combination a DJ can pick is judged, not only the core.
describe.skipIf(!process.env.SURCO_MATRIX || process.platform !== 'darwin')(
  'Matriz de resultados (completa)',
  () => {
    const outcomes: CellOutcome[] = []

    afterAll(() => {
      if (outcomes.length > 0) writeReport(outcomes)
    })

    for (const group of groupsOf(CELLS)) {
      describe(group.key, () => {
        const byId = new Map<string, CellOutcome>()

        beforeAll(async () => {
          for (const outcome of await runGroup(group)) {
            byId.set(outcome.cell.id, outcome)
            outcomes.push(outcome)
          }
        }, 120_000)

        for (const cell of group.cells) {
          it(cell.name, () => {
            const outcome = byId.get(cell.id)
            if (!outcome) throw new Error(`sin resultado para ${cell.id}`)
            // A known blind spot, a sabotage with what it breaks declared: the self-check still
            // says ok over it. Exactly that is expected, the whole set of broken invariants and
            // no more, so the day the self-check sees it, or the sabotage breaks something
            // else, this goes red.
            if (cell.sabotage && cell.expectBroken) {
              expect(agreement(outcome), cellFailure(outcome) ?? '').toBe('falseOk')
              expect(brokenAsDeclared(outcome), cellFailure(outcome) ?? '').toBe(true)
            } else expect(cellFailure(outcome)).toBeNull()
          })
        }
      })
    }
  },
)
