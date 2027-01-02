import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyMetadata } from '../shared/metadata'
import { listCopies } from './libraryHistory'
import { restoreCopy } from './libraryRestore'
import type { ContentFacts } from './rekordboxContentAdd'
import { openRekordboxDb, trackFinder } from './rekordboxDb'
import { playlistXmlPath, withNodeTimestamp } from './rekordboxMasterXml'
import { rekordboxMetaFrom } from './rekordboxMetadata'
import {
  ORGANISE_FIXTURE,
  type PlaylistFixture,
  TWIN_PATHS,
  writeRekordboxPlaylistFixture,
} from './rekordboxPlaylistsFixture'
import { createRekordboxQueue } from './rekordboxQueue'
import type { EditOp, TrackOp } from './rekordboxQueueOps'
import { createSessionBackup } from './rekordboxSessionBackup'

vi.mock('./rekordboxProcess', () => ({ isRekordboxRunning: vi.fn(async () => false) }))
vi.mock('./rekordboxDb', async (importOriginal) => {
  const real = await importOriginal<typeof import('./rekordboxDb')>()
  return { ...real, trackFinder: vi.fn(real.trackFinder) }
})

import { applyRekordboxBatch } from './rekordboxPlaylistWrite'

const NOW = new Date('2026-10-18T19:00:00.000Z')
let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'surco-rbtrack-'))
})

async function collection(over: Partial<PlaylistFixture> = {}): Promise<string> {
  const path = join(dir, 'master.db')
  writeRekordboxPlaylistFixture(path, { ...ORGANISE_FIXTURE, xml: true, ...over })
  return path
}

const deps = () => ({
  ensureClosed: vi.fn(async () => true),
  sessionBackup: vi.fn(async () => {}),
  now: () => NOW,
  ...TWIN_PATHS,
})

async function newFile(name: string): Promise<string> {
  const path = join(dir, name)
  await writeFile(path, Buffer.alloc(100))
  return path
}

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

function op(over: Partial<TrackOp>): TrackOp {
  return {
    id: 't',
    kind: 'track',
    path: '/Volumes/NoSuchNAS/Music/Gowan.wav',
    label: 'Bam Bam',
    facts: null,
    wanted: [],
    known: [],
    stamps: { '2000': 1767225600000, '3000': 1767225600000 },
    ...over,
  }
}

function read<T>(path: string, sql: string, ...args: string[]): T[] {
  const db = openRekordboxDb(path, { readonly: true })
  if (!db) throw new Error('did not open')
  try {
    return db.prepare(sql).all(...args) as T[]
  } finally {
    db.close()
  }
}

const contentsOf = (path: string, playlistId: string) =>
  read<{ ContentID: string }>(
    path,
    'SELECT ContentID FROM djmdSongPlaylist WHERE PlaylistID = ? ORDER BY TrackNo',
    playlistId,
  ).map((r) => r.ContentID)

const named = (path: string, name: string) =>
  read<{ ID: string; ParentID: string }>(
    path,
    'SELECT ID, ParentID FROM djmdPlaylist WHERE Name = ?',
    name,
  )

describe('track operations', () => {
  it('adds a new track to the collection, to an existing playlist and to a new one', async () => {
    const path = await collection()
    const file = await newFile('Bam Bam.wav')
    const result = await applyRekordboxBatch(
      path,
      [
        op({
          path: file,
          facts: facts(file),
          wanted: [{ id: '3000', name: 'House' }, { name: 'Bolos' }],
        }),
      ],
      deps(),
    )
    const entry = result.ok ? result.outcomes[0].contentId : undefined
    expect(result.ok && result.outcomes[0]).toMatchObject({ applied: true, notices: [] })
    expect(contentsOf(path, '3000')).toEqual(['102', '110', entry])
    const [bolos] = named(path, 'Bolos')
    expect(bolos.ParentID).toBe('root')
    expect(contentsOf(path, bolos.ID)).toEqual([entry])
    const xml = await readFile(join(dir, 'masterPlaylists6.xml'), 'utf8')
    expect(xml).toContain(`Id="${BigInt(bolos.ID).toString(16).toUpperCase()}" ParentId="0"`)
    expect(xml).toMatch(new RegExp(`Id="BB8" [^>]*Timestamp="${NOW.getTime()}"`))
    expect(xml).toMatch(/Id="7D0" [^>]*Timestamp="1767225600000"/)
  })

  // A transfer adds thousands of tracks in one batch: indexing every file of the collection
  // again for each one held Surco still for seconds at 8.000.
  it('indexes the files of the collection as many times for twenty new tracks as for two', async () => {
    const indexes = async (count: number): Promise<number> => {
      dir = await mkdtemp(join(tmpdir(), 'surco-rbtrack-'))
      const path = await collection()
      const ops: TrackOp[] = []
      for (let i = 0; i < count; i++) {
        const file = await newFile(`New ${i}.wav`)
        ops.push(op({ id: `t${i}`, path: file, facts: facts(file), add: true }))
      }
      vi.mocked(trackFinder).mockClear()
      const result = await applyRekordboxBatch(path, ops, deps())
      expect(result.ok && result.outcomes.every((o) => o.applied)).toBe(true)
      return vi.mocked(trackFinder).mock.calls.length
    }
    expect(await indexes(20)).toBe(await indexes(2))
  })

  it('registers an add op with no playlists so a new track reaches the collection on its own', async () => {
    const path = await collection()
    const file = await newFile('Bam Bam.wav')
    const result = await applyRekordboxBatch(
      path,
      [op({ path: file, facts: facts(file), add: true })],
      deps(),
    )
    const entry = result.ok ? result.outcomes[0].contentId : undefined
    expect(result.ok && result.outcomes[0]).toMatchObject({ applied: true, notices: [] })
    expect(read(path, 'SELECT ID FROM djmdContent WHERE FolderPath = ?', file)).toEqual([
      { ID: entry },
    ])
    expect(
      read(path, 'SELECT ID FROM djmdSongPlaylist WHERE ContentID = ?', entry as string),
    ).toEqual([])
  })

  it('says a track op added the track when the collection did not have it', async () => {
    const path = await collection()
    const file = await newFile('Bam Bam.wav')
    const result = await applyRekordboxBatch(
      path,
      [op({ path: file, facts: facts(file), add: true })],
      deps(),
    )
    expect(result.ok && result.outcomes[0].added).toBe(true)
  })

  it('does not say so when the track was already in the collection', async () => {
    const path = await collection()
    const result = await applyRekordboxBatch(
      path,
      [op({ path: '/Volumes/NoSuchNAS/Music/Vacation.wav', add: true })],
      deps(),
    )
    expect(result.ok && result.outcomes[0].added).toBeUndefined()
  })

  it('leaves the playlists of a track rekordbox gained before an add op was applied untouched and silent', async () => {
    const path = await collection()
    const result = await applyRekordboxBatch(
      path,
      [op({ path: '/Volumes/NoSuchNAS/Music/Vacation.wav', add: true })],
      deps(),
    )
    expect(result.ok && result.outcomes[0]).toMatchObject({ applied: true, notices: [] })
    expect(contentsOf(path, '2000')).toContain('104')
  })

  it('reuses the entry rekordbox already has for the file so the cues and history on it survive', async () => {
    const path = await collection()
    const before = read(path, 'SELECT ID FROM djmdContent').length
    await applyRekordboxBatch(path, [op({ wanted: [{ id: '3000', name: 'House' }] })], deps())
    expect(read(path, 'SELECT ID FROM djmdContent')).toHaveLength(before)
    expect(contentsOf(path, '3000')).toEqual(['102', '110', '103'])
  })

  it('takes the track out of every link of the playlists it is no longer wanted in and keeps the entry', async () => {
    const path = await collection()
    await applyRekordboxBatch(
      path,
      [
        op({
          path: '/Volumes/NoSuchNAS/Music/Play This Song.wav',
          wanted: [{ id: '3000', name: 'House' }],
          known: ['2000', '3000'],
        }),
      ],
      deps(),
    )
    expect(contentsOf(path, '2000')).toEqual(['101', '109', '201', '109', '104'])
    expect(contentsOf(path, '3000')).toEqual(['102', '110'])
  })

  it('leaves alone a playlist rekordbox changed since the track was queued, and says so', async () => {
    const path = await collection()
    const result = await applyRekordboxBatch(
      path,
      [op({ wanted: [{ id: '3000', name: 'House' }], stamps: { '3000': 1 } })],
      deps(),
    )
    expect(result.ok && result.outcomes[0].notices).toEqual([
      { code: 'playlist-changed', track: 'Bam Bam', playlist: 'House' },
    ])
    expect(contentsOf(path, '3000')).toEqual(['102', '110'])
  })

  it('never removes the track from a playlist it joined in rekordbox after queueing', async () => {
    const path = await collection()
    const result = await applyRekordboxBatch(
      path,
      [
        op({
          path: '/Volumes/NoSuchNAS/Music/Play This Song.wav',
          wanted: [{ id: '3000', name: 'House' }],
          known: ['3000'],
        }),
      ],
      deps(),
    )
    expect(contentsOf(path, '2000')).toContain('102')
    expect(result.ok && result.outcomes[0].notices).toEqual([])
  })

  it('says a wanted playlist is gone and applies the rest', async () => {
    const path = await collection()
    const result = await applyRekordboxBatch(
      path,
      [
        op({
          wanted: [
            { id: '9999', name: 'Makina' },
            { id: '3000', name: 'House' },
          ],
        }),
      ],
      deps(),
    )
    expect(result.ok && result.outcomes[0].notices).toEqual([
      { code: 'playlist-gone', track: 'Bam Bam', playlist: 'Makina' },
    ])
    expect(contentsOf(path, '3000')).toContain('103')
  })

  it('skips a file the collection holds twice and says so', async () => {
    const path = await collection()
    const d = deps()
    const result = await applyRekordboxBatch(
      path,
      [op({ path: '/Users/dj/Music/Music/Ekkah.wav', wanted: [{ id: '3000', name: 'House' }] })],
      d,
    )
    expect(result).toEqual({
      ok: true,
      wrote: false,
      outcomes: [{ id: 't', applied: false, notices: [{ code: 'ambiguous', track: 'Bam Bam' }] }],
    })
    expect(d.ensureClosed).not.toHaveBeenCalled()
  })

  it('adds nothing for a file deleted before rekordbox closed', async () => {
    const path = await collection()
    const gone = join(dir, 'gone.wav')
    const result = await applyRekordboxBatch(
      path,
      [op({ path: gone, facts: facts(gone), wanted: [{ id: '3000', name: 'House' }] })],
      deps(),
    )
    expect(result.ok && result.outcomes[0]).toEqual({
      id: 't',
      applied: false,
      notices: [{ code: 'file-missing', track: 'Bam Bam' }],
    })
  })

  it('creates a new playlist name once per batch so two tracks converted together share it', async () => {
    const path = await collection()
    const a = await newFile('a.wav')
    const b = await newFile('b.wav')
    await applyRekordboxBatch(
      path,
      [
        op({ id: 'a', path: a, facts: facts(a), wanted: [{ name: 'Bolos' }] }),
        op({
          id: 'b',
          path: b,
          facts: { ...facts(b), inode: '6789' },
          wanted: [{ name: 'Bolos' }],
        }),
      ],
      deps(),
    )
    const rows = named(path, 'Bolos')
    expect(rows).toHaveLength(1)
    expect(contentsOf(path, rows[0].ID)).toHaveLength(2)
  })

  it('checks no Timestamp when the collection has no XML (rekordbox 5)', async () => {
    const path = await collection({ xml: false })
    await applyRekordboxBatch(
      path,
      [op({ wanted: [{ id: '3000', name: 'House' }], stamps: { '3000': 1 } })],
      deps(),
    )
    expect(contentsOf(path, '3000')).toContain('103')
  })

  it('drops a playlist part whose Timestamp moved while rekordbox was being closed', async () => {
    const path = await collection()
    const xmlPath = join(dir, 'masterPlaylists6.xml')
    const d = deps()
    d.ensureClosed.mockImplementation(async () => {
      const text = await readFile(xmlPath, 'utf8')
      await writeFile(xmlPath, text.replace(/(Id="BB8" [^>]*Timestamp=")\d+/, '$11'))
      return true
    })
    const result = await applyRekordboxBatch(
      path,
      [
        op({
          wanted: [
            { id: '3000', name: 'House' },
            { id: '2000', name: 'Factory' },
          ],
        }),
      ],
      d,
    )
    expect(result.ok && result.outcomes[0].notices).toEqual([
      { code: 'playlist-changed', track: 'Bam Bam', playlist: 'House' },
    ])
    expect(contentsOf(path, '3000')).toEqual(['102', '110'])
    expect(contentsOf(path, '2000')).toContain('103')
  })

  it('keeps the track in the playlist created by an earlier batch and writes nothing the second time', async () => {
    const path = await collection()
    const file = await newFile('Bam Bam.wav')
    const track = op({ path: file, facts: facts(file), wanted: [{ name: 'Bolos' }] })
    await applyRekordboxBatch(path, [track], deps())
    const second = deps()
    const result = await applyRekordboxBatch(path, [track], second)
    const rows = named(path, 'Bolos')
    expect(rows).toHaveLength(1)
    expect(contentsOf(path, rows[0].ID)).toHaveLength(1)
    expect(result).toMatchObject({ ok: true, wrote: false })
    expect(result.ok && result.outcomes[0].notices).toEqual([])
    expect(second.ensureClosed).not.toHaveBeenCalled()
  })

  it('does not take the track out of an existing playlist it asked for by name even when it was known there', async () => {
    const path = await collection()
    const file = await newFile('Bam Bam.wav')
    await applyRekordboxBatch(
      path,
      [op({ path: file, facts: facts(file), wanted: [{ name: 'Bolos' }] })],
      deps(),
    )
    const [bolos] = named(path, 'Bolos')
    const result = await applyRekordboxBatch(
      path,
      [op({ path: file, wanted: [{ name: 'Bolos' }], known: [bolos.ID] })],
      deps(),
    )
    expect(contentsOf(path, bolos.ID)).toHaveLength(1)
    expect(result).toMatchObject({ ok: true, wrote: false })
    expect(result.ok && result.outcomes[0].notices).toEqual([])
  })

  it('makes one playlist when the tree and the field both create the same name in one batch', async () => {
    const path = await collection()
    const file = await newFile('Bam Bam.wav')
    const create: EditOp = {
      id: 'e',
      kind: 'edit',
      edit: { kind: 'create', parentId: 'root', name: 'Makina 2', folder: false },
      stamps: {},
    }
    const result = await applyRekordboxBatch(
      path,
      [create, op({ path: file, facts: facts(file), wanted: [{ name: 'Makina 2' }] })],
      deps(),
    )
    const rows = named(path, 'Makina 2')
    expect(rows).toHaveLength(1)
    expect(contentsOf(path, rows[0].ID)).toHaveLength(1)
    expect(result.ok && result.outcomes.map((o) => o.applied)).toEqual([true, true])
  })

  // The DJ saw the playlist the track made in the tree before creating another of that name.
  it('makes a second playlist when a tree create of the same name is queued after the track that already made it', async () => {
    const path = await collection()
    const file = await newFile('Bam Bam.wav')
    const create: EditOp = {
      id: 'e',
      kind: 'edit',
      edit: { kind: 'create', parentId: 'root', name: 'Makina 2', folder: false },
      stamps: {},
    }
    const result = await applyRekordboxBatch(
      path,
      [op({ path: file, facts: facts(file), wanted: [{ name: 'Makina 2' }] }), create],
      deps(),
    )
    const entry = result.ok ? result.outcomes[0].contentId : undefined
    const made = result.ok ? result.outcomes[1].createdId : undefined
    const rows = named(path, 'Makina 2')
    expect(rows).toHaveLength(2)
    expect(rows.map((r) => contentsOf(path, r.ID).length).sort()).toEqual([0, 1])
    expect(contentsOf(path, made as string)).toEqual([])
    expect(
      read(path, 'SELECT ContentID FROM djmdSongPlaylist WHERE ContentID = ?', entry as string),
    ).toHaveLength(1)
  })

  // rekordbox marks a playlist synced through Cloud Library Sync -128 (the user's
  // Acapellas, 02/12): a name typed to match it is that playlist, not a second one beside it.
  it('links into a root playlist marked for Cloud Library Sync when its name is typed', async () => {
    const path = await collection({
      playlists: [
        ...ORGANISE_FIXTURE.playlists,
        { ID: '5000', Name: 'Acapellas', Attribute: -128, ParentID: 'root', Seq: 4 },
      ],
    })
    const file = await newFile('Bam Bam.wav')
    await applyRekordboxBatch(
      path,
      [op({ path: file, facts: facts(file), wanted: [{ name: 'Acapellas' }] })],
      deps(),
    )
    expect(named(path, 'Acapellas').map((r) => r.ID)).toEqual(['5000'])
    expect(contentsOf(path, '5000')).toHaveLength(1)
  })

  it('writes nothing for an operation discarded while rekordbox was being closed', async () => {
    const path = await collection()
    const file = await newFile('Bam Bam.wav')
    const before = read(path, 'SELECT ID FROM djmdContent').length
    const result = await applyRekordboxBatch(
      path,
      [op({ path: file, facts: facts(file), wanted: [{ name: 'Bolos' }] })],
      { ...deps(), stillQueued: () => false },
    )
    expect(result).toMatchObject({ ok: true, wrote: false })
    expect(named(path, 'Bolos')).toEqual([])
    expect(read(path, 'SELECT ID FROM djmdContent')).toHaveLength(before)
  })

  it('links the track once when the same playlist is listed twice', async () => {
    const path = await collection()
    await applyRekordboxBatch(
      path,
      [
        op({
          wanted: [
            { id: '3000', name: 'House' },
            { id: '3000', name: 'House' },
          ],
        }),
      ],
      deps(),
    )
    expect(contentsOf(path, '3000')).toEqual(['102', '110', '103'])
  })

  // A pick made after the file was queued may come without its facts: the file is the entry
  // the earlier op of the batch inserts, so the pick is written there instead of refused.
  it('files a later pick without facts into the entry an earlier op of the batch inserted', async () => {
    const path = await collection()
    const file = await newFile('Bam Bam.wav')
    const result = await applyRekordboxBatch(
      path,
      [
        op({ id: 't1', path: file, facts: facts(file), wanted: [{ id: '3000', name: 'House' }] }),
        op({
          id: 't2',
          path: file,
          wanted: [{ id: '2000', name: 'Factory' }],
          known: ['3000'],
        }),
      ],
      deps(),
    )
    expect(result.ok && result.outcomes.map((o) => [o.id, o.applied, o.notices])).toEqual([
      ['t1', true, []],
      ['t2', true, []],
    ])
    const entry = result.ok ? result.outcomes[0].contentId : undefined
    expect(contentsOf(path, '2000')).toContain(entry)
    expect(contentsOf(path, '3000')).not.toContain(entry)
  })

  // The failed op's entry was rolled back with it: a later pick filed into it would link the
  // playlist to a track the collection does not have.
  it('forgets the entry a failed op of the batch inserted, so a later pick for its file is refused', async () => {
    const path = await collection()
    const xmlPath = join(dir, 'masterPlaylists6.xml')
    const xml = await readFile(xmlPath, 'utf8')
    await writeFile(
      xmlPath,
      xml.replace(
        '</PLAYLISTS>',
        '    <NODE Id="ABCDEF" ParentId="0" Attribute="0" Timestamp="1767225600000" Lib_Type="0" CheckType="0"/>\n</PLAYLISTS>',
      ),
    )
    const file = await newFile('Bam Bam.wav')
    const before = read(path, 'SELECT ID FROM djmdContent').length
    const result = await applyRekordboxBatch(
      path,
      [
        op({
          id: 't1',
          path: file,
          facts: facts(file),
          wanted: [{ name: 'Bolos' }],
          made: { playlistIds: [String(0xabcdef)], linkIds: ['l1'] },
        }),
        op({ id: 't2', path: file, wanted: [{ id: '2000', name: 'Factory' }] }),
      ],
      deps(),
    )
    expect(result.ok && result.outcomes.map((o) => [o.id, o.applied])).toEqual([
      ['t1', false],
      ['t2', false],
    ])
    expect(read(path, 'SELECT ID FROM djmdContent')).toHaveLength(before)
  })

  it('still refuses a pick without facts when the earlier op for its file inserted nothing', async () => {
    const path = await collection()
    const file = await newFile('Bam Bam.wav')
    const before = read(path, 'SELECT ID FROM djmdContent').length
    const result = await applyRekordboxBatch(
      path,
      [
        op({ id: 't1', path: file, facts: facts(file), wanted: [{ id: '9999', name: 'Gone' }] }),
        op({ id: 't2', path: file, wanted: [{ id: '2000', name: 'Factory' }] }),
      ],
      deps(),
    )
    expect(result.ok && result.outcomes[1]).toEqual({
      id: 't2',
      applied: false,
      notices: [{ code: 'not-added', track: 'Bam Bam' }],
    })
    expect(read(path, 'SELECT ID FROM djmdContent')).toHaveLength(before)
  })

  it('does not add a new track to the collection when every playlist it wanted is gone', async () => {
    const path = await collection()
    const file = await newFile('Bam Bam.wav')
    const before = read(path, 'SELECT ID FROM djmdContent').length
    const result = await applyRekordboxBatch(
      path,
      [op({ path: file, facts: facts(file), wanted: [{ id: '9999', name: 'Makina' }] })],
      deps(),
    )
    expect(result).toEqual({
      ok: true,
      wrote: false,
      outcomes: [
        {
          id: 't',
          applied: false,
          notices: [{ code: 'playlist-gone', track: 'Bam Bam', playlist: 'Makina' }],
        },
      ],
    })
    expect(read(path, 'SELECT ID FROM djmdContent')).toHaveLength(before)
  })
})

// One transaction over a transfer's thousands of ops held Surco still for over a second: a
// batch bigger than one write goes in several, each whole, with the app running between them.
describe('a batch bigger than one write', () => {
  const tracks = async (count: number): Promise<TrackOp[]> => {
    const ops: TrackOp[] = []
    for (let i = 0; i < count; i++) {
      const file = await newFile(`Chunk ${i}.wav`)
      ops.push(op({ id: `t${i}`, path: file, facts: facts(file), add: true }))
    }
    return ops
  }
  const entries = (path: string) =>
    read<{ ID: string }>(path, 'SELECT ID FROM djmdContent ORDER BY ID').map((r) => r.ID)

  it('writes it in several, letting the app run between them, and applies every op', async () => {
    const path = await collection()
    const writes = vi.fn()
    const pause = vi.fn(async () => {})
    const result = await applyRekordboxBatch(path, await tracks(5), {
      ...deps(),
      perWrite: 2,
      onWrite: writes,
      pause,
    })
    expect(result.ok && result.outcomes.map((o) => o.applied)).toEqual([
      true,
      true,
      true,
      true,
      true,
    ])
    expect(writes).toHaveBeenCalledTimes(3)
    expect(pause).toHaveBeenCalledTimes(2)
  })

  it('keeps one write for a batch that fits in it', async () => {
    const path = await collection()
    const writes = vi.fn()
    await applyRekordboxBatch(path, await tracks(2), { ...deps(), perWrite: 2, onWrite: writes })
    expect(writes).toHaveBeenCalledTimes(1)
  })

  // What the earlier writes put in stays, so the queue must not write those ops twice, and
  // Deshacer must still take the collection back to before the whole batch.
  it('says which ops a failed later write leaves written, and the session copy puts the whole batch back', async () => {
    const path = await collection()
    const before = entries(path)
    const session = createSessionBackup({})
    let write = 0
    const result = await applyRekordboxBatch(path, await tracks(4), {
      ...deps(),
      sessionBackup: (p: string) => session.ensure(p),
      perWrite: 2,
      onWrite: () => {
        if (++write === 2) throw new Error('disk gone')
      },
    })
    expect(result).toMatchObject({
      ok: false,
      reason: 'write-failed',
      written: [
        { id: 't0', applied: true },
        { id: 't1', applied: true },
      ],
    })
    expect(entries(path)).toHaveLength(before.length + 2)
    const [copy] = await listCopies(path)
    const restored = await restoreCopy(
      { collectionPath: path, copyId: copy.id },
      {
        ensureClosed: async () => true,
        isRunning: async () => false,
        pendingLog: () => false,
        discardQueue: () => {},
        busy: () => false,
        exclusive: (task) => task(),
      },
    )
    expect(restored).toEqual({ ok: true })
    expect(entries(path)).toEqual(before)
  })

  // Another of Surco's rekordbox writes may run between two writes of the batch; the next one
  // is worked out on the collection as it then is, so that write is kept.
  it('keeps what another write put in between two of its writes', async () => {
    const path = await collection()
    const ops = await tracks(4)
    let paused = 0
    const result = await applyRekordboxBatch(path, ops, {
      ...deps(),
      perWrite: 2,
      pause: async () => {
        if (++paused > 1) return
        const db = openRekordboxDb(path)
        if (!db) throw new Error('did not open')
        try {
          db.prepare("UPDATE djmdPlaylist SET Name = 'Renamed meanwhile' WHERE ID = '3000'").run()
        } finally {
          db.close()
        }
      },
    })
    expect(result.ok && result.outcomes.every((o) => o.applied)).toBe(true)
    expect(named(path, 'Renamed meanwhile')).toHaveLength(1)
  })

  // A later write fails after an earlier one stamped a playlist: what stays queued must carry
  // that stamp along, or the next try calls the playlist changed in rekordbox and leaves the
  // track out. The node stamps read around the batch tell nothing here, so only what the
  // writes say they stamped can move it.
  it('lets what a failed batch leaves queued go in on the next try, its stamps moved with what earlier writes stamped', async () => {
    const path = await collection()
    let write = 0
    let failing = true
    const queue = createRekordboxQueue({
      store: { read: () => null, write: () => {}, setAside: () => {} },
      collection: () => path,
      applyBatch: (c, ops, ensureClosed, stillQueued) =>
        applyRekordboxBatch(c, ops, {
          ...deps(),
          ensureClosed,
          stillQueued,
          perWrite: 1,
          onWrite: () => {
            if (failing && ++write === 2) throw new Error('disk gone')
          },
        }),
      repoint: async () => [],
      nodeStamps: async () => ({}),
      onChange: () => {},
    })
    queue.enqueue([
      op({ id: 't0', wanted: [{ id: '3000', name: 'House' }] }),
      op({
        id: 't1',
        path: '/Volumes/NoSuchNAS/Music/Night Train.aiff',
        wanted: [{ id: '3000', name: 'House' }],
      }),
    ])
    expect(await queue.apply(async () => true)).toMatchObject({
      status: 'refused',
      reason: 'write-failed',
    })
    failing = false
    const again = await queue.apply(async () => true)
    expect(
      again.status === 'applied' && again.outcomes.map((o) => [o.id, o.applied, o.notices]),
    ).toEqual([['t1', true, []]])
    expect(contentsOf(path, '3000')).toEqual(['102', '110', '103', '101'])
  })

  // Every write asks the DJ to close rekordbox again; a playlist he changes there meanwhile
  // is his, and a later write of the batch must still leave it alone and say so, as one
  // transaction would.
  it('still leaves alone a playlist the DJ changed in rekordbox before closing it for a later write', async () => {
    const path = await collection()
    const xmlPath = playlistXmlPath(path)
    let asked = 0
    const reorder: EditOp = {
      id: 'o1',
      kind: 'edit',
      edit: { kind: 'reorder', playlistId: '3000', linkIds: ['h2', 'h1'] },
      stamps: { '3000': 1767225600000 },
      label: 'House',
    }
    const result = await applyRekordboxBatch(
      path,
      [
        op({ id: 't0', wanted: [{ id: '2000', name: 'Factory' }] }),
        op({
          id: 't1',
          path: '/Volumes/NoSuchNAS/Music/Night Train.aiff',
          wanted: [{ id: '3000', name: 'House' }],
        }),
        reorder,
      ],
      {
        ...deps(),
        perWrite: 1,
        ensureClosed: vi.fn(async () => {
          if (++asked === 1)
            await writeFile(xmlPath, withNodeTimestamp(await readFile(xmlPath, 'utf8'), '3000', 5))
          return true
        }),
      },
    )
    expect(result.ok && result.outcomes.map((o) => [o.id, o.applied, o.notices])).toEqual([
      ['t0', true, []],
      ['t1', true, [{ code: 'playlist-changed', track: 'Bam Bam', playlist: 'House' }]],
      ['o1', false, [{ code: 'edit-changed', playlist: 'House' }]],
    ])
    expect(contentsOf(path, '3000')).toEqual(['102', '110'])
  })

  // A write stamps the playlists it changes; the next write of the same batch must not take
  // that stamp for rekordbox's and leave its tracks out with «changed in rekordbox».
  it('files tracks into the same playlist from two of its writes without calling it changed', async () => {
    const path = await collection()
    const result = await applyRekordboxBatch(
      path,
      [
        op({ id: 't0', wanted: [{ id: '3000', name: 'House' }] }),
        op({
          id: 't1',
          path: '/Volumes/NoSuchNAS/Music/Night Train.aiff',
          wanted: [{ id: '3000', name: 'House' }],
        }),
      ],
      { ...deps(), perWrite: 1 },
    )
    expect(result.ok && result.outcomes.map((o) => [o.applied, o.notices])).toEqual([
      [true, []],
      [true, []],
    ])
    expect(contentsOf(path, '3000')).toEqual(['102', '110', '103', '101'])
    expect(result.ok && Object.keys(result.stamped ?? {})).toEqual(['3000'])
  })
})
