import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { basicEngine } from '../../shared/autoCue/basic'
import type { AutoCueEngine } from '../../shared/autoCue/engine'

export interface BenchEngine {
  name: 'basic' | 'brain'
  engine: AutoCueEngine
}

const DESKTOP = resolve(__dirname, '../../..')

// The private engine is a separate repo checked out as `brain`, and the vitest alias keeps
// pointing at the public one for the rest of the suite, so the bench reaches it by path.
export async function benchEngines(root: string = DESKTOP): Promise<BenchEngine[]> {
  const entry = join(root, 'brain', 'index.ts')
  const engines: BenchEngine[] = [{ name: 'basic', engine: basicEngine }]
  if (!existsSync(entry)) return engines
  const brain: { default: AutoCueEngine } = await import(entry)
  return [...engines, { name: 'brain', engine: brain.default }]
}
