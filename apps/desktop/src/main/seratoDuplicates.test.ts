import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import { describe, expect, it, vi } from 'vitest'
import { rawFramesOf } from '../shared/serato'
import { withSeratoCues } from '../shared/seratoMarkers'
import { crateFileOf } from './seratoCrateFile'
import { parseSeratoCrate, parseSeratoDatabase } from './seratoDatabase'
import { concat, frame, track, utf16be } from './seratoDatabaseFixture'
import { seratoDatabaseHas } from './seratoDatabaseWrite'
import { replaceSeratoDuplicates } from './seratoDuplicates'
import { crateBytes, onlyBackupOf, tempsUnder, twoRoots } from './seratoLibraryFixture'
import { setSeratoMarkers } from './seratoTags'

vi.mock('electron-log/main', () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))
vi.mock('./seratoCuesWrite', () => ({ applySeratoCuesBatch: vi.fn() }))

const VERSION = frame('vrsn', utf16be('2.0/Serato Scratch LIVE Database'))
const A = 'Users/dj/Music/A.mp3'
const A2 = 'Users/dj/Music/A (1).mp3'
const B = 'Users/dj/Music/B.mp3'
const PAIR = { from: `/${A2}`, to: `/${A}` }

const entry = (path: string, extra: Record<string, string> = {}) =>
  track({ ttyp: 'mp3', pfil: path, tsng: path, ...extra })
const databaseOf = (...entries: Uint8Array[]) => Buffer.from(concat([VERSION, ...entries]))

function library(
  entries: Uint8Array[],
  crates: Parameters<typeof twoRoots>[0] = {},
): ReturnType<typeof twoRoots> & { db: string; dbBytes: Buffer } {
  const lib = twoRoots(crates)
  const db = join(lib.roots[0].dir, 'database V2')
  const dbBytes = databaseOf(...entries)
  writeFileSync(db, dbBytes)
  return { ...lib, db, dbBytes }
}

const crateOf = (lib: ReturnType<typeof twoRoots>, id: string) =>
  parseSeratoCrate(readFileSync(crateFileOf(lib.roots[0], id)))
const pathsIn = (file: string) => parseSeratoDatabase(readFileSync(file)).map((t) => t.path)
const entryBytesOf = (bytes: Uint8Array, path: string) =>
  rawFramesOf(bytes)
    ?.filter((f) => f.tag === 'otrk')
    .find((f) => parseSeratoDatabase(concat([VERSION, f.raw]))[0]?.path === path)?.raw

describe('replaceSeratoDuplicates', () => {
  it('moves the entry and its crate rows to the kept copy when Serato only holds the removed one', async () => {
    const lib = library([entry(A2), entry(B)], { internal: [['Set', [A2, B]]] })

    const results = await replaceSeratoDuplicates([PAIR], lib.deps)

    expect(results).toEqual([{ written: true, outcome: 'repointed' }])
    expect(pathsIn(lib.db)).toEqual([A, B])
    expect(crateOf(lib, 'Set')).toEqual([A, B])
  })

  // Serato drops the removed copy's asset cleanly once its entry is gone, while repointing it
  // onto the kept copy would leave two entries for one file.
  it("deletes the removed copy's entry when Serato holds both, so Serato drops it with no orphan and the kept one keeps its stars", async () => {
    const kept = entry(A, { tbpm: '124.00', tkey: '8A', tcom: '5 stars' })
    const lib = library([kept, entry(A2), entry(B)], { internal: [['Both', [A2, A, B]]] })
    const keptBefore = entryBytesOf(lib.dbBytes, A)

    const results = await replaceSeratoDuplicates([PAIR], lib.deps)

    const after = readFileSync(lib.db)
    expect(results).toEqual([{ written: true, outcome: 'replaced' }])
    expect(seratoDatabaseHas(after, A2)).toBe(false)
    expect(entryBytesOf(after, A)).toEqual(keptBefore)
    expect(crateOf(lib, 'Both')).toEqual([A, B])
  })

  it('repoints the crate rows of the removed copy in crates that lack the kept one', async () => {
    const lib = library([entry(A), entry(A2)], {
      internal: [
        ['Both', [A, A2]],
        ['Only', [B, A2]],
      ],
    })

    const results = await replaceSeratoDuplicates([PAIR], lib.deps)

    expect(results).toEqual([{ written: true, outcome: 'replaced' }])
    expect(crateOf(lib, 'Both')).toEqual([A])
    expect(crateOf(lib, 'Only')).toEqual([B, A])
  })

  // Serato adds any file a crate lists back into its database, so a row left on the removed
  // copy would bring it back as a missing file.
  it('drops crate rows of a removed copy the database never had, or Serato would add it back', async () => {
    const lib = library([entry(A), entry(B)], {
      internal: [
        ['Both', [A2, A]],
        ['Only', [A2, B]],
      ],
    })

    const results = await replaceSeratoDuplicates([PAIR], lib.deps)

    expect(results).toEqual([{ written: true, outcome: 'repointed' }])
    expect(crateOf(lib, 'Both')).toEqual([A])
    expect(crateOf(lib, 'Only')).toEqual([A, B])
    expect(readFileSync(lib.db)).toEqual(lib.dbBytes)
  })

  it('writes nothing for a copy Serato never names, and leaves a kept copy on another drive alone', async () => {
    const lib = library([entry(A2), entry(B)])

    const results = await replaceSeratoDuplicates(
      [
        { from: '/Users/dj/Music/Z (1).mp3', to: '/Users/dj/Music/Z.mp3' },
        { from: PAIR.from, to: join(lib.roots[1].root, 'Tracks/A.mp3') },
      ],
      lib.deps,
    )

    expect(results).toEqual([
      { written: false, reason: 'no-match' },
      { written: false, reason: 'other-volume' },
    ])
    expect(readFileSync(lib.db)).toEqual(lib.dbBytes)
    expect(readdirSync(lib.base)).not.toContain('serato-backups')
  })

  // A failed Serato step keeps the removed copy unsettled, so a copy Serato never had must not
  // count as a failure just because the pair sits outside the Serato library's volume.
  it('reports no match, not another volume, for a removed copy Serato never lists', async () => {
    const lib = library([entry(A2)])
    const gigOnly = { ...lib.deps, roots: () => [lib.roots[1]] }
    const gigCopy = join(lib.roots[1].root, 'Tracks/A (1).mp3')

    const results = await replaceSeratoDuplicates([PAIR, { from: gigCopy, to: PAIR.to }], gigOnly)

    expect(results).toEqual([
      { written: false, reason: 'no-match' },
      { written: false, reason: 'no-match' },
    ])
  })

  it('handles several pairs in one database in one go', async () => {
    const lib = library([entry(A), entry(A2), entry('Users/dj/Music/B (1).mp3')])

    const results = await replaceSeratoDuplicates(
      [PAIR, { from: '/Users/dj/Music/B (1).mp3', to: `/${B}` }],
      lib.deps,
    )

    expect(results).toEqual([
      { written: true, outcome: 'replaced' },
      { written: true, outcome: 'repointed' },
    ])
    expect(pathsIn(lib.db)).toEqual([A, B])
    expect(readdirSync(lib.deps.backupDir)).toHaveLength(1)
    expect(tempsUnder(lib.base)).toEqual([])
  })

  // Serato writes its own library over ours when it quits.
  it('writes nothing while Serato is open', async () => {
    const lib = library([entry(A), entry(A2)], { internal: [['Set', [A2]]] })
    const files = [lib.db, crateFileOf(lib.roots[0], 'Set')]
    const before = files.map((f) => statSync(f).mtimeMs)

    const results = await replaceSeratoDuplicates(
      [PAIR, { from: `/${B}`, to: '/Users/dj/Music/B.aiff' }],
      { ...lib.deps, seratoOpen: async () => true },
    )

    expect(results).toEqual([
      { written: false, reason: 'serato-running' },
      { written: false, reason: 'no-match' },
    ])
    expect(files.map((f) => statSync(f).mtimeMs)).toEqual(before)
    expect(readFileSync(lib.db)).toEqual(lib.dbBytes)
  })

  // Rewriting a database read only in part would lose every entry past the cut.
  it('writes nothing past a database cut short', async () => {
    const lib = library([entry(A), entry(A2)], { internal: [['Set', [A2]]] })
    const cut = lib.dbBytes.subarray(0, lib.dbBytes.length - 3)
    writeFileSync(lib.db, cut)
    const setBefore = readFileSync(crateFileOf(lib.roots[0], 'Set'))

    const results = await replaceSeratoDuplicates(
      [PAIR, { from: '/Users/dj/Music/Z (1).mp3', to: '/Users/dj/Music/Z.mp3' }],
      lib.deps,
    )

    expect(results).toEqual([
      { written: false, reason: 'unreadable' },
      { written: false, reason: 'unreadable' },
    ])
    expect(readFileSync(lib.db)).toEqual(cut)
    expect(readFileSync(crateFileOf(lib.roots[0], 'Set'))).toEqual(setBefore)
  })

  it('writes nothing past a crate cut short, since it may list the removed copy', async () => {
    const lib = library([entry(A), entry(A2)], {
      internal: [
        ['Good', [A2]],
        ['Broken', [A2]],
      ],
      truncated: ['Broken'],
    })

    const results = await replaceSeratoDuplicates([PAIR], lib.deps)

    expect(results).toEqual([{ written: false, reason: 'unreadable' }])
    expect(readFileSync(lib.db)).toEqual(lib.dbBytes)
    expect(readdirSync(lib.base)).not.toContain('serato-backups')
  })

  it('backs up what it rewrites before writing', async () => {
    const lib = library([entry(A), entry(A2)], {
      internal: [
        ['Set', [A2, B]],
        ['Other', [B]],
      ],
    })

    await replaceSeratoDuplicates([PAIR], lib.deps)

    expect(readFileSync(onlyBackupOf(lib.deps.backupDir, 'Music/database V2'))).toEqual(lib.dbBytes)
    expect(readFileSync(onlyBackupOf(lib.deps.backupDir, 'Music/Subcrates/Set.crate'))).toEqual(
      crateBytes([A2, B]),
    )
  })
})

// Serato's cues live in the removed file's own tags, so they cannot follow its row without
// writing the DJ's kept file: the row moves as before, and the measure is taken only so To review
// tells the DJ which track to check. A decode costs seconds, so only a row Serato moved takes it.
describe('replaceSeratoDuplicates and the pair measure', () => {
  const measured = () =>
    vi.fn(async () => ({
      shift: { moved: 0 },
      replaceAudio: { oldShiftMs: 0, newShiftMs: 0 },
    }))

  it('takes the measure of a row it moved onto the kept copy', async () => {
    const lib = library([entry(A2), entry(B)])
    const measure = measured()
    expect(await replaceSeratoDuplicates([{ ...PAIR, measure }], lib.deps)).toEqual([
      { written: true, outcome: 'repointed' },
    ])
    expect(measure).toHaveBeenCalledTimes(1)
  })

  it('takes no measure when it holds both copies, holds neither or stays open', async () => {
    const both = library([entry(A), entry(A2)])
    const measure = measured()
    await replaceSeratoDuplicates([{ ...PAIR, measure }], both.deps)
    await replaceSeratoDuplicates(
      [{ from: '/Users/dj/Music/none.mp3', to: `/${A}`, measure }],
      both.deps,
    )
    const open = library([entry(A2), entry(B)])
    await replaceSeratoDuplicates([{ ...PAIR, measure }], {
      ...open.deps,
      seratoOpen: async () => true,
    })
    expect(measure).not.toHaveBeenCalled()
  })

  // The kept copy the DJ chose may hold Serato cues of its own, which Serato shows on the row
  // once it moves there: telling the DJ to set them again would be false.
  it('takes no measure when the kept copy holds Serato cues of its own', async () => {
    const kept = audioFile()
    setSeratoMarkers(kept, withSeratoCues(null, [{ index: 0, ms: 2000, color: 0, name: '' }]))
    const lib = library([entry(A2), entry(B)])
    const measure = measured()
    expect(
      await replaceSeratoDuplicates([{ from: `/${A2}`, to: kept, measure }], lib.deps),
    ).toEqual([{ written: true, outcome: 'repointed' }])
    expect(pathsIn(lib.db)).toEqual([kept.slice(1), B])
    expect(measure).not.toHaveBeenCalled()
  })

  it('takes the measure when the kept copy holds no Serato cues or cannot be read', async () => {
    const bare = audioFile()
    const unreadable = join(mkdtempSync(join(tmpdir(), 'surco-serato-dup-')), 'kept.mp3')
    writeFileSync(unreadable, 'not audio')
    for (const kept of [bare, unreadable]) {
      const lib = library([entry(A2), entry(B)])
      const measure = measured()
      await replaceSeratoDuplicates([{ from: `/${A2}`, to: kept, measure }], lib.deps)
      expect(pathsIn(lib.db)).toEqual([kept.slice(1), B])
      expect(measure, kept).toHaveBeenCalledTimes(1)
    }
  })
})

function audioFile(): string {
  const file = join(mkdtempSync(join(tmpdir(), 'surco-serato-dup-')), 'kept.mp3')
  execFileSync(ffmpegStatic as unknown as string, [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'anullsrc=r=44100',
    '-t',
    '0.3',
    file,
    '-y',
  ])
  return file
}
