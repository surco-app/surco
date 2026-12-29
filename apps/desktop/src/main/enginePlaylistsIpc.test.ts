import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { mediaPathFromUrl } from '../shared/media'
import type { CollectionTrack, SourceNode, SourcePlaylistEntry } from '../shared/types'
import { engineDbPath, writeEngineLibraryFixture } from './enginePlaylistsFixture'
import { engineRead } from './enginePlaylistsIpc'
import { writeEngineHistoryFixture } from './enginePlaysFixture'

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 9])

async function library(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'surco-engineipc-'))
  writeEngineLibraryFixture(dir, {
    tracks: [
      { id: 1, path: '../Music/a.mp3', title: 'A', albumArtId: 2 },
      { id: 2, path: '../Music/b.mp3', title: 'B' },
    ],
    art: [{ id: 2, bytes: JPEG }],
    playlists: [{ id: 7, title: 'Friday', parentListId: 0, nextListId: 0 }],
    entities: [
      { id: 1, listId: 7, trackId: 1, nextEntityId: 2 },
      { id: 2, listId: 7, trackId: 2, nextEntityId: 0 },
    ],
  }).close()
  return dir
}

describe('engineRead', () => {
  it('answers which lists hold each file, and nothing without a library, so the field can fill in', async () => {
    const dir = await library()
    let configured = ''
    const read = engineRead(() => configured, { artDir: () => join(dir, 'art') })
    const a = resolve(dir, '../Music/a.mp3')
    expect(await read.membership([a])).toEqual({})
    configured = dir
    expect(await read.membership([a])).toEqual({ [a]: ['7'] })
  })

  it('serves the years with plays, which the sort menu offers', async () => {
    const dir = await library()
    writeEngineHistoryFixture(dir, {
      tracks: [{ id: 91, path: 'x/a.mp3', originUuid: 'fixture-uuid', originTrackId: 1 }],
      sessions: [{ id: 1, startTime: new Date(2025, 5, 1).getTime() / 1000 }],
      entries: [{ listId: 1, trackId: 91 }],
    }).close()
    const read = engineRead(() => dir, { artDir: () => join(dir, 'art') })
    expect(await read.playYears?.()).toEqual([2025])
  })

  it('says the library is there only when its database is, so the tab can explain where to set it', async () => {
    const dir = await library()
    let configured = dir
    const read = engineRead(() => configured, { artDir: () => join(dir, 'art') })
    expect(read.available()).toBe(true)
    configured = join(dir, 'elsewhere')
    expect(read.available()).toBe(false)
    configured = ''
    expect(read.available()).toBe(false)
  })

  it('reads the tree of the library set now, since the DJ can change it in Settings while Surco runs', async () => {
    const dir = await library()
    let configured = ''
    const read = engineRead(() => configured, { artDir: () => join(dir, 'art') })
    expect(await read.tree()).toEqual([])
    configured = dir
    expect(((await read.tree()) as SourceNode[]).map((n) => n.name)).toEqual(['Friday'])
  })

  it('fails on a library that is there but does not read, so the tab says so instead of showing no playlists', async () => {
    const dir = await library()
    await writeFile(engineDbPath(dir), 'not a database')
    const read = engineRead(() => dir, { artDir: () => join(dir, 'art') })
    await expect(read.tree()).rejects.toThrow()
  })

  it('counts the tracks added in the last 30 days, the number the tree shows beside Recently added', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'surco-engineipc-'))
    const now = Date.now() / 1000
    writeEngineLibraryFixture(dir, {
      tracks: [
        { id: 1, path: 'a.mp3', dateAdded: now - 60 },
        { id: 2, path: 'b.mp3', dateAdded: now - 3600 },
        { id: 3, path: 'c.mp3', dateAdded: now - 90 * 86400 },
      ],
      playlists: [],
      entities: [],
    }).close()
    let configured = ''
    const read = engineRead(() => configured, { artDir: () => join(dir, 'art') })
    expect(await read.recentCount()).toBe(0)
    configured = dir
    expect(await read.recentCount()).toBe(2)
  })

  it('grants the files and covers of the playlist it read, so the rows can play and paint before any disk walk', async () => {
    const dir = await library()
    const allowMedia = vi.fn()
    const read = engineRead(() => dir, { artDir: () => join(dir, 'art'), allowMedia })
    const entries = (await read.playlist('7')) as SourcePlaylistEntry[]
    const paths = entries.map((e) => e.path)
    const cover = mediaPathFromUrl(entries[0].preview?.coverUrl as string)
    expect(paths).toHaveLength(2)
    expect(allowMedia).toHaveBeenCalledWith(expect.arrayContaining([...paths, cover]))
  })

  it('counts every track of the library set now, and none without a library', async () => {
    const dir = await library()
    let configured = ''
    const read = engineRead(() => configured, { artDir: () => join(dir, 'art') })
    expect(await read.trackCount()).toBe(0)
    configured = dir
    expect(await read.trackCount()).toBe(2)
  })

  it('lists the whole collection from the library set now, and nothing without a library', async () => {
    const dir = await library()
    let configured = ''
    const read = engineRead(() => configured, { artDir: () => join(dir, 'art') })
    expect(await read.collection?.()).toEqual([])
    configured = dir
    const rows = (await read.collection?.()) as CollectionTrack[]
    expect(rows.map((r) => r.path).sort()).toEqual([
      resolve(dir, '../Music/a.mp3'),
      resolve(dir, '../Music/b.mp3'),
    ])
  })

  it('grants the files of the collection it read, so Update can retag the library copy the editor found in it', async () => {
    const dir = await library()
    const allowMedia = vi.fn()
    const read = engineRead(() => dir, { artDir: () => join(dir, 'art'), allowMedia })
    await read.collection?.()
    expect(allowMedia).toHaveBeenCalledWith(
      expect.arrayContaining([resolve(dir, '../Music/a.mp3'), resolve(dir, '../Music/b.mp3')]),
    )
  })
})
