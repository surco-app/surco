import { access, chmod, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as rekordboxDb from './rekordboxDb'
import { openRekordboxDb } from './rekordboxDb'
import { makeDuplicatesDb, OLD, openEncrypted, rawKeyOf } from './rekordboxDuplicatesFixture'
import { unlistRekordboxReports } from './rekordboxUnlist'

async function unlistOutcomes(...args: Parameters<typeof unlistRekordboxReports>) {
  return (await unlistRekordboxReports(...args)).map((r) => r.outcome)
}

vi.mock('./rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))

import { backupOf } from './libraryBackups'
import { nodeTimestamps } from './rekordboxMasterXml'
import { isRekordboxRunning } from './rekordboxProcess'

let dir: string
let dbPath: string
let TRACK: string
let ALONE: string

function query<T>(sql: string, ...args: unknown[]): T[] {
  const db = openRekordboxDb(dbPath, { key: rawKeyOf(dbPath) })
  if (!db) throw new Error('could not reopen the collection')
  const rows = db.prepare(sql).all(...args) as T[]
  db.close()
  return rows
}

type Entry = {
  ID: string
  PlaylistID: string
  ContentID: string
  TrackNo: number
  rb_local_deleted: number
  rb_local_usn: number
  updated_at: string
}
const entries = () => query<Entry>(`SELECT * FROM djmdSongPlaylist ORDER BY ID`)
const entry = (id: string) => entries().find((e) => e.ID === id) as Entry
const contents = () => query(`SELECT * FROM djmdContent ORDER BY ID`)
const cues = () => query(`SELECT * FROM djmdCue ORDER BY ID`)
const counter = () =>
  query<{ int_1: number }>(
    `SELECT int_1 FROM agentRegistry WHERE registry_id = 'localUpdateCount'`,
  )[0].int_1
const noBackup = () => expect(access(backupOf(dbPath, 'backup'))).rejects.toThrow()

function addContent(id: string, path: string, name: string): void {
  const db = openEncrypted(dbPath)
  db.prepare(
    `INSERT INTO djmdContent (ID, FolderPath, FileNameL, FileType, FileSize, rb_local_deleted, rb_local_usn, updated_at)
     VALUES (?, ?, ?, 12, 100, 0, 7, ?)`,
  ).run(id, path, name, OLD)
  db.close()
}

function addEntry(id: string, playlist: string, content: string, trackNo: number | null): void {
  const db = openEncrypted(dbPath)
  db.prepare(
    `INSERT INTO djmdSongPlaylist (ID, PlaylistID, ContentID, TrackNo, UUID, rb_local_deleted, rb_local_usn, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 0, 7, ?, ?)`,
  ).run(id, playlist, content, trackNo, `u-${id}`, OLD, OLD)
  db.close()
}

beforeEach(async () => {
  vi.mocked(isRekordboxRunning).mockResolvedValue(false)
  dir = await mkdtemp(join(tmpdir(), 'surco-rbunlist-'))
  TRACK = join(dir, 'from.aiff')
  ALONE = join(dir, 'alone.aiff')
  await writeFile(TRACK, Buffer.alloc(10))
  await writeFile(ALONE, Buffer.alloc(10))
  // Track A sits at position 1 of p1 and 2 of p2, with an entry rekordbox already deleted in p3.
  dbPath = await makeDuplicatesDb(dir, TRACK, join(dir, 'to.aiff'), false)
  addContent('Z', ALONE, 'alone.aiff')
})

describe('unlistRekordboxReports', () => {
  // Each open with the passphrase runs SQLCipher's 256000-round derivation, about 150 ms,
  // synchronously on the main process: three per run froze the window for half a second.
  // The key derived once per collection, off the main thread, opens it at once.
  it('opens the collection only with the key derived once, never with the passphrase', async () => {
    const open = vi.spyOn(rekordboxDb, 'openRekordboxDb')
    expect(await unlistOutcomes(dbPath, [TRACK])).toEqual(['unlisted'])
    expect(open.mock.calls.length).toBeGreaterThan(1)
    for (const [, options] of open.mock.calls) expect(options?.key).toMatch(/^x'/)
    open.mockRestore()
  })

  // The file is going to the trash: an entry left in a set would point at a file that is gone.
  // The row and its cues stay, since nothing measured that rekordbox takes a deleted row well.
  it('takes the track out of every playlist and keeps its row and cues', async () => {
    const rows = contents()
    const before = cues()
    expect(await unlistOutcomes(dbPath, [TRACK])).toEqual(['unlisted'])
    expect(
      entries()
        .filter((e) => !e.rb_local_deleted)
        .map((e) => e.ContentID),
    ).not.toContain('A')
    expect(contents()).toEqual(rows)
    expect(cues()).toEqual(before)
  })

  // rekordbox numbers each playlist 1..n with no gaps, and the DJ's set order must hold.
  it('closes the gap each entry leaves so every playlist stays numbered 1..n', async () => {
    await unlistOutcomes(dbPath, [TRACK])
    expect(entry('e2')).toMatchObject({ PlaylistID: 'p1', ContentID: 'X', TrackNo: 1 })
    expect(entry('e4')).toMatchObject({ PlaylistID: 'p2', ContentID: 'X', TrackNo: 1 })
    expect(entry('e6')).toMatchObject({ PlaylistID: 'p2', ContentID: 'Y', TrackNo: 2 })
  })

  // rekordbox stamps one operation with one usn and moves its counter once.
  it('stamps every row it touches with one new usn and moves the counter once', async () => {
    await unlistOutcomes(dbPath, [TRACK])
    expect(counter()).toBe(101)
    expect(entry('e2')).toMatchObject({ rb_local_usn: 101 })
    expect(entry('e6')).toMatchObject({ rb_local_usn: 101 })
    expect(entry('e2').updated_at).not.toBe(OLD)
    expect(entry('e4')).toMatchObject({ rb_local_usn: 7, updated_at: OLD })
  })

  it('leaves an entry rekordbox already deleted as it was', async () => {
    await unlistOutcomes(dbPath, [TRACK])
    expect(entry('e7')).toMatchObject({ ContentID: 'A', rb_local_deleted: 1, rb_local_usn: 7 })
  })

  // Nothing to take out means nothing to back up or write either.
  it('says unlisted without writing for a track in no playlist', async () => {
    expect(await unlistOutcomes(dbPath, [ALONE])).toEqual(['unlisted'])
    expect(counter()).toBe(100)
    await noBackup()
  })

  it('says none for a file the collection does not have', async () => {
    expect(await unlistOutcomes(dbPath, [join(dir, 'missing.aiff')])).toEqual(['none'])
    expect(counter()).toBe(100)
  })

  // Two rows on one file is a collection Surco cannot read safely; guessing one could empty
  // the wrong track's playlists.
  it('fails a file two rows point at and leaves both alone', async () => {
    addContent('A2', TRACK, 'from.aiff')
    expect(await unlistOutcomes(dbPath, [TRACK])).toEqual(['failed'])
    expect(entry('e1')).toMatchObject({ ContentID: 'A', TrackNo: 1 })
    expect(counter()).toBe(100)
  })

  it('gives a path asked for twice one outcome and writes it once', async () => {
    expect(await unlistOutcomes(dbPath, [TRACK, ALONE, TRACK])).toEqual([
      'unlisted',
      'unlisted',
      'unlisted',
    ])
    expect(counter()).toBe(101)
    expect(entry('e2').TrackNo).toBe(1)
  })

  // rekordbox open would overwrite the change from memory; the app may try again later.
  it('skips while rekordbox is open and writes nothing', async () => {
    vi.mocked(isRekordboxRunning).mockResolvedValue(true)
    expect(await unlistOutcomes(dbPath, [TRACK])).toEqual(['skipped'])
    expect(entry('e1')).toMatchObject({ ContentID: 'A', TrackNo: 1 })
    expect(counter()).toBe(100)
    await noBackup()
  })

  // Reading is safe with rekordbox open, so a file it does not hold is not blocked by it.
  it('still says none or unlisted while rekordbox is open when nothing needs writing', async () => {
    vi.mocked(isRekordboxRunning).mockResolvedValue(true)
    expect(await unlistOutcomes(dbPath, [join(dir, 'missing.aiff'), ALONE])).toEqual([
      'none',
      'unlisted',
    ])
  })

  it('skips when rekordbox opened between the read and the write', async () => {
    vi.mocked(isRekordboxRunning).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    expect(await unlistOutcomes(dbPath, [TRACK])).toEqual(['skipped'])
    expect(entries()).toHaveLength(6)
    expect(counter()).toBe(100)
  })

  // A held queue means an earlier write's fate is unknown, so the collection may not be what
  // Surco reads and master.db.surco-backup must stay the good copy. A file that needs no
  // write still answers, so a held queue does not keep it out of the trash.
  it('skips only the files that need a write while the rekordbox queue is held', async () => {
    expect(
      await unlistOutcomes(dbPath, [TRACK, ALONE, join(dir, 'nowhere.aiff')], {
        held: () => true,
      }),
    ).toEqual(['skipped', 'unlisted', 'none'])
    expect(counter()).toBe(100)
    await noBackup()
  })

  it('takes the session copy first and a backup of the collection as it was', async () => {
    const sessionBackup = vi.fn(async () => {
      await noBackup()
    })
    await unlistOutcomes(dbPath, [TRACK], { sessionBackup })
    expect(sessionBackup).toHaveBeenCalledWith(dbPath)
    const live = dbPath
    dbPath = backupOf(live, 'backup')
    expect(entry('e1')).toMatchObject({ ContentID: 'A', TrackNo: 1 })
    expect(entries()).toHaveLength(6)
    dbPath = live
    expect(entries().map((e) => e.ID)).not.toContain('e1')
  })

  it('skips and writes nothing when the session backup cannot be made', async () => {
    const results = await unlistOutcomes(dbPath, [TRACK], {
      sessionBackup: vi.fn(async () => Promise.reject(new Error('disk full'))),
    })
    expect(results).toEqual(['skipped'])
    expect(entry('e1').TrackNo).toBe(1)
    expect(counter()).toBe(100)
  })

  // rekordbox's stick sync resyncs a playlist only when its node's Timestamp moved on.
  it('stamps the node of every playlist it changed and leaves the others', async () => {
    const db = openEncrypted(dbPath)
    db.exec(`UPDATE djmdSongPlaylist SET PlaylistID = '1001' WHERE PlaylistID = 'p1'`)
    db.exec(`UPDATE djmdSongPlaylist SET PlaylistID = '1002' WHERE PlaylistID = 'p2'`)
    db.exec(`UPDATE djmdSongPlaylist SET PlaylistID = '1003' WHERE PlaylistID = 'p3'`)
    db.close()
    const xmlPath = join(dir, 'masterPlaylists6.xml')
    const node = (id: string) =>
      `<NODE Id="${id}" ParentId="0" Attribute="0" Timestamp="1000" Lib_Type="0" CheckType="0"/>`
    await writeFile(
      xmlPath,
      `<MASTER_PLAYLIST Version="1.0.0" AutomaticSync="0" Rekordbox_Version="7.2.2">\r\n<PRODUCT Name="rekordbox" Version="7.2.2" Company="AlphaTheta"/>\r\n<PLAYLISTS>\r\n${['3E9', '3EA', '3EB'].map(node).join('\r\n')}\r\n</PLAYLISTS>\r\n</MASTER_PLAYLIST>\r\n`,
    )

    await unlistOutcomes(dbPath, [TRACK])

    const stamps = nodeTimestamps(await readFile(xmlPath, 'utf8'))
    expect(stamps['1001']).toBeGreaterThan(1000)
    expect(stamps['1002']).toBeGreaterThan(1000)
    expect(stamps['1003']).toBe(1000)
  })

  // Each delete moves the later entries up, so a position read before the first delete would
  // be wrong for the next one: the set must close up around all three without a gap.
  it('takes out a track listed twice and another between them, leaving the rest 1..n', async () => {
    addEntry('q1', 'p9', 'A', 1)
    addEntry('q2', 'p9', 'Z', 2)
    addEntry('q3', 'p9', 'A', 3)
    addEntry('q4', 'p9', 'X', 4)
    addEntry('q5', 'p9', 'Y', 5)
    expect(await unlistOutcomes(dbPath, [TRACK, ALONE])).toEqual(['unlisted', 'unlisted'])
    const p9 = entries().filter((e) => e.PlaylistID === 'p9')
    expect(p9.map((e) => [e.ID, e.TrackNo])).toEqual([
      ['q4', 1],
      ['q5', 2],
    ])
  })

  // An entry with no position has no place to close up, so nothing else in its playlist moves.
  it('takes out an entry with no position without renumbering its playlist', async () => {
    addEntry('n1', 'p8', 'X', 1)
    addEntry('n2', 'p8', 'A', null)
    addEntry('n3', 'p8', 'Y', 2)
    expect(await unlistOutcomes(dbPath, [TRACK])).toEqual(['unlisted'])
    expect(entries().map((e) => e.ID)).not.toContain('n2')
    expect(entry('n1')).toMatchObject({ TrackNo: 1, rb_local_usn: 7, updated_at: OLD })
    expect(entry('n3')).toMatchObject({ TrackNo: 2, rb_local_usn: 7, updated_at: OLD })
  })

  // A read-only collection will not take the write on a retry either, so the file must stay.
  it('fails when the collection file is read-only and leaves it as it was', async () => {
    await chmod(dbPath, 0o444)
    const results = await unlistOutcomes(dbPath, [TRACK])
    await chmod(dbPath, 0o644)
    expect(results).toEqual(['failed'])
    expect(entry('e1')).toMatchObject({ ContentID: 'A', TrackNo: 1 })
    expect(counter()).toBe(100)
  })

  it('fails when the collection cannot be read', async () => {
    expect(await unlistOutcomes(join(dir, 'nowhere.db'), [TRACK])).toEqual(['failed'])
  })
})

describe('unlistRekordboxReports with a way to ask for rekordbox to close', () => {
  it('never asks for a file the collection lacks or lists nowhere, so an open rekordbox is left alone', async () => {
    vi.mocked(isRekordboxRunning).mockResolvedValue(true)
    const ensureClosed = vi.fn(async () => true)
    expect(
      await unlistOutcomes(dbPath, [join(dir, 'missing.aiff'), ALONE], { ensureClosed }),
    ).toEqual(['none', 'unlisted'])
    expect(ensureClosed).not.toHaveBeenCalled()
  })

  it('asks once when a file needs writing and writes after the answer, whatever the process check says first', async () => {
    const ensureClosed = vi.fn(async () => true)
    expect(await unlistOutcomes(dbPath, [TRACK, ALONE], { ensureClosed })).toEqual([
      'unlisted',
      'unlisted',
    ])
    expect(ensureClosed).toHaveBeenCalledTimes(1)
    expect(entries().filter((e) => e.ContentID === 'A' && !e.rb_local_deleted)).toHaveLength(0)
  })

  it('skips and writes nothing when the user declines', async () => {
    const reports = await unlistRekordboxReports(dbPath, [TRACK], {
      ensureClosed: async () => false,
    })
    expect(reports).toEqual([{ outcome: 'skipped', reason: 'rekordbox-running' }])
    expect(counter()).toBe(100)
    await noBackup()
  })
})

describe('unlistRekordboxReports', () => {
  it('says which file was written and which only had no playlist, so the Activity count is true', async () => {
    expect(await unlistRekordboxReports(dbPath, [TRACK, ALONE])).toEqual([
      { outcome: 'unlisted', wrote: true },
      { outcome: 'unlisted' },
    ])
  })

  it('names ambiguous for a file two rows point at, apart from a failed write', async () => {
    addContent('A2', TRACK, 'from.aiff')
    expect(await unlistRekordboxReports(dbPath, [TRACK])).toEqual([
      { outcome: 'failed', reason: 'ambiguous' },
    ])
  })

  it('names why a held queue and a failed backup skipped the file', async () => {
    expect(await unlistRekordboxReports(dbPath, [TRACK], { held: () => true })).toEqual([
      { outcome: 'skipped', reason: 'write-unknown' },
    ])
    expect(
      await unlistRekordboxReports(dbPath, [TRACK], {
        sessionBackup: async () => Promise.reject(new Error('disk full')),
      }),
    ).toEqual([{ outcome: 'skipped', reason: 'backup-failed' }])
  })
})
