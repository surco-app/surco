import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { emptyMetadata } from '../shared/metadata'
import { RECENTLY_ADDED_ID } from '../shared/recentlyAdded'
import type { RekordboxPlaylistEdit } from '../shared/types'
import type { ContentFacts } from './rekordboxContentAdd'
import { rekordboxMetaFrom } from './rekordboxMetadata'
import type { EditOp, TrackOp } from './rekordboxQueueOps'
import { findEntries, volumeOf } from './traktorNml'
import { applyTraktorEdits, traktorMountsOf } from './traktorPlaylistEdit'
import { PLAYLISTS_SAMPLE, playlistRow } from './traktorPlaylistFixture'
import {
  nodeById,
  parsePlaylists,
  traktorStamps,
  traktorSubtreeStamps,
} from './traktorPlaylistModel'
import { readTraktorPlaylist, readTraktorTree } from './traktorPlaylists'

vi.mock('./traktorNml', async (importOriginal) => {
  const real = await importOriginal<typeof import('./traktorNml')>()
  return { ...real, findEntries: vi.fn(real.findEntries), volumeOf: vi.fn(real.volumeOf) }
})
vi.mock('./traktorPlaylistModel', async (importOriginal) => {
  const real = await importOriginal<typeof import('./traktorPlaylistModel')>()
  return { ...real, parsePlaylists: vi.fn(real.parsePlaylists) }
})

const track = (file: string, title: string, playtime = '200') =>
  `<ENTRY TITLE="${title}"><LOCATION DIR="/:m/:" FILE="${file}" VOLUME="HD" VOLUMEID="v"></LOCATION><INFO PLAYTIME="${playtime}"></INFO></ENTRY>`

const DOC = PLAYLISTS_SAMPLE.replace(
  '<COLLECTION ENTRIES="0"></COLLECTION>',
  `<COLLECTION ENTRIES="4">\n${[
    track('a.mp3', 'A'),
    track('b.mp3', 'B'),
    track('c.mp3', 'C'),
    track('sep.mp3', '', '1'),
  ].join('\n')}\n</COLLECTION>`,
)

const stampsFor = (doc: string, ...ids: string[]) => {
  const all = traktorStamps(doc)
  return Object.fromEntries(ids.map((id) => [id, all[id]]))
}

let n = 0
const op = (edit: RekordboxPlaylistEdit, ...stampIds: string[]): EditOp => ({
  id: `op${++n}`,
  kind: 'edit',
  edit,
  stamps: stampsFor(DOC, ...stampIds),
  label: 'x',
})

const run = (...ops: EditOp[]) => applyTraktorEdits(DOC, ops, 'HD')
const rows = (doc: string, id: string) =>
  readTraktorPlaylist(doc, id, 'HD').map((e) => (e.separator ? '|' : e.path?.split('/').pop()))
const outsidePlaylists = (doc: string) =>
  doc.slice(0, doc.indexOf('<PLAYLISTS>')) + doc.slice(doc.indexOf('</PLAYLISTS>'))

describe('traktorMountsOf', () => {
  // Llevar makes its playlists in batches of their own, naming tracks by path: a batch with no
  // track op still needs the names of the disks those paths are on.
  it('names the disks of the tracks a playlist edit adds by path, not only of track ops', () => {
    const create = {
      id: 'c',
      kind: 'edit',
      label: 'Set',
      stamps: {},
      edit: {
        kind: 'create',
        parentId: 'root',
        name: 'Set',
        folder: false,
        tracks: [
          { paths: ['/Volumes/USB 1/m/z.flac'] },
          { paths: ['/Volumes/Macintosh HD/u/a.mp3'] },
        ],
      },
    } as EditOp
    expect(traktorMountsOf([create])).toEqual(['USB 1', 'Macintosh HD'])
  })
})

describe('applyTraktorEdits', () => {
  it('creates a playlist and a folder where the DJ asked, leaving everything else as it was', () => {
    const { nml, outcomes } = run(
      op({ kind: 'create', parentId: 'folder:Sets#2', name: 'Saturday', folder: false }),
      op({ kind: 'create', parentId: 'root', name: 'Gigs & "More" <2026>', folder: true }),
    )
    expect([...outcomes.values()].every((o) => o.applied)).toBe(true)
    const tree = readTraktorTree(nml)
    expect(tree.at(-1)).toMatchObject({ name: 'Gigs & "More" <2026>', kind: 'folder', count: 0 })
    expect(nodeById(parsePlaylists(nml), 'folder:Sets#2')?.children.map((c) => c.name)).toEqual([
      'Old',
      'Saturday',
    ])
    expect(outsidePlaylists(nml)).toBe(outsidePlaylists(DOC))
    for (const tag of ['NODE', 'SUBNODES', 'PLAYLIST', 'ENTRY'])
      expect((nml.match(new RegExp(`<${tag}\\b`, 'g')) ?? []).length).toBe(
        (nml.match(new RegExp(`</${tag}>`, 'g')) ?? []).length,
      )
    expect(nml).toContain('<NODE TYPE="FOLDER" NAME="Gigs &amp; &quot;More&quot; &lt;2026&gt;">')
  })

  it('creates a playlist already holding its tracks, so a queued session never lands empty', () => {
    const { nml, outcomes } = run(
      op({
        kind: 'create',
        parentId: 'root',
        name: 'Sesion',
        folder: false,
        tracks: [{ paths: ['/m/a.mp3'] }, { paths: ['/m/b.mp3'] }, { paths: ['/elsewhere/z.mp3'] }],
      }),
    )
    const outcome = [...outcomes.values()][0]
    expect(outcome).toMatchObject({
      applied: true,
      report: { added: 2, already: 0, notInCollection: 1, ambiguous: 0 },
    })
    expect(rows(nml, outcome.createdId as string)).toEqual(['a.mp3', 'b.mp3'])
  })

  it('renames and deletes a folder with everything inside it', () => {
    const { nml } = run(
      op({ kind: 'rename', playlistId: 'dnb', name: 'DnB' }),
      op({ kind: 'delete', playlistId: 'folder:Sets' }),
    )
    expect(readTraktorTree(nml).map((n) => n.name)).toEqual(['Preparation', 'Sets', 'DnB'])
  })

  it('adds tracks by their Traktor key or their file, reporting the ones already there and the ones Traktor lacks', () => {
    const { nml, outcomes } = run(
      op({
        kind: 'add',
        playlistId: 'fri',
        tracks: [
          { contentId: 'traktor:HD/:m/:b.mp3', paths: [] },
          { paths: ['/m/c.mp3'] },
          { paths: ['/m/a.mp3'] },
          { paths: ['/elsewhere/z.mp3'] },
        ],
      }),
    )
    expect(rows(nml, 'fri')).toEqual(['a.mp3', '|', 'a.mp3', 'b.mp3', 'c.mp3'])
    expect([...outcomes.values()][0]).toMatchObject({
      applied: true,
      report: { added: 2, already: 1, notInCollection: 1, ambiguous: 0 },
    })
    expect(nml).toContain('ENTRIES="5" TYPE="LIST" UUID="fri"')
  })

  it('adds tracks before the row named, and refuses one that is no longer there', () => {
    const at = (beforeLinkId: string) =>
      op({
        kind: 'add',
        playlistId: 'fri',
        tracks: [{ paths: ['/m/b.mp3'] }, { paths: ['/m/c.mp3'] }],
        beforeLinkId,
      })
    const { nml } = run(at('fri:1:HD/:m/:sep.mp3'))
    expect(rows(nml, 'fri')).toEqual(['a.mp3', 'b.mp3', 'c.mp3', '|', 'a.mp3'])
    const gone = run(at('fri:9:HD/:m/:a.mp3'))
    expect([...gone.outcomes.values()][0]).toMatchObject({ applied: false, reason: 'stale' })
    expect(gone.nml).toBe(DOC)
  })

  it('says there is nothing to add when every track is already in the playlist', () => {
    const { nml, outcomes } = run(
      op({ kind: 'add', playlistId: 'fri', tracks: [{ paths: ['/m/a.mp3'] }] }),
    )
    expect([...outcomes.values()][0]).toMatchObject({ applied: false, reason: 'nothing-to-add' })
    expect(nml).toBe(DOC)
  })

  // A Traktor playlist is a plain list of keys and Traktor itself lets one come twice (the
  // sample's Friday already holds a.mp3 on both sides of its separator).
  it('adds a track the playlist already holds again when the gesture asks for repeats, since Traktor itself lets a playlist hold it twice', () => {
    const { nml, outcomes } = run(
      op({ kind: 'add', playlistId: 'fri', tracks: [{ paths: ['/m/a.mp3'] }], repeats: true }),
    )
    expect([...outcomes.values()][0]).toMatchObject({
      applied: true,
      report: { added: 1, already: 0, notInCollection: 0, ambiguous: 0 },
    })
    expect(rows(nml, 'fri')).toEqual(['a.mp3', '|', 'a.mp3', 'a.mp3'])
    expect(nml).toContain('ENTRIES="4" TYPE="LIST" UUID="fri"')
  })

  // The queue keeps an operation whose write it could not confirm and applies it again: the
  // rows the playlist held when the gesture was made are what tells the second run apart.
  it('adds the row once when the same queued add that asks for repeats is applied again', () => {
    const again = op(
      { kind: 'add', playlistId: 'fri', tracks: [{ paths: ['/m/a.mp3'] }], repeats: true },
      'fri',
    )
    const first = applyTraktorEdits(DOC, [again], 'HD')
    const second = applyTraktorEdits(first.nml, [again], 'HD')
    expect([...second.outcomes.values()][0]).toMatchObject({ applied: false, reason: 'stale' })
    expect(rows(second.nml, 'fri')).toEqual(['a.mp3', '|', 'a.mp3', 'a.mp3'])
  })

  it('adds a track named twice in one gesture as two rows, in order, when the gesture asks for repeats', () => {
    const { nml, outcomes } = run(
      op({
        kind: 'add',
        playlistId: 'fri',
        tracks: [
          { paths: ['/m/b.mp3'] },
          { paths: ['/m/c.mp3'] },
          { contentId: 'traktor:HD/:m/:b.mp3', paths: [] },
          { paths: ['/elsewhere/z.mp3'] },
        ],
        repeats: true,
      }),
    )
    expect([...outcomes.values()][0]).toMatchObject({
      applied: true,
      report: { added: 3, already: 0, notInCollection: 1, ambiguous: 0 },
    })
    expect(rows(nml, 'fri')).toEqual(['a.mp3', '|', 'a.mp3', 'b.mp3', 'c.mp3', 'b.mp3'])
  })

  it('creates a playlist holding a track as often as the gesture named it when it asks for repeats', () => {
    const { nml, outcomes } = run(
      op({
        kind: 'create',
        parentId: 'root',
        name: 'Sesion',
        folder: false,
        tracks: [{ paths: ['/m/a.mp3'] }, { paths: ['/m/b.mp3'] }, { paths: ['/m/a.mp3'] }],
        repeats: true,
      }),
    )
    const outcome = [...outcomes.values()][0]
    expect(outcome).toMatchObject({
      applied: true,
      report: { added: 3, already: 0, notInCollection: 0, ambiguous: 0 },
    })
    expect(rows(nml, outcome.createdId as string)).toEqual(['a.mp3', 'b.mp3', 'a.mp3'])
  })

  // Automatic writers hand the same list again on a retry and rely on this to add nothing.
  it('still creates a playlist holding a track named twice only once when nothing asked for repeats', () => {
    const { nml, outcomes } = run(
      op({
        kind: 'create',
        parentId: 'root',
        name: 'Sesion',
        folder: false,
        tracks: [{ paths: ['/m/a.mp3'] }, { paths: ['/m/b.mp3'] }, { paths: ['/m/a.mp3'] }],
      }),
    )
    const outcome = [...outcomes.values()][0]
    expect(outcome).toMatchObject({
      applied: true,
      report: { added: 2, already: 1, notInCollection: 0, ambiguous: 0 },
    })
    expect(rows(nml, outcome.createdId as string)).toEqual(['a.mp3', 'b.mp3'])
  })

  it('applies a move and then a remove queued on the same playlist to the rows the DJ saw', () => {
    const { nml } = run(
      op(
        {
          kind: 'move',
          playlistId: 'fri',
          linkIds: ['fri:2:HD/:m/:a.mp3'],
          beforeLinkId: 'fri:0:HD/:m/:a.mp3',
        },
        'fri',
      ),
      op({ kind: 'remove', playlistId: 'fri', linkIds: ['fri:1:HD/:m/:sep.mp3'] }, 'fri'),
    )
    expect(rows(nml, 'fri')).toEqual(['a.mp3', 'a.mp3'])
  })

  describe('reorder', () => {
    const A0 = 'fri:0:HD/:m/:a.mp3'
    const SEP = 'fri:1:HD/:m/:sep.mp3'
    const A2 = 'fri:2:HD/:m/:a.mp3'
    const reorder = (linkIds: string[]) =>
      op({ kind: 'reorder', playlistId: 'fri', linkIds }, 'fri')

    it('puts the rows named first in the given order and keeps every other row after, in its order', () => {
      const { nml } = run(reorder([A2]))
      expect(rows(nml, 'fri')).toEqual(['a.mp3', 'a.mp3', '|'])
      const second = run(reorder([SEP]))
      expect(rows(second.nml, 'fri')).toEqual(['|', 'a.mp3', 'a.mp3'])
    })

    it('keeps both links of a track linked twice', () => {
      const { nml } = run(reorder([A2, SEP, A0]))
      expect(rows(nml, 'fri')).toEqual(['a.mp3', '|', 'a.mp3'])
      expect(nml).toContain('ENTRIES="3" TYPE="LIST" UUID="fri"')
    })

    it('refuses a link id the playlist does not have or a repeated one, writing nothing', () => {
      for (const linkIds of [['fri:9:HD/:m/:a.mp3'], [A0, A0]]) {
        const queued = reorder(linkIds)
        const { nml, outcomes } = run(queued)
        expect(outcomes.get(queued.id)).toMatchObject({ applied: false, reason: 'stale' })
        expect(nml).toBe(DOC)
      }
    })

    // The rows were resolved before anything was applied; a reorder queued behind a remove must
    // not bring the removed row back, as a move queued behind it does not.
    it('leaves out a row an earlier remove of the same batch took out', () => {
      const { nml } = run(
        op({ kind: 'remove', playlistId: 'fri', linkIds: [SEP] }, 'fri'),
        reorder([A2, SEP, A0]),
      )
      expect(rows(nml, 'fri')).toEqual(['a.mp3', 'a.mp3'])
    })

    it('writes nothing when the order is the stored one', () => {
      const queued = reorder([A0, SEP])
      const { nml, outcomes } = run(queued)
      expect(outcomes.get(queued.id)).toMatchObject({ applied: true })
      expect(nml).toBe(DOC)
    })
  })

  it('inserts the DJ separator before a row', () => {
    const { nml } = run(
      op({ kind: 'insertSeparator', playlistId: 'fri', beforeLinkId: 'fri:2:HD/:m/:a.mp3' }),
    )
    expect(rows(nml, 'fri')).toEqual(['a.mp3', '|', '|', 'a.mp3'])
  })

  it('refuses an edit on a playlist the DJ changed in Traktor since, and writes nothing', () => {
    const queued = op({ kind: 'remove', playlistId: 'fri', linkIds: ['fri:0:HD/:m/:a.mp3'] }, 'fri')
    const changed = DOC.replace(
      '<ENTRY><PRIMARYKEY TYPE="TRACK" KEY="HD/:m/:sep.mp3"></PRIMARYKEY>\n</ENTRY>\n',
      '',
    )
    const { nml, outcomes } = applyTraktorEdits(changed, [queued], 'HD')
    expect(nml).toBe(changed)
    expect(outcomes.get(queued.id)).toMatchObject({
      applied: false,
      reason: 'stale',
      notices: [{ code: 'edit-changed', playlist: 'Friday' }],
    })
  })

  // A delete takes the folder with everything below it. A playlist the DJ made in Traktor in
  // a subfolder while the delete waited was gone with it, unseen when the delete was asked.
  it('refuses a folder delete when the DJ changed anything inside it since', () => {
    const queued: EditOp = {
      id: 'del',
      kind: 'edit',
      edit: { kind: 'delete', playlistId: 'folder:Sets#2' },
      stamps: traktorSubtreeStamps(DOC, 'folder:Sets#2'),
      label: 'Sets',
    }
    const changed = DOC.replace(
      '<NODE TYPE="FOLDER" NAME="Old"><SUBNODES COUNT="0"></SUBNODES>',
      '<NODE TYPE="FOLDER" NAME="Old"><SUBNODES COUNT="1">\n<NODE TYPE="PLAYLIST" NAME="New"><PLAYLIST ENTRIES="0" TYPE="LIST" UUID="new"></PLAYLIST>\n</NODE>\n</SUBNODES>',
    )
    expect(nodeById(parsePlaylists(changed), 'new')).not.toBeNull()
    const { nml, outcomes } = applyTraktorEdits(changed, [queued], 'HD')
    expect(nml).toBe(changed)
    expect(outcomes.get('del')).toMatchObject({ applied: false, reason: 'stale' })
  })

  it('never renames or deletes Traktor’s own playlists, nor edits its history', () => {
    const history = DOC.replace('NAME="Drum &amp; Bass"', 'NAME="HISTORY"')
    const { nml, outcomes } = applyTraktorEdits(
      history,
      [
        op({ kind: 'rename', playlistId: 'prep', name: 'Mine' }),
        op({ kind: 'delete', playlistId: 'prep' }),
        op({ kind: 'add', playlistId: 'dnb', tracks: [{ paths: ['/m/b.mp3'] }] }),
      ],
      'HD',
    )
    expect(nml).toBe(history)
    expect([...outcomes.values()].map((o) => o.reason)).toEqual(['stale', 'stale', 'stale'])
  })

  it('still adds tracks to Preparation, where a DJ lines up the next set', () => {
    const { outcomes } = run(
      op({ kind: 'add', playlistId: 'prep', tracks: [{ paths: ['/m/b.mp3'] }] }),
    )
    expect([...outcomes.values()][0]).toMatchObject({ applied: true })
  })

  it('refuses an empty name and an id that is gone', () => {
    const { outcomes } = run(
      op({ kind: 'create', parentId: 'root', name: '  ', folder: false }),
      op({ kind: 'rename', playlistId: 'nope', name: 'X' }),
    )
    expect([...outcomes.values()].map((o) => o.reason)).toEqual(['stale', 'stale'])
  })

  it('writes the rows it adds with the collection’s own line endings', () => {
    const crlf = DOC.replace(/\n/g, '\r\n')
    const { nml } = applyTraktorEdits(
      crlf,
      [op({ kind: 'add', playlistId: 'dnb', tracks: [{ paths: ['/m/b.mp3'] }] })],
      'HD',
    )
    expect(nml).not.toBe(crlf)
    expect(nml.replace(/\r\n/g, '')).not.toContain('\n')
  })

  it('refuses a row edit when that place no longer holds the track the DJ saw there', () => {
    const { nml, outcomes } = run(
      op({ kind: 'remove', playlistId: 'fri', linkIds: ['fri:1:HD/:m/:a.mp3'] }),
    )
    expect(nml).toBe(DOC)
    expect([...outcomes.values()][0]).toMatchObject({ applied: false, reason: 'stale' })
  })
})

describe('playlists chosen in the editor for a track', () => {
  const track = (over: Partial<TrackOp>): TrackOp => ({
    id: `t${++n}`,
    kind: 'track',
    path: '/m/b.mp3',
    label: 'B',
    facts: null,
    wanted: [],
    known: [],
    stamps: {},
    ...over,
  })
  const outcome = (o: Map<string, unknown>) => [...o.values()][0]

  it('adds the track to the playlists the DJ picked and takes it out of the ones the DJ dropped', () => {
    const { nml, outcomes } = applyTraktorEdits(
      DOC,
      [track({ path: '/m/a.mp3', wanted: [{ id: 'dnb', name: 'Drum & Bass' }], known: ['fri'] })],
      'HD',
    )
    expect(rows(nml, 'dnb')).toEqual(['a.mp3'])
    expect(rows(nml, 'fri')).toEqual(['|'])
    expect(outcome(outcomes)).toMatchObject({ applied: true, notices: [] })
  })

  it('keeps a playlist the DJ added in Traktor after opening the track, and says so', () => {
    const { nml, outcomes } = applyTraktorEdits(
      DOC,
      [track({ path: '/m/a.mp3', wanted: [], known: [] })],
      'HD',
    )
    expect(rows(nml, 'fri')).toEqual(['a.mp3', '|', 'a.mp3'])
    expect(outcome(outcomes)).toMatchObject({
      notices: [{ code: 'playlist-changed', track: 'B', playlist: 'Friday' }],
    })
  })

  it('finds the track by the file it was converted from while Traktor still names that one', () => {
    const { nml } = applyTraktorEdits(
      DOC,
      [
        track({
          path: '/m/b.flac',
          from: '/m/b.mp3',
          wanted: [{ id: 'dnb', name: 'Drum & Bass' }],
        }),
      ],
      'HD',
    )
    expect(rows(nml, 'dnb')).toEqual(['b.mp3'])
  })

  it('creates a playlist the DJ typed, at the top of the tree, and puts the track in it', () => {
    const { nml } = applyTraktorEdits(DOC, [track({ wanted: [{ name: 'Nueva' }] })], 'HD')
    const made = readTraktorTree(nml).find((n) => n.name === 'Nueva')
    expect(made?.kind).toBe('playlist')
    expect(rows(nml, made?.id ?? '')).toEqual(['b.mp3'])
  })

  it('says a playlist is gone instead of adding the track to nothing', () => {
    const { nml, outcomes } = applyTraktorEdits(
      DOC,
      [track({ wanted: [{ id: 'nope', name: 'Old set' }] })],
      'HD',
    )
    expect(nml).toBe(DOC)
    expect(outcome(outcomes)).toMatchObject({
      notices: [{ code: 'playlist-gone', track: 'B', playlist: 'Old set' }],
    })
  })

  const now = new Date(2026, 9, 28, 19, 30)
  const loveYa = rekordboxMetaFrom({
    ...emptyMetadata(),
    artist: 'Danny Gibson',
    title: 'Love Ya',
    album: 'Love Ya',
  })

  it('adds a converted track Traktor does not have yet and puts it in the playlist the DJ picked, as rekordbox does', () => {
    const { nml, outcomes } = applyTraktorEdits(
      DOC,
      [track({ path: '/m/z.flac', meta: loveYa, wanted: [{ id: 'dnb', name: 'Drum & Bass' }] })],
      'HD',
      now,
    )
    expect(outcome(outcomes)).toMatchObject({ applied: true, notices: [] })
    expect(rows(nml, 'dnb')).toEqual(['z.flac'])
    expect(nml).toContain('<COLLECTION ENTRIES="5">')
    const recent = readTraktorPlaylist(nml, RECENTLY_ADDED_ID, 'HD', now)
    expect(recent.map((e) => [e.path, e.preview?.title, e.preview?.artist])).toContainEqual([
      '/m/z.flac',
      'Love Ya',
      'Danny Gibson',
    ])
  })

  it('names the disk the way Traktor already does for the tracks next to it, VOLUMEID included, since only Traktor can work one out', () => {
    const { nml } = applyTraktorEdits(
      DOC,
      [track({ path: '/m/z.flac', meta: loveYa, wanted: [{ id: 'dnb', name: 'Drum & Bass' }] })],
      'HD',
      now,
    )
    expect(nml).toContain(
      '<LOCATION DIR="/:m/:" FILE="z.flac" VOLUME="HD" VOLUMEID="v"></LOCATION>',
    )
  })

  it('keeps a title with XML in it a title, not markup that would break the collection', () => {
    const meta = rekordboxMetaFrom({ ...emptyMetadata(), title: 'Drum & "Bass" <VIP>' })
    const { nml } = applyTraktorEdits(
      DOC,
      [track({ path: '/m/z.flac', meta, wanted: [{ id: 'dnb', name: 'Drum & Bass' }] })],
      'HD',
      now,
    )
    expect(readTraktorPlaylist(nml, 'dnb', 'HD').map((e) => e.preview?.title)).toEqual([
      'Drum & "Bass" <VIP>',
    ])
  })

  // Traktor on a Mac names a disk by its name, VOLUMEID too (every entry of a real Mac
  // collection with five disks does), so a disk the collection has no track on yet is named
  // the same way instead of refusing the tracks of a new drive or a NAS.
  it('adds a track on an external drive the collection has no track on, naming the disk by its name', () => {
    const { nml, outcomes } = applyTraktorEdits(
      DOC,
      [
        track({
          path: '/Volumes/USB/z.flac',
          meta: loveYa,
          wanted: [{ id: 'dnb', name: 'Drum & Bass' }],
        }),
      ],
      'HD',
      now,
      { USB: 'USB' },
    )
    expect(outcome(outcomes)).toMatchObject({ applied: true, notices: [] })
    expect(nml).toContain(
      '<LOCATION DIR="/:" FILE="z.flac" VOLUME="USB" VOLUMEID="USB"></LOCATION>',
    )
    expect(readTraktorPlaylist(nml, 'dnb', 'HD').map((e) => e.path)).toEqual([
      '/Volumes/USB/z.flac',
    ])
  })

  it('adds a track on a NAS share under the share’s mount name, as an external drive', () => {
    const { nml } = applyTraktorEdits(
      DOC,
      [track({ path: '/Volumes/NoSuchNAS/Music/z.flac', meta: loveYa, add: true })],
      'HD',
      now,
      { NoSuchNAS: 'NoSuchNAS' },
    )
    expect(nml).toContain(
      '<LOCATION DIR="/:Music/:" FILE="z.flac" VOLUME="NoSuchNAS" VOLUMEID="NoSuchNAS"></LOCATION>',
    )
  })

  // The collection spells names composed: another spelling reads to Traktor as another disk.
  it('names a new disk composed though Finder hands its name decomposed', () => {
    const { nml } = applyTraktorEdits(
      DOC,
      [track({ path: '/Volumes/Cafe\u0301/z.flac', meta: loveYa, add: true })],
      'HD',
      now,
      { 'Cafe\u0301': 'Cafe\u0301' },
    )
    expect(nml).toContain('VOLUME="Caf\u00e9" VOLUMEID="Caf\u00e9"')
  })

  it('names the boot disk by its name when the collection has no track on it yet', () => {
    const { nml, outcomes } = applyTraktorEdits(
      DOC,
      [track({ path: '/Users/dj/z.flac', meta: loveYa, add: true })],
      'Macintosh HD',
      now,
    )
    expect(outcome(outcomes)).toMatchObject({ applied: true })
    expect(nml).toContain(
      '<LOCATION DIR="/:Users/:dj/:" FILE="z.flac" VOLUME="Macintosh HD" VOLUMEID="Macintosh HD"></LOCATION>',
    )
  })

  // macOS mounts a second disk named USB, or one behind a stale folder, as «USB 1»: an entry
  // under the mount's name is lost in Traktor when the disk mounts as /Volumes/USB again.
  // The entry is found again the way Traktor names it: looked up by the mount folder, it was
  // written yet reported unwritten, left out of its playlist, and added again on every run.
  it('adds a track on a disk mounted under another folder name once, under the volume name, into its playlist', () => {
    const doc = DOC.replace(
      'FILE="c.mp3" VOLUME="HD" VOLUMEID="v"',
      'FILE="c.mp3" VOLUME="USB" VOLUMEID="a1b2"',
    )
    const onUsb1 = () =>
      track({
        path: '/Volumes/USB 1/z.flac',
        meta: loveYa,
        add: true,
        wanted: [{ id: 'dnb', name: 'Drum & Bass' }],
      })
    const first = applyTraktorEdits(doc, [onUsb1()], 'HD', now, { 'USB 1': 'USB' })
    expect(outcome(first.outcomes)).toMatchObject({ applied: true, notices: [] })
    expect(first.nml).toContain('FILE="z.flac" VOLUME="USB" VOLUMEID="a1b2"')
    expect(first.nml).not.toContain('USB 1')
    expect(rows(first.nml, 'dnb')).toEqual(['z.flac'])
    expect(first.added).toEqual(['/Volumes/USB 1/z.flac'])
    const second = applyTraktorEdits(first.nml, [onUsb1()], 'HD', now, { 'USB 1': 'USB' })
    expect(outcome(second.outcomes)).toMatchObject({ applied: true })
    expect(second.nml.match(/FILE="z\.flac"/g)).toHaveLength(1)
    expect(rows(second.nml, 'dnb')).toEqual(['z.flac'])
  })

  it('finds a track Traktor already has on a disk reached through another mount folder, and adds no second entry', () => {
    const doc = DOC.replace(
      'DIR="/:m/:" FILE="c.mp3" VOLUME="HD" VOLUMEID="v"',
      'DIR="/:m/:" FILE="c.mp3" VOLUME="USB" VOLUMEID="a1b2"',
    )
    const { nml, outcomes } = applyTraktorEdits(
      doc,
      [
        track({
          path: '/Volumes/USB 1/m/c.mp3',
          meta: loveYa,
          add: true,
          wanted: [{ id: 'dnb', name: 'Drum & Bass' }],
        }),
      ],
      'HD',
      now,
      { 'USB 1': 'USB' },
    )
    expect(outcome(outcomes)).toMatchObject({ applied: true })
    expect(nml.match(/FILE="c\.mp3"/g)).toHaveLength(1)
    expect(rows(nml, 'dnb')).toEqual(['c.mp3'])
  })

  // macOS lists the boot disk in /Volumes as a link to /: through it a track is the one Traktor
  // has on the boot disk, not a new disk's.
  it('finds a track reached through the boot disk’s link in /Volumes as the one Traktor has at home', () => {
    const { nml, outcomes } = applyTraktorEdits(
      DOC,
      [
        track({
          path: '/Volumes/HD/m/c.mp3',
          meta: loveYa,
          add: true,
          wanted: [{ id: 'dnb', name: 'Drum & Bass' }],
        }),
      ],
      'HD',
      now,
      { HD: 'HD' },
    )
    expect(outcome(outcomes)).toMatchObject({ applied: true })
    expect(nml.match(/FILE="c\.mp3"/g)).toHaveLength(1)
    expect(rows(nml, 'dnb')).toEqual(['c.mp3'])
  })

  // The boot disk's name is by definition the folder in /Volumes that links to /: no disk
  // name needs reading for it, and a track there with tags was added a second time.
  it('finds a track reached through the boot disk’s link with no disk name read', () => {
    const { nml, outcomes } = applyTraktorEdits(
      DOC,
      [track({ path: '/Volumes/HD/m/c.mp3', meta: loveYa, add: true })],
      'HD',
      now,
      {},
    )
    expect(outcome(outcomes)).toMatchObject({ applied: true })
    expect(nml.match(/FILE="c\.mp3"/g)).toHaveLength(1)
  })

  // A guessed name is a disk Traktor does not know: the track is refused for its disk.
  it('refuses a track on a disk whose volume name could not be read, for its disk', () => {
    const { nml, outcomes } = applyTraktorEdits(
      DOC,
      [track({ path: '/Volumes/USB 1/z.flac', meta: loveYa, add: true })],
      'HD',
      now,
      {},
    )
    expect(outcome(outcomes)).toMatchObject({
      applied: false,
      notices: [{ code: 'disk-unknown' }],
    })
    expect(nml).toBe(DOC)
  })

  // A disk that did not say its name in time is neither unknown nor guessed: the DJ is told
  // it did not answer, in the plan's words.
  it('refuses a track on a disk that did not answer, for that', () => {
    const { nml, outcomes } = applyTraktorEdits(
      DOC,
      [track({ path: '/Volumes/NAS/z.flac', meta: loveYa, add: true })],
      'HD',
      now,
      {},
      ['NAS'],
    )
    expect(outcome(outcomes)).toMatchObject({
      applied: false,
      notices: [{ code: 'disk-not-answering' }],
    })
    expect(nml).toBe(DOC)
  })

  it('keeps copying the id of a disk the collection already names', () => {
    const doc = DOC.replace(
      'FILE="c.mp3" VOLUME="HD" VOLUMEID="v"',
      'FILE="c.mp3" VOLUME="USB" VOLUMEID="a1b2"',
    )
    const { nml } = applyTraktorEdits(
      doc,
      [track({ path: '/Volumes/USB/z.flac', meta: loveYa, add: true })],
      'HD',
      now,
    )
    expect(nml).toContain('FILE="z.flac" VOLUME="USB" VOLUMEID="a1b2"')
  })

  it('adds a track on a Windows drive under that drive letter', () => {
    const doc = DOC.replace(/VOLUME="HD" VOLUMEID="v"/g, 'VOLUME="X:" VOLUMEID="w"').replace(
      /HD\/:m/g,
      'X:/:m',
    )
    const { nml } = applyTraktorEdits(
      doc,
      [
        track({
          path: 'X:\\m\\z.flac',
          meta: loveYa,
          wanted: [{ id: 'dnb', name: 'Drum & Bass' }],
        }),
      ],
      'HD',
      now,
    )
    expect(nml).toContain(
      '<LOCATION DIR="/:m/:" FILE="z.flac" VOLUME="X:" VOLUMEID="w"></LOCATION>',
    )
    expect(readTraktorPlaylist(nml, 'dnb', 'HD').map((e) => e.path)).toEqual(['X:\\m\\z.flac'])
  })

  it('adds the entry after the ones a real Traktor Pro 4 collection holds, leaving theirs as they were', () => {
    const real = readFileSync(
      join(import.meta.dirname, 'fixtures', 'traktor-pro-4-collection.nml'),
      'utf8',
    )
    const doc = real.replace(
      '</NML>',
      '<PLAYLISTS><NODE TYPE="FOLDER" NAME="$ROOT"><SUBNODES COUNT="1">\n<NODE TYPE="PLAYLIST" NAME="Bases"><PLAYLIST ENTRIES="0" TYPE="LIST" UUID="bases"></PLAYLIST>\n</NODE>\n</SUBNODES>\n</NODE>\n</PLAYLISTS>\n</NML>',
    )
    const { nml, outcomes } = applyTraktorEdits(
      doc,
      [
        track({
          path: 'X:\\Music Library\\Love Ya.flac',
          meta: loveYa,
          wanted: [{ id: 'bases', name: 'Bases' }],
        }),
      ],
      'Macintosh HD',
      now,
    )
    expect(outcome(outcomes)).toMatchObject({ applied: true })
    const before = doc.slice(doc.indexOf('<ENTRY'), doc.indexOf('</COLLECTION>'))
    expect(nml).toContain(before)
    expect(nml).toContain('<COLLECTION ENTRIES="6">')
    expect(readTraktorPlaylist(nml, 'bases', 'Macintosh HD').map((e) => e.path)).toEqual([
      'X:\\Music Library\\Love Ya.flac',
    ])
  })

  it('adds no entry to a collection with no playlist tree, since the track could go in no playlist', () => {
    const bare = DOC.slice(0, DOC.indexOf('<PLAYLISTS>')) + DOC.slice(DOC.indexOf('<INDEXING>'))
    const { nml } = applyTraktorEdits(
      bare,
      [track({ path: '/m/z.flac', meta: loveYa, wanted: [{ name: 'Nueva' }] })],
      'HD',
      now,
    )
    expect(nml).toBe(bare)
  })

  it('adds a new ENTRY for an add op with no playlists, so the DJ finds the track in Traktor', () => {
    const { nml, outcomes } = applyTraktorEdits(
      DOC,
      [track({ path: '/m/z.flac', meta: loveYa, wanted: [], known: [], add: true })],
      'HD',
      now,
    )
    expect(nml).toContain('<COLLECTION ENTRIES="5">')
    expect(nml).toContain(
      '<LOCATION DIR="/:m/:" FILE="z.flac" VOLUME="HD" VOLUMEID="v"></LOCATION>',
    )
    expect(outcome(outcomes)).toMatchObject({ applied: true, notices: [] })
  })

  const adds = (count: number) =>
    Array.from({ length: count }, (_, i) =>
      track({ path: `/m/new ${i}.flac`, meta: loveYa, wanted: [], known: [], add: true }),
    )

  // A transfer adds thousands of tracks in one batch: reading the whole collection again for
  // each one made 8.000 take minutes with Surco frozen.
  it('reads the collection the same number of times for forty new tracks as for two', () => {
    const spies = [vi.mocked(findEntries), vi.mocked(volumeOf), vi.mocked(parsePlaylists)]
    const passes = (count: number): number => {
      for (const spy of spies) spy.mockClear()
      applyTraktorEdits(DOC, adds(count), 'HD', now)
      return spies.reduce((sum, spy) => sum + spy.mock.calls.length, 0)
    }
    expect(passes(40)).toBe(passes(2))
  })

  it('adds a batch of new tracks exactly as it adds them one at a time, a file named twice only once', () => {
    const ops = [...adds(2), track({ path: '/m/new 0.flac', meta: loveYa, add: true })]
    const together = applyTraktorEdits(DOC, ops, 'HD', now)
    const oneByOne = ops.reduce((doc, op) => applyTraktorEdits(doc, [op], 'HD', now).nml, DOC)
    expect(together.nml).toBe(oneByOne)
    expect(together.nml).toContain('<COLLECTION ENTRIES="6">')
    expect(together.added).toEqual(['/m/new 0.flac', '/m/new 1.flac'])
    expect([...together.outcomes.values()].every((o) => o.applied)).toBe(true)
  })

  it('leaves a track Traktor already has untouched for an add op, so none of its playlists are lost', () => {
    const doc = DOC.replace(
      '<PLAYLIST ENTRIES="0" TYPE="LIST" UUID="dnb"></PLAYLIST>',
      `<PLAYLIST ENTRIES="1" TYPE="LIST" UUID="dnb">\n${playlistRow('HD/:m/:a.mp3')}\n</PLAYLIST>`,
    )
    const { nml, outcomes } = applyTraktorEdits(
      doc,
      [track({ path: '/m/a.mp3', meta: loveYa, wanted: [], known: [], add: true })],
      'HD',
      now,
    )
    expect(nml).toBe(doc)
    expect(outcome(outcomes)).toMatchObject({ applied: true, notices: [] })
  })

  // On Windows Traktor names a drive by an id only it works out, so a drive it does not know
  // yet is refused, as is a network path, which names no drive at all.
  it('says the track was not added when Traktor does not know its Windows drive', () => {
    const { nml, outcomes } = applyTraktorEdits(
      DOC,
      [track({ path: 'D:\\m\\z.flac', meta: loveYa, wanted: [], known: [], add: true })],
      '',
      now,
    )
    expect(nml).toBe(DOC)
    expect(outcome(outcomes)).toMatchObject({
      applied: false,
      notices: [{ code: 'disk-unknown', track: 'B' }],
    })
  })

  it('says the track was not added for a Windows network path', () => {
    const { nml, outcomes } = applyTraktorEdits(
      DOC,
      [track({ path: '\\\\nas\\m\\z.flac', meta: loveYa, wanted: [], known: [], add: true })],
      '',
      now,
    )
    expect(nml).toBe(DOC)
    expect(outcome(outcomes)).toMatchObject({
      applied: false,
      notices: [{ code: 'disk-unknown', track: 'B' }],
    })
  })

  it('writes nothing for a track Traktor does not have, and says so', () => {
    const { nml, outcomes } = applyTraktorEdits(
      DOC,
      [track({ path: '/m/z.mp3', wanted: [{ id: 'dnb', name: 'Drum & Bass' }] })],
      'HD',
    )
    expect(nml).toBe(DOC)
    expect(outcome(outcomes)).toMatchObject({
      applied: false,
      notices: [{ code: 'not-in-library', track: 'B' }],
    })
  })
})

describe('moving a node', () => {
  it('moves a playlist into a folder before the child it was dropped on, recounting both parents', () => {
    const { nml, outcomes } = run(
      op({ kind: 'moveNode', playlistId: 'dnb', parentId: 'folder:Sets', beforeId: 'fri' }, 'dnb'),
    )
    expect([...outcomes.values()][0].applied).toBe(true)
    expect(readTraktorTree(nml).map((n) => n.name)).toEqual(['Preparation', 'Sets', 'Sets'])
    expect(nodeById(parsePlaylists(nml), 'folder:Sets')?.children.map((c) => c.name)).toEqual([
      'Drum & Bass',
      'Friday',
      'Top',
    ])
    expect(nml).toContain('<NODE TYPE="FOLDER" NAME="$ROOT"><SUBNODES COUNT="3">')
    expect(nml).toContain('<NODE TYPE="FOLDER" NAME="Sets"><SUBNODES COUNT="3">')
    expect(outsidePlaylists(nml)).toBe(outsidePlaylists(DOC))
  })

  it('sorts the children of a folder, leaving in its place one the order does not name', () => {
    const ids = (doc: string) => nodeById(parsePlaylists(doc), 'root')?.children.map((c) => c.id)
    expect(ids(DOC)).toEqual(['prep', 'folder:Sets', 'folder:Sets#2', 'dnb'])
    const { nml } = run(
      op({ kind: 'sortNodes', parentId: 'root', ids: ['gone', 'dnb', 'folder:Sets#2'] }),
    )
    expect(ids(nml)).toEqual(['prep', 'folder:Sets', 'dnb', 'folder:Sets#2'])
    expect(outsidePlaylists(nml)).toBe(outsidePlaylists(DOC))
  })

  it('moves a folder with everything inside it to the end of the root', () => {
    const { nml } = run(
      op(
        { kind: 'moveNode', playlistId: 'folder:Sets', parentId: 'root', beforeId: null },
        'folder:Sets',
      ),
    )
    expect(readTraktorTree(nml).map((n) => n.name)).toEqual([
      'Preparation',
      'Sets',
      'Drum & Bass',
      'Sets',
    ])
    expect(rows(nml, 'fri')).toEqual(['a.mp3', '|', 'a.mp3'])
  })

  it('lets a playlist land before one of Traktor’s own, which are ordinary root nodes', () => {
    const { nml } = run(
      op({ kind: 'moveNode', playlistId: 'dnb', parentId: 'root', beforeId: 'prep' }, 'dnb'),
    )
    expect(readTraktorTree(nml).map((n) => n.name)).toEqual([
      'Drum & Bass',
      'Preparation',
      'Sets',
      'Sets',
    ])
  })

  it('refuses to move Traktor’s own playlists, a folder into itself or its children, and onto a target that is not there', () => {
    const refused = (edit: RekordboxPlaylistEdit) => [...run(op(edit)).outcomes.values()][0]
    expect(
      refused({ kind: 'moveNode', playlistId: 'prep', parentId: 'folder:Sets', beforeId: null }),
    ).toMatchObject({ applied: false, reason: 'stale' })
    expect(
      refused({
        kind: 'moveNode',
        playlistId: 'folder:Sets#2',
        parentId: 'folder:Sets#2/Old',
        beforeId: null,
      }),
    ).toMatchObject({ applied: false, reason: 'stale' })
    expect(
      refused({
        kind: 'moveNode',
        playlistId: 'folder:Sets#2',
        parentId: 'folder:Sets#2',
        beforeId: null,
      }),
    ).toMatchObject({ applied: false, reason: 'stale' })
    expect(
      refused({ kind: 'moveNode', playlistId: 'dnb', parentId: 'folder:Sets', beforeId: 'nope' }),
    ).toMatchObject({ applied: false, reason: 'stale' })
    expect(
      refused({ kind: 'moveNode', playlistId: 'dnb', parentId: 'fri', beforeId: null }),
    ).toMatchObject({ applied: false, reason: 'stale' })
  })

  it('reorders inside the same parent, forward and backward, and keeps a move to its own place', () => {
    const labels = (nml: string) =>
      parsePlaylists(nml)?.root.children.map((c) =>
        c.kind === 'folder' ? `${c.name}${c.children.length}` : c.name,
      )
    const moved = (edit: RekordboxPlaylistEdit, id: string) => labels(run(op(edit, id)).nml)
    expect(
      moved(
        { kind: 'moveNode', playlistId: 'folder:Sets', parentId: 'root', beforeId: 'dnb' },
        'folder:Sets',
      ),
    ).toEqual(['Preparation', 'Sets1', 'Sets2', 'Drum & Bass'])
    expect(
      moved(
        { kind: 'moveNode', playlistId: 'folder:Sets#2', parentId: 'root', beforeId: 'prep' },
        'folder:Sets#2',
      ),
    ).toEqual(['Sets1', 'Preparation', 'Sets2', 'Drum & Bass'])
    expect(
      moved(
        { kind: 'moveNode', playlistId: 'dnb', parentId: 'root', beforeId: 'folder:Sets' },
        'dnb',
      ),
    ).toEqual(['Preparation', 'Drum & Bass', 'Sets2', 'Sets1'])
    const same = run(
      op({ kind: 'moveNode', playlistId: 'dnb', parentId: 'root', beforeId: null }, 'dnb'),
    )
    expect([...same.outcomes.values()][0].applied).toBe(true)
    expect(labels(same.nml)).toEqual(['Preparation', 'Sets2', 'Sets1', 'Drum & Bass'])
  })

  it('refuses a node dropped before itself and leaves the NML untouched', () => {
    const { nml, outcomes } = run(
      op({ kind: 'moveNode', playlistId: 'dnb', parentId: 'root', beforeId: 'dnb' }, 'dnb'),
      op({ kind: 'moveNode', playlistId: 'fri', parentId: 'folder:Sets', beforeId: 'fri' }, 'fri'),
    )
    expect([...outcomes.values()]).toMatchObject([
      { applied: false, reason: 'stale' },
      { applied: false, reason: 'stale' },
    ])
    expect(nml).toBe(DOC)
  })

  it('refuses the move when the DJ changed the node since', () => {
    const changed = {
      ...op({ kind: 'moveNode', playlistId: 'dnb', parentId: 'root', beforeId: null }, 'dnb'),
      stamps: { dnb: 1 },
    }
    expect([...run(changed).outcomes.values()][0]).toMatchObject({
      applied: false,
      reason: 'stale',
    })
  })
})

describe("two playlists sharing a UUID, as when a DJ imports a friend's NML twice", () => {
  const TWINS = DOC.replace('UUID="dnb"', 'UUID="fri"')
  const idOf = (name: string) => {
    const walk = (nodes: ReturnType<typeof readTraktorTree>): string | undefined =>
      nodes.map((n) => (n.name === name ? n.id : walk(n.children ?? []))).find(Boolean)
    return walk(readTraktorTree(TWINS)) as string
  }

  it('gives each its own id, the first keeping the UUID so nothing chosen before moves', () => {
    expect(idOf('Friday')).toBe('fri')
    expect(idOf('Drum & Bass')).not.toBe('fri')
  })

  it('reads the tracks of the playlist asked for, never those of its twin', () => {
    expect(rows(TWINS, idOf('Drum & Bass'))).toEqual([])
    expect(rows(TWINS, idOf('Friday'))).toEqual(['a.mp3', '|', 'a.mp3'])
  })

  it('writes into the playlist asked for and leaves its twin as it was', () => {
    const target = idOf('Drum & Bass')
    const { nml } = applyTraktorEdits(
      TWINS,
      [
        {
          id: 'twin',
          kind: 'edit',
          edit: { kind: 'add', playlistId: target, tracks: [{ paths: ['/m/b.mp3'] }] },
          stamps: { [target]: traktorStamps(TWINS)[target] },
          label: 'x',
        },
      ],
      'HD',
    )
    expect(rows(nml, idOf('Drum & Bass'))).toEqual(['b.mp3'])
    expect(rows(nml, 'fri')).toEqual(['a.mp3', '|', 'a.mp3'])
  })
})

describe("the separator between Matching's blocks in a new playlist", () => {
  const SURCO = '/sep/Surco separator.mp3'
  const surcoFacts: ContentFacts = {
    path: SURCO,
    fileType: 1,
    fileSize: 41_000,
    inode: '1',
    createdMs: 0,
    durationSec: 1.04,
    sampleRate: 44_100,
    bitDepth: 16,
    bitRateKbps: 320,
    meta: rekordboxMetaFrom(emptyMetadata()),
  }
  const WITHOUT_OWN = DOC.replace(track('sep.mp3', '', '1'), track('sep.mp3', 'Intro'))
  const blocks: RekordboxPlaylistEdit = {
    kind: 'create',
    parentId: 'root',
    name: 'Bolo',
    folder: false,
    tracks: [
      { separator: true, paths: [] },
      { paths: ['/m/a.mp3'] },
      { separator: true, paths: [] },
      { paths: ['/m/b.mp3'] },
      { separator: true, paths: [] },
      { separator: true, paths: [] },
      { paths: ['/elsewhere/z.mp3'] },
      { paths: ['/m/c.mp3'] },
      { separator: true, paths: [] },
    ],
  }
  const create = (doc: string, separator?: ContentFacts) =>
    applyTraktorEdits(
      doc,
      [{ id: `c${++n}`, kind: 'edit', edit: blocks, stamps: {}, ...(separator && { separator }) }],
      'HD',
    )
  const files = (doc: string, id: string) =>
    readTraktorPlaylist(doc, id, 'HD').map(
      (e) => `${e.separator ? '|' : ''}${e.path?.split('/').pop()}`,
    )
  const created = (outcomes: Map<string, { createdId?: string }>) =>
    [...outcomes.values()][0].createdId as string
  const surcoEntries = (doc: string) => doc.split('FILE="Surco separator.mp3"').length - 1

  it("puts the DJ's own separator between the blocks and leaves Surco's out of the collection", () => {
    const { nml, outcomes, added } = create(DOC, surcoFacts)
    expect(files(nml, created(outcomes))).toEqual([
      'a.mp3',
      '|sep.mp3',
      'b.mp3',
      '|sep.mp3',
      'c.mp3',
    ])
    expect([...outcomes.values()][0]).toMatchObject({
      applied: true,
      report: { added: 3, already: 0, notInCollection: 1, ambiguous: 0 },
    })
    expect(surcoEntries(nml)).toBe(0)
    expect(added).toEqual([])
  })

  // Traktor knows a separator by its blank title and a playtime of a second or two, so the
  // entry Surco adds must carry both or the DJ sees a silent nameless track instead of a break.
  it("adds Surco's separator to a collection without one and puts it between the blocks", () => {
    const { nml, outcomes, added } = create(WITHOUT_OWN, surcoFacts)
    expect(files(nml, created(outcomes))).toEqual([
      'a.mp3',
      '|Surco separator.mp3',
      'b.mp3',
      '|Surco separator.mp3',
      'c.mp3',
    ])
    expect([...outcomes.values()][0]).toMatchObject({
      applied: true,
      report: { added: 3, already: 0, notInCollection: 1, ambiguous: 0 },
    })
    expect(surcoEntries(nml)).toBe(1)
    expect(nml).toContain('<COLLECTION ENTRIES="5">')
    expect(nml).toMatch(/<INFO[^>]* PLAYTIME="1"/)
    expect(added).toEqual([SURCO])
  })

  it("adds Surco's separator to the collection once, even when no playlist holds it any more", () => {
    const first = create(WITHOUT_OWN, surcoFacts)
    const emptied = applyTraktorEdits(
      first.nml,
      [
        {
          id: `d${++n}`,
          kind: 'edit',
          edit: { kind: 'delete', playlistId: created(first.outcomes) },
          stamps: {},
        },
      ],
      'HD',
    ).nml
    const again = create(emptied, surcoFacts)
    expect(surcoEntries(again.nml)).toBe(1)
    expect(again.added).toEqual([])
    expect(files(again.nml, created(again.outcomes))).toContain('|Surco separator.mp3')
  })

  it("inserts Surco's separator where the DJ asks in a collection without one of its own", () => {
    const insert: EditOp = {
      id: `i${++n}`,
      kind: 'edit',
      edit: { kind: 'insertSeparator', playlistId: 'fri', beforeLinkId: 'fri:2:HD/:m/:a.mp3' },
      stamps: {},
      separator: surcoFacts,
    }
    const { nml, outcomes } = applyTraktorEdits(WITHOUT_OWN, [insert], 'HD')
    expect([...outcomes.values()][0]).toMatchObject({ applied: true })
    expect(files(nml, 'fri')).toEqual(['a.mp3', 'sep.mp3', '|Surco separator.mp3', 'a.mp3'])
    const { separator: _, ...bare } = insert
    expect([...applyTraktorEdits(WITHOUT_OWN, [bare], 'HD').outcomes.values()][0]).toMatchObject({
      applied: false,
      reason: 'no-separator',
    })
  })

  // An edit that no longer applies writes nothing, so Surco's file must not land in the
  // collection on its own, nor cost the DJ a closed Traktor for an entry no list holds.
  it("leaves Surco's separator out of the collection for an edit that no longer applies", () => {
    const gone: EditOp[] = [
      {
        id: `g${++n}`,
        kind: 'edit',
        edit: { kind: 'insertSeparator', playlistId: 'fri', beforeLinkId: 'fri:9:HD/:m/:z.mp3' },
        stamps: {},
        separator: surcoFacts,
      },
      {
        id: `g${++n}`,
        kind: 'edit',
        edit: { ...blocks, parentId: 'folder:Gone' },
        stamps: {},
        separator: surcoFacts,
      },
    ]
    const { nml, outcomes, added } = applyTraktorEdits(WITHOUT_OWN, gone, 'HD')
    expect([...outcomes.values()].map((o) => o.applied)).toEqual([false, false])
    expect(nml).toBe(WITHOUT_OWN)
    expect(added).toEqual([])
  })

  // A blank second the DJ made is their separator whether or not a list holds it yet; adding
  // Surco's beside it would leave them two.
  // A blank second no playlist holds may be an untagged sample or a broken file: only one the
  // DJ has put between tracks is taken for theirs.
  it("takes Surco's separator over a blank second no playlist holds, and the DJ's once one does", () => {
    const unused = WITHOUT_OWN.replace(
      '<COLLECTION ENTRIES="4">',
      '<COLLECTION ENTRIES="5">',
    ).replace('</COLLECTION>', `${track('pause.mp3', '', '1')}\n</COLLECTION>`)
    const first = create(unused, surcoFacts)
    expect(files(first.nml, created(first.outcomes))).toEqual([
      'a.mp3',
      '|Surco separator.mp3',
      'b.mp3',
      '|Surco separator.mp3',
      'c.mp3',
    ])
    expect(first.added).toEqual([SURCO])
    const used = unused.replace(playlistRow('HD/:m/:sep.mp3'), playlistRow('HD/:m/:pause.mp3'))
    const second = create(used, surcoFacts)
    expect(files(second.nml, created(second.outcomes))).toEqual([
      'a.mp3',
      '|pause.mp3',
      'b.mp3',
      '|pause.mp3',
      'c.mp3',
    ])
    expect(surcoEntries(second.nml)).toBe(0)
    expect(second.added).toEqual([])
  })

  // Traktor names a file by its disk; on a Mac whose start-up disk the collection has never
  // seen, Surco's folder has no name Traktor would understand.
  it('creates the playlist without separators and says why when Surco’s cannot be added', () => {
    const onExternal: RekordboxPlaylistEdit = {
      ...blocks,
      tracks: [
        { paths: ['/Volumes/HD/m/a.mp3'] },
        { separator: true, paths: [] },
        { paths: ['/Volumes/HD/m/b.mp3'] },
      ],
    }
    const { nml, outcomes, warnings } = applyTraktorEdits(
      WITHOUT_OWN,
      [{ id: `x${++n}`, kind: 'edit', edit: onExternal, stamps: {}, separator: surcoFacts }],
      'Macintosh HD',
    )
    const outcome = [...outcomes.values()][0]
    expect(outcome).toMatchObject({ applied: true, report: { added: 2 } })
    expect(readTraktorPlaylist(nml, outcome.createdId as string, 'Macintosh HD')).toHaveLength(2)
    expect(surcoEntries(nml)).toBe(0)
    expect(warnings).toEqual([
      expect.stringMatching(/without separators: Surco's could not be added/),
    ])
  })

  // Matching sends a track shared by two pairs once in each block; with the break between
  // them gone, the second copy would play right after the first.
  it('puts a track shared by two blocks once where their break is lost, but keeps a repeat the DJ asked for back to back', () => {
    const shared: RekordboxPlaylistEdit = {
      ...blocks,
      repeats: true,
      tracks: [
        { paths: ['/m/a.mp3'] },
        { paths: ['/m/b.mp3'] },
        { separator: true, paths: [] },
        { paths: ['/m/b.mp3'] },
        { paths: ['/m/c.mp3'] },
        { paths: ['/m/c.mp3'] },
      ],
    }
    const { nml, outcomes } = applyTraktorEdits(
      WITHOUT_OWN,
      [{ id: `x${++n}`, kind: 'edit', edit: shared, stamps: {} }],
      'HD',
    )
    expect(files(nml, created(outcomes))).toEqual(['a.mp3', 'b.mp3', 'c.mp3', 'c.mp3'])
    expect([...outcomes.values()][0]).toMatchObject({ report: { added: 4 } })
  })

  it('puts a track shared by two blocks once where their break is lost, though a track the collection lacks stands between them', () => {
    const shared: RekordboxPlaylistEdit = {
      ...blocks,
      repeats: true,
      tracks: [
        { paths: ['/m/a.mp3'] },
        { paths: ['/m/b.mp3'] },
        { separator: true, paths: [] },
        { paths: ['/elsewhere/z.mp3'] },
        { paths: ['/m/b.mp3'] },
        { paths: ['/m/c.mp3'] },
      ],
    }
    const { nml, outcomes } = applyTraktorEdits(
      WITHOUT_OWN,
      [{ id: `x${++n}`, kind: 'edit', edit: shared, stamps: {} }],
      'HD',
    )
    expect(files(nml, created(outcomes))).toEqual(['a.mp3', 'b.mp3', 'c.mp3'])
  })

  // The IPC sends no file when it saw a separator of the DJ's own; if there is none by the
  // time the edit applies, the DJ still learns why.
  it('creates the playlist without separators and says why when no separator came with it', () => {
    const { nml, outcomes, warnings } = create(WITHOUT_OWN)
    expect(files(nml, created(outcomes))).toEqual(['a.mp3', 'b.mp3', 'c.mp3'])
    expect(warnings).toEqual([
      expect.stringMatching(/without separators: the collection has no separator/),
    ])
    expect(create(DOC).warnings).toEqual([])
  })
})
