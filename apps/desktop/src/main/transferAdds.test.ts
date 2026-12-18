import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { addsOnFor } from './transferAdds'

const deps = (over: Partial<Parameters<typeof addsOnFor>[0]> = {}) => ({
  platform: 'win32',
  volumes: join(tmpdir(), 'surco-transfer-adds-no-volumes'),
  seratoRoots: () => [],
  volumeNames: async (mounts: string[]) => ({
    names: Object.fromEntries(mounts.map((m) => [m, m])),
    silent: [] as string[],
  }),
  bootVolume: () => 'Macintosh HD',
  traktorDisks: async () => ({ letters: ['C'], volumes: ['Macintosh HD'] }),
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
    // The collection already naming the mount folder lends its id, as the writer takes it.
    const known = await addsOnFor(
      deps({
        platform: 'darwin',
        volumeNames,
        traktorDisks: async () => ({ letters: [], volumes: ['Gone'] }),
      }),
    )('traktor', paths)
    expect(known('/Volumes/Gone/c.mp3')).toBeNull()
  })

  // Serato takes only the formats it plays: the plan tells the others before Llevar.
  it('tells the tracks in a format Serato does not take', async () => {
    const { deps: onMac } = mac()
    const paths = ['/Users/dj/a.opus', '/Users/dj/a.aiff']
    const adds = await addsOnFor(onMac)('serato', paths)
    expect(adds('/Users/dj/a.opus')).toBe('formatRefused')
    expect(adds('/Users/dj/a.aiff')).toBeNull()
    expect((await addsOnFor(onMac)('virtualdj', paths))('/Users/dj/a.opus')).toBeNull()
  })

  // The writers refuse these for their disk: the plan tells them the same, before Llevar.
  it('tells on a Mac a track at home when the destination keeps no library there', async () => {
    const { deps: onMac } = mac({
      seratoRoots: () => [],
      virtualdjRoots: () => [],
      bootVolume: () => '',
    })
    const home = ['/Users/dj/a.mp3']
    for (const to of ['serato', 'virtualdj', 'traktor'] as const)
      expect((await addsOnFor(onMac)(to, home))(home[0]), to).toBe('unknownDisk')
    const { deps: withHome } = mac()
    for (const to of ['serato', 'virtualdj', 'traktor'] as const)
      expect((await addsOnFor(withHome)(to, home))(home[0]), to).toBeNull()
  })

  it('tells on a Mac a track on a new drive when the home VirtualDJ database has no header to copy', async () => {
    const { deps: onMac, volumes, virtualdj } = mac()
    mkdirSync(join(volumes, 'USB'))
    const path = join(volumes, 'USB', 'a.mp3')
    const adds = await addsOnFor(onMac)('virtualdj', [path])
    expect(adds(path)).toBeNull()
    writeFileSync(join(virtualdj, 'database.xml'), '')
    expect((await addsOnFor(onMac)('virtualdj', [path]))(path)).toBe('unknownDisk')
  })

  // A sleeping NAS kept the main process waiting on every question: the plan asks each disk
  // off the main thread for a short while and tells one that does not answer for that.
  it('tells on a Mac a track on a disk that does not answer in time', async () => {
    const { deps: onMac, volumes } = mac()
    const path = join(volumes, 'Sleepy', 'a.mp3')
    const probe = {
      lstat: () => new Promise<never>(() => {}),
      readlink: async () => '/',
      access: () => new Promise<never>(() => {}),
      timeoutMs: 20,
    }
    for (const to of ['serato', 'virtualdj'] as const)
      expect((await addsOnFor({ ...onMac, probe })(to, [path]))(path), to).toBe('silentDisk')
  })

  // An unplugged disk is told as missing, as the writers tell it, not as one Surco cannot write on.
  it('tells on a Mac a track on a disk no longer plugged in as missing', async () => {
    const { deps: onMac, volumes } = mac()
    const path = join(volumes, 'Gone', 'a.mp3')
    for (const to of ['serato', 'virtualdj'] as const)
      expect((await addsOnFor(onMac)(to, [path]))(path), to).toBe('missing')
  })

  // A disk macOS mounts read-only (NTFS, a locked card, a read-only share) takes no library:
  // Serato and VirtualDJ keep a drive's tracks on the drive, the others at home.
  it('tells on a Mac the tracks on a drive Surco cannot write on, for the programs that write there', async () => {
    const { deps: onMac, volumes } = mac()
    for (const name of ['NTFS', 'USB']) mkdirSync(join(volumes, name))
    chmodSync(join(volumes, 'NTFS'), 0o555)
    onTestFinished(() => chmodSync(join(volumes, 'NTFS'), 0o755))
    for (const to of ['serato', 'virtualdj'] as const) {
      const adds = await addsOnFor(onMac)(
        to,
        ['NTFS', 'USB'].map((d) => join(volumes, d, 'a.mp3')),
      )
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
    const unread = async () => {
      throw new Error('unreadable')
    }
    const adds = await addsOnFor(deps({ traktorDisks: unread }))('traktor', [])
    expect(adds('C:\\Music\\a.mp3')).toBe('unknownDisk')
  })
})
