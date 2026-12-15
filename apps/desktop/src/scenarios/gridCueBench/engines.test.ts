import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { basicEngine } from '../../shared/autoCue/basic'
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
  // Review Focus 3: a checkout without the private engine still runs the bench on the public one.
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

  // The builds ship the private engine: when it is checked out, the bench must reach it.
  it.skipIf(!brainThere)('loads the real private engine of this checkout', async () => {
    const engines = await benchEngines()

    expect(engines.map((e) => e.name)).toEqual(['basic', 'brain'])
    expect(typeof engines[1].engine.dropProposals).toBe('function')
  })
})
