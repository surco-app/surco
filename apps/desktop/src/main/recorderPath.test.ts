import { posix, win32 } from 'node:path'
import { describe, expect, it } from 'vitest'
import { recorderPath } from './recorderPath'

const mac = {
  resourcesPath: '/Applications/Surco.app/Contents/Resources',
  appPath: '/dev/surco/apps/desktop',
  exists: () => true,
}
const win = {
  resourcesPath: 'C:\\Program Files\\Surco\\resources',
  appPath: 'C:\\dev\\surco\\apps\\desktop',
  exists: () => true,
}

describe('recorderPath', () => {
  // electron-builder copies resources/rec next to app.asar (extraResources), outside the
  // archive: a binary inside app.asar cannot be executed, which is why ffmpeg is unpacked.
  it('finds the packaged binary beside the app archive', () => {
    expect(recorderPath({ ...mac, platform: 'darwin', packaged: true })).toBe(
      posix.join(mac.resourcesPath, 'rec', 'surco-rec'),
    )
    expect(recorderPath({ ...win, platform: 'win32', packaged: true })).toBe(
      win32.join(win.resourcesPath, 'rec', 'surco-rec.exe'),
    )
  })

  // In development the binary is where scripts/build-rec.mjs left it.
  it('finds the development binary in the desktop app folder', () => {
    expect(recorderPath({ ...mac, platform: 'darwin', packaged: false })).toBe(
      posix.join(mac.appPath, 'resources', 'rec', 'surco-rec'),
    )
    expect(recorderPath({ ...win, platform: 'win32', packaged: false })).toBe(
      win32.join(win.appPath, 'resources', 'rec', 'surco-rec.exe'),
    )
  })

  // Linux has no recorder: nothing there can offer the feature, even with a binary on disk.
  it('has no recorder on Linux', () => {
    expect(recorderPath({ ...mac, platform: 'linux', packaged: true })).toBeNull()
  })

  // A build that skipped scripts/build-rec.mjs must say "missing piece", not spawn ENOENT
  // when the DJ presses record.
  it('answers null when the binary is not there', () => {
    expect(
      recorderPath({ ...mac, platform: 'darwin', packaged: true, exists: () => false }),
    ).toBeNull()
  })
})
