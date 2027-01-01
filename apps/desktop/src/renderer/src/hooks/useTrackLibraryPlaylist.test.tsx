// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { emptyMetadata } from '../../../shared/metadata'
import { isFrom } from '../../../shared/trackOrigin'
import type { Release, TrackMetadata } from '../../../shared/types'
import { coverSourceOf, keepCoverArg } from '../lib/coverSource'
import { trackSignature } from '../lib/dirty'
import { buildReleaseMeta } from '../lib/release'
import { hasStagedEdits } from '../lib/sessionEdits'
import { unanalysedIn } from '../lib/triage'
import type { TrackItem } from '../types'
import { resetEditorSections, useMaximizedSection } from './useEditorSections'
import { type LeftRow, useTrackLibrary } from './useTrackLibrary'

// readMeta resolves the whole tag shape in the real app; a partial object makes
// searchFromTags throw and the row silently falls back to its file-name parse.
function tags(over: Partial<TrackMetadata> = {}): TrackMetadata {
  return { ...emptyMetadata(), ...over }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function setup(
  over: Record<string, unknown> = {},
  opts: Record<string, unknown> = {},
  onRender: () => void = () => {},
): {
  result: { current: ReturnType<typeof useTrackLibrary> }
  expandPaths: ReturnType<typeof vi.fn>
  fireChanged: (files: { changed: string[]; gone: string[] }) => void
} {
  const expandPaths = vi.fn((paths: string[]) => Promise.resolve(paths))
  let changedCb: (files: { changed: string[]; gone: string[] }) => void = () => {}
  ;(window as unknown as { api: unknown }).api = {
    takePendingFiles: vi.fn().mockResolvedValue([]),
    onOpenFiles: vi.fn(() => () => {}),
    onExpandedBatch: vi.fn(() => () => {}),
    onFoldersChanged: vi.fn(() => () => {}),
    onFilesChanged: vi.fn((fn: typeof changedCb) => {
      changedCb = fn
      return () => {}
    }),
    unwatchFolders: vi.fn().mockResolvedValue(undefined),
    expandPaths,
    readMeta: vi.fn().mockResolvedValue({ tags: {}, duration: null, cover: null, foreignTags: [] }),
    // The light read as the real one: the full read without the cover and the foreign tags,
    // delegated at call time so a test that drives readMeta drives a library row's read too.
    readMetaLight: vi.fn(async (path: string) => {
      const api = (window as unknown as { api: { readMeta: (p: string) => Promise<object> } }).api
      return { ...(await api.readMeta(path)), cover: null, foreignTags: [], partial: true }
    }),
    readMetaCached: vi.fn().mockResolvedValue({}),
    recordStat: vi.fn(),
    loadAppleMusicPlaylistTracks: vi
      .fn()
      .mockResolvedValue({ paths: [], persistentIds: {}, missing: 0 }),
    ...over,
  }
  const { result } = renderHook(() => {
    onRender()
    return useTrackLibrary({
      setSelection: vi.fn(),
      onForget: vi.fn(),
      onRemove: vi.fn(),
      onClear: vi.fn(),
      onMetaLoaded: vi.fn(),
      onDuplicatesSkipped: vi.fn(),
      onNoAudioFound: vi.fn(),
      onMetaReadFailed: vi.fn(),
      ...opts,
    })
  })
  return { result, expandPaths, fireChanged: (files) => changedCb(files) }
}

// A playlist's files Surco knows are taken as there when it opens, and the background check
// of their dates finds the ones that went: a playlist row with no file goes, as it would have
// at the opening, and the user is told how many; a Files row stays, flagged by its re-read.
describe('files found gone after a playlist opened', () => {
  const entries = (paths: string[]) => paths.map((path) => ({ path, separator: false, meta: {} }))

  it('drops the playlist rows whose files went and says how many', async () => {
    const onSourceFilesGone = vi.fn()
    const { result, fireChanged } = setup({}, { onSourceFilesGone })
    await act(async () => {
      await result.current.openSourcePlaylist(entries(['/m/a.aiff', '/m/b.aiff']), 'appleMusic')
    })

    act(() => fireChanged({ changed: [], gone: ['/m/b.aiff'] }))

    expect(result.current.tracks.map((t) => t.inputPath)).toEqual(['/m/a.aiff'])
    expect(onSourceFilesGone).toHaveBeenCalledExactlyOnceWith(1)
  })

  it('leaves a file found gone out of the next re-read, so it is not read again for a row that would only be removed', async () => {
    const readMeta = vi
      .fn()
      .mockResolvedValue({ tags: {}, duration: null, cover: null, foreignTags: [] })
    const { result, fireChanged } = setup({ readMeta })
    const playlist = entries(['/m/a.aiff', '/m/b.aiff'])
    await act(async () => {
      await result.current.openSourcePlaylist(playlist, 'appleMusic')
    })
    act(() => fireChanged({ changed: [], gone: ['/m/b.aiff'] }))
    readMeta.mockClear()

    await act(async () => {
      await result.current.openSourcePlaylist(playlist, 'appleMusic', { reread: true })
      await new Promise((r) => setTimeout(r, 0))
    })

    expect(readMeta).not.toHaveBeenCalled()
    expect(result.current.tracks.map((t) => t.inputPath)).toEqual(['/m/a.aiff'])
  })

  it('keeps a Files row whose file went, read again so it shows it could not be read', async () => {
    const readMeta = vi.fn().mockResolvedValue({
      tags: tags({ title: 'A' }),
      duration: null,
      cover: null,
      foreignTags: [],
    })
    const onSourceFilesGone = vi.fn()
    const { result, fireChanged } = setup({ readMeta }, { onSourceFilesGone })
    await act(async () => {
      await result.current.addPaths(['/m/a.aiff'])
    })
    readMeta.mockRejectedValue(new Error('ENOENT'))

    await act(async () => {
      fireChanged({ changed: [], gone: ['/m/a.aiff'] })
      await new Promise((r) => setTimeout(r, 0))
    })

    expect(result.current.tracks).toHaveLength(1)
    expect(result.current.tracks[0].metaReadFailed).toBe(true)
    expect(onSourceFilesGone).not.toHaveBeenCalled()
  })
})

// The DJ put another rip in the file's place: what was measured on the old audio says nothing
// about the new one. Tags written by another program leave the audio, and its length, alone.
describe('a file changed under its row', () => {
  const trim = { startSec: 2 }
  const inputBaked = { noise: { value: 'medium' as const, at: 1 } }
  const changedTo = async (
    duration: number,
    durationWithTags?: number,
    over: Partial<TrackItem> = {},
  ) => {
    const read = { tags: tags({ title: 'A' }), duration: 200, cover: null, foreignTags: [] }
    const readMeta = vi.fn().mockResolvedValue(read)
    const onTrimReplaced = vi.fn()
    const { result, fireChanged } = setup({ readMeta }, { onTrimReplaced })
    await act(async () => {
      await result.current.addPaths(['/m/a.aiff'])
    })
    act(() =>
      result.current.updateTrack(result.current.tracks[0].id, { trim, inputBaked, ...over }),
    )
    readMeta.mockResolvedValue({ ...read, duration, durationWithTags })
    await act(async () => {
      fireChanged({ changed: ['/m/a.aiff'], gone: [] })
      await new Promise((r) => setTimeout(r, 0))
    })
    return { row: result.current.tracks[0], onTrimReplaced }
  }

  it('forgets the cut and the filters of audio of another length', async () => {
    const { row, onTrimReplaced } = await changedTo(204)
    expect(onTrimReplaced).toHaveBeenCalledExactlyOnceWith(row.id)
    expect(row.duration).toBe(204)
    expect(row.trim).toBeUndefined()
    expect(row.inputBaked).toEqual({})
  })

  // A share that dropped for one read must not make the next one pass for the same audio.
  it('still tells another length after a read that gave none', async () => {
    const read = { tags: tags({ title: 'A' }), duration: 200, cover: null, foreignTags: [] }
    const readMeta = vi.fn().mockResolvedValue(read)
    const { result, fireChanged } = setup({ readMeta })
    await act(async () => {
      await result.current.addPaths(['/m/a.aiff'])
    })
    act(() => result.current.updateTrack(result.current.tracks[0].id, { trim, inputBaked }))
    for (const duration of [null, 204]) {
      expect(result.current.tracks[0]).toMatchObject({ trim, inputBaked })
      readMeta.mockResolvedValue({ ...read, duration })
      await act(async () => {
        fireChanged({ changed: ['/m/a.aiff'], gone: [] })
        await new Promise((r) => setTimeout(r, 0))
      })
    }
    expect(result.current.tracks[0].trim).toBeUndefined()
  })

  // Read before the tags at the end were left out of the length, the row holds a longer one.
  it('keeps them when the tags at the end explain the longer length it had', async () => {
    const { row, onTrimReplaced } = await changedTo(180, 200)
    expect(onTrimReplaced).not.toHaveBeenCalled()
    expect(row).toMatchObject({ trim, inputBaked, duration: 180 })
    const other = await changedTo(180, 190)
    expect(other.row.trim).toBeUndefined()
  })

  it('compares nothing with a length worked out from another file', async () => {
    const { row } = await changedTo(204, undefined, { lengthUnread: true })
    expect(row).toMatchObject({ trim, inputBaked, duration: 204 })
    expect(row.lengthUnread).toBeUndefined()
  })

  it('keeps them when the audio is as long as it was', async () => {
    const { row, onTrimReplaced } = await changedTo(200.05)
    expect(onTrimReplaced).not.toHaveBeenCalled()
    expect(row).toMatchObject({ trim, inputBaked })
  })
})

// The last session says what each file carries, with the length it had: the row reopens knowing
// it, and nothing else about it changes.
describe('what a reopened file carries', () => {
  const dials = { noise: { value: 'medium' as const, at: 1 } }
  const reopened = async (
    duration: number | null | Error,
    edit?: { meta: TrackMetadata; trim: { startSec: number } },
    durationWithTags?: number,
  ) => {
    const onTrimReplaced = vi.fn()
    const read = {
      tags: tags({ title: 'New' }),
      duration,
      durationWithTags,
      cover: null,
      foreignTags: [],
    }
    const readMeta = vi.fn(async () => {
      if (duration instanceof Error) throw duration
      return read
    })
    const { result, fireChanged } = setup({ readMeta }, { onTrimReplaced })
    act(() => result.current.seedRestoredBaked({ '/m/a.aiff': { dials, duration: 200 } }))
    await act(async () => {
      await result.current.addPaths(['/m/a.aiff'], edit && { '/m/a.aiff': edit })
    })
    return {
      result,
      row: () => result.current.tracks[0],
      fireChanged,
      readMeta,
      read,
      onTrimReplaced,
    }
  }

  it('comes back alone, leaving the tags of the file and the row as just dropped', async () => {
    const { row } = await reopened(200.05)
    expect(row().inputBaked).toEqual(dials)
    expect(row().meta.title).toBe('New')
    expect(row().status).toBe('idle')
    expect(hasStagedEdits(row())).toBe(false)
  })

  it('is ignored, with the cut, for a file replaced while Surco was closed', async () => {
    const edit = { meta: tags({ title: 'Saved' }), trim: { startSec: 2 } }
    const { row, onTrimReplaced } = await reopened(204, edit)
    expect(row().inputBaked).toBeUndefined()
    expect(row().trim).toBeUndefined()
    expect(row().meta.title).toBe('Saved')
    expect(onTrimReplaced).toHaveBeenCalledExactlyOnceWith(row().id)
  })

  it('is kept, with the cut, when the length saved had the tags at the end in it', async () => {
    const edit = { meta: tags({ title: 'Saved' }), trim: { startSec: 2 } }
    const { row, onTrimReplaced } = await reopened(180, edit, 200)
    expect(row()).toMatchObject({ inputBaked: dials, trim: edit.trim })
    expect(onTrimReplaced).not.toHaveBeenCalled()
  })

  // A read can answer that it failed or throw outright (the main process gone away).
  it.each([
    ['answers with none', null],
    ['throws', new Error('EIO')],
  ])('waits for the first read that gives a length when one %s', async (_, first) => {
    const edit = { meta: tags({ title: 'Saved' }), trim: { startSec: 2 } }
    const { row, fireChanged, readMeta, read } = await reopened(first, edit)
    expect(row()).toMatchObject({ inputBaked: dials, trim: edit.trim })
    readMeta.mockResolvedValue({ ...read, duration: 204 })
    await act(async () => {
      fireChanged({ changed: ['/m/a.aiff'], gone: [] })
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(row().inputBaked).toEqual({})
    expect(row().trim).toBeUndefined()
  })
})

// The row moved to its copy with a length worked out from the original. Read at once, a file
// put in its place later is told from it.
describe('the length of a copy the row moved to', () => {
  it('is read from the copy, or left unknown when it cannot be', async () => {
    const readMeta = vi.fn().mockResolvedValue({
      tags: tags({ title: 'A' }),
      duration: 200,
      cover: null,
      foreignTags: [],
    })
    const { result } = setup({ readMeta })
    await act(async () => {
      await result.current.addPaths(['/m/a.aiff'])
    })
    const { id } = result.current.tracks[0]
    act(() =>
      result.current.updateTrack(id, { duration: 190, lengthUnread: true, coverUrl: 'blob:new' }),
    )
    await act(() => result.current.refreshLengthFromDisk(id, '/m/a.aiff'))
    expect(result.current.tracks[0]).toMatchObject({ duration: 200, coverUrl: 'blob:new' })
    expect(result.current.tracks[0].lengthUnread).toBeUndefined()
    readMeta.mockRejectedValue(new Error('ENOENT'))
    await act(() => result.current.refreshLengthFromDisk(id, '/m/a.aiff'))
    expect(result.current.tracks[0].duration).toBeUndefined()
    act(() => result.current.updateTrack(id, { duration: 190 }))
    await act(() => result.current.refreshTrackFromDisk(id, '/m/a.aiff'))
    expect(result.current.tracks[0].duration).toBeUndefined()
  })
})

describe('opening a source playlist', () => {
  const entries = (paths: string[]) => paths.map((path) => ({ path, separator: false, meta: {} }))

  // A file loaded before its rekordbox playlist was opened got nothing from rekordbox, while
  // the same file opened fresh got its BPM, key and stars: the gaps are filled for it too,
  // and whatever the row already holds wins.
  it('fills the BPM, key and rating gaps of a row already loaded from its rekordbox entry', async () => {
    const readMeta = vi.fn().mockResolvedValue({
      tags: tags({ title: 'A', key: '8A' }),
      duration: null,
      cover: null,
      foreignTags: [],
    })
    const { result } = setup({ readMeta })
    await act(async () => {
      await result.current.addPaths(['/m/a.aiff'])
    })
    await waitFor(() => expect(result.current.tracks[0]?.loadingMeta).toBeFalsy())
    await act(async () => {
      await result.current.openSourcePlaylist(
        [
          {
            path: '/m/a.aiff',
            separator: false,
            meta: { bpm: '124', key: '5A', rating: 80, grouping: 'Peak' },
          },
        ],
        'rekordbox',
        { fillLoaded: true },
      )
    })
    const row = result.current.tracks[0]
    expect(row.meta.bpm).toBe('124')
    expect(row.meta.key).toBe('8A')
    expect(row.meta.rating).toBe('4')
    expect(row.meta.grouping).toBe('')
    // Filled the way a fresh row is: part of what was read, not an edit to convert.
    expect(row.diskSignature).toBe(trackSignature(row))
  })

  // Traktor writes the tempo it measured to its collection and may leave the file without it,
  // so the BPM column of a track loaded beforehand stayed empty beside the fresh ones.
  it('fills the gaps of a row already loaded from its Traktor entry too', async () => {
    const readMeta = vi.fn().mockResolvedValue({
      tags: tags({ title: 'A', key: '8A' }),
      duration: null,
      cover: null,
      foreignTags: [],
    })
    const { result } = setup({ readMeta })
    await act(async () => {
      await result.current.addPaths(['/m/a.aiff'])
    })
    await waitFor(() => expect(result.current.tracks[0]?.loadingMeta).toBeFalsy())
    await act(async () => {
      await result.current.openSourcePlaylist(
        [{ path: '/m/a.aiff', separator: false, meta: { bpm: '124', key: '5A', rating: 80 } }],
        'traktor',
        { fillLoaded: true },
      )
    })
    const row = result.current.tracks[0]
    expect(row.meta.bpm).toBe('124')
    expect(row.meta.key).toBe('8A')
    expect(row.meta.rating).toBe('4')
    expect(row.diskSignature).toBe(trackSignature(row))
  })

  it('marks a row filled from its rekordbox entry as holding values the file does not', async () => {
    const readMeta = vi.fn().mockResolvedValue({
      tags: tags({ title: 'A' }),
      duration: null,
      cover: null,
      foreignTags: [],
    })
    const { result } = setup({ readMeta })
    await act(async () => {
      await result.current.addPaths(['/m/a.aiff'])
    })
    await waitFor(() => expect(result.current.tracks[0]?.loadingMeta).toBeFalsy())
    expect(result.current.tracks[0].fillSignature).toBeUndefined()
    await act(async () => {
      await result.current.openSourcePlaylist(
        [{ path: '/m/a.aiff', separator: false, meta: { bpm: '124' } }],
        'rekordbox',
        { fillLoaded: true },
      )
    })
    const row = result.current.tracks[0]
    expect(row.fillSignature).toBe(row.diskSignature)
  })

  it('marks a row opened fresh from a playlist as holding the entry values the file does not', async () => {
    const readMeta = vi.fn().mockResolvedValue({
      tags: tags({ title: 'A' }),
      duration: null,
      cover: null,
      foreignTags: [],
    })
    const { result } = setup({ readMeta })
    await act(async () => {
      await result.current.openSourcePlaylist(
        [{ path: '/m/a.aiff', separator: false, meta: { bpm: '124' } }],
        'rekordbox',
      )
    })
    await waitFor(() => expect(result.current.tracks[0]?.loadingMeta).toBeFalsy())
    const row = result.current.tracks[0]
    expect(row.meta.bpm).toBe('124')
    expect(row.fillSignature).toBe(row.diskSignature)
  })

  // An edit the user made stays the only change, and the filled values do not join it.
  it('keeps a filled gap out of the edits the row already had', async () => {
    const readMeta = vi.fn().mockResolvedValue({
      tags: tags({ title: 'A' }),
      duration: null,
      cover: null,
      foreignTags: [],
    })
    const { result } = setup({ readMeta })
    await act(async () => {
      await result.current.addPaths(['/m/a.aiff'])
    })
    await waitFor(() => expect(result.current.tracks[0]?.loadingMeta).toBeFalsy())
    const id = result.current.tracks[0].id
    act(() =>
      result.current.updateTrack(id, { meta: { ...result.current.tracks[0].meta, title: 'B' } }),
    )
    await act(async () => {
      await result.current.openSourcePlaylist(
        [{ path: '/m/a.aiff', separator: false, meta: { bpm: '124' } }],
        'rekordbox',
        { fillLoaded: true },
      )
    })
    const row = result.current.tracks[0]
    expect(row.meta.bpm).toBe('124')
    expect(row.diskSignature).toBe(trackSignature({ ...row, meta: { ...row.meta, title: 'A' } }))
  })

  // Every edit re-reads the playlist; a gap the user cleared on purpose must not come back
  // on the next reorder. Only an opening fills.
  it('fills nothing on a re-read of a playlist already open', async () => {
    const readMeta = vi.fn().mockResolvedValue({
      tags: tags({ title: 'A' }),
      duration: null,
      cover: null,
      foreignTags: [],
    })
    const { result } = setup({ readMeta })
    await act(async () => {
      await result.current.addPaths(['/m/a.aiff'])
    })
    await waitFor(() => expect(result.current.tracks[0]?.loadingMeta).toBeFalsy())
    await act(async () => {
      await result.current.openSourcePlaylist(
        [{ path: '/m/a.aiff', separator: false, meta: { bpm: '124' } }],
        'rekordbox',
        { fillLoaded: false },
      )
    })
    expect(result.current.tracks[0].meta.bpm).toBe('')
  })

  it('loads the playlist files and leaves separators and file-less rows out', async () => {
    const { result } = setup()
    await act(async () => {
      await result.current.openSourcePlaylist(
        [
          ...entries(['/m/a.aiff']),
          { path: '/m/_.mp3', separator: true, meta: {} },
          { path: null, separator: false, meta: {} },
        ],
        'rekordbox',
      )
    })
    expect(result.current.tracks.map((t) => t.inputPath)).toEqual(['/m/a.aiff'])
  })

  it('does not report already-loaded tracks as skipped: browsing back to a playlist is not a re-import', async () => {
    const onDuplicatesSkipped = vi.fn()
    const { result } = setup({}, { onDuplicatesSkipped })
    await act(async () => {
      await result.current.openSourcePlaylist(entries(['/m/a.aiff']), 'rekordbox')
    })
    await act(async () => {
      await result.current.openSourcePlaylist(entries(['/m/a.aiff', '/m/b.aiff']), 'rekordbox')
    })
    expect(onDuplicatesSkipped).not.toHaveBeenCalled()
    expect(result.current.tracks.map((t) => t.inputPath)).toEqual(['/m/a.aiff', '/m/b.aiff'])
  })

  it('does not report as skipped what an overlapping open of the same playlist just added', async () => {
    const pending: Array<() => void> = []
    const expandPaths = vi.fn(
      (paths: string[]) => new Promise<string[]>((resolve) => pending.push(() => resolve(paths))),
    )
    const onDuplicatesSkipped = vi.fn()
    const { result } = setup({ expandPaths }, { onDuplicatesSkipped })
    let first: Promise<number> = Promise.resolve(0)
    let second: Promise<number> = Promise.resolve(0)
    act(() => {
      first = result.current.openSourcePlaylist(entries(['/m/a.aiff', '/m/b.aiff']), 'rekordbox')
      second = result.current.openSourcePlaylist(entries(['/m/a.aiff', '/m/b.aiff']), 'rekordbox')
    })
    await act(async () => {
      await vi.waitFor(() => expect(pending.length).toBeGreaterThan(0))
      for (const resolve of pending) resolve()
      await Promise.all([first, second])
    })
    expect(onDuplicatesSkipped).not.toHaveBeenCalled()
    expect(result.current.tracks.map((t) => t.inputPath)).toEqual(['/m/a.aiff', '/m/b.aiff'])
  })

  // The NAS stores names decomposed while a drop hands Surco the composed spelling: the
  // same file under both must stay one row, or the user's edits sit on the row the
  // playlist no longer shows and the crate converts the file twice.
  it('treats a decomposed playlist path as the composed track already loaded', async () => {
    const composed = '/m/Canci\u00f3n.wav'
    const decomposed = '/m/Cancio\u0301n.wav'
    const { result, expandPaths } = setup()
    await act(async () => {
      await result.current.addPaths([composed])
    })
    expandPaths.mockClear()
    await act(async () => {
      await result.current.openSourcePlaylist(entries([decomposed]), 'rekordbox')
    })
    expect(expandPaths).not.toHaveBeenCalled()
    expect(result.current.tracks.map((t) => t.inputPath)).toEqual([composed])
  })

  // After a conversion that is not in place, rekordbox's row names the output; the next
  // refocus must not load that output as a new, unconverted copy of the same track.
  it('treats the output of a converted track as loaded', async () => {
    const { result, expandPaths } = setup()
    await act(async () => {
      await result.current.addPaths(['/m/a.wav'])
    })
    act(() =>
      result.current.updateTrack(result.current.tracks[0].id, { outputPath: '/out/a.aiff' }),
    )
    expandPaths.mockClear()
    await act(async () => {
      await result.current.openSourcePlaylist(entries(['/out/a.aiff']), 'rekordbox')
    })
    expect(expandPaths).not.toHaveBeenCalled()
    expect(result.current.tracks.map((t) => t.inputPath)).toEqual(['/m/a.wav'])
  })

  it('fills bpm and key from rekordbox when the file has none', async () => {
    const { result } = setup({
      readMeta: vi.fn().mockResolvedValue({
        tags: tags({ title: 'Night Train' }),
        duration: 256,
        cover: null,
        foreignTags: [],
      }),
    })
    await act(async () => {
      await result.current.openSourcePlaylist(
        [{ path: '/m/a.aiff', separator: false, meta: { bpm: '150', key: '4B' } }],
        'rekordbox',
      )
    })
    await waitFor(() => expect(result.current.tracks[0].meta.key).toBe('4B'))
    expect(result.current.tracks[0].meta.bpm).toBe('150')
  })

  it('still fills bpm and key when the expand stream creates the row before expandPaths returns', async () => {
    let streamed: (paths: string[]) => void = () => {}
    const readMeta = vi.fn().mockResolvedValue({
      tags: tags({ title: 'Night Train' }),
      duration: 256,
      cover: null,
      foreignTags: [],
    })
    const { result } = setup({
      onExpandedBatch: vi.fn((cb: (paths: string[]) => void) => {
        streamed = cb
        return () => {}
      }),
      expandPaths: vi.fn(async (paths: string[]) => {
        streamed(paths)
        await Promise.resolve()
        return paths
      }),
      readMeta,
    })
    await act(async () => {
      await result.current.openSourcePlaylist(
        [{ path: '/m/a.aiff', separator: false, meta: { bpm: '150', key: '4B' } }],
        'rekordbox',
      )
    })
    await waitFor(() => expect(result.current.tracks[0].meta.key).toBe('4B'))
    expect(result.current.tracks[0].meta.bpm).toBe('150')
  })

  it('does not leak the playlist bpm and key into a later plain load of a path expandPaths dropped', async () => {
    const readMeta = vi.fn().mockResolvedValue({
      tags: tags({ title: 'Night Train' }),
      duration: 256,
      cover: null,
      foreignTags: [],
    })
    const expandPaths = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockImplementation((paths: string[]) => Promise.resolve(paths))
    const { result } = setup({ expandPaths, readMeta })
    await act(async () => {
      await result.current.openSourcePlaylist(
        [{ path: '/m/a.aiff', separator: false, meta: { bpm: '150', key: '4B' } }],
        'rekordbox',
      )
    })
    await act(async () => {
      await result.current.addPaths(['/m/a.aiff'])
    })
    await waitFor(() => expect(result.current.tracks).toHaveLength(1))
    await waitFor(() => expect(readMeta).toHaveBeenCalled())
    expect(result.current.tracks[0].meta.key).not.toBe('4B')
  })

  it('marks every row a rekordbox playlist lists as a DJ library track, loaded before or not', async () => {
    const { result } = setup()
    await act(async () => {
      await result.current.addPaths(['/m/a.aiff'])
    })
    await act(async () => {
      await result.current.openSourcePlaylist(entries(['/m/a.aiff', '/m/b.aiff']), 'rekordbox')
    })
    expect(result.current.tracks.map((t) => [t.inputPath, isFrom(t, 'rekordbox')])).toEqual([
      ['/m/a.aiff', true],
      ['/m/b.aiff', true],
    ])
  })

  it('marks a row loaded before its Traktor playlist opened as Traktor’s, so it is never renamed', async () => {
    const { result } = setup()
    await act(async () => {
      await result.current.addPaths(['/m/a.aiff'])
    })
    await act(async () => {
      await result.current.openSourcePlaylist(entries(['/m/a.aiff', '/m/b.aiff']), 'traktor')
    })
    expect(result.current.tracks.map((t) => [t.inputPath, isFrom(t, 'traktor')])).toEqual([
      ['/m/a.aiff', true],
      ['/m/b.aiff', true],
    ])
  })

  it('stamps a Music row with its library identity, so converting updates that copy', async () => {
    const { result } = setup()
    await act(async () => {
      await result.current.openSourcePlaylist(
        [
          {
            path: '/m/a.aiff',
            separator: false,
            meta: {},
            musicPersistentId: 'PID0000000000001',
          },
        ],
        'appleMusic',
      )
    })
    expect(result.current.tracks[0]).toMatchObject({
      fromAppleMusic: true,
      musicPersistentId: 'PID0000000000001',
    })
  })

  it('stamps a row loaded before its Music playlist opened, so a Discogs retitle does not offer to add a song Music already holds', async () => {
    const { result } = setup()
    await act(async () => {
      await result.current.addPaths(['/m/a.wav'])
    })
    await act(async () => {
      await result.current.openSourcePlaylist(
        [{ path: '/m/a.wav', separator: false, meta: {}, musicPersistentId: 'PID0000000000001' }],
        'appleMusic',
      )
    })
    expect(result.current.tracks).toHaveLength(1)
    expect(result.current.tracks[0]).toMatchObject({
      fromAppleMusic: true,
      musicPersistentId: 'PID0000000000001',
    })
  })

  // The editor's own ask to Music skips a row stamped as Music's, since a fresh one was
  // filled on import: the stamp has to bring the fill too, or the grouping a WAV cannot
  // carry never shows.
  it('fills a row loaded before its Music playlist opened with what Music holds and the file does not', async () => {
    const { result } = setup()
    await act(async () => {
      await result.current.addPaths(['/m/a.wav'])
    })
    await waitFor(() => expect(result.current.tracks[0]?.loadingMeta).toBeFalsy())
    await act(async () => {
      await result.current.openSourcePlaylist(
        [
          {
            path: '/m/a.wav',
            separator: false,
            meta: { grouping: 'Cantaditas' },
            musicPersistentId: 'PID0000000000001',
          },
        ],
        'appleMusic',
      )
    })
    expect(result.current.tracks[0].meta.grouping).toBe('Cantaditas')
  })

  it('expands the Music paths like any other load, so the same filters apply', async () => {
    const { result, expandPaths } = setup()
    await act(async () => {
      await result.current.openSourcePlaylist(entries(['/m/a.aiff']), 'appleMusic')
    })
    expect(expandPaths).toHaveBeenCalledWith(['/m/a.aiff'])
  })

  it('gives a Music track with no library identity none, rather than a neighbour’s', async () => {
    const { result } = setup()
    await act(async () => {
      await result.current.openSourcePlaylist(
        [
          { path: '/m/a.aiff', separator: false, meta: {}, musicPersistentId: 'PID0000000000001' },
          { path: '/m/b.flac', separator: false, meta: {} },
        ],
        'appleMusic',
      )
    })
    const [a, b] = result.current.tracks
    expect(a.musicPersistentId).toBe('PID0000000000001')
    expect(b.musicPersistentId).toBeUndefined()
  })

  it('marks Music rows even when the expand stream creates them first', async () => {
    let fire: ((paths: string[]) => void) | undefined
    const { result } = setup({
      onExpandedBatch: vi.fn((cb: (paths: string[]) => void) => {
        fire = cb
        return () => {}
      }),
      expandPaths: vi.fn(async (paths: string[]) => {
        fire?.(paths)
        return paths
      }),
    })
    await act(async () => {
      await result.current.openSourcePlaylist(
        [{ path: '/m/a.wav', separator: false, meta: {}, musicPersistentId: 'PID0000000000001' }],
        'appleMusic',
      )
    })
    expect(result.current.tracks).toHaveLength(1)
    expect(result.current.tracks[0].fromAppleMusic).toBe(true)
    expect(result.current.tracks[0].musicPersistentId).toBe('PID0000000000001')
  })

  const musicReadMeta = (over: Partial<TrackMetadata>) =>
    vi.fn().mockResolvedValue({
      tags: tags({ title: 'Tahikiry', ...over }),
      duration: 376,
      cover: null,
      foreignTags: [],
    })

  it('fills the editor with what Music knows and the file does not', async () => {
    const { result } = setup({ readMeta: musicReadMeta({}) })
    await act(async () => {
      await result.current.openSourcePlaylist(
        [
          {
            path: '/m/a.wav',
            separator: false,
            meta: { grouping: 'Bases, Chocolate', year: '2020' },
          },
        ],
        'appleMusic',
      )
    })
    await waitFor(() => expect(result.current.tracks[0].loadingMeta).toBe(false))
    expect(result.current.tracks[0].meta.grouping).toBe('Bases, Chocolate')
    expect(result.current.tracks[0].meta.year).toBe('2020')
  })

  it('lets the file win over Music, because the file is what other tools read', async () => {
    const { result } = setup({ readMeta: musicReadMeta({ year: '1995' }) })
    await act(async () => {
      await result.current.openSourcePlaylist(
        [{ path: '/m/a.wav', separator: false, meta: { year: '2020' } }],
        'appleMusic',
      )
    })
    await waitFor(() => expect(result.current.tracks[0].loadingMeta).toBe(false))
    expect(result.current.tracks[0].meta.year).toBe('1995')
  })

  it('counts what Music filled in as the file’s own state, not as a pending edit', async () => {
    const { result } = setup({ readMeta: musicReadMeta({}) })
    await act(async () => {
      await result.current.openSourcePlaylist(
        [{ path: '/m/a.wav', separator: false, meta: { grouping: 'Bases' } }],
        'appleMusic',
      )
    })
    await waitFor(() => expect(result.current.tracks[0].loadingMeta).toBe(false))
    const t = result.current.tracks[0]
    expect(t.diskSignature).toBe(trackSignature({ meta: t.meta }))
  })
})

describe('opening a rekordbox playlist with previews', () => {
  const preview = (title: string) => ({
    title,
    artist: 'Rebel Vision',
    durationSec: 256,
    cues: [{ ms: 1000, kind: 1, color: null }],
  })
  const entry = (path: string, title: string) => ({
    path,
    separator: false,
    meta: {},
    contentId: path,
    preview: preview(title),
  })

  it('adds the rows before the disk check answers, each with its preview', async () => {
    let answer: (paths: string[]) => void = () => {}
    const expandPaths = vi.fn<Api['expandPaths']>(() => new Promise<string[]>((r) => (answer = r)))
    const read = vi.fn<Api['readMetaLight']>(() => new Promise(() => {}))
    const { result } = setup({ expandPaths, readMeta: read, readMetaLight: read })
    let opened: Promise<number> = Promise.resolve(0)
    act(() => {
      opened = result.current.openSourcePlaylist(
        [entry('/m/a.aiff', 'A'), entry('/m/b.aiff', 'B')],
        'rekordbox',
      )
    })
    await waitFor(() => expect(result.current.tracks).toHaveLength(2))
    expect(result.current.tracks.map((t) => t.sourcePreview?.title)).toEqual(['A', 'B'])
    answer(['/m/a.aiff', '/m/b.aiff'])
    await act(async () => {
      await opened
    })
  })

  it('paints an Engine DJ row from what Engine holds while its file is read, without making it a rekordbox row', async () => {
    const read = vi.fn<Api['readMetaLight']>(() => new Promise(() => {}))
    const { result } = setup({ readMeta: read, readMetaLight: read })
    await act(async () => {
      await result.current.openSourcePlaylist([entry('/m/e.aiff', 'E')], 'engine')
    })
    expect(
      result.current.tracks.map((t) => [
        t.sourcePreview?.title,
        isFrom(t, 'rekordbox'),
        isFrom(t, 'engine'),
      ]),
    ).toEqual([['E', false, true]])
  })

  it('paints a Traktor row from what the collection holds while its file is read, marked as Traktor’s', async () => {
    const read = vi.fn<Api['readMetaLight']>(() => new Promise(() => {}))
    const { result } = setup({ readMeta: read, readMetaLight: read })
    await act(async () => {
      await result.current.openSourcePlaylist([entry('/m/t.aiff', 'T')], 'traktor')
    })
    expect(
      result.current.tracks.map((t) => [
        t.sourcePreview?.title,
        isFrom(t, 'engine'),
        isFrom(t, 'traktor'),
      ]),
    ).toEqual([['T', false, true]])
  })

  it('drops the row of a file the disk lacks and counts it once, as missing and not as unreadable', async () => {
    const read = vi.fn<Api['readMetaLight']>((path: string) =>
      path === '/m/gone.aiff'
        ? new Promise((_, reject) => setTimeout(() => reject(new Error('ENOENT')), 20))
        : Promise.resolve({
            tags: tags({ title: 'A' }),
            duration: 1,
            cover: null,
            foreignTags: [],
            partial: true,
          }),
    )
    const expandPaths = vi.fn<Api['expandPaths']>(async () => ['/m/a.aiff'])
    const onMetaReadFailed = vi.fn()
    const { result } = setup(
      { expandPaths, readMeta: read, readMetaLight: read },
      { onMetaReadFailed },
    )
    let missing = -1
    await act(async () => {
      missing = await result.current.openSourcePlaylist(
        [entry('/m/a.aiff', 'A'), entry('/m/gone.aiff', 'Gone')],
        'rekordbox',
      )
    })
    expect(missing).toBe(1)
    expect(result.current.tracks.map((t) => t.inputPath)).toEqual(['/m/a.aiff'])
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40))
    })
    expect(onMetaReadFailed).not.toHaveBeenCalled()
  })

  // Every cue save, playlist edit and refocus reads the playlist again. A file the disk was
  // found to lack is never a row, so without remembering it each read made a row for it,
  // ran the analysis on a file that is not there (ENOENT in the log) and removed it again.
  it('leaves a file the disk lacks alone on a re-read of the same opening, so it is not added, analysed and removed each time', async () => {
    const readMeta = vi.fn().mockResolvedValue({
      tags: tags({ title: 'A' }),
      duration: 1,
      cover: null,
      foreignTags: [],
    })
    const expandPaths = vi.fn<Api['expandPaths']>(async (paths) =>
      paths.filter((p) => p !== '/m/gone.aiff'),
    )
    const onMetaLoaded = vi.fn()
    const { result } = setup({ expandPaths, readMeta }, { onMetaLoaded })
    const playlist = [entry('/m/a.aiff', 'A'), entry('/m/gone.aiff', 'Gone')]
    await act(async () => {
      await result.current.openSourcePlaylist(playlist, 'rekordbox')
    })
    const rows = result.current.tracks
    const readsOfGone = () => readMeta.mock.calls.filter(([p]) => p === '/m/gone.aiff').length
    const readsBefore = readsOfGone()
    expandPaths.mockClear()
    onMetaLoaded.mockClear()

    let missing = -1
    await act(async () => {
      missing = await result.current.openSourcePlaylist(playlist, 'rekordbox', { reread: true })
      await new Promise((r) => setTimeout(r, 0))
    })

    expect(result.current.tracks).toBe(rows)
    expect(readsOfGone()).toBe(readsBefore)
    expect(expandPaths).not.toHaveBeenCalled()
    expect(onMetaLoaded).not.toHaveBeenCalled()
    expect(missing).toBe(1)
  })

  it('checks the disk again for a missing file when the playlist is opened again, so a file put back shows up', async () => {
    const expandPaths = vi.fn<Api['expandPaths']>(async (paths) =>
      paths.filter((p) => p !== '/m/back.aiff'),
    )
    const { result } = setup({ expandPaths })
    const playlist = [entry('/m/a.aiff', 'A'), entry('/m/back.aiff', 'Back')]
    await act(async () => {
      await result.current.openSourcePlaylist(playlist, 'rekordbox', { reread: true })
    })
    expandPaths.mockImplementation(async (paths) => paths)

    let missing = -1
    await act(async () => {
      missing = await result.current.openSourcePlaylist(playlist, 'rekordbox')
    })

    expect(missing).toBe(0)
    expect(result.current.tracks.map((t) => t.inputPath)).toEqual(['/m/a.aiff', '/m/back.aiff'])
  })

  it('leaves the first track that exists selected when the first one listed is missing', async () => {
    let selection: { ids: string[]; anchor: string | null } = { ids: [], anchor: null }
    const setSelection = vi.fn((next: unknown) => {
      selection =
        typeof next === 'function'
          ? (next as (s: typeof selection) => typeof selection)(selection)
          : (next as typeof selection)
    })
    const expandPaths = vi.fn<Api['expandPaths']>(async () => ['/m/a.aiff'])
    const { result } = setup({ expandPaths }, { setSelection })
    await act(async () => {
      await result.current.openSourcePlaylist(
        [entry('/m/gone.aiff', 'Gone'), entry('/m/a.aiff', 'A')],
        'rekordbox',
      )
    })
    const first = result.current.tracks[0]
    expect(first.inputPath).toBe('/m/a.aiff')
    expect(selection).toEqual({ ids: [first.id], anchor: first.id })
  })

  it('refreshes the preview of a converted row that rekordbox now lists by its output', async () => {
    const read = vi.fn<Api['readMetaLight']>().mockResolvedValue({
      tags: tags({ title: 'A' }),
      duration: 255,
      cover: null,
      foreignTags: [],
      partial: true,
    })
    const { result } = setup({ readMeta: read, readMetaLight: read })
    await act(async () => {
      await result.current.openSourcePlaylist([entry('/m/a.wav', 'A')], 'rekordbox')
    })
    await waitFor(() => expect(result.current.tracks[0]?.loadingMeta).toBeFalsy())
    act(() =>
      result.current.updateTrack(result.current.tracks[0].id, { outputPath: '/out/a.aiff' }),
    )
    const before = result.current.tracks[0]
    const atOutput = {
      ...entry('/out/a.aiff', 'A'),
      preview: {
        ...preview('A'),
        cues: [
          { ms: 1000, kind: 1, color: null },
          { ms: 64000, kind: 2, color: null },
        ],
      },
    }
    await act(async () => {
      await result.current.openSourcePlaylist([atOutput], 'rekordbox')
    })
    const after = result.current.tracks[0]
    expect(after.sourcePreview?.cues).toHaveLength(2)
    expect(after.diskSignature).toBe(before.diskSignature)
    expect(after.diskSignature).toBe(trackSignature(after))
  })

  it('never counts the preview as an edit once the file is read', async () => {
    const read = vi.fn<Api['readMetaLight']>().mockResolvedValue({
      tags: tags({ title: 'A from file', artist: 'File Artist' }),
      duration: 255,
      cover: null,
      foreignTags: [],
      partial: true,
    })
    const { result } = setup({ readMeta: read, readMetaLight: read })
    await act(async () => {
      await result.current.openSourcePlaylist([entry('/m/a.aiff', 'A')], 'rekordbox')
    })
    await waitFor(() => expect(result.current.tracks[0]?.loadingMeta).toBeFalsy())
    const row = result.current.tracks[0]
    expect(row.meta.title).toBe('A from file')
    expect(row.diskSignature).toBe(trackSignature(row))
  })

  it('refreshes the preview of a row already loaded when the playlist is read again', async () => {
    const read = vi.fn<Api['readMetaLight']>().mockResolvedValue({
      tags: tags({ title: 'A' }),
      duration: 255,
      cover: null,
      foreignTags: [],
      partial: true,
    })
    const { result } = setup({ readMeta: read, readMetaLight: read })
    await act(async () => {
      await result.current.openSourcePlaylist([entry('/m/a.aiff', 'A')], 'rekordbox')
    })
    await waitFor(() => expect(result.current.tracks[0]?.loadingMeta).toBeFalsy())
    const before = result.current.tracks[0]
    const withNewCue = {
      ...entry('/m/a.aiff', 'A'),
      preview: {
        ...preview('A'),
        cues: [
          { ms: 1000, kind: 1, color: null },
          { ms: 64000, kind: 2, color: null },
        ],
      },
    }
    await act(async () => {
      await result.current.openSourcePlaylist([withNewCue], 'rekordbox')
    })
    const after = result.current.tracks[0]
    expect(after.sourcePreview?.cues).toHaveLength(2)
    expect(after.diskSignature).toBe(before.diskSignature)
    expect(after.diskSignature).toBe(trackSignature(after))
  })
})

describe('a Traktor playlist read again', () => {
  const entry = (cues: { ms: number; kind: number; color: number | null }[]) => ({
    path: '/m/t.aiff',
    separator: false,
    meta: {},
    contentId: 'traktor:HD/:m/:t.aiff',
    preview: { title: 'T', artist: 'R', durationSec: 256, cues },
  })

  it('repaints the cues of a row already loaded, so a save that reached Traktor shows on the row', async () => {
    const read = vi.fn<Api['readMetaLight']>(() => new Promise(() => {}))
    const { result } = setup({ readMeta: read, readMetaLight: read })
    await act(async () => {
      await result.current.openSourcePlaylist(
        [entry([{ ms: 1000, kind: 1, color: null }])],
        'traktor',
      )
    })
    await act(async () => {
      await result.current.openSourcePlaylist(
        [entry([{ ms: 5000, kind: 1, color: null }])],
        'traktor',
      )
    })
    expect(result.current.tracks[0].sourcePreview?.cues).toEqual([
      { ms: 5000, kind: 1, color: null },
    ])
  })
})

describe('an Engine DJ playlist over rows already loaded', () => {
  const entry = (cues: { ms: number; kind: number; color: number | null }[]) => ({
    path: '/m/e.aiff',
    separator: false,
    meta: { bpm: '124', key: '5A', rating: 80 },
    contentId: 'engine:7',
    preview: { title: 'E', artist: 'R', durationSec: 256, cues },
  })
  const readA = () =>
    vi.fn().mockResolvedValue({
      tags: tags({ title: 'A' }),
      duration: null,
      cover: null,
      foreignTags: [],
    })

  it('leaves a row loaded from Files unmarked, as Engine DJ is never asked to keep a row’s name, and gives it the cues Engine holds', async () => {
    const { result } = setup({ readMeta: readA() })
    await act(async () => {
      await result.current.addPaths(['/m/e.aiff'])
    })
    await waitFor(() => expect(result.current.tracks[0]?.loadingMeta).toBeFalsy())
    await act(async () => {
      await result.current.openSourcePlaylist(
        [entry([{ ms: 1000, kind: 1, color: null }])],
        'engine',
      )
    })
    const row = result.current.tracks[0]
    expect(isFrom(row, 'engine')).toBe(false)
    expect(row.sourcePreview?.cues).toEqual([{ ms: 1000, kind: 1, color: null }])
  })

  // A save reads the playlist again: the row that kept its old cues stayed in Cues mal.
  it('takes the cues Engine DJ holds now when its playlist is read again', async () => {
    const read = vi.fn<Api['readMetaLight']>(() => new Promise(() => {}))
    const { result } = setup({ readMeta: read, readMetaLight: read })
    await act(async () => {
      await result.current.openSourcePlaylist(
        [entry([{ ms: 1000, kind: 1, color: null }])],
        'engine',
      )
    })
    await act(async () => {
      await result.current.openSourcePlaylist(
        [entry([{ ms: 5000, kind: 1, color: null }])],
        'engine',
      )
    })
    expect(result.current.tracks[0].sourcePreview?.cues).toEqual([
      { ms: 5000, kind: 1, color: null },
    ])
  })

  // Only rekordbox names an analysis file, so a row now showing another program's reading
  // looked like a track rekordbox had never analysed.
  it.each(['engine', 'traktor', 'serato', 'virtualdj'] as const)(
    'does not call a rekordbox track unanalysed once a %s playlist lists it too',
    async (program) => {
      const { result } = setup({ readMeta: readA(), readMetaLight: readA() })
      const cues = [{ ms: 1000, kind: 1, color: null }]
      const analysed = entry(cues)
      await act(async () => {
        await result.current.openSourcePlaylist(
          [
            {
              ...analysed,
              contentId: '7',
              preview: { ...analysed.preview, analysisPath: '/a/ANLZ.DAT' },
            },
          ],
          'rekordbox',
        )
      })
      await act(async () => {
        await result.current.openSourcePlaylist([analysed], program)
      })
      expect(unanalysedIn(result.current.tracks[0])).toBeUndefined()
    },
  )

  it('fills no BPM or key of a loaded row from Engine DJ', async () => {
    const { result } = setup({ readMeta: readA() })
    await act(async () => {
      await result.current.addPaths(['/m/e.aiff'])
    })
    await waitFor(() => expect(result.current.tracks[0]?.loadingMeta).toBeFalsy())
    await act(async () => {
      await result.current.openSourcePlaylist([entry([])], 'engine', { fillLoaded: true })
    })
    expect(result.current.tracks[0].meta.bpm).toBe('')
    expect(result.current.tracks[0].meta.key).toBe('')
  })
})

describe('the light read of a rekordbox row', () => {
  const entry = {
    path: '/m/a.aiff',
    separator: false,
    meta: {},
    contentId: 'c1',
    preview: {
      title: 'A',
      artist: 'R',
      durationSec: 256,
      cues: [],
      coverUrl: 'surco://media/rekordbox-art.jpg',
    },
  }
  const light = {
    tags: tags({ title: 'A' }),
    duration: 255,
    cover: null,
    foreignTags: [],
    partial: true,
  }
  const full = {
    tags: tags({ title: 'A' }),
    duration: 255,
    cover: { thumbUrl: 'surco://cover/a.jpg', width: 600, height: 600 },
    foreignTags: [{ name: 'ENERGY', value: '7' }],
  }

  it('lists the row from the light read and leaves it marked as partial', async () => {
    const readMetaLight = vi.fn<Api['readMetaLight']>().mockResolvedValue(light)
    const readMeta = vi.fn<Api['readMeta']>().mockResolvedValue(full)
    const { result } = setup({ readMetaLight, readMeta })
    await act(async () => {
      await result.current.openSourcePlaylist([entry], 'rekordbox')
    })
    await waitFor(() => expect(result.current.tracks[0]?.loadingMeta).toBeFalsy())
    expect(readMeta).not.toHaveBeenCalled()
    expect(result.current.tracks[0].metaPartial).toBe(true)
  })

  it('reads a half-read row of the selection once however often the selection is handed over, since every row that lands hands the whole selection over again', async () => {
    const readMetaLight = vi.fn<Api['readMetaLight']>().mockResolvedValue(light)
    const readMeta = vi.fn<Api['readMeta']>().mockResolvedValue(full)
    const { result } = setup({ readMetaLight, readMeta })
    await act(async () => {
      await result.current.openSourcePlaylist([entry], 'rekordbox')
    })
    await waitFor(() => expect(result.current.tracks[0]?.loadingMeta).toBeFalsy())
    const selection = result.current.tracks.map((t) => t.id)
    await act(async () => {
      result.current.completeTracksMeta(selection)
      result.current.completeTracksMeta(selection)
    })
    await waitFor(() => expect(result.current.tracks[0].metaPartial).toBe(false))
    expect(readMeta).toHaveBeenCalledTimes(1)
    expect(result.current.tracks[0].embeddedCover).toBe('surco://cover/a.jpg')
  })

  it('reads the half-read rows of a selection from the top down, so the rows the DJ is looking at fill in first', async () => {
    const readMetaLight = vi.fn<Api['readMetaLight']>().mockResolvedValue(light)
    const readMeta = vi.fn<Api['readMeta']>().mockResolvedValue(full)
    const { result } = setup({ readMetaLight, readMeta })
    const entries = Array.from({ length: 10 }, (_, i) => ({
      ...entry,
      path: `/m/${i}.aiff`,
      contentId: `c${i}`,
    }))
    await act(async () => {
      await result.current.openSourcePlaylist(entries, 'rekordbox')
    })
    await waitFor(() => expect(result.current.tracks.every((t) => !t.loadingMeta)).toBe(true))
    const selection = result.current.tracks.map((t) => t.id)
    await act(async () => {
      result.current.completeTracksMeta(selection)
    })
    await waitFor(() => expect(readMeta).toHaveBeenCalledTimes(10))
    expect(readMeta.mock.calls.map(([path]) => path)).toEqual(entries.map((e) => e.path))
  })

  // The full read costs three times the light one, and a first read of a big Serato or
  // VirtualDJ collection, which hand Surco no art at all, paid it for every row. A row with
  // nothing to paint takes the light read and its file's art once it comes on screen.
  it('reads light when the library holds no cover, and reads the file art once the row is on screen', async () => {
    const readMetaLight = vi.fn<Api['readMetaLight']>().mockResolvedValue(light)
    const readMeta = vi.fn<Api['readMeta']>().mockResolvedValue(full)
    const { result } = setup({ readMetaLight, readMeta })
    const { coverUrl: _, ...bare } = entry.preview
    await act(async () => {
      await result.current.openSourcePlaylist([{ ...entry, preview: bare }], 'rekordbox')
    })
    await waitFor(() => expect(result.current.tracks[0]?.loadingMeta).toBeFalsy())
    expect(readMeta).not.toHaveBeenCalled()
    expect(result.current.tracks[0].metaPartial).toBe(true)

    await act(async () => {
      result.current.readCoversOnScreen([result.current.tracks[0].id], [])
    })
    await waitFor(() => expect(result.current.tracks[0].metaPartial).toBe(false))

    const row = result.current.tracks[0]
    expect(row.embeddedCover).toBe('surco://cover/a.jpg')
    expect(row.diskSignature).toBe(trackSignature(row))
  })

  // Each row on screen asks for its art as its tags land: ahead of the queue, the arts of the
  // first rows held back the tags of the rest of the screen, at three times the cost each.
  it('reads the tags still missing on screen before the art of the rows that have theirs', async () => {
    const order: string[] = []
    const finish = new Map<string, () => void>()
    const { result } = setup({
      readMetaLight: vi.fn<Api['readMetaLight']>((path) => {
        order.push(`tags ${path}`)
        return new Promise((resolve) => finish.set(path, () => resolve(light)))
      }),
      readMeta: vi.fn<Api['readMeta']>((path) => {
        order.push(`art ${path}`)
        return Promise.resolve(full)
      }),
    })
    const { coverUrl: _, ...bare } = entry.preview
    await act(async () => {
      void result.current.openSourcePlaylist(
        Array.from({ length: 12 }, (_, i) => ({ ...entry, preview: bare, path: `/m/${i}.aiff` })),
        'rekordbox',
      )
    })
    await waitFor(() => expect(order).toHaveLength(6))
    const ids = result.current.tracks.map((t) => t.id)
    await act(async () => finish.get('/m/0.aiff')?.())
    await waitFor(() => expect(result.current.tracks[0].loadingMeta).toBe(false), { timeout: 2000 })
    act(() => result.current.readCoversOnScreen([ids[0]], [ids[0], ids[9], ids[10]]))
    const before = order.length
    for (const i of [1, 2, 3]) await act(async () => finish.get(`/m/${i}.aiff`)?.())

    expect(order.slice(before, before + 3)).toEqual([
      'tags /m/9.aiff',
      'tags /m/10.aiff',
      'art /m/0.aiff',
    ])
  })

  it('reads light again a row put back before its file was read', async () => {
    const readMetaLight = vi.fn<Api['readMetaLight']>(() => new Promise(() => {}))
    const readMeta = vi.fn<Api['readMeta']>().mockResolvedValue(full)
    const { result } = setup({ readMetaLight, readMeta })
    await act(async () => void result.current.openSourcePlaylist([entry], 'rekordbox'))
    const rows = [...result.current.tracks]
    act(() => result.current.removeTracks([rows[0].id], true))
    await act(async () => result.current.restoreTracks(rows))

    expect(readMetaLight).toHaveBeenCalledTimes(2)
    expect(readMeta).not.toHaveBeenCalled()
  })

  it('leaves the read of a row on screen alone when its library already paints it', async () => {
    const readMeta = vi.fn<Api['readMeta']>().mockResolvedValue(full)
    const { result } = setup({
      readMetaLight: vi.fn<Api['readMetaLight']>().mockResolvedValue(light),
      readMeta,
    })
    await act(async () => {
      await result.current.openSourcePlaylist([entry], 'rekordbox')
    })
    await waitFor(() => expect(result.current.tracks[0]?.loadingMeta).toBeFalsy())

    await act(async () => {
      result.current.readCoversOnScreen([result.current.tracks[0].id], [])
    })

    expect(readMeta).not.toHaveBeenCalled()
  })

  it('completes the cover and foreign tags without the row reading as edited', async () => {
    const readMetaLight = vi.fn<Api['readMetaLight']>().mockResolvedValue(light)
    const readMeta = vi.fn<Api['readMeta']>().mockResolvedValue(full)
    const { result } = setup({ readMetaLight, readMeta })
    await act(async () => {
      await result.current.openSourcePlaylist([entry], 'rekordbox')
    })
    await waitFor(() => expect(result.current.tracks[0]?.loadingMeta).toBeFalsy())
    await act(async () => {
      await result.current.completeTrackMeta(result.current.tracks[0].id)
    })
    const row = result.current.tracks[0]
    expect(row.metaPartial).toBe(false)
    expect(row.embeddedCover).toBe('surco://cover/a.jpg')
    expect(row.coverUrl).toBe('surco://cover/a.jpg')
    expect(row.foreignTags).toEqual([{ name: 'ENERGY', value: '7' }])
    expect(row.diskSignature).toBe(trackSignature(row))
  })

  it('adopts the file art for a row edited before its full read, so a later match keeps it and only the edit reads as modified', async () => {
    const readMetaLight = vi.fn<Api['readMetaLight']>().mockResolvedValue(light)
    const readMeta = vi.fn<Api['readMeta']>().mockResolvedValue(full)
    const { result } = setup({ readMetaLight, readMeta })
    await act(async () => {
      await result.current.openSourcePlaylist([entry], 'rekordbox')
    })
    await waitFor(() => expect(result.current.tracks[0]?.loadingMeta).toBeFalsy())
    const id = result.current.tracks[0].id
    const readMetaValue = result.current.tracks[0].meta
    act(() =>
      result.current.updateTrack(id, { meta: { ...readMetaValue, comment: 'typed early' } }),
    )
    await act(async () => {
      await result.current.completeTrackMeta(id)
    })
    const row = result.current.tracks[0]
    expect(row.metaPartial).toBe(false)
    expect(row.diskSignature).not.toBe(trackSignature(row))
    expect(row.diskSignature).toBe(trackSignature({ ...row, meta: readMetaValue }))
    const withArt: Release = {
      provider: 'discogs',
      id: 1,
      title: 'Album',
      artists: [{ name: 'R' }],
      tracklist: [{ position: '1', title: 'A' }],
      images: [{ uri: 'https://discogs/cover.jpg', type: 'primary', resource_url: '' }],
    }
    const pick = buildReleaseMeta(row.meta, withArt, withArt.tracklist[0], keepCoverArg(row, false))
    const matched = { ...row, meta: pick.meta, coverUrl: pick.coverUrl, coverPath: pick.coverPath }
    expect(coverSourceOf(matched)).toEqual({ coverFromFile: '/m/a.aiff' })
  })

  it('lets a conversion wait for the completion the selection already started, instead of refusing the row', async () => {
    let answer: (read: typeof full) => void = () => {}
    const readMetaLight = vi.fn<Api['readMetaLight']>().mockResolvedValue(light)
    const readMeta = vi.fn<Api['readMeta']>(() => new Promise<typeof full>((r) => (answer = r)))
    const { result } = setup({ readMetaLight, readMeta })
    await act(async () => {
      await result.current.openSourcePlaylist([entry], 'rekordbox')
    })
    await waitFor(() => expect(result.current.tracks[0]?.loadingMeta).toBeFalsy())
    const id = result.current.tracks[0].id
    let partialWhenSecondSettled: boolean | undefined
    await act(async () => {
      void result.current.completeTrackMeta(id)
      const second = result.current.completeTrackMeta(id).then(() => {
        partialWhenSecondSettled = result.current.tracksRef.current[0].metaPartial
      })
      answer(full)
      await second
    })
    expect(readMeta).toHaveBeenCalledTimes(1)
    expect(partialWhenSecondSettled).toBe(false)
  })

  it('leaves the row partial when the full read throws, so the conversion refuses it instead of crashing', async () => {
    const readMetaLight = vi.fn<Api['readMetaLight']>().mockResolvedValue(light)
    const readMeta = vi.fn<Api['readMeta']>().mockRejectedValue(new Error('gone'))
    const { result } = setup({ readMetaLight, readMeta })
    await act(async () => {
      await result.current.openSourcePlaylist([entry], 'rekordbox')
    })
    await waitFor(() => expect(result.current.tracks[0]?.loadingMeta).toBeFalsy())
    await act(async () => {
      await expect(result.current.completeTrackMeta(result.current.tracks[0].id)).resolves.toBe(
        undefined,
      )
    })
    expect(result.current.tracks[0].metaPartial).toBe(true)
  })

  it('removes the foreign tags the full read finds when the row was cleared before it landed', async () => {
    const readMetaLight = vi.fn<Api['readMetaLight']>().mockResolvedValue(light)
    const readMeta = vi.fn<Api['readMeta']>().mockResolvedValue(full)
    const { result } = setup({ readMetaLight, readMeta })
    await act(async () => {
      await result.current.openSourcePlaylist([entry], 'rekordbox')
    })
    await waitFor(() => expect(result.current.tracks[0]?.loadingMeta).toBeFalsy())
    const id = result.current.tracks[0].id
    act(() => result.current.clearExtrasTracks([id]))
    const cleared = result.current.tracks[0]
    expect(cleared.foreignRemoved).toEqual([])
    expect(cleared.metaCleared).toBe(true)
    await act(async () => {
      await result.current.completeTrackMeta(id)
    })
    const row = result.current.tracks[0]
    expect(row.foreignRemoved).toEqual(['ENERGY'])
    expect(row.metaCleared).toBe(true)
    expect(row.coverUrl).toBeUndefined()
    expect(row.diskSignature).toBe(cleared.diskSignature)
    expect(trackSignature(row)).not.toBe(row.diskSignature)
  })

  it('completes a large selection through the shared read cap, never more than six reads at once', async () => {
    const entries = Array.from({ length: 10 }, (_, i) => ({
      ...entry,
      path: `/m/${i}.aiff`,
      contentId: `c${i}`,
    }))
    const readMetaLight = vi.fn<Api['readMetaLight']>().mockResolvedValue(light)
    const pending: Array<() => void> = []
    let inFlight = 0
    let peak = 0
    const readMeta = vi.fn<Api['readMeta']>(
      () =>
        new Promise<typeof full>((resolve) => {
          inFlight += 1
          peak = Math.max(peak, inFlight)
          pending.push(() => {
            inFlight -= 1
            resolve(full)
          })
        }),
    )
    const { result } = setup({ readMetaLight, readMeta })
    await act(async () => {
      await result.current.openSourcePlaylist(entries, 'rekordbox')
    })
    await waitFor(() =>
      expect(result.current.tracks.every((t) => t.metaPartial === true)).toBe(true),
    )
    let all: Promise<unknown> = Promise.resolve()
    await act(async () => {
      all = Promise.all(result.current.tracks.map((t) => result.current.completeTrackMeta(t.id)))
    })
    expect(readMeta).toHaveBeenCalledTimes(6)
    await act(async () => {
      while (pending.length) {
        pending.shift()?.()
        await Promise.resolve()
        await Promise.resolve()
      }
      await all
    })
    expect(peak).toBe(6)
    expect(readMeta).toHaveBeenCalledTimes(10)
    expect(result.current.tracks.every((t) => t.metaPartial === false)).toBe(true)
  })

  it('reads a dropped file fully, as before', async () => {
    const readMetaLight = vi.fn<Api['readMetaLight']>().mockResolvedValue(light)
    const readMeta = vi.fn<Api['readMeta']>().mockResolvedValue(full)
    const { result } = setup({ readMetaLight, readMeta })
    await act(async () => {
      await result.current.addPaths(['/m/b.aiff'])
    })
    await waitFor(() => expect(result.current.tracks[0]?.loadingMeta).toBeFalsy())
    expect(readMetaLight).not.toHaveBeenCalled()
    expect(result.current.tracks[0].metaPartial).toBeFalsy()
  })
})

describe('Files and the source playlists keep their own tracks', () => {
  const entries = (paths: string[]) => paths.map((path) => ({ path, separator: false, meta: {} }))

  it('keeps a playlist row out of Files and puts a dropped one in it', async () => {
    const { result } = setup()
    await act(async () => {
      await result.current.openSourcePlaylist(entries(['/m/a.aiff']), 'rekordbox')
      await result.current.addPaths(['/m/b.aiff'])
    })
    const byPath = (p: string) => result.current.tracks.find((t) => t.inputPath === p)
    expect(byPath('/m/a.aiff')?.inFiles).toBeFalsy()
    expect(byPath('/m/b.aiff')?.inFiles).toBe(true)
  })

  it('brings a restored session back into Files', async () => {
    const { result } = setup()
    await act(async () => {
      await result.current.addPaths(['/m/a.aiff'], {})
    })
    expect(result.current.tracks[0].inFiles).toBe(true)
  })

  it('puts a dropped file that is already in an open playlist in Files as the same row, without a duplicate notice', async () => {
    const onDuplicatesSkipped = vi.fn()
    const { result } = setup({}, { onDuplicatesSkipped })
    await act(async () => {
      await result.current.openSourcePlaylist(entries(['/m/a.aiff']), 'appleMusic')
    })
    const id = result.current.tracks[0].id
    await act(async () => {
      await result.current.addPaths(['/m/a.aiff'])
    })
    expect(result.current.tracks).toHaveLength(1)
    expect(result.current.tracks[0]).toMatchObject({ id, inFiles: true })
    expect(onDuplicatesSkipped).not.toHaveBeenCalled()
  })

  it('still reports a file dropped twice into Files as a skipped duplicate', async () => {
    const onDuplicatesSkipped = vi.fn()
    const { result } = setup({}, { onDuplicatesSkipped })
    await act(async () => {
      await result.current.addPaths(['/m/a.aiff'])
      await result.current.addPaths(['/m/a.aiff'])
    })
    expect(onDuplicatesSkipped).toHaveBeenCalledWith(1)
  })

  it('does not put a playlist row in Files when its own disk check streams it back', async () => {
    let stream: (paths: string[]) => void = () => {}
    const { result } = setup({
      onExpandedBatch: vi.fn<Api['onExpandedBatch']>((cb) => {
        stream = cb
        return () => {}
      }),
      expandPaths: vi.fn<Api['expandPaths']>(async (paths) => {
        stream(paths)
        return paths
      }),
    })
    await act(async () => {
      await result.current.openSourcePlaylist(entries(['/m/a.aiff']), 'rekordbox')
    })
    expect(result.current.tracks[0].inFiles).toBeFalsy()
  })

  it('takes rows removed in Files out of Files only while a playlist lists them', async () => {
    const onRemove = vi.fn()
    const { result } = setup({}, { onRemove, filesOpen: true })
    await act(async () => {
      await result.current.openSourcePlaylist(entries(['/m/a.aiff']), 'rekordbox')
      await result.current.addPaths(['/m/a.aiff', '/m/b.aiff'])
    })
    const [a, b] = result.current.tracks
    act(() => result.current.removeTracks([a.id, b.id]))
    expect(result.current.tracks).toEqual([expect.objectContaining({ id: a.id, inFiles: false })])
    expect(onRemove).toHaveBeenCalledWith([expect.objectContaining({ id: b.id })])
  })

  // A row its playlist kept was only taken out of Files, so Undo flips it back into Files
  // with the edits it still carries instead of adding a second row.
  it('puts a row its playlist kept back in Files, edits and all, when restored', async () => {
    const { result } = setup({}, { filesOpen: true })
    await act(async () => {
      await result.current.openSourcePlaylist(entries(['/m/a.aiff']), 'rekordbox')
      await result.current.addPaths(['/m/a.aiff'])
    })
    const a = result.current.tracks[0]
    act(() => result.current.updateTrack(a.id, { meta: { ...a.meta, title: 'Hand Typed' } }))
    const removed = [...result.current.tracksRef.current]
    act(() => result.current.removeTracks([a.id]))
    expect(result.current.tracks).toEqual([expect.objectContaining({ inFiles: false })])

    act(() => result.current.restoreTracks(removed))

    expect(result.current.tracks).toEqual([
      expect.objectContaining({
        id: a.id,
        inFiles: true,
        meta: expect.objectContaining({ title: 'Hand Typed' }),
      }),
    ])
  })

  // A trashed selection leaves in one batch, and its files are gone from disk: a playlist
  // that listed them must not keep a row pointing at nothing.
  it('drops a batch from everywhere when asked to, rows a playlist lists included', async () => {
    const onRemove = vi.fn()
    const { result } = setup({}, { onRemove, filesOpen: true })
    await act(async () => {
      await result.current.openSourcePlaylist(entries(['/m/a.aiff']), 'rekordbox')
      await result.current.addPaths(['/m/a.aiff', '/m/b.aiff'])
    })
    act(() =>
      result.current.removeTracks(
        result.current.tracks.map((t) => t.id),
        true,
      ),
    )
    expect(result.current.tracks).toHaveLength(0)
    expect(onRemove).toHaveBeenCalledTimes(1)
  })

  it('removes a row from a source view as before, Files included', async () => {
    const { result } = setup({}, { filesOpen: false })
    await act(async () => {
      await result.current.openSourcePlaylist(entries(['/m/a.aiff']), 'rekordbox')
      await result.current.addPaths(['/m/a.aiff'])
    })
    act(() => result.current.removeTracks([result.current.tracks[0].id]))
    expect(result.current.tracks).toHaveLength(0)
  })

  it('restores the saved edits of a session row a playlist had already loaded', async () => {
    const { result } = setup()
    await act(async () => {
      await result.current.openSourcePlaylist(entries(['/m/a.aiff']), 'rekordbox')
    })
    await waitFor(() => expect(result.current.tracks[0]?.loadingMeta).toBeFalsy())
    const id = result.current.tracks[0].id
    await act(async () => {
      await result.current.addPaths(['/m/a.aiff'], {
        '/m/a.aiff': { meta: tags({ title: 'Saved' }), declick: { mode: 'strong', noise: 'off' } },
      })
    })
    expect(result.current.tracks).toEqual([
      expect.objectContaining({
        id,
        inFiles: true,
        meta: expect.objectContaining({ title: 'Saved' }),
        declick: { mode: 'strong', noise: 'off' },
      }),
    ])
  })

  // The dial the row got since wins, yet the file still has what the last session wrote into it.
  it('keeps what the file carries when the row already had a dial of its own', async () => {
    const { result } = setup()
    await act(async () => {
      await result.current.openSourcePlaylist(entries(['/m/a.aiff']), 'rekordbox')
    })
    await waitFor(() => expect(result.current.tracks[0]?.loadingMeta).toBeFalsy())
    const declick = { mode: 'off', noise: 'medium' } as const
    const dials = { noise: { value: 'medium' as const, at: 1 } }
    act(() => result.current.updateTrack(result.current.tracks[0].id, { declick }))
    act(() => result.current.seedRestoredBaked({ '/m/a.aiff': { dials } }))
    await act(async () => {
      await result.current.addPaths(['/m/a.aiff'], {
        '/m/a.aiff': { meta: tags({ title: 'Saved' }), declick },
      })
    })
    expect(result.current.tracks[0]).toMatchObject({ declick, inputBaked: dials })
  })

  // The same restore for a row a playlist loaded first: its Discogs cover must reach the
  // conversion as the URL, or a file with no art of its own is converted with none.
  it('sends the Discogs cover of a session row a playlist had loaded to the conversion as the URL', async () => {
    const { result } = setup()
    await act(async () => {
      await result.current.openSourcePlaylist(entries(['/m/a.aiff']), 'rekordbox')
    })
    await waitFor(() => expect(result.current.tracks[0]?.loadingMeta).toBeFalsy())
    await act(async () => {
      await result.current.addPaths(['/m/a.aiff'], {
        '/m/a.aiff': {
          meta: tags({ title: 'Saved' }),
          coverUrl: 'https://i.discogs.com/primary.jpeg',
        },
      })
    })
    const track = result.current.tracks[0]
    expect(track.coverUrl).toBe('https://i.discogs.com/primary.jpeg')
    expect(coverSourceOf(track)).toEqual({
      coverUrl: 'https://i.discogs.com/primary.jpeg',
      coverPath: undefined,
    })
  })

  it('keeps what the user typed on a playlist row over the saved session it joins', async () => {
    const { result } = setup()
    await act(async () => {
      await result.current.openSourcePlaylist(entries(['/m/a.aiff']), 'rekordbox')
    })
    await waitFor(() => expect(result.current.tracks[0]?.loadingMeta).toBeFalsy())
    const row = result.current.tracks[0]
    act(() => result.current.updateTrack(row.id, { meta: { ...row.meta, title: 'Typed' } }))
    await act(async () => {
      await result.current.addPaths(['/m/a.aiff'], {
        '/m/a.aiff': { meta: tags({ title: 'Saved' }) },
      })
    })
    expect(result.current.tracks[0]).toMatchObject({ inFiles: true, meta: { title: 'Typed' } })
  })

  it('keeps a row started over in Files', async () => {
    const { result } = setup()
    await act(async () => {
      await result.current.addPaths(['/m/a.aiff'])
    })
    act(() => result.current.startOverTrack(result.current.tracks[0]))
    expect(result.current.tracks[0].inFiles).toBe(true)
  })

  it('stops the import, the new-tracks offer and the folder watch when Files is emptied', async () => {
    let folderChanged: (root: string, files: string[]) => void = () => {}
    const unwatchFolders = vi.fn<Api['unwatchFolders']>().mockResolvedValue(undefined)
    const { result } = setup(
      {
        readMeta: vi.fn<Api['readMeta']>(() => new Promise(() => {})),
        unwatchFolders,
        onFoldersChanged: vi.fn<Api['onFoldersChanged']>((cb) => {
          folderChanged = cb
          return () => {}
        }),
      },
      { filesOpen: true },
    )
    await act(async () => {
      await result.current.openSourcePlaylist(entries(['/m/a.aiff']), 'rekordbox')
      await result.current.addPaths(['/m/a.aiff', '/m/b.aiff'])
    })
    act(() => folderChanged('/m', ['/m/a.aiff', '/m/b.aiff', '/m/c.aiff']))
    expect(result.current.pendingNew).not.toEqual([])
    expect(result.current.importProgress).not.toBeNull()

    act(() => result.current.clearTracks())

    expect(result.current.importProgress).toBeNull()
    expect(result.current.pendingNew).toEqual([])
    expect(unwatchFolders).toHaveBeenCalled()
  })

  it('empties Files without dropping the rows a playlist lists', async () => {
    const { result } = setup({}, { filesOpen: true })
    await act(async () => {
      await result.current.openSourcePlaylist(entries(['/m/a.aiff']), 'rekordbox')
      await result.current.addPaths(['/m/a.aiff', '/m/b.aiff'])
    })
    act(() => result.current.clearTracks())
    expect(result.current.tracks).toEqual([
      expect.objectContaining({ inputPath: '/m/a.aiff', inFiles: false }),
    ])
  })
})

// A track is read once, not once per launch: every row a source tab adds is rebuilt on each
// launch, and a Traktor collection of 8,000 files sat "reading" for over a minute (hours on
// a slower machine) even with every read on disk, because each one went through the import
// queue and a render of its own. The files already read land together; only the rest read.
describe('a playlist whose files were read before', () => {
  const entries = (paths: string[]) => paths.map((path) => ({ path, separator: false, meta: {} }))
  const cached = (title: string) => ({
    tags: tags({ title }),
    duration: 200,
    cover: { thumbUrl: `surco://cover/${title}.jpg`, width: 600, height: 600 },
    foreignTags: [],
    partial: false,
  })

  it('lands the files already read at once and reads, and counts, only the rest', async () => {
    const readMetaCached = vi.fn<Api['readMetaCached']>().mockResolvedValue({
      '/m/a.aiff': cached('A'),
      '/m/b.aiff': cached('B'),
    })
    let finishC: () => void = () => {}
    const readMeta = vi.fn<Api['readMeta']>(
      () =>
        new Promise((resolve) => {
          finishC = () =>
            resolve({ tags: tags({ title: 'C' }), duration: 1, cover: null, foreignTags: [] })
        }),
    )
    const { result } = setup({ readMetaCached, readMeta })

    await act(async () => {
      await result.current.openSourcePlaylist(
        entries(['/m/a.aiff', '/m/b.aiff', '/m/c.aiff']),
        'traktor',
      )
    })
    await waitFor(() => expect(readMeta).toHaveBeenCalled())

    const byPath = (p: string) => result.current.tracks.find((t) => t.inputPath === p)
    expect(readMeta).toHaveBeenCalledExactlyOnceWith('/m/c.aiff')
    expect(byPath('/m/a.aiff')?.meta.title).toBe('A')
    expect(byPath('/m/a.aiff')?.embeddedCover).toBe('surco://cover/A.jpg')
    expect(byPath('/m/b.aiff')?.loadingMeta).toBeFalsy()
    expect(result.current.importProgress).toEqual({ done: 0, total: 1 })

    await act(async () => finishC())
    await waitFor(() => expect(result.current.importProgress).toBeNull())
    expect(byPath('/m/c.aiff')?.meta.title).toBe('C')
  })

  it('shows no reading at all when every file was read before', async () => {
    const readMetaCached = vi
      .fn<Api['readMetaCached']>()
      .mockResolvedValue({ '/m/a.aiff': cached('A') })
    const readMeta = vi.fn<Api['readMeta']>()
    const { result } = setup({ readMetaCached, readMeta })

    await act(async () => {
      await result.current.openSourcePlaylist(entries(['/m/a.aiff']), 'traktor')
    })

    expect(readMeta).not.toHaveBeenCalled()
    expect(result.current.importProgress).toBeNull()
    expect(result.current.tracks[0].meta.title).toBe('A')
    expect(result.current.tracks[0].diskSignature).toBe(trackSignature(result.current.tracks[0]))
  })

  it('takes the light read for a row whose library holds its cover', async () => {
    const readMetaCached = vi.fn<Api['readMetaCached']>().mockResolvedValue({
      '/m/a.aiff': { ...cached('A'), cover: null, partial: true },
    })
    const { result } = setup({ readMetaCached })
    const withArt = {
      path: '/m/a.aiff',
      separator: false,
      meta: {},
      preview: {
        title: 'A',
        artist: 'R',
        durationSec: 200,
        cues: [],
        coverUrl: 'surco://media/x.jpg',
      },
    }

    await act(async () => {
      await result.current.openSourcePlaylist([withArt], 'rekordbox')
    })

    expect(readMetaCached).toHaveBeenCalledWith([{ path: '/m/a.aiff', light: true }], false)
    expect(result.current.tracks[0].metaPartial).toBe(true)
  })
})

// Filtering for the rows with no cover reads the art of every row of a collection, and a
// write of the list per read re-rendered the App and recounted every filter for each.
describe('reading every row art in the background', () => {
  it('writes the list about once a second while the reads keep landing', async () => {
    const paths = Array.from({ length: 20 }, (_, i) => `/m/${i}.aiff`)
    const releases: (() => void)[] = []
    const readMeta = vi.fn<Api['readMeta']>(
      () =>
        new Promise((resolve) => {
          releases.push(() =>
            resolve({
              tags: tags({ title: 'A' }),
              duration: 1,
              cover: { thumbUrl: 'surco://cover/a.jpg', width: 600, height: 600 },
              foreignTags: [],
            }),
          )
        }),
    )
    const readMetaLight = vi.fn<Api['readMetaLight']>().mockResolvedValue({
      tags: tags({ title: 'A' }),
      duration: 1,
      cover: null,
      foreignTags: [],
      partial: true,
    })
    let renders = 0
    const { result } = setup({ readMeta, readMetaLight }, {}, () => renders++)
    await act(async () => {
      await result.current.openSourcePlaylist(
        paths.map((path) => ({ path, separator: false, meta: {} })),
        'serato',
      )
    })
    await waitFor(() => expect(result.current.tracks.every((t) => t.metaPartial)).toBe(true))
    act(() => result.current.readCoversInBackground(result.current.tracks.map((t) => t.id)))
    const before = renders

    for (let i = 0; i < 8; i++) {
      for (const release of releases.splice(0, 2)) release()
      await new Promise((r) => setTimeout(r, 80))
    }

    expect(renders - before).toBeLessThanOrEqual(2)
  })
})

describe('a playlist whose disk check streams its files back', () => {
  const entries = (paths: string[]) => paths.map((path) => ({ path, separator: false, meta: {} }))
  const streamingSetup = (batches: (paths: string[]) => string[][], opts = {}, over = {}) => {
    let stream: (paths: string[]) => void = () => {}
    return setup(
      {
        ...over,
        onExpandedBatch: vi.fn<Api['onExpandedBatch']>((cb) => {
          stream = cb
          return () => {}
        }),
        expandPaths: vi.fn<Api['expandPaths']>(async (paths) => {
          for (const batch of batches(paths)) stream(batch)
          return paths
        }),
      },
      opts,
    )
  }

  it('keeps one row per file in playlist order and lets a later drop join Files without a duplicate notice', async () => {
    const onDuplicatesSkipped = vi.fn()
    const { result } = streamingSetup(
      () => [['/m/a.aiff', '/m/b.aiff'], ['/m/c.aiff'], ['/m/b.aiff', '/m/d.aiff']],
      { onDuplicatesSkipped },
    )
    await act(async () => {
      await result.current.openSourcePlaylist(
        entries(['/m/a.aiff', '/m/b.aiff', '/m/c.aiff', '/m/d.aiff']),
        'rekordbox',
      )
    })
    const playlistId = result.current.tracks[2].id
    await act(async () => {
      await result.current.addPaths(['/m/c.aiff', '/m/e.aiff'])
    })

    expect(result.current.tracks.map((t) => [t.inputPath, Boolean(t.inFiles)])).toEqual([
      ['/m/a.aiff', false],
      ['/m/b.aiff', false],
      ['/m/c.aiff', true],
      ['/m/d.aiff', false],
      ['/m/e.aiff', true],
    ])
    expect(result.current.tracks[2].id).toBe(playlistId)
    expect(onDuplicatesSkipped).not.toHaveBeenCalled()

    await act(async () => {
      await result.current.addPaths(['/m/c.aiff', '/m/a.aiff'])
    })
    expect(result.current.tracks).toHaveLength(5)
    expect(result.current.tracks[0].inFiles).toBe(true)
    expect(onDuplicatesSkipped).toHaveBeenCalledWith(1)
    await waitFor(() => expect(result.current.importProgress).toBeNull())
  })

  it('checks each streamed batch against the crate without walking the whole crate per batch', async () => {
    const N = 60
    const batches = N / 2
    const paths = Array.from({ length: N }, (_, i) => `/m/${i}.aiff`)
    const { result } = streamingSetup(
      (all) => Array.from({ length: batches }, (_, i) => all.slice(i * 2, i * 2 + 2)),
      {},
      { readMeta: vi.fn(() => new Promise(() => {})) },
    )
    const realMap = Array.prototype.map
    const realFilter = Array.prototype.filter
    let bigVisits = 0
    const counting = (real: typeof realMap) =>
      function (this: unknown[], callback: (...args: unknown[]) => unknown, thisArg?: unknown) {
        if (this.length < N) return real.call(this, callback, thisArg)
        return real.call(
          this,
          (...args: unknown[]) => {
            bigVisits++
            return callback.apply(thisArg, args)
          },
          thisArg,
        )
      }
    Array.prototype.map = counting(realMap) as typeof realMap
    Array.prototype.filter = counting(realFilter as unknown as typeof realMap) as typeof realFilter
    try {
      await act(async () => {
        await result.current.openSourcePlaylist(entries(paths), 'rekordbox')
      })
    } finally {
      Array.prototype.map = realMap
      Array.prototype.filter = realFilter
    }

    expect(result.current.tracks.map((t) => t.inputPath)).toEqual(paths)
    expect(bigVisits).toBeLessThan(batches * N)
  })
})

// Saving cues re-reads the playlist, and an entry whose file is gone is never a row, so a
// re-read once offered it again as new. Only an import is a change of crate that should leave the
// full-screen editor; a playlist read again under it must leave the DJ where they were.
describe('the full-screen section across playlist reads', () => {
  const entries = (paths: string[]) => paths.map((path) => ({ path, separator: false, meta: {} }))
  afterEach(() => resetEditorSections())

  it('stays full screen when the playlist is read again with a file missing on disk', async () => {
    const expandPaths = vi.fn((paths: string[]) =>
      Promise.resolve(paths.filter((p) => p !== '/m/gone.mp3')),
    )
    const { result } = setup({ expandPaths })
    const playlist = entries(['/m/a.aiff', '/m/gone.mp3'])
    await act(async () => {
      await result.current.openSourcePlaylist(playlist, 'rekordbox')
    })
    const section = renderHook(() => useMaximizedSection())
    act(() => section.result.current.setMaximized('cues'))

    await act(async () => {
      await result.current.openSourcePlaylist(playlist, 'rekordbox')
    })

    expect(section.result.current.maximized).toBe('cues')
  })

  it('leaves full screen when a crate is imported', async () => {
    const { result } = setup()
    const section = renderHook(() => useMaximizedSection())
    act(() => section.result.current.setMaximized('cues'))

    await act(async () => {
      await result.current.addPaths(['/m/a.aiff'])
    })

    expect(section.result.current.maximized).toBeNull()
  })
})

// A Music playlist read trusts one file per folder on a network share; the disk check the
// list makes on opening finds every file that is gone, and asks Music whether it moved them.
describe('Music tracks found gone when a playlist opens', () => {
  const entry = (path: string, musicPersistentId: string) => ({
    path,
    separator: false,
    meta: {},
    musicPersistentId,
  })
  const playlist = [
    entry('/Volumes/Old/a.aiff', 'A1'),
    entry('/Volumes/Old/b.aiff', 'B2'),
    entry('/Users/dj/c.aiff', 'C3'),
  ]
  const onDisk = (paths: string[]) => Promise.resolve(paths.filter((p) => p.endsWith('a.aiff')))
  const open = async (onMusicFilesGone: (t: unknown) => Promise<string[]>) => {
    const { result } = setup({ expandPaths: vi.fn(onDisk) }, { onMusicFilesGone })
    let missing = -1
    await act(async () => {
      missing = await result.current.openSourcePlaylist(playlist, 'appleMusic')
    })
    return missing
  }

  it('hands Music the gone tracks with the files the list had', async () => {
    const onMusicFilesGone = vi.fn(async () => [])
    await open(onMusicFilesGone)
    expect(onMusicFilesGone).toHaveBeenCalledExactlyOnceWith([
      { persistentId: 'B2', path: '/Volumes/Old/b.aiff' },
      { persistentId: 'C3', path: '/Users/dj/c.aiff' },
    ])
  })

  // A file deleted next to ones Music moved is still gone, and the user is told.
  it('counts as missing only the gone tracks Music has not moved', async () => {
    expect(await open(vi.fn(async () => ['B2']))).toBe(1)
  })

  it('counts every gone track when asking Music fails', async () => {
    expect(await open(vi.fn(async () => Promise.reject(new Error('busy'))))).toBe(2)
  })

  it('asks Music nothing when every file is there', async () => {
    const onMusicFilesGone = vi.fn(async () => [])
    const { result } = setup({}, { onMusicFilesGone })
    await act(async () => {
      await result.current.openSourcePlaylist(playlist, 'appleMusic')
    })
    expect(onMusicFilesGone).not.toHaveBeenCalled()
  })
})

// A row of the list keeps its place in the removals that can still be undone, and a row that left
// with nobody hearing of it put every later one back a place too low.
describe('rows leaving the list, told with the place they had', () => {
  const entries = (paths: string[]) => paths.map((path) => ({ path, separator: false, meta: {} }))
  const A = '/m/a.aiff'
  const B = '/m/b.aiff'
  const C = '/m/c.aiff'
  type Opened = ReturnType<typeof setup> & { idOf: (path: string) => string }

  const opened = async (over: Record<string, unknown> = {}, opts: Record<string, unknown> = {}) => {
    const onLeave = vi.fn<(left: LeftRow[]) => void>()
    const hook = setup(over, { onLeave, filesOpen: false, ...opts })
    await act(async () => {
      await hook.result.current.openSourcePlaylist(entries([A, B, C]), 'rekordbox')
    })
    const ids = new Map(hook.result.current.tracks.map((t) => [t.inputPath, t.id]))
    return { ...hook, onLeave, idOf: (path: string) => ids.get(path) ?? '' }
  }

  it.each<[string, (list: Opened) => void]>([
    ['taken out', ({ result, idOf }) => result.current.removeTracks([idOf(B)])],
    ['whose file is gone from disk', ({ fireChanged }) => fireChanged({ changed: [], gone: [B] })],
  ])('tells of a row %s', async (_, leave) => {
    const list = await opened()
    act(() => leave(list))
    expect(list.result.current.tracks.map((t) => t.inputPath)).toEqual([A, C])
    expect(list.onLeave).toHaveBeenCalledExactlyOnceWith([{ id: list.idOf(B), at: 1 }])
  })

  it('tells of a row whose file was missing when its playlist opened', async () => {
    const { result, onLeave } = await opened({
      expandPaths: vi.fn<Api['expandPaths']>(async () => [A, C]),
    })
    expect(result.current.tracks.map((t) => t.inputPath)).toEqual([A, C])
    expect(onLeave).toHaveBeenCalledExactlyOnceWith([{ id: expect.any(String), at: 1 }])
  })

  it('tells of the rows of an import cancelled before their tags were read', async () => {
    const { result, onLeave } = await opened()
    ;(window as unknown as { api: Record<string, unknown> }).api.readMeta = vi.fn(
      () => new Promise(() => {}),
    )
    const more = Array.from({ length: 40 }, (_, i) => `/n/${i}.wav`)
    await act(async () => {
      void result.current.addPaths(more)
      await new Promise((r) => setTimeout(r, 0))
    })
    const before = result.current.tracks.map((t) => t.id)
    act(() => result.current.cancelImport())
    const left = onLeave.mock.calls.flatMap(([rows]) => rows)
    const now = new Set(result.current.tracks.map((t) => t.id))
    expect(left.length).toBeGreaterThan(0)
    expect(left).toEqual(before.flatMap((id, at) => (now.has(id) ? [] : [{ id, at }])))
  })

  it('tells of every row of a list emptied at once', async () => {
    const { result, onLeave, idOf } = await opened()
    act(() => result.current.clearTracks())
    expect(onLeave).toHaveBeenCalledExactlyOnceWith(
      [A, B, C].map((path, at) => ({ id: idOf(path), at })),
    )
  })

  it('says nothing of a row of Files that stays for its playlist', async () => {
    const { result, onLeave, idOf } = await opened({}, { filesOpen: true })
    await act(async () => {
      await result.current.addPaths([B])
    })
    act(() => result.current.removeTracks([idOf(B)]))
    expect(result.current.tracks).toHaveLength(3)
    expect(onLeave).not.toHaveBeenCalled()
  })
})
