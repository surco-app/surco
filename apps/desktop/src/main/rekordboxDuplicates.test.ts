import { mkdirSync } from 'node:fs'
import { access, chmod, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PairMeasure } from './duplicateReplace'
import * as rekordboxDb from './rekordboxDb'
import { openRekordboxDb } from './rekordboxDb'
import { replaceRekordboxDuplicates } from './rekordboxDuplicates'
import {
  makeDuplicatesDb,
  OLD,
  openEncrypted as open,
  rawKeyOf,
} from './rekordboxDuplicatesFixture'
import { repointTracks } from './rekordboxLibrary'

vi.mock('./rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))

import { backupOf } from './libraryBackups'
import { nodeTimestamps } from './rekordboxMasterXml'
import { isRekordboxRunning } from './rekordboxProcess'

let dir: string
let dbPath: string
let FROM: string
let TO: string

const makeDb = (withTo = true) => makeDuplicatesDb(dir, FROM, TO, withTo)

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
const content = (id: string) =>
  query<{ FolderPath: string; rb_local_deleted: number; rb_local_usn: number; updated_at: string }>(
    `SELECT * FROM djmdContent WHERE ID = ?`,
    id,
  )[0]
const cues = () => query(`SELECT * FROM djmdCue ORDER BY ID`)
const counter = () =>
  query<{ int_1: number }>(
    `SELECT int_1 FROM agentRegistry WHERE registry_id = 'localUpdateCount'`,
  )[0].int_1

const pair = () => [{ from: FROM, to: TO }]

beforeEach(async () => {
  vi.mocked(isRekordboxRunning).mockResolvedValue(false)
  dir = await mkdtemp(join(tmpdir(), 'surco-rbdup-'))
  FROM = join(dir, 'from.aiff')
  TO = join(dir, 'to.aiff')
  await writeFile(FROM, Buffer.alloc(10))
  await writeFile(TO, Buffer.alloc(20))
})

describe('replaceRekordboxDuplicates with both copies in the collection', () => {
  beforeEach(async () => {
    dbPath = await makeDb()
  })

  // The DJ's set order is the point of a playlist: the kept copy takes the removed one's place.
  it('points an entry at the kept copy in the same position when the playlist lacks it', async () => {
    const [r] = await replaceRekordboxDuplicates(dbPath, pair())
    expect(r).toEqual({ written: true, outcome: 'replaced' })
    const e1 = entry('e1')
    expect(e1).toMatchObject({ ContentID: 'B', TrackNo: 1, rb_local_deleted: 0 })
    expect(e1.rb_local_usn).toBe(101)
    expect(e1.updated_at).not.toBe(OLD)
    expect(entry('e2')).toMatchObject({ ContentID: 'X', TrackNo: 2, rb_local_usn: 7 })
  })

  // Two entries of one song in a playlist would play it twice in a set. rekordbox itself
  // deletes a playlist entry outright (the real collection has no soft-deleted one).
  it('deletes the entry when the playlist already holds the kept copy and closes the gap', async () => {
    await replaceRekordboxDuplicates(dbPath, pair())
    expect(entries().map((e) => e.ID)).not.toContain('e5')
    expect(entry('e3')).toMatchObject({ ContentID: 'B', TrackNo: 1, rb_local_usn: 7 })
    expect(entry('e6')).toMatchObject({ ContentID: 'Y', TrackNo: 3, rb_local_deleted: 0 })
    const live = entries().filter((e) => e.PlaylistID === 'p2' && !e.rb_local_deleted)
    expect(live.map((e) => e.TrackNo).sort()).toEqual([1, 2, 3])
  })

  // Unproven that rekordbox hides a soft-deleted track, so the removed copy stays in the
  // collection with its cues, out of every playlist.
  it('leaves both tracks and the cues in the collection as they were', async () => {
    const before = cues()
    await replaceRekordboxDuplicates(dbPath, pair())
    expect(content('A')).toMatchObject({
      rb_local_deleted: 0,
      FolderPath: FROM,
      rb_local_usn: 7,
      updated_at: OLD,
    })
    expect(content('B')).toMatchObject({ rb_local_deleted: 0, rb_local_usn: 7, updated_at: OLD })
    expect(cues()).toEqual(before)
    expect(query(`SELECT count(*) AS n FROM djmdContent`)).toEqual([{ n: 3 }])
    expect(query(`SELECT count(*) AS n FROM djmdSongPlaylist`)).toEqual([{ n: 6 }])
  })

  // rekordbox stamps one operation with one usn and moves its counter once.
  it('stamps every changed row with one usn and moves the counter once', async () => {
    await replaceRekordboxDuplicates(dbPath, pair())
    expect(counter()).toBe(101)
    expect(entry('e1').rb_local_usn).toBe(101)
    expect(entry('e6').rb_local_usn).toBe(101)
    expect(entry('e6').updated_at).not.toBe(OLD)
  })

  it('leaves an entry rekordbox already deleted as it was', async () => {
    await replaceRekordboxDuplicates(dbPath, pair())
    expect(entry('e7')).toMatchObject({ ContentID: 'A', rb_local_deleted: 1, rb_local_usn: 7 })
  })

  it('looks the tracks up read-only and opens for writing only to write', async () => {
    const open = vi.spyOn(rekordboxDb, 'openRekordboxDb')
    await replaceRekordboxDuplicates(dbPath, pair())
    expect(open.mock.calls[0]).toEqual([dbPath, { readonly: true, key: expect.any(String) }])
    expect(open.mock.calls.at(-1)).toEqual([dbPath, { key: expect.any(String) }])
    open.mockRestore()
  })

  // Each open with the passphrase runs SQLCipher's 256000-round derivation, about 150 ms,
  // synchronously on the main process: three per run froze the window for half a second.
  // The key derived once per collection, off the main thread, opens it at once.
  it('opens the collection only with the key derived once, never with the passphrase', async () => {
    const open = vi.spyOn(rekordboxDb, 'openRekordboxDb')
    await replaceRekordboxDuplicates(dbPath, pair())
    expect(open.mock.calls.length).toBeGreaterThan(0)
    for (const [, options] of open.mock.calls) expect(options?.key).toMatch(/^x'/)
    open.mockRestore()
  })

  it('refuses the whole run while rekordbox is open', async () => {
    vi.mocked(isRekordboxRunning).mockResolvedValue(true)
    expect(await replaceRekordboxDuplicates(dbPath, pair())).toEqual([
      { written: false, reason: 'rekordbox-running' },
    ])
    expect(entry('e1').ContentID).toBe('A')
    expect(counter()).toBe(100)
    await expect(access(backupOf(dbPath, 'backup'))).rejects.toThrow()
  })

  it('refuses the whole run while the rekordbox queue is held, so master.db.surco-backup stays the good copy', async () => {
    expect(await replaceRekordboxDuplicates(dbPath, pair(), { held: () => true })).toEqual([
      { written: false, reason: 'write-unknown' },
    ])
    expect(entry('e1').ContentID).toBe('A')
    expect(counter()).toBe(100)
    await expect(access(backupOf(dbPath, 'backup'))).rejects.toThrow()
  })

  it('refuses to write when rekordbox opened between the read and the write', async () => {
    vi.mocked(isRekordboxRunning).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    expect(await replaceRekordboxDuplicates(dbPath, pair())).toEqual([
      { written: false, reason: 'rekordbox-running' },
    ])
    expect(entry('e1').ContentID).toBe('A')
    expect(entries()).toHaveLength(7)
    expect(counter()).toBe(100)
  })

  it('takes the session copy first and a backup of the collection as it was', async () => {
    const sessionBackup = vi.fn(async () => {
      await expect(access(backupOf(dbPath, 'backup'))).rejects.toThrow()
    })
    await replaceRekordboxDuplicates(dbPath, pair(), { sessionBackup })
    expect(sessionBackup).toHaveBeenCalledWith(dbPath)
    const live = dbPath
    dbPath = backupOf(live, 'backup')
    expect(entry('e1').ContentID).toBe('A')
    expect(entries()).toHaveLength(7)
    dbPath = live
    expect(entry('e1').ContentID).toBe('B')
  })

  // A copy keeps the mode of what it copied: a read-only file left a read-only backup, and
  // copying the next one over it was refused, blocking every later write.
  it('replaces a read-only backup left by an earlier write', async () => {
    mkdirSync(dirname(backupOf(dbPath, 'backup')), { recursive: true })
    await writeFile(backupOf(dbPath, 'backup'), 'stale')
    await chmod(backupOf(dbPath, 'backup'), 0o444)
    const [result] = await replaceRekordboxDuplicates(dbPath, pair())
    expect(result.written).toBe(true)
    const live = dbPath
    dbPath = backupOf(live, 'backup')
    expect(entry('e1').ContentID).toBe('A')
    dbPath = live
  })

  it('writes nothing when the session backup cannot be made', async () => {
    const results = await replaceRekordboxDuplicates(dbPath, pair(), {
      sessionBackup: vi.fn(async () => Promise.reject(new Error('disk full'))),
    })
    expect(results).toEqual([{ written: false, reason: 'backup-failed' }])
    expect(entry('e1').ContentID).toBe('A')
    expect(counter()).toBe(100)
  })

  it('says so when the collection file is read-only', async () => {
    await chmod(dbPath, 0o444)
    const [r] = await replaceRekordboxDuplicates(dbPath, pair())
    await chmod(dbPath, 0o644)
    expect(r).toEqual({ written: false, reason: 'read-only' })
    expect(entry('e1').ContentID).toBe('A')
  })

  // rekordbox's automatic stick sync tells a changed playlist by its node's Timestamp in
  // masterPlaylists6.xml, later than the one in the stick's sync file. Left as it was, a
  // playlist that lost the removed copy reads as unchanged and the stick keeps its row.
  it('stamps the node of every playlist it changed and leaves the others', async () => {
    const db = open(dbPath)
    db.exec(`UPDATE djmdSongPlaylist SET PlaylistID = '1001' WHERE PlaylistID = 'p1'`)
    db.exec(`UPDATE djmdSongPlaylist SET PlaylistID = '1002' WHERE PlaylistID = 'p2'`)
    db.exec(`UPDATE djmdSongPlaylist SET PlaylistID = '1003' WHERE PlaylistID = 'p3'`)
    db.close()
    const xmlPath = join(dir, 'masterPlaylists6.xml')
    const node = (id: string) =>
      `<NODE Id="${id}" ParentId="0" Attribute="0" Timestamp="1000" Lib_Type="0" CheckType="0"/>`
    await writeFile(
      xmlPath,
      `<MASTER_PLAYLIST Version="1.0.0" AutomaticSync="0" Rekordbox_Version="7.2.2">\r\n<PRODUCT Name="rekordbox" Version="7.2.2" Company="AlphaTheta"/>\r\n<PLAYLISTS>\r\n${['3E9', '3EA', '3EB', '3EC'].map(node).join('\r\n')}\r\n</PLAYLISTS>\r\n</MASTER_PLAYLIST>\r\n`,
    )

    await replaceRekordboxDuplicates(dbPath, pair())

    const stamps = nodeTimestamps(await readFile(xmlPath, 'utf8'))
    expect(stamps['1001']).toBeGreaterThan(1000)
    expect(stamps['1002']).toBeGreaterThan(1000)
    expect(stamps['1003']).toBe(1000)
    expect(stamps['1004']).toBe(1000)
  })

  it('does nothing when both paths name the same row', async () => {
    const [r] = await replaceRekordboxDuplicates(dbPath, [{ from: FROM, to: FROM }])
    expect(r).toEqual({ written: false, reason: 'no-match' })
    expect(counter()).toBe(100)
    await expect(access(backupOf(dbPath, 'backup'))).rejects.toThrow()
  })
})

// Decoding both files costs seconds a pair: only a row rekordbox moves as a Replace needs it.
describe('replaceRekordboxDuplicates taking the measure', () => {
  const measure = () =>
    vi.fn(
      async (): Promise<PairMeasure> => ({
        shift: { moved: 0 },
        replaceAudio: { oldShiftMs: 0, newShiftMs: 0 },
      }),
    )

  // rekordbox reads the kept file's length from its probe: counting its samples would be a
  // whole decode for nothing.
  it('measures the lone removed copy it moves, without counting its samples', async () => {
    dbPath = await makeDb(false)
    const taken = measure()
    const samples = vi.fn(async () => 1)
    await replaceRekordboxDuplicates(dbPath, [{ from: FROM, to: TO, measure: taken, samples }])
    expect(taken).toHaveBeenCalledTimes(1)
    expect(samples).not.toHaveBeenCalled()
  })

  it('measures nothing when both copies are in the collection', async () => {
    dbPath = await makeDb()
    const taken = measure()
    const [r] = await replaceRekordboxDuplicates(dbPath, [{ from: FROM, to: TO, measure: taken }])
    expect(r).toEqual({ written: true, outcome: 'replaced' })
    expect(taken).not.toHaveBeenCalled()
  })

  it('measures nothing for a copy the collection does not hold', async () => {
    dbPath = await makeDb(false)
    const taken = measure()
    const [r] = await replaceRekordboxDuplicates(dbPath, [
      { from: join(dir, 'elsewhere.aiff'), to: TO, measure: taken },
    ])
    expect(r).toEqual({ written: false, reason: 'no-match' })
    expect(taken).not.toHaveBeenCalled()
  })
})

describe('replaceRekordboxDuplicates with one copy in the collection', () => {
  // Repointing keeps the row, so its cues, playlists and history go with the kept file.
  it('repoints the removed copy at the kept file when only the removed one is there', async () => {
    dbPath = await makeDb(false)
    const [r] = await replaceRekordboxDuplicates(dbPath, pair())
    expect(r).toEqual({ written: true, outcome: 'repointed' })
    expect(content('A')).toMatchObject({ FolderPath: TO, rb_local_deleted: 0 })
    expect(entry('e1').ContentID).toBe('A')
    expect(entry('e5')).toMatchObject({ ContentID: 'A', rb_local_deleted: 0 })
  })

  // Both rows would end on one file, which the collection would then hold twice.
  it('repoints only the first removed copy onto a kept file and fails the next', async () => {
    dbPath = await makeDb(false)
    const second = join(dir, 'second.aiff')
    await writeFile(second, Buffer.alloc(5))
    const db = open(dbPath)
    db.prepare(
      `INSERT INTO djmdContent (ID, FolderPath, FileNameL, FileType, FileSize, rb_local_deleted) VALUES ('C', ?, 'second.aiff', 12, 5, 0)`,
    ).run(second)
    db.close()
    const results = await replaceRekordboxDuplicates(dbPath, [
      { from: FROM, to: TO },
      { from: second, to: TO },
    ])
    expect(results).toEqual([
      { written: true, outcome: 'repointed' },
      { written: false, reason: 'kept-taken' },
    ])
    expect(content('A').FolderPath).toBe(TO)
    expect(content('C').FolderPath).toBe(second)
  })

  it('touches nothing when only the kept copy is there', async () => {
    dbPath = await makeDb()
    const db = open(dbPath)
    db.prepare(`UPDATE djmdContent SET FolderPath = '/m/other.aiff' WHERE ID = 'A'`).run()
    db.close()
    const [r] = await replaceRekordboxDuplicates(dbPath, pair())
    expect(r).toEqual({ written: false, reason: 'no-match' })
    expect(counter()).toBe(100)
    await expect(access(backupOf(dbPath, 'backup'))).rejects.toThrow()
  })
})

// A removed copy can be another download, rip or master of the kept file: its row moves the
// way a Replace moves it, by the measure replaceDuplicates took of both files.
describe('replaceRekordboxDuplicates moving a lone removed copy like a Replace', () => {
  const probe = {
    properties: async () => ({ sampleRateHz: 44100, bitDepth: 16, channels: 2, bitrateKbps: null }),
    duration: async () => 411.6,
  }

  beforeEach(async () => {
    dbPath = await makeDb(false)
    const db = open(dbPath)
    for (const column of [
      'InFrame INTEGER',
      'InMpegFrame INTEGER',
      'InMpegAbs INTEGER',
      'OutMsec INTEGER DEFAULT -1',
      'OutFrame INTEGER',
      'OutMpegFrame INTEGER',
      'OutMpegAbs INTEGER',
    ])
      db.exec(`ALTER TABLE djmdCue ADD COLUMN ${column}`)
    for (const column of [
      'AnalysisDataPath VARCHAR(255)',
      'Analysed INTEGER',
      'AnalysisUpdated INTEGER',
      'CueUpdated VARCHAR(255)',
      'BitRate INTEGER',
      'BitDepth INTEGER',
      'SampleRate INTEGER',
      'Length INTEGER',
    ])
      db.exec(`ALTER TABLE djmdContent ADD COLUMN ${column}`)
    db.exec(
      `CREATE TABLE contentCue (ID VARCHAR(255), ContentID VARCHAR(255), Cues TEXT,
        rb_local_usn BIGINT, updated_at DATETIME)`,
    )
    db.prepare(
      `UPDATE djmdContent SET AnalysisDataPath = '/PIONEER/USBANLZ/1/a/ANLZ0000.DAT',
         Analysed = 105, AnalysisUpdated = 1, Length = 389 WHERE ID = 'A'`,
    ).run()
    db.close()
  })

  const run = (measure: PairMeasure) =>
    replaceRekordboxDuplicates(dbPath, [{ from: FROM, to: TO, measure: async () => measure }], {
      repoint: (path, list) => repointTracks(path, list, { probe }),
    })
  const row = () =>
    query<{ FolderPath: string; AnalysisDataPath: string; Analysed: number; Length: number }>(
      `SELECT FolderPath, AnalysisDataPath, Analysed, Length FROM djmdContent WHERE ID = 'A'`,
    )[0]
  const cueMs = () =>
    query<{ InMsec: number }>(`SELECT InMsec FROM djmdCue WHERE ID = 'c1'`)[0].InMsec
  const SAME_SPOT = { oldShiftMs: 0, newShiftMs: 0 }
  const CLEARED = { AnalysisDataPath: '', Analysed: 0 }

  // The cues were set on the removed copy's audio, and its grid and waveform describe that
  // file: rekordbox never analyses a repointed file by itself, so the analysis goes.
  it('moves the cues by the measured shift and clears the analysis, with the kept file length', async () => {
    const [r] = await run({ shift: { moved: 120 }, replaceAudio: SAME_SPOT })
    expect(r).toEqual({ written: true, outcome: 'repointed' })
    expect(cueMs()).toBe(1120)
    expect(row()).toMatchObject({ FolderPath: TO, ...CLEARED, Length: 411 })
  })

  // A grid the DJ may have corrected by hand stays when the measure vouches for the same audio
  // at the same spot of rekordbox's timeline.
  it('keeps the analysis of a copy measured as the same audio', async () => {
    await run({ shift: { moved: 0 }, replaceAudio: SAME_SPOT })
    expect(cueMs()).toBe(1000)
    expect(row()).toMatchObject({
      FolderPath: TO,
      AnalysisDataPath: '/PIONEER/USBANLZ/1/a/ANLZ0000.DAT',
      Analysed: 105,
      Length: 411,
    })
  })

  // A LAME MP3 and the lossless master it came from measure 0 on ffmpeg's clock, yet rekordbox
  // places the MP3's first sample 51 ms later: left there, every cue would sound late.
  it("honours where rekordbox places each file's first sample", async () => {
    await run({ shift: { moved: 0 }, replaceAudio: { oldShiftMs: 51, newShiftMs: 0 } })
    expect(cueMs()).toBe(949)
    expect(row()).toMatchObject(CLEARED)
  })

  // Auto never makes things worse: with no shift it can trust, no cue moves, and the kept
  // file still gets its own analysis instead of the removed copy's.
  it('moves the row with no cue moved and clears the analysis when the audio did not match', async () => {
    const [r] = await run({ shift: { unmoved: 'noMatch' }, replaceAudio: SAME_SPOT })
    expect(r).toEqual({ written: true, outcome: 'repointed' })
    expect(cueMs()).toBe(1000)
    expect(row()).toMatchObject({ FolderPath: TO, ...CLEARED, Length: 411 })
  })
})
