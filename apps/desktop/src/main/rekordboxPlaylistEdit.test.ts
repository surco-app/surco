import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openRekordboxDb } from './rekordboxDb'
import {
  addToPlaylist,
  createNode,
  deleteNode,
  EditRefused,
  editProblem,
  insertSeparator,
  moveInPlaylist,
  moveNode,
  nodeSubtree,
  randomPlaylistId,
  removeFromPlaylist,
  removeTrackFromPlaylist,
  renameNode,
  reorderChangesOrder,
  reorderPlaylist,
  resolveTracks,
  separatorContent,
  trackPlaylists,
} from './rekordboxPlaylistEdit'
import {
  FIXTURE_STAMP,
  ORGANISE_FIXTURE,
  type PlaylistFixture,
  TWIN_PATHS,
  writeRekordboxPlaylistFixture,
} from './rekordboxPlaylistsFixture'

const NOW = new Date('2026-10-15T18:00:00.000Z')
const STAMP = '2026-10-15 18:00:00.000 +00:00'
const ctx = { now: NOW }

type Db = NonNullable<ReturnType<typeof openRekordboxDb>>
let db: Db

async function openFixture(fixture: PlaylistFixture = ORGANISE_FIXTURE): Promise<Db> {
  const path = join(await mkdtemp(join(tmpdir(), 'surco-rbedit-')), 'master.db')
  writeRekordboxPlaylistFixture(path, fixture)
  const opened = openRekordboxDb(path)
  if (!opened) throw new Error('fixture did not open')
  return opened
}

beforeEach(async () => {
  db = await openFixture()
})
afterEach(() => db.close())

interface Row {
  ID: string
  ContentID: string
  TrackNo: number
  usn: number
  updated_at: string
}

function rows(playlistId: string): Row[] {
  return db
    .prepare(
      `SELECT ID, ContentID, TrackNo, rb_local_usn AS usn, updated_at FROM djmdSongPlaylist
        WHERE PlaylistID = ? ORDER BY TrackNo`,
    )
    .all(playlistId) as Row[]
}

const ids = (playlistId: string): string[] => rows(playlistId).map((r) => r.ID)
const contents = (playlistId: string): string[] => rows(playlistId).map((r) => r.ContentID)
const trackNos = (playlistId: string): number[] => rows(playlistId).map((r) => r.TrackNo)
const counter = (): number =>
  (
    db.prepare(`SELECT int_1 FROM agentRegistry WHERE registry_id = 'localUpdateCount'`).get() as {
      int_1: number
    }
  ).int_1

describe('resolveTracks', () => {
  // The user's music is reached through ~/Music/Music, a symlink to the volume rekordbox
  // also stored directly: a track Surco loaded through one spelling must still be found.
  it('finds a track by path through the symlinked music folder', () => {
    expect(resolveTracks(db, [{ paths: ['/Users/dj/Music/Music/Gowan.wav'] }], TWIN_PATHS)).toEqual(
      { contentIds: ['103'], refs: [0], notInCollection: 0, ambiguous: 0 },
    )
  })

  // Two collection rows for one file differ in size and in the playlists they sit in;
  // choosing one would be a guess about the user's library, so neither is added.
  it('refuses to guess between the two rows of a symlinked twin', () => {
    expect(
      resolveTracks(db, [{ paths: ['/Volumes/NoSuchNAS/Music/Ekkah.wav'] }], TWIN_PATHS),
    ).toEqual({ contentIds: [], refs: [], notInCollection: 0, ambiguous: 1 })
  })

  // A row copied from an open rekordbox playlist names its exact entry: copying a twin from
  // one playlist to another is not a guess.
  it('takes the entry a playlist row already names, twin or not', () => {
    expect(
      resolveTracks(
        db,
        [{ contentId: '201', paths: ['/Volumes/NoSuchNAS/Music/Ekkah.wav'] }],
        TWIN_PATHS,
      ).contentIds,
    ).toEqual(['201'])
  })

  // Giving rekordbox a track it does not know means creating its entry, with an analysis
  // still to run: not this phase.
  it('counts a track the collection does not have', () => {
    expect(
      resolveTracks(db, [{ paths: ['/Volumes/NoSuchNAS/Music/new.wav'] }], TWIN_PATHS),
    ).toEqual({
      contentIds: [],
      refs: [],
      notInCollection: 1,
      ambiguous: 0,
    })
  })

  // A row copied from a playlist carries its path too: when the entry check refuses the
  // separator, the path fallback must not bring the same blank file back as a track.
  it('never takes the separator file as a track, even found by its path', () => {
    expect(
      resolveTracks(
        db,
        [{ contentId: '109', paths: ['/Users/dj/Music/PioneerDJ/Blank Audio/_.mp3'] }],
        TWIN_PATHS,
      ),
    ).toEqual({ contentIds: [], refs: [], notInCollection: 1, ambiguous: 0 })
  })

  it('never takes the separator file as a track', () => {
    expect(resolveTracks(db, [{ contentId: '109', paths: [] }], TWIN_PATHS).notInCollection).toBe(1)
  })

  // A conversion that wrote elsewhere moves the collection entry to the new file, so the
  // source path no longer finds it but the converted one does.
  it('finds a converted track by its output when the source is not in the collection', () => {
    expect(
      resolveTracks(
        db,
        [{ paths: ['/Volumes/NoSuchNAS/Music/Gowan.mp3', '/Volumes/NoSuchNAS/Music/Gowan.wav'] }],
        TWIN_PATHS,
      ).contentIds,
    ).toEqual(['103'])
  })

  it('says which place in the list each kept track came from, since the queue names a row by it', () => {
    const resolved = resolveTracks(
      db,
      [
        { paths: ['/Volumes/NoSuchNAS/Music/new.wav'] },
        { paths: ['/Volumes/NoSuchNAS/Music/Gowan.wav'] },
        { contentId: '103', paths: [] },
        { paths: ['/Volumes/NoSuchNAS/Music/Night Train.aiff'] },
      ],
      TWIN_PATHS,
    )
    expect(resolved.contentIds).toEqual(['103', '101'])
    expect(resolved.refs).toEqual([1, 3])
  })

  it('adds a track named twice only once', () => {
    expect(
      resolveTracks(
        db,
        [{ paths: ['/Volumes/NoSuchNAS/Music/Gowan.wav'] }, { contentId: '103', paths: [] }],
        TWIN_PATHS,
      ).contentIds,
    ).toEqual(['103'])
  })

  // rekordbox itself stores a repeated track as one more ordinary link, so a gesture that
  // names a track twice means two rows, in the order they were named.
  it('keeps a track named twice both times when the gesture asks for repeats, since rekordbox itself lets a playlist hold it twice', () => {
    expect(
      resolveTracks(
        db,
        [
          { paths: ['/Volumes/NoSuchNAS/Music/Gowan.wav'] },
          { contentId: '101', paths: [] },
          { contentId: '103', paths: [] },
        ],
        TWIN_PATHS,
        undefined,
        true,
      ),
    ).toEqual({
      contentIds: ['103', '101', '103'],
      refs: [0, 1, 2],
      notInCollection: 0,
      ambiguous: 0,
    })
  })
})

describe('addToPlaylist', () => {
  // rekordbox appends a dropped track at the end of the playlist and keeps TrackNo 1..N,
  // which is what the measured collection shows in every playlist.
  it('appends the tracks in the order given, numbered on from the last row', () => {
    expect(addToPlaylist(db, '3000', ['103', '101'], ctx)).toMatchObject({ added: 2, already: 0 })
    expect(contents('3000')).toEqual(['102', '110', '103', '101'])
    expect(trackNos('3000')).toEqual([1, 2, 3, 4])
  })

  // The list shows each file once; a second link would be a row the user can never see.
  it('skips a track the playlist already holds', () => {
    expect(addToPlaylist(db, '3000', ['102'], ctx)).toMatchObject({ added: 0, already: 1 })
    expect(contents('3000')).toEqual(['102', '110'])
  })

  // A row rekordbox cannot tell from its own: UUID ids, the next change number, now.
  it('writes the new row the way rekordbox writes one', () => {
    addToPlaylist(db, '3000', ['103'], ctx)
    const row = db
      .prepare(`SELECT * FROM djmdSongPlaylist WHERE PlaylistID = '3000' AND ContentID = '103'`)
      .get() as Record<string, unknown>
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    expect(row.ID).toMatch(uuid)
    expect(row.UUID).toMatch(uuid)
    expect(row).toMatchObject({
      TrackNo: 3,
      rb_local_usn: 501,
      rb_local_deleted: 0,
      rb_local_synced: 0,
      usn: null,
      created_at: STAMP,
      updated_at: STAMP,
    })
    expect(counter()).toBe(501)
  })

  // The DJ picks the track a new one follows, so it must not land at the end.
  it('puts the tracks before the row named, in the order given, and renumbers the rest', () => {
    const [first] = ids('3000')
    addToPlaylist(db, '3000', ['103', '101'], ctx, undefined, undefined, false, first)
    expect(contents('3000')).toEqual(['103', '101', '102', '110'])
    expect(trackNos('3000')).toEqual([1, 2, 3, 4])
  })

  it('refuses a place the playlist no longer has', () => {
    expect(() =>
      addToPlaylist(db, '3000', ['103'], ctx, undefined, undefined, false, 'gone'),
    ).toThrow(EditRefused)
    expect(contents('3000')).toEqual(['102', '110'])
  })

  it('refuses a folder as a playlist, so tracks never hang off a folder', () => {
    expect(() => addToPlaylist(db, '1000', ['103'], ctx)).toThrow(EditRefused)
  })

  // Measured on a real library: rekordbox holds a repeated track as two ordinary links with
  // the same ContentID, their own ID and consecutive TrackNo.
  it('adds a track the playlist already holds again when the gesture asks for repeats, since rekordbox itself lets a playlist hold it twice', () => {
    expect(addToPlaylist(db, '3000', ['102'], ctx, undefined, undefined, true)).toEqual({
      added: 1,
      already: 0,
    })
    expect(contents('3000')).toEqual(['102', '110', '102'])
    expect(trackNos('3000')).toEqual([1, 2, 3])
    expect(new Set(ids('3000')).size).toBe(3)
  })

  it('adds a track listed twice in one gesture as two rows of its own, in order, when the gesture asks for repeats', () => {
    expect(
      addToPlaylist(db, '3000', ['103', '101', '103'], ctx, undefined, undefined, true),
    ).toEqual({
      added: 3,
      already: 0,
    })
    expect(contents('3000')).toEqual(['102', '110', '103', '101', '103'])
    expect(trackNos('3000')).toEqual([1, 2, 3, 4, 5])
    expect(new Set(ids('3000')).size).toBe(5)
  })

  // Automatic writers hand the same list again on a retry: without the flag a repeated id
  // must stay one row even when it comes twice in the same call.
  it('still adds a track listed twice only once when nothing asked for repeats, so an automatic write run twice adds nothing', () => {
    expect(addToPlaylist(db, '3000', ['103', '103'], ctx)).toEqual({ added: 1, already: 1 })
    expect(contents('3000')).toEqual(['102', '110', '103'])
  })
})

describe('links the list does not show', () => {
  // A soft-deleted link is gone for rekordbox: it neither blocks adding the track again
  // nor takes a number. A link whose content row is missing is still in the order, so the new
  // row is numbered after it instead of colliding.
  it('leaves a soft-deleted link out and numbers the dangling one into the order', async () => {
    db.close()
    db = await openFixture({
      ...ORGANISE_FIXTURE,
      links: [
        ...ORGANISE_FIXTURE.links,
        { ID: 'hd', PlaylistID: '3000', ContentID: '101', TrackNo: 3, deleted: true },
        { ID: 'hx', PlaylistID: '3000', ContentID: 'missing', TrackNo: 4 },
      ],
    })
    expect(addToPlaylist(db, '3000', ['101'], ctx)).toMatchObject({ added: 1, already: 0 })
    const byId = Object.fromEntries(rows('3000').map((r) => [r.ID, r]))
    expect(byId.hd).toMatchObject({ TrackNo: 3, usn: 1, updated_at: FIXTURE_STAMP })
    expect(byId.hx.TrackNo).toBe(3)
    expect(
      rows('3000')
        .filter((r) => r.ContentID === '101' && r.ID !== 'hd')
        .map((r) => r.TrackNo),
    ).toEqual([4])
  })
})

describe('removeFromPlaylist', () => {
  // The list shows each copy of a repeated track as its own row, so removing one row takes
  // that link alone and the other copy stays, as in rekordbox.
  it('removes only the row named when the playlist holds the track twice', () => {
    const before = contents('2000')
    const at = ids('2000').indexOf('f3')
    expect(removeFromPlaylist(db, '2000', ['f3'], ctx)).toBe(1)
    expect(contents('2000')).toEqual(before.filter((_, i) => i !== at))
    expect(ids('2000')).not.toContain('f3')
    expect(ids('2000')).toContain('f7')
  })

  // A separator is placed by hand; removing one break must leave the others.
  it('removes a separator by its own row only', () => {
    removeFromPlaylist(db, '2000', ['f2'], ctx)
    expect(ids('2000')).toEqual(['f1', 'f3', 'f4', 'f5', 'f6', 'f7'])
  })

  it('never touches the collection entries themselves', () => {
    const before = db.prepare('SELECT count(*) AS n FROM djmdContent').get()
    removeFromPlaylist(db, '2000', ['f1', 'f2'], ctx)
    expect(db.prepare('SELECT count(*) AS n FROM djmdContent').get()).toEqual(before)
  })

  it('refuses a row that is no longer there', () => {
    expect(() => removeFromPlaylist(db, '2000', ['gone'], ctx)).toThrow(EditRefused)
    expect(ids('2000')).toEqual(['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7'])
    expect(counter()).toBe(500)
  })
})

describe('moveInPlaylist', () => {
  it('moves rows before the row they were dropped on', () => {
    moveInPlaylist(db, '2000', ['f6'], 'f1', ctx)
    expect(ids('2000')).toEqual(['f6', 'f1', 'f2', 'f3', 'f4', 'f5', 'f7'])
    expect(trackNos('2000')).toEqual([1, 2, 3, 4, 5, 6, 7])
  })

  it('moves rows to the end when dropped after the last one', () => {
    moveInPlaylist(db, '2000', ['f1'], null, ctx)
    expect(ids('2000')).toEqual(['f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f1'])
  })

  // Separators move like rows, and two of them may end up side by side.
  it('moves a separator next to another one', () => {
    moveInPlaylist(db, '2000', ['f5'], 'f3', ctx)
    expect(ids('2000')).toEqual(['f1', 'f2', 'f5', 'f3', 'f4', 'f6', 'f7'])
  })

  // Rows Surco does not show (a missing file, the hidden duplicate) are still in the
  // playlist; a move must leave them where they were relative to each other.
  it('keeps the rows it was not asked to move in their order', () => {
    moveInPlaylist(db, '2000', ['f2', 'f6'], 'f1', ctx)
    expect(ids('2000')).toEqual(['f2', 'f6', 'f1', 'f3', 'f4', 'f5', 'f7'])
  })

  // Measured on the real collection: a reorder stamps every moved row with one change
  // number. Rows whose place did not change keep theirs.
  it('stamps the rows whose place changed with one change number', () => {
    moveInPlaylist(db, '2000', ['f6'], 'f4', ctx)
    const byId = Object.fromEntries(rows('2000').map((r) => [r.ID, r]))
    expect([byId.f6.usn, byId.f4.usn, byId.f5.usn]).toEqual([501, 501, 501])
    expect(byId.f6.updated_at).toBe(STAMP)
    expect(byId.f1).toMatchObject({ usn: 1, updated_at: FIXTURE_STAMP })
    expect(counter()).toBe(501)
  })

  it('writes nothing for a drop onto the row being moved', () => {
    moveInPlaylist(db, '2000', ['f3'], 'f3', ctx)
    expect(ids('2000')).toEqual(['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7'])
    expect(counter()).toBe(500)
  })

  it('refuses a target row that is gone', () => {
    const before = ids('2000')
    expect(() => moveInPlaylist(db, '2000', ['f1'], 'gone', ctx)).toThrow(EditRefused)
    expect(ids('2000')).toEqual(before)
    expect(counter()).toBe(500)
  })
})

describe('reorderPlaylist', () => {
  it('puts the named rows first in the order given and the rest after in the order they had', () => {
    reorderPlaylist(db, '2000', ['f6', 'f4'], ctx)
    expect(ids('2000')).toEqual(['f6', 'f4', 'f1', 'f2', 'f3', 'f5', 'f7'])
    expect(trackNos('2000')).toEqual([1, 2, 3, 4, 5, 6, 7])
  })

  // f3 and f7 are one track linked twice; a renumber that went by track would drop one.
  it('keeps both links of a track linked twice', () => {
    reorderPlaylist(db, '2000', ['f7', 'f1', 'f2', 'f3', 'f4', 'f5', 'f6'], ctx)
    expect(ids('2000')).toEqual(['f7', 'f1', 'f2', 'f3', 'f4', 'f5', 'f6'])
    expect(contents('2000').filter((c) => c === '102')).toHaveLength(2)
  })

  it('refuses a row that is gone and writes nothing', () => {
    const before = ids('2000')
    expect(() => reorderPlaylist(db, '2000', ['f2', 'gone'], ctx)).toThrow(EditRefused)
    expect(ids('2000')).toEqual(before)
    expect(counter()).toBe(500)
  })

  // A row named twice would be placed twice and its twin lost from the numbering.
  it('refuses a row named twice and writes nothing', () => {
    const before = ids('2000')
    expect(() => reorderPlaylist(db, '2000', ['f2', 'f2'], ctx)).toThrow(EditRefused)
    expect(ids('2000')).toEqual(before)
    expect(counter()).toBe(500)
  })

  it('writes nothing when the order is the one stored', () => {
    reorderPlaylist(db, '2000', ['f1', 'f2', 'f3'], ctx)
    expect(ids('2000')).toEqual(['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7'])
    expect(counter()).toBe(500)
  })
})

describe('reorderChangesOrder', () => {
  it('is false for the stored order, so rekordbox is not asked to close for nothing', () => {
    expect(reorderChangesOrder(db, '2000', ['f1', 'f2'])).toBe(false)
    expect(reorderChangesOrder(db, '2000', [])).toBe(false)
  })

  it('is true when a row would change place', () => {
    expect(reorderChangesOrder(db, '2000', ['f2', 'f1'])).toBe(true)
  })
})

describe('insertSeparator', () => {
  // Above a row that already has a separator over it, the new one goes right above the
  // row: two breaks side by side, both kept.
  it('puts the collection separator right above the row, even next to another', () => {
    insertSeparator(db, '2000', 'f6', ctx)
    expect(contents('2000')).toEqual(['101', '109', '102', '201', '109', '109', '104', '102'])
    expect(trackNos('2000')).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
  })

  // The user's collection has one separator linked 345 times; another blank file used once
  // is more likely a stray than the DJ's separator.
  it('uses the separator the collection links most', () => {
    insertSeparator(db, '3000', 'h1', ctx)
    expect(contents('3000')).toEqual(['109', '102', '110'])
  })

  // One gesture is one change, as rekordbox stamps a reorder: the new row and the rows it
  // renumbers share one change number, and the counter moves on once.
  it('spends one change number on the new row and the rows it renumbers', () => {
    const before = rows('2000')
    insertSeparator(db, '2000', 'f6', ctx)
    expect(counter()).toBe(501)
    const changed = rows('2000').filter(
      (r) => !before.some((b) => b.ID === r.ID && b.TrackNo === r.TrackNo),
    )
    expect(changed.length).toBeGreaterThan(1)
    expect(new Set(changed.map((r) => r.usn))).toEqual(new Set([501]))
  })

  it('refuses a row that is gone, writing nothing', () => {
    const before = ids('2000')
    expect(() => insertSeparator(db, '2000', 'gone', ctx)).toThrow(EditRefused)
    expect(ids('2000')).toEqual(before)
    expect(counter()).toBe(500)
  })

  it('refuses when the collection has no separator to copy', async () => {
    db.close()
    db = await openFixture({
      ...ORGANISE_FIXTURE,
      content: ORGANISE_FIXTURE.content.filter((c) => c.ID !== '109' && c.ID !== '110'),
      links: ORGANISE_FIXTURE.links.filter((l) => l.ContentID !== '109' && l.ContentID !== '110'),
    })
    expect(separatorContent(db)).toBeNull()
    expect(() => insertSeparator(db, '2000', 'f1', ctx)).toThrow(EditRefused)
  })
})

describe('editProblem', () => {
  // Checked before rekordbox is asked to close: an edit that cannot apply must not cost
  // the user a closed rekordbox.
  it('flags a row or a playlist that is gone', () => {
    expect(
      editProblem(db, { kind: 'move', playlistId: '2000', linkIds: ['gone'], beforeLinkId: null }),
    ).toBe('stale')
    expect(editProblem(db, { kind: 'remove', playlistId: '1000', linkIds: ['f1'] })).toBe('stale')
    expect(editProblem(db, { kind: 'create', parentId: '3000', name: 'x', folder: false })).toBe(
      'stale',
    )
  })

  // A nameless playlist is not something rekordbox can show; the renderer drops empty
  // names, but the boundary must not rely on that.
  it('flags a create without a name', () => {
    expect(editProblem(db, { kind: 'create', parentId: 'root', name: '   ', folder: false })).toBe(
      'stale',
    )
  })

  it('flags a reorder naming a row that is gone or naming one twice', () => {
    expect(editProblem(db, { kind: 'reorder', playlistId: '2000', linkIds: ['gone'] })).toBe(
      'stale',
    )
    expect(editProblem(db, { kind: 'reorder', playlistId: '2000', linkIds: ['f1', 'f1'] })).toBe(
      'stale',
    )
    expect(
      editProblem(db, { kind: 'reorder', playlistId: '2000', linkIds: ['f2', 'f1'] }),
    ).toBeNull()
  })

  it('passes an edit that can apply', () => {
    expect(
      editProblem(db, { kind: 'move', playlistId: '2000', linkIds: ['f6'], beforeLinkId: 'f1' }),
    ).toBeNull()
    expect(
      editProblem(db, { kind: 'create', parentId: 'root', name: 'x', folder: true }),
    ).toBeNull()
    expect(
      editProblem(db, { kind: 'insertSeparator', playlistId: '2000', beforeLinkId: 'f1' }),
    ).toBeNull()
  })

  // Without a separator to copy, asking rekordbox to close would cost the user for nothing.
  it('flags a separator insert when the collection has none to copy', async () => {
    db.close()
    db = await openFixture({
      ...ORGANISE_FIXTURE,
      content: ORGANISE_FIXTURE.content.filter((c) => c.ID !== '109' && c.ID !== '110'),
      links: ORGANISE_FIXTURE.links.filter((l) => l.ContentID !== '109' && l.ContentID !== '110'),
    })
    expect(
      editProblem(db, { kind: 'insertSeparator', playlistId: '2000', beforeLinkId: 'f1' }),
    ).toBe('no-separator')
  })
})

describe('createNode', () => {
  function node(id: string) {
    return db.prepare('SELECT * FROM djmdPlaylist WHERE ID = ?').get(id) as Record<string, unknown>
  }

  // rekordbox lists siblings by Seq; a new playlist goes last, after every live sibling,
  // the −128 rows included (rekordbox numbers "Acapellas" with the rest at the root).
  it('creates a playlist at the end of the root', () => {
    expect(
      createNode(db, 'root', '  Bolo  ', false, { now: NOW, newPlaylistId: () => '777' }),
    ).toEqual({ id: '777', attribute: 0 })
    expect(node('777')).toMatchObject({
      Seq: 4,
      Name: 'Bolo',
      Attribute: 0,
      ParentID: 'root',
      SmartList: null,
      rb_local_usn: 501,
      rb_local_deleted: 0,
      rb_local_synced: 0,
      created_at: STAMP,
      updated_at: STAMP,
    })
    expect(node('777').UUID).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('creates a folder at the end of a folder', () => {
    createNode(db, '1000', 'BASES', true, { now: NOW, newPlaylistId: () => '778' })
    expect(node('778')).toMatchObject({ Seq: 2, Attribute: 1, ParentID: '1000' })
  })

  it('refuses a parent that is a playlist, not a folder', () => {
    expect(() => createNode(db, '3000', 'x', false, { now: NOW })).toThrow(EditRefused)
  })

  // A sibling rekordbox deleted no longer shows, so it must not push the new row's Seq.
  it('numbers after live siblings only, not a deleted one', async () => {
    db.close()
    db = await openFixture({
      ...ORGANISE_FIXTURE,
      playlists: [
        ...ORGANISE_FIXTURE.playlists,
        { ID: '5000', Name: 'Gone', Attribute: 0, ParentID: 'root', Seq: 9, deleted: true },
      ],
    })
    createNode(db, 'root', 'x', false, { now: NOW, newPlaylistId: () => '780' })
    expect(node('780')).toMatchObject({ Seq: 4 })
  })

  it('refuses a parent that is deleted, unknown or a smart list', async () => {
    db.close()
    db = await openFixture({
      ...ORGANISE_FIXTURE,
      playlists: [
        ...ORGANISE_FIXTURE.playlists,
        { ID: '5000', Name: 'Gone', Attribute: 1, ParentID: 'root', Seq: 9, deleted: true },
        { ID: '6000', Name: 'Smart', Attribute: 4, ParentID: 'root', Seq: 10 },
      ],
    })
    for (const parent of ['5000', 'nope', '6000']) {
      expect(() => createNode(db, parent, 'x', false, { now: NOW })).toThrow(EditRefused)
    }
  })

  it('draws another ID when the table already uses one', () => {
    const draws = ['2000', '779']
    expect(
      createNode(db, 'root', 'x', false, { now: NOW, newPlaylistId: () => draws.shift() ?? '0' })
        .id,
    ).toBe('779')
  })

  // pyrekordbox keeps generated playlist IDs within 28 bits and away from rekordbox's own
  // reserved low numbers (the CUE Analysis Playlist is 200000, the trial row 100000).
  it('draws IDs the way pyrekordbox does', () => {
    for (let i = 0; i < 200; i++) {
      const id = Number(randomPlaylistId())
      expect(id).toBeGreaterThanOrEqual(100)
      expect(id).toBeLessThan(2 ** 28)
    }
  })
})

const NESTED: PlaylistFixture = {
  ...ORGANISE_FIXTURE,
  playlists: [
    ...ORGANISE_FIXTURE.playlists,
    { ID: '1100', Name: 'SUB', Attribute: 1, ParentID: '1000', Seq: 2 },
    { ID: '1110', Name: 'Deep', Attribute: 0, ParentID: '1100', Seq: 1 },
  ],
  links: [
    ...ORGANISE_FIXTURE.links,
    { ID: 'd1', PlaylistID: '1110', ContentID: '101', TrackNo: 1 },
  ],
}

const live = (id: string) =>
  db
    .prepare('SELECT ID, Name, Seq, rb_local_usn AS usn, updated_at FROM djmdPlaylist WHERE ID = ?')
    .get(id) as
    | { ID: string; Name: string; Seq: number; usn: number; updated_at: string }
    | undefined

const WITH_SMART: PlaylistFixture = {
  ...ORGANISE_FIXTURE,
  playlists: [
    ...ORGANISE_FIXTURE.playlists,
    { ID: '6000', Name: 'Smart', Attribute: 4, ParentID: 'root', Seq: 4 },
    { ID: '7000', Name: 'After', Attribute: 0, ParentID: 'root', Seq: 5 },
  ],
}

describe('renameNode', () => {
  it('renames the row and stamps it as a change of its own', () => {
    renameNode(db, '3000', '  House 2026 ', ctx)
    expect(live('3000')).toMatchObject({ Name: 'House 2026', usn: 501, updated_at: STAMP })
  })

  it('renames a folder too', () => {
    renameNode(db, '1000', 'COMBOS VIEJOS', ctx)
    expect(live('1000')?.Name).toBe('COMBOS VIEJOS')
  })

  it('renames a smart playlist, since only its rules are off limits', async () => {
    db.close()
    db = await openFixture(WITH_SMART)
    renameNode(db, '6000', 'Electronic 2026', ctx)
    expect(live('6000')).toMatchObject({ Name: 'Electronic 2026', updated_at: STAMP })
  })

  it('refuses a node that is gone or a blank name', () => {
    expect(() => renameNode(db, '9999', 'X', ctx)).toThrow(EditRefused)
    expect(() => renameNode(db, '3000', '  ', ctx)).toThrow(EditRefused)
  })
})

describe('deleteNode', () => {
  it('takes a folder, its nested folders and playlists and all their links, which the menu that deletes it never shows', async () => {
    db.close()
    db = await openFixture(NESTED)
    expect(nodeSubtree(db, '1000').sort()).toEqual(['1000', '1100', '1110', '2000'])
    expect(deleteNode(db, '1000', ctx)).toEqual(['1000', '2000', '1100', '1110'])
    for (const id of ['1000', '1100', '1110', '2000']) expect(live(id)).toBeUndefined()
    expect(rows('2000')).toEqual([])
    expect(rows('1110')).toEqual([])
    expect(contents('3000')).toEqual(['102', '110'])
  })

  it('never deletes a collection entry, the one promise the confirmation makes', async () => {
    db.close()
    db = await openFixture(NESTED)
    const before = db.prepare('SELECT count(*) AS n FROM djmdContent').get()
    deleteNode(db, '1000', ctx)
    expect(db.prepare('SELECT count(*) AS n FROM djmdContent').get()).toEqual(before)
  })

  it('closes the gap among the siblings that followed, as rekordbox keeps Seq 1..n per parent', () => {
    deleteNode(db, '1000', ctx)
    expect(live('3000')).toMatchObject({ Seq: 1, updated_at: STAMP })
    expect(live('4000')?.Seq).toBe(2)
  })

  it('deletes a smart playlist and closes its gap, so a DJ whose rekordbox is all smart playlists can tidy it from Surco', async () => {
    db.close()
    db = await openFixture(WITH_SMART)
    expect(deleteNode(db, '6000', ctx)).toEqual(['6000'])
    expect(live('6000')).toBeUndefined()
    expect(live('7000')?.Seq).toBe(4)
  })

  it('refuses a node that is gone', () => {
    expect(() => deleteNode(db, '9999', ctx)).toThrow(EditRefused)
  })
})

describe('trackPlaylists', () => {
  it('lists the playlists that link the entry once each, normal playlists only, as the field starts', () => {
    expect(trackPlaylists(db, '102').sort()).toEqual(['2000', '3000'])
    expect(trackPlaylists(db, '103')).toEqual([])
  })

  it('leaves out folders, smart lists and soft-deleted playlists or links, since the queue removes the track from what it lists', async () => {
    db.close()
    db = await openFixture({
      content: [{ ID: '500', FolderPath: '/m/a.wav', FileType: 11, Title: 'A', Length: 200 }],
      keys: [],
      playlists: [
        { ID: '10', Name: 'Live', Attribute: 0, ParentID: 'root', Seq: 1 },
        { ID: '11', Name: 'Gone', Attribute: 0, ParentID: 'root', Seq: 2, deleted: true },
        { ID: '12', Name: 'Unlinked', Attribute: 0, ParentID: 'root', Seq: 3 },
        { ID: '13', Name: 'Folder', Attribute: 1, ParentID: 'root', Seq: 4 },
        { ID: '14', Name: 'Smart', Attribute: 4, ParentID: 'root', Seq: 5 },
        { ID: '15', Name: 'Null flag', Attribute: 0, ParentID: 'root', Seq: 6 },
      ],
      links: [
        { PlaylistID: '10', ContentID: '500', TrackNo: 1 },
        { PlaylistID: '11', ContentID: '500', TrackNo: 1 },
        { PlaylistID: '12', ContentID: '500', TrackNo: 1, deleted: true },
        { PlaylistID: '13', ContentID: '500', TrackNo: 1 },
        { PlaylistID: '14', ContentID: '500', TrackNo: 1 },
        { PlaylistID: '15', ContentID: '500', TrackNo: 1, deleted: null },
      ],
    })
    expect(trackPlaylists(db, '500').sort()).toEqual(['10', '15'])
  })
})

describe('a playlist marked for Cloud Library Sync', () => {
  // rekordbox stores -128 instead of 0 on a playlist the user syncs to the cloud (the user's
  // Acapellas, 02/12) and treats it as any other: the track field must show it ticked and
  // tick or untick it like the rest.
  const CLOUD: PlaylistFixture = {
    content: [{ ID: '500', FolderPath: '/m/a.wav', FileType: 11, Title: 'A', Length: 200 }],
    keys: [],
    playlists: [{ ID: '20', Name: 'Acapellas', Attribute: -128, ParentID: 'root', Seq: 1 }],
    links: [{ PlaylistID: '20', ContentID: '500', TrackNo: 1 }],
  }

  it('counts among the playlists that hold the track', async () => {
    db.close()
    db = await openFixture(CLOUD)
    expect(trackPlaylists(db, '500')).toEqual(['20'])
  })

  it('takes added and removed tracks like a plain playlist', async () => {
    db.close()
    db = await openFixture({
      ...CLOUD,
      content: [
        ...CLOUD.content,
        { ID: '501', FolderPath: '/m/b.wav', FileType: 11, Title: 'B', Length: 200 },
      ],
    })
    expect(editProblem(db, { kind: 'remove', playlistId: '20', linkIds: [] })).toBeNull()
    expect(addToPlaylist(db, '20', ['501'], ctx)).toMatchObject({ added: 1, already: 0 })
    expect(removeTrackFromPlaylist(db, '20', '500', ctx)).toBe(1)
    expect(contents('20')).toEqual(['501'])
  })
})

describe('removeTrackFromPlaylist', () => {
  it('removes every link of the entry and renumbers the rest', () => {
    expect(removeTrackFromPlaylist(db, '2000', '102', ctx)).toBe(2)
    expect(contents('2000')).toEqual(['101', '109', '201', '109', '104'])
    expect(trackNos('2000')).toEqual([1, 2, 3, 4, 5])
  })

  it('removes nothing when the playlist does not hold the entry', () => {
    expect(removeTrackFromPlaylist(db, '3000', '101', ctx)).toBe(0)
    expect(contents('3000')).toEqual(['102', '110'])
  })
})

describe('editProblem for rename and delete', () => {
  it('flags a node that is gone and a blank name', () => {
    expect(editProblem(db, { kind: 'rename', playlistId: '9999', name: 'X' })).toBe('stale')
    expect(editProblem(db, { kind: 'rename', playlistId: '3000', name: ' ' })).toBe('stale')
    expect(editProblem(db, { kind: 'delete', playlistId: '9999' })).toBe('stale')
  })

  it('flags a node move whose parent is inside the node or whose target is not there, before rekordbox is closed', () => {
    expect(
      editProblem(db, { kind: 'moveNode', playlistId: '1000', parentId: '2000', beforeId: null }),
    ).toBe('stale')
    expect(
      editProblem(db, { kind: 'moveNode', playlistId: '3000', parentId: '1000', beforeId: '9999' }),
    ).toBe('stale')
    expect(
      editProblem(db, { kind: 'moveNode', playlistId: '3000', parentId: '1000', beforeId: '2000' }),
    ).toBeNull()
    expect(
      editProblem(db, { kind: 'moveNode', playlistId: '3000', parentId: 'root', beforeId: null }),
    ).toBeNull()
  })

  it('passes a smart playlist renamed or deleted, and still flags tracks added to it', async () => {
    db.close()
    db = await openFixture(WITH_SMART)
    expect(editProblem(db, { kind: 'rename', playlistId: '6000', name: 'X' })).toBeNull()
    expect(editProblem(db, { kind: 'delete', playlistId: '6000' })).toBeNull()
    expect(editProblem(db, { kind: 'remove', playlistId: '6000', linkIds: [] })).toBe('stale')
  })

  it('passes a folder and a playlist', () => {
    expect(editProblem(db, { kind: 'rename', playlistId: '1000', name: 'X' })).toBeNull()
    expect(editProblem(db, { kind: 'delete', playlistId: '3000' })).toBeNull()
  })
})

describe('moveNode', () => {
  beforeEach(async () => {
    db.close()
    db = await openFixture(NESTED)
  })

  it('moves a playlist into a folder before the sibling it was dropped on, renumbering both parents', () => {
    moveNode(db, '3000', '1000', '2000', ctx)
    expect(live('3000')).toMatchObject({ Seq: 1, usn: 501, updated_at: STAMP })
    expect(db.prepare('SELECT ParentID FROM djmdPlaylist WHERE ID = ?').get('3000')).toEqual({
      ParentID: '1000',
    })
    expect(live('2000')?.Seq).toBe(2)
    expect(live('1100')?.Seq).toBe(3)
    expect(live('4000')?.Seq).toBe(2)
  })

  it('moves a folder to the end of the root with everything inside it, closing the gap it left', () => {
    moveNode(db, '1000', 'root', null, ctx)
    expect(live('1000')?.Seq).toBe(3)
    expect(live('3000')?.Seq).toBe(1)
    expect(live('4000')?.Seq).toBe(2)
    expect(nodeSubtree(db, '1000').sort()).toEqual(['1000', '1100', '1110', '2000'])
  })

  it('reorders among the same siblings without touching other parents', () => {
    moveNode(db, '1100', '1000', '2000', ctx)
    expect(live('1100')?.Seq).toBe(1)
    expect(live('2000')?.Seq).toBe(2)
    expect(live('3000')?.Seq).toBe(2)
  })

  it('refuses a parent inside the moved folder, a playlist as parent, a target that is not a child of the parent, and a node that is gone', () => {
    expect(() => moveNode(db, '1000', '1100', null, ctx)).toThrow(EditRefused)
    expect(() => moveNode(db, '1000', '1000', null, ctx)).toThrow(EditRefused)
    expect(() => moveNode(db, '3000', '2000', null, ctx)).toThrow(EditRefused)
    expect(() => moveNode(db, '2000', '1000', '3000', ctx)).toThrow(EditRefused)
    expect(() => moveNode(db, '9999', 'root', null, ctx)).toThrow(EditRefused)
  })
})

describe('ids recorded by a queued op', () => {
  it('returns a node already there with the same name, parent and kind without inserting a second', () => {
    createNode(db, 'root', 'Bolo', false, ctx, '777')
    expect(createNode(db, 'root', ' Bolo ', false, ctx, '777')).toEqual({ id: '777', attribute: 0 })
    expect(db.prepare('SELECT count(*) AS n FROM djmdPlaylist WHERE ID = ?').get('777')).toEqual({
      n: 1,
    })
  })

  // A database whose ParentID holds integers reads them back as numbers. The node is still the
  // one the op made, or a flush after a crash would refuse it as taken.
  it('returns a node already there under a folder whose id the database keeps as an integer', () => {
    db.exec(`
      CREATE TABLE p (ID VARCHAR(255) PRIMARY KEY, Seq INTEGER, Name VARCHAR(255),
        ImagePath VARCHAR(255), Attribute INTEGER, ParentID INTEGER, SmartList TEXT,
        UUID VARCHAR(255), rb_data_status INTEGER DEFAULT 0, rb_local_data_status INTEGER DEFAULT 0,
        rb_local_deleted TINYINT(1) DEFAULT 0, rb_local_synced TINYINT(1) DEFAULT 0, usn BIGINT,
        rb_local_usn BIGINT, created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL);
      INSERT INTO p SELECT * FROM djmdPlaylist;
      DROP TABLE djmdPlaylist;
      ALTER TABLE p RENAME TO djmdPlaylist;
    `)
    createNode(db, '1000', 'Bolo', false, ctx, '777')
    expect(
      db.prepare('SELECT typeof(ParentID) AS kind FROM djmdPlaylist WHERE ID = ?').get('777'),
    ).toEqual({ kind: 'integer' })
    expect(createNode(db, '1000', 'Bolo', false, ctx, '777')).toEqual({ id: '777', attribute: 0 })
  })

  it('refuses an id held by a node of another name, parent or kind, since it is not what the op made', () => {
    createNode(db, 'root', 'Bolo', false, ctx, '777')
    expect(() => createNode(db, 'root', 'Otro', false, ctx, '777')).toThrow(EditRefused)
    expect(() => createNode(db, 'root', 'Bolo', true, ctx, '777')).toThrow(EditRefused)
    expect(() => createNode(db, '1000', 'Bolo', false, ctx, '777')).toThrow(EditRefused)
  })

  it('takes a row recorded for this playlist as already added, and refuses one held by another playlist', () => {
    addToPlaylist(db, '3000', ['101'], ctx, undefined, ['u0'])
    expect(
      db.prepare('SELECT ContentID, PlaylistID FROM djmdSongPlaylist WHERE ID = ?').get('u0'),
    ).toEqual({ ContentID: '101', PlaylistID: '3000' })
    expect(addToPlaylist(db, '3000', ['101'], ctx, undefined, ['u0'])).toMatchObject({
      added: 0,
      already: 1,
    })
    expect(() => addToPlaylist(db, '3000', ['103'], ctx, undefined, ['f1'])).toThrow(EditRefused)
  })

  it('puts a separator under the recorded id only once', () => {
    const sep = separatorContent(db) as string
    insertSeparator(db, '3000', 'h2', ctx, sep, 'sep1')
    insertSeparator(db, '3000', 'h2', ctx, sep, 'sep1')
    expect(
      db.prepare('SELECT count(*) AS n FROM djmdSongPlaylist WHERE ID = ?').get('sep1'),
    ).toEqual({ n: 1 })
  })
})
