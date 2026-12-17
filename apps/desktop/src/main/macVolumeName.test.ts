import { describe, expect, it } from 'vitest'
import { macVolumeName, parseMounts } from './macVolumeName'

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
