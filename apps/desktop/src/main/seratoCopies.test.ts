import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('./seratoCuesWrite', () => ({ applySeratoCuesBatch: vi.fn() }))

import { HISTORY_KEEP } from './libraryHistory'
import {
  listSeratoCopies,
  recoverSeratoCopies,
  removeOldSeratoSessionCopy,
  restoreSeratoCopy,
  seratoCopyKey,
  takeSeratoCopy,
} from './seratoCopies'
import { crateFileOf } from './seratoCrateFile'
import type { SeratoLibraryRoot } from './seratoLibrary'
import { twoRoots } from './seratoLibraryFixture'
import { commitSeratoDraft, createSeratoDraft } from './seratoLibraryWrite'

function library() {
  const lib = twoRoots({ internal: ['House', 'Techno'], gig: ['Warmup'] })
  for (const [i, root] of lib.roots.entries())
    writeFileSync(join(root.dir, 'database V2'), `database ${i}`)
  let clock = Date.parse('2026-12-13T10:00:00.000Z')
  const now = () => {
    clock += 60_000
    return new Date(clock)
  }
  const deps = { backupDir: lib.deps.backupDir, roots: lib.deps.roots, now }
  const restoreDeps = () => ({
    ...deps,
    ensureClosed: vi.fn(async () => true),
    isRunning: vi.fn(async () => false),
    discardQueue: vi.fn(),
    busy: () => false,
    seratoOpen: vi.fn(async () => false),
  })
  const text = (file: string) => readFileSync(file, 'utf8')
  return { ...lib, deps, restoreDeps, text }
}

// The home library and an external drive named Music, each with its own database and crate.
function homeAndDriveNamedMusic() {
  const base = mkdtempSync(join(tmpdir(), 'surco-serato-music-drive-'))
  const roots: SeratoLibraryRoot[] = [
    { dir: join(base, 'home', 'Music', '_Serato_'), root: '/' },
    { dir: join(base, 'Volumes', 'Music', '_Serato_'), root: join(base, 'Volumes', 'Music') },
  ]
  for (const [i, root] of roots.entries()) {
    mkdirSync(join(root.dir, 'Subcrates'), { recursive: true })
    writeFileSync(join(root.dir, 'database V2'), i === 0 ? 'home database' : 'drive database')
    writeFileSync(crateFileOf(root, i === 0 ? 'Home' : 'Drive'), `crate ${i}`)
  }
  let clock = Date.parse('2026-12-13T10:00:00.000Z')
  const now = () => {
    clock += 60_000
    return new Date(clock)
  }
  const deps = { backupDir: join(base, 'serato-backups'), roots: () => roots, now }
  const restoreDeps = {
    ...deps,
    ensureClosed: vi.fn(async () => true),
    isRunning: vi.fn(async () => false),
    discardQueue: vi.fn(),
    busy: () => false,
    seratoOpen: vi.fn(async () => false),
  }
  return { roots, deps, restoreDeps }
}

// How copies were stored before each copy named its libraries: one folder per library, Music
// for the home one and the drive's name for a drive, and a manifest with only reason and time.
function legacyCopy(backupDir: string, folders: Record<string, string>): string {
  const name = '2026-12-01T10-00-00-000Z'
  const folder = join(backupDir, 'history', name)
  for (const [label, database] of Object.entries(folders)) {
    mkdirSync(join(folder, label, 'Subcrates'), { recursive: true })
    writeFileSync(join(folder, label, 'database V2'), database)
  }
  writeFileSync(join(folder, 'copy.json'), JSON.stringify({ reason: 'run', takenAt: 1 }))
  return `history/${name}`
}

describe('Serato copies', () => {
  it('copies the database and every crate of each Serato library', () => {
    const lib = library()
    const copy = takeSeratoCopy(lib.deps, 'run')
    const folder = join(lib.deps.backupDir, copy.id)
    expect(readFileSync(join(folder, 'Music', 'database V2'), 'utf8')).toBe('database 0')
    expect(readdirSync(join(folder, 'Music', 'Subcrates')).sort()).toEqual([
      'House.crate',
      'Techno.crate',
    ])
    expect(readFileSync(join(folder, 'Volumes', 'Gig', 'database V2'), 'utf8')).toBe('database 1')
    expect(readdirSync(join(folder, 'Volumes', 'Gig', 'Subcrates'))).toEqual(['Warmup.crate'])
    expect(copy.collectionPath).toBe(seratoCopyKey(lib.roots))
    expect(copy.collectionPath).toBe(join(lib.roots[0].dir, 'database V2'))
    expect(listSeratoCopies(lib.deps).copies.map((c) => c.id)).toEqual([copy.id])
  })

  it('keeps the copies when the write backups rotate', async () => {
    const lib = library()
    const copy = takeSeratoCopy(lib.deps, 'run')
    const file = join(lib.roots[0].dir, 'database V2')
    for (let i = 0; i < 25; i++) {
      const draft = createSeratoDraft()
      draft.write(file, Buffer.from(`edit ${i}`))
      await commitSeratoDraft(draft, { ...lib.deps, seratoOpen: async () => false })
    }
    expect(existsSync(join(lib.deps.backupDir, copy.id, 'copy.json'))).toBe(true)
    expect(readdirSync(lib.deps.backupDir).filter((n) => n !== 'history')).toHaveLength(20)
  })

  it('keeps only the latest copies of the same kind', () => {
    const lib = library()
    for (let i = 0; i < HISTORY_KEEP + 3; i++) takeSeratoCopy(lib.deps, 'run')
    expect(readdirSync(join(lib.deps.backupDir, 'history'))).toHaveLength(HISTORY_KEEP)
  })

  it('brings the database and crates back and removes crates made after the copy', async () => {
    const lib = library()
    const copy = takeSeratoCopy(lib.deps, 'run')
    const house = crateFileOf(lib.roots[0], 'House')
    const original = readFileSync(house)
    writeFileSync(house, 'changed')
    writeFileSync(join(lib.roots[0].dir, 'database V2'), 'new database')
    const later = crateFileOf(lib.roots[1], 'Later')
    writeFileSync(later, 'later')
    const deps = lib.restoreDeps()
    expect(await restoreSeratoCopy(copy.id, deps)).toEqual({ ok: true })
    expect(readFileSync(house)).toEqual(original)
    expect(lib.text(join(lib.roots[0].dir, 'database V2'))).toBe('database 0')
    expect(existsSync(later)).toBe(false)
    expect(existsSync(crateFileOf(lib.roots[1], 'Warmup'))).toBe(true)
    expect(deps.discardQueue).toHaveBeenCalledTimes(1)
  })

  it('saves how the library is before restoring', async () => {
    const lib = library()
    const copy = takeSeratoCopy(lib.deps, 'run')
    writeFileSync(join(lib.roots[0].dir, 'database V2'), 'new database')
    await restoreSeratoCopy(copy.id, lib.restoreDeps())
    const { restore } = listSeratoCopies(lib.deps)
    expect(restore?.reason).toBe('restore')
    const saved = join(lib.deps.backupDir, restore?.id as string, 'Music', 'database V2')
    expect(lib.text(saved)).toBe('new database')
  })

  // Both libraries used to land in one Music folder: the drive's database overwrote the home
  // one in the copy, and restoring it wrote the drive's library into the home _Serato_.
  it('keeps the home library and a drive named Music apart and restores each to its own place', async () => {
    const lib = homeAndDriveNamedMusic()
    const copy = takeSeratoCopy(lib.deps, 'run')
    const [home, drive] = lib.roots
    writeFileSync(join(home.dir, 'database V2'), 'home later')
    writeFileSync(join(drive.dir, 'database V2'), 'drive later')
    expect(await restoreSeratoCopy(copy.id, lib.restoreDeps)).toEqual({ ok: true })
    expect(readFileSync(join(home.dir, 'database V2'), 'utf8')).toBe('home database')
    expect(readFileSync(join(drive.dir, 'database V2'), 'utf8')).toBe('drive database')
    expect(readdirSync(join(home.dir, 'Subcrates'))).toEqual(['Home.crate'])
    expect(readdirSync(join(drive.dir, 'Subcrates'))).toEqual(['Drive.crate'])
  })

  it('still restores a copy taken before copies named their libraries', async () => {
    const lib = library()
    const copy = legacyCopy(lib.deps.backupDir, { Music: 'old home', Gig: 'old gig' })
    expect(await restoreSeratoCopy(copy, lib.restoreDeps())).toEqual({ ok: true })
    expect(lib.text(join(lib.roots[0].dir, 'database V2'))).toBe('old home')
    expect(lib.text(join(lib.roots[1].dir, 'database V2'))).toBe('old gig')
  })

  // Such a copy cannot say whether its Music folder is the home library or the drive, so
  // restoring it could put one library in the other's place.
  it('refuses an old copy while a drive named Music is connected', async () => {
    const lib = homeAndDriveNamedMusic()
    const copy = legacyCopy(lib.deps.backupDir, { Music: 'old' })
    expect(await restoreSeratoCopy(copy, lib.restoreDeps)).toEqual({
      ok: false,
      reason: 'not-found',
    })
    expect(readFileSync(join(lib.roots[0].dir, 'database V2'), 'utf8')).toBe('home database')
  })

  // A drive that was plugged in when the copy was taken must not lock the home library out of
  // its own backups once the drive is gone; the DJ is told which library stayed as it is.
  it('restores the libraries still connected and names the drive it had to skip', async () => {
    const lib = library()
    const copy = takeSeratoCopy(lib.deps, 'run')
    const homeOnly = () => [lib.roots[0]]
    writeFileSync(join(lib.roots[0].dir, 'database V2'), 'new database')
    const deps = { ...lib.restoreDeps(), roots: homeOnly }

    expect(await restoreSeratoCopy(copy.id, deps)).toEqual({ ok: true, skipped: ['Gig'] })

    expect(lib.text(join(lib.roots[0].dir, 'database V2'))).toBe('database 0')
    const { restore } = listSeratoCopies({ ...lib.deps, roots: homeOnly })
    const saved = join(lib.deps.backupDir, restore?.id as string)
    expect(readdirSync(saved).sort()).toEqual(['Music', 'copy.json'])
    expect(lib.text(join(saved, 'Music', 'database V2'))).toBe('new database')
  })

  it('refuses a copy none of whose libraries is connected', async () => {
    const lib = library()
    const copy = takeSeratoCopy(lib.deps, 'run')
    const other = { dir: join(lib.base, 'Other', '_Serato_'), root: join(lib.base, 'Other') }
    const deps = { ...lib.restoreDeps(), roots: () => [other] }
    expect(await restoreSeratoCopy(copy.id, deps)).toEqual({ ok: false, reason: 'not-found' })
  })

  it('refuses while Serato is open and changes nothing', async () => {
    const lib = library()
    const copy = takeSeratoCopy(lib.deps, 'run')
    writeFileSync(join(lib.roots[0].dir, 'database V2'), 'new database')
    const closed = { ...lib.restoreDeps(), ensureClosed: vi.fn(async () => false) }
    expect(await restoreSeratoCopy(copy.id, closed)).toEqual({ ok: false, reason: 'running' })
    const reopened = { ...lib.restoreDeps(), isRunning: vi.fn(async () => true) }
    expect(await restoreSeratoCopy(copy.id, reopened)).toEqual({ ok: false, reason: 'running' })
    const opening = { ...lib.restoreDeps(), seratoOpen: vi.fn(async () => true) }
    expect(await restoreSeratoCopy(copy.id, opening)).toEqual({ ok: false, reason: 'running' })
    expect(lib.text(join(lib.roots[0].dir, 'database V2'))).toBe('new database')
    expect(closed.discardQueue).not.toHaveBeenCalled()
    expect(listSeratoCopies(lib.deps).restore).toBeNull()
  })

  it('refuses a copy that is not there', async () => {
    const lib = library()
    expect(await restoreSeratoCopy('history/2026-01-01T00-00-00-000Z', lib.restoreDeps())).toEqual({
      ok: false,
      reason: 'not-found',
    })
  })

  it('takes no copy when the crates cannot be read, or restoring it would delete every crate', () => {
    const lib = library()
    const subcrates = join(lib.roots[1].dir, 'Subcrates')
    rmSync(subcrates, { recursive: true })
    writeFileSync(subcrates, 'not a folder')
    expect(() => takeSeratoCopy(lib.deps, 'run')).toThrow()
    expect(listSeratoCopies(lib.deps).copies).toEqual([])
    expect(readdirSync(join(lib.deps.backupDir, 'history'))).toEqual([])
  })

  it('treats a library without a Subcrates folder as having no crates', () => {
    const lib = library()
    rmSync(join(lib.roots[1].dir, 'Subcrates'), { recursive: true })
    const copy = takeSeratoCopy(lib.deps, 'run')
    expect(existsSync(join(lib.deps.backupDir, copy.id, 'Volumes', 'Gig', 'database V2'))).toBe(
      true,
    )
  })

  it('drops a copy left half taken', () => {
    const lib = library()
    const copy = takeSeratoCopy(lib.deps, 'run')
    const history = join(lib.deps.backupDir, 'history')
    mkdirSync(join(history, '2026-12-13T11-00-00-000Z.partial', 'Music'), { recursive: true })
    recoverSeratoCopies(lib.deps)
    expect(readdirSync(history).filter((n) => n.endsWith('.partial'))).toEqual([])
    expect(listSeratoCopies(lib.deps).copies.map((c) => c.id)).toEqual([copy.id])
  })
})

describe('removeOldSeratoSessionCopy', () => {
  // Older versions kept a session copy of the Serato library in userData/serato-session. Copias
  // took its place, and nothing else would ever delete it. Only that folder goes: the copies and
  // backups next to it are the DJ's way back.
  it('removes the old session folder and leaves everything else in userData', () => {
    const userData = mkdtempSync(join(tmpdir(), 'surco-userdata-'))
    mkdirSync(join(userData, 'serato-session', 'Music'), { recursive: true })
    writeFileSync(join(userData, 'serato-session', 'Music', 'database V2'), 'old')
    mkdirSync(join(userData, 'serato-backups', 'history'), { recursive: true })
    writeFileSync(join(userData, 'serato-session-notes'), 'keep')
    removeOldSeratoSessionCopy(userData)
    expect(readdirSync(userData).sort()).toEqual(['serato-backups', 'serato-session-notes'])
    expect(readdirSync(join(userData, 'serato-backups'))).toEqual(['history'])
  })

  it('does nothing when the folder was never there', () => {
    const userData = mkdtempSync(join(tmpdir(), 'surco-userdata-'))
    expect(() => removeOldSeratoSessionCopy(userData)).not.toThrow()
    expect(readdirSync(userData)).toEqual([])
  })
})
