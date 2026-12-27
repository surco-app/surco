import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { basicEngine } from '../../shared/autoCue/basic'
import type { AutoCueEngine } from '../../shared/autoCue/engine'
import { basicGridEngine } from '../../shared/gridEngine/basic'
import type { GridEngine } from '../../shared/gridEngine/engine'

export interface BenchEngine {
  name: 'basic' | 'brain'
  engine: AutoCueEngine
  grid: GridEngine
}

const DESKTOP = resolve(__dirname, '../../..')

// The private engine is a separate repo checked out as `brain`, and the vitest alias keeps
// pointing at the public one for the rest of the suite, so the bench reaches it by path.
export async function benchEngines(root: string = DESKTOP): Promise<BenchEngine[]> {
  const entry = join(root, 'brain', 'index.ts')
  const engines: BenchEngine[] = [{ name: 'basic', engine: basicEngine, grid: basicGridEngine }]
  if (!existsSync(entry)) return engines
  const brain: { default: AutoCueEngine } = await import(entry)
  // A brain from before it had a grid engine lays the grid as the public one does, as the build
  // does (gridEngineImpl).
  const gridEntry = join(root, 'brain', 'grid.ts')
  const grid: GridEngine = existsSync(gridEntry)
    ? ((await import(gridEntry)) as { default: GridEngine }).default
    : basicGridEngine
  return [...engines, { name: 'brain', engine: brain.default, grid }]
}
