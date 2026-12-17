import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { addsOnFor } from './transferAdds'

const nmlWith = (...volumes: [string, string][]): string => {
  const file = join(mkdtempSync(join(tmpdir(), 'surco-transfer-adds-')), 'collection.nml')
  const entries = volumes.map(
    ([volume, id]) =>
      `<ENTRY TITLE="t"><LOCATION DIR="/:m/:" FILE="a.mp3" VOLUME="${volume}" VOLUMEID="${id}"></LOCATION></ENTRY>`,
  )
  writeFileSync(
    file,
    `<?xml version="1.0"?><NML><COLLECTION ENTRIES="${entries.length}">${entries.join('')}</COLLECTION></NML>`,
  )
  return file
}

const deps = (over: Partial<Parameters<typeof addsOnFor>[0]> = {}) => ({
  platform: 'win32',
  volumes: join(tmpdir(), 'surco-transfer-adds-no-volumes'),
  seratoRoots: () => [],
  volumeName: async (mount: string) => mount,
  traktorNml: () => nmlWith(['C:', '68d949fd']),
  engineLibraryDir: () => 'C:\\Users\\dj\\Music\\Engine Library',
  virtualdjRoots: () => [
    { dir: 'C:\\Users\\dj\\Documents\\VirtualDJ', root: '/' },
    { dir: 'E:\\VirtualDJ', root: 'E:\\' },
  ],
  ...over,
})

describe('addsOnFor', () => {
  // Traktor names a drive by an id only Traktor works out: a drive the collection already
  // names lends its id, any other is told in the plan.
  it('lets Traktor on Windows add on a drive its collection already names, and only there', async () => {
    const adds = await addsOnFor(deps())('traktor', [])
    expect(adds('C:\\Music\\a.mp3')).toBeNull()
    expect(adds('D:\\Music\\a.mp3')).toBe('unknownDisk')
  })

  it('lets Engine on Windows add only on the drive of its library, the one its relative path can reach', async () => {
    const adds = await addsOnFor(deps())('engine', [])
    expect(adds('C:\\Music\\a.mp3')).toBeNull()
    expect(adds('D:\\Music\\a.mp3')).toBe('unknownDisk')
  })

  it('lets VirtualDJ on Windows add on the home drive and on a drive with its own database', async () => {
    const adds = await addsOnFor(deps())('virtualdj', [])
    expect(adds('C:\\Music\\a.mp3')).toBeNull()
    expect(adds('E:\\Music\\a.mp3')).toBeNull()
    expect(adds('D:\\Music\\a.mp3')).toBe('unknownDisk')
  })

  it('refuses a network path on Windows for every destination', async () => {
    for (const to of ['rekordbox', 'traktor', 'engine', 'virtualdj'] as const)
      expect((await addsOnFor(deps())(to, []))('\\\\nas\\music\\a.mp3')).toBe('networkPath')
  })

  // Traktor names a Mac disk by its volume name, which a mount folder like «USB 1» is not: a
  // disk whose name cannot be read is told before Llevar, as the writer refuses it.
  it('tells on a Mac the tracks on a disk whose volume name Traktor needs and cannot be read', async () => {
    const volumeName = vi.fn(async (mount: string) => (mount === 'USB 1' ? 'USB' : null))
    const paths = [
      '/Volumes/USB 1/a.mp3',
      '/Volumes/USB 1/b.mp3',
      '/Volumes/Gone/c.mp3',
      '/Users/dj/d.mp3',
    ]
    const adds = await addsOnFor(deps({ platform: 'darwin', volumeName }))('traktor', paths)
    expect(paths.map(adds)).toEqual([null, null, 'unknownDisk', null])
    expect(volumeName.mock.calls.map(([m]) => m).sort()).toEqual(['Gone', 'USB 1'])
  })

  // Serato takes only the formats it plays: the plan tells the others before Llevar.
  it('tells the tracks in a format Serato does not take', async () => {
    const adds = await addsOnFor(deps({ platform: 'darwin' }))('serato', [])
    expect(adds('/Users/dj/a.opus')).toBe('formatRefused')
    expect(adds('/Users/dj/a.aiff')).toBeNull()
    expect(
      (await addsOnFor(deps({ platform: 'darwin' }))('virtualdj', []))('/Users/dj/a.opus'),
    ).toBeNull()
  })

  // A disk macOS mounts read-only (NTFS, a locked card, a read-only share) takes no library:
  // Serato and VirtualDJ keep a drive's tracks on the drive, the others at home.
  it('tells on a Mac the tracks on a drive Surco cannot write on, for the programs that write there', async () => {
    const volumes = mkdtempSync(join(tmpdir(), 'surco-transfer-adds-volumes-'))
    for (const name of ['NTFS', 'USB']) mkdirSync(join(volumes, name))
    chmodSync(join(volumes, 'NTFS'), 0o555)
    onTestFinished(() => chmodSync(join(volumes, 'NTFS'), 0o755))
    const mac = deps({ platform: 'darwin', volumes })
    for (const to of ['serato', 'virtualdj'] as const) {
      const adds = await addsOnFor(mac)(to, [])
      expect(adds(join(volumes, 'NTFS', 'a.mp3')), to).toBe('readOnlyDisk')
      expect(adds(join(volumes, 'USB', 'a.mp3')), to).toBeNull()
    }
    for (const to of ['rekordbox', 'traktor', 'engine'] as const)
      expect(
        (await addsOnFor(mac)(to, [join(volumes, 'NTFS', 'a.mp3')]))(
          join(volumes, 'NTFS', 'a.mp3'),
        ),
        to,
      ).toBeNull()
  })

  it('takes a Traktor collection it cannot read as one that names no drive', async () => {
    const adds = await addsOnFor(deps({ traktorNml: () => join(tmpdir(), 'surco-no-such.nml') }))(
      'traktor',
      [],
    )
    expect(adds('C:\\Music\\a.mp3')).toBe('unknownDisk')
  })
})
