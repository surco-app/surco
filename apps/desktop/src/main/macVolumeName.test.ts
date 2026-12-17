import { describe, expect, it, vi } from 'vitest'
import { macVolumeName, macVolumeNames, parseMounts } from './macVolumeName'

const MOUNT = `/dev/disk3s1s1 on / (apfs, sealed, local, read-only, journaled)
/dev/disk5s1 on /Volumes/USB 1 (msdos, local, nodev, nosuid, noowners, noatime)
//GUEST:@MyCloud._smb._tcp.local/Public on /Volumes/Public-1 (smbfs, nodev, nosuid, noowners, mounted by dj)
//dj@nas/M%C3%BAsica on /Volumes/Música (smbfs, nodev, nosuid, mounted by dj)
//dj@nas/share/sub on /Volumes/sub (smbfs, nodev, nosuid, mounted by dj)
`

describe('macVolumeName', () => {
  // macOS mounts a second disk named USB, or one left behind a stale folder, as «USB 1»:
  // Traktor names the disk by its own name, and an entry under the mount's name is lost when
  // the disk mounts as /Volumes/USB again.
  it('names a local disk by the volume name diskutil gives, not by its mount folder', async () => {
    const name = await macVolumeName('/Volumes/USB 1', {
      info: async () => ({ VolumeName: 'USB' }),
      mounts: async () => MOUNT,
    })
    expect(name).toBe('USB')
  })

  it('names a network share, which diskutil does not know, by the share it mounts', async () => {
    const deps = { info: async () => null, mounts: async () => MOUNT }
    expect(await macVolumeName('/Volumes/Public-1', deps)).toBe('Public')
    expect(await macVolumeName('/Volumes/Música', deps)).toBe('Música')
  })

  // A guess would name a disk Traktor does not know: Llevar refuses its tracks instead.
  it('names nothing it cannot read for certain', async () => {
    const deps = { info: async () => null, mounts: async () => MOUNT }
    expect(await macVolumeName('/Volumes/sub', deps)).toBeNull()
    expect(await macVolumeName('/Volumes/Gone', deps)).toBeNull()
    expect(await macVolumeName('/Volumes/USB 1', { ...deps, mounts: async () => null })).toBeNull()
  })
})

describe('parseMounts', () => {
  it('reads each mount point with what it mounts, names with spaces too', () => {
    const mounts = parseMounts(MOUNT)
    expect(mounts.get('/Volumes/USB 1')).toBe('/dev/disk5s1')
    expect(mounts.get('/Volumes/Public-1')).toBe('//GUEST:@MyCloud._smb._tcp.local/Public')
  })
})

describe('macVolumeNames', () => {
  // A sleeping NAS can keep diskutil waiting: each disk is asked at once and for a short
  // while, mount(8) is read once for all of them, and a disk that does not answer is told
  // apart from one with no name.
  it('asks every disk at once, reads the mounts once and tells a disk that does not answer', async () => {
    let asking = 0
    let most = 0
    const mounts = vi.fn(async () => MOUNT)
    const names = await macVolumeNames('/Volumes', ['USB 1', 'Public-1', 'Música', 'Sleepy'], {
      info: async (mount) => {
        most = Math.max(most, ++asking)
        await new Promise((r) => setTimeout(r, 5))
        asking -= 1
        if (mount === '/Volumes/Sleepy') return 'timeout'
        return mount === '/Volumes/USB 1' ? { VolumeName: 'USB' } : null
      },
      mounts,
    })
    expect(names).toEqual({
      names: { 'USB 1': 'USB', 'Public-1': 'Public', Música: 'Música' },
      silent: ['Sleepy'],
    })
    expect(most).toBe(4)
    expect(mounts).toHaveBeenCalledTimes(1)
  })

  it('tells every disk mount(8) was needed for as silent when mount(8) does not answer', async () => {
    const names = await macVolumeNames('/Volumes', ['USB 1', 'Public-1'], {
      info: async (mount) => (mount === '/Volumes/USB 1' ? { VolumeName: 'USB' } : null),
      mounts: async () => 'timeout',
    })
    expect(names).toEqual({ names: { 'USB 1': 'USB' }, silent: ['Public-1'] })
  })
})
