import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import Database from 'better-sqlite3-multiple-ciphers'
import log from 'electron-log/main'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyMetadata } from '../shared/metadata'
import type { CommentMode } from '../shared/phraseCount'
import type { PlaylistTrackRef, RekordboxPlaylistEdit } from '../shared/types'
import type { ContentFacts } from './rekordboxContentAdd'
import { openRekordboxDb, REKORDBOX_KEY } from './rekordboxDb'
import { rekordboxMetaFrom } from './rekordboxMetadata'
import {
  ORGANISE_FIXTURE,
  type PlaylistFixture,
  rekordboxFixtureKey,
  TWIN_PATHS,
  writeRekordboxPlaylistFixture,
} from './rekordboxPlaylistsFixture'

// The probe shells out to pgrep/tasklist; pinned so the suite never depends on whether
// rekordbox happens to be open on the machine running it.
vi.mock('./rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))

vi.mock('./rekordboxDb', async (importOriginal) => {
  const real = await importOriginal<typeof import('./rekordboxDb')>()
  return { ...real, openRekordboxDb: vi.fn(real.openRekordboxDb) }
})

// The real generator by default; one test feeds it IDs to prove which ones a creation skips.
vi.mock('./rekordboxPlaylistEdit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./rekordboxPlaylistEdit')>()
  return { ...actual, randomPlaylistId: vi.fn(actual.randomPlaylistId) }
})

import { backupOf } from './libraryBackups'
import { copyFolder, listCopies } from './libraryHistory'
import { randomPlaylistId } from './rekordboxPlaylistEdit'
import {
  applyRekordboxBatch,
  editRekordboxPlaylist,
  keepFirst,
  replaceFile,
} from './rekordboxPlaylistWrite'
import { isRekordboxRunning } from './rekordboxProcess'
import { createRekordboxQueue } from './rekordboxQueue'
import type { CommentOp, QueueOp } from './rekordboxQueueOps'
import { createSessionBackup, restoreCollection } from './rekordboxSessionBackup'
import { readExportSelection } from './usbExportSource'

const NOW = new Date('2026-10-15T18:00:00.000Z')
const MOVE: RekordboxPlaylistEdit = {
  kind: 'move',
  playlistId: '2000',
  linkIds: ['f6'],
  beforeLinkId: 'f1',
}
const CREATE: RekordboxPlaylistEdit = {
  kind: 'create',
  parentId: 'root',
  name: 'Bolo',
  folder: false,
}

beforeEach(() => {
  vi.mocked(isRekordboxRunning).mockReset()
  vi.mocked(isRekordboxRunning).mockResolvedValue(false)
})

async function collection(over: Partial<PlaylistFixture> = {}): Promise<string> {
  const path = join(await mkdtemp(join(tmpdir(), 'surco-rbwrite-')), 'master.db')
  writeRekordboxPlaylistFixture(path, { ...ORGANISE_FIXTURE, xml: true, ...over })
  return path
}

function deps(over: Record<string, unknown> = {}) {
  return {
    ensureClosed: vi.fn(async () => true),
    sessionBackup: vi.fn(async () => {}),
    now: () => NOW,
    ...TWIN_PATHS,
    ...over,
  }
}

function linkIds(path: string, playlistId: string): string[] {
  const db = openRekordboxDb(path, { readonly: true, key: rekordboxFixtureKey() })
  if (!db) throw new Error('did not open')
  try {
    return (
      db
        .prepare('SELECT ID FROM djmdSongPlaylist WHERE PlaylistID = ? ORDER BY TrackNo')
        .all(playlistId) as { ID: string }[]
    ).map((r) => r.ID)
  } finally {
    db.close()
  }
}

function linkRows(path: string, playlistId: string): { ContentID: string; TrackNo: number }[] {
  const db = openRekordboxDb(path, { readonly: true, key: rekordboxFixtureKey() })
  if (!db) throw new Error('did not open')
  try {
    return (
      db
        .prepare(
          'SELECT ContentID, TrackNo FROM djmdSongPlaylist WHERE PlaylistID = ? ORDER BY TrackNo',
        )
        .all(playlistId) as { ContentID: string; TrackNo: number }[]
    ).map((r) => ({ ContentID: String(r.ContentID), TrackNo: r.TrackNo }))
  } finally {
    db.close()
  }
}

function playlistNamed(path: string, name: string): unknown {
  const db = openRekordboxDb(path, { readonly: true, key: rekordboxFixtureKey() })
  if (!db) throw new Error('did not open')
  try {
    return db.prepare('SELECT ID FROM djmdPlaylist WHERE Name = ?').get(name)
  } finally {
    db.close()
  }
}

function childIds(path: string, parentId: string): string[] {
  const db = openRekordboxDb(path, { readonly: true, key: rekordboxFixtureKey() })
  if (!db) throw new Error('did not open')
  try {
    return (
      db
        .prepare(
          'SELECT ID FROM djmdPlaylist WHERE ParentID = ? AND coalesce(rb_local_deleted, 0) = 0 ORDER BY Seq, ID',
        )
        .all(parentId) as { ID: string }[]
    ).map((r) => String(r.ID))
  } finally {
    db.close()
  }
}

const FACTORY = ['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7']

// Turns this write's copies into garbage, so a test can tell whether a failure was undone
// by SQLite or by copying a file back over the user's collection.
function spoilBackups(path: string): void {
  for (const file of [path, join(path, '..', 'masterPlaylists6.xml')]) {
    if (existsSync(backupOf(file, 'backup'))) writeFileSync(backupOf(file, 'backup'), 'spoiled')
  }
}

describe('editRekordboxPlaylist', () => {
  it('adds what the collection has and reports the rest by reason', async () => {
    const path = await collection()
    const result = await editRekordboxPlaylist(
      path,
      {
        kind: 'add',
        playlistId: '3000',
        tracks: [
          { paths: ['/Users/dj/Music/Music/Gowan.wav'] },
          { paths: ['/Volumes/Public/Music/Ekkah.wav'] },
          { paths: ['/Volumes/Public/Music/new.wav'] },
          { paths: ['/Volumes/Public/Music/Play This Song.wav'] },
        ],
      },
      deps(),
    )
    expect(result).toEqual({
      applied: true,
      report: { added: 1, already: 1, notInCollection: 1, ambiguous: 1 },
    })
    expect(linkIds(path, '3000')).toHaveLength(3)
  })

  it('creates a playlist already holding its tracks in one write, so a queued session never lands empty', async () => {
    const path = await collection()
    const d = deps()
    const result = await editRekordboxPlaylist(
      path,
      {
        ...CREATE,
        tracks: [
          { paths: ['/Users/dj/Music/Music/Gowan.wav'] },
          { paths: ['/Volumes/Public/Music/Ekkah.wav'] },
          { paths: ['/Volumes/Public/Music/new.wav'] },
          { paths: ['/Volumes/Public/Music/Play This Song.wav'] },
        ],
      },
      d,
    )
    if (!result.applied || !result.createdId) throw new Error(JSON.stringify(result))
    expect(result.report).toEqual({ added: 2, already: 0, notInCollection: 1, ambiguous: 1 })
    expect(linkIds(path, result.createdId)).toHaveLength(2)
    expect(d.ensureClosed).toHaveBeenCalledOnce()
  })

  // Closing rekordbox is a cost to the user; an add that can change nothing must not ask
  // for it, nor leave a backup behind as if something had been written.
  it('asks nothing and writes nothing when none of the tracks can be added', async () => {
    const path = await collection()
    const d = deps()
    const result = await editRekordboxPlaylist(
      path,
      { kind: 'add', playlistId: '3000', tracks: [{ paths: ['/Volumes/Public/Music/new.wav'] }] },
      d,
    )
    expect(result).toEqual({
      applied: false,
      reason: 'nothing-to-add',
      report: { added: 0, already: 0, notInCollection: 1, ambiguous: 0 },
    })
    expect(d.ensureClosed).not.toHaveBeenCalled()
    expect(existsSync(backupOf(path, 'backup'))).toBe(false)
  })

  // Measured on a real library: rekordbox holds a repeated track as two ordinary links with
  // the same ContentID, their own ID and consecutive TrackNo. Playlist 3000 already holds
  // Play This Song (102).
  it('adds a track the playlist already holds instead of answering nothing-to-add when the gesture asks for repeats, since rekordbox itself lets a playlist hold it twice', async () => {
    const path = await collection()
    const result = await editRekordboxPlaylist(
      path,
      {
        kind: 'add',
        playlistId: '3000',
        tracks: [{ paths: ['/Volumes/Public/Music/Play This Song.wav'] }],
        repeats: true,
      },
      deps(),
    )
    expect(result).toEqual({
      applied: true,
      report: { added: 1, already: 0, notInCollection: 0, ambiguous: 0 },
    })
    expect(linkRows(path, '3000').map((r) => r.ContentID)).toEqual(['102', '110', '102'])
    expect(linkRows(path, '3000').map((r) => r.TrackNo)).toEqual([1, 2, 3])
    expect(new Set(linkIds(path, '3000')).size).toBe(3)
  })

  it('adds a track named twice in one gesture as two rows, in order, when the gesture asks for repeats', async () => {
    const path = await collection()
    const result = await editRekordboxPlaylist(
      path,
      {
        kind: 'add',
        playlistId: '3000',
        tracks: [
          { paths: ['/Users/dj/Music/Music/Gowan.wav'] },
          { contentId: '101', paths: [] },
          { paths: ['/Users/dj/Music/Music/Gowan.wav'] },
        ],
        repeats: true,
      },
      deps(),
    )
    expect(result).toEqual({
      applied: true,
      report: { added: 3, already: 0, notInCollection: 0, ambiguous: 0 },
    })
    expect(linkRows(path, '3000').map((r) => r.ContentID)).toEqual([
      '102',
      '110',
      '103',
      '101',
      '103',
    ])
    expect(linkRows(path, '3000').map((r) => r.TrackNo)).toEqual([1, 2, 3, 4, 5])
    expect(new Set(linkIds(path, '3000')).size).toBe(5)
  })

  it('creates a playlist holding a track as often as the gesture named it when it asks for repeats', async () => {
    const path = await collection()
    const result = await editRekordboxPlaylist(
      path,
      {
        ...CREATE,
        tracks: [
          { paths: ['/Users/dj/Music/Music/Gowan.wav'] },
          { contentId: '101', paths: [] },
          { paths: ['/Users/dj/Music/Music/Gowan.wav'] },
        ],
        repeats: true,
      },
      deps(),
    )
    if (!result.applied || !result.createdId) throw new Error(JSON.stringify(result))
    expect(result.report).toEqual({ added: 3, already: 0, notInCollection: 0, ambiguous: 0 })
    expect(linkRows(path, result.createdId).map((r) => r.ContentID)).toEqual(['103', '101', '103'])
    expect(linkRows(path, result.createdId).map((r) => r.TrackNo)).toEqual([1, 2, 3])
    expect(new Set(linkIds(path, result.createdId)).size).toBe(3)
  })

  // Asking for repeats does not make a track the collection lacks addable: closing rekordbox
  // for a write that can change nothing is still a cost with no gain.
  it('still asks nothing and writes nothing when no track resolves, even when the gesture asks for repeats', async () => {
    const path = await collection()
    const d = deps()
    const result = await editRekordboxPlaylist(
      path,
      {
        kind: 'add',
        playlistId: '3000',
        tracks: [{ paths: ['/Volumes/Public/Music/new.wav'] }],
        repeats: true,
      },
      d,
    )
    expect(result).toEqual({
      applied: false,
      reason: 'nothing-to-add',
      report: { added: 0, already: 0, notInCollection: 1, ambiguous: 0 },
    })
    expect(d.ensureClosed).not.toHaveBeenCalled()
    expect(linkIds(path, '3000')).toHaveLength(2)
  })

  it('asks nothing for an edit whose row is already gone', async () => {
    const path = await collection()
    const d = deps()
    expect(await editRekordboxPlaylist(path, { ...MOVE, linkIds: ['gone'] }, d)).toEqual({
      applied: false,
      reason: 'stale',
    })
    expect(d.ensureClosed).not.toHaveBeenCalled()
  })

  // Cancel in the dialog means rekordbox stays open, and writing underneath it is exactly
  // what must never happen: nothing is applied and nothing is kept for later in 2a.
  it('applies nothing when the user keeps rekordbox open', async () => {
    const path = await collection()
    const result = await editRekordboxPlaylist(
      path,
      MOVE,
      deps({ ensureClosed: vi.fn(async () => false) }),
    )
    expect(result).toEqual({ applied: false, reason: 'cancelled' })
    expect(linkIds(path, '2000')).toEqual(FACTORY)
    expect(existsSync(backupOf(path, 'backup'))).toBe(false)
  })

  // Dropping a row onto its own place, or onto the place it already holds, is a gesture
  // that changes nothing; asking to close rekordbox for it would be a cost for no write.
  it.each([
    ['onto itself', { ...MOVE, linkIds: ['f3'], beforeLinkId: 'f3' }],
    ['onto the row it already precedes', { ...MOVE, linkIds: ['f1'], beforeLinkId: 'f2' }],
    ['to the end it already holds', { ...MOVE, linkIds: ['f6', 'f7'], beforeLinkId: null }],
  ])('asks nothing and writes nothing for a move %s', async (_, edit) => {
    const path = await collection()
    const d = deps()
    expect(await editRekordboxPlaylist(path, edit, d)).toEqual({ applied: true })
    expect(d.ensureClosed).not.toHaveBeenCalled()
    expect(d.sessionBackup).not.toHaveBeenCalled()
    expect(existsSync(backupOf(path, 'backup'))).toBe(false)
    expect(linkIds(path, '2000')).toEqual(FACTORY)
  })

  // The dialog closed rekordbox, but the user can launch it again before the write.
  it('applies nothing when rekordbox opens between the dialog and the write', async () => {
    const path = await collection()
    vi.mocked(isRekordboxRunning).mockResolvedValueOnce(true)
    expect(await editRekordboxPlaylist(path, MOVE, deps())).toEqual({
      applied: false,
      reason: 'rekordbox-running',
    })
    expect(linkIds(path, '2000')).toEqual(FACTORY)
  })

  it('backs up the collection for the session and for this write before writing', async () => {
    const path = await collection()
    const d = deps()
    expect(await editRekordboxPlaylist(path, MOVE, d)).toEqual({ applied: true })
    expect(d.sessionBackup).toHaveBeenCalledWith(path)
    expect(linkIds(backupOf(path, 'backup'), '2000')).toEqual(FACTORY)
    expect(linkIds(path, '2000')).toEqual(['f6', 'f1', 'f2', 'f3', 'f4', 'f5', 'f7'])
  })

  // rekordbox can leave its files read-only, and a copy keeps the mode of what it copied.
  // The user's second edit then found last edit's backups locked and was refused as
  // backup-failed: one read-only copy blocked every write after it.
  it("backs up again over the last edit's read-only backups and keeps the playlist XML in the momento copy", async () => {
    const path = await collection()
    const xmlPath = join(path, '..', 'masterPlaylists6.xml')
    const session = createSessionBackup({
      companionsOf: (p) => (p === path ? [xmlPath] : []),
      skip: (p) => p === xmlPath,
    })
    for (const file of [path, xmlPath]) {
      mkdirSync(dirname(backupOf(file, 'backup')), { recursive: true })
      await writeFile(backupOf(file, 'backup'), 'last edit')
      await chmod(backupOf(file, 'backup'), 0o444)
    }
    const result = await editRekordboxPlaylist(
      path,
      CREATE,
      deps({ sessionBackup: (p: string) => session.ensure(p) }),
    )
    expect(result.applied).toBe(true)
    expect(linkIds(backupOf(path, 'backup'), '2000')).toEqual(FACTORY)
    const [copy] = await listCopies(path)
    expect(copy.files.map((f) => f.name)).toContain('masterPlaylists6.xml')
    expect(existsSync(join(copyFolder(copy), 'masterPlaylists6.xml'))).toBe(true)
  })

  it('ensures master.db before the playlist XML', async () => {
    const path = await collection()
    const xmlPath = join(path, '..', 'masterPlaylists6.xml')
    const sessionBackup = vi.fn(async (_path: string) => {})
    await editRekordboxPlaylist(path, CREATE, deps({ sessionBackup }))
    expect(sessionBackup.mock.calls.map(([p]) => p)).toEqual([path, xmlPath])
  })

  // The source itself read-only: its copies must still be replaceable by the next edit.
  it('leaves backups of a read-only XML that the next edit can replace', async () => {
    const path = await collection()
    const xmlPath = join(path, '..', 'masterPlaylists6.xml')
    await chmod(xmlPath, 0o444)
    const session = createSessionBackup({})
    const d = deps({ sessionBackup: (p: string) => session.ensure(p) })
    expect((await editRekordboxPlaylist(path, CREATE, d)).applied).toBe(true)
    session.begin('run')
    expect((await editRekordboxPlaylist(path, { ...CREATE, name: 'Bolo 2' }, d)).applied).toBe(true)
  })

  // No backup, no write: a session copy that cannot be made stops the edit before
  // rekordbox's file is touched.
  it('writes nothing when the session copy cannot be made', async () => {
    const path = await collection()
    const result = await editRekordboxPlaylist(
      path,
      MOVE,
      deps({ sessionBackup: vi.fn(async () => Promise.reject(new Error('disk full'))) }),
    )
    expect(result).toEqual({ applied: false, reason: 'backup-failed' })
    expect(linkIds(path, '2000')).toEqual(FACTORY)
  })

  // The seam runs after the edit's statements, so the rollback below is undoing a real
  // change; a failure before the write would prove nothing. The backups are spoiled first:
  // SQLite's own rollback is what undoes it, and copying a file over the live collection
  // would be a second, non-atomic write for nothing.
  it('rolls the collection back without copying a backup over it when the write dies halfway', async () => {
    const path = await collection()
    const result = await editRekordboxPlaylist(
      path,
      MOVE,
      deps({
        onWrite: () => {
          spoilBackups(path)
          throw new Error('disk gone')
        },
      }),
    )
    expect(result).toEqual({ applied: false, reason: 'write-failed' })
    expect(linkIds(path, '2000')).toEqual(FACTORY)
  })

  // A rollback that itself fails leaves the collection in a state nobody knows. Copied
  // back from its backup it is as it was again, and saying so is true.
  it('says the collection is as it was once a failed rollback is restored from its copy', async () => {
    const path = await collection()
    const result = await editRekordboxPlaylist(
      path,
      MOVE,
      deps({
        onWrite: () => {
          throw new Error('disk gone')
        },
        onRollback: () => {
          throw new Error('rollback failed')
        },
      }),
    )
    expect(result).toEqual({ applied: false, reason: 'write-failed' })
    expect(linkIds(path, '2000')).toEqual(FACTORY)
  })

  // When the copy cannot go back either, "as it was" would be a lie about the DJ's only
  // collection: the answer must say its state is unknown and that the copy is there.
  it('says the state is unknown when a failed rollback cannot be restored', async () => {
    const path = await collection()
    const result = await editRekordboxPlaylist(
      path,
      MOVE,
      deps({
        onWrite: () => {
          rmSync(backupOf(path, 'backup'))
          throw new Error('disk gone')
        },
        onRollback: () => {
          throw new Error('rollback failed')
        },
      }),
    )
    expect(result).toMatchObject({
      applied: false,
      reason: 'write-unknown',
      broke: [
        {
          store: 'library',
          files: [
            { path: `${path}-wal`, copy: null },
            { path: `${path}-shm`, copy: null },
            { path, copy: backupOf(path, 'backup') },
          ],
        },
      ],
    })
  })

  it('creates a playlist in the database and its node in the XML', async () => {
    const path = await collection()
    const xmlPath = join(path, '..', 'masterPlaylists6.xml')
    const d = deps()
    const result = await editRekordboxPlaylist(path, CREATE, d)
    expect(result.applied).toBe(true)
    const id = result.applied ? result.createdId : undefined
    expect(playlistNamed(path, 'Bolo')).toEqual({ ID: id })
    const hex = BigInt(id ?? '0')
      .toString(16)
      .toUpperCase()
    expect(await readFile(xmlPath, 'utf8')).toContain(
      `<NODE Id="${hex}" ParentId="0" Attribute="0" Timestamp="1792087200000" Lib_Type="0" CheckType="0"/>`,
    )
    expect(d.sessionBackup).toHaveBeenCalledWith(xmlPath)
    expect(existsSync(backupOf(xmlPath, 'backup'))).toBe(true)
  })

  it('moves a playlist into a folder in the database and repoints its XML node, stamping it', async () => {
    const path = await collection()
    const xmlPath = join(path, '..', 'masterPlaylists6.xml')
    const result = await editRekordboxPlaylist(
      path,
      { kind: 'moveNode', playlistId: '3000', parentId: '1000', beforeId: '2000' },
      deps(),
    )
    expect(result).toEqual({ applied: true })
    const xml = await readFile(xmlPath, 'utf8')
    expect(xml).toMatch(/<NODE Id="BB8" ParentId="3E8" [^>]*Timestamp="1792087200000"/)
  })

  it('keeps the XML node where it was for a move that only reorders siblings, beyond its Timestamp', async () => {
    const path = await collection()
    const xmlPath = join(path, '..', 'masterPlaylists6.xml')
    const before = await readFile(xmlPath, 'utf8')
    await editRekordboxPlaylist(
      path,
      { kind: 'moveNode', playlistId: '3000', parentId: 'root', beforeId: '1000' },
      deps(),
    )
    const after = await readFile(xmlPath, 'utf8')
    expect(after.replace(/Timestamp="\d+"/g, '')).toBe(before.replace(/Timestamp="\d+"/g, ''))
  })

  // Dragging twenty playlists one by one would cost the DJ twenty backups; the whole order is one write.
  it('puts the children of a folder in the order given with one backup, skipping one that has gone', async () => {
    const path = await collection()
    const d = deps()
    const before = childIds(path, 'root')
    const wanted = [...before].reverse()
    const result = await editRekordboxPlaylist(
      path,
      { kind: 'sortNodes', parentId: 'root', ids: ['9999', ...wanted] },
      d,
    )
    expect(result).toEqual({ applied: true })
    expect(before.length).toBeGreaterThan(1)
    expect(childIds(path, 'root')).toEqual(wanted)
    const copied = d.sessionBackup.mock.calls.map((call: unknown[]) => call[0])
    expect(copied.filter((file) => file === path)).toHaveLength(1)
  })

  it('refuses to sort a folder that has gone, writing nothing', async () => {
    const path = await collection()
    const before = childIds(path, 'root')
    expect(
      await editRekordboxPlaylist(
        path,
        { kind: 'sortNodes', parentId: '9999', ids: before },
        deps(),
      ),
    ).toMatchObject({ applied: false, reason: 'stale' })
    expect(childIds(path, 'root')).toEqual(before)
  })

  // The XML can hold a node the table no longer has; giving a new playlist that ID would
  // make rekordbox read two playlists as one.
  it('never gives a new playlist an ID the XML already holds', async () => {
    const path = await collection()
    const xmlPath = join(path, '..', 'masterPlaylists6.xml')
    const xml = await readFile(xmlPath, 'utf8')
    await writeFile(
      xmlPath,
      xml.replace(
        '  </PLAYLISTS>',
        '    <NODE Id="1F4" ParentId="0" Attribute="0" Timestamp="1767225600000" Lib_Type="0" CheckType="0"/>\r\n  </PLAYLISTS>',
      ),
    )
    vi.mocked(randomPlaylistId).mockReturnValueOnce('500').mockReturnValueOnce('600')
    const result = await editRekordboxPlaylist(path, CREATE, deps())
    expect(result).toEqual({ applied: true, createdId: '600' })
    expect(playlistNamed(path, 'Bolo')).toEqual({ ID: '600' })
  })

  // A playlist row with no XML node is what rekordbox must never find. The XML is written
  // before the row commits, so its failure is a rollback, and no backup is copied back.
  it('writes neither file when the XML cannot be written', async () => {
    const path = await collection()
    const xmlPath = join(path, '..', 'masterPlaylists6.xml')
    const before = await readFile(xmlPath, 'utf8')
    const result = await editRekordboxPlaylist(
      path,
      CREATE,
      deps({
        writeXml: vi.fn(async () => {
          spoilBackups(path)
          throw new Error('locked')
        }),
      }),
    )
    expect(result).toEqual({ applied: false, reason: 'write-failed' })
    expect(playlistNamed(path, 'Bolo')).toBeUndefined()
    expect(await readFile(xmlPath, 'utf8')).toBe(before)
  })

  // Another process with the collection open (rekordboxAgent can outlive the app) keeps
  // Surco's close from folding the WAL; a row committed before the XML failed would then
  // survive a copied-back master.db, replayed from the -wal. Nothing may commit first.
  it('leaves no playlist row behind a failed XML while another connection is open', async () => {
    const path = await collection({ wal: true })
    const xmlPath = join(path, '..', 'masterPlaylists6.xml')
    const before = await readFile(xmlPath, 'utf8')
    const other = openRekordboxDb(path, { readonly: true, key: rekordboxFixtureKey() })
    if (!other) throw new Error('did not open')
    other.prepare('SELECT count(*) FROM djmdPlaylist').get()
    try {
      const result = await editRekordboxPlaylist(
        path,
        CREATE,
        deps({ writeXml: vi.fn(async () => Promise.reject(new Error('locked'))) }),
      )
      expect(result).toEqual({ applied: false, reason: 'write-failed' })
    } finally {
      other.close()
    }
    expect(playlistNamed(path, 'Bolo')).toBeUndefined()
    expect(await readFile(xmlPath, 'utf8')).toBe(before)
  })

  // The XML node is already in place when the commit fails: the row rolls back, so the
  // node goes back too, from its copy. A reader holding the file is what blocks the commit.
  it('puts the XML back when the database cannot commit after the node was written', async () => {
    const path = await collection()
    const xmlPath = join(path, '..', 'masterPlaylists6.xml')
    const before = await readFile(xmlPath, 'utf8')
    let reader: ReturnType<typeof openRekordboxDb> = null
    try {
      const result = await editRekordboxPlaylist(
        path,
        CREATE,
        deps({
          writeXml: vi.fn(async (p: string, text: string) => {
            await writeFile(p, text)
            reader = openRekordboxDb(path, { readonly: true, key: rekordboxFixtureKey() })
            reader?.prepare('BEGIN').run()
            reader?.prepare('SELECT count(*) FROM djmdPlaylist').get()
          }),
        }),
      )
      expect(result).toEqual({ applied: false, reason: 'write-failed' })
    } finally {
      ;(reader as ReturnType<typeof openRekordboxDb>)?.close()
    }
    expect(playlistNamed(path, 'Bolo')).toBeUndefined()
    expect(await readFile(xmlPath, 'utf8')).toBe(before)
  }, 30_000)

  // The write keeps a read-only XML read-only, so putting it back cannot be a copy over it:
  // that copy is refused and the node would stay with no playlist row behind it.
  it('puts a read-only XML back when the database cannot commit after the node was written', async () => {
    const path = await collection()
    const xmlPath = join(path, '..', 'masterPlaylists6.xml')
    const before = await readFile(xmlPath, 'utf8')
    await chmod(xmlPath, 0o444)
    let reader: ReturnType<typeof openRekordboxDb> = null
    try {
      const result = await editRekordboxPlaylist(
        path,
        CREATE,
        deps({
          writeXml: vi.fn(async (p: string, text: string) => {
            await replaceFile(p, text)
            reader = openRekordboxDb(path, { readonly: true, key: rekordboxFixtureKey() })
            reader?.prepare('BEGIN').run()
            reader?.prepare('SELECT count(*) FROM djmdPlaylist').get()
          }),
        }),
      )
      expect(result).toEqual({ applied: false, reason: 'write-failed' })
    } finally {
      ;(reader as ReturnType<typeof openRekordboxDb>)?.close()
    }
    expect(await readFile(xmlPath, 'utf8')).toBe(before)
    expect((await stat(xmlPath)).mode & 0o777).toBe(0o444)
  }, 30_000)

  // A layout the text edit refuses to guess at is known before rekordbox is asked to close:
  // the user must not lose a running rekordbox for a creation that cannot land.
  it('refuses a creation the XML cannot take without asking anything', async () => {
    const path = await collection()
    const xmlPath = join(path, '..', 'masterPlaylists6.xml')
    await writeFile(
      xmlPath,
      (await readFile(xmlPath, 'utf8')).replace('\r\n  </PLAYLISTS>', '</PLAYLISTS>'),
    )
    const d = deps()
    expect(await editRekordboxPlaylist(path, CREATE, d)).toEqual({
      applied: false,
      reason: 'unreadable',
    })
    expect(d.ensureClosed).not.toHaveBeenCalled()
    expect(existsSync(backupOf(path, 'backup'))).toBe(false)
    expect(playlistNamed(path, 'Bolo')).toBeUndefined()
  })

  it('moves only the Timestamp of the playlist whose tracks changed, because the USB sync reads it', async () => {
    const path = await collection()
    const xmlPath = join(path, '..', 'masterPlaylists6.xml')
    const before = await readFile(xmlPath, 'utf8')
    await editRekordboxPlaylist(path, MOVE, deps())
    expect(await readFile(xmlPath, 'utf8')).toBe(
      before.replace(/(<NODE Id="7D0" [^>]*Timestamp=")\d+/, `$1${NOW.getTime()}`),
    )
    expect(existsSync(backupOf(xmlPath, 'backup'))).toBe(true)
  })

  // rekordbox keeps the collection in WAL mode: committed changes can still be in the -wal
  // file, and a copy of master.db alone would be a backup missing them.
  it('backs up changes still sitting in the WAL', async () => {
    const path = await collection({ wal: true })
    const other = new Database(path)
    other.pragma(`cipher='sqlcipher'`)
    other.pragma('legacy=4')
    other.pragma(`key='${REKORDBOX_KEY}'`)
    other
      .prepare(
        `INSERT INTO djmdSongPlaylist (ID, PlaylistID, ContentID, TrackNo, created_at, updated_at)
         VALUES ('w1', '3000', '104', 3, 'x', 'x')`,
      )
      .run()
    try {
      expect(await editRekordboxPlaylist(path, MOVE, deps())).toEqual({ applied: true })
    } finally {
      other.close()
    }
    expect(linkIds(backupOf(path, 'backup'), '3000')).toEqual(['h1', 'h2', 'w1'])
  })

  // A reader holding an older snapshot keeps the checkpoint from folding the WAL, and
  // SQLite says so only in the result, without throwing. A copy taken then would lack
  // committed rows: no complete backup, no write.
  it('writes nothing when a reader keeps the WAL from folding into the backup', async () => {
    const path = await collection({ wal: true })
    const writer = openRekordboxDb(path, { key: rekordboxFixtureKey() })
    const reader = openRekordboxDb(path, { readonly: true, key: rekordboxFixtureKey() })
    if (!writer || !reader) throw new Error('did not open')
    reader.prepare('BEGIN').run()
    reader.prepare('SELECT count(*) FROM djmdPlaylist').get()
    writer
      .prepare(
        `INSERT INTO djmdSongPlaylist (ID, PlaylistID, ContentID, TrackNo, created_at, updated_at)
         VALUES ('w1', '3000', '104', 3, 'x', 'x')`,
      )
      .run()
    const d = deps()
    try {
      expect(await editRekordboxPlaylist(path, MOVE, d)).toEqual({
        applied: false,
        reason: 'backup-failed',
      })
    } finally {
      reader.prepare('COMMIT').run()
      reader.close()
      writer.close()
    }
    expect(d.sessionBackup).not.toHaveBeenCalled()
    expect(existsSync(backupOf(path, 'backup'))).toBe(false)
    expect(linkIds(path, '2000')).toEqual(FACTORY)
  }, 30_000)

  // The fold runs in the main process: waiting out SQLite's 5 s busy timeout froze the
  // whole window for an answer that a short wait gives as well.
  it('answers a blocked fold without waiting out the busy timeout', async () => {
    const path = await collection({ wal: true })
    const writer = openRekordboxDb(path, { key: rekordboxFixtureKey() })
    const reader = openRekordboxDb(path, { readonly: true, key: rekordboxFixtureKey() })
    if (!writer || !reader) throw new Error('did not open')
    reader.prepare('BEGIN').run()
    reader.prepare('SELECT count(*) FROM djmdPlaylist').get()
    writer
      .prepare(
        `INSERT INTO djmdSongPlaylist (ID, PlaylistID, ContentID, TrackNo, created_at, updated_at)
         VALUES ('w1', '3000', '104', 3, 'x', 'x')`,
      )
      .run()
    const started = Date.now()
    try {
      await editRekordboxPlaylist(path, MOVE, deps())
    } finally {
      reader.prepare('COMMIT').run()
      reader.close()
      writer.close()
    }
    expect(Date.now() - started).toBeLessThan(2000)
  }, 30_000)

  // A collection the process cannot write to is the user's to fix; "write failed" does not
  // say that.
  it('says the collection is read-only instead of a generic failure', async () => {
    const path = await collection()
    await chmod(path, 0o444)
    expect(await editRekordboxPlaylist(path, MOVE, deps())).toEqual({
      applied: false,
      reason: 'read-only',
    })
  })

  it('reports an unreadable collection without asking anything', async () => {
    const d = deps()
    expect(await editRekordboxPlaylist('', MOVE, d)).toEqual({
      applied: false,
      reason: 'unreadable',
    })
    expect(d.ensureClosed).not.toHaveBeenCalled()
  })
})

// Undoing a failed op of a batch of thousands trims what the op added to the draft; the
// entries from before it must all stay, in their order, or a later op would miss a playlist
// the batch already made or an entry it already inserted.
describe('keepFirst', () => {
  it('keeps the entries a set and a map had and drops every one added after', () => {
    const taken = new Set(['a', 'b', 'c', 'd', 'e'])
    keepFirst(taken, 2)
    expect([...taken]).toEqual(['a', 'b'])
    const inserted = new Map([
      ['/m/a.wav', '1'],
      ['/m/b.wav', '2'],
      ['/m/c.wav', '3'],
    ])
    keepFirst(inserted, 1)
    expect([...inserted]).toEqual([['/m/a.wav', '1']])
  })

  it('leaves the draft alone when the op added nothing', () => {
    const taken = new Set(['a', 'b'])
    keepFirst(taken, 2)
    expect([...taken]).toEqual(['a', 'b'])
  })
})

// The XML is written beside and renamed over. A rename that fails left the half-step file
// in rekordbox's folder for good.
describe('replaceFile', () => {
  // The temp file is born with the default mode, so renaming it over silently changed the
  // permissions the user (or rekordbox) had set on their own file.
  it('keeps the mode of the file it replaces', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-rbreplace-'))
    const target = join(dir, 'masterPlaylists6.xml')
    await writeFile(target, '<old/>')
    await chmod(target, 0o440)
    await replaceFile(target, '<xml/>')
    expect((await stat(target)).mode & 0o777).toBe(0o440)
    expect(await readFile(target, 'utf8')).toBe('<xml/>')
  })

  it('leaves no temporary file behind when the rename fails', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-rbreplace-'))
    const target = join(dir, 'masterPlaylists6.xml')
    await mkdir(target)
    await writeFile(join(target, 'keep'), 'x')
    await expect(replaceFile(target, '<xml/>')).rejects.toThrow()
    expect(existsSync(`${target}.surco-tmp`)).toBe(false)
  })
})

// The last resort, for a database whose state after a failure is unknown. Copying
// master.db back while committed frames still sit in a -wal beside it would have SQLite
// replay them over the copy; then the copies stay where they are for the user instead.
describe('restoreCollection', () => {
  async function files(wal?: string): Promise<string> {
    const path = join(await mkdtemp(join(tmpdir(), 'surco-rbrestore-')), 'master.db')
    await writeFile(path, 'live')
    mkdirSync(dirname(backupOf(path, 'backup')), { recursive: true })
    await writeFile(backupOf(path, 'backup'), 'copy')
    if (wal !== undefined) await writeFile(`${path}-wal`, wal)
    return path
  }

  it('copies the backup back when no WAL is left beside the collection', async () => {
    const path = await files()
    expect(await restoreCollection(path)).toBe(true)
    expect(await readFile(path, 'utf8')).toBe('copy')
  })

  it('copies the backup back over an empty WAL', async () => {
    const path = await files('')
    expect(await restoreCollection(path)).toBe(true)
    expect(await readFile(path, 'utf8')).toBe('copy')
  })

  it('leaves the collection alone while the WAL still holds frames', async () => {
    const path = await files('frames')
    expect(await restoreCollection(path)).toBe(false)
    expect(await readFile(path, 'utf8')).toBe('live')
    expect(await readFile(backupOf(path, 'backup'), 'utf8')).toBe('copy')
  })
})

const edit = (
  id: string,
  e: RekordboxPlaylistEdit,
  stamps: Record<string, number> = {},
): QueueOp => ({
  id,
  kind: 'edit',
  edit: e,
  stamps,
})

function playlistRow(path: string, id: string): { Name: string } | undefined {
  const db = openRekordboxDb(path, { readonly: true, key: rekordboxFixtureKey() })
  if (!db) throw new Error('did not open')
  try {
    return db.prepare('SELECT Name FROM djmdPlaylist WHERE ID = ?').get(id) as
      | { Name: string }
      | undefined
  } finally {
    db.close()
  }
}

function matchingRows(path: string): { ContentID1: string; ContentID2: string }[] {
  const db = openRekordboxDb(path, { readonly: true, key: rekordboxFixtureKey() })
  if (!db) throw new Error('did not open')
  try {
    return db
      .prepare('SELECT ContentID1, ContentID2 FROM djmdRecommendLike ORDER BY created_at')
      .all() as { ContentID1: string; ContentID2: string }[]
  } finally {
    db.close()
  }
}

const matchOp = (id: string, action: 'add' | 'remove', pair: [string, string]): QueueOp => ({
  id,
  kind: 'match',
  action,
  pair,
  label: 'Night Train · Play This Song',
})

describe('applyRekordboxBatch with Matching', () => {
  it('pairs two tracks behind the same question and copy as any other write', async () => {
    const path = await collection()
    const d = deps()
    const result = await applyRekordboxBatch(path, [matchOp('m', 'add', ['101', '102'])], d)
    expect(result).toEqual({
      ok: true,
      wrote: true,
      outcomes: [{ id: 'm', applied: true, notices: [] }],
    })
    expect(d.ensureClosed).toHaveBeenCalledTimes(1)
    expect(d.sessionBackup).toHaveBeenCalledWith(path)
    expect(matchingRows(path)).toEqual([{ ContentID1: '101', ContentID2: '102' }])
  })

  it('unpairs two tracks', async () => {
    const path = await collection({ matches: [{ ContentID1: '102', ContentID2: '101' }] })
    const result = await applyRekordboxBatch(path, [matchOp('m', 'remove', ['101', '102'])], deps())
    expect(result).toMatchObject({ ok: true, outcomes: [{ id: 'm', applied: true }] })
    expect(matchingRows(path)).toEqual([])
  })

  it('leaves the collection alone when the pair is already as asked', async () => {
    const path = await collection({ matches: [{ ContentID1: '101', ContentID2: '102' }] })
    const d = deps()
    const result = await applyRekordboxBatch(path, [matchOp('m', 'add', ['102', '101'])], d)
    expect(result).toMatchObject({ ok: true, wrote: false, outcomes: [{ id: 'm', applied: true }] })
    expect(d.sessionBackup).not.toHaveBeenCalled()
  })

  it('refuses to pair a track the collection no longer has', async () => {
    const path = await collection()
    const result = await applyRekordboxBatch(path, [matchOp('m', 'add', ['101', 'gone'])], deps())
    expect(result).toMatchObject({
      ok: true,
      outcomes: [{ id: 'm', applied: false, reason: 'stale' }],
    })
    expect(matchingRows(path)).toEqual([])
  })

  it('never touches a playlist while pairing', async () => {
    const path = await collection()
    const before = linkIds(path, '2000')
    await applyRekordboxBatch(path, [matchOp('m', 'add', ['101', '102'])], deps())
    expect(linkIds(path, '2000')).toEqual(before)
    expect(playlistNamed(path, 'Factory')).toBeDefined()
  })
})

function setComment(path: string, id: string, comment: string | null): void {
  const db = openRekordboxDb(path, { key: rekordboxFixtureKey() })
  if (!db) throw new Error('did not open')
  try {
    db.prepare('UPDATE djmdContent SET Commnt = ? WHERE ID = ?').run(comment, id)
  } finally {
    db.close()
  }
}

function contentRow(path: string, id: string): Record<string, unknown> {
  const db = openRekordboxDb(path, { readonly: true, key: rekordboxFixtureKey() })
  if (!db) throw new Error('did not open')
  try {
    return db.prepare('SELECT * FROM djmdContent WHERE ID = ?').get(id) as Record<string, unknown>
  } finally {
    db.close()
  }
}

const commentOp = (
  id: string,
  contentId: string,
  count: string,
  mode: CommentMode = 'prepend',
): QueueOp => ({
  id,
  kind: 'comment',
  contentId,
  path: '/Volumes/Public/Music/Gowan.wav',
  label: 'Gowan',
  count,
  mode,
})

describe('applyRekordboxBatch with comments', () => {
  it('puts the count in front of the rekordbox comment, keeping the My Tag block and the words typed by hand', async () => {
    const path = await collection({ usn: 40 })
    setComment(path, '103', '/* Base / Melodia */ Vocal fuerte')
    const d = deps()
    const result = await applyRekordboxBatch(path, [commentOp('c', '103', '8 - 4')], d)
    expect(result).toEqual({
      ok: true,
      wrote: true,
      outcomes: [{ id: 'c', applied: true, notices: [] }],
    })
    expect(d.sessionBackup).toHaveBeenCalledWith(path)
    expect(contentRow(path, '103')).toMatchObject({
      Commnt: '8 - 4 · /* Base / Melodia */ Vocal fuerte',
      rb_local_usn: 41,
      updated_at: '2026-10-15 18:00:00.000 +00:00',
    })
  })

  it("replaces rekordbox's comment but keeps its My Tags block when the op asks to replace", async () => {
    const path = await collection()
    setComment(path, '103', 'Remix /* Base */')
    await applyRekordboxBatch(path, [commentOp('c', '103', '2 - 8', 'replace')], deps())
    expect(contentRow(path, '103').Commnt).toBe('2 - 8 · /* Base */')
  })

  it('still puts the count in front for a comment queued by an earlier version that had no mode, so an update never wipes the comment', async () => {
    const path = await collection()
    setComment(path, '103', 'Vocal fuerte')
    const { mode: _mode, ...legacy } = commentOp('c', '103', '8 - 4') as CommentOp
    await applyRekordboxBatch(path, [legacy as unknown as QueueOp], deps())
    expect(contentRow(path, '103').Commnt).toBe('8 - 4 · Vocal fuerte')
  })

  it('replaces the count an earlier save left, so counting again never stacks two counts', async () => {
    const path = await collection()
    setComment(path, '103', '7 (16) · Vocal fuerte')
    await applyRekordboxBatch(path, [commentOp('c', '103', '8 - 4')], deps())
    expect(contentRow(path, '103').Commnt).toBe('8 - 4 · Vocal fuerte')
  })

  it('writes only the count when rekordbox has no comment, empty or NULL', async () => {
    const path = await collection()
    setComment(path, '103', '')
    setComment(path, '104', null)
    await applyRekordboxBatch(
      path,
      [commentOp('a', '103', '8 - 4'), commentOp('b', '104', '6')],
      deps(),
    )
    expect(contentRow(path, '103').Commnt).toBe('8 - 4')
    expect(contentRow(path, '104').Commnt).toBe('6')
  })

  it('leaves every other column of the track as rekordbox had it, since only the comment was asked for', async () => {
    const path = await collection({
      content: ORGANISE_FIXTURE.content.map((c) =>
        c.ID === '103' ? { ...c, ArtistID: '7', GenreID: '9', Rating: 3, BPM: 12800 } : c,
      ),
    })
    const { Commnt: _c, rb_local_usn: _u, updated_at: _a, ...before } = contentRow(path, '103')
    await applyRekordboxBatch(path, [commentOp('c', '103', '8 - 4')], deps())
    const { Commnt, rb_local_usn: _u2, updated_at: _a2, ...after } = contentRow(path, '103')
    expect(Commnt).toBe('8 - 4')
    expect(after).toEqual(before)
  })

  it('asks nothing and writes nothing when the comment already carries this count', async () => {
    const path = await collection()
    setComment(path, '103', '8 - 4 · Vocal fuerte')
    const d = deps()
    const result = await applyRekordboxBatch(path, [commentOp('c', '103', '8 - 4')], d)
    expect(result).toEqual({
      ok: true,
      wrote: false,
      outcomes: [{ id: 'c', applied: true, notices: [] }],
    })
    expect(d.ensureClosed).not.toHaveBeenCalled()
    expect(d.sessionBackup).not.toHaveBeenCalled()
  })

  it('refuses a track rekordbox deleted and writes nothing, so a gone row never comes back with a comment', async () => {
    const path = await collection({
      content: ORGANISE_FIXTURE.content.map((c) => (c.ID === '103' ? { ...c, deleted: true } : c)),
    })
    const d = deps()
    const result = await applyRekordboxBatch(
      path,
      [commentOp('c', '103', '8 - 4'), commentOp('g', 'gone', '8')],
      d,
    )
    expect(result).toMatchObject({
      ok: true,
      wrote: false,
      outcomes: [
        { id: 'c', applied: false, reason: 'stale' },
        { id: 'g', applied: false, reason: 'stale' },
      ],
    })
    expect(contentRow(path, '103').Commnt).toBeNull()
    expect(d.sessionBackup).not.toHaveBeenCalled()
  })

  it('never reads a comment as a playlist edit, so no playlist is deleted or touched while commenting', async () => {
    const path = await collection()
    const before = { factory: linkIds(path, '2000'), h: linkIds(path, '3000') }
    const result = await applyRekordboxBatch(path, [commentOp('c', '103', '8 - 4')], deps())
    expect(result).toMatchObject({ ok: true, wrote: true })
    expect(linkIds(path, '2000')).toEqual(before.factory)
    expect(linkIds(path, '3000')).toEqual(before.h)
    expect(playlistNamed(path, 'Factory')).toBeDefined()
    expect(playlistNamed(path, 'COMBOS')).toBeDefined()
  })

  it('waits in the queue while rekordbox is open and lands once it is closed', async () => {
    const path = await collection()
    let text: string | null = null
    const queue = createRekordboxQueue({
      store: {
        read: () => text,
        write: (t) => {
          text = t
        },
        setAside: () => {
          text = null
        },
      },
      collection: () => path,
      applyBatch: (c, ops, ensureClosed) => applyRekordboxBatch(c, ops, deps({ ensureClosed })),
      repoint: async () => [],
      nodeStamps: async () => ({}),
      onChange: () => {},
    })
    queue.enqueue([commentOp('c', '103', '8 - 4')])
    expect(await queue.apply(async () => false)).toEqual({ status: 'refused', reason: 'cancelled' })
    expect(contentRow(path, '103').Commnt).toBeNull()
    expect(queue.state().items).toEqual([
      {
        key: 'track:/Volumes/Public/Music/Gowan.wav',
        label: 'Gowan',
        parts: [{ kind: 'comment' }],
      },
    ])
    expect(await queue.apply(async () => true)).toMatchObject({ status: 'applied', tracks: 1 })
    expect(contentRow(path, '103').Commnt).toBe('8 - 4')
    expect(queue.isEmpty()).toBe(true)
  })
})

describe('applyRekordboxBatch', () => {
  it('opens the collection with the key derived once, so a write does not pay the slow passphrase derivation on every open', async () => {
    const path = await collection()
    vi.mocked(openRekordboxDb).mockClear()
    await applyRekordboxBatch(path, [edit('a', MOVE)], deps())
    // Only this collection's opens: a test before that ran out its time can still be reading
    // its own collection, with the opens a test makes to check what was written.
    const opens = vi.mocked(openRekordboxDb).mock.calls.filter(([at]) => at === path)
    expect(opens.length).toBeGreaterThan(0)
    for (const [, options] of opens) expect(options?.key).toMatch(/^x'[0-9a-f]{96}'$/)
  })

  it('writes several operations behind one question and one copy', async () => {
    const path = await collection()
    const d = deps()
    const result = await applyRekordboxBatch(
      path,
      [edit('a', MOVE), edit('b', { kind: 'rename', playlistId: '3000', name: 'House 26' })],
      d,
    )
    expect(result).toEqual({
      ok: true,
      wrote: true,
      outcomes: [
        { id: 'a', applied: true, notices: [] },
        { id: 'b', applied: true, notices: [] },
      ],
    })
    expect(d.ensureClosed).toHaveBeenCalledTimes(1)
    expect(d.sessionBackup).toHaveBeenCalledWith(path)
    expect(linkIds(path, '2000')[0]).toBe('f6')
    expect(playlistRow(path, '3000')).toEqual({ Name: 'House 26' })
  })

  it('drops only the operation that no longer applies inside the batch, because deleting a folder takes its playlists', async () => {
    const path = await collection()
    const result = await applyRekordboxBatch(
      path,
      [
        edit('folder', { kind: 'delete', playlistId: '1000' }),
        edit('child', { kind: 'delete', playlistId: '2000' }),
      ],
      deps(),
    )
    expect(result.ok && result.outcomes).toEqual([
      { id: 'folder', applied: true, notices: [] },
      { id: 'child', applied: false, reason: 'stale', notices: [] },
    ])
    expect(playlistRow(path, '1000')).toBeUndefined()
  })

  it('removes the deleted nodes from the XML and keeps the rest', async () => {
    const path = await collection()
    const xmlPath = join(path, '..', 'masterPlaylists6.xml')
    const before = await readFile(xmlPath, 'utf8')
    await applyRekordboxBatch(path, [edit('x', { kind: 'delete', playlistId: '1000' })], deps())
    expect(await readFile(xmlPath, 'utf8')).toBe(
      before
        .split(/(?<=\n)/)
        .filter((line) => !/<NODE Id="(3E8|7D0)"/.test(line))
        .join(''),
    )
  })

  it('drops an operation whose playlist rekordbox changed while the user was closing it', async () => {
    const path = await collection()
    const xmlPath = join(path, '..', 'masterPlaylists6.xml')
    const original = await readFile(xmlPath, 'utf8')
    const touchedInRekordbox = original.replace(
      /(<NODE Id="BB8" [^>]*Timestamp=")\d+/,
      '$11767225600001',
    )
    const d = deps({
      ensureClosed: vi.fn(async () => {
        await writeFile(xmlPath, touchedInRekordbox, 'utf8')
        return true
      }),
    })
    const result = await applyRekordboxBatch(
      path,
      [edit('r', { kind: 'rename', playlistId: '3000', name: 'X' }, { '3000': 1767225600000 })],
      d,
    )
    expect(result).toEqual({
      ok: true,
      wrote: false,
      outcomes: [
        {
          id: 'r',
          applied: false,
          reason: 'stale',
          notices: [{ code: 'edit-changed', playlist: 'House' }],
        },
      ],
    })
    expect(playlistRow(path, '3000')).toEqual({ Name: 'House' })
    expect(await readFile(xmlPath, 'utf8')).toBe(touchedInRekordbox)
  })

  // An add that asks for repeats adds what the playlist already holds, so nothing in the rows
  // tells a second run of the same queued operation from the first. Playlist 3000 holds two
  // rows, one of them Play This Song.
  describe('a queued add that asks for repeats, applied again', () => {
    const again = edit(
      'a',
      {
        kind: 'add',
        playlistId: '3000',
        tracks: [{ paths: ['/Volumes/Public/Music/Play This Song.wav'] }],
        repeats: true,
      },
      { '3000': 1767225600000 },
    )

    // Surco closed between the write and the queue forgetting the operation: the write moved
    // the stamp the operation was queued against, and that is what stops the second copy.
    it('adds the row once when the first run was written, since the write moved the stamp it was queued against', async () => {
      const path = await collection()
      expect(await applyRekordboxBatch(path, [again], deps())).toMatchObject({
        ok: true,
        wrote: true,
      })
      expect(await applyRekordboxBatch(path, [again], deps())).toEqual({
        ok: true,
        wrote: false,
        outcomes: [
          {
            id: 'a',
            applied: false,
            reason: 'stale',
            notices: [{ code: 'edit-changed', playlist: 'House' }],
          },
        ],
      })
      expect(linkRows(path, '3000').map((r) => r.ContentID)).toEqual(['102', '110', '102'])
    })

    // The queue stops after a write whose state is unknown and the DJ may apply it by hand:
    // that write never reached the collection, so the retry is the first and only copy.
    it('adds the row once when the first run left the state unknown and the DJ applies it by hand', async () => {
      const path = await collection()
      const first = await applyRekordboxBatch(
        path,
        [again],
        deps({
          onWrite: () => {
            rmSync(backupOf(path, 'backup'))
            throw new Error('disk gone')
          },
          onRollback: () => {
            throw new Error('rollback failed')
          },
        }),
      )
      expect(first).toMatchObject({ ok: false, reason: 'write-unknown' })
      expect(linkRows(path, '3000').map((r) => r.ContentID)).toEqual(['102', '110'])
      expect(await applyRekordboxBatch(path, [again], deps())).toMatchObject({
        ok: true,
        wrote: true,
      })
      expect(linkRows(path, '3000').map((r) => r.ContentID)).toEqual(['102', '110', '102'])
    })
  })

  it('reports nothing written when every planned operation was refused inside the batch', async () => {
    const path = await collection()
    const result = await applyRekordboxBatch(
      path,
      [
        edit('folder', { kind: 'delete', playlistId: '1000' }),
        edit('child', { kind: 'delete', playlistId: '2000' }),
      ],
      deps(),
    )
    expect(result.ok && result.wrote).toBe(true)
    const again = await applyRekordboxBatch(
      path,
      [edit('gone', { kind: 'rename', playlistId: '3000', name: 'X' })],
      deps({
        ensureClosed: vi.fn(async () => {
          const db = openRekordboxDb(path, { key: rekordboxFixtureKey() })
          db?.prepare('DELETE FROM djmdPlaylist WHERE ID = ?').run('3000')
          db?.close()
          return true
        }),
      }),
    )
    expect(again).toEqual({
      ok: true,
      wrote: false,
      outcomes: [{ id: 'gone', applied: false, reason: 'stale', notices: [] }],
    })
  })

  it('moves the Timestamp of a renamed playlist so the USB sync sees it', async () => {
    const path = await collection()
    const xmlPath = join(path, '..', 'masterPlaylists6.xml')
    const before = await readFile(xmlPath, 'utf8')
    await applyRekordboxBatch(
      path,
      [edit('r', { kind: 'rename', playlistId: '3000', name: 'X' })],
      deps(),
    )
    expect(await readFile(xmlPath, 'utf8')).toBe(
      before.replace(/(<NODE Id="BB8" [^>]*Timestamp=")\d+/, `$1${NOW.getTime()}`),
    )
    expect(existsSync(backupOf(xmlPath, 'backup'))).toBe(true)
  })

  it('refuses an add queued after the delete of its playlist', async () => {
    const path = await collection()
    const result = await applyRekordboxBatch(
      path,
      [
        edit('del', { kind: 'delete', playlistId: '3000' }),
        edit('add', {
          kind: 'add',
          playlistId: '3000',
          tracks: [{ paths: ['/Volumes/Public/Music/Gowan.wav'] }],
        }),
      ],
      deps(),
    )
    expect(result.ok && result.outcomes.map((o) => [o.applied, o.reason])).toEqual([
      [true, undefined],
      [false, 'stale'],
    ])
  })

  it('drops an operation on a playlist rekordbox changed since it was queued and asks nothing', async () => {
    const path = await collection()
    const d = deps()
    const result = await applyRekordboxBatch(
      path,
      [edit('r', { kind: 'rename', playlistId: '3000', name: 'X' }, { '3000': 1 })],
      d,
    )
    expect(result).toEqual({
      ok: true,
      wrote: false,
      outcomes: [
        {
          id: 'r',
          applied: false,
          reason: 'stale',
          notices: [{ code: 'edit-changed', playlist: 'House' }],
        },
      ],
    })
    expect(d.ensureClosed).not.toHaveBeenCalled()
    expect(playlistRow(path, '3000')).toEqual({ Name: 'House' })
  })

  it('says rekordbox changed the playlist before anything else wrong with the edit, as an edit decided at its place says', async () => {
    const path = await collection({
      content: ORGANISE_FIXTURE.content.filter((c) => c.ID !== '109' && c.ID !== '110'),
      links: ORGANISE_FIXTURE.links.filter((l) => l.ContentID !== '109' && l.ContentID !== '110'),
    })
    const result = await applyRekordboxBatch(
      path,
      [
        edit('r', { kind: 'remove', playlistId: '2000', linkIds: ['gone'] }, { '2000': 1 }),
        edit(
          's',
          { kind: 'insertSeparator', playlistId: '3000', beforeLinkId: 'h1' },
          { '3000': 1 },
        ),
      ],
      deps(),
    )
    expect(result.ok && result.outcomes).toEqual([
      {
        id: 'r',
        applied: false,
        reason: 'stale',
        notices: [{ code: 'edit-changed', playlist: 'Factory' }],
      },
      {
        id: 's',
        applied: false,
        reason: 'stale',
        notices: [{ code: 'edit-changed', playlist: 'House' }],
      },
    ])
  })

  it('applies an operation whose recorded Timestamp still matches', async () => {
    const path = await collection()
    const result = await applyRekordboxBatch(
      path,
      [edit('r', { kind: 'rename', playlistId: '3000', name: 'X' }, { '3000': 1767225600000 })],
      deps(),
    )
    expect(result.ok && result.outcomes[0].applied).toBe(true)
  })

  it('undoes every operation of the batch when the write dies halfway', async () => {
    const path = await collection()
    const result = await applyRekordboxBatch(
      path,
      [edit('a', MOVE), edit('b', { kind: 'rename', playlistId: '3000', name: 'House 26' })],
      deps({
        onWrite: () => {
          throw new Error('disk gone')
        },
      }),
    )
    expect(result).toEqual({ ok: false, reason: 'write-failed' })
    expect(linkIds(path, '2000')).toEqual(FACTORY)
    expect(playlistRow(path, '3000')).toEqual({ Name: 'House' })
  })

  it('asks nothing when no operation has anything to write', async () => {
    const path = await collection()
    const d = deps()
    const result = await applyRekordboxBatch(
      path,
      [edit('m', { kind: 'move', playlistId: '2000', linkIds: ['f1'], beforeLinkId: 'f2' })],
      d,
    )
    expect(result).toEqual({
      ok: true,
      wrote: false,
      outcomes: [{ id: 'm', applied: true, notices: [] }],
    })
    expect(d.ensureClosed).not.toHaveBeenCalled()
  })
})

describe('reorder', () => {
  it('writes the new order', async () => {
    const path = await collection()
    const result = await applyRekordboxBatch(
      path,
      [edit('r', { kind: 'reorder', playlistId: '2000', linkIds: ['f6', 'f1'] })],
      deps(),
    )
    expect(result).toMatchObject({ ok: true, wrote: true })
    expect(linkIds(path, '2000').slice(0, 3)).toEqual(['f6', 'f1', 'f2'])
  })

  it('asks to close rekordbox and backs up the collection before writing, as a move does', async () => {
    const path = await collection()
    const d = deps()
    const result = await editRekordboxPlaylist(
      path,
      { kind: 'reorder', playlistId: '2000', linkIds: ['f6', 'f1'] },
      d,
    )
    expect(result).toEqual({ applied: true })
    expect(d.ensureClosed).toHaveBeenCalledOnce()
    expect(d.sessionBackup).toHaveBeenCalledWith(path)
    expect(linkIds(backupOf(path, 'backup'), '2000')).toEqual(FACTORY)
  })

  it('asks nothing when the order is the stored one', async () => {
    const path = await collection()
    const d = deps()
    const result = await applyRekordboxBatch(
      path,
      [edit('r', { kind: 'reorder', playlistId: '2000', linkIds: ['f1', 'f2'] })],
      d,
    )
    expect(result).toEqual({
      ok: true,
      wrote: false,
      outcomes: [{ id: 'r', applied: true, notices: [] }],
    })
    expect(d.ensureClosed).not.toHaveBeenCalled()
  })
})

describe('separators between Matching blocks in a new playlist', () => {
  const SEP = { separator: true as const, paths: [] }
  const OWN_SEPARATOR_GONE = {
    content: ORGANISE_FIXTURE.content.filter((c) => c.ID !== '109' && c.ID !== '110'),
    links: ORGANISE_FIXTURE.links.filter((l) => l.ContentID !== '109' && l.ContentID !== '110'),
  }

  async function surcoFacts(): Promise<ContentFacts> {
    const file = join(await mkdtemp(join(tmpdir(), 'surco-rbsep-')), 'Surco separator.mp3')
    await writeFile(file, Buffer.alloc(40_000))
    const st = await stat(file, { bigint: true })
    return {
      path: file,
      fileType: 1,
      fileSize: Number(st.size),
      inode: BigInt.asIntN(64, st.ino).toString(),
      createdMs: Number(st.birthtimeMs),
      durationSec: 1.04,
      sampleRate: 44100,
      bitDepth: 16,
      bitRateKbps: 320,
      meta: rekordboxMetaFrom(emptyMetadata()),
    }
  }

  async function create(
    path: string,
    tracks: PlaylistTrackRef[],
    separator?: ContentFacts,
    name = 'Bolo',
  ) {
    const result = await applyRekordboxBatch(
      path,
      [
        {
          id: 'c',
          kind: 'edit',
          edit: { kind: 'create', parentId: 'root', name, folder: false, tracks },
          stamps: {},
          ...(separator ? { separator } : {}),
        },
      ],
      deps(),
    )
    if (!result.ok) throw new Error(JSON.stringify(result))
    const outcome = result.outcomes[0]
    if (!outcome.createdId) throw new Error(JSON.stringify(outcome))
    return outcome
  }

  function contents(path: string, playlistId: string): string[] {
    const db = openRekordboxDb(path, { readonly: true, key: rekordboxFixtureKey() })
    if (!db) throw new Error('did not open')
    try {
      return (
        db
          .prepare('SELECT ContentID FROM djmdSongPlaylist WHERE PlaylistID = ? ORDER BY TrackNo')
          .all(playlistId) as { ContentID: string }[]
      ).map((r) => String(r.ContentID))
    } finally {
      db.close()
    }
  }

  function rowsOf(path: string, file: string) {
    const db = openRekordboxDb(path, { readonly: true, key: rekordboxFixtureKey() })
    if (!db) throw new Error('did not open')
    try {
      return db
        .prepare('SELECT ID, Title, Length FROM djmdContent WHERE FolderPath = ?')
        .all(file) as { ID: string; Title: string; Length: number }[]
    } finally {
      db.close()
    }
  }

  // The DJ already chose what a break between blocks looks like in their sets; Surco's own
  // blank file would be a second, foreign separator in their collection.
  it("puts the DJ's own separator between blocks and leaves Surco's out of the collection", async () => {
    const path = await collection()
    const surco = await surcoFacts()
    const outcome = await create(
      path,
      [{ contentId: '101', paths: [] }, SEP, { contentId: '102', paths: [] }],
      surco,
    )
    expect(contents(path, outcome.createdId as string)).toEqual(['101', '109', '102'])
    expect(outcome.report).toEqual({ added: 2, already: 0, notInCollection: 0, ambiguous: 0 })
    expect(rowsOf(path, surco.path)).toEqual([])
  })

  // Without a separator of their own the blocks would run together; Surco's blank second is
  // added once, as rekordbox reads a separator: no title and at most two seconds.
  it("adds Surco's separator to a collection without one and puts it between blocks", async () => {
    const path = await collection(OWN_SEPARATOR_GONE)
    const surco = await surcoFacts()
    const outcome = await create(
      path,
      [{ contentId: '101', paths: [] }, SEP, { contentId: '102', paths: [] }],
      surco,
    )
    const rows = rowsOf(path, surco.path)
    expect(rows).toEqual([{ ID: expect.any(String), Title: '', Length: 1 }])
    expect(contents(path, outcome.createdId as string)).toEqual(['101', String(rows[0].ID), '102'])
    expect(outcome.report).toEqual({ added: 2, already: 0, notInCollection: 0, ambiguous: 0 })
  })

  // A blank second no playlist links may be an untagged sample or a broken file: only one the
  // DJ has put between tracks is taken for theirs.
  it("takes Surco's separator over a blank second no playlist holds", async () => {
    const path = await collection({
      content: ORGANISE_FIXTURE.content,
      links: ORGANISE_FIXTURE.links.filter((l) => l.ContentID !== '109' && l.ContentID !== '110'),
    })
    const surco = await surcoFacts()
    const outcome = await create(
      path,
      [{ contentId: '101', paths: [] }, SEP, { contentId: '102', paths: [] }],
      surco,
    )
    const rows = rowsOf(path, surco.path)
    expect(rows).toHaveLength(1)
    expect(contents(path, outcome.createdId as string)).toEqual(['101', String(rows[0].ID), '102'])
  })

  it("adds Surco's separator to the collection only once however many playlists use it", async () => {
    const path = await collection(OWN_SEPARATOR_GONE)
    const surco = await surcoFacts()
    const refs = [
      { contentId: '101', paths: [] },
      SEP,
      { contentId: '102', paths: [] },
      SEP,
      { contentId: '103', paths: [] },
    ]
    const first = await create(path, refs, surco, 'Uno')
    const second = await create(path, refs, surco, 'Dos')
    const rows = rowsOf(path, surco.path)
    expect(rows).toHaveLength(1)
    const sep = String(rows[0].ID)
    expect(contents(path, first.createdId as string)).toEqual(['101', sep, '102', sep, '103'])
    expect(contents(path, second.createdId as string)).toEqual(['101', sep, '102', sep, '103'])
  })

  it("inserts a separator that brings none once an earlier op of the batch added Surco's", async () => {
    const path = await collection(OWN_SEPARATOR_GONE)
    const surco = await surcoFacts()
    const insert = (id: string, playlistId: string, beforeLinkId: string): QueueOp => ({
      id,
      kind: 'edit',
      edit: { kind: 'insertSeparator', playlistId, beforeLinkId },
      stamps: {},
    })
    const result = await applyRekordboxBatch(
      path,
      [{ ...insert('s1', '3000', 'h1'), separator: surco } as QueueOp, insert('s2', '2000', 'f3')],
      deps(),
    )
    expect(result.ok && result.outcomes.map((o) => [o.id, o.applied])).toEqual([
      ['s1', true],
      ['s2', true],
    ])
  })

  // A title typed on Surco's blank second in rekordbox makes it no separator by what it is;
  // found by its file, it is still never added a second time.
  it("reuses Surco's separator by its file once the DJ gave it a title", async () => {
    const path = await collection(OWN_SEPARATOR_GONE)
    const surco = await surcoFacts()
    const refs = [{ contentId: '101', paths: [] }, SEP, { contentId: '102', paths: [] }]
    await create(path, refs, surco, 'Uno')
    const db = openRekordboxDb(path, { key: rekordboxFixtureKey() })
    if (!db) throw new Error('did not open')
    db.prepare('UPDATE djmdContent SET Title = ? WHERE FolderPath = ?').run('Break', surco.path)
    db.close()
    const second = await create(path, refs, surco, 'Dos')
    const rows = rowsOf(path, surco.path)
    expect(rows).toHaveLength(1)
    expect(contents(path, second.createdId as string)).toEqual(['101', String(rows[0].ID), '102'])
  })

  // On a CDJ the break must still sit between the blocks, be copied once however often it
  // is used, and never be counted as music; every USB count leaves out what reads as one.
  it('takes the breaks to a USB as one blank separator, in place and out of the counts', async () => {
    const path = await collection(OWN_SEPARATOR_GONE)
    const surco = await surcoFacts()
    const refs = [
      { contentId: '101', paths: [] },
      SEP,
      { contentId: '102', paths: [] },
      SEP,
      { contentId: '103', paths: [] },
    ]
    const first = await create(path, refs, surco, 'Uno')
    const second = await create(path, refs, surco, 'Dos')
    const sep = String(rowsOf(path, surco.path)[0].ID)
    const db = openRekordboxDb(path, { readonly: true, key: rekordboxFixtureKey() })
    if (!db) throw new Error('did not open')
    try {
      const sel = readExportSelection(db, [first.createdId as string, second.createdId as string])
      expect(sel.playlists.map((p) => p.trackIds)).toEqual([
        ['101', sep, '102', sep, '103'],
        ['101', sep, '102', sep, '103'],
      ])
      const separators = sel.tracks.filter((t) => t.separator)
      expect(separators.map((t) => [t.id, t.title])).toEqual([[sep, '']])
      expect(sel.tracks.filter((t) => !t.separator).map((t) => t.id)).toEqual(['101', '102', '103'])
    } finally {
      db.close()
    }
  })

  // A block left empty by a duplicate or a track the collection lacks would show as a
  // dangling blank row at the edge or two blanks in a row.
  it('never leaves a separator first, last or doubled once tracks drop out', async () => {
    const path = await collection()
    const outcome = await create(path, [
      SEP,
      { contentId: '101', paths: [] },
      SEP,
      { paths: ['/Volumes/Public/Music/new.wav'] },
      SEP,
      { contentId: '101', paths: [] },
      SEP,
      { contentId: '102', paths: [] },
      SEP,
    ])
    expect(contents(path, outcome.createdId as string)).toEqual(['101', '109', '102'])
    expect(outcome.report).toEqual({ added: 2, already: 0, notInCollection: 1, ambiguous: 0 })
  })

  // Losing the breaks is better than losing the playlist, but never silently.
  it("creates the playlist without separators and says why when Surco's separator is missing", async () => {
    const path = await collection(OWN_SEPARATOR_GONE)
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
    try {
      const outcome = await create(path, [
        { contentId: '101', paths: [] },
        SEP,
        { contentId: '102', paths: [] },
      ])
      expect(contents(path, outcome.createdId as string)).toEqual(['101', '102'])
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/separator/i))
    } finally {
      warn.mockRestore()
    }
  })

  // Matching sends a track shared by two pairs once in each block; with the break between
  // them gone, the second copy would play right after the first.
  it('puts a track shared by two blocks once when the playlist is created without separators', async () => {
    const path = await collection(OWN_SEPARATOR_GONE)
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {})
    try {
      const result = await applyRekordboxBatch(
        path,
        [
          {
            id: 'c',
            kind: 'edit',
            edit: {
              kind: 'create',
              parentId: 'root',
              name: 'Bolo',
              folder: false,
              repeats: true,
              tracks: [
                { contentId: '101', paths: [] },
                { contentId: '102', paths: [] },
                SEP,
                { contentId: '102', paths: [] },
                { contentId: '101', paths: [] },
              ],
            },
            stamps: {},
          },
        ],
        deps(),
      )
      if (!result.ok) throw new Error(JSON.stringify(result))
      const outcome = result.outcomes[0]
      expect(contents(path, outcome.createdId as string)).toEqual(['101', '102', '101'])
      expect(outcome.report).toMatchObject({ added: 3 })
    } finally {
      warn.mockRestore()
    }
  })

  // Insert separator above works for every DJ, not only those with a separator of their own.
  it("inserts Surco's separator above a row in a collection without one", async () => {
    const path = await collection(OWN_SEPARATOR_GONE)
    const surco = await surcoFacts()
    const result = await applyRekordboxBatch(
      path,
      [
        {
          id: 'i',
          kind: 'edit',
          edit: { kind: 'insertSeparator', playlistId: '2000', beforeLinkId: 'f6' },
          stamps: {},
          separator: surco,
        },
      ],
      deps(),
    )
    expect(result).toMatchObject({ ok: true, outcomes: [{ applied: true }] })
    const rows = rowsOf(path, surco.path)
    expect(rows).toHaveLength(1)
    expect(contents(path, '2000')).toContain(String(rows[0].ID))
  })
})
