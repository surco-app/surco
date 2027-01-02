import { readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { ALL_TRACKS_ID } from '../shared/allTracks'
import { emptyMetadata } from '../shared/metadata'
import { RECENTLY_ADDED_ID } from '../shared/recentlyAdded'
import type {
  PlaylistTrackRef,
  RekordboxPlaylistEdit,
  SourceNode,
  SourcePlaylistEntry,
} from '../shared/types'
import { createQueueView, loadReplayInput } from './queueView'
import type { ContentFacts } from './rekordboxContentAdd'
import { openRekordboxDb, rekordboxShareDir } from './rekordboxDb'
import { playlistXmlPath, withNodeTimestamp } from './rekordboxMasterXml'
import { rekordboxMetaFrom } from './rekordboxMetadata'
import { links } from './rekordboxPlaylistEdit'
import { readRekordboxPlaylistWithPreview } from './rekordboxPlaylists'
import {
  ORGANISE_FIXTURE,
  type PlaylistFixture,
  writeRekordboxPlaylistFixture,
} from './rekordboxPlaylistsFixture'
import type { EditMade, EditOp, QueueOp, TrackOp } from './rekordboxQueueOps'

const NIGHT: PlaylistTrackRef = { paths: ['/Volumes/NoSuchNAS/Music/Night Train.aiff'] }
const GOWAN: PlaylistTrackRef = { paths: ['/Volumes/NoSuchNAS/Music/Gowan.wav'] }
const STAMP = 1767225600000
const MAKINA = `<NODE Id="5000" LogicalOperator="1" AutomaticUpdate="0"><CONDITION PropertyName="genre" Operator="1" ValueUnit="" ValueLeft="Makina" ValueRight=""/></NODE>`

async function collection(fixture: PlaylistFixture = ORGANISE_FIXTURE): Promise<string> {
  const path = join(await mkdtemp(join(tmpdir(), 'surco-qview-')), 'master.db')
  writeRekordboxPlaylistFixture(path, { ...fixture, xml: true })
  return path
}

const edit = (id: string, e: RekordboxPlaylistEdit, made?: EditMade, over: Partial<EditOp> = {}) =>
  ({ id, kind: 'edit', edit: e, stamps: {}, ...(made && { made }), ...over }) satisfies EditOp

const add = (
  id: string,
  playlistId: string,
  tracks: PlaylistTrackRef[],
  linkIds: string[],
  over: Partial<EditOp> = {},
) => edit(id, { kind: 'add', playlistId, tracks }, { linkIds }, over)

function facts(path: string): ContentFacts {
  return {
    path,
    fileType: 11,
    fileSize: 100,
    inode: '12345',
    createdMs: 0,
    durationSec: 241,
    sampleRate: 44100,
    bitDepth: 16,
    bitRateKbps: 1411,
    meta: rekordboxMetaFrom({ ...emptyMetadata(), title: 'Bam Bam', artist: 'Sister Nancy' }),
  }
}

async function newFile(): Promise<string> {
  const path = join(await mkdtemp(join(tmpdir(), 'surco-qview-file-')), 'Bam Bam.wav')
  writeFileSync(path, 'audio')
  return path
}

const waitingTrack = (id: string, path: string, linkId: string): TrackOp => ({
  id,
  kind: 'track',
  path,
  label: 'Bam Bam',
  facts: facts(path),
  wanted: [{ id: '3000', name: 'House' }],
  known: [],
  stamps: {},
  made: { playlistIds: [null], linkIds: [linkId] },
})

const asked = (ops: QueueOp[], revision: number) => ({
  tree: { ops, revision, ask: { kind: 'tree' as const } },
  playlist: (id: string) => ({ ops, revision, ask: { kind: 'playlist' as const, id } }),
  membership: (paths: string[]) => ({
    ops,
    revision,
    ask: { kind: 'membership' as const, paths },
  }),
})

function plainPlaylist(path: string, id: string): SourcePlaylistEntry[] {
  const db = openRekordboxDb(path, { readonly: true })
  if (!db) throw new Error('did not open')
  try {
    return readRekordboxPlaylistWithPreview(db, rekordboxShareDir(path), id)
  } finally {
    db.close()
  }
}

const nodeOf = (nodes: readonly SourceNode[], id: string): SourceNode | undefined => {
  for (const node of nodes) {
    if (node.id === id) return node
    const inside = nodeOf(node.children ?? [], id)
    if (inside) return inside
  }
  return undefined
}

describe('createQueueView', () => {
  it('replays once for the tree, the open playlist and the field asked one after another', async () => {
    const path = await collection()
    const load = vi.fn(loadReplayInput)
    const view = createQueueView(load)
    const ops = [add('a1', '3000', [NIGHT], ['u0'])]
    const at4 = asked(ops, 4)
    view(path, undefined, at4.tree)
    view(path, undefined, at4.playlist('3000'))
    view(path, undefined, at4.membership([NIGHT.paths[0]]))
    expect(load).toHaveBeenCalledTimes(1)
    view(path, undefined, asked(ops, 5).tree)
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('shows the same queued add in the playlist, in its count and in the field', async () => {
    const path = await collection()
    const view = createQueueView()
    const at = asked([add('a1', '3000', [NIGHT], ['u0'])], 1)
    const rows = view(path, undefined, at.playlist('3000')) as SourcePlaylistEntry[]
    expect(rows.map((r) => r.linkId)).toEqual(['h1', 'h2', 'u0'])
    expect(rows[2]).toMatchObject({ path: NIGHT.paths[0], contentId: '101', separator: false })
    expect(rows[2].preview?.title).toBe('Night Train')
    const tree = view(path, undefined, at.tree) as SourceNode[]
    expect(nodeOf(tree, '3000')?.count).toBe(2)
    expect(view(path, undefined, at.membership([NIGHT.paths[0]]))).toEqual({
      [NIGHT.paths[0]]: expect.arrayContaining(['2000', '3000']),
    })
  })

  it('answers the field and the playlist for a file the collection does not have yet', async () => {
    const path = await collection()
    const file = await newFile()
    const view = createQueueView()
    const at = asked([waitingTrack('t1', file, 'w0')], 1)
    expect(view(path, undefined, at.membership([file]))).toEqual({ [file]: ['3000'] })
    const rows = view(path, undefined, at.playlist('3000')) as SourcePlaylistEntry[]
    expect(rows.at(-1)).toEqual({
      path: file,
      separator: false,
      meta: {},
      linkId: 'w0',
      preview: { title: 'Bam Bam', artist: 'Sister Nancy', durationSec: 241, cues: [] },
    })
  })

  it('reads a playlist the queue does not touch as the library has it, with its previews', async () => {
    const path = await collection()
    const view = createQueueView()
    const answer = view(
      path,
      undefined,
      asked([add('a1', '3000', [NIGHT], ['u0'])], 1).playlist('2000'),
    )
    expect(answer).toEqual(plainPlaylist(path, '2000'))
    expect((answer as SourcePlaylistEntry[])[0].preview?.title).toBe('Night Train')
  })

  it('leaves All tracks and Recently added as the library has them', async () => {
    const path = await collection()
    const file = await newFile()
    const view = createQueueView()
    const at = asked([waitingTrack('t1', file, 'w0')], 1)
    expect(view(path, undefined, at.playlist(ALL_TRACKS_ID))).toEqual(
      plainPlaylist(path, ALL_TRACKS_ID),
    )
    expect(view(path, undefined, at.playlist(RECENTLY_ADDED_ID))).toEqual(
      plainPlaylist(path, RECENTLY_ADDED_ID),
    )
  })

  it('reads a smart list the queue renames as rekordbox fills it, since it holds no rows of its own', async () => {
    const path = await collection({
      ...ORGANISE_FIXTURE,
      content: ORGANISE_FIXTURE.content.map((c) => (c.ID === '101' ? { ...c, GenreID: 'g1' } : c)),
      genres: [{ ID: 'g1', Name: 'Makina' }],
      playlists: [
        ...ORGANISE_FIXTURE.playlists,
        { ID: '5000', Name: 'Bolo', Attribute: 4, ParentID: 'root', Seq: 4, SmartList: MAKINA },
      ],
    })
    const view = createQueueView()
    const at = asked([edit('n1', { kind: 'rename', playlistId: '5000', name: 'Bolo 2' })], 1)
    const rows = view(path, undefined, at.playlist('5000')) as SourcePlaylistEntry[]
    expect(rows.map((r) => r.contentId)).toEqual(['101'])
    expect(rows).toEqual(plainPlaylist(path, '5000'))
  })

  it('shows a playlist the queue makes, under the id it will have, and none the queue deletes', async () => {
    const path = await collection()
    const view = createQueueView()
    const at = asked(
      [
        edit(
          'c1',
          { kind: 'create', parentId: 'root', name: 'Bolo', folder: false, tracks: [GOWAN] },
          { playlistId: '777', linkIds: ['c1-0'] },
        ),
        edit('d1', { kind: 'delete', playlistId: '1000' }),
      ],
      1,
    )
    const tree = view(path, undefined, at.tree) as SourceNode[]
    expect(nodeOf(tree, '777')).toMatchObject({ name: 'Bolo', count: 1, waiting: true })
    expect(nodeOf(tree, '2000')).toBeUndefined()
    const rows = view(path, undefined, at.playlist('777')) as SourcePlaylistEntry[]
    expect(rows.map((r) => [r.linkId, r.contentId])).toEqual([['c1-0', '103']])
    expect(view(path, undefined, at.playlist('2000'))).toEqual([])
    expect(view(path, undefined, at.membership([NIGHT.paths[0]]))).toEqual({ [NIGHT.paths[0]]: [] })
  })

  it("shows a queued separator as the collection's own, so the break draws like the others", async () => {
    const path = await collection()
    const view = createQueueView()
    const at = asked(
      [
        edit(
          's1',
          { kind: 'insertSeparator', playlistId: '3000', beforeLinkId: 'h1' },
          { linkIds: ['s1-0'] },
        ),
      ],
      1,
    )
    const rows = view(path, undefined, at.playlist('3000')) as SourcePlaylistEntry[]
    expect(rows[0]).toMatchObject({ linkId: 's1-0', separator: true, contentId: '109' })
  })

  it("shows Surco's own separator file for a collection with none of its own, so a queued separator still has a row", async () => {
    const path = await collection({
      ...ORGANISE_FIXTURE,
      content: ORGANISE_FIXTURE.content.filter((c) => c.ID !== '109' && c.ID !== '110'),
      links: ORGANISE_FIXTURE.links.filter((l) => l.ContentID !== '109' && l.ContentID !== '110'),
    })
    const blank = await newFile()
    const view = createQueueView()
    const at = asked(
      [
        edit(
          's1',
          { kind: 'insertSeparator', playlistId: '3000', beforeLinkId: 'h1' },
          { linkIds: ['s1-0'] },
          { separator: { ...facts(blank), durationSec: 1 } },
        ),
      ],
      1,
    )
    const rows = view(path, undefined, at.playlist('3000')) as SourcePlaylistEntry[]
    expect(rows[0]).toEqual({ path: blank, separator: true, meta: {}, linkId: 's1-0' })
  })

  it('reads again once rekordbox writes the collection, though nothing queued moved', async () => {
    const path = await collection()
    const view = createQueueView()
    const at = asked([add('a1', '3000', [NIGHT], ['u0'])], 1)
    expect(nodeOf(view(path, undefined, at.tree) as SourceNode[], '3000')?.count).toBe(2)
    const db = openRekordboxDb(path)
    if (!db) throw new Error('did not open')
    db.prepare('UPDATE djmdSongPlaylist SET rb_local_deleted = 1 WHERE ID = ?').run('h1')
    db.close()
    utimesSync(path, new Date(), new Date(Date.now() + 5000))
    expect(nodeOf(view(path, undefined, at.tree) as SourceNode[], '3000')?.count).toBe(1)
  })

  it('stops showing an edit once rekordbox changes its playlist, though nothing queued moved', async () => {
    const path = await collection()
    const view = createQueueView()
    const at = asked([add('a1', '3000', [NIGHT], ['u0'], { stamps: { '3000': STAMP } })], 1)
    const linkIds = () =>
      (view(path, undefined, at.playlist('3000')) as SourcePlaylistEntry[]).map((r) => r.linkId)
    expect(linkIds()).toEqual(['h1', 'h2', 'u0'])
    const xmlPath = playlistXmlPath(path)
    writeFileSync(xmlPath, withNodeTimestamp(readFileSync(xmlPath, 'utf8'), '3000', STAMP + 1))
    utimesSync(xmlPath, new Date(), new Date(Date.now() + 5000))
    expect(linkIds()).toEqual(['h1', 'h2'])
  })
})

describe('loadReplayInput', () => {
  const FOLDER: PlaylistFixture = {
    ...ORGANISE_FIXTURE,
    playlists: [
      ...ORGANISE_FIXTURE.playlists,
      { ID: '9000', Name: 'Big', Attribute: 1, ParentID: 'root', Seq: 9 },
      ...Array.from({ length: 30 }, (_, p) => ({
        ID: String(9001 + p),
        Name: `P${p}`,
        Attribute: 0,
        ParentID: '9000',
        Seq: p + 1,
      })),
    ],
    links: [
      ...ORGANISE_FIXTURE.links,
      ...Array.from({ length: 30 }, (_, p) =>
        ['101', '109', '102', '999'].map((ContentID, k) => ({
          ID: `L${p}-${k}`,
          PlaylistID: String(9001 + p),
          ContentID,
          TrackNo: 4 - k,
        })),
      ).flat(),
    ],
  }

  it('reads the rows of every playlist in a folder the queue deletes in one go, since a big folder took a query per playlist', async () => {
    const path = await collection(FOLDER)
    const db = openRekordboxDb(path, { readonly: true })
    if (!db) throw new Error('did not open')
    try {
      const ops = [edit('d1', { kind: 'delete', playlistId: '9000' })]
      const prepare = vi.spyOn(db, 'prepare')
      const input = loadReplayInput(db, path, ops, {})
      const rowReads = prepare.mock.calls.filter(([sql]) => sql.includes('FROM djmdSongPlaylist s'))
      expect(rowReads.length).toBeLessThanOrEqual(2)
      prepare.mockRestore()
      for (let p = 0; p < 30; p++)
        expect([p, input.rows.get(String(9001 + p))]).toEqual([
          p,
          links(db, String(9001 + p)).map((l) => ({
            linkId: String(l.ID),
            entry: String(l.ContentID),
            separator: l.sep === 1,
            live: l.live === 1,
          })),
        ])
      expect(input.rows.get('9001')?.map((r) => [r.linkId, r.separator, r.live])).toEqual([
        ['L0-3', false, false],
        ['L0-2', false, true],
        ['L0-1', true, true],
        ['L0-0', false, true],
      ])
    } finally {
      db.close()
    }
  })
})
