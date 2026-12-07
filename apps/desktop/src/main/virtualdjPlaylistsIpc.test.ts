import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { ALL_TRACKS_ID } from '../shared/allTracks'
import type { CollectionTrack, SourceNode, SourcePlaylistEntry } from '../shared/types'
import { virtualdjLibraryRoots } from './virtualdjLibrary'
import { virtualdjRead } from './virtualdjPlaylistsIpc'

const fixture = join(__dirname, 'virtualdjFixtures')
function homeOnly(dir: () => string) {
  const volumes = mkdtempSync(join(tmpdir(), 'surco-vdjipc-volumes-'))
  return () => virtualdjLibraryRoots(dir(), volumes)
}

function copy(): string {
  const dir = join(mkdtempSync(join(tmpdir(), 'surco-vdjipc-')), 'VirtualDJ')
  cpSync(fixture, dir, { recursive: true })
  return dir
}

describe('virtualdjRead', () => {
  it('says VirtualDJ is there only while its database is, so the tab shows only where VirtualDJ ran', async () => {
    const dir = copy()
    const read = virtualdjRead({ roots: homeOnly(() => dir) })
    expect(read.available()).toBe(true)
    rmSync(join(dir, 'database.xml'))
    expect(read.available()).toBe(false)
  })

  it('says VirtualDJ is there on Windows too, where Surco offers it in beta', async () => {
    const dir = copy()
    const read = virtualdjRead({ roots: homeOnly(() => dir) })
    const original = Object.getOwnPropertyDescriptor(process, 'platform')
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    try {
      expect(read.available()).toBe(true)
    } finally {
      if (original) Object.defineProperty(process, 'platform', original)
    }
  })

  it('reads the folder Settings names now, since the DJ can point Surco elsewhere while it runs', async () => {
    let dir = join(tmpdir(), 'surco-vdjipc-nowhere')
    const read = virtualdjRead({ roots: homeOnly(() => dir) })
    expect(read.available()).toBe(false)
    expect(await read.tree()).toEqual([])
    expect(await read.trackCount()).toBe(0)
    dir = copy()
    expect(read.available()).toBe(true)
    expect(((await read.tree()) as SourceNode[]).map((n) => n.name)).toEqual([
      'Carpeta',
      'Surco prueba',
      'Surco escrita',
    ])
    expect(await read.trackCount()).toBe(6)
  })

  it('counts as recently added what VirtualDJ first saw in the last 30 days', async () => {
    const dir = copy()
    const read = virtualdjRead({ roots: homeOnly(() => dir) })
    vi.useFakeTimers({ now: new Date(2026, 11, 1) })
    try {
      expect(await read.recentCount()).toBe(6)
      vi.setSystemTime(new Date(2027, 1, 1))
      expect(await read.recentCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  // Surco's separator is known by its path, which only main has; a count or a collection read
  // without it would take the scanned blank second for a track.
  it("leaves Surco's separator out of the counts and the collection", async () => {
    const dir = copy()
    const surco = '/Music/Serato Pruebas/Pray.mp3'
    const read = virtualdjRead({ roots: homeOnly(() => dir), separatorFile: () => surco })
    vi.useFakeTimers({ now: new Date(2026, 11, 1) })
    try {
      expect(await read.trackCount()).toBe(5)
      expect(await read.recentCount()).toBe(5)
      const rows = (await read.collection?.()) as CollectionTrack[]
      expect(rows.map((r) => r.path)).not.toContain(surco)
    } finally {
      vi.useRealTimers()
    }
  })

  it('grants the files of the list it read, so the rows can play before any disk walk', async () => {
    const dir = copy()
    const allowMedia = vi.fn()
    const read = virtualdjRead({ roots: homeOnly(() => dir), allowMedia })
    const entries = (await read.playlist('Carpeta/Dentro')) as SourcePlaylistEntry[]
    expect(entries.map((e) => e.contentId)).toEqual(['virtualdj:/Music/Serato Pruebas/Pray.mp3'])
    expect(allowMedia).toHaveBeenCalledWith(['/Music/Serato Pruebas/Pray.mp3'])
  })

  it('opens All tracks with every song of the database', async () => {
    const dir = copy()
    const read = virtualdjRead({ roots: homeOnly(() => dir) })
    expect(((await read.playlist(ALL_TRACKS_ID)) as SourcePlaylistEntry[]).length).toBe(6)
  })

  it('answers which lists hold each file', async () => {
    const dir = copy()
    const read = virtualdjRead({ roots: homeOnly(() => dir) })
    expect(await read.membership(['/Music/VirtualDJ Pruebas/Pray.flac'])).toEqual({
      '/Music/VirtualDJ Pruebas/Pray.flac': ['Surco escrita'],
    })
  })

  it('lists the whole collection as rows to match a pasted tracklist against', async () => {
    const dir = copy()
    const read = virtualdjRead({ roots: homeOnly(() => dir) })
    const rows = (await read.collection?.()) as CollectionTrack[]
    expect(rows).toHaveLength(6)
    expect(rows.every((r) => r.contentId === `virtualdj:${r.path}`)).toBe(true)
  })

  it('grants the files of the collection it read, so Update can retag the library copy the editor found in it', async () => {
    const dir = copy()
    const allowMedia = vi.fn()
    const read = virtualdjRead({ roots: homeOnly(() => dir), allowMedia })
    const rows = (await read.collection?.()) as CollectionTrack[]
    expect(allowMedia).toHaveBeenCalledWith(expect.arrayContaining(rows.map((r) => r.path)))
    expect(allowMedia).toHaveBeenCalledWith(
      expect.arrayContaining(['/Music/VirtualDJ Pruebas/Pray.mp3']),
    )
  })

  // The thread that reads VirtualDJ can't ask Electron where Surco keeps its separator, so
  // main hands it the path.
  it("shows Surco's separator in a list as a break, not as one more track", async () => {
    const dir = copy()
    const separator = '/sep/Surco separator.mp3'
    writeFileSync(
      join(dir, 'MyLists', 'Surco escrita.vdjfolder'),
      `<VirtualFolder noDuplicates="no">\r\n<song path="/Music/VirtualDJ Pruebas/Pray.flac" idx="0" />\r\n<song path="${separator}" idx="1" />\r\n</VirtualFolder>`,
    )
    const read = virtualdjRead({ roots: homeOnly(() => dir), separatorFile: () => separator })
    const entries = (await read.playlist('Surco escrita')) as SourcePlaylistEntry[]
    expect(entries.map((e) => e.separator)).toEqual([false, true])
    expect(((await read.tree()) as SourceNode[]).find((n) => n.id === 'Surco escrita')?.count).toBe(
      1,
    )
  })
})
