import { cpSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import * as libraryWrite from './virtualdjLibraryWrite'
import { readVirtualdjLibrary, virtualdjLibraryRoots, virtualdjPlaylist } from './virtualdjLibrary'
import { removeVirtualdjSongs } from './virtualdjRemove'

const fixture = join(__dirname, 'virtualdjFixtures')
const FIXTURE_XML = readFileSync(join(fixture, 'database.xml'), 'utf8')
const WAV = '/Music/VirtualDJ Pruebas/Pray.wav'
const KEPT = '/Music/VirtualDJ Pruebas/Pray.aiff'

function library() {
  const base = mkdtempSync(join(tmpdir(), 'surco-vdj-remove-'))
  const dir = join(base, 'VirtualDJ')
  cpSync(fixture, dir, { recursive: true })
  let open = false
  const roots = () => virtualdjLibraryRoots(dir, join(base, 'Volumes'))
  const calls: string[] = []
  const deps = {
    backupDir: join(base, 'virtualdj-backups'),
    roots,
    virtualdjOpen: vi.fn(async () => open),
    sessionBackup: vi.fn(async () => {
      calls.push('backup')
    }),
  }
  return {
    dir,
    deps,
    calls,
    database: () => readFileSync(join(dir, 'database.xml'), 'utf8'),
    list: (id: string) =>
      virtualdjPlaylist(readVirtualdjLibrary(roots()), id).map((entry) => entry.path),
    listFile: (name: string) => readFileSync(join(dir, 'MyLists', name), 'utf8'),
    setOpen: (v: boolean) => {
      open = v
    },
  }
}

describe('removeVirtualdjSongs', () => {
  it('takes the song out of the database and out of every list that holds its file, so VirtualDJ never shows a dead entry', async () => {
    const lib = library()
    expect(await removeVirtualdjSongs([WAV], lib.deps)).toEqual(['removed'])
    expect(lib.database()).not.toContain(`FilePath="${WAV}"`)
    expect(lib.database()).toContain(`FilePath="${KEPT}"`)
    expect(lib.list('Surco prueba')).not.toContain(WAV)
    expect(lib.list('Surco prueba')).toContain(KEPT)
    expect(lib.list('Carpeta/Dentro')).not.toContain(WAV)
  })

  it('says none for a file VirtualDJ never had, and writes nothing', async () => {
    const lib = library()
    expect(await removeVirtualdjSongs(['/Music/Other.mp3'], lib.deps)).toEqual(['none'])
    expect(lib.database()).toBe(FIXTURE_XML)
    expect(lib.calls).toEqual([])
  })

  it('removes only the entry of the file asked, never another file of the same song', async () => {
    const lib = library()
    expect(await removeVirtualdjSongs([WAV, '/Music/Other.mp3'], lib.deps)).toEqual([
      'removed',
      'none',
    ])
    expect(lib.database()).toContain(`FilePath="${KEPT}"`)
  })

  it('writes nothing while VirtualDJ is open, so every file stays for it', async () => {
    const lib = library()
    lib.setOpen(true)
    expect(await removeVirtualdjSongs([WAV, KEPT], lib.deps)).toEqual(['skipped', 'skipped'])
    expect(lib.database()).toBe(FIXTURE_XML)
    expect(lib.listFile('Surco prueba.vdjfolder')).toBe(
      readFileSync(join(fixture, 'MyLists', 'Surco prueba.vdjfolder'), 'utf8'),
    )
  })

  it('skips everything when the database keeps changing under the write', async () => {
    const lib = library()
    const commit = vi.spyOn(libraryWrite, 'commitVirtualdjDraft').mockResolvedValue('changed')
    expect(await removeVirtualdjSongs([WAV], lib.deps)).toEqual(['skipped'])
    expect(commit).toHaveBeenCalledTimes(3)
    commit.mockRestore()
    expect(lib.database()).toBe(FIXTURE_XML)
  })

  it('takes the session backup before writing', async () => {
    const lib = library()
    await removeVirtualdjSongs([WAV], lib.deps)
    expect(lib.deps.sessionBackup).toHaveBeenCalled()
  })

  it('reports failed when the database was written but the lists could not be, so the file is not thrown away', async () => {
    const lib = library()
    lib.deps.virtualdjOpen
      .mockImplementationOnce(async () => false)
      .mockImplementationOnce(async () => false)
      .mockImplementation(async () => true)
    expect(await removeVirtualdjSongs([WAV], lib.deps)).toEqual(['failed'])
  })
})
