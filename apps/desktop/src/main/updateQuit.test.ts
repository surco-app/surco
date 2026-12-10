import { describe, expect, it, vi } from 'vitest'
import { restartIntoUpdate } from './updateQuit'

describe('restartIntoUpdate', () => {
  // Squirrel.Mac only installs on the quit it runs itself, and a plain quit installs the
  // update without relaunching: macOS must go through quitAndInstall again.
  it('on macOS restarts through quitAndInstall', () => {
    const deps = { quitAndInstall: vi.fn(), quit: vi.fn() }
    restartIntoUpdate('darwin', deps)()
    expect(deps.quitAndInstall).toHaveBeenCalledOnce()
    expect(deps.quit).not.toHaveBeenCalled()
  })

  // electron-updater spawned the installer on the first call and ignores a second one, which
  // left Surco open after the user agreed to quit; the installer only waits for the exit.
  it.each(['win32', 'linux'] as const)(
    'on %s quits, as the installer is already running',
    (platform) => {
      const deps = { quitAndInstall: vi.fn(), quit: vi.fn() }
      restartIntoUpdate(platform, deps)()
      expect(deps.quit).toHaveBeenCalledOnce()
      expect(deps.quitAndInstall).not.toHaveBeenCalled()
    },
  )
})
