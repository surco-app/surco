import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { crateFileOf } from './seratoCrateFile'
import { parseSeratoCrate, parseSeratoDatabase } from './seratoDatabase'
import { concat, frame, track, utf16be } from './seratoDatabaseFixture'
import { tempsUnder, twoRoots } from './seratoLibraryFixture'
import { removeSeratoTracks, seratoCutShortFor, seratoListsAny } from './seratoRemove'

vi.mock('electron-log/main', () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))
vi.mock('./seratoCuesWrite', () => ({ applySeratoCuesBatch: vi.fn() }))

const VERSION = frame('vrsn', utf16be('2.0/Serato Scratch LIVE Database'))
const A = 'Users/dj/Music/A.mp3'
const B = 'Users/dj/Music/B.mp3'
const CAFE = 'Users/dj/Music/Café.mp3'

const entry = (path: string) => track({ ttyp: 'mp3', pfil: path, tsng: path })

function library(entries: Uint8Array[], crates: Parameters<typeof twoRoots>[0] = {}) {
  const lib = twoRoots(crates)
  const db = join(lib.roots[0].dir, 'database V2')
  const dbBytes = Buffer.from(concat([VERSION, ...entries]))
  writeFileSync(db, dbBytes)
  return { ...lib, db, dbBytes }
}

const crateOf = (lib: ReturnType<typeof twoRoots>, id: string) =>
  parseSeratoCrate(readFileSync(crateFileOf(lib.roots[0], id)))
const pathsIn = (file: string) => parseSeratoDatabase(readFileSync(file)).map((t) => t.path)

describe('removeSeratoTracks', () => {
  it('deletes the entry and every crate row, so Serato drops the asset on launch with no orphan', async () => {
    const lib = library([entry(A), entry(B)], {
      internal: [
        ['Set', [A, B]],
        ['Other', [A]],
      ],
    })

    const reports = await removeSeratoTracks([`/${A}`, '/Users/dj/Music/Z.mp3'], lib.deps)

    expect(reports).toEqual([{ outcome: 'removed' }, { outcome: 'none' }])
    expect(pathsIn(lib.db)).toEqual([B])
    expect(crateOf(lib, 'Set')).toEqual([B])
    expect(crateOf(lib, 'Other')).toEqual([])
    expect(readdirSync(lib.deps.backupDir)).toHaveLength(1)
    expect(tempsUnder(lib.base)).toEqual([])
  })

  // Files copied from Finder can carry decomposed accents, and a row left on one is a track the
  // DJ threw away coming back.
  it('finds an entry stored decomposed', async () => {
    const stored = CAFE.normalize('NFD')
    const lib = library([entry(stored), entry(B)], { internal: [['Set', [stored, B]]] })

    const reports = await removeSeratoTracks([`/${CAFE.normalize('NFC')}`], lib.deps)

    expect(reports).toEqual([{ outcome: 'removed' }])
    expect(pathsIn(lib.db)).toEqual([B])
    expect(crateOf(lib, 'Set')).toEqual([B])
  })

  // Serato adds any file a crate lists back into its database, so a row left on the thrown-away
  // file would bring it back as a missing track.
  it('drops crate rows of a file the database never had, or Serato would add it back', async () => {
    const lib = library([entry(B)], { internal: [['Set', [A, B]]] })

    const reports = await removeSeratoTracks([`/${A}`], lib.deps)

    expect(reports).toEqual([{ outcome: 'unlisted' }])
    expect(crateOf(lib, 'Set')).toEqual([B])
    expect(readFileSync(lib.db)).toEqual(lib.dbBytes)
  })

  // Serato writes its own library over ours when it quits.
  it('writes nothing while Serato is open', async () => {
    const lib = library([entry(A), entry(B)], { internal: [['Set', [A]]] })
    const files = [lib.db, crateFileOf(lib.roots[0], 'Set')]
    const before = files.map((f) => statSync(f).mtimeMs)

    const reports = await removeSeratoTracks([`/${A}`, '/Users/dj/Music/Z.mp3'], {
      ...lib.deps,
      seratoOpen: async () => true,
    })

    expect(reports).toEqual([{ outcome: 'skipped', reason: 'serato-running' }, { outcome: 'none' }])
    expect(files.map((f) => statSync(f).mtimeMs)).toEqual(before)
    expect(readFileSync(lib.db)).toEqual(lib.dbBytes)
  })

  // A crate read only in part may list the file past the cut, and rewriting it would lose every
  // row there.
  it('writes nothing past a crate cut short', async () => {
    const lib = library([entry(A), entry(B)], {
      internal: [
        ['Good', [A]],
        ['Broken', [A]],
      ],
      truncated: ['Broken'],
    })
    const goodBefore = readFileSync(crateFileOf(lib.roots[0], 'Good'))

    const reports = await removeSeratoTracks([`/${A}`, `/${B}`], lib.deps)

    expect(reports).toEqual([
      { outcome: 'failed', reason: 'unreadable' },
      { outcome: 'failed', reason: 'unreadable' },
    ])
    expect(readFileSync(lib.db)).toEqual(lib.dbBytes)
    expect(readFileSync(crateFileOf(lib.roots[0], 'Good'))).toEqual(goodBefore)
    expect(readdirSync(lib.base)).not.toContain('serato-backups')
  })
})

describe('seratoListsAny', () => {
  it('tells a file Serato names in its database or a crate from one it never had', () => {
    const lib = library([entry(A)], { internal: [['Set', [B]]] })

    expect(seratoListsAny([`/${A}`], lib.roots)).toBe(true)
    expect(seratoListsAny([`/${B}`], lib.roots)).toBe(true)
    expect(seratoListsAny(['/Users/dj/Music/Z.mp3'], lib.roots)).toBe(false)
  })
})

describe('seratoCutShortFor', () => {
  // The removal asks this before any library writes, so a Serato library the run would refuse
  // stops every library and none is left half-changed.
  it('says when the run would refuse the files for a Serato library cut short', () => {
    const lib = library([entry(A)], { internal: [['Broken', [A]]], truncated: ['Broken'] })

    expect(seratoCutShortFor([`/${A}`], lib.roots)).toBe(true)
    expect(seratoCutShortFor(['/Volumes/Elsewhere/Z.mp3'], lib.roots)).toBe(false)
  })

  it('says no for a library read in full', () => {
    const lib = library([entry(A)], { internal: [['Set', [A]]] })

    expect(seratoCutShortFor([`/${A}`], lib.roots)).toBe(false)
  })
})
