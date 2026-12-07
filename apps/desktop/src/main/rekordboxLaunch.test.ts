import log from 'electron-log/main'
import { describe, expect, it, vi } from 'vitest'
import { launchRekordbox } from './rekordboxLaunch'

const execFile = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', () => ({ execFile }))
vi.mock('electron-log/main', () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))

describe('launchRekordbox', () => {
  it('asks macOS to open rekordbox by name', async () => {
    const run = vi.fn(async () => ({ stdout: '', stderr: '' }))
    expect(await launchRekordbox(run, 'darwin')).toBe(true)
    expect(run).toHaveBeenCalledWith('open', ['-a', 'rekordbox'])
  })

  it('answers false when the system cannot open it', async () => {
    const run = vi.fn(async () => {
      throw new Error('Unable to find application named rekordbox')
    })
    expect(await launchRekordbox(run, 'darwin')).toBe(false)
    expect(log.warn).toHaveBeenCalledWith(
      expect.stringContaining('Unable to find application named rekordbox'),
    )
  })

  it('does not try to open rekordbox on Windows, where no way to find it is measured', async () => {
    const run = vi.fn(async () => ({ stdout: '', stderr: '' }))
    expect(await launchRekordbox(run, 'win32')).toBe(false)
    expect(run).not.toHaveBeenCalled()
  })

  it('never launches on its own', async () => {
    vi.resetModules()
    await import('./rekordboxLaunch')
    expect(execFile).not.toHaveBeenCalled()
  })
})
