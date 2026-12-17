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
  volumeNames: async (mounts: string[]) => ({
    names: Object.fromEntries(mounts.map((m) => [m, m])),
    silent: [] as string[],
  }),
  bootVolume: () => 'Macintosh HD',
  traktorNml: () => nmlWith(['C:', '68d949fd']),
  engineLibraryDir: () => 'C:\\Users\\dj\\Music\\Engine Library',
  virtualdjRoots: () => [
    { dir: 'C:\\Users\\dj\\Documents\\VirtualDJ', root: '/' },
    { dir: 'E:\\VirtualDJ', root: 'E:\\' },
  ],
  ...over,
})

// A Mac whose home holds a Serato library and a VirtualDJ database, both as the writers read
// them, with drives mounted in a folder of its own.
function mac(over: Partial<Parameters<typeof addsOnFor>[0]> = {}) {
  const base = mkdtempSync(join(tmpdir(), 'surco-transfer-adds-mac-'))
  const volumes = join(base, 'Volumes')
  mkdirSync(volumes)
  const serato = join(base, 'Music', '_Serato_')
  mkdirSync(serato, { recursive: true })
  writeFileSync(join(serato, 'database V2'), '')
  const virtualdj = join(base, 'VirtualDJ')
  mkdirSync(virtualdj)
  writeFileSync(
    join(virtualdj, 'database.xml'),
    '<?xml version="1.0" encoding="UTF-8"?>\r\n<VirtualDJ_Database Version="2026">\r\n</VirtualDJ_Database>\r\n',
  )
  return {
    base,
    volumes,
    virtualdj,
    deps: deps({
      platform: 'darwin',
      volumes,
      seratoRoots: () => [{ dir: serato, root: '/' }],
      virtualdjRoots: () => [{ dir: virtualdj, root: '/' }],
      bootVolume: () => 'Macintosh HD',
      ...over,
    }),
  }
}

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
  it('tells on a Mac the tracks on a disk whose volume name Traktor needs and cannot be read, or that did not answer', async () => {
    const volumeNames = vi.fn(async (_mounts: string[]) => ({
      names: { 'USB 1': 'USB' },
      silent: ['Sleepy'],
    }))
    const paths = [
      '/Volumes/USB 1/a.mp3',
      '/Volumes/USB 1/b.mp3',
      '/Volumes/Gone/c.mp3',
      '/Volumes/Sleepy/e.mp3',
      '/Users/dj/d.mp3',
    ]
    const adds = await addsOnFor(deps({ platform: 'darwin', volumeNames }))('traktor', paths)
    expect(paths.map(adds)).toEqual([null, null, 'unknownDisk', 'silentDisk', null])
    expect(volumeNames).toHaveBeenCalledTimes(1)
    expect(volumeNames.mock.calls[0][0].sort()).toEqual(['Gone', 'Sleepy', 'USB 1'])
  })

  // Serato takes only the formats it plays: the plan tells the others before Llevar.
  it('tells the tracks in a format Serato does not take', async () => {
    const { deps: onMac } = mac()
    const adds = await addsOnFor(onMac)('serato', [])
    expect(adds('/Users/dj/a.opus')).toBe('formatRefused')
    expect(adds('/Users/dj/a.aiff')).toBeNull()
    expect((await addsOnFor(onMac)('virtualdj', []))('/Users/dj/a.opus')).toBeNull()
  })

  // The writers refuse these for their disk: the plan tells them the same, before Llevar.
  it('tells on a Mac a track at home when the destination keeps no library there', async () => {
    const { deps: onMac } = mac({
      seratoRoots: () => [],
      virtualdjRoots: () => [],
      bootVolume: () => '',
    })
    for (const to of ['serato', 'virtualdj', 'traktor'] as const)
      expect((await addsOnFor(onMac)(to, []))('/Users/dj/a.mp3'), to).toBe('unknownDisk')
    const { deps: withHome } = mac()
    for (const to of ['serato', 'virtualdj', 'traktor'] as const)
      expect((await addsOnFor(withHome)(to, []))('/Users/dj/a.mp3'), to).toBeNull()
  })

  it('tells on a Mac a track on a new drive when the home VirtualDJ database has no header to copy', async () => {
    const { deps: onMac, volumes, virtualdj } = mac()
    mkdirSync(join(volumes, 'USB'))
    const adds = await addsOnFor(onMac)('virtualdj', [])
    expect(adds(join(volumes, 'USB', 'a.mp3'))).toBeNull()
    writeFileSync(join(virtualdj, 'database.xml'), '')
    expect((await addsOnFor(onMac)('virtualdj', []))(join(volumes, 'USB', 'a.mp3'))).toBe(
      'unknownDisk',
    )
  })

  // A disk macOS mounts read-only (NTFS, a locked card, a read-only share) takes no library:
  // Serato and VirtualDJ keep a drive's tracks on the drive, the others at home.
  it('tells on a Mac the tracks on a drive Surco cannot write on, for the programs that write there', async () => {
    const { deps: onMac, volumes } = mac()
    for (const name of ['NTFS', 'USB']) mkdirSync(join(volumes, name))
    chmodSync(join(volumes, 'NTFS'), 0o555)
    onTestFinished(() => chmodSync(join(volumes, 'NTFS'), 0o755))
    for (const to of ['serato', 'virtualdj'] as const) {
      const adds = await addsOnFor(onMac)(to, [])
      expect(adds(join(volumes, 'NTFS', 'a.mp3')), to).toBe('readOnlyDisk')
      expect(adds(join(volumes, 'USB', 'a.mp3')), to).toBeNull()
    }
    for (const to of ['rekordbox', 'traktor', 'engine'] as const)
      expect(
        (await addsOnFor(onMac)(to, [join(volumes, 'NTFS', 'a.mp3')]))(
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
