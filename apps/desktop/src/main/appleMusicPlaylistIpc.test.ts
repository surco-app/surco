import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const handlers = new Map<string, (...args: unknown[]) => unknown>()

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp' },
  shell: { showItemInFolder: vi.fn(), trashItem: vi.fn() },
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => {
      handlers.set(channel, fn)
    },
  },
}))

vi.mock('electron-log/main', () => ({
  default: { warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

const dumpAppleMusicPlaylists = vi.fn()
const readAppleMusicPlaylist = vi.fn()
const readAppleMusicEntry = vi.fn()
const readLibraryPlaylist = vi.fn()
const readPlaylistMembers = vi.fn()
const readMusicRecentCount = vi.fn()
vi.mock('./appleMusicPlaylists', () => ({
  readLibraryPlaylist: (...a: unknown[]) => readLibraryPlaylist(...a),
  readPlaylistMembers: (...a: unknown[]) => readPlaylistMembers(...a),
  readMusicRecentCount: (...a: unknown[]) => readMusicRecentCount(...a),
  dumpAppleMusicPlaylists: (...a: unknown[]) => dumpAppleMusicPlaylists(...a),
  readAppleMusicPlaylist: (...a: unknown[]) => readAppleMusicPlaylist(...a),
  readAppleMusicEntry: (...a: unknown[]) => readAppleMusicEntry(...a),
}))

vi.mock('./applemusic', () => ({
  addToAppleMusic: vi.fn(),
  appleMusicLimiter: { run: (fn: () => unknown) => fn() },
  deleteFromAppleMusic: vi.fn(),
  dumpAppleMusicLibrary: vi.fn(),
  revealInAppleMusic: vi.fn(),
  runOsascript: vi.fn(),
  updateInAppleMusic: vi.fn(),
}))
vi.mock('./activity', () => ({
  activity: { track: (_k: string, _l: string, fn: () => unknown) => fn() },
}))
vi.mock('./appleMusicLibraryCache', () => ({
  loadLibraryCache: vi.fn(),
  saveLibraryCache: vi.fn(),
}))
const savePlaylistCache = vi.fn()
const loadPlaylistCache = vi.fn()
const savePlaylistMembers = vi.fn()
const derivedPlaylistCache = vi.fn()
vi.mock('./appleMusicPlaylistCache', () => ({
  savePlaylistCache: (...a: unknown[]) => savePlaylistCache(...a),
  loadPlaylistCache: (...a: unknown[]) => loadPlaylistCache(...a),
  savePlaylistMembers: (...a: unknown[]) => savePlaylistMembers(...a),
  derivedPlaylistCache: (...a: unknown[]) => derivedPlaylistCache(...a),
  savePlaylistListCache: () => {},
  loadPlaylistListCache: () => null,
}))
vi.mock('./cover', () => ({ hasCoverSource: () => false, prepareProcessedCover: vi.fn() }))

// ./ffmpeg pulls in ./binaries, which resolves the bundled ffprobe at import
// time from the @ffprobe-installer package for the host platform. On a Linux CI
// runner that package is absent and the whole file dies before any test runs.
// Nothing here reaches readMeta: hasCoverSource is stubbed false above.
vi.mock('./ffmpeg', () => ({ readMeta: vi.fn() }))
vi.mock('./i18n', () => ({ createMenuT: () => (k: string) => k }))
vi.mock('./settings', () => ({ getSettings: () => ({}) }))

const realPlatform = process.platform
function setPlatform(value: string): void {
  Object.defineProperty(process, 'platform', { value, configurable: true })
}

async function register(): Promise<void> {
  handlers.clear()
  vi.resetModules()
  const { registerAppleMusicIpc } = await import('./appleMusicIpc')
  registerAppleMusicIpc()
}

beforeEach(() => {
  dumpAppleMusicPlaylists.mockReset()
  readAppleMusicPlaylist.mockReset()
  readAppleMusicEntry.mockReset()
  readLibraryPlaylist.mockReset()
  savePlaylistCache.mockReset()
  loadPlaylistCache.mockReset()
  readPlaylistMembers.mockReset().mockResolvedValue({})
  savePlaylistMembers.mockReset()
  derivedPlaylistCache.mockReset().mockReturnValue(null)
  setPlatform('darwin')
})

afterEach(() => {
  Object.defineProperty(process, 'platform', { value: realPlatform, configurable: true })
})

describe('applemusic:playlists', () => {
  it('returns the playlists on macOS', async () => {
    dumpAppleMusicPlaylists.mockResolvedValue([
      { name: 'Sesión sábado', count: 128, persistentId: 'A1B2C3D4E5F60718' },
    ])
    await register()
    const rows = await handlers.get('applemusic:playlists')?.({})
    expect(rows).toEqual([{ name: 'Sesión sábado', count: 128, persistentId: 'A1B2C3D4E5F60718' }])
  })

  // Opening the Music tab is when its playlists are read again, and knowing which tracks each
  // holds is what lets one never read whole open at once.
  it('keeps which tracks every playlist holds each time the playlists are listed', async () => {
    dumpAppleMusicPlaylists.mockResolvedValue([])
    readPlaylistMembers.mockResolvedValue({ A1B2C3D4E5F60718: ['000000000000000A'] })
    await register()
    await handlers.get('applemusic:playlists')?.({})
    await vi.waitFor(() =>
      expect(savePlaylistMembers).toHaveBeenCalledWith({ A1B2C3D4E5F60718: ['000000000000000A'] }),
    )
  })

  it('returns nothing off macOS without spawning osascript, which does not exist there', async () => {
    // The renderer never offers the button off macOS, but a handler that shelled out
    // anyway would turn a stray call into a spawn failure instead of an empty list.
    setPlatform('win32')
    await register()
    const rows = await handlers.get('applemusic:playlists')?.({})
    expect(rows).toEqual([])
    expect(dumpAppleMusicPlaylists).not.toHaveBeenCalled()
  })
})

describe('applemusic:playlistTracks', () => {
  it('returns the paths and how many tracks had no file', async () => {
    readAppleMusicPlaylist.mockResolvedValue({ paths: ['/m/a.aiff'], missing: 6 })
    await register()
    const out = await handlers.get('applemusic:playlistTracks')?.({}, 'A1B2C3D4E5F60718')
    expect(out).toEqual({ paths: ['/m/a.aiff'], missing: 6 })
  })

  it('reads the playlist the renderer asked for, by persistent ID', async () => {
    readAppleMusicPlaylist.mockResolvedValue({ paths: [], missing: 0 })
    await register()
    await handlers.get('applemusic:playlistTracks')?.({}, 'FFEEDDCCBBAA9988', 201, 400)
    expect(readAppleMusicPlaylist).toHaveBeenCalledWith('FFEEDDCCBBAA9988', 201, 400)
  })

  it('returns an empty result off macOS instead of spawning osascript', async () => {
    setPlatform('win32')
    await register()
    const out = await handlers.get('applemusic:playlistTracks')?.({}, 'A1B2C3D4E5F60718')
    expect(out).toEqual({ paths: [], missing: 0 })
    expect(readAppleMusicPlaylist).not.toHaveBeenCalled()
  })
})

describe('applemusic:libraryPlaylistTracks', () => {
  it('returns the whole playlist read from the library database', async () => {
    readLibraryPlaylist.mockResolvedValue({ paths: ['/m/a.aiff'], missing: 0, total: 1 })
    await register()
    const out = await handlers.get('applemusic:libraryPlaylistTracks')?.({}, 'A1B2C3D4E5F60718')
    expect(readLibraryPlaylist).toHaveBeenCalledWith('A1B2C3D4E5F60718')
    expect(out).toEqual({ paths: ['/m/a.aiff'], missing: 0, total: 1 })
  })

  it('keeps the read, so the playlist opens at once next time', async () => {
    readLibraryPlaylist.mockResolvedValue({ paths: ['/m/a.aiff'], missing: 0, total: 1 })
    await register()
    await handlers.get('applemusic:libraryPlaylistTracks')?.({}, 'A1B2C3D4E5F60718')
    expect(savePlaylistCache).toHaveBeenCalledWith('A1B2C3D4E5F60718', {
      paths: ['/m/a.aiff'],
      missing: 0,
      total: 1,
    })
  })

  // The database may not hold a playlist made seconds ago, or may be closed to Surco: the
  // renderer then asks Music, so a failed read must say so rather than fail the playlist.
  it('returns null when the database cannot give the playlist', async () => {
    readLibraryPlaylist.mockRejectedValue(new Error('playlist not in the library database'))
    await register()
    expect(
      await handlers.get('applemusic:libraryPlaylistTracks')?.({}, 'A1B2C3D4E5F60718'),
    ).toBeNull()
  })

  it('returns null off macOS without spawning osascript', async () => {
    setPlatform('win32')
    await register()
    expect(
      await handlers.get('applemusic:libraryPlaylistTracks')?.({}, 'A1B2C3D4E5F60718'),
    ).toBeNull()
    expect(readLibraryPlaylist).not.toHaveBeenCalled()
  })
})

// The tree shows Recently added with its count before it is opened, counted the way the list
// will show it: each file once, and each file-less row.
describe('applemusic:recentCount', () => {
  it('counts the tracks added lately, from the library database', async () => {
    readMusicRecentCount.mockResolvedValue(164)
    await register()
    expect(await handlers.get('applemusic:recentCount')?.({})).toBe(164)
  })

  it('counts none when the database cannot be read, so the tab still opens', async () => {
    readMusicRecentCount.mockRejectedValue(new Error('library database closed'))
    await register()
    expect(await handlers.get('applemusic:recentCount')?.({})).toBe(0)
  })

  it('counts none off macOS without spawning osascript', async () => {
    setPlatform('win32')
    await register()
    expect(await handlers.get('applemusic:recentCount')?.({})).toBe(0)
    expect(readMusicRecentCount).not.toHaveBeenCalled()
  })
})

describe('applemusic:playlistCached', () => {
  it('returns the last whole read of the playlist', async () => {
    loadPlaylistCache.mockReturnValue({ paths: ['/m/a.aiff'], missing: 0 })
    await register()
    const out = await handlers.get('applemusic:playlistCached')?.({}, 'A1B2C3D4E5F60718')
    expect(loadPlaylistCache).toHaveBeenCalledWith('A1B2C3D4E5F60718')
    expect(out).toEqual({ paths: ['/m/a.aiff'], missing: 0 })
  })

  it('puts a playlist never read whole together from the library read', async () => {
    loadPlaylistCache.mockReturnValue(null)
    derivedPlaylistCache.mockReturnValue({ paths: ['/m/b.aiff'], missing: 0 })
    await register()
    const out = await handlers.get('applemusic:playlistCached')?.({}, 'A1B2C3D4E5F60718')
    expect(derivedPlaylistCache).toHaveBeenCalledWith('A1B2C3D4E5F60718')
    expect(out).toEqual({ paths: ['/m/b.aiff'], missing: 0 })
  })

  it('returns null off macOS', async () => {
    setPlatform('win32')
    await register()
    expect(await handlers.get('applemusic:playlistCached')?.({}, 'A1B2C3D4E5F60718')).toBeNull()
  })
})

describe('applemusic:entryMeta', () => {
  it('returns what Music holds for the loaded file', async () => {
    readAppleMusicEntry.mockResolvedValue({
      paths: ['/m/a.wav'],
      persistentIds: { '/m/a.wav': 'A1B2C3D4E5F60718' },
      meta: { '/m/a.wav': { grouping: 'Cantaditas, Rockola' } },
      missing: 0,
    })
    await register()
    const out = await handlers.get('applemusic:entryMeta')?.({}, '/m/a.wav', ['A1B2C3D4E5F60718'])
    expect(readAppleMusicEntry).toHaveBeenCalledWith('/m/a.wav', ['A1B2C3D4E5F60718'])
    expect(out).toMatchObject({ grouping: 'Cantaditas, Rockola' })
  })

  // The library copy is another file, a WAV whose grouping lives only in Music's database:
  // asked by the copy's path, main hands back that entry, not the one of the open file.
  it("returns the library copy's entry when asked with the copy's own path", async () => {
    readAppleMusicEntry.mockImplementation(async (path: string) =>
      path === '/m/old/a.wav'
        ? {
            paths: [path],
            persistentIds: { [path]: 'A1B2C3D4E5F60718' },
            meta: { [path]: { grouping: 'Bases' } },
            missing: 0,
          }
        : { paths: [], persistentIds: {}, meta: {}, missing: 0 },
    )
    await register()
    const out = await handlers.get('applemusic:entryMeta')?.({}, '/m/old/a.wav', [
      'A1B2C3D4E5F60718',
    ])
    expect(out).toEqual({ grouping: 'Bases' })
  })

  it('returns null when no candidate entry is this file', async () => {
    readAppleMusicEntry.mockResolvedValue({ paths: [], persistentIds: {}, meta: {}, missing: 0 })
    await register()
    expect(await handlers.get('applemusic:entryMeta')?.({}, '/m/a.wav', ['X'])).toBeNull()
  })

  it('returns null off macOS without spawning osascript', async () => {
    setPlatform('win32')
    await register()
    expect(await handlers.get('applemusic:entryMeta')?.({}, '/m/a.wav', ['X'])).toBeNull()
    expect(readAppleMusicEntry).not.toHaveBeenCalled()
  })
})
