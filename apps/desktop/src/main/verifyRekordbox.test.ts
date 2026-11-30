import { createHash } from 'node:crypto'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('./settings', () => ({ getSettings: () => ({ traktorNmlPath: '' }) }))
vi.mock('./rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))

import { makeRekordbox, type RekordboxSeed, rekordboxRow } from '../scenarios/rekordboxFixture'
import { type FindOptions, openRekordboxDb } from './rekordboxDb'
import { repointTracks } from './rekordboxLibrary'
import {
  checkRekordbox,
  type RekordboxBefore,
  type RekordboxExpect,
  type RekordboxSnapshot,
  snapshotRekordboxRow,
} from './verifyRekordbox'

function onDisk(path: string, bytes = 100): string {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, Buffer.alloc(bytes))
  return path
}

const MUSIC = mkdtempSync(join(tmpdir(), 'surco-verifyrb-music-'))
const FROM = onDisk(join(MUSIC, 'Artist', 'Title.aiff'))
const TO = join(MUSIC, 'Artist', 'Title.wav')
const SIZE = 52_000_123
const find: FindOptions = { realPath: (p) => p, homeMusicDir: '/nowhere', quiet: true }
const thirteen = Array.from({ length: 13 }, (_, i) => 1000 * (i + 1))

const opened: { close: () => void }[] = []
afterEach(() => {
  for (const db of opened.splice(0)) db.close()
})

function collection(seeds: Partial<RekordboxSeed>[]): string {
  return makeRekordbox(
    join(mkdtempSync(join(tmpdir(), 'surco-verifyrb-')), 'rekordbox'),
    seeds.map((s, i) => ({
      id: String(100 + i),
      path: FROM,
      title: 'Title',
      artist: 'Artist',
      fileType: 12,
      cuesMs: thirteen,
      ...s,
    })),
  )
}

function write(path: string, sql: string, ...args: unknown[]) {
  const db = openRekordboxDb(path)
  if (!db) throw new Error('fixture did not open')
  db.prepare(sql).run(...args)
  db.close()
}

const analyse = (path: string, id: string) =>
  write(
    path,
    `UPDATE djmdContent SET AnalysisDataPath = ?, Analysed = 105 WHERE ID = ?`,
    `/PIONEER/USBANLZ/0a1/${id}/ANLZ0000.DAT`,
    id,
  )

const repoint = (path: string, id: string, to = TO, fileType = 11, size = SIZE) =>
  write(
    path,
    `UPDATE djmdContent SET FolderPath = ?, FileNameL = ?, FileType = ?, FileSize = ? WHERE ID = ?`,
    to,
    to.slice(to.lastIndexOf('/') + 1),
    fileType,
    size,
    id,
  )

const readOnly = (path: string) => {
  const db = openRekordboxDb(path, { readonly: true })
  if (!db) throw new Error('fixture did not open read-only')
  opened.push(db)
  return db
}

const snapshot = (path: string, from = FROM) => snapshotRekordboxRow(readOnly(path), from, find)

const expectFor = (
  before: RekordboxBefore,
  over: Partial<RekordboxExpect> = {},
): RekordboxExpect => ({
  from: FROM,
  to: TO,
  samplesKept: true,
  before,
  added: false,
  size: SIZE,
  ...over,
})

const field = <K extends keyof RekordboxSnapshot>(b: RekordboxBefore, k: K) =>
  typeof b === 'object' && !Array.isArray(b) ? b[k] : b

const checkOne = (path: string, e: RekordboxExpect) => checkRekordbox(readOnly(path), [e], find)

describe('snapshotRekordboxRow', () => {
  // The "before" is the only way to say the cues and the grid survived: read it from the
  // source's row before anything writes.
  it('reads the row id, its live cues and its analysis', () => {
    const db = collection([{}])
    analyse(db, '100')
    expect(snapshot(db)).toEqual({
      id: '100',
      cues: 13,
      cueMs: thirteen,
      playlists: [],
      analysisDataPath: '/PIONEER/USBANLZ/0a1/100/ANLZ0000.DAT',
      analysed: 105,
    })
  })

  it('a deleted cue does not count', () => {
    const db = collection([{}])
    write(db, `UPDATE djmdCue SET rb_local_deleted = 1 WHERE ID = '100-cue0'`)
    expect(field(snapshot(db), 'cues')).toBe(12)
  })

  // Absent means rekordbox does not have the track, so there is nothing there to check.
  it('a file the collection does not have is absent', () => {
    const db = collection([{}])
    expect(snapshot(db, '/Volumes/Music/Other.aiff')).toBe('absent')
  })

  it('two rows on the file are each read, so the check can follow both twins the repoint moves', () => {
    expect(snapshot(collection([{}, {}]))).toEqual([
      { id: '100', cues: 13, cueMs: thirteen, playlists: [], analysisDataPath: '', analysed: 0 },
      { id: '101', cues: 13, cueMs: thirteen, playlists: [], analysisDataPath: '', analysed: 0 },
    ])
  })

  it('two rows that compare equal but are two files on disk are ambiguous, not twins', () => {
    const other = onDisk(join(mkdtempSync(join(tmpdir(), 'surco-verifyrb-')), 'Title.aiff'))
    const db = collection([{}, { path: other }])
    const options: FindOptions = { ...find, realPath: (p) => (p === other ? FROM : p) }
    expect(snapshotRekordboxRow(readOnly(db), FROM, options)).toBe('ambiguous')
  })

  // A failed read is not "rekordbox does not have it": the caller must mark the track
  // unreadable rather than skip rekordbox.
  it('a snapshot that fails to read is unreadable, not absent', () => {
    const handle = readOnly(collection([{}]))
    handle.close()
    expect(snapshotRekordboxRow(handle, FROM, find)).toBe('unreadable')
  })
})

describe('checkRekordbox', () => {
  // The 30/10 report: Surco said done while rekordbox had lost the analysis. Only a
  // re-read of the row after the flush can say "points at the WAV, cues and grid intact".
  it('a repointed row on the WAV with its 13 cues and analysis is ok with rekordboxOk', () => {
    const db = collection([{}])
    analyse(db, '100')
    const before = snapshot(db)
    repoint(db, '100')
    expect(checkOne(db, expectFor(before))).toEqual([
      {
        place: 'rekordbox',
        state: 'ok',
        detail: { key: 'rekordboxOk', params: { format: 'WAV', cues: 13 } },
      },
    ])
  })

  it('a row still on the AIFF is rekordboxStillOld with format AIFF', () => {
    const db = collection([{}])
    analyse(db, '100')
    const before = snapshot(db)
    expect(checkOne(db, expectFor(before))).toEqual([
      {
        place: 'rekordbox',
        state: 'mismatch',
        detail: { key: 'rekordboxStillOld', params: { format: 'AIFF' } },
      },
    ])
  })

  it('a row on the new path with the old FileType is rekordboxStillOld', () => {
    const db = collection([{}])
    analyse(db, '100')
    const before = snapshot(db)
    repoint(db, '100', TO, 12)
    expect(checkOne(db, expectFor(before))[0].detail).toEqual({
      key: 'rekordboxStillOld',
      params: { format: 'AIFF' },
    })
  })

  // Kept samples mean the old analysis still describes the audio; emptying it made
  // rekordbox redraw the grid and lose the beat it had.
  it('an emptied AnalysisDataPath on a sample-kept conversion is rekordboxAnalysisEmptied', () => {
    const db = collection([{}])
    analyse(db, '100')
    const before = snapshot(db)
    repoint(db, '100')
    write(db, `UPDATE djmdContent SET AnalysisDataPath = '', Analysed = 0 WHERE ID = '100'`)
    expect(checkOne(db, expectFor(before))[0]).toEqual({
      place: 'rekordbox',
      state: 'mismatch',
      detail: { key: 'rekordboxAnalysisEmptied' },
    })
  })

  it('an emptied AnalysisDataPath with Analysed untouched is rekordboxAnalysisEmptied', () => {
    const db = collection([{}])
    analyse(db, '100')
    const before = snapshot(db)
    repoint(db, '100')
    write(db, `UPDATE djmdContent SET AnalysisDataPath = '' WHERE ID = '100'`)
    expect(checkOne(db, expectFor(before))[0].detail.key).toBe('rekordboxAnalysisEmptied')
  })

  it('a reset Analysed flag on a sample-kept conversion is rekordboxAnalysisEmptied', () => {
    const db = collection([{}])
    analyse(db, '100')
    const before = snapshot(db)
    repoint(db, '100')
    write(db, `UPDATE djmdContent SET Analysed = 0 WHERE ID = '100'`)
    expect(checkOne(db, expectFor(before))[0].detail.key).toBe('rekordboxAnalysisEmptied')
  })

  // The 23/11 replacement test on a copy of a real collection: the repoint emptied the
  // analysis itself so rekordbox would draw the new file, and the check read its own write
  // as a loss, kept the warning on the row and the old file from retiring.
  it('an emptied analysis the repoint asked for on a sample-kept replacement is ok', () => {
    const db = collection([{}])
    analyse(db, '100')
    const before = snapshot(db)
    repoint(db, '100')
    write(db, `UPDATE djmdContent SET AnalysisDataPath = '', Analysed = 0 WHERE ID = '100'`)
    expect(checkOne(db, expectFor(before, { reanalysed: true }))[0].state).toBe('ok')
  })

  // rekordbox never analyses a repointed file by itself: a row that was to be analysed again
  // but still holds the old analysis would show the old file's waveform and grid over the
  // new audio, the very thing emptying it is there to prevent.
  it("the old file's analysis left on a row that was to be re-analysed is rekordboxAnalysisStale", () => {
    const db = collection([{}])
    analyse(db, '100')
    const before = snapshot(db)
    repoint(db, '100')
    expect(checkOne(db, expectFor(before, { reanalysed: true }))[0]).toEqual({
      place: 'rekordbox',
      state: 'mismatch',
      detail: { key: 'rekordboxAnalysisStale' },
    })
  })

  it('a row that was never analysed is not stale when it was to be re-analysed', () => {
    const db = collection([{}])
    const before = snapshot(db)
    repoint(db, '100')
    expect(checkOne(db, expectFor(before, { reanalysed: true }))[0].state).toBe('ok')
  })

  it('a row rekordbox already analysed again on the new file is ok', () => {
    const db = collection([{}])
    analyse(db, '100')
    const before = snapshot(db)
    repoint(db, '100')
    write(
      db,
      `UPDATE djmdContent SET AnalysisDataPath = '/PIONEER/USBANLZ/0b2/new/ANLZ0000.DAT' WHERE ID = '100'`,
    )
    expect(checkOne(db, expectFor(before, { reanalysed: true }))[0].state).toBe('ok')
  })

  // A re-encode moves the audio, so rekordbox must analyse it again: an empty analysis
  // is the intended state there, not a loss.
  it('an emptied AnalysisDataPath after a reencode is ok', () => {
    const db = collection([{}])
    analyse(db, '100')
    const before = snapshot(db)
    repoint(db, '100')
    write(db, `UPDATE djmdContent SET AnalysisDataPath = '', Analysed = 0 WHERE ID = '100'`)
    expect(checkOne(db, expectFor(before, { samplesKept: false }))[0].state).toBe('ok')
  })

  it('one cue fewer is rekordboxCuesLost 13 to 12', () => {
    const db = collection([{}])
    analyse(db, '100')
    const before = snapshot(db)
    repoint(db, '100')
    write(db, `DELETE FROM djmdCue WHERE ID = '100-cue5'`)
    expect(checkOne(db, expectFor(before))[0]).toEqual({
      place: 'rekordbox',
      state: 'mismatch',
      detail: { key: 'rekordboxCuesLost', params: { before: 13, after: 12 } },
    })
  })

  it('a cue more than before is rekordboxCuesChanged', () => {
    const db = collection([{}])
    analyse(db, '100')
    const before = snapshot(db)
    repoint(db, '100')
    write(
      db,
      `INSERT INTO djmdCue (ID, ContentID, InMsec, Kind, rb_local_deleted) VALUES ('x', '100', 5, 0, 0)`,
    )
    expect(checkOne(db, expectFor(before))[0].detail).toEqual({
      key: 'rekordboxCuesChanged',
      params: { before: 13, after: 14 },
    })
  })

  // The matrix's blind spot: a cue moved 500 ms with as many cues as before read as ok, and
  // the DJ found the drop cue half a second late at the gig.
  it('a cue moved without changing how many there are is rekordboxCuesMisplaced', () => {
    const db = collection([{}])
    analyse(db, '100')
    const before = snapshot(db)
    repoint(db, '100')
    write(db, `UPDATE djmdCue SET InMsec = InMsec + 500 WHERE ID = '100-cue3'`)
    expect(checkOne(db, expectFor(before))[0]).toEqual({
      place: 'rekordbox',
      state: 'mismatch',
      detail: { key: 'rekordboxCuesMisplaced' },
    })
  })

  // A conversion that moved the audio shifts every cue by the same amount on purpose (the
  // codec's offset): the cues are where the shift put them, not where they were.
  it('cues moved by exactly the conversion’s shift are ok, and left where they were are misplaced', () => {
    const db = collection([{}])
    const before = snapshot(db)
    repoint(db, '100')
    expect(
      checkOne(db, expectFor(before, { samplesKept: false, cueShiftMs: 25 }))[0].detail.key,
    ).toBe('rekordboxCuesMisplaced')
    write(db, `UPDATE djmdCue SET InMsec = InMsec + 25 WHERE ContentID = '100'`)
    expect(checkOne(db, expectFor(before, { samplesKept: false, cueShiftMs: 25 }))[0].state).toBe(
      'ok',
    )
  })

  it('cues the repoint itself shifted by a fraction of a millisecond check ok', async () => {
    const db = collection([{}])
    const before = snapshot(db)
    const to = onDisk(join(MUSIC, 'Artist', 'Shifted.wav'), 4321)
    await repointTracks(db, [{ from: FROM, to, audio: { cueShiftMs: 25.06 }, ...find }], {
      backup: async () => {},
    })
    const [checked] = checkRekordbox(
      readOnly(db),
      [
        {
          from: FROM,
          to,
          samplesKept: false,
          reanalysed: true,
          cueShiftMs: 25.06,
          before,
          added: false,
          size: 4321,
        },
      ],
      find,
    )
    expect(checked.state).toBe('ok')
  }, 30000)

  // The matrix's blind spot: a playlist link deleted read as ok, and the track was gone from
  // the DJ's set list though Surco said every library followed it.
  describe('the playlists the row was in', () => {
    const listed = () => {
      const db = collection([{ playlists: ['77', '78'] }])
      write(
        db,
        `INSERT INTO djmdPlaylist (ID, Seq, Name, Attribute, ParentID, rb_local_deleted)
         VALUES ('77', 1, 'Warmup', 0, 'root', 0), ('78', 2, 'Peak', 0, 'root', 0)`,
      )
      return db
    }

    it('a link deleted is rekordboxPlaylistMissing naming that playlist', () => {
      const db = listed()
      const before = snapshot(db)
      repoint(db, '100')
      write(db, `DELETE FROM djmdSongPlaylist WHERE ID = '100-pl1'`)
      expect(checkOne(db, expectFor(before))[0]).toEqual({
        place: 'rekordbox',
        state: 'mismatch',
        detail: { key: 'rekordboxPlaylistMissing', params: { playlist: 'Peak' } },
      })
    })

    it('every link kept is ok', () => {
      const db = listed()
      const before = snapshot(db)
      repoint(db, '100')
      expect(checkOne(db, expectFor(before))[0].state).toBe('ok')
    })

    // The DJ's own edit in the playlists field goes with the job and may take the track out
    // of a playlist on purpose: the job's list rules then.
    it('a playlist the job took the track out of is not missed', () => {
      const db = listed()
      const before = snapshot(db)
      repoint(db, '100')
      write(db, `DELETE FROM djmdSongPlaylist WHERE ID = '100-pl1'`)
      expect(
        checkOne(db, expectFor(before, { playlists: [{ id: '77', name: 'Warmup' }] }))[0].state,
      ).toBe('ok')
    })
  })

  it("a FileSize that is not the file's is rekordboxSizeDiffers", () => {
    const db = collection([{}])
    analyse(db, '100')
    const before = snapshot(db)
    repoint(db, '100', TO, 11, SIZE - 1)
    expect(checkOne(db, expectFor(before))[0]).toEqual({
      place: 'rekordbox',
      state: 'mismatch',
      detail: { key: 'rekordboxSizeDiffers' },
    })
  })

  // The user's collection has 35 files with two rows, most in playlists. Repointing one
  // leaves the other on the old file, so two rows can never read as done.
  it('two rows on one file is a mismatch, never ok', () => {
    const db = collection([{}, {}])
    analyse(db, '100')
    repoint(db, '100')
    repoint(db, '101')
    const before: RekordboxSnapshot = {
      id: '100',
      cues: 13,
      analysisDataPath: '/PIONEER/USBANLZ/0a1/100/ANLZ0000.DAT',
      analysed: 105,
    }
    expect(checkOne(db, expectFor(before))[0]).toEqual({
      place: 'rekordbox',
      state: 'mismatch',
      detail: { key: 'rekordboxAmbiguous', params: { count: 2 } },
    })
  })

  it('two rows still on the source file are a mismatch, never ok', () => {
    const db = collection([{}, {}])
    expect(checkOne(db, expectFor(snapshot(db)))[0].detail).toEqual({
      key: 'rekordboxAmbiguous',
      params: { count: 2 },
    })
  })

  // macOS and SMB hand Surco NFD names; rekordbox keeps whatever it was given.
  it('an NFD FolderPath matches an NFC file', () => {
    const from = '/Volumes/Music/Artist/Café.aiff'.normalize('NFC')
    const to = '/Volumes/Music/Artist/Café.wav'.normalize('NFC')
    const db = collection([{ path: from.normalize('NFD') }])
    analyse(db, '100')
    const before = snapshot(db, from)
    expect(field(before, 'id')).toBe('100')
    repoint(db, '100', to.normalize('NFD'))
    expect(checkOne(db, expectFor(before, { from, to }))[0].state).toBe('ok')
  })

  it('an NFC FolderPath matches an NFD file', () => {
    const from = '/Volumes/Music/Señor/Café.aiff'.normalize('NFD')
    const to = '/Volumes/Music/Señor/Café.wav'.normalize('NFD')
    const db = collection([{ path: from.normalize('NFC') }])
    analyse(db, '100')
    const before = snapshot(db, from)
    expect(field(before, 'id')).toBe('100')
    repoint(db, '100', to.normalize('NFC'))
    expect(checkOne(db, expectFor(before, { from, to }))[0].state).toBe('ok')
  })

  it('a row on the ~/Music/Music spelling of the file is the same file', () => {
    const link = '/Users/dj/Music/Music'
    const options: FindOptions = {
      realPath: (p) => (p === link ? MUSIC : p),
      homeMusicDir: link,
      quiet: true,
    }
    const db = collection([{ path: `${link}/Artist/Title.aiff` }])
    analyse(db, '100')
    const before = snapshotRekordboxRow(readOnly(db), FROM, options)
    repoint(db, '100', `${link}/Artist/Title.wav`)
    expect(checkRekordbox(readOnly(db), [expectFor(before)], options)[0].state).toBe('ok')
  })

  it('a row on neither file is rekordboxMissing', () => {
    const db = collection([{}])
    analyse(db, '100')
    const before = snapshot(db)
    repoint(db, '100', '/Volumes/Music/Elsewhere/Title.wav')
    expect(checkOne(db, expectFor(before))[0]).toEqual({
      place: 'rekordbox',
      state: 'mismatch',
      detail: { key: 'rekordboxMissing' },
    })
  })

  it('another row on the file than the one photographed is rekordboxOtherRow', () => {
    const db = collection([{}, { path: '/Volumes/Music/Other.aiff' }])
    analyse(db, '100')
    const before = snapshot(db)
    write(db, `DELETE FROM djmdContent WHERE ID = '100'`)
    repoint(db, '101')
    expect(checkOne(db, expectFor(before))[0].detail).toEqual({ key: 'rekordboxOtherRow' })
  })

  // Without the photo there is nothing to compare the cues and the grid against. No re-read
  // can take one: the answer is final, and a retry would only read the same.
  it('a repoint with no snapshot is unreadable, never ok', () => {
    const db = collection([{}])
    repoint(db, '100')
    expect(checkOne(db, expectFor('absent'))[0]).toEqual({
      place: 'rekordbox',
      state: 'unreadable',
      detail: { key: 'rekordboxUnreadable' },
      final: true,
    })
  })

  it('an added row on the file is ok with its cues', () => {
    const db = collection([{ path: TO, fileType: 11, cuesMs: [] }])
    write(db, `UPDATE djmdContent SET FileSize = ? WHERE ID = '100'`, SIZE)
    expect(checkOne(db, expectFor('absent', { added: true }))[0]).toEqual({
      place: 'rekordbox',
      state: 'ok',
      detail: { key: 'rekordboxOk', params: { format: 'WAV', cues: 0 } },
    })
  })

  describe('the playlists the conversion asked for', () => {
    const playlist = (path: string, id: string, name: string, over = '') =>
      write(
        path,
        `INSERT INTO djmdPlaylist (ID, Seq, Name, Attribute, ParentID, rb_local_deleted)
         VALUES (?, 1, ?, 0, 'root', 0) ${over}`,
        id,
        name,
      )
    const added = (seed: Partial<RekordboxSeed> = {}) => {
      const db = collection([{ path: TO, fileType: 11, cuesMs: [], fileSize: SIZE, ...seed }])
      playlist(db, 'p1', 'House')
      playlist(db, 'p2', 'Peak time')
      return db
    }
    const asked = [
      { id: 'p1', name: 'House' },
      { id: 'p2', name: 'Peak time' },
    ]

    // The DJ asked for these playlists: the shield says the track is in them, by name, so
    // a DJ who picked two sees both named, as Apple Music's line does.
    it('a new row in both playlists asked for is ok and names them', () => {
      const db = added({ playlists: ['p1', 'p2'] })
      expect(checkOne(db, expectFor('absent', { added: true, playlists: asked }))[0]).toEqual({
        place: 'rekordbox',
        state: 'ok',
        detail: {
          key: 'rekordboxOk',
          params: { format: 'WAV', cues: 0, playlists: ['House', 'Peak time'] },
        },
      })
    })

    // A row on the file says nothing about the playlists: a track left out of one is what the
    // DJ would only find on stage, looking for it there.
    it('a row missing from one playlist asked for is a mismatch naming that playlist', () => {
      const db = added({ playlists: ['p1'] })
      expect(checkOne(db, expectFor('absent', { added: true, playlists: asked }))[0]).toEqual({
        place: 'rekordbox',
        state: 'mismatch',
        detail: { key: 'rekordboxPlaylistMissing', params: { playlist: 'Peak time' } },
      })
    })

    // A playlist typed in the picker has no id until the write creates it at the root.
    it('a playlist asked for by name is found by its name at the root', () => {
      const db = added({ playlists: ['p2'] })
      const byName = [{ name: 'Peak time' }]
      expect(checkOne(db, expectFor('absent', { added: true, playlists: byName }))[0].state).toBe(
        'ok',
      )
    })

    it('a playlist rekordbox deleted does not count as holding the track', () => {
      const db = added({ playlists: ['p1', 'p2'] })
      write(db, `UPDATE djmdPlaylist SET rb_local_deleted = 1 WHERE ID = 'p2'`)
      expect(
        checkOne(db, expectFor('absent', { added: true, playlists: asked }))[0].detail,
      ).toEqual({ key: 'rekordboxPlaylistMissing', params: { playlist: 'Peak time' } })
    })

    // A track that was already in rekordbox is checked the same way: the repoint kept its
    // row, and the playlists asked for are still what the DJ expects to find.
    it('a repointed row is checked for the playlists too', () => {
      const db = collection([{ playlists: ['p1'] }])
      playlist(db, 'p1', 'House')
      playlist(db, 'p2', 'Peak time')
      analyse(db, '100')
      const before = snapshot(db)
      repoint(db, '100')
      expect(checkOne(db, expectFor(before, { playlists: asked }))[0].detail).toEqual({
        key: 'rekordboxPlaylistMissing',
        params: { playlist: 'Peak time' },
      })
    })

    it('a track not in rekordbox at all is rekordboxMissing, before any playlist', () => {
      const db = collection([{ path: '/Volumes/Music/Other.wav' }])
      expect(
        checkOne(db, expectFor('absent', { added: true, playlists: asked }))[0].detail,
      ).toEqual({ key: 'rekordboxMissing' })
    })
  })

  it('a database that fails to read is unreadable', () => {
    const db = collection([{}])
    const handle = readOnly(db)
    handle.close()
    expect(checkRekordbox(handle, [expectFor('absent', { added: true })], find)).toEqual([
      { place: 'rekordbox', state: 'unreadable', detail: { key: 'rekordboxUnreadable' } },
    ])
  })

  it('an added row over an ambiguous source is rekordboxAmbiguous, never ok', () => {
    const db = collection([{}, {}, { path: TO, fileType: 11, cuesMs: [] }])
    write(db, `UPDATE djmdContent SET FileSize = ? WHERE ID = '102'`, SIZE)
    expect(checkOne(db, expectFor('ambiguous', { added: true }))[0]).toEqual({
      place: 'rekordbox',
      state: 'mismatch',
      detail: { key: 'rekordboxAmbiguous', params: { count: 3 } },
    })
  })

  it('a check whose snapshot failed is unreadable whatever the row says', () => {
    const db = collection([{}])
    expect(checkOne(db, expectFor('unreadable'))[0]).toEqual({
      place: 'rekordbox',
      state: 'unreadable',
      detail: { key: 'rekordboxUnreadable' },
      final: true,
    })
  })

  // Two rows before the write is still a track rekordbox has; the repoint refused it, so it
  // is checked and never reads as done.
  it('an ambiguous snapshot with a row repointed is never ok', () => {
    const db = collection([{}, {}])
    repoint(db, '100')
    expect(checkOne(db, expectFor('ambiguous'))[0]).toEqual({
      place: 'rekordbox',
      state: 'mismatch',
      detail: { key: 'rekordboxAmbiguous', params: { count: 2 } },
    })
  })

  it('one twin left on the old file is never ok, since it breaks once that file goes', () => {
    const db = collection([{}, {}])
    const before = snapshot(db)
    repoint(db, '100')
    expect(checkOne(db, expectFor(before))[0]).toEqual({
      place: 'rekordbox',
      state: 'mismatch',
      detail: { key: 'rekordboxAmbiguous', params: { count: 2 } },
    })
  })

  it('both twins moved with their cues is ok, so the superseded file can be retired (Bamio 31/10)', () => {
    const db = collection([{}, {}])
    const before = snapshot(db)
    repoint(db, '100')
    repoint(db, '101')
    expect(checkOne(db, expectFor(before))[0]).toEqual({
      place: 'rekordbox',
      state: 'ok',
      detail: { key: 'rekordboxOk', params: { format: 'WAV', cues: 13 } },
    })
  })

  it('a twin that lost cues on the way is a mismatch even when the other kept them', () => {
    const db = collection([{}, {}])
    const before = snapshot(db)
    repoint(db, '100')
    repoint(db, '101')
    write(db, `UPDATE djmdCue SET rb_local_deleted = 1 WHERE ID = '101-cue0'`)
    expect(checkOne(db, expectFor(before))[0]).toEqual({
      place: 'rekordbox',
      state: 'mismatch',
      detail: { key: 'rekordboxCuesLost', params: { before: 13, after: 12 } },
    })
  })

  it('a stranger on the new file does not stand in for a twin left on the old one', () => {
    const db = collection([{}, {}, { path: TO, fileType: 11, cuesMs: thirteen }])
    write(db, `UPDATE djmdContent SET FileSize = ? WHERE ID = '102'`, SIZE)
    const before = snapshotRekordboxRow(readOnly(db), FROM, find)
    repoint(db, '100')
    expect(checkOne(db, expectFor(before))[0]).toEqual({
      place: 'rekordbox',
      state: 'mismatch',
      detail: { key: 'rekordboxAmbiguous', params: { count: 3 } },
    })
  })

  it('a third row already on the new file is not taken for a twin', () => {
    const db = collection([{}, {}, { path: TO, fileType: 11, cuesMs: [] }])
    const before = snapshot(db)
    repoint(db, '100')
    repoint(db, '101')
    expect(checkOne(db, expectFor(before))[0]).toEqual({
      place: 'rekordbox',
      state: 'mismatch',
      detail: { key: 'rekordboxAmbiguous', params: { count: 3 } },
    })
  })

  it('judges every track of the batch in order', () => {
    const db = collection([{}, { path: '/Volumes/Music/B.aiff' }])
    analyse(db, '100')
    analyse(db, '101')
    const a = snapshot(db)
    const b = snapshot(db, '/Volumes/Music/B.aiff')
    repoint(db, '100')
    const states = checkRekordbox(
      readOnly(db),
      [expectFor(a), expectFor(b, { from: '/Volumes/Music/B.aiff', to: '/Volumes/Music/B.wav' })],
      find,
    ).map((c) => c.detail.key)
    expect(states).toEqual(['rekordboxOk', 'rekordboxStillOld'])
  })

  // The check runs against the user's live collection: reading it must never change a byte.
  it('the database opens read-only', () => {
    const db = collection([{}])
    analyse(db, '100')
    const sha = () => createHash('sha1').update(readFileSync(db)).digest('hex')
    const before = snapshot(db)
    repoint(db, '100')
    const was = { sha: sha(), mtime: statSync(db).mtimeMs }
    const handle = readOnly(db)
    expect(handle.readonly).toBe(true)
    expect(checkRekordbox(handle, [expectFor(before)], find)[0].state).toBe('ok')
    expect(field(snapshotRekordboxRow(handle, TO, find), 'id')).toBe('100')
    handle.close()
    expect({ sha: sha(), mtime: statSync(db).mtimeMs }).toEqual(was)
    expect(rekordboxRow(db, '100').cuesMs).toHaveLength(13)
  })
})

describe('the repoint and its check together', () => {
  const real = (p: string) => realpathSync(p)

  async function run(first: string, second: string, keyOf: (p: string) => string) {
    const db = collection([{ path: first }, { path: second }])
    const options: FindOptions = { realPath: keyOf, homeMusicDir: '/nowhere', quiet: true }
    const before = snapshotRekordboxRow(readOnly(db), first, options)
    const to = onDisk(join(dirname(first), 'Title.wav'), 4321)
    const [result] = await repointTracks(
      db,
      [{ from: first, to, audio: { cueShiftMs: -51 }, ...options }],
      { backup: async () => {} },
    )
    const [checked] = checkRekordbox(
      readOnly(db),
      [
        {
          from: first,
          to,
          samplesKept: false,
          cueShiftMs: -51,
          before,
          added: false,
          size: 4321,
        },
      ],
      options,
    )
    return { db, result, checked, to }
  }

  it('two spellings of one file through a symlink are both moved, cues shifted once, and check ok', async () => {
    const root = mkdtempSync(join(tmpdir(), 'surco-verifyrb-twin-'))
    const file = onDisk(join(root, 'real', 'Title.aiff'))
    symlinkSync(join(root, 'real'), join(root, 'link'))
    const { db, result, checked, to } = await run(file, join(root, 'link', 'Title.aiff'), real)

    expect(result.written).toBe(true)
    expect(checked).toEqual({
      place: 'rekordbox',
      state: 'ok',
      detail: { key: 'rekordboxOk', params: { format: 'WAV', cues: 13 } },
    })
    for (const id of ['100', '101']) {
      expect(rekordboxRow(db, id).path).toBe(to)
      expect(rekordboxRow(db, id).cuesMs).toEqual(thirteen.map((ms) => ms - 51))
    }
  }, 30000)

  it('two files whose paths compare equal stay where they were and are never checked ok', async () => {
    const root = mkdtempSync(join(tmpdir(), 'surco-verifyrb-strangers-'))
    const one = onDisk(join(root, 'DJ Swisherman', 'Title.aiff'))
    const two = onDisk(join(root, 'DJ Swisherman-other', 'Title.aiff'))
    const { db, result, checked } = await run(one, two, (p) =>
      p.replace('DJ Swisherman-other', 'DJ Swisherman'),
    )

    expect(result).toEqual({ written: false, reason: 'ambiguous', ids: ['100', '101'] })
    expect(checked.state).toBe('mismatch')
    expect([rekordboxRow(db, '100').path, rekordboxRow(db, '101').path]).toEqual([one, two])
    expect(rekordboxRow(db, '101').cuesMs).toEqual(thirteen)
  }, 30000)

  // Track B of the 23/11 test on a copy of a real collection: another recording copied into
  // an AIFF, its shift not trusted. The repoint keeps the cues, empties the analysis so
  // rekordbox draws the new audio, and the check reads that as done, not as a lost analysis.
  it('a copied replacement of another recording is re-analysed with its cues and checks ok', async () => {
    const db = collection([{}])
    analyse(db, '100')
    const before = snapshot(db)
    const to = onDisk(join(MUSIC, 'Artist', 'Other.aiff'), 4321)
    const [result] = await repointTracks(
      db,
      [{ from: FROM, to, audio: { cueShiftMs: 0 }, ...find }],
      {
        backup: async () => {},
      },
    )
    const [checked] = checkRekordbox(
      readOnly(db),
      [{ from: FROM, to, samplesKept: true, reanalysed: true, before, added: false, size: 4321 }],
      find,
    )

    expect(result.written).toBe(true)
    expect(rekordboxRow(db, '100')).toMatchObject({ cuesMs: thirteen, analysisDataPath: '' })
    expect(checked.state).toBe('ok')
  }, 30000)
})
