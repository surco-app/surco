import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { basicEngine } from '../../shared/autoCue/basic'
import { basicGridEngine } from '../../shared/gridEngine/basic'
import { benchEngines } from './engines'

const DESKTOP = resolve(__dirname, '../../..')
const brainThere = existsSync(join(DESKTOP, 'brain', 'index.ts'))

const ENGINE_SOURCE = `export default {
  canLearn: false,
  minTasteTracks: 0,
  dropProposals: () => [{ ms: 1234, sure: true, quietBars: 0 }],
  tasteTrackOf: () => null,
  tuneDropTaste: () => null,
}
`

const GRID_SOURCE = `export default {
  lays: true,
  measure: () => ({ from: 7 }),
  laysOnHeard: () => true,
  wantsMeasure: () => false,
}
`

const roots: string[] = []
const freshRoot = (): string => {
  const root = mkdtempSync(join(tmpdir(), 'bench-engines-'))
  roots.push(root)
  return root
}

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
})

describe('benchEngines', () => {
  // A checkout without the private engine still runs the bench on the public one.
  it('gives only the public engine where there is no brain', async () => {
    const root = freshRoot()

    const engines = await benchEngines(root)

    expect(engines.map((e) => e.name)).toEqual(['basic'])
    expect(engines[0].engine).toBe(basicEngine)
  })

  it('loads the private engine from brain/index.ts when it is there', async () => {
    const root = freshRoot()
    mkdirSync(join(root, 'brain'))
    writeFileSync(join(root, 'brain', 'index.ts'), ENGINE_SOURCE)

    const engines = await benchEngines(root)

    expect(engines.map((e) => e.name)).toEqual(['basic', 'brain'])
    const brain = engines[1].engine
    expect(brain.dropProposals({ grid: [], phrases: [], words: new Uint16Array(0) }, null)).toEqual(
      [{ ms: 1234, sure: true, quietBars: 0 }],
    )
  })

  // Each engine lays the grid with its own grid engine, so the bench measures the grid it ships.
  it('lays the grid with the public grid engine where there is no brain', async () => {
    const engines = await benchEngines(freshRoot())

    expect(engines[0].grid).toBe(basicGridEngine)
  })

  it('lays the private grid with brain/grid.ts when it is there', async () => {
    const root = freshRoot()
    mkdirSync(join(root, 'brain'))
    writeFileSync(join(root, 'brain', 'index.ts'), ENGINE_SOURCE)
    writeFileSync(join(root, 'brain', 'grid.ts'), GRID_SOURCE)

    const engines = await benchEngines(root)

    expect(engines[0].grid).toBe(basicGridEngine)
    expect(engines[1].grid.lays).toBe(true)
    expect(
      engines[1].grid.measure({
        low: new Float32Array(0),
        full: new Float32Array(0),
        sampleRate: 1,
        hop: 1,
        fit: { bpm: 120, firstMs: 0, phases: [] },
      }),
    ).toEqual({ from: 7 })
  })

  // A brain checkout from before it had a grid engine still benches its cues, and its grid is
  // the very one the public engine lays, so the bench measures that grid once for both.
  it('lays the private grid with the public grid engine while the brain has no grid.ts', async () => {
    const root = freshRoot()
    mkdirSync(join(root, 'brain'))
    writeFileSync(join(root, 'brain', 'index.ts'), ENGINE_SOURCE)

    const engines = await benchEngines(root)

    expect(engines.map((e) => e.name)).toEqual(['basic', 'brain'])
    expect(engines[1].grid).toBe(basicGridEngine)
  })

  // The builds ship the private engine: when it is checked out, the bench must reach it.
  it.skipIf(!brainThere)('loads the real private engine of this checkout', async () => {
    const engines = await benchEngines()

    expect(engines.map((e) => e.name)).toEqual(['basic', 'brain'])
    expect(typeof engines[1].engine.dropProposals).toBe('function')
  })
})
