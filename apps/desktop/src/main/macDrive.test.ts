import { constants } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { askDrives, type DriveProbe, diskOfPath, macDriveOf, throughBootLink } from './macDrive'

const VOLUMES = '/surco-no-such-volumes'

const probe = (over: Partial<DriveProbe> = {}): DriveProbe => ({
  lstat: vi.fn(async () => ({ isSymbolicLink: () => false })),
  readlink: vi.fn(async () => '/'),
  access: vi.fn(async () => undefined),
  timeoutMs: 50,
  ...over,
})

describe('askDrives', () => {
  // On a NAS every question is a round trip: the plan asks each disk once, off the main
  // thread, and then answers every track from those answers without touching a disk.
  it('asks every disk once, at once, and answers its tracks from that', async () => {
    const asked = probe()
    const scope = {}
    const paths = ['USB/a.mp3', 'USB/b.mp3', 'NAS/c.mp3'].map((p) => `${VOLUMES}/${p}`)
    await askDrives(paths, VOLUMES, [], scope, asked)
    expect(vi.mocked(asked.access).mock.calls).toEqual([
      [`${VOLUMES}/USB`, constants.W_OK],
      [`${VOLUMES}/NAS`, constants.W_OK],
    ])
    expect(macDriveOf(paths[0], VOLUMES, [], scope)).toEqual({
      drive: `${VOLUMES}/USB`,
      path: paths[0],
      access: 'writable',
    })
  })

  // A sleeping NAS keeps a question waiting tens of seconds: the plan goes on without it.
  it('tells a disk that does not answer in time', async () => {
    const scope = {}
    const path = `${VOLUMES}/Sleepy/a.mp3`
    await askDrives([path], VOLUMES, [], scope, probe({ access: () => new Promise(() => {}) }))
    expect(macDriveOf(path, VOLUMES, [], scope)?.access).toBe('silent')
  })

  it('tells a disk that is not mounted, and one mounted read-only', async () => {
    const scope = {}
    const gone = `${VOLUMES}/Gone/a.mp3`
    const ntfs = `${VOLUMES}/NTFS/a.mp3`
    const fail = (code: string) => Object.assign(new Error(code), { code })
    await askDrives(
      [gone, ntfs],
      VOLUMES,
      [],
      scope,
      probe({
        access: async (drive) => {
          throw fail(drive.endsWith('Gone') ? 'ENOENT' : 'EROFS')
        },
      }),
    )
    expect(macDriveOf(gone, VOLUMES, [], scope)?.access).toBe('missing')
    expect(macDriveOf(ntfs, VOLUMES, [], scope)?.access).toBe('read-only')
  })

  it('follows the boot disk’s link as it was answered', async () => {
    const scope = {}
    const path = `${VOLUMES}/HD/Users/dj/a.mp3`
    await askDrives(
      [path],
      VOLUMES,
      [],
      scope,
      probe({ lstat: async () => ({ isSymbolicLink: () => true }) }),
    )
    expect(macDriveOf(path, VOLUMES, [], scope)).toBeNull()
    expect(throughBootLink(path, VOLUMES, scope)).toBe('/Users/dj/a.mp3')
  })
})

describe('diskOfPath', () => {
  // One disk that does not answer stops the plan asking it, never the other disks.
  it('names each disk a path can be on once', () => {
    expect(diskOfPath('/Volumes/NAS/m/a.mp3')).toBe('/Volumes/NAS')
    expect(diskOfPath('d:\\Music\\a.mp3')).toBe('D:')
    expect(diskOfPath('\\\\nas\\music\\a.mp3')).toBe('\\\\nas\\music')
    expect(diskOfPath('/Users/dj/a.mp3')).toBe('/')
  })
})
