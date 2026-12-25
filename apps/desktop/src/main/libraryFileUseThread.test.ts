import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => '/tmp' } }))
const THREAD = vi.hoisted(() => ({ readSerato: vi.fn(), readVirtualdj: vi.fn() }))
vi.mock('./worker', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./worker')>()),
  readSerato: THREAD.readSerato,
  readVirtualdj: THREAD.readVirtualdj,
}))

import { djLibraryFileUse, libraryCopyInfo, libraryTracksOf } from './libraryFileUse'

const NONE = { rekordbox: '', engine: '', traktor: '', serato: [], virtualdj: [] }
const roots = [{ dir: '/lib', root: '/' }]

// Parsing a big Serato database or VirtualDJ library took over 100 ms on the main process
// (measured with 20000 tracks), once per batch before a same-format copy. The parse runs on
// the collection thread and only the file names come back; a thread that fails is a library
// that could not be read, which keeps the file where it is.
describe('djLibraryFileUse off the main process', () => {
  it('asks the collection thread for the files Serato and VirtualDJ list', async () => {
    THREAD.readSerato.mockResolvedValue(['/m/a.aiff'])
    THREAD.readVirtualdj.mockResolvedValue(['/m/b.aiff'])
    const serato = djLibraryFileUse({ ...NONE, serato: roots })
    expect(await serato('/m/a.aiff')).toBe(true)
    expect(await serato('/m/c.aiff')).toBe(false)
    expect(THREAD.readSerato).toHaveBeenCalledTimes(1)
    expect(THREAD.readSerato).toHaveBeenCalledWith(roots, 'files', undefined)
    const virtualdj = djLibraryFileUse({ ...NONE, virtualdj: roots })
    expect(await virtualdj('/m/b.aiff')).toBe(true)
    expect(THREAD.readVirtualdj).toHaveBeenCalledWith(roots, 'files', undefined)
  })

  it('fails the check when the thread cannot read the library', async () => {
    THREAD.readSerato.mockRejectedValue(new Error('Serato library unreadable'))
    await expect(djLibraryFileUse({ ...NONE, serato: roots })('/m/a.aiff')).rejects.toThrow()
  })

  // A convert-all asks for every loose track at once, so a thousand lookups ran back to back
  // on the main process, and each one went through every file the library lists: 8.5 s of
  // main blocked for a 20000-track VirtualDJ library. A lookup only looks at files with its
  // name, so it costs the same however big the library is.
  it('finds a file without going through every file the library lists', async () => {
    const files = Array.from({ length: 20000 }, (_, i) => `/m/Artist ${i % 500}/Track ${i}.aiff`)
    THREAD.readVirtualdj.mockResolvedValue(files)
    const virtualdj = djLibraryFileUse({ ...NONE, virtualdj: roots })
    await virtualdj('/m/warm.aiff')
    const normalize = vi.spyOn(String.prototype, 'normalize')
    try {
      const answers = await Promise.all(
        Array.from({ length: 1000 }, (_, i) =>
          virtualdj(i === 0 ? '/m/Artist 7/Track 7.aiff' : `/m/loose-${i}.aiff`),
        ),
      )
      expect(answers[0]).toBe(true)
      expect(answers.slice(1).some(Boolean)).toBe(false)
      expect(normalize.mock.calls.length).toBeLessThan(10_000)
    } finally {
      normalize.mockRestore()
    }
  })
})

// Reading the whole VirtualDJ library froze the window after each change to it, when a transfer
// or the duplicate detail asked what it holds.
describe('the VirtualDJ library off the main process', () => {
  it('asks the collection thread which songs it holds', async () => {
    THREAD.readVirtualdj.mockResolvedValue(['/m/b.aiff'])
    const at = { ...NONE, virtualdj: roots }
    expect(await libraryTracksOf('/m/b.aiff', at)).toEqual({ virtualdj: 'virtualdj:/m/b.aiff' })
    expect(await libraryTracksOf('/m/c.aiff', at)).toEqual({})
    expect(THREAD.readVirtualdj).toHaveBeenCalledWith(roots, 'songFiles', undefined)
  })

  it('asks the collection thread for the cues and lists of each copy', async () => {
    THREAD.readVirtualdj.mockResolvedValue({
      songs: [{ path: '/m/b.aiff', cues: 3 }],
      lists: [['/m/b.aiff', '/m/z.aiff'], ['/m/z.aiff']],
    })
    const { rekordbox, engine, traktor } = NONE
    const at = { rekordbox, engine, traktor, serato: [], virtualdj: roots }
    expect(await libraryCopyInfo(['/m/b.aiff', '/m/c.aiff'], at)).toEqual({
      '/m/b.aiff': { virtualdj: { cues: 3, playlists: 1 } },
      '/m/c.aiff': { virtualdj: null },
    })
    expect(THREAD.readVirtualdj).toHaveBeenCalledWith(roots, 'listing', undefined)
  })
})
