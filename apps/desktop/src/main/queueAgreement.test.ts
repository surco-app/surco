import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { emptyMetadata } from '../shared/metadata'
import type {
  PlaylistTrackRef,
  RekordboxPlaylistEdit,
  RekordboxPlaylistTarget,
  SourceNode,
} from '../shared/types'
import { membershipAfter, type ReplayRow, replayQueue, waitingEntry } from './queueReplay'
import { loadReplayInput } from './queueView'
import type { ContentFacts } from './rekordboxContentAdd'
import { openRekordboxDb, rekordboxRawKey } from './rekordboxDb'
import { playlistXmlPath } from './rekordboxMasterXml'
import { rekordboxMetaFrom } from './rekordboxMetadata'
import { links } from './rekordboxPlaylistEdit'
import { IS_PLAYLIST, readRekordboxTree } from './rekordboxPlaylists'
import {
  ORGANISE_FIXTURE,
  type PlaylistFixture,
  TWIN_PATHS,
  writeRekordboxPlaylistFixture,
} from './rekordboxPlaylistsFixture'
import { applyRekordboxBatch } from './rekordboxPlaylistWrite'
import type { EditMade, EditOp, OpOutcome, QueueOp, TrackOp } from './rekordboxQueueOps'

// «Shown equals written»: the replay of a queue over the library as read must be the library
// the writer leaves, op for op, for every sequence the corpus and the seeds can build.

vi.mock('./rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))

const NOW = new Date('2026-10-15T18:00:00.000Z')
const NIGHT: PlaylistTrackRef = { paths: ['/Volumes/NoSuchNAS/Music/Night Train.aiff'] }
const PLAY: PlaylistTrackRef = { paths: ['/Volumes/NoSuchNAS/Music/Play This Song.wav'] }
const GOWAN: PlaylistTrackRef = { paths: ['/Volumes/NoSuchNAS/Music/Gowan.wav'] }
const VACATION: PlaylistTrackRef = { paths: ['/Volumes/NoSuchNAS/Music/Vacation.wav'] }
const EKKAH: PlaylistTrackRef = { paths: ['/Volumes/NoSuchNAS/Music/Ekkah.wav'] }
const MISSING: PlaylistTrackRef = { paths: ['/Volumes/NoSuchNAS/Music/Nowhere.wav'] }
const SEP: PlaylistTrackRef = { paths: [], separator: true }
const STALE = 1
const SMART_LIST = `<NODE Id="4000" LogicalOperator="1" AutomaticUpdate="0"><CONDITION PropertyName="genre" Operator="1" ValueUnit="" ValueLeft="Makina" ValueRight=""/></NODE>`

let dir: string
const templates = new Map<PlaylistFixture, string>()
const file = (name: string): string => join(dir, 'files', `${name}.wav`)
const ref = (name: string): PlaylistTrackRef => ({ paths: [file(name)] })

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'surco-agree-'))
  mkdirSync(join(dir, 'files'))
  for (const name of ['One', 'Two', 'Sep', ' ']) writeFileSync(file(name), 'audio')
})

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

function facts(path: string): ContentFacts {
  return {
    path,
    fileType: 11,
    fileSize: 100,
    inode: '12345',
    createdMs: NOW.getTime(),
    durationSec: 300,
    sampleRate: 44100,
    bitDepth: 16,
    bitRateKbps: 1411,
    meta: rekordboxMetaFrom({ ...emptyMetadata(), title: 'Bam Bam', artist: 'Sister Nancy' }),
  }
}

// Surco's separator is a second of silence, a separator by what it is (IS_SEPARATOR).
const blank = (path: string): ContentFacts => ({ ...facts(path), durationSec: 1 })

function collection(fixture: PlaylistFixture): string {
  let template = templates.get(fixture)
  if (!template) {
    template = join(dir, `template-${templates.size}`, 'master.db')
    mkdirSync(dirname(template))
    writeRekordboxPlaylistFixture(template, { ...fixture, xml: true })
    templates.set(fixture, template)
  }
  const path = join(mkdtempSync(join(dir, 'c-')), 'master.db')
  copyFileSync(template, path)
  copyFileSync(playlistXmlPath(template), playlistXmlPath(path))
  return path
}

type Db = NonNullable<ReturnType<typeof openRekordboxDb>>
type Row = [linkId: string, entry: string, live: boolean]

// The library as both sides can be compared: the tree, the rows of every playlist, the
// playlists of every entry. An entry the batch inserted is named as the replay names it.
interface Library {
  tree: SourceNode[]
  rows: Record<string, Row[]>
  membership: Record<string, string[]>
  content: Map<string, string>
}

function libraryOn(db: Db, before?: Library): Library {
  const content = new Map(
    (
      db.prepare('SELECT ID, FolderPath FROM djmdContent').all() as {
        ID: string
        FolderPath: string
      }[]
    ).map((c) => [String(c.ID), c.FolderPath]),
  )
  const name = (id: string): string =>
    before && !before.content.has(id) ? waitingEntry(content.get(id) ?? id) : id
  const rows: Record<string, Row[]> = {}
  const ids = db
    .prepare('SELECT ID FROM djmdPlaylist WHERE coalesce(rb_local_deleted, 0) = 0')
    .all() as { ID: string }[]
  for (const { ID } of ids)
    rows[String(ID)] = links(db, String(ID)).map((l) => [
      String(l.ID),
      name(String(l.ContentID)),
      l.live === 1,
    ])
  const membership: Record<string, string[]> = {}
  const held = db
    .prepare(
      `SELECT DISTINCT s.ContentID, p.ID FROM djmdSongPlaylist s JOIN djmdPlaylist p ON p.ID = s.PlaylistID
        WHERE coalesce(s.rb_local_deleted, 0) = 0 AND coalesce(p.rb_local_deleted, 0) = 0 AND ${IS_PLAYLIST}`,
    )
    .all() as { ContentID: string; ID: string }[]
  for (const h of held) {
    const entry = name(String(h.ContentID))
    membership[entry] = [...(membership[entry] ?? []), String(h.ID)]
  }
  return { tree: readRekordboxTree(db), rows, membership, content }
}

async function opened<T>(path: string, read: (db: Db) => T): Promise<T> {
  const db = openRekordboxDb(path, { readonly: true, key: await rekordboxRawKey(path) })
  if (!db) throw new Error('did not open')
  try {
    return read(db)
  } finally {
    db.close()
  }
}

const withoutWaiting = (nodes: readonly SourceNode[]): SourceNode[] =>
  nodes.map(({ waiting: _, ...node }) =>
    node.children ? { ...node, children: withoutWaiting(node.children) } : node,
  )

const rowsOf = (rows: readonly ReplayRow[]): Row[] => rows.map((r) => [r.linkId, r.entry, r.live])

const decided = (o: { applied: boolean; reason?: string; notices: unknown[] } | undefined) =>
  o && { applied: o.applied, reason: o.reason, notices: o.notices }

const playlistOps = (ops: readonly QueueOp[]) =>
  ops.filter((op) => op.kind === 'edit' || op.kind === 'track')

async function agreement(ops: QueueOp[], fixture: PlaylistFixture): Promise<void> {
  const path = collection(fixture)
  try {
    const { input, base } = await opened(path, (db) => ({
      input: loadReplayInput(db, path, ops, TWIN_PATHS),
      base: libraryOn(db),
    }))
    const shown = replayQueue(input, ops)
    const result = await applyRekordboxBatch(path, ops, {
      ensureClosed: async () => true,
      sessionBackup: async () => {},
      now: () => NOW,
      ...TWIN_PATHS,
    })
    if (!result.ok) throw new Error(result.reason)
    const written = await opened(path, (db) => libraryOn(db, base))
    const byId = new Map(result.outcomes.map((o: OpOutcome) => [o.id, o]))
    expect(playlistOps(ops).map((op) => [op.id, decided(byId.get(op.id))])).toEqual(
      playlistOps(ops).map((op) => [op.id, decided(shown.outcomes.get(op.id))]),
    )
    expect(withoutWaiting(shown.tree)).toEqual(written.tree)
    for (const [id, rows] of shown.rows)
      expect([id, rowsOf(rows)]).toEqual([id, written.rows[id] ?? []])
    for (const id of shown.gone) expect(written.rows[id]).toBeUndefined()
    for (const [id, rows] of Object.entries(written.rows))
      if (!shown.rows.has(id)) expect([id, rows]).toEqual([id, base.rows[id]])
    const entries = new Set([...Object.keys(base.membership), ...Object.keys(written.membership)])
    for (const entry of entries)
      expect([entry, membershipAfter(entry, base.membership[entry] ?? [], shown).sort()]).toEqual([
        entry,
        (written.membership[entry] ?? []).sort(),
      ])
  } finally {
    rmSync(dirname(path), { recursive: true, force: true })
  }
}

function agree(name: string, ops: () => QueueOp[], fixture = ORGANISE_FIXTURE): void {
  it(name, () => agreement(ops(), fixture))
}

const edit = (
  id: string,
  e: RekordboxPlaylistEdit,
  made?: EditMade,
  over: Partial<EditOp> = {},
): EditOp => ({ id, kind: 'edit', edit: e, stamps: {}, ...(made && { made }), ...over })

const add = (
  id: string,
  playlistId: string,
  tracks: PlaylistTrackRef[],
  over: Partial<EditOp> = {},
) =>
  edit(
    id,
    { kind: 'add', playlistId, tracks },
    { linkIds: tracks.map((_, k) => `${id}-${k}`) },
    over,
  )

const create = (
  id: string,
  playlistId: string,
  name: string,
  over: { parentId?: string; folder?: boolean; tracks?: PlaylistTrackRef[] } & Partial<EditOp> = {},
): EditOp => {
  const { parentId = 'root', folder = false, tracks, ...rest } = over
  return edit(
    id,
    { kind: 'create', parentId, name, folder, ...(tracks && { tracks }) },
    { playlistId, linkIds: (tracks ?? []).map((_, k) => `${id}-${k}`) },
    rest,
  )
}

let reserved = 8000

const track = (id: string, path: string, over: Partial<TrackOp> = {}): TrackOp => {
  const wanted = over.wanted ?? []
  return {
    id,
    kind: 'track',
    path,
    label: id,
    facts: null,
    known: [],
    stamps: {},
    ...over,
    wanted,
    made: over.made ?? {
      playlistIds: wanted.map((t) => (t.id ? null : String(reserved++))),
      linkIds: wanted.map((_, k) => `${id}-${k}`),
    },
  }
}

const target = (id: string, name: string): RekordboxPlaylistTarget => ({ id, name })
const HOUSE = target('3000', 'House')
const FACTORY = target('2000', 'Factory')

const SEPARATORLESS: PlaylistFixture = {
  ...ORGANISE_FIXTURE,
  content: ORGANISE_FIXTURE.content.filter((c) => c.ID !== '109' && c.ID !== '110'),
  links: ORGANISE_FIXTURE.links.filter((l) => l.ContentID !== '109' && l.ContentID !== '110'),
}

const DEAD_ENTRY: PlaylistFixture = {
  ...ORGANISE_FIXTURE,
  content: ORGANISE_FIXTURE.content.map((c) => (c.ID === '103' ? { ...c, deleted: true } : c)),
  links: [
    ...ORGANISE_FIXTURE.links,
    { ID: 'h3', PlaylistID: '3000', ContentID: '103', TrackNo: 3 },
    { ID: 'h4', PlaylistID: '3000', ContentID: '999', TrackNo: 4 },
    { ID: 'h5', PlaylistID: '3000', ContentID: '101', TrackNo: 5 },
  ],
}

const WITH_BOLO: PlaylistFixture = {
  ...ORGANISE_FIXTURE,
  playlists: [
    ...ORGANISE_FIXTURE.playlists,
    { ID: '777', Name: 'Bolo', Attribute: 0, ParentID: 'root', Seq: 4 },
  ],
}

const SMART_BOLO: PlaylistFixture = {
  ...ORGANISE_FIXTURE,
  playlists: [
    { ID: '5000', Name: 'Bolo', Attribute: 4, ParentID: 'root', Seq: 0, SmartList: SMART_LIST },
    ...ORGANISE_FIXTURE.playlists,
  ],
}

const HIDDEN: PlaylistFixture = {
  ...ORGANISE_FIXTURE,
  playlists: [
    { ID: '1000', Name: 'COMBOS', Attribute: 1, ParentID: 'root', Seq: 1 },
    { ID: '2000', Name: 'Factory', Attribute: 0, ParentID: '1000', Seq: 1 },
    { ID: '6100', Name: 'Broken', Attribute: 4, ParentID: 'root', Seq: 2, SmartList: 'garbage' },
    { ID: '3000', Name: 'House', Attribute: 0, ParentID: 'root', Seq: 3 },
    {
      ID: '4000',
      Name: 'Trial playlist - Cloud Library Sync',
      Attribute: -128,
      ParentID: 'root',
      Seq: 4,
    },
    { ID: '6000', Name: 'Old', Attribute: 0, ParentID: 'root', Seq: 5, deleted: true },
  ],
}

const SURCO_SEPARATOR = '/Users/dj/Music/Surco/separator.mp3'
const SURCO_SEPARATOR_THERE: PlaylistFixture = {
  ...SEPARATORLESS,
  content: [
    ...SEPARATORLESS.content,
    { ID: '120', FolderPath: SURCO_SEPARATOR, FileType: 1, Title: '', Length: 1 },
  ],
}

const SURCO_SEPARATOR_TITLED: PlaylistFixture = {
  ...SEPARATORLESS,
  content: [
    ...SEPARATORLESS.content,
    { ID: '121', FolderPath: SURCO_SEPARATOR, FileType: 1, Title: 'Break', Length: 1 },
  ],
}

const BLIP: PlaylistTrackRef = { paths: ['/Volumes/NoSuchNAS/Music/blip.mp3'] }
const BLANK_UNLINKED: PlaylistFixture = {
  ...ORGANISE_FIXTURE,
  content: [
    ...ORGANISE_FIXTURE.content,
    { ID: '130', FolderPath: BLIP.paths[0], FileType: 1, Title: ' ', Length: 1 },
  ],
}

describe('the replay of the rekordbox queue agrees with the writer: rulings', () => {
  agree('an add queued before a create that is refused at planning is not bound by its id', () => [
    add('a1', '3000', [NIGHT]),
    create('c1', '3000', 'Bolo', { stamps: { '3000': STALE } }),
  ])
  agree('an add queued after a create refused at planning is refused', () => [
    create('c1', '3000', 'Bolo', { stamps: { '3000': STALE } }),
    add('a1', '3000', [NIGHT]),
  ])
  agree('an edit with a problem and a stale stamp', () => [
    edit('r1', { kind: 'remove', playlistId: '3000', linkIds: ['nope'] }, undefined, {
      stamps: { '3000': STALE },
    }),
  ])
  agree('a rename to a blank name with a stale stamp', () => [
    edit('n1', { kind: 'rename', playlistId: '3000', name: ' ' }, undefined, {
      stamps: { '3000': STALE },
    }),
  ])
  agree(
    'a separator with nothing to copy and a stale stamp',
    () => [
      edit(
        's1',
        { kind: 'insertSeparator', playlistId: '3000', beforeLinkId: 'h1' },
        { linkIds: ['s1-0'] },
        { stamps: { '3000': STALE } },
      ),
    ],
    SEPARATORLESS,
  )
  agree('a track op that changes nothing for a file an earlier track op added', () => [
    track('t1', file('One'), { facts: facts(file('One')), wanted: [FACTORY] }),
    track('t2', file('One'), { facts: facts(file('One')), wanted: [HOUSE], known: ['3000'] }),
  ])
})

describe('the replay of the rekordbox queue agrees with the writer: each edit alone', () => {
  agree('an add', () => [add('a1', '3000', [NIGHT, PLAY, GOWAN, MISSING, EKKAH])])
  agree('an add before a row', () => [
    edit(
      'a1',
      { kind: 'add', playlistId: '3000', tracks: [NIGHT, PLAY, GOWAN], beforeLinkId: 'h1' },
      { linkIds: ['a1-0', 'a1-1', 'a1-2'] },
    ),
  ])
  agree('an add before a row that is gone', () => [
    edit(
      'a1',
      { kind: 'add', playlistId: '3000', tracks: [NIGHT], beforeLinkId: 'nope' },
      { linkIds: ['a1-0'] },
    ),
  ])
  agree('an add before a row an earlier add made', () => [
    add('a1', '3000', [NIGHT]),
    edit(
      'a2',
      { kind: 'add', playlistId: '3000', tracks: [GOWAN], beforeLinkId: 'a1-0' },
      { linkIds: ['a2-0'] },
    ),
  ])
  agree('an add that brings nothing new', () => [add('a1', '3000', [PLAY])])
  agree('a move', () => [
    edit('m1', { kind: 'move', playlistId: '2000', linkIds: ['f6'], beforeLinkId: 'f1' }),
  ])
  agree('a move onto its own place', () => [
    edit('m1', { kind: 'move', playlistId: '2000', linkIds: ['f2'], beforeLinkId: 'f3' }),
  ])
  agree('a move to the end', () => [
    edit('m1', { kind: 'move', playlistId: '2000', linkIds: ['f1', 'f4'], beforeLinkId: null }),
  ])
  agree('a reorder', () => [
    edit('o1', { kind: 'reorder', playlistId: '2000', linkIds: ['f4', 'f1', 'f6'] }),
  ])
  agree('a reorder naming a row twice', () => [
    edit('o1', { kind: 'reorder', playlistId: '2000', linkIds: ['f4', 'f4'] }),
  ])
  agree('a remove', () => [edit('r1', { kind: 'remove', playlistId: '3000', linkIds: ['h1'] })])
  agree('a remove of a separator row', () => [
    edit('r1', { kind: 'remove', playlistId: '2000', linkIds: ['f2'] }),
  ])
  agree('a separator', () => [
    edit(
      's1',
      { kind: 'insertSeparator', playlistId: '3000', beforeLinkId: 'h1' },
      { linkIds: ['s1-0'] },
    ),
  ])
  agree('a playlist made empty', () => [create('c1', '700', 'Bolo')])
  agree('a playlist made with its tracks', () => [
    create('c1', '700', ' Bolo ', { tracks: [NIGHT, MISSING, GOWAN, NIGHT] }),
  ])
  agree('a folder made inside a folder', () => [
    create('c1', '700', 'Sub', { parentId: '1000', folder: true }),
  ])
  agree('a create under a playlist', () => [create('c1', '700', 'Sub', { parentId: '3000' })])
  agree('a create with a blank name', () => [create('c1', '700', '  ')])
  agree('a rename', () => [edit('n1', { kind: 'rename', playlistId: '2000', name: ' Fab ' })])
  agree('a rename of a folder', () => [
    edit('n1', { kind: 'rename', playlistId: '1000', name: 'X' }),
  ])
  agree('a node moved into a folder', () => [
    edit('v1', { kind: 'moveNode', playlistId: '3000', parentId: '1000', beforeId: '2000' }),
  ])
  agree('a node moved to the root before another', () => [
    edit('v1', { kind: 'moveNode', playlistId: '2000', parentId: 'root', beforeId: '3000' }),
  ])
  agree('a folder moved into itself', () => [
    edit('v1', { kind: 'moveNode', playlistId: '1000', parentId: '1000', beforeId: null }),
  ])
  agree('a node moved before itself', () => [
    edit('v1', { kind: 'moveNode', playlistId: '3000', parentId: 'root', beforeId: '3000' }),
  ])
  agree('a sort of the root, one of its nodes gone', () => [
    edit('v1', { kind: 'sortNodes', parentId: 'root', ids: ['3000', '9999', '1000'] }),
  ])
  agree('a sort of a folder that is not there', () => [
    edit('v1', { kind: 'sortNodes', parentId: '9999', ids: ['3000'] }),
  ])
  agree('a sort of a folder, then a move into it and its undo', () => [
    edit('v1', { kind: 'sortNodes', parentId: 'root', ids: ['3000', '1000'] }),
    edit('v2', { kind: 'moveNode', playlistId: '3000', parentId: '1000', beforeId: '2000' }),
    edit('v3', { kind: 'sortNodes', parentId: 'root', ids: ['1000', '3000'] }),
  ])
  agree('a delete of a playlist', () => [edit('d1', { kind: 'delete', playlistId: '3000' })])
  agree('a delete of a folder', () => [edit('d1', { kind: 'delete', playlistId: '1000' })])
  agree('an edit of a playlist that is not there', () => [
    add('a1', '9999', [NIGHT]),
    edit('n1', { kind: 'rename', playlistId: '9999', name: 'X' }),
  ])
})

describe('the replay of the rekordbox queue agrees with the writer: sequences', () => {
  agree('an add, then a move, a reorder, a separator and a remove on the rows it added', () => [
    add('a1', '3000', [NIGHT, GOWAN, VACATION]),
    edit('m1', { kind: 'move', playlistId: '3000', linkIds: ['a1-2'], beforeLinkId: 'h1' }),
    edit('o1', { kind: 'reorder', playlistId: '3000', linkIds: ['a1-1', 'a1-0'] }),
    edit(
      's1',
      { kind: 'insertSeparator', playlistId: '3000', beforeLinkId: 'a1-0' },
      { linkIds: ['s1-0'] },
    ),
    edit('r1', { kind: 'remove', playlistId: '3000', linkIds: ['a1-1', 's1-0'] }),
  ])
  agree('a folder made by the queue, a playlist made in it, renamed, nested, then deleted', () => [
    create('c1', '600', 'Crate', { folder: true }),
    create('c2', '601', 'Inner', { parentId: '600', tracks: [NIGHT] }),
    edit('n1', { kind: 'rename', playlistId: '601', name: 'Inner 2' }),
    edit('v1', { kind: 'moveNode', playlistId: '3000', parentId: '600', beforeId: '601' }),
    edit('v2', { kind: 'moveNode', playlistId: '600', parentId: '1000', beforeId: null }),
    add('a1', '601', [GOWAN]),
    edit('d1', { kind: 'delete', playlistId: '600' }),
    add('a2', '3000', [GOWAN]),
  ])
  agree('spec 9.1: a track ticked into a queue-made playlist inside a folder', () => [
    create('c1', '776', 'Bolo'),
    create('c2', '777', 'Bolo', { parentId: '1000' }),
    track('t1', NIGHT.paths[0], { contentId: '101', wanted: [target('777', 'Bolo')] }),
  ])
  agree('spec 9.2: a queue-made playlist renamed, then ticked', () => [
    create('c1', '777', 'Bolo'),
    edit('n1', { kind: 'rename', playlistId: '777', name: 'Bolo 2' }),
    track('t1', NIGHT.paths[0], { contentId: '101', wanted: [target('777', 'Bolo')] }),
  ])
  agree(
    'spec 9.4: a pick naming a playlist an earlier flush made',
    () => [track('t1', NIGHT.paths[0], { contentId: '101', wanted: [target('777', 'Bolo')] })],
    WITH_BOLO,
  )
  agree('spec 9.5: a waiting add unticked', () => [
    add('a1', '3000', [NIGHT]),
    track('t1', NIGHT.paths[0], { contentId: '101', known: ['3000'] }),
  ])
  agree('spec 9.5: a waiting remove, then a tick', () => [
    edit('r1', { kind: 'remove', playlistId: '3000', linkIds: ['h1'] }),
    track('t1', PLAY.paths[0], { wanted: [HOUSE] }),
  ])
  agree('spec 9.5: a pick on a playlist rekordbox changed', () => [
    track('t1', NIGHT.paths[0], { wanted: [HOUSE], stamps: { '3000': STALE } }),
    track('t2', PLAY.paths[0], { known: ['3000', '2000'], stamps: { '3000': STALE } }),
  ])
  agree('spec 9.8: a pick whose playlist is gone', () => [
    edit('d1', { kind: 'delete', playlistId: '3000' }),
    track('t1', NIGHT.paths[0], { wanted: [HOUSE, FACTORY] }),
  ])
  agree('a track linked twice, removed', () => [
    edit('r1', { kind: 'remove', playlistId: '2000', linkIds: ['f3'] }),
  ])
  agree('a track linked twice, one row moved and the playlist reordered', () => [
    edit('m1', { kind: 'move', playlistId: '2000', linkIds: ['f7'], beforeLinkId: 'f1' }),
    edit('o1', { kind: 'reorder', playlistId: '2000', linkIds: ['f3', 'f6', 'f7'] }),
    track('t1', PLAY.paths[0], { known: ['2000'] }),
  ])
  agree('separators at the start, the end and twice in a row of an add', () => [
    add('a1', '3000', [SEP, NIGHT, SEP, SEP, GOWAN, SEP]),
  ])
  agree('separators at the start, the end and twice in a row of a create', () => [
    create('c1', '700', 'Bolo', { tracks: [SEP, NIGHT, SEP, SEP, GOWAN, SEP, MISSING, SEP] }),
  ])
  agree(
    "a create with separators and Surco's own separator",
    () => [
      create('c1', '700', 'Bolo', {
        tracks: [NIGHT, SEP, GOWAN, SEP, VACATION],
        separator: blank(file('Sep')),
      }),
      edit(
        's1',
        { kind: 'insertSeparator', playlistId: '3000', beforeLinkId: 'h1' },
        { linkIds: ['s1-0'] },
        { separator: blank(file('Sep')) },
      ),
    ],
    SEPARATORLESS,
  )
  agree(
    'a playlist with a link whose entry is gone',
    () => [
      add('a1', '3000', [GOWAN, NIGHT, VACATION]),
      edit('m1', { kind: 'move', playlistId: '3000', linkIds: ['h3'], beforeLinkId: 'h1' }),
      edit('r1', { kind: 'remove', playlistId: '3000', linkIds: ['h4'] }),
      edit('o1', { kind: 'reorder', playlistId: '3000', linkIds: ['h5', 'h3'] }),
    ],
    DEAD_ENTRY,
  )
  agree('the cloud-synced playlist as a target', () => [
    add('a1', '4000', [NIGHT, GOWAN]),
    track('t1', PLAY.paths[0], { wanted: [target('4000', 'Trial')] }),
    edit('r1', { kind: 'remove', playlistId: '4000', linkIds: ['a1-0'] }),
    edit('n1', { kind: 'rename', playlistId: '4000', name: 'Cloud' }),
  ])
  agree(
    'a smart list with the name a by-name target asks for',
    () => [track('t1', NIGHT.paths[0], { wanted: [{ name: 'Bolo' }] })],
    SMART_BOLO,
  )
  agree('a by-name target found at the root, made by an earlier op', () => [
    create('c1', '700', 'Nuevo'),
    track('t1', NIGHT.paths[0], { wanted: [{ name: 'Nuevo' }, { name: 'House' }] }),
    track('t2', GOWAN.paths[0], { wanted: [{ name: 'Otro' }] }),
    track('t3', PLAY.paths[0], { wanted: [{ name: 'Otro' }] }),
  ])
  agree('a stale stamp on an edit and on a track change', () => [
    add('a1', '3000', [NIGHT], { stamps: { '3000': STALE } }),
    track('t1', GOWAN.paths[0], { wanted: [HOUSE, FACTORY], stamps: { '3000': STALE } }),
  ])
  agree('a recorded playlist id already taken', () => [
    create('c1', '3000', 'Bolo', { tracks: [NIGHT] }),
    add('a1', '3000', [GOWAN]),
    track('t1', NIGHT.paths[0], {
      wanted: [{ name: 'Nuevo' }],
      made: { playlistIds: ['2000'], linkIds: ['x'] },
    }),
  ])
  agree('a recorded playlist id of a playlist an earlier op deleted', () => [
    edit('d1', { kind: 'delete', playlistId: '3000' }),
    create('c1', '3000', 'Nuevo', { parentId: '1000' }),
    track('t1', NIGHT.paths[0], {
      wanted: [{ name: 'Otro' }],
      made: { playlistIds: ['3000'], linkIds: ['x'] },
    }),
  ])
  agree('a recorded playlist id already made', () => [
    create('c1', '3000', 'House', { tracks: [NIGHT] }),
    add('a1', '3000', [GOWAN]),
  ])
  agree('a recorded row id already taken and already written', () => [
    edit('a1', { kind: 'add', playlistId: '3000', tracks: [NIGHT] }, { linkIds: ['f1'] }),
    edit(
      'a2',
      { kind: 'add', playlistId: '3000', tracks: [NIGHT, GOWAN] },
      { linkIds: ['h1', 'g'] },
    ),
    edit(
      's1',
      { kind: 'insertSeparator', playlistId: '3000', beforeLinkId: 'h1' },
      { linkIds: ['h2'] },
    ),
  ])
  agree('a track op for a file the collection lacks, then an edit that files it elsewhere', () => [
    track('t1', file('One'), { facts: facts(file('One')), wanted: [HOUSE] }),
    add('a1', '2000', [ref('One')]),
    create('c1', '700', 'Bolo', { tracks: [ref('One'), PLAY] }),
  ])
  agree('a track op that waited only for one refused before the write', () => [
    track('t1', file('Two'), {
      facts: facts(file('Two')),
      wanted: [HOUSE],
      stamps: { '3000': STALE },
    }),
    track('t2', file('Two'), { facts: facts(file('Two')), known: ['3000'] }),
  ])
  agree('two track ops for one file with an edit between', () => [
    track('t1', file('Two'), { facts: facts(file('Two')), wanted: [HOUSE] }),
    edit('r1', { kind: 'remove', playlistId: '3000', linkIds: ['t1-0'] }),
    track('t2', file('Two'), { facts: facts(file('Two')), wanted: [FACTORY], known: ['3000'] }),
  ])
  agree('a later track op without facts for a file an earlier one inserts', () => [
    track('t1', file('One'), { facts: facts(file('One')), wanted: [HOUSE] }),
    track('t2', file('One'), { wanted: [FACTORY], known: ['3000'] }),
  ])
  agree('a later track op without facts for a file the earlier one could not insert', () => [
    track('t1', file('Two'), {
      facts: facts(file('Two')),
      wanted: [HOUSE],
      stamps: { '3000': STALE },
    }),
    track('t2', file('Two'), { wanted: [FACTORY] }),
  ])
  agree('track ops the writer refuses whole', () => [
    track('t1', EKKAH.paths[0], { wanted: [HOUSE] }),
    track('t2', MISSING.paths[0], { facts: facts(MISSING.paths[0]), wanted: [HOUSE] }),
    track('t3', MISSING.paths[0], { wanted: [HOUSE] }),
    track('t4', MISSING.paths[0], { known: ['3000'] }),
    track('t5', file('One'), { facts: facts(file('One')), add: true }),
    track('t6', NIGHT.paths[0], { add: true, wanted: [HOUSE] }),
  ])
})

const repeatAdd = (id: string, playlistId: string, tracks: PlaylistTrackRef[]): EditOp =>
  edit(
    id,
    { kind: 'add', playlistId, tracks, repeats: true },
    { linkIds: tracks.map((_, k) => `${id}-${k}`) },
  )

describe('the replay of the rekordbox queue agrees with the writer: repeats', () => {
  agree('a repeat add of a track the playlist holds', () => [repeatAdd('a1', '3000', [PLAY])])
  agree('a track named twice in one repeat add', () => [
    repeatAdd('a1', '3000', [NIGHT, GOWAN, NIGHT, MISSING]),
  ])
  agree('a playlist made with repeats', () => [
    edit(
      'c1',
      {
        kind: 'create',
        parentId: 'root',
        name: 'Bolo',
        folder: false,
        tracks: [NIGHT, SEP, NIGHT, GOWAN],
        repeats: true,
      },
      { playlistId: '700', linkIds: ['c1-0', 'c1-1', 'c1-2', 'c1-3'] },
    ),
  ])
  agree('a repeat add, then one copy removed by its row', () => [
    repeatAdd('a1', '2000', [PLAY, PLAY]),
    edit('r1', { kind: 'remove', playlistId: '2000', linkIds: ['a1-1', 'f3'] }),
  ])
  agree('a repeat add, then a plain add of the track it brought', () => [
    repeatAdd('a1', '3000', [NIGHT]),
    add('a2', '3000', [NIGHT]),
  ])
})

describe('the replay of the rekordbox queue agrees with the writer: what the tree does not show', () => {
  agree(
    'a recorded id held by a soft-deleted playlist',
    () => [create('c1', '6000', 'Old'), add('a1', '6000', [NIGHT])],
    HIDDEN,
  )
  agree(
    'a recorded id held by a smart list the tree cannot show',
    () => [
      create('c1', '6100', 'Broken'),
      track('t1', NIGHT.paths[0], {
        wanted: [{ name: 'X' }],
        made: { playlistIds: ['6100'], linkIds: ['x'] },
      }),
    ],
    HIDDEN,
  )
  agree(
    'a smart list the tree cannot show, renamed and deleted',
    () => [
      edit('n1', { kind: 'rename', playlistId: '6100', name: 'Fixed' }),
      edit('d1', { kind: 'delete', playlistId: '6100' }),
    ],
    HIDDEN,
  )
  agree(
    'a node moved before a sibling the tree cannot show',
    () => [
      edit('v1', { kind: 'moveNode', playlistId: '4000', parentId: 'root', beforeId: '6100' }),
    ],
    HIDDEN,
  )
  agree('a recorded id held by the cloud-synced playlist of the same name', () => [
    create('c1', '4000', 'Trial playlist - Cloud Library Sync', { tracks: [NIGHT] }),
  ])
  agree(
    "Surco's separator already in the collection, unlinked",
    () => [
      edit(
        's1',
        { kind: 'insertSeparator', playlistId: '3000', beforeLinkId: 'h1' },
        { linkIds: ['s1-0'] },
      ),
      edit(
        's2',
        { kind: 'insertSeparator', playlistId: '3000', beforeLinkId: 'h1' },
        { linkIds: ['s2-0'] },
        { separator: blank(SURCO_SEPARATOR) },
      ),
    ],
    SURCO_SEPARATOR_THERE,
  )
  agree(
    "a separator that brings none of Surco's, after one that brought it into another playlist",
    () => [
      edit(
        's1',
        { kind: 'insertSeparator', playlistId: '3000', beforeLinkId: 'h1' },
        { linkIds: ['s1-0'] },
        { separator: blank(file('Sep')) },
      ),
      edit(
        's2',
        { kind: 'insertSeparator', playlistId: '2000', beforeLinkId: 'f3' },
        { linkIds: ['s2-0'] },
      ),
    ],
    SEPARATORLESS,
  )
  agree(
    "Surco's separator after the DJ gave it a title",
    () => [
      create('c1', '700', 'Bolo', {
        tracks: [NIGHT, SEP, GOWAN],
        separator: blank(SURCO_SEPARATOR),
      }),
      edit(
        's1',
        { kind: 'insertSeparator', playlistId: '3000', beforeLinkId: 'h1' },
        { linkIds: ['s1-0'] },
        { separator: blank(SURCO_SEPARATOR) },
      ),
    ],
    SURCO_SEPARATOR_TITLED,
  )
  agree(
    'a blank second no playlist links, named by an add, a create and a track op',
    () => [
      add('a1', '3000', [BLIP, { contentId: '130', paths: [] }]),
      create('c1', '700', 'Bolo', { tracks: [BLIP, NIGHT] }),
      track('t1', BLIP.paths[0], { wanted: [HOUSE] }),
      track('t2', BLIP.paths[0], { contentId: '130', wanted: [FACTORY] }),
    ],
    BLANK_UNLINKED,
  )
  agree('a second of silence with no title the queue adds to the collection', () => [
    track('t1', file(' '), {
      facts: { ...blank(file(' ')), meta: rekordboxMetaFrom(emptyMetadata()) },
      wanted: [HOUSE],
    }),
    add('a1', '2000', [ref(' ')]),
  ])
  agree(
    "Surco's separator file missing",
    () => [
      edit(
        's1',
        { kind: 'insertSeparator', playlistId: '3000', beforeLinkId: 'h1' },
        { linkIds: ['s1-0'] },
        { separator: blank(file('Gone')) },
      ),
      create('c1', '700', 'Bolo', { tracks: [NIGHT, SEP, GOWAN], separator: blank(file('Gone')) }),
    ],
    SEPARATORLESS,
  )
})

// mulberry32: the same seed builds the same queue on every run, so a failing seed reruns as is.
function random(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const NAMES = ['Bolo', 'House', 'Nuevo', ' Nuevo ', 'Factory', 'Crate']

const flat = (nodes: readonly SourceNode[]): SourceNode[] =>
  nodes.flatMap((n) => [n, ...flat(n.children ?? [])])

// Twelve ops, each built from the replay of the ones before it, as the DJ builds a gesture from
// what the view shows; now and then one names what is not there or carries a stale stamp. An
// add or a create may ask for repeats and name a track twice, and a remove names rows, so a
// copy of a repeated track goes alone.
async function seededQueue(seed: number, fixture: PlaylistFixture): Promise<QueueOp[]> {
  const next = random(seed)
  const chance = (p: number): boolean => next() < p
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]
  const some = <T>(list: readonly T[], most: number): T[] =>
    list.filter(() => chance(most / Math.max(list.length, 1))).slice(0, most)
  let made = 0
  const playlistId = (): string => String(7000 + made++)
  const linkId = (): string => `s${seed}-${made++}`
  const surco = () => (chance(0.6) ? { separator: blank(file('Sep')) } : {})
  const path = collection(fixture)
  try {
    return await opened(path, (db) => {
      const base = libraryOn(db)
      const ops: QueueOp[] = []
      const pool: PlaylistTrackRef[] = [
        NIGHT,
        PLAY,
        GOWAN,
        VACATION,
        EKKAH,
        MISSING,
        { contentId: '104', paths: [] },
        ref('One'),
        ref('Two'),
        SEP,
      ]
      const files = [
        NIGHT.paths[0],
        PLAY.paths[0],
        GOWAN.paths[0],
        EKKAH.paths[0],
        MISSING.paths[0],
        file('One'),
        file('Two'),
      ]
      for (let i = 0; i < 12; i++) {
        const shown = replayQueue(loadReplayInput(db, path, ops, TWIN_PATHS), ops)
        const nodes = flat(shown.tree)
        const plain = nodes.filter((n) => n.kind === 'playlist' && !n.smart)
        const folders = nodes.filter((n) => n.kind === 'folder')
        const rowsOf = (id: string): string[] =>
          (shown.rows.get(id) ?? [])
            .map((r) => r.linkId)
            .concat(shown.rows.has(id) ? [] : (base.rows[id] ?? []).map((r) => r[0]))
        const allRows = nodes.flatMap((n) => rowsOf(n.id))
        const id = `o${i}`
        const unshown = fixture.playlists
          .map((p) => p.ID)
          .filter((p) => !nodes.some((n) => n.id === p))
        const anyNode = (): string =>
          unshown.length > 0 && chance(0.1)
            ? pick(unshown)
            : chance(0.05) || nodes.length === 0
              ? '9999'
              : pick(nodes).id
        const aPlaylist = (): string =>
          chance(0.05) || plain.length === 0 ? anyNode() : pick(plain).id
        const aParent = (): string =>
          chance(0.6) || folders.length === 0 ? 'root' : pick(folders).id
        const aRow = (rows: string[]): string =>
          chance(0.05) || rows.length === 0 ? 'gone' : pick(rows)
        const stamps = (target: string): Record<string, number> =>
          chance(0.08) ? { [target]: STALE } : {}
        const kind = pick([
          'add',
          'add',
          'add',
          'move',
          'move',
          'reorder',
          'remove',
          'remove',
          'separator',
          'create',
          'create',
          'rename',
          'moveNode',
          'delete',
          'track',
          'track',
          'track',
        ])
        if (kind === 'track') {
          const path = pick(files)
          const wanted = some(plain, 2).map(
            (n): RekordboxPlaylistTarget =>
              chance(0.3) ? { name: n.name } : { id: n.id, name: n.name },
          )
          if (chance(0.25)) wanted.push({ name: pick(NAMES) })
          const known = some(plain, 2).map((n) => n.id)
          ops.push(
            track(id, path, {
              facts: path === NIGHT.paths[0] || path === PLAY.paths[0] ? null : facts(path),
              wanted,
              known,
              ...(chance(0.15) && { add: true as const }),
              ...(chance(0.08) && known[0] && { stamps: { [known[0]]: STALE } }),
              made: {
                playlistIds: wanted.map((t) =>
                  t.id ? null : chance(0.05) ? anyNode() : playlistId(),
                ),
                linkIds: wanted.map(() =>
                  chance(0.03) && allRows.length ? pick(allRows) : linkId(),
                ),
              },
            }),
          )
          continue
        }
        if (kind === 'add' || kind === 'create') {
          const repeats = chance(0.3)
          const tracks = some(pool, 4)
          if (repeats && tracks.length > 0 && chance(0.5)) tracks.push(pick(tracks))
          const linkIds = tracks.map(() =>
            chance(0.03) && allRows.length ? pick(allRows) : linkId(),
          )
          if (kind === 'add') {
            const target = aPlaylist()
            ops.push(
              edit(
                id,
                {
                  kind,
                  playlistId: target,
                  tracks,
                  ...(repeats && { repeats: true as const }),
                  ...(chance(0.4) && { beforeLinkId: aRow(rowsOf(target)) }),
                },
                { linkIds },
                { stamps: stamps(target), ...surco() },
              ),
            )
          } else {
            const parentId = aParent()
            const folder = chance(0.25)
            ops.push(
              edit(
                id,
                {
                  kind,
                  parentId,
                  name: chance(0.05) ? ' ' : pick(NAMES),
                  folder,
                  ...(!folder && chance(0.5) && { tracks }),
                  ...(repeats && { repeats: true as const }),
                },
                { playlistId: chance(0.05) ? anyNode() : playlistId(), linkIds },
                { stamps: stamps(parentId), ...surco() },
              ),
            )
          }
          continue
        }
        if (kind === 'rename' || kind === 'delete' || kind === 'moveNode') {
          const target = anyNode()
          const edited: RekordboxPlaylistEdit =
            kind === 'rename'
              ? { kind, playlistId: target, name: chance(0.05) ? '' : pick(NAMES) }
              : kind === 'delete'
                ? { kind, playlistId: target }
                : (() => {
                    const parentId = aParent()
                    const siblings =
                      parentId === 'root'
                        ? shown.tree
                        : (nodes.find((n) => n.id === parentId)?.children ?? [])
                    return {
                      kind,
                      playlistId: target,
                      parentId,
                      beforeId:
                        unshown.length > 0 && chance(0.1)
                          ? pick(unshown)
                          : chance(0.4) || siblings.length === 0
                            ? null
                            : pick(siblings).id,
                    }
                  })()
          ops.push(edit(id, edited, undefined, { stamps: stamps(target) }))
          continue
        }
        const target = aPlaylist()
        const rows = rowsOf(target)
        const named = some(rows, 2)
        const edited: RekordboxPlaylistEdit =
          kind === 'move'
            ? {
                kind,
                playlistId: target,
                linkIds: named.length ? named : [aRow(rows)],
                beforeLinkId: chance(0.3) ? null : aRow(rows),
              }
            : kind === 'reorder'
              ? {
                  kind,
                  playlistId: target,
                  linkIds: chance(0.05) ? [aRow(rows), aRow(rows)] : [...named].reverse(),
                }
              : kind === 'remove'
                ? { kind, playlistId: target, linkIds: named.length ? named : [aRow(rows)] }
                : { kind: 'insertSeparator', playlistId: target, beforeLinkId: aRow(rows) }
        ops.push(
          edit(
            id,
            edited,
            edited.kind === 'insertSeparator' ? { linkIds: [linkId()] } : undefined,
            { stamps: stamps(target), ...(edited.kind === 'insertSeparator' && surco()) },
          ),
        )
      }
      return ops
    })
  } finally {
    rmSync(dirname(path), { recursive: true, force: true })
  }
}

describe('the replay of the rekordbox queue agrees with the writer: seeded queues', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const fixture = seed % 4 === 0 ? SEPARATORLESS : seed % 4 === 1 ? HIDDEN : ORGANISE_FIXTURE
    it(`seed ${seed}`, async () => agreement(await seededQueue(seed, fixture), fixture))
  }
})
