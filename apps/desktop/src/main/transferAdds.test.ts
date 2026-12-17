import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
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
    const adds = await addsOnFor(deps())('traktor')
    expect(adds('C:\\Music\\a.mp3')).toBeNull()
    expect(adds('D:\\Music\\a.mp3')).toBe('unknownDisk')
  })

  it('lets Engine on Windows add only on the drive of its library, the one its relative path can reach', async () => {
    const adds = await addsOnFor(deps())('engine')
    expect(adds('C:\\Music\\a.mp3')).toBeNull()
    expect(adds('D:\\Music\\a.mp3')).toBe('unknownDisk')
  })

  it('lets VirtualDJ on Windows add on the home drive and on a drive with its own database', async () => {
    const adds = await addsOnFor(deps())('virtualdj')
    expect(adds('C:\\Music\\a.mp3')).toBeNull()
    expect(adds('E:\\Music\\a.mp3')).toBeNull()
    expect(adds('D:\\Music\\a.mp3')).toBe('unknownDisk')
  })

  it('refuses a network path on Windows for every destination', async () => {
    for (const to of ['rekordbox', 'traktor', 'engine', 'virtualdj'] as const)
      expect((await addsOnFor(deps())(to))('\\\\nas\\music\\a.mp3')).toBe('networkPath')
  })

  it('reads no library on a Mac, where every destination takes any disk', async () => {
    const unread = () => {
      throw new Error('read')
    }
    const mac = deps({
      platform: 'darwin',
      traktorNml: unread,
      engineLibraryDir: unread,
      virtualdjRoots: unread,
    })
    for (const to of ['rekordbox', 'traktor', 'engine', 'serato', 'virtualdj'] as const)
      expect((await addsOnFor(mac)(to))('/Volumes/Public/a.mp3')).toBeNull()
  })

  it('takes a Traktor collection it cannot read as one that names no drive', async () => {
    const adds = await addsOnFor(deps({ traktorNml: () => join(tmpdir(), 'surco-no-such.nml') }))(
      'traktor',
    )
    expect(adds('C:\\Music\\a.mp3')).toBe('unknownDisk')
  })
})
