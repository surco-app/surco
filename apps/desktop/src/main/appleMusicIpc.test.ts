import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BackupPolicy } from '../shared/backupPolicy'
import type { TrashEntry } from '../shared/types'
import { configureBackupDiscarder, configureOriginalKeeper, policyKeeper } from './originalKeeper'

// The handlers are registered against a stub ipcMain so each test can invoke one directly
// with the job the renderer would have sent, without an Electron runtime.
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

const logError = vi.fn()
vi.mock('electron-log/main', () => ({
  default: { warn: vi.fn(), error: (...args: unknown[]) => logError(...args), debug: vi.fn() },
}))

const trashRecoverably = vi.fn()
vi.mock('./recoverableTrash', () => ({
  trashRecoverably: (...args: unknown[]) => trashRecoverably(...args),
}))

const addToAppleMusic = vi.fn()
const deleteFromAppleMusic = vi.fn()
const setAppleMusicField = vi.fn()
const updateInAppleMusic = vi.fn()
const appleMusicEntryLocation = vi.fn()
const musicEntryLocationIfOpen = vi.fn()
const dumpAppleMusicLibrary = vi.fn()
const runOsascript = vi.fn()
vi.mock('./applemusic', () => ({
  buildMusicRunningScript: () => 'return application "Music" is running',
  runOsascript: (...args: unknown[]) => runOsascript(...args),
  appleMusicEntryLocation: (...args: unknown[]) => appleMusicEntryLocation(...args),
  musicEntryLocationIfOpen: (...args: unknown[]) => musicEntryLocationIfOpen(...args),
  addToAppleMusic: (...args: unknown[]) => addToAppleMusic(...args),
  appleMusicLimiter: { run: (fn: () => unknown) => fn() },
  deleteFromAppleMusic: (...args: unknown[]) => deleteFromAppleMusic(...args),
  dumpAppleMusicLibrary: (...args: unknown[]) => dumpAppleMusicLibrary(...args),
  revealInAppleMusic: vi.fn(),
  setAppleMusicField: (...args: unknown[]) => setAppleMusicField(...args),
  updateInAppleMusic: (...args: unknown[]) => updateInAppleMusic(...args),
}))

vi.mock('./activity', () => ({
  activity: { track: (_k: string, _l: string, fn: () => unknown) => fn() },
}))
const saveLibraryCache = vi.fn()
vi.mock('./appleMusicLibraryCache', () => ({
  loadLibraryCache: vi.fn(),
  saveLibraryCache: (...args: unknown[]) => saveLibraryCache(...args),
}))
const loadPlaylistCache = vi.fn()
const derivedPlaylistCache = vi.fn()
vi.mock('./appleMusicPlaylistCache', () => ({
  derivedPlaylistCache: (...args: unknown[]) => derivedPlaylistCache(...args),
  loadPlaylistCache: (...args: unknown[]) => loadPlaylistCache(...args),
  loadPlaylistListCache: vi.fn(),
  savePlaylistCache: vi.fn(),
  savePlaylistListCache: vi.fn(),
  savePlaylistMembers: vi.fn(),
}))
vi.mock('./cover', () => ({ hasCoverSource: () => false, prepareProcessedCover: vi.fn() }))
vi.mock('./i18n', () => ({ createMenuT: () => (k: string) => k }))
vi.mock('./settings', () => ({ getSettings: () => ({}) }))

const readMeta = vi.fn()
vi.mock('./ffmpeg', () => ({
  readMeta: (...args: unknown[]) => readMeta(...args),
  convertTmpPath: (file: string) => `${file}.surco-tmp`,
}))
const fetchAppleMusicArtwork = vi.fn()
const fetchOpenMusicArtwork = vi.fn(async (): Promise<{ path: string; url: string }[]> => [])
const keptArtwork = vi.fn(async (): Promise<{ path: string; url: string }[]> => [])
vi.mock('./appleMusicArtwork', async (importOriginal) => ({
  missingArtwork: (await importOriginal<typeof import('./appleMusicArtwork')>()).missingArtwork,
  artworkDir: async () => '/tmp/art',
  fetchAppleMusicArtwork: (...args: unknown[]) => fetchAppleMusicArtwork(...args),
  fetchOpenMusicArtwork: (...args: unknown[]) => fetchOpenMusicArtwork(...(args as [])),
  keptArtwork: (...args: unknown[]) => keptArtwork(...(args as [])),
}))
const readAppleMusicPlaylist = vi.fn()
const readLibraryPlaylist = vi.fn()
const dumpAppleMusicPlaylists = vi.fn()
const readAppleMusicEntry = vi.fn()
vi.mock('./appleMusicPlaylists', () => ({
  dumpAppleMusicPlaylists: (...args: unknown[]) => dumpAppleMusicPlaylists(...args),
  readAppleMusicEntry: (...args: unknown[]) => readAppleMusicEntry(...args),
  readAppleMusicPlaylist: (...args: unknown[]) => readAppleMusicPlaylist(...args),
  readLibraryPlaylist: (...args: unknown[]) => readLibraryPlaylist(...args),
  readPlaylistMembers: vi.fn().mockResolvedValue({}),
}))

const JOB = {
  outputPath: '/music/Castion - El Consentido.aiff',
  meta: { title: 'El Consentido', artist: 'Castion' },
}

describe('applemusic:library', () => {
  const original = process.platform
  const SAVED = [{ title: 'Song', artist: 'Artist', persistentId: '0123456789ABCDEF' }]

  beforeEach(() => {
    handlers.clear()
    dumpAppleMusicLibrary.mockReset()
    saveLibraryCache.mockReset()
    runOsascript.mockReset()
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
  })

  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: original, configurable: true })
  })

  // Reading the library of a closed Music opened it and kept it busy reading every track as
  // Surco's window opened. A closed Music is not read and answers null, which the window
  // replaces with the library it saved last time.
  it('leaves a closed Music closed and answers null', async () => {
    runOsascript.mockResolvedValue('false\n')
    const { registerAppleMusicIpc } = await import('./appleMusicIpc')
    registerAppleMusicIpc()

    expect(await handlers.get('applemusic:library')?.(null)).toBeNull()
    expect(dumpAppleMusicLibrary).not.toHaveBeenCalled()
  })

  it('answers null when Music quits before the read', async () => {
    runOsascript.mockResolvedValue('true\n')
    dumpAppleMusicLibrary.mockResolvedValue(null)
    const { registerAppleMusicIpc } = await import('./appleMusicIpc')
    registerAppleMusicIpc()

    expect(await handlers.get('applemusic:library')?.(null)).toBeNull()
    expect(saveLibraryCache).not.toHaveBeenCalled()
  })

  it('saves and answers the library an open Music gave', async () => {
    runOsascript.mockResolvedValue('true\n')
    dumpAppleMusicLibrary.mockResolvedValue(SAVED)
    const { registerAppleMusicIpc } = await import('./appleMusicIpc')
    registerAppleMusicIpc()

    expect(await handlers.get('applemusic:library')?.(null)).toEqual(SAVED)
    expect(saveLibraryCache).toHaveBeenCalledWith(SAVED)
  })
})

describe('applemusic:add logging', () => {
  beforeEach(async () => {
    handlers.clear()
    logError.mockClear()
    addToAppleMusic.mockReset()
    const { registerAppleMusicIpc } = await import('./appleMusicIpc')
    registerAppleMusicIpc()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  // A failed send left nothing behind: the log only ever recorded update checks, so a user
  // reporting "it said something about an index" had no trace to send and neither did we.
  // AppleScript's own wording is the one line that identifies which step of the bridge
  // broke, so it has to survive into the log even though the renderer shows it too.
  it('records the failure, the file and the AppleScript message', async () => {
    const original = process.platform
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    addToAppleMusic.mockRejectedValue(
      new Error('Argument out of range: index must be less than -1'),
    )

    await expect(handlers.get('applemusic:add')?.(null, JOB)).rejects.toThrow('index must be less')

    expect(logError).toHaveBeenCalled()
    const logged = logError.mock.calls.flat().join(' ')
    // Without the path, a log from a 40-track batch names no culprit.
    expect(logged).toContain('/music/Castion - El Consentido.aiff')
    expect(logged).toContain('index must be less than -1')

    Object.defineProperty(process, 'platform', { value: original, configurable: true })
  })

  it('stays quiet when the add succeeds', async () => {
    const original = process.platform
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    addToAppleMusic.mockResolvedValue('ABC123')

    await handlers.get('applemusic:add')?.(null, JOB)

    expect(logError).not.toHaveBeenCalled()

    Object.defineProperty(process, 'platform', { value: original, configurable: true })
  })
})

describe('applemusic:delete', () => {
  const original = process.platform
  const libraryHolds = vi.fn()

  beforeEach(async () => {
    handlers.clear()
    trashRecoverably.mockReset()
    deleteFromAppleMusic.mockReset()
    libraryHolds.mockReset()
    libraryHolds.mockResolvedValue(false)
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    const { registerAppleMusicIpc } = await import('./appleMusicIpc')
    registerAppleMusicIpc({ libraryHolds })
  })

  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: original, configurable: true })
  })

  const run = () => handlers.get('applemusic:delete')?.(null, 'PID', 'Castion - El Consentido')

  it('trashes the removed copy through the recoverable trash so a NAS never deletes it outright', async () => {
    deleteFromAppleMusic.mockResolvedValue('/Volumes/Public/a.aiff')
    trashRecoverably.mockResolvedValue(undefined)
    expect(await run()).toEqual({ outcome: 'deleted', location: '/Volumes/Public/a.aiff' })
    expect(trashRecoverably).toHaveBeenCalledWith('/Volumes/Public/a.aiff')
  })

  it('reports deleted without a location when the file could not be trashed, so no row is marked trashed', async () => {
    deleteFromAppleMusic.mockResolvedValue('/Volumes/Public/a.aiff')
    trashRecoverably.mockRejectedValue(new Error('No recoverable trash'))
    expect(await run()).toEqual({ outcome: 'deleted', location: undefined })
  })

  it.each(['listed', 'unverified'] as const)(
    'keeps the file out of the trash when a DJ library holds it (%s), so no library is left with a dead entry',
    async (hold) => {
      deleteFromAppleMusic.mockResolvedValue('/Volumes/Public/a.aiff')
      libraryHolds.mockResolvedValue(hold)
      expect(await run()).toEqual({ outcome: 'deleted', location: undefined })
      expect(libraryHolds).toHaveBeenCalledWith('/Volumes/Public/a.aiff')
      expect(trashRecoverably).not.toHaveBeenCalled()
    },
  )

  it('keeps the file when the library check itself fails, because not knowing is not permission to trash', async () => {
    deleteFromAppleMusic.mockResolvedValue('/Volumes/Public/a.aiff')
    libraryHolds.mockRejectedValue(new Error('collection unreadable'))
    expect(await run()).toEqual({ outcome: 'deleted', location: undefined })
    expect(trashRecoverably).not.toHaveBeenCalled()
  })
})

// A list undo puts a field back on the entry it wrote, and only while that entry still
// points at the same file: the guard apply used.
describe('applemusic:setField', () => {
  const original = process.platform

  beforeEach(async () => {
    handlers.clear()
    setAppleMusicField.mockReset().mockResolvedValue('set')
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    const { registerAppleMusicIpc } = await import('./appleMusicIpc')
    registerAppleMusicIpc()
  })

  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: original, configurable: true })
  })

  it('passes the file the entry must still point at to the Music write', async () => {
    const set = handlers.get('applemusic:setField')
    await set?.(null, 'PID', 'artist', 'DJ Lara', 'Dj Lara', '/m/c.aiff')
    expect(setAppleMusicField).toHaveBeenCalledWith(
      'PID',
      'artist',
      'DJ Lara',
      'Dj Lara',
      '/m/c.aiff',
    )
  })
})

// The review's fix rewrites the entry's file twice, Music first and Surco's own write after:
// Engine DJ's row follows it with the size it had before either.
describe('applemusic:applyFixes', () => {
  const original = process.platform

  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: original, configurable: true })
  })

  it('tells Engine DJ the size the file had before the fix', async () => {
    handlers.clear()
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    const dir = mkdtempSync(join(tmpdir(), 'surco-fixes-'))
    const file = join(dir, 'c.aiff')
    writeFileSync(file, 'audio')
    appleMusicEntryLocation.mockReset().mockResolvedValue(file)
    setAppleMusicField.mockReset().mockResolvedValue('mismatch')
    const followLibrarySize = vi.fn()
    const { registerAppleMusicIpc } = await import('./appleMusicIpc')
    registerAppleMusicIpc({ followLibrarySize })
    await handlers.get('applemusic:applyFixes')?.({ sender: { isDestroyed: () => true } }, [
      { persistentId: 'PID', field: 'artist', from: 'Dj Lara', to: 'DJ Lara' },
    ])
    expect(followLibrarySize).not.toHaveBeenCalled()
    setAppleMusicField.mockImplementation(async () => {
      writeFileSync(file, 'audio retagged by Music')
      throw new Error('AppleEvent timed out (-1712)')
    })
    await handlers.get('applemusic:applyFixes')?.({ sender: { isDestroyed: () => true } }, [
      { persistentId: 'PID', field: 'artist', from: 'Dj Lara', to: 'DJ Lara' },
    ])
    expect(followLibrarySize).toHaveBeenCalledWith(file, 'audio'.length)
  })

  it('tells the smart lists which files the run changed', async () => {
    handlers.clear()
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    const file = join(mkdtempSync(join(tmpdir(), 'surco-fixes-')), 'c.aiff')
    writeFileSync(file, 'audio')
    appleMusicEntryLocation.mockReset().mockResolvedValue(file)
    setAppleMusicField.mockReset().mockResolvedValue('set')
    const tagsWritten = vi.fn()
    const { registerAppleMusicIpc } = await import('./appleMusicIpc')
    registerAppleMusicIpc({ tagsWritten })
    await handlers.get('applemusic:applyFixes')?.({ sender: { isDestroyed: () => true } }, [
      { persistentId: 'PID', field: 'grouping', from: '', to: 'Bases' },
    ])
    expect(tagsWritten).toHaveBeenCalledWith([file])
  })

  it('tells the smart lists of the file of a fix Music did not answer for', async () => {
    handlers.clear()
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    const file = join(mkdtempSync(join(tmpdir(), 'surco-fixes-')), 'c.aiff')
    writeFileSync(file, 'audio')
    appleMusicEntryLocation.mockReset().mockResolvedValue(file)
    setAppleMusicField.mockReset().mockRejectedValue(new Error('AppleEvent timed out'))
    const tagsUnanswered = vi.fn()
    const { registerAppleMusicIpc } = await import('./appleMusicIpc')
    registerAppleMusicIpc({ tagsUnanswered })
    await handlers.get('applemusic:applyFixes')?.({ sender: { isDestroyed: () => true } }, [
      { persistentId: 'PID', field: 'grouping', from: '', to: 'Bases' },
    ])
    expect(tagsUnanswered).toHaveBeenCalledWith([file])
  })
})

// Measured on 30/10: Music rewrites the entry's file the moment a tag is set on it, so the
// update is a rewrite of the user's file and is backed up like the conversion's own.
describe('applemusic:update', () => {
  const original = process.platform
  const order: string[] = []
  const kept: TrashEntry = {
    id: 'b1',
    name: 'c.aiff',
    originalPath: '/m/c.aiff',
    storedPath: '',
    bytes: 0,
    trashedAt: 0,
    reason: 'replaced',
  }
  const stash = vi.fn()
  const discard = vi.fn()
  let policy: BackupPolicy = 'always'
  const job = { persistentId: 'PID', meta: { title: 'El Consentido', artist: 'Castion' } }

  beforeEach(async () => {
    handlers.clear()
    order.length = 0
    policy = 'always'
    appleMusicEntryLocation.mockReset().mockResolvedValue('/m/c.aiff')
    stash.mockReset().mockImplementation(async () => {
      order.push('backup')
      return kept
    })
    discard.mockReset().mockResolvedValue(undefined)
    updateInAppleMusic.mockReset().mockImplementation(async () => {
      order.push('music')
      return 'PID'
    })
    configureOriginalKeeper(policyKeeper(() => policy, stash))
    configureBackupDiscarder(discard)
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    const { registerAppleMusicIpc } = await import('./appleMusicIpc')
    registerAppleMusicIpc()
  })

  afterEach(() => {
    configureOriginalKeeper(null)
    configureBackupDiscarder(null)
    Object.defineProperty(process, 'platform', { value: original, configurable: true })
  })

  it("backs up the entry's file before Music is asked to retag it", async () => {
    await handlers.get('applemusic:update')?.(null, job)
    expect(order).toEqual(['backup', 'music'])
    expect(stash).toHaveBeenCalledWith('/m/c.aiff', 'replaced', '/m/c.aiff', {
      reencodes: false,
      staysInPlace: true,
    })
  })

  // A retag leaves the audio as it was, so «only when the audio changes» keeps nothing,
  // exactly as for a conversion that stream-copies.
  it('keeps nothing when the setting only keeps audio changes', async () => {
    policy = 'audioChanges'
    await handlers.get('applemusic:update')?.(null, job)
    expect(stash).not.toHaveBeenCalled()
    expect(updateInAppleMusic).toHaveBeenCalled()
  })

  // Short of room, the keeper sends a file about to be replaced to the system Trash. This
  // one stays where it is, playing in Music: moved there, Music would retag a file in the
  // Trash. With no copy possible, Music is not asked.
  it('leaves the file where it is and Music alone when the backup has no room', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-update-'))
    const file = join(dir, 'c.aiff')
    writeFileSync(file, 'audio')
    appleMusicEntryLocation.mockResolvedValue(file)
    const noRoom = vi.fn()
    configureOriginalKeeper(
      policyKeeper(
        () => 'always',
        async () => null,
        noRoom,
      ),
    )
    await expect(handlers.get('applemusic:update')?.(null, job)).rejects.toThrow(
      'noRoomBeforeMusicRewrite',
    )
    expect(noRoom).not.toHaveBeenCalled()
    expect(updateInAppleMusic).not.toHaveBeenCalled()
  })

  // An unanswered location may well be a file Music would rewrite with no copy taken.
  it('leaves Music alone when it could not say where the entry’s file is', async () => {
    appleMusicEntryLocation.mockRejectedValue(new Error('AppleEvent timed out (-1712)'))
    await expect(handlers.get('applemusic:update')?.(null, job)).rejects.toThrow(
      'appleMusicEntryUnread',
    )
    expect(updateInAppleMusic).not.toHaveBeenCalled()
  })

  // Music rewrites the entry's file as it retags it, so Engine DJ's row, which records the
  // file's size, has to follow it to the size it ends up with.
  it('tells Engine DJ the size the file had before Music retagged it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-update-'))
    const file = join(dir, 'c.aiff')
    writeFileSync(file, 'audio')
    appleMusicEntryLocation.mockResolvedValue(file)
    updateInAppleMusic.mockImplementation(async () => {
      writeFileSync(file, 'audio with longer tags')
      return 'PID'
    })
    const followLibrarySize = vi.fn()
    const { registerAppleMusicIpc } = await import('./appleMusicIpc')
    registerAppleMusicIpc({ followLibrarySize })
    await handlers.get('applemusic:update')?.(null, job)
    expect(followLibrarySize).toHaveBeenCalledWith(file, 'audio'.length)
  })

  it('tells Engine DJ nothing when the entry is gone and Music touched nothing', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'surco-update-'))
    const file = join(dir, 'c.aiff')
    writeFileSync(file, 'audio')
    appleMusicEntryLocation.mockResolvedValue(file)
    updateInAppleMusic.mockResolvedValue(null)
    addToAppleMusic.mockReset().mockResolvedValue('NEW')
    const followLibrarySize = vi.fn()
    const { registerAppleMusicIpc } = await import('./appleMusicIpc')
    registerAppleMusicIpc({ followLibrarySize })
    await handlers.get('applemusic:update')?.(null, { ...job, outputPath: '/m/out.aiff' })
    expect(followLibrarySize).not.toHaveBeenCalled()
  })

  it('drops the backup when the entry is gone and Music touched nothing', async () => {
    updateInAppleMusic.mockResolvedValue(null)
    addToAppleMusic.mockReset().mockResolvedValue('NEW')
    await handlers.get('applemusic:update')?.(null, { ...job, outputPath: '/m/out.aiff' })
    expect(discard).toHaveBeenCalledWith(kept)
  })
})

describe('applemusic:playlistTracks', () => {
  beforeEach(async () => {
    handlers.clear()
    readMeta.mockReset()
    fetchAppleMusicArtwork.mockReset()
    readAppleMusicPlaylist.mockReset()
    vi.stubGlobal('process', { ...process, platform: 'darwin' })
    const { registerAppleMusicIpc } = await import('./appleMusicIpc')
    registerAppleMusicIpc()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  // Reading every file of a 406-track playlist on a NAS, then asking Music for the covers
  // they lacked, kept the list empty for over a minute; the rows come from Music alone.
  it('answers with Music’s rows without reading a file or fetching a cover first', async () => {
    const tracks = {
      paths: ['/m/a.wav', '/m/b.wav'],
      persistentIds: { '/m/a.wav': 'PA', '/m/b.wav': 'PB' },
      meta: {},
      missing: 0,
    }
    readAppleMusicPlaylist.mockResolvedValue(tracks)
    const out = await handlers.get('applemusic:playlistTracks')?.({}, 'P1')
    expect(out).toEqual(tracks)
    expect(readMeta).not.toHaveBeenCalled()
    expect(fetchAppleMusicArtwork).not.toHaveBeenCalled()
  })
})

describe('granting a Music playlist’s files', () => {
  const tracks = {
    paths: ['/m/a.wav', '/m/b.wav'],
    persistentIds: { '/m/a.wav': 'PA', '/m/b.wav': 'PB' },
    meta: {},
    missing: 0,
  }
  const allowMedia = vi.fn()

  beforeEach(async () => {
    handlers.clear()
    allowMedia.mockReset()
    readAppleMusicPlaylist.mockReset()
    readLibraryPlaylist.mockReset()
    loadPlaylistCache.mockReset()
    derivedPlaylistCache.mockReset()
    vi.stubGlobal('process', { ...process, platform: 'darwin' })
    const { registerAppleMusicIpc } = await import('./appleMusicIpc')
    registerAppleMusicIpc({ allowMedia })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  // The rows paint as soon as a read answers, while the disk check that also grants them
  // runs later: a Delete in that gap was refused as a path Surco never opened.
  it.each([
    ['applemusic:playlistTracks', () => readAppleMusicPlaylist.mockResolvedValue(tracks)],
    ['applemusic:playlistTracksInTurn', () => readAppleMusicPlaylist.mockResolvedValue(tracks)],
    ['applemusic:libraryPlaylistTracks', () => readLibraryPlaylist.mockResolvedValue(tracks)],
    ['applemusic:playlistCached', () => loadPlaylistCache.mockReturnValue(tracks)],
    [
      'applemusic:playlistCached',
      () => {
        loadPlaylistCache.mockReturnValue(null)
        derivedPlaylistCache.mockReturnValue(tracks)
      },
    ],
  ])('%s grants every file it answers with', async (channel, answer) => {
    answer()
    await handlers.get(channel)?.({}, 'P1')
    expect(allowMedia).toHaveBeenCalledWith('/m/a.wav')
    expect(allowMedia).toHaveBeenCalledWith('/m/b.wav')
  })
})

describe('applemusic:artwork', () => {
  beforeEach(async () => {
    handlers.clear()
    fetchAppleMusicArtwork.mockReset()
    vi.stubGlobal('process', { ...process, platform: 'darwin' })
    const { registerAppleMusicIpc } = await import('./appleMusicIpc')
    registerAppleMusicIpc()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('hands back the covers Music held, by entry, and nothing for one without', async () => {
    fetchAppleMusicArtwork.mockResolvedValue({
      covers: [{ path: '/tmp/art/PB.jpg', url: 'thumb://pb' }],
      musicClosed: false,
    })
    const out = await handlers.get('applemusic:artwork')?.({}, ['PA', 'PB'])
    expect(fetchAppleMusicArtwork).toHaveBeenCalledWith(
      [
        { persistentId: 'PA', outPath: '/tmp/art/PA.jpg' },
        { persistentId: 'PB', outPath: '/tmp/art/PB.jpg' },
      ],
      { opensMusic: false },
    )
    expect(out).toEqual({
      covers: { PB: { coverPath: '/tmp/art/PB.jpg', coverUrl: 'thumb://pb' } },
      askAgain: false,
    })
  })

  // Measured 01/11: 109 scripts on every launch, holding Music's one-at-a-time queue for
  // 143 s, to fetch covers already sitting in the artwork folder.
  it('serves a cover already fetched from its copy and asks Music only for the rest', async () => {
    keptArtwork.mockResolvedValueOnce([{ path: '/tmp/art/PA.jpg', url: 'thumb://pa' }])
    fetchAppleMusicArtwork.mockResolvedValue({
      covers: [{ path: '/tmp/art/PB.jpg', url: 'thumb://pb' }],
      musicClosed: false,
    })

    const out = await handlers.get('applemusic:artwork')?.({}, ['PA', 'PB'])

    expect(fetchAppleMusicArtwork).toHaveBeenCalledExactlyOnceWith(
      [{ persistentId: 'PB', outPath: '/tmp/art/PB.jpg' }],
      { opensMusic: false },
    )
    expect(out).toEqual({
      covers: {
        PA: { coverPath: '/tmp/art/PA.jpg', coverUrl: 'thumb://pa' },
        PB: { coverPath: '/tmp/art/PB.jpg', coverUrl: 'thumb://pb' },
      },
      askAgain: false,
    })
  })

  // A batch that times out may already have written some covers; those and the ones kept
  // from before must still reach the rows. A Music that hung is not asked again on its own:
  // each retry would hold Music's one read at a time for the whole timeout.
  it('still hands back every cover on disk when asking Music fails', async () => {
    keptArtwork
      .mockResolvedValueOnce([{ path: '/tmp/art/PA.jpg', url: 'thumb://pa' }])
      .mockResolvedValueOnce([{ path: '/tmp/art/PB.jpg', url: 'thumb://pb' }])
    fetchAppleMusicArtwork.mockRejectedValue(new Error('timed out'))

    const out = await handlers.get('applemusic:artwork')?.({}, ['PA', 'PB', 'PC'])

    expect(keptArtwork).toHaveBeenLastCalledWith([
      { persistentId: 'PB', outPath: '/tmp/art/PB.jpg' },
      { persistentId: 'PC', outPath: '/tmp/art/PC.jpg' },
    ])
    expect(out).toEqual({
      covers: {
        PA: { coverPath: '/tmp/art/PA.jpg', coverUrl: 'thumb://pa' },
        PB: { coverPath: '/tmp/art/PB.jpg', coverUrl: 'thumb://pb' },
      },
      askAgain: false,
    })
  })

  // Once Music was found closed, the list's other batches take only what is on disk: asking a
  // closed Music again for each batch of ten would run one osascript per batch for nothing.
  it('hands back only the covers on disk when asked for those alone, and asks Music nothing', async () => {
    keptArtwork.mockResolvedValueOnce([{ path: '/tmp/art/PA.jpg', url: 'thumb://pa' }])

    const out = await handlers.get('applemusic:artwork')?.({}, ['PA', 'PB'], { keptOnly: true })

    expect(fetchAppleMusicArtwork).not.toHaveBeenCalled()
    expect(out).toEqual({
      covers: { PA: { coverPath: '/tmp/art/PA.jpg', coverUrl: 'thumb://pa' } },
      askAgain: true,
    })
  })

  // A conversion embeds the cover Music holds, so it may open Music to fetch it.
  it('opens Music for the covers a conversion asks for', async () => {
    fetchAppleMusicArtwork.mockResolvedValue({ covers: [], musicClosed: false })

    await handlers.get('applemusic:artwork')?.({}, ['PA'], { opensMusic: true })

    expect(fetchAppleMusicArtwork).toHaveBeenCalledWith(
      [{ persistentId: 'PA', outPath: '/tmp/art/PA.jpg' }],
      { opensMusic: true },
    )
  })

  // The list cannot tell a track Music has no cover for from one it could not ask about,
  // so a closed Music is said, and the list asks again once Music is back.
  it('says when Music was closed and could not be asked', async () => {
    fetchAppleMusicArtwork.mockResolvedValue({ covers: [], musicClosed: true })

    const out = await handlers.get('applemusic:artwork')?.({}, ['PA'])

    expect(out).toEqual({ covers: {}, askAgain: true })
  })

  it('asks Music nothing when every cover has its copy', async () => {
    keptArtwork.mockResolvedValueOnce([{ path: '/tmp/art/PA.jpg', url: 'thumb://pa' }])

    await handlers.get('applemusic:artwork')?.({}, ['PA'])

    expect(fetchAppleMusicArtwork).not.toHaveBeenCalled()
  })
})

describe('reading Apple Music', () => {
  const deferred = <T>() => {
    let resolve: (value: T) => void = () => {}
    const promise = new Promise<T>((r) => {
      resolve = r
    })
    return { promise, resolve }
  }
  const empty = { paths: [], persistentIds: {}, meta: {}, missing: 0 }
  const settle = () => new Promise((r) => setTimeout(r, 0))
  const invoke = (channel: string, ...args: unknown[]) =>
    handlers.get(channel)?.({}, ...args) as Promise<unknown>

  beforeEach(async () => {
    handlers.clear()
    vi.resetModules()
    readAppleMusicPlaylist.mockReset()
    dumpAppleMusicPlaylists.mockReset()
    fetchAppleMusicArtwork.mockReset()
    vi.stubGlobal('process', { ...process, platform: 'darwin' })
    const { registerAppleMusicIpc } = await import('./appleMusicIpc')
    registerAppleMusicIpc()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  // Music answers one AppleEvent at a time; fifteen sent together queued inside Music until
  // all of them timed out, and no playlist opened at all.
  it('sends Music one read at a time', async () => {
    const first = deferred<typeof empty>()
    readAppleMusicPlaylist.mockReturnValueOnce(first.promise).mockResolvedValue(empty)
    const a = invoke('applemusic:playlistTracks', 'A')
    await settle()
    const b = invoke('applemusic:playlistTracks', 'B')
    await settle()
    expect(readAppleMusicPlaylist).toHaveBeenCalledTimes(1)
    first.resolve(empty)
    await a
    await b
    expect(readAppleMusicPlaylist).toHaveBeenLastCalledWith('B', undefined, undefined)
  })

  // A tracklist copy reads a playlist nobody has open: it queues with the list's reads, and
  // neither drops the other, or the list's read failed under a copy and back.
  it('keeps a copy read waiting its turn when a playlist is opened, and the opened one too', async () => {
    const first = deferred<typeof empty>()
    readAppleMusicPlaylist.mockReturnValueOnce(first.promise).mockResolvedValue(empty)
    const a = invoke('applemusic:playlistTracks', 'A')
    await settle()
    const copy = invoke('applemusic:playlistTracksInTurn', 'COPY', 1, 200)
    await settle()
    const b = invoke('applemusic:playlistTracks', 'B')
    await settle()
    first.resolve(empty)
    await Promise.all([a, b, copy])
    expect(readAppleMusicPlaylist.mock.calls.map(([id]) => id)).toEqual(['A', 'COPY', 'B'])
  })

  // A copy shows nothing until it ends: behind every cover batch the list asks for, it read
  // a long set one stretch per batch.
  it('reads a copy ahead of the covers waiting their turn', async () => {
    const first = deferred<typeof empty>()
    const order: string[] = []
    readAppleMusicPlaylist.mockReturnValueOnce(first.promise).mockImplementation(async (id) => {
      order.push(id)
      return empty
    })
    fetchAppleMusicArtwork.mockImplementation(async () => {
      order.push('covers')
      return { covers: [], musicClosed: false }
    })
    const a = invoke('applemusic:playlistTracks', 'A')
    await settle()
    const covers = invoke('applemusic:artwork', ['PA'])
    await settle()
    const copy = invoke('applemusic:playlistTracksInTurn', 'COPY', 1, 200)
    await settle()
    first.resolve(empty)
    await Promise.all([a, covers, copy])
    expect(order).toEqual(['COPY', 'covers'])
  })

  it('drops a playlist still waiting its turn once another is opened, since nobody is looking at it', async () => {
    const first = deferred<typeof empty>()
    readAppleMusicPlaylist.mockReturnValueOnce(first.promise).mockResolvedValue(empty)
    const a = invoke('applemusic:playlistTracks', 'A')
    await settle()
    const b = invoke('applemusic:playlistTracks', 'B')
    await settle()
    const c = invoke('applemusic:playlistTracks', 'C')
    await expect(b).rejects.toThrow()
    first.resolve(empty)
    await a
    await c
    expect(readAppleMusicPlaylist.mock.calls.map(([id]) => id)).toEqual(['A', 'C'])
  })

  it('shares one listing of the playlists among the asks made while it runs', async () => {
    const listing = deferred<unknown[]>()
    dumpAppleMusicPlaylists.mockReturnValue(listing.promise)
    const a = invoke('applemusic:playlists')
    const b = invoke('applemusic:playlists')
    listing.resolve([{ persistentId: 'p1', name: 'Friday', count: 1 }])
    expect(await a).toEqual(await b)
    expect(dumpAppleMusicPlaylists).toHaveBeenCalledTimes(1)
  })

  it('opens a playlist ahead of the covers still waiting', async () => {
    const first = deferred<typeof empty>()
    readAppleMusicPlaylist.mockReturnValueOnce(first.promise).mockResolvedValue(empty)
    fetchAppleMusicArtwork.mockResolvedValue({ covers: [], musicClosed: false })
    const order: string[] = []
    const a = invoke('applemusic:playlistTracks', 'A')
    await settle()
    const covers = invoke('applemusic:artwork', ['PX']).then(() => order.push('covers'))
    await settle()
    const b = invoke('applemusic:playlistTracks', 'B').then(() => order.push('B'))
    await settle()
    first.resolve(empty)
    await Promise.all([a, covers, b])
    expect(order).toEqual(['B', 'covers'])
  })
})

describe('applemusic:entryLocation', () => {
  const original = process.platform

  beforeEach(() => {
    handlers.clear()
    musicEntryLocationIfOpen.mockReset()
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
  })

  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: original, configurable: true })
  })

  // Update retags the Music copy at this location, and main refuses to process a file it
  // never granted: without the grant every Update on a Music copy said Surco didn't open it.
  it('grants the file it reports, so Update can retag the Music copy there', async () => {
    musicEntryLocationIfOpen.mockResolvedValue('/Music/Media/Castion - El Consentido.m4a')
    const allowMedia = vi.fn()
    const { registerAppleMusicIpc } = await import('./appleMusicIpc')
    registerAppleMusicIpc({ allowMedia })

    const path = await handlers.get('applemusic:entryLocation')?.(null, 'PID')

    expect(path).toBe('/Music/Media/Castion - El Consentido.m4a')
    expect(allowMedia).toHaveBeenCalledWith('/Music/Media/Castion - El Consentido.m4a')
  })

  // The renderer asks this for every track it shows: it must never be what reopens a Music
  // the user just quit.
  it('leaves a closed Music closed', async () => {
    musicEntryLocationIfOpen.mockResolvedValue('')
    const { registerAppleMusicIpc } = await import('./appleMusicIpc')
    registerAppleMusicIpc({ allowMedia: vi.fn() })

    expect(await handlers.get('applemusic:entryLocation')?.(null, 'PID')).toBe('')
    expect(musicEntryLocationIfOpen).toHaveBeenCalledWith('PID')
    expect(appleMusicEntryLocation).not.toHaveBeenCalled()
  })

  // A closed Music that never told where the entry lives answers unknown. It is a normal
  // answer, not a failure: the window asks for every matched track, and a rejection logged
  // two stack traces for each one.
  it('passes an unknown location on without granting anything', async () => {
    musicEntryLocationIfOpen.mockResolvedValue(null)
    const allowMedia = vi.fn()
    const { registerAppleMusicIpc } = await import('./appleMusicIpc')
    registerAppleMusicIpc({ allowMedia })

    expect(await handlers.get('applemusic:entryLocation')?.(null, 'PID')).toBeNull()
    expect(allowMedia).not.toHaveBeenCalled()
  })
})

describe('applemusic:entryMeta', () => {
  const original = process.platform

  beforeEach(() => {
    handlers.clear()
    readMeta.mockReset().mockResolvedValue({})
    fetchAppleMusicArtwork.mockReset()
    fetchOpenMusicArtwork.mockClear()
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
  })

  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: original, configurable: true })
  })

  // The cover of a track opened on its own is fetched right after its entry was read, and a
  // plain fetch reopened a Music the user had just quit.
  it('fetches a missing cover only from a Music that is still open', async () => {
    readAppleMusicEntry.mockResolvedValue({
      paths: ['/m/a.wav'],
      persistentIds: { '/m/a.wav': 'A1B2C3D4E5F60718' },
      meta: { '/m/a.wav': { grouping: 'Bases' } },
      missing: 0,
    })
    const { registerAppleMusicIpc } = await import('./appleMusicIpc')
    registerAppleMusicIpc({})

    await handlers.get('applemusic:entryMeta')?.(null, '/m/a.wav', ['A1B2C3D4E5F60718'])

    expect(fetchOpenMusicArtwork).toHaveBeenCalled()
    expect(fetchAppleMusicArtwork).not.toHaveBeenCalled()
  })
})
