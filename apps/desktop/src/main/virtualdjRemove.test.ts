import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { readVirtualdjLibrary, virtualdjLibraryRoots, virtualdjPlaylist } from './virtualdjLibrary'
import * as libraryWrite from './virtualdjLibraryWrite'
import * as listsWrite from './virtualdjListsWrite'
import { removeVirtualdjSongs } from './virtualdjRemove'

const fixture = join(__dirname, 'virtualdjFixtures')

async function outcomesOf(reports: Promise<{ outcome: string }[]>): Promise<string[]> {
  return (await reports).map((r) => r.outcome)
}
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
    expect(await outcomesOf(removeVirtualdjSongs([WAV], lib.deps))).toEqual(['removed'])
    expect(lib.database()).not.toContain(`FilePath="${WAV}"`)
    expect(lib.database()).toContain(`FilePath="${KEPT}"`)
    expect(lib.list('Surco prueba')).not.toContain(WAV)
    expect(lib.list('Surco prueba')).toContain(KEPT)
    expect(lib.list('Carpeta/Dentro')).not.toContain(WAV)
  })

  it('says none for a file VirtualDJ never had, and writes nothing', async () => {
    const lib = library()
    expect(await outcomesOf(removeVirtualdjSongs(['/Music/Other.mp3'], lib.deps))).toEqual(['none'])
    expect(lib.database()).toBe(FIXTURE_XML)
    expect(lib.calls).toEqual([])
  })

  it('removes only the entry of the file asked, never another file of the same song', async () => {
    const lib = library()
    expect(await outcomesOf(removeVirtualdjSongs([WAV, '/Music/Other.mp3'], lib.deps))).toEqual([
      'removed',
      'none',
    ])
    expect(lib.database()).toContain(`FilePath="${KEPT}"`)
  })

  it('writes nothing while VirtualDJ is open, so every file stays for it', async () => {
    const lib = library()
    lib.setOpen(true)
    expect(await removeVirtualdjSongs([WAV, KEPT], lib.deps)).toEqual([
      { outcome: 'skipped', reason: 'virtualdj-running' },
      { outcome: 'skipped', reason: 'virtualdj-running' },
    ])
    expect(lib.database()).toBe(FIXTURE_XML)
    expect(lib.listFile('Surco prueba.vdjfolder')).toBe(
      readFileSync(join(fixture, 'MyLists', 'Surco prueba.vdjfolder'), 'utf8'),
    )
  })

  it('skips everything when the database keeps changing under the write', async () => {
    const lib = library()
    const commit = vi.spyOn(libraryWrite, 'commitVirtualdjDraft').mockResolvedValue('changed')
    expect(await removeVirtualdjSongs([WAV], lib.deps)).toEqual([
      { outcome: 'skipped', reason: 'write-failed' },
    ])
    expect(commit).toHaveBeenCalledTimes(3)
    commit.mockRestore()
    expect(lib.database()).toBe(FIXTURE_XML)
  })

  // Each refusal keeps its own reason, so the Activity row says what really stopped the write
  // instead of reading every one as VirtualDJ left open.
  it.each([
    ['backup-failed', 'backup-failed'],
    ['unreadable', 'unreadable'],
    ['write-failed', 'write-failed'],
    ['write-unknown', 'write-failed'],
    ['cancelled', 'virtualdj-running'],
  ] as const)(
    'keeps the reason when the database commit answers %s',
    async (commitSaid, reason) => {
      const lib = library()
      const commit = vi.spyOn(libraryWrite, 'commitVirtualdjDraft').mockResolvedValue(commitSaid)
      expect(await removeVirtualdjSongs([WAV], lib.deps)).toEqual([{ outcome: 'skipped', reason }])
      commit.mockRestore()
    },
  )

  it('takes the session backup before writing', async () => {
    const lib = library()
    await removeVirtualdjSongs([WAV], lib.deps)
    expect(lib.deps.sessionBackup).toHaveBeenCalled()
  })

  it('reports failed when the database was written but the lists could not be, so the file is not thrown away', async () => {
    const lib = library()
    const drop = vi.spyOn(listsWrite, 'dropVirtualdjListRows').mockResolvedValue('write-unknown')
    expect(await removeVirtualdjSongs([WAV], lib.deps)).toEqual([
      { outcome: 'failed', reason: 'lists-failed' },
    ])
    drop.mockRestore()
  })

  it('skips a file only a list holds while VirtualDJ is open, since nothing was written', async () => {
    const lib = library()
    const file = join(lib.dir, 'MyLists', 'Surco prueba.vdjfolder')
    const only = '/Music/ListOnly.mp3'
    writeFileSync(
      file,
      readFileSync(file, 'utf8').replace(
        '</VirtualFolder>',
        `\t<song path="${only}" size="1" idx="9" />\r\n</VirtualFolder>`,
      ),
    )
    const before = readFileSync(file, 'utf8')
    lib.setOpen(true)
    expect(await removeVirtualdjSongs([only], lib.deps)).toEqual([
      { outcome: 'skipped', reason: 'virtualdj-running' },
    ])
    expect(readFileSync(file, 'utf8')).toBe(before)
  })

  it('gives a path repeated in one call the same outcome every time', async () => {
    const lib = library()
    expect(await outcomesOf(removeVirtualdjSongs([WAV, WAV], lib.deps))).toEqual([
      'removed',
      'removed',
    ])
  })
})

describe('removeVirtualdjSongs with a way to ask for VirtualDJ to close', () => {
  it('asks before reading the database, even for a song it never held, since a running VirtualDJ may hold unsaved songs', async () => {
    const lib = library()
    const order: string[] = []
    const ensureClosed = vi.fn(async () => {
      order.push('ask')
      return true
    })
    const roots = lib.deps.roots
    const deps = {
      ...lib.deps,
      roots: () => {
        order.push('read')
        return roots()
      },
      ensureClosed,
    }
    expect(await outcomesOf(removeVirtualdjSongs(['/Music/Other.mp3'], deps))).toEqual(['none'])
    expect(ensureClosed).toHaveBeenCalledTimes(1)
    expect(order[0]).toBe('ask')
  })

  it('asks once when something has to be written, then writes', async () => {
    const lib = library()
    const ensureClosed = vi.fn(async () => true)
    expect(await outcomesOf(removeVirtualdjSongs([WAV], { ...lib.deps, ensureClosed }))).toEqual([
      'removed',
    ])
    expect(ensureClosed).toHaveBeenCalledTimes(1)
    expect(lib.database()).not.toContain(`FilePath="${WAV}"`)
  })

  it('skips and writes nothing when the user declines', async () => {
    const lib = library()
    expect(
      await removeVirtualdjSongs([WAV], { ...lib.deps, ensureClosed: async () => false }),
    ).toEqual([{ outcome: 'skipped', reason: 'virtualdj-running' }])
    expect(lib.database()).toBe(FIXTURE_XML)
  })
})
