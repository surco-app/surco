import { readFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { PlaylistTrackRef } from '../shared/types'
import {
  editMade,
  freePlaylistIds,
  type IdSource,
  idsNamedBy,
  reservedPlaylistIds,
  touchedBy,
  trackMade,
} from './queueMade'
import { openRekordboxDb } from './rekordboxDb'
import { playlistXmlPath, xmlNodeIds } from './rekordboxMasterXml'
import { ORGANISE_FIXTURE, writeRekordboxPlaylistFixture } from './rekordboxPlaylistsFixture'

const NIGHT: PlaylistTrackRef = { paths: ['/m/Night Train.aiff'] }
const GOWAN: PlaylistTrackRef = { paths: ['/m/Gowan.aiff'] }
const VACATION: PlaylistTrackRef = { paths: ['/m/Vacation.aiff'] }

const ids = (): IdSource => {
  let n = 0
  return { playlist: () => String(700 + n++), link: () => `L${n++}` }
}

async function collection(): Promise<string> {
  const path = join(await mkdtemp(join(tmpdir(), 'surco-qmade-')), 'master.db')
  writeRekordboxPlaylistFixture(path, { ...ORGANISE_FIXTURE, xml: true })
  return path
}

describe('editMade', () => {
  it('gives an add one row id per track, in the places of its tracks', () => {
    const made = editMade(
      { kind: 'add', playlistId: '3000', tracks: [NIGHT, GOWAN, VACATION] },
      ids(),
    )
    expect(made?.linkIds).toHaveLength(3)
    expect(new Set(made?.linkIds).size).toBe(3)
    expect(made?.playlistId).toBeUndefined()
  })

  it('gives a create the id of its playlist and a row id per track', () => {
    const made = editMade(
      { kind: 'create', parentId: 'root', name: 'Bolo', folder: false, tracks: [NIGHT] },
      ids(),
    )
    expect(made).toEqual({ playlistId: '700', linkIds: ['L1'] })
  })

  it('gives a separator one row id and an edit that makes nothing none', () => {
    expect(
      editMade({ kind: 'insertSeparator', playlistId: '3000', beforeLinkId: 'h1' }, ids())?.linkIds,
    ).toHaveLength(1)
    expect(editMade({ kind: 'rename', playlistId: '3000', name: 'X' }, ids())).toBeUndefined()
  })
})

describe('trackMade', () => {
  it('reserves a playlist only for a target named without an id', () => {
    const made = trackMade([{ id: '3000', name: 'House' }, { name: 'Nuevo' }], ids())
    expect(made.playlistIds).toEqual([null, '700'])
    expect(made.linkIds).toHaveLength(2)
  })
})

describe('reservedPlaylistIds', () => {
  it('lists the playlists the queued edits and track ops will make, so a later one never draws the same', () => {
    expect(
      reservedPlaylistIds([
        { id: 'a', kind: 'edit', edit: { kind: 'rename', playlistId: '1', name: 'x' }, stamps: {} },
        {
          id: 'b',
          kind: 'edit',
          edit: { kind: 'create', parentId: 'root', name: 'B', folder: false },
          stamps: {},
          made: { playlistId: '555', linkIds: [] },
        },
        {
          id: 'c',
          kind: 'track',
          path: '/m/a.mp3',
          label: 'a',
          facts: null,
          wanted: [{ id: '3000', name: 'House' }, { name: 'Nuevo' }],
          known: [],
          stamps: {},
          made: { playlistIds: [null, '556'], linkIds: ['x', 'y'] },
        },
      ]),
    ).toEqual(['555', '556'])
  })
})

describe('freePlaylistIds', () => {
  it('never hands out an id the collection, the XML or the queue already holds', async () => {
    const path = await collection()
    const drawn = ['3000', '2748', '555', '777']
    const db = openRekordboxDb(path, { readonly: true })
    if (!db) throw new Error('did not open')
    try {
      const xmlIds = new Set([...xmlNodeIds(readFileSync(playlistXmlPath(path), 'utf8')), 'ABC'])
      expect(freePlaylistIds(db, xmlIds, 1, ['555'], () => drawn.shift() as string)).toEqual([
        '777',
      ])
    } finally {
      db.close()
    }
  })

  it('never hands out the same id twice in one call', async () => {
    const path = await collection()
    const drawn = ['800', '800', '801']
    const db = openRekordboxDb(path, { readonly: true })
    if (!db) throw new Error('did not open')
    try {
      expect(freePlaylistIds(db, new Set(), 2, [], () => drawn.shift() as string)).toEqual([
        '800',
        '801',
      ])
    } finally {
      db.close()
    }
  })
})

describe('touchedBy', () => {
  it('lists the playlists an edit names and the one it makes, so the writer can tell what an earlier op changes under it', () => {
    expect(
      touchedBy({
        id: 'x',
        kind: 'edit',
        edit: { kind: 'moveNode', playlistId: '3000', parentId: '1000', beforeId: null },
        stamps: {},
      }),
    ).toEqual(['3000', '1000'])
    expect(
      touchedBy({
        id: 'c',
        kind: 'edit',
        edit: { kind: 'create', parentId: 'root', name: 'Bolo', folder: false },
        stamps: {},
        made: { playlistId: '777' },
      }),
    ).toEqual(['root', '777'])
  })

  it('lists the playlists a track op files into, was known in and makes', () => {
    expect(
      touchedBy({
        id: 't',
        kind: 'track',
        path: '/m/Night Train.aiff',
        label: 'Night Train',
        facts: null,
        wanted: [{ id: '3000', name: 'House' }, { name: 'Nuevo' }],
        known: ['2000'],
        stamps: {},
        made: { playlistIds: [null, '888'], linkIds: ['t0', 't1'] },
      }),
    ).toEqual(['3000', '2000', '888'])
  })

  it('lists nothing for an op that touches no playlist', () => {
    expect(
      touchedBy({
        id: 'm',
        kind: 'match',
        action: 'add',
        pair: ['101', '102'],
        label: 'Night Train',
      }),
    ).toEqual([])
  })
})

describe('idsNamedBy', () => {
  it('finds every id an edit names, so a refused make binds each edit that meant it', () => {
    expect(
      idsNamedBy({ kind: 'move', playlistId: 'p', linkIds: ['a', 'b'], beforeLinkId: 'c' }),
    ).toEqual(['p', 'a', 'b', 'c'])
    expect(idsNamedBy({ kind: 'add', playlistId: 'p', tracks: [], beforeLinkId: 'c' })).toEqual([
      'p',
      'c',
    ])
  })
})
