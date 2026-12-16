import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { openEngineDb } from './enginePlaylists'
import { type EngineFixture, writeEngineLibraryFixture } from './enginePlaylistsFixture'
import { readEngineUsbSelection } from './engineUsbSource'

async function opened(data: EngineFixture) {
  const dir = await mkdtemp(join(tmpdir(), 'surco-engineusb-'))
  writeEngineLibraryFixture(dir, data).close()
  const db = openEngineDb(dir)
  if (!db) throw new Error('fixture did not open')
  return { dir, db }
}

const EXTENDED = `{"match":"all","rules":[{"col":"album","con":"LIKE","param":"'%Extended%'","v":"2.20.0"}],"rv":2}`
const STEMS = `{"match":"all","rules":[{"col":"stemsStatus","con":"=","param":"true","v":"2.20.0"}],"rv":2}`

const LIBRARY: EngineFixture = {
  tracks: [
    { id: 1, path: '../Music/Night Train.aiff', title: 'Night Train', artist: 'Rebel' },
    { id: 2, path: '../Music/Play.mp3', title: 'Play', artist: 'Safri' },
    { id: 3, path: '../Music/Third.flac', title: 'Third', artist: 'Glen' },
    { id: 4, path: null, title: 'Streamed', artist: 'Cloud' },
  ],
  playlists: [
    { id: 1, title: 'Warm up', parentListId: 0, nextListId: 2 },
    { id: 2, title: 'Sets', parentListId: 0, nextListId: 0 },
    { id: 3, title: 'Peak', parentListId: 2, nextListId: 4 },
    { id: 4, title: 'Closing', parentListId: 2, nextListId: 0 },
  ],
  entities: [
    { id: 1, listId: 1, trackId: 2, nextEntityId: 2 },
    { id: 2, listId: 1, trackId: 1, nextEntityId: 0 },
    { id: 3, listId: 3, trackId: 1, nextEntityId: 4 },
    { id: 4, listId: 3, trackId: 4, nextEntityId: 0 },
    { id: 5, listId: 4, trackId: 3, nextEntityId: 0 },
  ],
}

describe('readEngineUsbSelection', () => {
  it('takes the ticked playlists in the order Engine plays them, so the USB playlist runs like the desktop one', async () => {
    const { db } = await opened(LIBRARY)
    const sel = readEngineUsbSelection(db, '', ['1'])
    expect(sel.playlists).toEqual([{ id: '1', name: 'Warm up', folders: [], trackIds: [2, 1] }])
    expect(sel.tracks.map((t) => t.id)).toEqual([2, 1])
    db.close()
  })

  it('takes every playlist of a ticked folder with the folder names, so the USB keeps the same folders', async () => {
    const { db } = await opened(LIBRARY)
    const sel = readEngineUsbSelection(db, '', ['2', '1'])
    expect(sel.playlists.map((p) => [p.folders, p.name, p.trackIds])).toEqual([
      [[], 'Warm up', [2, 1]],
      [['Sets'], 'Peak', [1, 4]],
      [['Sets'], 'Closing', [3]],
    ])
    expect(sel.tracks.map((t) => t.id)).toEqual([2, 1, 4, 3])
    db.close()
  })

  it('resolves each file against the library folder as Engine does, and leaves a streamed track without one', async () => {
    const { dir, db } = await opened(LIBRARY)
    const sel = readEngineUsbSelection(db, dir, ['3'])
    expect(sel.tracks).toEqual([
      expect.objectContaining({
        id: 1,
        title: 'Night Train',
        artist: 'Rebel',
        path: resolve(dir, '../Music/Night Train.aiff'),
      }),
      expect.objectContaining({ id: 4, title: 'Streamed', path: null }),
    ])
    db.close()
  })

  it('puts a smart list on the USB with the tracks its rules pick, so the player gets the list the DJ sees', async () => {
    const { db } = await opened({
      ...LIBRARY,
      tracks: [
        { id: 1, path: '../Music/a.mp3', title: 'A', album: 'Extended', dateAdded: 100 },
        { id: 2, path: '../Music/b.mp3', title: 'B', album: 'Radio', dateAdded: 200 },
        { id: 3, path: '../Music/c.mp3', title: 'C', album: 'The Extended', dateAdded: 300 },
      ],
      smartlists: [
        {
          listUuid: 'x-ext',
          title: 'Extended',
          parentPlaylistPath: 'Sets;',
          nextListUuid: 's-stems',
          rules: EXTENDED,
        },
        {
          listUuid: 's-stems',
          title: 'No stems',
          parentPlaylistPath: 'Sets;',
          nextListUuid: '',
          rules: STEMS,
        },
      ],
    })
    const sel = readEngineUsbSelection(db, '', ['engine-smart:x-ext', 'engine-smart:s-stems'])
    expect(sel.playlists).toEqual([
      { id: 'engine-smart:x-ext', name: 'Extended', folders: ['Sets'], trackIds: [3, 1] },
      { id: 'engine-smart:s-stems', name: 'No stems', folders: ['Sets'], trackIds: [] },
    ])
    expect(sel.tracks.map((t) => t.id)).toEqual([3, 1])
    db.close()
  })
})
