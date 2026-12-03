import { afterAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => {
  const { mkdtempSync } = require('node:fs')
  const { tmpdir } = require('node:os')
  const { join } = require('node:path')
  const dir = mkdtempSync(join(tmpdir(), 'surco-amplaylists-'))
  return { app: { getPath: () => dir } }
})

import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import type { AppleMusicPlaylistTracks } from '../shared/types'
import {
  derivedPlaylistCache,
  forgetTrackLocation,
  loadPlaylistCache,
  loadPlaylistListCache,
  loadTrackLocations,
  savePlaylistCache,
  savePlaylistListCache,
  savePlaylistMembers,
  saveTrackLocations,
} from './appleMusicPlaylistCache'
import {
  readLibraryPlaylist,
  relocateMusicTracks,
  verifyMusicLocations,
} from './appleMusicPlaylists'

afterAll(() => rmSync(app.getPath('userData'), { recursive: true, force: true }))

const tracks: AppleMusicPlaylistTracks = {
  paths: ['/m/a.wav'],
  persistentIds: { '/m/a.wav': 'A1B2C3D4E5F60718' },
  meta: { '/m/a.wav': { grouping: 'Bases' } },
  missing: 1,
  total: 2,
}

describe('appleMusicPlaylistCache', () => {
  it('returns null for a playlist never read', () => {
    expect(loadPlaylistCache('0000000000000001')).toBeNull()
  })

  // Reading a 2,044-track playlist from a NAS took 0.3 s one time and 14 s the next; the
  // last whole read is what lets it open at once, every count already right.
  it('gives back the last whole read of a playlist', () => {
    savePlaylistCache('A1B2C3D4E5F60718', tracks)
    expect(loadPlaylistCache('A1B2C3D4E5F60718')).toEqual(tracks)
  })

  // The ID arrives from the renderer and names a file: anything but Music's 16 hex digits
  // could write or read outside the cache folder.
  it('neither writes nor reads a name that is not a persistent ID', () => {
    savePlaylistCache('../escape', tracks)
    expect(existsSync(join(app.getPath('userData'), 'escape.json'))).toBe(false)
    expect(loadPlaylistCache('../escape')).toBeNull()
  })

  it('returns null for a file that is not a playlist read', () => {
    const dir = join(app.getPath('userData'), 'apple-music-playlists')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'FFEEDDCCBBAA9988.json'), '{"paths": "nope"}')
    expect(loadPlaylistCache('FFEEDDCCBBAA9988')).toBeNull()
    writeFileSync(join(dir, 'FFEEDDCCBBAA9988.json'), '{"paths": [')
    expect(loadPlaylistCache('FFEEDDCCBBAA9988')).toBeNull()
  })
})

// Listing the playlists took 1.8 s (measured 01/11); the list kept from last time lets the
// Music tab show its tree at once while Music lists them again.
describe('the playlist list', () => {
  it('gives back the last list Music gave', () => {
    const lists = [{ persistentId: 'A1B2C3D4E5F60718', name: 'Friday', count: 450 }]
    savePlaylistListCache(lists)
    expect(loadPlaylistListCache()).toEqual(lists)
  })

  it('gives nothing back for a list that is not one', () => {
    const file = join(app.getPath('userData'), 'apple-music-playlists', 'list.json')
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, '{"not":"a list"}')
    expect(loadPlaylistListCache()).toBeNull()
  })
})

// A playlist opened for the first time had nothing to show until Music resolved each of its
// files on the NAS: 2.5-4 s of an empty column while another playlist was loading (measured
// 04/11). Which tracks it holds is cheap to know; the rest is already in the library's read.
describe('a playlist never read whole', () => {
  const LIBRARY = 'AAAAAAAAAAAAAAA1'
  const library: AppleMusicPlaylistTracks = {
    paths: ['/m/a.wav', '/m/b.wav', '/m/c.wav'],
    persistentIds: {
      '/m/a.wav': '000000000000000A',
      '/m/b.wav': '000000000000000B',
      '/m/c.wav': '000000000000000C',
    },
    meta: { '/m/a.wav': { grouping: 'Bases' }, '/m/c.wav': { year: '1999' } },
    missing: 0,
    total: 3,
  }

  function withLibrary(): void {
    savePlaylistListCache([{ persistentId: LIBRARY, name: 'Music', count: 3, library: true }])
    savePlaylistCache(LIBRARY, library)
  }

  it('is built from the tracks it holds, in its own order, out of the library read', () => {
    withLibrary()
    savePlaylistMembers({ BBBBBBBBBBBBBBB2: ['000000000000000C', '000000000000000A'] })

    expect(derivedPlaylistCache('BBBBBBBBBBBBBBB2')).toEqual({
      paths: ['/m/c.wav', '/m/a.wav'],
      persistentIds: { '/m/c.wav': '000000000000000C', '/m/a.wav': '000000000000000A' },
      meta: { '/m/c.wav': { year: '1999' }, '/m/a.wav': { grouping: 'Bases' } },
      missing: 0,
      total: 2,
    })
  })

  // A streaming row has no file in the library read; it is counted, as a whole read counts it,
  // so the "22 of 24" the column shows is right from the first paint.
  it('counts a track the library read holds no file for as missing', () => {
    withLibrary()
    savePlaylistMembers({ BBBBBBBBBBBBBBB2: ['000000000000000B', 'FFFFFFFFFFFFFFFF'] })

    expect(derivedPlaylistCache('BBBBBBBBBBBBBBB2')).toMatchObject({
      paths: ['/m/b.wav'],
      missing: 1,
      total: 2,
    })
  })

  it('is nothing when the membership or the library read is not known', () => {
    savePlaylistMembers({})
    expect(derivedPlaylistCache('CCCCCCCCCCCCCCC3')).toBeNull()
  })
})

describe('forgetTrackLocation', () => {
  // An entry Surco points at another file is resolved again on the next read, whatever
  // Music did with its modified date.
  it('drops the one track and keeps the rest', () => {
    saveTrackLocations({
      AAAAAAAAAAAAAAA1: { path: '/m/a.wav', modified: '1' },
      BBBBBBBBBBBBBBB2: { path: '/m/b.wav', modified: '2' },
    })
    forgetTrackLocation('AAAAAAAAAAAAAAA1')
    expect(loadTrackLocations()).toEqual({ BBBBBBBBBBBBBBB2: { path: '/m/b.wav', modified: '2' } })
  })
})

describe('a library read while Surco relinks a track', () => {
  const US = '\u001f'
  const RS = '\u001e'
  const GS = '\u001d'
  const KEPT = 'CCCCCCCCCCCCCCC3'
  const STALE = 'DDDDDDDDDDDDDDD4'
  const row = (pid: string, modified: string) =>
    ['', pid, '', '0', '', '0', '0', '0', '0', 'computed', modified].join(US)

  // The locations script waits seconds on a NAS outside Music's queue. A relink that lands
  // meanwhile forgets the old file; saving the snapshot taken before the wait brought that
  // file back and the next read took it as good.
  it('keeps forgotten the files of tracks Surco relinked while the locations were read', async () => {
    saveTrackLocations({ [KEPT]: { path: '/m/old-kept.wav', modified: 'M1' } })
    const run = vi.fn(async (script: string) => {
      if (!script.includes('location.path'))
        return `2${GS}${row(KEPT, 'M1')}${RS}${row(STALE, 'M2')}`
      forgetTrackLocation(KEPT)
      forgetTrackLocation(STALE)
      return `${STALE}${US}/m/old-stale.wav`
    })

    const result = await readLibraryPlaylist('PLAYLIST', run)

    expect(loadTrackLocations()).toEqual({})
    expect(result.paths).toEqual([])
  })
})

describe('a library read after Music moved its media folder', () => {
  const US = '\u001f'
  const RS = '\u001e'
  const GS = '\u001d'
  const A = 'AAAAAAAAAAAAAAA1'
  const B = 'BBBBBBBBBBBBBBB2'
  const OLD = '/Volumes/Old/Music/Music/Media.localized/'
  const NEW = '/Volumes/Public/Music/Music/Media.localized/'
  const row = (pid: string) => ['', pid, '', '0', '', '0', '0', '0', '0', 'computed', 'M'].join(US)
  const listing = `2${GS}${row(A)}${RS}${row(B)}`
  const shares = async () => ['/Volumes/Old', '/Volumes/Public']

  // Moving the library to a NAS rewrites every location without touching a modified date: the
  // cached files were all gone and the playlist said 273 of 275 tracks had no file on disk.
  it('resolves again the tracks whose media folder is no longer there', async () => {
    saveTrackLocations({
      [A]: { path: `${OLD}Music/X/a.wav`, modified: 'M' },
      [B]: { path: `${OLD}Music/Y/b.wav`, modified: 'M' },
    })
    const run = vi.fn(async (script: string) =>
      script.includes('location.path')
        ? `${A}${US}${NEW}Music/X/a.wav${RS}${B}${US}${NEW}Music/Y/b.wav`
        : listing,
    )

    const result = await readLibraryPlaylist('PLAYLIST', run, async () => false, shares)

    expect(result.paths).toEqual([`${NEW}Music/X/a.wav`, `${NEW}Music/Y/b.wav`])
    expect(loadTrackLocations()[A]?.path).toBe(`${NEW}Music/X/a.wav`)
  })

  // Music moved 270 of the 275 tracks added lately to the NAS and left two at home (02/12): the
  // sample fell on one of those two, the folder passed as unmoved and the list showed 5 rows.
  // An external disk mounts under /Volumes like a NAS and can hold the same mix.
  it.each([
    ['home', '/Users/dj/Music/Music/Media.localized/'],
    ['external disk', '/Volumes/SSD/Music/Media.localized/'],
  ])(
    'resolves again a moved file whose %s folder still holds tracks Music keeps there',
    async (_, HOME) => {
      saveTrackLocations({
        [A]: { path: `${HOME}Music/X/a.wav`, modified: 'M' },
        [B]: { path: `${HOME}Music/Y/b.wav`, modified: 'M' },
      })
      const scripts: string[] = []
      const run = vi.fn(async (script: string) => {
        scripts.push(script)
        return script.includes('location.path')
          ? `${A}${US}${HOME}Music/X/a.wav${RS}${B}${US}${NEW}Music/Y/b.wav`
          : listing
      })

      const result = await readLibraryPlaylist(
        'PLAYLIST',
        run,
        async (path) => path === `${HOME}Music/X/a.wav`,
        shares,
      )

      expect(result.paths).toEqual([`${HOME}Music/X/a.wav`, `${NEW}Music/Y/b.wav`])
      expect(scripts.slice(1).join()).not.toContain(A)
    },
  )

  // A deleted file leaves Music pointing at the same path on every open: asking about each one
  // would add a read of every dead file to each open of the playlist.
  it('asks Music about one missing file per folder on this Mac', async () => {
    const HOME = '/Users/dj/Music/Music/Media.localized/'
    saveTrackLocations({
      [A]: { path: `${HOME}Music/X/a.wav`, modified: 'M' },
      [B]: { path: `${HOME}Music/Y/b.wav`, modified: 'M' },
    })
    const scripts: string[] = []
    const run = vi.fn(async (script: string) => {
      scripts.push(script)
      return script.includes('location.path') ? `${A}${US}${HOME}Music/X/a.wav` : listing
    })

    await readLibraryPlaylist('PLAYLIST', run, async () => false, shares)

    expect(scripts).toHaveLength(2)
    expect(scripts[1]).toContain(A)
    expect(scripts[1]).not.toContain(B)
  })

  // Checking every file cost 9 to 18 s on a NAS over wifi; one file tells for its whole folder.
  it('checks one file per media folder and trusts the rest when it is there', async () => {
    saveTrackLocations({
      [A]: { path: `${OLD}Music/X/a.wav`, modified: 'M' },
      [B]: { path: `${OLD}Music/Y/b.wav`, modified: 'M' },
    })
    const run = vi.fn(async () => listing)
    const exists = vi.fn(async () => true)

    const result = await readLibraryPlaylist('PLAYLIST', run, exists, shares)

    expect(exists).toHaveBeenCalledTimes(1)
    expect(run).toHaveBeenCalledTimes(1)
    expect(result.paths).toEqual([`${OLD}Music/X/a.wav`, `${OLD}Music/Y/b.wav`])
  })

  // A track Music modified may have had its file renamed with it: its old file being gone says
  // nothing of the folder, and taking it as the sample resolved the whole library again (41 s
  // for 2,171 tracks on a warm NAS).
  it('takes the sample from a track Music has not modified since', async () => {
    saveTrackLocations({
      [A]: { path: `${OLD}Music/X/a.wav`, modified: 'EARLIER' },
      [B]: { path: `${OLD}Music/Y/b.wav`, modified: 'M' },
    })
    const scripts: string[] = []
    const run = vi.fn(async (script: string) => {
      scripts.push(script)
      return script.includes('location.path') ? `${A}${US}${OLD}Music/X/a2.wav` : listing
    })

    await readLibraryPlaylist(
      'PLAYLIST',
      run,
      async (path) => path === `${OLD}Music/Y/b.wav`,
      shares,
    )

    expect(scripts[1]).toContain(A)
    expect(scripts[1]).not.toContain(B)
  })

  // A file deleted in Finder, or a NAS that is off, leaves Music pointing at the same path: the
  // folder has not moved, and resolving the whole library again would do so on every open.
  it('trusts the folder when Music still gives the missing file the same location', async () => {
    saveTrackLocations({
      [A]: { path: `${OLD}Music/X/a.wav`, modified: 'M' },
      [B]: { path: `${OLD}Music/Y/b.wav`, modified: 'M' },
    })
    const scripts: string[] = []
    const run = vi.fn(async (script: string) => {
      scripts.push(script)
      return script.includes('location.path') ? `${A}${US}${OLD}Music/X/a.wav` : listing
    })

    const result = await readLibraryPlaylist('PLAYLIST', run, async () => false, shares)

    expect(scripts).toHaveLength(2)
    expect(scripts[1]).not.toContain(B)
    expect(result.paths).toEqual([`${OLD}Music/X/a.wav`, `${OLD}Music/Y/b.wav`])
  })

  // Files kept outside Music's folder can sit in hundreds of folders; checking one per folder
  // would bring back a stat per file over the network.
  it('checks one file per volume for files kept outside Music’s folder', async () => {
    saveTrackLocations({
      [A]: { path: '/Volumes/Public/Downloads/one/a.wav', modified: 'M' },
      [B]: { path: '/Volumes/Public/Promos/2026/b.wav', modified: 'M' },
    })
    const exists = vi.fn(async () => true)

    await readLibraryPlaylist('PLAYLIST', async () => listing, exists, shares)

    expect(exists).toHaveBeenCalledTimes(1)
  })
})

// A playlist read trusts one file per folder on a network share, as checking each one there
// cost 9 to 18 s; the list's own disk check after it paints still finds every file that is
// gone, and those come back here so a folder Music moved only in part is noticed too.
describe('relocating the Music tracks the disk check found gone', () => {
  const US = '\u001f'
  const RS = '\u001e'
  const A = 'AAAAAAAAAAAAAAA1'
  const B = 'BBBBBBBBBBBBBBB2'
  const C = 'CCCCCCCCCCCCCCC3'
  const OLD = '/Volumes/Old/Music/Media.localized/'
  const NEW = '/Volumes/Public/Music/Media.localized/'

  it('takes the new file of a gone track Music moved, leaving the ones that stayed', async () => {
    saveTrackLocations({
      [A]: { path: `${OLD}Music/X/a.wav`, modified: 'M' },
      [B]: { path: `${OLD}Music/Y/b.wav`, modified: 'M' },
      [C]: { path: `${OLD}Music/Z/c.wav`, modified: 'M' },
    })
    const scripts: string[] = []
    const run = vi.fn(async (script: string) => {
      scripts.push(script)
      return `${B}${US}${NEW}Music/Y/b.wav${RS}${C}${US}${NEW}Music/Z/c.wav`
    })

    expect(
      await relocateMusicTracks(
        [
          { persistentId: B, path: `${OLD}Music/Y/b.wav` },
          { persistentId: C, path: `${OLD}Music/Z/c.wav` },
        ],
        run,
      ),
    ).toEqual([B, C])

    expect(loadTrackLocations()[B]).toEqual({ path: `${NEW}Music/Y/b.wav`, modified: 'M' })
    expect(loadTrackLocations()[C]?.path).toBe(`${NEW}Music/Z/c.wav`)
    expect(loadTrackLocations()[A]?.path).toBe(`${OLD}Music/X/a.wav`)
    expect(scripts.join()).not.toContain(A)
  })

  // A deleted file leaves Music pointing at the same path on every open: one question per
  // folder, not one per dead file, and nothing to read again.
  it('asks about one gone track per folder and changes nothing when Music still has it there', async () => {
    saveTrackLocations({
      [B]: { path: `${OLD}Music/Y/b.wav`, modified: 'M' },
      [C]: { path: `${OLD}Music/Z/c.wav`, modified: 'M' },
    })
    const scripts: string[] = []
    const run = vi.fn(async (script: string) => {
      scripts.push(script)
      return `${B}${US}${OLD}Music/Y/b.wav`
    })

    expect(
      await relocateMusicTracks(
        [
          { persistentId: B, path: `${OLD}Music/Y/b.wav` },
          { persistentId: C, path: `${OLD}Music/Z/c.wav` },
        ],
        run,
      ),
    ).toEqual([])

    expect(scripts).toHaveLength(1)
    expect(scripts[0]).not.toContain(C)
    expect(loadTrackLocations()[C]?.path).toBe(`${OLD}Music/Z/c.wav`)
  })

  // The list may have come from Music's own read or from a snapshot, not from the cache: Music
  // giving the file the list already had is no move, whatever the cache held.
  it('takes as moved only a file other than the one the list had', async () => {
    saveTrackLocations({ [B]: { path: `${OLD}Music/Y/b.wav`, modified: 'M' } })
    const run = vi.fn(async () => `${B}${US}${NEW}Music/Y/b.wav`)

    const moved = await relocateMusicTracks([{ persistentId: B, path: `${NEW}Music/Y/b.wav` }], run)

    expect(moved).toEqual([])
    expect(run).toHaveBeenCalledTimes(1)
  })
})

// Consolidate copies the files into Music's folder and leaves the originals, so every check that
// looks at the disk passes while Music and the DJ programs use the copies: only asking Music
// where each track is tells. Done once per playlist and session, after it shows.
describe('verifying the files of an open Music playlist against Music', () => {
  const US = '\u001f'
  const RS = '\u001e'
  const A = 'AAAAAAAAAAAAAAA1'
  const B = 'BBBBBBBBBBBBBBB2'
  const HOME = '/Users/dj/Music/'
  const COPY = '/Volumes/Public/Music/Media.localized/'

  it('keeps the file Music now uses for a track whose old file is still on disk, and says which', async () => {
    saveTrackLocations({
      [A]: { path: `${HOME}a.wav`, modified: 'M' },
      [B]: { path: `${COPY}Music/b.wav`, modified: 'M' },
    })
    const run = vi.fn(async () => `${A}${US}${COPY}Music/a.wav${RS}${B}${US}${COPY}Music/b.wav`)

    expect(await verifyMusicLocations([A, B], run)).toEqual([
      { from: `${HOME}a.wav`, to: `${COPY}Music/a.wav` },
    ])
    expect(loadTrackLocations()[A]).toEqual({ path: `${COPY}Music/a.wav`, modified: 'M' })
  })

  it('says nothing moved when Music has every track where Surco has it', async () => {
    saveTrackLocations({ [A]: { path: `${HOME}a.wav`, modified: 'M' } })
    const run = vi.fn(async () => `${A}${US}${HOME}a.wav`)

    expect(await verifyMusicLocations([A], run)).toEqual([])
  })

  // A track Music marks with "!" has no file to move a row to: the next read sorts it out.
  it('takes no track Music gives no file for as moved', async () => {
    saveTrackLocations({ [A]: { path: `${HOME}a.wav`, modified: 'M' } })
    const run = vi.fn(async () => '')

    expect(await verifyMusicLocations([A], run)).toEqual([])
  })

  it('asks Music nothing for tracks Surco never resolved, which the next read resolves anyway', async () => {
    saveTrackLocations({})
    const run = vi.fn(async () => '')

    expect(await verifyMusicLocations([A], run)).toEqual([])
    expect(run).not.toHaveBeenCalled()
  })

  // The ids travel inside the script, which goes to osascript as an argument: tens of thousands
  // of them passed the argument limit of macOS.
  it('asks Music in batches, so a library of tens of thousands of tracks fits each call', async () => {
    const ids = Array.from({ length: 4500 }, (_, i) => `ID${String(i).padStart(14, '0')}`)
    saveTrackLocations(
      Object.fromEntries(ids.map((id) => [id, { path: `${HOME}${id}.wav`, modified: 'M' }])),
    )
    const scripts: string[] = []
    const run = vi.fn(async (script: string) => {
      scripts.push(script)
      return ''
    })

    await verifyMusicLocations(ids, run)

    expect(scripts.length).toBeGreaterThan(1)
    for (const script of scripts) expect(script.length).toBeLessThan(200_000)
  })

  // A read can store a newer stamp for a track while Music is being asked: keeping the older
  // one would make the next read resolve the track again for nothing.
  it('leaves a track another read stored meanwhile as that read left it', async () => {
    saveTrackLocations({ [A]: { path: `${HOME}a.wav`, modified: 'M1' } })
    const run = vi.fn(async () => {
      saveTrackLocations({ [A]: { path: `${COPY}a.wav`, modified: 'M2' } })
      return `${A}${US}${COPY}a.wav`
    })

    await verifyMusicLocations([A], run)

    expect(loadTrackLocations()[A]).toEqual({ path: `${COPY}a.wav`, modified: 'M2' })
  })
})
