import { existsSync } from 'node:fs'
import { expect, vi } from 'vitest'
import { isEngineDjRunning } from './engineProcess'
import { engineReading } from './engineReadGate'

// On Windows a write waits, with its temp ready, for the read of the library under way. Here
// the DJ opens Engine DJ during that wait, before the read ends. The caller mocks engineProcess.
export async function openingEngineDuringTheWait<T>(
  dbPath: string,
  write: () => Promise<T>,
): Promise<T> {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')
  Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
  let end: () => void = () => {}
  const reading = engineReading(() => new Promise<void>((resolve) => (end = resolve)))
  try {
    const writing = write()
    writing.catch(() => {})
    await vi.waitFor(() => expect(existsSync(`${dbPath}.surco-tmp`)).toBe(true), 5000)
    vi.mocked(isEngineDjRunning).mockResolvedValue(true)
    end()
    return await writing
  } finally {
    end()
    await reading
    vi.mocked(isEngineDjRunning).mockResolvedValue(false)
    if (platform) Object.defineProperty(process, 'platform', platform)
  }
}
