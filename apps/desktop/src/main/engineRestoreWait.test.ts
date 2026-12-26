import { afterEach, describe, expect, it, vi } from 'vitest'
import { restoringEngineDatabase } from './engineLibrary'
import { engineReading } from './engineReadGate'

const platform = Object.getOwnPropertyDescriptor(process, 'platform')
afterEach(() => {
  if (platform) Object.defineProperty(process, 'platform', platform)
})

describe('restoringEngineDatabase', () => {
  // A restore renames its copy over m.db as any write does, and Windows refuses it just the
  // same while Surco is reading the library.
  it('puts the copy back only once the reads under way have closed the library', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    let end: () => void = () => {}
    const reading = engineReading(() => new Promise<void>((resolve) => (end = resolve)))
    const restore = vi.fn(async () => 'restored')
    const restoring = restoringEngineDatabase('R:\\m.db', restore)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(restore).not.toHaveBeenCalled()
    end()
    await reading
    expect(await restoring).toBe('restored')
  })
})
