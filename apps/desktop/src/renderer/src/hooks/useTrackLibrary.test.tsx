// @vitest-environment jsdom
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { Api } from '../../../preload/api'
import { emptyMetadata } from '../../../shared/metadata'
import type { LegacyOrigin } from '../../../shared/sessionLegacy'
import { isFrom } from '../../../shared/trackOrigin'
import type { MetaRead, NormalizeConfig, SessionEdit } from '../../../shared/types'
import { clearedTrackPatch } from '../lib/autoMatch'
import { createPriorityLimit } from '../lib/concurrency'
import { coverSourceOf } from '../lib/coverSource'
import { isStale, trackSignature } from '../lib/dirty'
import { discardPlaylistEdits, playlistsEdit } from '../lib/rekordboxPlaylists'
import { hasStagedEdits, sessionEdits } from '../lib/sessionEdits'
import type { TrackItem } from '../types'
import { resetEditorSections, useMaximizedSection } from './useEditorSections'
import { useTrackLibrary } from './useTrackLibrary'

// The real queue, kept in reach: what a cancel leaves in it shows nowhere in the hook.
vi.mock('../lib/concurrency', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/concurrency')>()
  return { ...real, createPriorityLimit: vi.fn(real.createPriorityLimit) }
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

type FoldersChangedCb = (root: string, files: string[]) => void
type ExpandedBatchCb = (paths: string[]) => void

function setApi(over: Record<string, unknown> = {}): {
  fire: FoldersChangedCb
  fireBatch: ExpandedBatchCb
  fireChanged: (files: { changed: string[]; gone: string[] }) => void
} {
  let cb: FoldersChangedCb = () => {}
  let batchCb: ExpandedBatchCb = () => {}
  let changedCb: (files: { changed: string[]; gone: string[] }) => void = () => {}
  ;(window as unknown as { api: unknown }).api = {
    takePendingFiles: vi.fn().mockResolvedValue([]),
    onOpenFiles: vi.fn(() => () => {}),
    onExpandedBatch: vi.fn((fn: ExpandedBatchCb) => {
      batchCb = fn
      return () => {}
    }),
    onFoldersChanged: vi.fn((fn: FoldersChangedCb) => {
      cb = fn
      return () => {}
    }),
    onFilesChanged: vi.fn((fn: (files: { changed: string[]; gone: string[] }) => void) => {
      changedCb = fn
      return () => {}
    }),
    unwatchFolders: vi.fn().mockResolvedValue(undefined),
    expandPaths: vi.fn().mockResolvedValue([]),
    readMeta: vi.fn().mockResolvedValue({
      tags: {},
      duration: null,
      cover: null,
      foreignTags: [],
    }),
    readMetaCached: vi.fn().mockResolvedValue({}),
    recordStat: vi.fn(),
    ...over,
  }
  return {
    fire: (root, files) => cb(root, files),
    fireBatch: (paths) => batchCb(paths),
    fireChanged: (files) => changedCb(files),
  }
}

function setup(): {
  result: { current: ReturnType<typeof useTrackLibrary> }
  fire: FoldersChangedCb
  fireBatch: ExpandedBatchCb
  onDuplicatesSkipped: ReturnType<typeof vi.fn>
  onNoAudioFound: ReturnType<typeof vi.fn>
} {
  const { fire, fireBatch } = setApi()
  const onDuplicatesSkipped = vi.fn()
  const onNoAudioFound = vi.fn()
  const { result } = renderHook(() =>
    useTrackLibrary({
      setSelection: vi.fn(),
      onForget: vi.fn(),
      onRemove: vi.fn(),
      onClear: vi.fn(),
      onMetaLoaded: vi.fn(),
      onDuplicatesSkipped,
      onNoAudioFound,
      onMetaReadFailed: vi.fn(),
    }),
  )
  return { result, fire, fireBatch, onDuplicatesSkipped, onNoAudioFound }
}

describe('useTrackLibrary drops with nothing to add', () => {
  // Dropping a folder with no audio did nothing at all: no row, no toast, no change. The
  // same silence covered a failed stat() - a denied permission, a dropped SMB mount, a
  // broken alias all collapse to "zero paths" in expand.ts - so the user cannot tell
  // "there is nothing here" from "I could not read it". Duplicates already report; this
  // was the remaining silent no-op, and the more confusing of the two (with duplicates
  // there are at least rows on screen).
  it('reports a drop that carried no audio at all', async () => {
    const { result, onNoAudioFound } = setup()

    await act(async () => {
      await result.current.addPaths(['/music/artwork.jpg', '/music/notes.txt'])
    })

    expect(onNoAudioFound).toHaveBeenCalledTimes(1)
  })

  // A drop whose files are all already loaded is NOT this case: those paths ARE audio, the
  // duplicate notice already explains them, and firing both would double-report one drop.
  it('stays quiet when the audio was there but already loaded', async () => {
    const { result, onNoAudioFound, onDuplicatesSkipped } = setup()

    await act(async () => {
      await result.current.addPaths(['/music/a.wav'])
    })
    await act(async () => {
      await result.current.addPaths(['/music/a.wav'])
    })

    expect(onDuplicatesSkipped).toHaveBeenCalledWith(1)
    expect(onNoAudioFound).not.toHaveBeenCalled()
  })
})

// A recording that ends, or one left from the last time, comes to Tracks while the DJ does
// something else there.
describe('tracks that come without being asked for', () => {
  function withSelection(anchor: string | null, over: Record<string, unknown> = {}) {
    const api = setApi({ expandPaths: vi.fn(async (paths: string[]) => paths), ...over })
    let selection = { ids: anchor ? [anchor] : [], anchor }
    const onDuplicatesSkipped = vi.fn()
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: (next) => {
          selection = typeof next === 'function' ? next(selection) : next
        },
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped,
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    return { ...api, result, selected: () => selection.anchor, onDuplicatesSkipped }
  }

  it('leave the selection and the section at full window as they were', async () => {
    const { result, selected, fireBatch } = withSelection(null)
    const { result: section } = renderHook(useMaximizedSection)
    act(() => section.current.setMaximized('cues'))
    onTestFinished(resetEditorSections)
    const adding = act(() => result.current.addQuietly(['/rec/a.wav']))
    // The disk hands them over as it finds them too, before it answers.
    act(() => fireBatch(['/rec/a.wav']))
    await adding
    expect(result.current.tracks).toMatchObject([{ inputPath: '/rec/a.wav', inFiles: true }])
    expect(selected()).toBeNull()
    expect(section.current.maximized).toBe('cues')
  })

  it('do not keep the next one the DJ adds from being selected', async () => {
    const { result, selected } = withSelection(null)
    await act(() => result.current.addQuietly(['/rec/a.wav']))
    await act(() => result.current.addPaths(['/music/b.wav']))
    expect(selected()).toBe(result.current.tracks[1].id)
  })

  it('say nothing of one that was in the list', async () => {
    const { result, onDuplicatesSkipped } = withSelection(null)
    await act(() => result.current.addPaths(['/rec/a.wav']))
    await act(() => result.current.addQuietly(['/rec/a.wav']))
    expect(result.current.tracks).toHaveLength(1)
    expect(onDuplicatesSkipped).not.toHaveBeenCalled()
  })
})

// A recording gets its name once it is in the list when its disk takes long.
describe('a row whose file is somewhere else now', () => {
  it('goes on with the new file, its name included, and with what was typed', async () => {
    const { result } = setup()
    vi.mocked(window.api.readMeta).mockResolvedValue({
      tags: emptyMetadata(),
      duration: 60,
      cover: null,
      foreignTags: [],
    })
    await act(() => result.current.addPaths(['/rec/2027-01-01 21.00.05.wav', '/rec/b.wav']))
    const [{ id }] = result.current.tracks
    act(() => result.current.updateTracksMeta([id], { genre: 'Techno' }))
    await act(async () =>
      result.current.followFile('/rec/2027-01-01 21.00.05.wav', '/rec/Warehouse.wav'),
    )
    expect(window.api.readMeta).toHaveBeenLastCalledWith('/rec/Warehouse.wav')
    await waitFor(() => expect(result.current.tracks[0].listLabel).toBe('Warehouse'))
    expect(result.current.tracks).toMatchObject([
      {
        id,
        inputPath: '/rec/Warehouse.wav',
        fileName: 'Warehouse',
        listLabel: 'Warehouse',
        movedFrom: ['/rec/2027-01-01 21.00.05.wav'],
        meta: { title: 'Warehouse', genre: 'Techno' },
      },
      { inputPath: '/rec/b.wav' },
    ])
  })

  it('takes the new name also while its tags are still to be read', async () => {
    const readMeta = vi.fn(
      (path: string): Promise<unknown> =>
        path.includes('Warehouse')
          ? Promise.resolve({ tags: emptyMetadata(), duration: 60, cover: null, foreignTags: [] })
          : new Promise(() => {}),
    )
    const { result } = setup()
    Object.assign(window.api, { readMeta })
    await act(async () => void result.current.addPaths(['/rec/2027-01-01 21.00.05.wav']))
    expect(result.current.tracks[0].loadingMeta).toBe(true)
    await act(async () =>
      result.current.followFile('/rec/2027-01-01 21.00.05.wav', '/rec/Warehouse.wav'),
    )
    expect(result.current.tracks).toMatchObject([
      { inputPath: '/rec/Warehouse.wav', meta: { title: 'Warehouse' }, loadingMeta: false },
    ])
  })

  it('goes for the row an undo brings back too', async () => {
    const { result } = setup()
    vi.mocked(window.api.readMeta).mockResolvedValue({
      tags: emptyMetadata(),
      duration: 60,
      cover: null,
      foreignTags: [],
    })
    await act(() => result.current.addPaths(['/rec/take.wav']))
    const [row] = result.current.tracks
    act(() => {
      result.current.holdTracks([row])
      result.current.removeTracks([row.id])
    })
    await act(async () => result.current.followFile('/rec/take.wav', '/rec/Warehouse.wav'))
    expect(result.current.tracks).toEqual([])
    await act(async () => result.current.restoreTracks([row], [0]))
    expect(result.current.tracks).toMatchObject([{ id: row.id, inputPath: '/rec/Warehouse.wav' }])
  })

  it('takes along what was typed the last time and its row has not taken yet', async () => {
    const { result } = setup()
    vi.mocked(window.api.readMeta).mockResolvedValue({
      tags: emptyMetadata(),
      duration: 60,
      cover: null,
      foreignTags: [],
    })
    act(() =>
      result.current.seedRestoredEdits({
        '/rec/take.wav': { meta: { ...emptyMetadata(), title: 'Typed' } },
      }),
    )
    act(() => result.current.followFile('/rec/take.wav', '/rec/Warehouse.wav'))
    await act(() => result.current.addPaths(['/rec/Warehouse.wav']))
    await waitFor(() => expect(result.current.tracks).toMatchObject([{ meta: { title: 'Typed' } }]))
  })
})

describe('useTrackLibrary watched folders', () => {
  // The watcher exists to detect tracks copied into a folder the crate was loaded FROM.
  // On macOS closing the window does not quit the app, so a watch from a prior session can
  // outlive its crate; when the reopened window's list starts empty, a fired watch would
  // otherwise diff the folder's whole contents against nothing and flag every file as "new".
  // An empty crate has no loaded folder to grow, so the prompt must not appear.
  it('ignores a watched-folder change while the crate is empty', () => {
    const { result, fire } = setup()

    act(() => fire('/music/oldcrate', ['/music/oldcrate/a.flac', '/music/oldcrate/b.wav']))

    expect(result.current.pendingNew).toEqual([])
  })

  // The stale watch that fired against the empty list is still holding OS resources (and a
  // 60s poll); releasing it on the first empty-crate event stops it re-firing every minute.
  it('releases the orphaned watch when a change arrives with an empty crate', () => {
    const unwatchFolders = vi.fn().mockResolvedValue(undefined)
    const { fire } = setApi({ unwatchFolders })
    renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )

    act(() => fire('/music/oldcrate', ['/music/oldcrate/a.flac']))

    expect(unwatchFolders).toHaveBeenCalledTimes(1)
  })
})

function setupWithTracks(strict = false): ReturnType<typeof setup> {
  const { fire, fireBatch } = setApi({
    readMeta: vi
      .fn()
      .mockResolvedValue({ tags: { title: '', artist: '' }, duration: 180, cover: null }),
  })
  const onDuplicatesSkipped = vi.fn()
  const onNoAudioFound = vi.fn()
  const { result } = renderHook(
    () =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped,
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    { reactStrictMode: strict },
  )
  return { result, fire, fireBatch, onDuplicatesSkipped, onNoAudioFound }
}

// Importing is the longest operation in the app — thousands of files on a NAS, one tag
// read each — and it was the only sweep with no way out: analyze, auto-match and the
// conversion batch all have a cancel, this had none. Clearing the crate did not stop
// the reads already in flight either, so the pill kept counting toward a total whose
// rows were gone.
describe('useTrackLibrary cancelling an import', () => {
  // Reads are held open so the import can be caught mid-flight, the way a real NAS read
  // would be.
  function setupSlowReads(): {
    result: { current: ReturnType<typeof useTrackLibrary> }
    release: () => void
    releaseOne: () => void
    readCount: () => number
  } {
    const pending: (() => void)[] = []
    let reads = 0
    setApi({
      readMeta: vi.fn(() => {
        reads++
        return new Promise((resolve) => {
          pending.push(() =>
            resolve({ tags: { title: '', artist: '' }, duration: 180, cover: null }),
          )
        })
      }),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    return {
      result,
      release: () => {
        for (const r of pending.splice(0)) r()
      },
      releaseOne: () => pending.shift()?.(),
      readCount: () => reads,
    }
  }

  // New cuts write a song at the path its old file had, in the same tick the old row leaves.
  it('takes a new file at the path of a row that has just left', async () => {
    const { result, release } = setupSlowReads()
    await act(async () => {
      void result.current.addPaths(['/m/a.wav'])
      await new Promise((r) => setTimeout(r, 0))
      release()
      await new Promise((r) => setTimeout(r, 0))
    })
    const [old] = result.current.tracksRef.current
    await act(async () => {
      result.current.removeTracks([old.id])
      void result.current.addPaths(['/m/a.wav'])
      await new Promise((r) => setTimeout(r, 0))
      release()
    })
    expect(result.current.tracks).toHaveLength(1)
    expect(result.current.tracks[0].id).not.toBe(old.id)
  })

  // New cuts taken back before their songs were read: the old file is at that path again.
  it('forgets the edit kept for a path', async () => {
    const { result, release } = setupSlowReads()
    await act(async () => {
      const meta = { ...emptyMetadata(), title: 'Seeded' }
      result.current.seedRestoredEdits({ '/m/a.wav': { meta } })
      result.current.dropRestoredEdits(['/m/a.wav'])
      void result.current.addPaths(['/m/a.wav'])
      await new Promise((r) => setTimeout(r, 0))
      release()
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(result.current.tracks[0].meta.title).not.toBe('Seeded')
  })

  // A row removed while its read was in flight lost that read: the result landed on a row
  // that was gone. Restored as it was, it would spin as loading forever, so it reads again.
  it('reads a restored row again when it left the list before its read landed', async () => {
    const { result, release } = setupSlowReads()
    await act(async () => {
      void result.current.addPaths(['/m/a.wav'])
      await new Promise((r) => setTimeout(r, 0))
    })
    const removed = [...result.current.tracksRef.current]
    expect(removed[0].loadingMeta).toBe(true)
    act(() => result.current.removeTracks([removed[0].id]))
    await act(async () => {
      release()
      await new Promise((r) => setTimeout(r, 0))
    })

    act(() => result.current.restoreTracks(removed))
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0))
      release()
      await new Promise((r) => setTimeout(r, 50))
    })

    await waitFor(() => expect(result.current.tracks[0]?.loadingMeta).toBeFalsy())
  })

  it('stops reading the rest of the queue when cancelled', async () => {
    const { result, release, readCount } = setupSlowReads()
    const paths = Array.from({ length: 40 }, (_, i) => `/m/${i}.wav`)
    await act(async () => {
      void result.current.addPaths(paths)
      // A macrotask, so addPaths' own awaits (expandPaths, the dedupe) settle and the
      // read workers actually start — a microtask flush leaves them unstarted and the
      // count below would be zero for the wrong reason.
      await new Promise((r) => setTimeout(r, 0))
    })
    // Only READ_CONCURRENCY reads are in flight; the rest are queued behind them.
    const startedBeforeCancel = readCount()
    expect(startedBeforeCancel).toBeGreaterThan(0)
    expect(startedBeforeCancel).toBeLessThan(paths.length)

    act(() => result.current.cancelImport())
    await act(async () => {
      release()
      await Promise.resolve()
    })

    // No further reads were picked up off the queue after the cancel.
    expect(readCount()).toBe(startedBeforeCancel)
  })

  // Cancel means "stop working", not "undo": the tracks whose tags already landed are
  // finished and stay. The rows still waiting for a read carry nothing but a filename,
  // so they go rather than sit in the crate looking like tracks with no metadata.
  it('keeps the tracks it already read and drops the ones it never got to', async () => {
    const { result, release } = setupSlowReads()
    const paths = Array.from({ length: 40 }, (_, i) => `/m/${i}.wav`)
    await act(async () => {
      void result.current.addPaths(paths)
      await new Promise((r) => setTimeout(r, 0))
    })
    // Every row is in the crate from the start — the list shows what was dropped while
    // the tags are still being read.
    expect(result.current.tracks.length).toBe(paths.length)

    // One batch of reads lands (READ_CONCURRENCY of them), and the cancel comes before
    // the next batch is picked up.
    act(() => result.current.cancelImport())
    await act(async () => {
      release()
      await new Promise((r) => setTimeout(r, 0))
    })

    // What was read is kept; the untouched rest is gone rather than left as rows with
    // nothing in them.
    const kept = result.current.tracks.length
    expect(kept).toBeGreaterThan(0)
    expect(kept).toBeLessThan(paths.length)
  })

  it('clears the progress pill once cancelled', async () => {
    const { result, release } = setupSlowReads()
    act(() => {
      void result.current.addPaths(['/m/a.wav', '/m/b.wav'])
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(result.current.importProgress).not.toBeNull()

    act(() => result.current.cancelImport())
    await act(async () => {
      release()
      await Promise.resolve()
    })

    expect(result.current.importProgress).toBeNull()
  })

  // A cancel must stay a cancel when another import starts right after it (a second drop,
  // or the next batch of a folder walk): the cancelled queue used to wake up and read the
  // whole crate the user had just stopped.
  it('does not resume a cancelled import when the next one starts', async () => {
    const { result, release, readCount } = setupSlowReads()
    const paths = Array.from({ length: 40 }, (_, i) => `/m/${i}.wav`)
    await act(async () => {
      void result.current.addPaths(paths)
      await new Promise((r) => setTimeout(r, 0))
    })
    const startedBeforeCancel = readCount()

    act(() => result.current.cancelImport())
    await act(async () => {
      void result.current.addPaths(['/other/new.wav'])
      await new Promise((r) => setTimeout(r, 0))
    })
    for (let round = 0; round < 3; round++) {
      await act(async () => {
        release()
        await new Promise((r) => setTimeout(r, 0))
      })
    }

    expect(readCount()).toBe(startedBeforeCancel + 1)
    expect(result.current.tracks.map((t) => t.inputPath)).toContain('/other/new.wav')
    expect(result.current.tracks.length).toBe(startedBeforeCancel + 1)
  })

  // The progress pill of the import that follows a cancel describes that import alone:
  // the cancelled reads still landing must not count toward it, or it ends (and reports
  // its failures) while its own files are still being read.
  it('keeps the cancelled reads out of the next import progress', async () => {
    const { result, release, releaseOne } = setupSlowReads()
    const paths = Array.from({ length: 40 }, (_, i) => `/m/${i}.wav`)
    await act(async () => {
      void result.current.addPaths(paths)
      await new Promise((r) => setTimeout(r, 0))
    })
    act(() => result.current.cancelImport())
    await act(async () => {
      void result.current.addPaths(['/other/one.wav', '/other/two.wav'])
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(result.current.importProgress).toEqual({ done: 0, total: 2 })

    await act(async () => {
      release()
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(result.current.importProgress).toEqual({ done: 0, total: 2 })

    await act(async () => {
      releaseOne()
      // Past the window an import's read results are written in, which the count rides.
      await new Promise((r) => setTimeout(r, 1050))
    })
    expect(result.current.importProgress).toEqual({ done: 1, total: 2 })

    await act(async () => {
      release()
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(result.current.importProgress).toBeNull()
  })
})

// Opening a rekordbox playlist streams its files one per batch, and each batch is its own
// addPaths. A cap per call let a 999-track playlist fire 985 reads at once: the NAS
// stalled, no row filled for 100 s, and the TagLib reads blocked the main process for a
// minute. The cap has to hold across calls.
describe('useTrackLibrary read cap across imports', () => {
  it('reads at most six files at once however many batches arrive', async () => {
    const pending: (() => void)[] = []
    let inFlight = 0
    let peak = 0
    const { fireBatch } = setApi({
      readMeta: vi.fn(() => {
        inFlight++
        peak = Math.max(peak, inFlight)
        return new Promise((resolve) => {
          pending.push(() => {
            inFlight--
            resolve({ tags: { title: '', artist: '' }, duration: 180, cover: null })
          })
        })
      }),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    await act(async () => {
      for (let i = 0; i < 20; i++) fireBatch([`/m/${i}.wav`])
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(result.current.tracks.length).toBe(20)
    expect(peak).toBe(6)

    for (let round = 0; round < 5; round++) {
      await act(async () => {
        for (const r of pending.splice(0)) r()
        await new Promise((r) => setTimeout(r, 0))
      })
    }
    expect(peak).toBe(6)
    expect(result.current.tracks.every((t) => !t.loadingMeta)).toBe(true)
  })

  it('reads the row on screen before the ones still queued ahead of it', async () => {
    const order: string[] = []
    const gates = new Map<string, () => void>()
    const { fireBatch } = setApi({
      readMeta: vi.fn<Api['readMeta']>(
        (path: string) =>
          new Promise((resolve) => {
            order.push(path)
            gates.set(path, () =>
              resolve({ tags: emptyMetadata(), duration: 180, cover: null, foreignTags: [] }),
            )
          }),
      ),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    await act(async () => {
      for (let i = 0; i < 10; i++) fireBatch([`/m/${i}.wav`])
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(order).toHaveLength(6)
    const last = result.current.tracks.find((t) => t.inputPath === '/m/9.wav')
    act(() => result.current.prioritizeReads([last?.id ?? '']))
    await act(async () => {
      gates.get('/m/0.wav')?.()
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(order).toHaveLength(7)
    expect(order[6]).toBe('/m/9.wav')
  })
})

describe('useTrackLibrary a catalog query typed while the tags load', () => {
  function setupHeldRead(): {
    result: { current: ReturnType<typeof useTrackLibrary> }
    release: () => void
  } {
    const pending: (() => void)[] = []
    setApi({
      readMeta: vi.fn(
        () =>
          new Promise((resolve) => {
            pending.push(() =>
              resolve({
                tags: { title: 'Porcelain', artist: 'Moby' },
                duration: 180,
                cover: null,
                foreignTags: [],
              }),
            )
          }),
      ),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    return {
      result,
      release: () => {
        for (const r of pending.splice(0)) r()
      },
    }
  }

  it('keeps the query the user typed so going back to the track does not lose their search', async () => {
    const { result, release } = setupHeldRead()
    await act(async () => {
      void result.current.addPaths(['/m/a.wav'])
      await new Promise((r) => setTimeout(r, 0))
    })
    const id = result.current.tracksRef.current[0].id
    act(() => result.current.updateTrack(id, { query: 'moby porcelain remix', queryTyped: true }))

    await act(async () => {
      release()
      await new Promise((r) => setTimeout(r, 0))
    })

    await waitFor(() => expect(result.current.tracks[0].loadingMeta).toBeFalsy())
    expect(result.current.tracks[0]).toMatchObject({
      query: 'moby porcelain remix',
      queryTyped: true,
    })
  })

  it('still builds the query from the tags when the user typed none', async () => {
    const { result, release } = setupHeldRead()
    await act(async () => {
      void result.current.addPaths(['/m/a.wav'])
      await new Promise((r) => setTimeout(r, 0))
    })

    await act(async () => {
      release()
      await new Promise((r) => setTimeout(r, 0))
    })

    await waitFor(() => expect(result.current.tracks[0].loadingMeta).toBeFalsy())
    expect(result.current.tracks[0]).toMatchObject({ query: 'Moby Porcelain', queryTyped: false })
  })
})

// A row read under a date remembered from last launch shows the file as it was then. When
// the background check finds the file changed outside Surco, the row is read again.
describe('useTrackLibrary files changed outside Surco', () => {
  it('reads a changed file again, keeping what the user typed', async () => {
    const readMeta = vi.fn().mockResolvedValue({
      tags: { title: 'Old', artist: 'A', album: 'X' },
      duration: 180,
      cover: null,
      foreignTags: [],
    })
    const { fireChanged } = setApi({ readMeta })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    await act(() => result.current.addPaths(['/m/a.wav']))
    const id = result.current.tracks[0].id
    act(() =>
      result.current.updateTrack(id, {
        meta: { ...result.current.tracks[0].meta, album: 'Typed' },
      }),
    )
    readMeta.mockResolvedValue({
      tags: { title: 'New', artist: 'A', album: 'X' },
      duration: 180,
      cover: null,
      foreignTags: [],
    })

    await act(async () => {
      fireChanged({ changed: ['/m/a.wav'], gone: [] })
      await new Promise((r) => setTimeout(r, 0))
    })

    expect(result.current.tracks[0].meta).toMatchObject({ title: 'New', album: 'Typed' })
  })

  // Serato analysing a NAS library rewrote 2011 files in half an hour; the next launch's
  // check reported them all at once and each row was read again on the spot: 1963 ffprobes
  // stalled the NAS and the window froze. The re-reads share the import's cap.
  it('reads at most six changed files at once however many the check reports', async () => {
    const readMeta = vi.fn().mockResolvedValue({
      tags: emptyMetadata(),
      duration: 180,
      cover: null,
      foreignTags: [],
    })
    const { fireChanged } = setApi({ readMeta })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    const paths = Array.from({ length: 20 }, (_, i) => `/m/${i}.wav`)
    await act(() => result.current.addPaths(paths))
    const pending: (() => void)[] = []
    let inFlight = 0
    let peak = 0
    readMeta.mockImplementation(() => {
      inFlight++
      peak = Math.max(peak, inFlight)
      return new Promise((resolve) => {
        pending.push(() => {
          inFlight--
          resolve({ tags: emptyMetadata(), duration: 180, cover: null, foreignTags: [] })
        })
      })
    })

    await act(async () => {
      fireChanged({ changed: paths, gone: [] })
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(peak).toBe(6)

    for (let round = 0; round < 5; round++) {
      await act(async () => {
        for (const r of pending.splice(0)) r()
        await new Promise((r) => setTimeout(r, 0))
      })
    }
    expect(peak).toBe(6)
    expect(readMeta).toHaveBeenCalledTimes(40)
  })
})

describe('useTrackLibrary removed tracks vs watcher', () => {
  // Removing a track with the X takes it out of the crate but not off the disk, so the
  // watcher's next report (a folder change, or the 60s safety poll) still lists its file.
  // Diffing that against the crate alone would flag the just-removed file as "new" and pop
  // the load prompt for tracks the user deliberately took out.
  it('does not offer tracks the user removed as new when the watcher fires', async () => {
    const { result, fire } = setupWithTracks()
    await act(() => result.current.addPaths(['/m/a.wav', '/m/b.wav']))
    const a = result.current.tracks.find((t) => t.inputPath === '/m/a.wav')
    if (!a) throw new Error('track not loaded')

    act(() => result.current.removeTracks([a.id]))
    act(() => fire('/m', ['/m/a.wav', '/m/b.wav']))

    expect(result.current.pendingNew).toEqual([])
  })

  it('still offers genuinely new files after a removal', async () => {
    const { result, fire } = setupWithTracks()
    await act(() => result.current.addPaths(['/m/a.wav', '/m/b.wav']))
    const a = result.current.tracks.find((t) => t.inputPath === '/m/a.wav')
    if (!a) throw new Error('track not loaded')

    act(() => result.current.removeTracks([a.id]))
    act(() => fire('/m', ['/m/a.wav', '/m/b.wav', '/m/c.wav']))

    expect(result.current.pendingNew).toEqual([{ root: '/m', paths: ['/m/c.wav'] }])
  })

  // The selection names rows, and a playlist can show a track twice: a track that leaves
  // takes all of its rows out of the selection, whichever copy was the one picked.
  it('drops a removed track from the selection when its second copy was the row selected', async () => {
    setApi({
      readMeta: vi
        .fn()
        .mockResolvedValue({ tags: { title: '', artist: '' }, duration: 180, cover: null }),
    })
    const setSelection = vi.fn()
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection,
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    await act(() => result.current.addPaths(['/m/a.wav', '/m/b.wav']))
    const [a, b] = result.current.tracks
    setSelection.mockClear()

    act(() => result.current.removeTracks([a.id]))

    const update = setSelection.mock.calls[0][0]
    expect(update({ ids: [b.id, `${a.id}~1`], anchor: `${a.id}~1` })).toEqual({
      ids: [b.id],
      anchor: null,
    })
  })

  // Start over swaps the track for one with a new id. The selection names rows, so a row
  // picked on the second copy has to be renamed too, or it names nothing and the editor closes.
  it('keeps the row selected when the track started over was picked on its second copy', async () => {
    setApi()
    const setSelection = vi.fn()
    const onForget = vi.fn()
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection,
        onForget,
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    await act(() => result.current.addPaths(['/m/a.wav', '/m/b.wav']))
    const [a, b] = result.current.tracks
    setSelection.mockClear()

    act(() => result.current.startOverTrack(a))

    const fresh = result.current.tracks[0].id
    expect(fresh).not.toBe(a.id)
    expect(onForget).toHaveBeenCalledExactlyOnceWith(a.id, fresh)
    const update = setSelection.mock.calls[0][0]
    expect(update({ ids: [b.id, `${a.id}~1`], anchor: `${a.id}~1` })).toEqual({
      ids: [b.id, `${fresh}~1`],
      anchor: `${fresh}~1`,
    })
    expect(update({ ids: [a.id, `${a.id}~1`], anchor: a.id })).toEqual({
      ids: [fresh, `${fresh}~1`],
      anchor: fresh,
    })
  })

  // Undo puts back the very rows that left, same id and same state: a conversion, a library
  // identity or a match is not something the file on disk can give back.
  it('puts the removed rows back as they were when restored', async () => {
    const { result } = setupWithTracks()
    await act(() => result.current.addPaths(['/m/a.wav', '/m/b.wav']))
    const a = result.current.tracks.find((t) => t.inputPath === '/m/a.wav')
    if (!a) throw new Error('track not loaded')
    act(() => result.current.updateTrack(a.id, { status: 'done', outputPath: '/out/a.aiff' }))
    const removed = result.current.tracksRef.current.filter((t) => t.id === a.id)

    act(() => result.current.removeTracks([a.id]))
    act(() => result.current.restoreTracks(removed))

    expect(result.current.tracks.find((t) => t.inputPath === '/m/a.wav')).toBe(removed[0])
    expect(result.current.tracks).toHaveLength(2)
  })

  // A job still running when its row left keeps writing to that row's id. Held for Undo,
  // the row takes those writes, so it comes back as the job left it and not frozen mid-run.
  it('restores a held row with the writes it got while it was out of the list', async () => {
    const { result } = setupWithTracks()
    await act(() => result.current.addPaths(['/m/a.wav']))
    const removed = [...result.current.tracksRef.current]
    const id = removed[0].id

    act(() => result.current.holdTracks(removed))
    act(() => result.current.removeTracks([id]))
    act(() => result.current.updateTrack(id, { status: 'done', outputPath: '/out/a.aiff' }))
    act(() => result.current.restoreTracks(removed))

    expect(result.current.tracks).toEqual([
      expect.objectContaining({ id, status: 'done', outputPath: '/out/a.aiff' }),
    ])
  })

  // A path that came back into the list some other way while the Undo was on offer already
  // has its row; restoring a second one would show the file twice.
  it('does not restore a row whose path is in the list again', async () => {
    const { result } = setupWithTracks()
    await act(() => result.current.addPaths(['/m/a.wav']))
    const removed = [...result.current.tracksRef.current]

    act(() => result.current.removeTracks([removed[0].id]))
    await act(() => result.current.addPaths(['/m/a.wav']))
    act(() => result.current.restoreTracks(removed))

    expect(result.current.tracks).toHaveLength(1)
  })
})

describe('useTrackLibrary own outputs vs watcher', () => {
  // Converting into (or inside) the watched folder makes the app's own output appear in
  // the watcher's next report. Diffing against inputPath alone offered Surco's own
  // conversions back as "new tracks" — accepting imported duplicate rows, and a later
  // Convert all re-converted already-converted files.
  it('does not offer the app’s own conversion outputs as new tracks', async () => {
    const { result, fire } = setupWithTracks()
    await act(() => result.current.addPaths(['/m/a.wav', '/m/b.wav']))
    const a = result.current.tracks.find((t) => t.inputPath === '/m/a.wav')
    if (!a) throw new Error('track not loaded')

    act(() => result.current.updateTrack(a.id, { outputPath: '/m/a.aiff', status: 'done' }))
    act(() => fire('/m', ['/m/a.wav', '/m/b.wav', '/m/a.aiff']))

    expect(result.current.pendingNew).toEqual([])
  })
})

describe('useTrackLibrary removed conversions vs watcher', () => {
  // A converted track taken off the list leaves its conversion in the folder. With the
  // list cleared after a batch that is every finished track at once, and the watcher then
  // offered Surco's own files back as new ones.
  it('does not offer the conversion of a removed track as a new one', async () => {
    const { result, fire } = setupWithTracks()
    await act(() => result.current.addPaths(['/m/a.wav', '/m/b.wav']))
    const a = result.current.tracks.find((t) => t.inputPath === '/m/a.wav')
    if (!a) throw new Error('track not loaded')

    act(() => result.current.updateTrack(a.id, { outputPath: '/m/a.aiff', status: 'done' }))
    act(() => result.current.removeTracks([a.id]))
    act(() => fire('/m', ['/m/a.wav', '/m/b.wav', '/m/a.aiff']))

    expect(result.current.pendingNew).toEqual([])
  })
})

describe('useTrackLibrary updateTrack with nothing to change', () => {
  it('keeps the same tracks array so every measured track does not re-run the whole-library chain', async () => {
    const { result } = setupWithTracks()
    await act(() => result.current.addPaths(['/m/a.wav', '/m/b.wav']))
    const a = result.current.tracks.find((t) => t.inputPath === '/m/a.wav')
    if (!a) throw new Error('track not loaded')
    const before = result.current.tracks

    act(() => result.current.updateTrack(a.id, { analyzeFailed: undefined }))
    act(() => result.current.updateTrack(a.id, { inputPath: a.inputPath }))

    expect(result.current.tracks).toBe(before)
  })

  it('still publishes a patch that changes the track', async () => {
    const { result } = setupWithTracks()
    await act(() => result.current.addPaths(['/m/a.wav']))
    const a = result.current.tracks[0]
    if (!a) throw new Error('track not loaded')

    act(() => result.current.updateTrack(a.id, { analyzeFailed: true }))

    expect(result.current.tracks[0]?.analyzeFailed).toBe(true)
  })
})

describe('useTrackLibrary new-tracks prompt lifetime', () => {
  // Taking the offer hands the files to whoever adds them to the list: App brings Tracks
  // forward and drops a search or filter that would hide them, as for a drop. Handed once:
  // from inside a state updater it ran twice under StrictMode, and during a render.
  it('hands the offered files to the adder it is given and retires the offer', async () => {
    const { result, fire } = setupWithTracks(true)
    await act(() => result.current.addPaths(['/m/a.wav']))
    act(() => fire('/m', ['/m/a.wav', '/m/b.wav']))
    const add = vi.fn()

    act(() => result.current.loadPending(add))

    expect(add).toHaveBeenCalledTimes(1)
    expect(add).toHaveBeenCalledWith(['/m/b.wav'])
  })

  // The watcher can report a file in the same moment the offer is taken. Read off the last
  // drawn offer, that file was neither added nor offered again.
  it('hands over a file the watcher reported just before the offer was taken', async () => {
    const { result, fire } = setupWithTracks()
    await act(() => result.current.addPaths(['/m/a.wav']))
    act(() => fire('/m', ['/m/a.wav', '/m/b.wav']))
    const add = vi.fn()

    act(() => {
      fire('/m', ['/m/a.wav', '/m/b.wav', '/m/c.wav'])
      result.current.loadPending(add)
    })

    expect(add).toHaveBeenCalledWith(['/m/b.wav', '/m/c.wav'])
    expect(result.current.pendingNew).toEqual([])
  })

  // The watcher's safety poll re-reports the folder every minute whether or not anything
  // changed. Without remembering the declined offer, a dismissed prompt would resurrect on
  // the next poll (same unloaded files, still "new") — an endless popup for files the user
  // already said no to. A genuinely new file must still prompt, counting only itself.
  it('does not re-offer files the user dismissed', async () => {
    const { result, fire } = setupWithTracks()
    await act(() => result.current.addPaths(['/m/a.wav']))

    act(() => fire('/m', ['/m/a.wav', '/m/b.wav']))
    expect(result.current.pendingNew).toEqual([{ root: '/m', paths: ['/m/b.wav'] }])
    act(() => result.current.dismissPending())
    act(() => fire('/m', ['/m/a.wav', '/m/b.wav']))
    expect(result.current.pendingNew).toEqual([])

    act(() => fire('/m', ['/m/a.wav', '/m/b.wav', '/m/c.wav']))
    expect(result.current.pendingNew).toEqual([{ root: '/m', paths: ['/m/c.wav'] }])
  })

  // The poll reports every minute: rebuilt each time, the offer would draw the bar and be read
  // aloud again for nothing.
  it('keeps the offer identical when a poll reports nothing new', async () => {
    const { result, fire } = setupWithTracks()
    await act(() => result.current.addPaths(['/m/a.wav']))

    act(() => fire('/m', ['/m/a.wav', '/m/b.wav']))
    const first = result.current.pendingNew
    act(() => fire('/m', ['/m/a.wav', '/m/b.wav']))

    expect(result.current.pendingNew).toBe(first)
  })

  const B = { root: '/m', paths: ['/m/b.wav'] }
  const offered = async () => {
    const hook = setupWithTracks()
    await act(() => hook.result.current.addPaths(['/m/a.wav']))
    act(() => hook.fire('/m', ['/m/a.wav', '/m/b.wav']))
    expect(hook.result.current.pendingNew).toEqual([B])
    return hook
  }

  // One folder growing took the place of the offer of another, whose tracks were never
  // mentioned again.
  it('keeps the offer of a folder when another grows, and loads or declines them together', async () => {
    const { result, fire } = await offered()
    act(() => fire('/n', ['/n/x.wav', '/n/y.wav']))
    expect(result.current.pendingNew).toEqual([B, { root: '/n', paths: ['/n/x.wav', '/n/y.wav'] }])
    act(() => result.current.dismissPending())
    act(() => fire('/n', ['/n/x.wav', '/n/y.wav']))
    expect(result.current.pendingNew).toEqual([])
  })

  it('offers once a track that two watched folders report, one inside the other', async () => {
    const { result, fire } = await offered()
    act(() => fire('/m/new', ['/m/b.wav']))
    expect(result.current.pendingNew).toEqual([B])
  })

  // It counted files no longer there, and Load brought fewer than it said.
  it('counts a track renamed or deleted meanwhile no more', async () => {
    const { result, fire } = await offered()
    act(() => fire('/m', ['/m/a.wav', '/m/c.wav']))
    expect(result.current.pendingNew).toEqual([{ root: '/m', paths: ['/m/c.wav'] }])
  })

  it('takes out of the offer the tracks that come in by hand', async () => {
    const { result, fire } = await offered()
    act(() => fire('/m', ['/m/a.wav', '/m/b.wav', '/m/c.wav']))
    await act(() => result.current.addPaths(['/m/b.wav']))
    expect(result.current.pendingNew).toEqual([{ root: '/m', paths: ['/m/c.wav'] }])
  })

  // A drive that disconnects reads as an empty folder for a while.
  it('keeps the offer when its folder reads empty', async () => {
    const { result, fire } = await offered()
    act(() => fire('/m', []))
    expect(result.current.pendingNew).toEqual([B])
  })

  it('has nothing to offer once the last track of the list is taken out', async () => {
    const { result } = await offered()
    act(() => result.current.removeTracks(result.current.tracks.map((t) => t.id)))
    expect(result.current.pendingNew).toEqual([])
  })
})

describe('useTrackLibrary import batching', () => {
  // Every file that lands its metadata read used to fire its own setTracks(prev.map(...)).
  // React coalesces the resulting renders into one, but it still RUNS each updater to fold
  // the state: N reads each mapping the N-row array is N² element visits (plus N discarded
  // intermediate arrays) of pure JS — the copy churn that froze a big drop while it loaded.
  // Coalescing the read patches into a single map keeps that work linear in the file count.
  // The final rows must match the per-file path exactly: same metadata, duration, and
  // cleared loading flag.
  it('applies simultaneous metadata reads with linear, not quadratic, array work', async () => {
    const N = 40
    const paths = Array.from({ length: N }, (_, i) => `/m/track-${i}.wav`)
    let resolveAll: (() => void) | null = null
    const gate = new Promise<void>((r) => {
      resolveAll = r
    })
    setApi({
      readMeta: vi.fn(async (path: string) => {
        await gate
        const n = path.match(/track-(\d+)/)?.[1] ?? ''
        return { tags: { title: `Title ${n}`, artist: `Artist ${n}` }, duration: 200, cover: null }
      }),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )

    // The synchronous part of addPaths (placeholder rows, progress start) settles first.
    await act(async () => {
      void result.current.addPaths(paths)
      await Promise.resolve()
    })

    // Count element visits over arrays of the crate's size while the reads flush. Per-file
    // setTracks(prev.map) over the N-row array visits ~N² elements; a batched flush visits ~N.
    const realMap = Array.prototype.map
    let bigMapVisits = 0
    // eslint-disable-next-line no-extend-native
    Array.prototype.map = function mapSpy<T, U>(
      this: T[],
      callback: (value: T, index: number, array: T[]) => U,
      thisArg?: unknown,
    ): U[] {
      if (this.length >= N) bigMapVisits += this.length
      return realMap.call(this, callback, thisArg) as U[]
    }
    try {
      await act(async () => {
        resolveAll?.()
        await new Promise((r) => setTimeout(r, 50))
      })
    } finally {
      Array.prototype.map = realMap
    }

    // All rows carry their read metadata and are no longer loading.
    expect(result.current.tracks).toHaveLength(N)
    for (const t of result.current.tracks) {
      const n = t.inputPath.match(/track-(\d+)/)?.[1] ?? ''
      expect(t.meta.title).toBe(`Title ${n}`)
      expect(t.meta.artist).toBe(`Artist ${n}`)
      expect(t.duration).toBe(200)
      expect(t.loadingMeta).toBe(false)
    }
    // Sub-quadratic: the reads that resolve in the same microtask checkpoint coalesce, so a
    // batch rewrites the array a handful of times (~N each), never the full N² (=1600) the
    // per-file path cost. A generous ceiling still fails hard on the O(n²) regression while
    // leaving headroom for however the concurrency workers interleave their resolutions.
    expect(bigMapVisits).toBeLessThan(N * 10)
  })
})

// Every read asked whether its row was still in the crate by walking the crate: 8,000 reads
// over 8,000 rows is 64 million visits, a second and a half of a first read spent asking.
describe('useTrackLibrary finding a read row', () => {
  it('finds each row without walking the crate once per read', async () => {
    const N = 60
    setApi({
      readMeta: vi.fn().mockResolvedValue({
        tags: emptyMetadata(),
        duration: 1,
        cover: null,
        foreignTags: [],
      }),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    const realSome = Array.prototype.some
    let bigSomeVisits = 0
    Array.prototype.some = function someSpy<T>(
      this: T[],
      callback: (value: T, index: number, array: T[]) => unknown,
      thisArg?: unknown,
    ): boolean {
      if (this.length < N) return realSome.call(this, callback, thisArg)
      return realSome.call(
        this,
        (v: T, i: number, a: T[]) => {
          bigSomeVisits++
          return callback.call(thisArg, v, i, a)
        },
        thisArg,
      )
    }
    try {
      await act(async () => {
        await result.current.addPaths(Array.from({ length: N }, (_, i) => `/m/${i}.wav`))
        await new Promise((r) => setTimeout(r, 50))
      })
    } finally {
      Array.prototype.some = realSome
    }

    expect(result.current.tracks.every((t) => !t.loadingMeta)).toBe(true)
    expect(bigSomeVisits).toBeLessThan(N * 10)
  })
})

describe('useTrackLibrary read coalescing across IPC replies', () => {
  // Each IPC reply lands in its own task, so a microtask flush wrote the crate (and
  // re-rendered the whole App) once per file while a big import loaded. Replies arriving
  // close together must share one write.
  it('renders once for reads that land in separate tasks moments apart', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    const pending: (() => void)[] = []
    setApi({
      readMeta: vi.fn<Api['readMeta']>(
        () =>
          new Promise((resolve) => {
            pending.push(() =>
              resolve({ tags: emptyMetadata(), duration: 180, cover: null, foreignTags: [] }),
            )
          }),
      ),
    })
    let renders = 0
    const { result } = renderHook(() => {
      renders++
      return useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      })
    })
    await act(async () => {
      void result.current.addPaths(Array.from({ length: 6 }, (_, i) => `/m/${i}.wav`))
      await vi.advanceTimersByTimeAsync(0)
    })
    const tracksBefore = renders

    // Outside act on purpose: act holds every update until its scope ends, which would
    // fold the renders together whatever the hook does. Real IPC replies get no such help.
    for (const release of pending.splice(0)) {
      release()
      await vi.advanceTimersByTimeAsync(0)
    }
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100)
    })

    expect(result.current.tracks.every((t) => !t.loadingMeta)).toBe(true)
    expect(renders - tracksBefore).toBeLessThanOrEqual(2)
  })
})

// A first read of a big collection is bound by the renders, not the disk: every write of
// the crate re-renders the whole App and recounts the library, and at one write every 50 ms
// 8,000 new files read in over 110 s. While an import reads, the writes are spread out.
describe('useTrackLibrary writes while an import reads', () => {
  it('writes the crate about once a second while reads keep landing', async () => {
    const pending: (() => void)[] = []
    setApi({
      readMeta: vi.fn<Api['readMeta']>(
        () =>
          new Promise((resolve) => {
            pending.push(() =>
              resolve({ tags: emptyMetadata(), duration: 180, cover: null, foreignTags: [] }),
            )
          }),
      ),
    })
    let renders = 0
    const { result } = renderHook(() => {
      renders++
      return useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      })
    })
    await act(async () => {
      void result.current.addPaths(Array.from({ length: 40 }, (_, i) => `/m/${i}.wav`))
      await new Promise((r) => setTimeout(r, 0))
    })
    const before = renders

    for (let i = 0; i < 8; i++) {
      for (const release of pending.splice(0, 2)) release()
      await new Promise((r) => setTimeout(r, 80))
    }

    expect(renders - before).toBeLessThanOrEqual(2)
  })
})

describe('useTrackLibrary cache hydration', () => {
  // The batch hydration's whole point: addPaths must hand the freshly added paths to
  // onPathsAdded once the drop is deduped, so the caller can seed the disk-cached
  // verdicts in one round trip instead of waiting for each track's own lazy probe.
  it('reports the freshly added paths once, excluding duplicates already in the crate', async () => {
    const onPathsAdded = vi.fn()
    setApi({
      readMeta: vi
        .fn()
        .mockResolvedValue({ tags: { title: '', artist: '' }, duration: 180, cover: null }),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
        onPathsAdded,
      }),
    )

    await act(() => result.current.addPaths(['/m/a.wav', '/m/b.wav']))
    expect(onPathsAdded).toHaveBeenCalledExactlyOnceWith(['/m/a.wav', '/m/b.wav'])

    onPathsAdded.mockClear()
    await act(() => result.current.addPaths(['/m/a.wav', '/m/c.wav']))
    expect(onPathsAdded).toHaveBeenCalledExactlyOnceWith(['/m/c.wav'])
  })
})

describe('useTrackLibrary untrimmed review fields', () => {
  function readWith(meta: Record<string, unknown>) {
    setApi({ readMeta: vi.fn().mockResolvedValue(meta) })
    return renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    ).result
  }

  // The list review reads the row, not the file: the stray space the read trimmed has to
  // reach the row, tied to the disk state it describes.
  it('keeps the untrimmed spelling the read returns, tied to the row disk snapshot', async () => {
    const result = readWith({
      tags: { title: 'Shore', artist: 'Marea', album: 'Tides' },
      duration: 20,
      cover: null,
      foreignTags: [],
      reviewRaw: { album: 'Tides ' },
    })
    await act(() => result.current.addPaths(['/m/09 Shore.wav']))
    const row = result.current.tracks[0]
    expect(row.reviewRaw).toEqual({ signature: row.diskSignature, fields: { album: 'Tides ' } })
  })

  // A title the row took from the file name is not the file's spelling of anything.
  it('drops an untrimmed value the row did not take from the file', async () => {
    const result = readWith({
      tags: { title: '', artist: '' },
      duration: 20,
      cover: null,
      foreignTags: [],
      reviewRaw: { title: ' ' },
    })
    await act(() => result.current.addPaths(['/m/Marea - Shore.wav']))
    expect(result.current.tracks[0].reviewRaw).toBeUndefined()
  })

  // The row shows a title and artist taken from the file name, but the file holds neither:
  // the review must still see them as missing to write them.
  it('notes the fields the row took from somewhere other than the file', async () => {
    const result = readWith({
      tags: { title: '', artist: '', genre: 'House' },
      duration: 20,
      cover: null,
      foreignTags: [],
    })
    await act(() => result.current.addPaths(['/m/Marea - Shore.wav']))
    const row = result.current.tracks[0]
    expect(row.notInFile).toEqual({ signature: row.diskSignature, fields: ['title', 'artist'] })
  })

  it('notes nothing when the file holds every value the row shows', async () => {
    const result = readWith({
      tags: { title: 'Shore', artist: 'Marea' },
      duration: 20,
      cover: null,
      foreignTags: [],
    })
    await act(() => result.current.addPaths(['/m/Marea - Shore.wav']))
    expect(result.current.tracks[0].notInFile).toBeUndefined()
  })
})

describe('useTrackLibrary file release date', () => {
  // The Year box shows the read under the setting of the moment; the row keeps the file's
  // whole date so it can follow the setting when the user changes it later.
  it('keeps the whole date the read returns on the track', async () => {
    setApi({
      readMeta: vi.fn().mockResolvedValue({
        tags: { title: '', artist: '', year: '2020' },
        duration: 180,
        cover: null,
        foreignTags: [],
        fileDate: '2020-12-01',
      }),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    await act(() => result.current.addPaths(['/m/a.wav']))

    expect(result.current.tracks[0]?.fileDate).toBe('2020-12-01')
  })
})

describe('useTrackLibrary foreign tags', () => {
  // The inspector shows the third-party tags a file carries (SERATO_MARKERS_V2,
  // MUSICBRAINZ_*…) so the user can review and delete them. The read already returns
  // them (Task 2); this asserts they land on the track row instead of being dropped.
  it('keeps the foreign tags the read returns on the track', async () => {
    const foreign = [{ name: 'SERATO_MARKERS_V2', value: 'x' }]
    setApi({
      readMeta: vi.fn().mockResolvedValue({
        tags: { title: '', artist: '' },
        duration: 180,
        cover: null,
        foreignTags: foreign,
      }),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    await act(() => result.current.addPaths(['/m/a.wav']))

    expect(result.current.tracks[0]?.foreignTags).toEqual(foreign)
  })

  // Bulk "clear everything" flags every selected track's own foreign tags as removed,
  // not a shared list: patchTracks applies one flat patch to every id, which would
  // either drop one track's foreign tags or wrongly stamp another's onto it.
  it('clearExtrasTracks marks each track with its own foreignRemoved', async () => {
    setApi({
      readMeta: vi
        .fn()
        .mockResolvedValueOnce({
          tags: { title: '', artist: '' },
          duration: 180,
          cover: null,
          foreignTags: [{ name: 'SERATO_MARKERS_V2', value: 'x' }],
        })
        .mockResolvedValueOnce({
          tags: { title: '', artist: '' },
          duration: 180,
          cover: null,
          foreignTags: [{ name: 'TRAKTOR4', value: 'y' }],
        }),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    await act(() => result.current.addPaths(['/m/a.wav', '/m/b.wav']))
    const [a, b] = result.current.tracks
    act(() => result.current.clearExtrasTracks([a.id, b.id]))

    const [ra, rb] = result.current.tracks
    expect(ra.foreignRemoved).toEqual(['SERATO_MARKERS_V2'])
    expect(ra.coverRemoved).toBe(true)
    expect(ra.metaCleared).toBe(true)
    expect(rb.foreignRemoved).toEqual(['TRAKTOR4'])
  })

  // Clearing a selection hands it back to the sweep like the single-track clear does: the
  // guard a hand edit left would otherwise keep the retyped tracks unmatched for good.
  it('clearExtrasTracks lifts the hand-edit guard', async () => {
    setApi({
      readMeta: vi.fn().mockResolvedValue({
        tags: { title: '', artist: '' },
        duration: 180,
        cover: null,
        foreignTags: [],
      }),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    await act(() => result.current.addPaths(['/m/a.wav']))
    const id = result.current.tracks[0].id
    act(() => result.current.patchTracks([id], { handEdited: true }))

    act(() => result.current.clearExtrasTracks([id]))

    expect(result.current.tracks[0].handEdited).toBeUndefined()
  })

  // The multi-select sibling of the single-track clear: staging the removal has to take
  // the artwork off the editor as well, or a multi clear leaves every selected track
  // still showing the cover it just promised to strip.
  it('clearExtrasTracks takes the cover off the preview too', async () => {
    setApi({
      readMeta: vi.fn().mockResolvedValue({
        tags: { title: '', artist: '' },
        duration: 180,
        cover: { thumbUrl: 'data:image/jpeg;base64,ART', width: 500, height: 500 },
        foreignTags: [],
      }),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    await act(() => result.current.addPaths(['/m/a.wav']))
    const id = result.current.tracks[0].id
    expect(result.current.tracks[0].coverUrl).toBe('data:image/jpeg;base64,ART')

    act(() => result.current.clearExtrasTracks([id]))

    expect(result.current.tracks[0].coverUrl).toBeUndefined()
    expect(result.current.tracks[0].coverRemoved).toBe(true)
  })

  // Reported 14/09: reopening the session showed the placeholder again for tracks whose
  // cover came from Apple Music. The path is saved and main mints a fresh preview from it,
  // but the restore only ever wrote coverUrl — and the row paints from embeddedCover, so
  // the editor had the art while the crate did not. Same bug the import had, in the
  // sibling function that was not touched.
  it('restores a session cover onto the row, not just the editor', async () => {
    setApi({
      readMeta: vi.fn().mockResolvedValue({
        tags: { title: '', artist: '' },
        duration: 180,
        cover: null,
        foreignTags: [],
      }),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    await act(() =>
      result.current.addPaths(['/m/a.wav'], {
        '/m/a.wav': {
          meta: { title: 'Restored' } as never,
          coverUrl: 'data:image/jpeg;base64,RESTORED',
          coverPath: '/art/PID1.jpg',
        },
      }),
    )

    expect(result.current.tracks[0]?.embeddedCover).toBe('data:image/jpeg;base64,RESTORED')
  })

  // Reported 24/11: a FLAC with no art, matched on Discogs, reopened and then added to Music
  // arrived with no cover. The restored Discogs URL had been taken for the file's own art,
  // so the job asked the FLAC for a picture it never had instead of downloading the image.
  it('sends a restored Discogs cover to the conversion as the URL, not as the file\u2019s own art', async () => {
    setApi({
      readMeta: vi.fn().mockResolvedValue({
        tags: { title: '', artist: '' },
        duration: 180,
        cover: null,
        foreignTags: [],
      }),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    await act(() =>
      result.current.addPaths(['/m/a.flac'], {
        '/m/a.flac': {
          meta: { title: 'Restored' } as never,
          coverUrl: 'https://i.discogs.com/primary.jpeg',
        },
      }),
    )

    const track = result.current.tracks[0]
    expect(track?.coverUrl).toBe('https://i.discogs.com/primary.jpeg')
    expect(coverSourceOf(track)).toEqual({
      coverUrl: 'https://i.discogs.com/primary.jpeg',
      coverPath: undefined,
    })
  })

  // A file that carries its own art must keep showing that, not a cover restored from a
  // session: the row is a view of the file on disk.
  it('keeps the file\u2019s own art over a restored session cover', async () => {
    setApi({
      readMeta: vi.fn().mockResolvedValue({
        tags: { title: '', artist: '' },
        duration: 180,
        cover: { thumbUrl: 'data:image/jpeg;base64,FROMFILE', width: 500, height: 500 },
        foreignTags: [],
      }),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    await act(() =>
      result.current.addPaths(['/m/a.wav'], {
        '/m/a.wav': {
          meta: { title: 'Restored' } as never,
          coverUrl: 'data:image/jpeg;base64,RESTORED',
          coverPath: '/art/PID1.jpg',
        },
      }),
    )

    expect(result.current.tracks[0]?.embeddedCover).toBe('data:image/jpeg;base64,FROMFILE')
  })

  // Measured 14/09 in the app: a reopened session restored only ONE of four saved tracks.
  // The walk streams its paths first (onExpandedBatch), so by the time the awaited call
  // arrives carrying the saved edits those rows already exist and are no longer "fresh" —
  // the edits were dropped for every one of them. The import path already had to solve
  // this with a per-path ref; the restore was still passing them as an argument.
  it('restores edits onto rows the streaming walk already created', async () => {
    setApi({
      readMeta: vi.fn().mockResolvedValue({
        tags: { title: '', artist: '' },
        duration: 180,
        cover: null,
        foreignTags: [],
      }),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    // Exactly the real reopen: seed first, then let the walk stream the paths in before
    // the awaited call arrives.
    act(() =>
      result.current.seedRestoredEdits({
        '/m/a.wav': { meta: { title: 'Restored' } as never, musicPersistentId: 'PID1' },
      }),
    )
    await act(() => result.current.addPaths(['/m/a.wav'], undefined, true))
    await act(() =>
      result.current.addPaths(['/m/a.wav'], {
        '/m/a.wav': { meta: { title: 'Restored' } as never, musicPersistentId: 'PID1' },
      }),
    )

    expect(result.current.tracks).toHaveLength(1)
    expect(result.current.tracks[0]?.musicPersistentId).toBe('PID1')
  })

  // Reported 14/09 with two screenshots: importing showed "Update + Apple Music", but
  // after a reopen the same track said "Convert to AIFF + Apple Music" — an ADD, which
  // would leave a second copy of the song in the library. The row had lost the persistent
  // ID that says which copy it belongs to.
  it('restores the per-track loudness and click repair', async () => {
    setApi({
      readMeta: vi.fn().mockResolvedValue({
        tags: { title: '', artist: '' },
        duration: 180,
        cover: null,
        foreignTags: [],
      }),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    const normalize = { mode: 'loudness' as const, targetLufs: -9, truePeakDb: -1, peakDb: -0.3 }
    await act(() =>
      result.current.addPaths(['/m/a.wav'], {
        '/m/a.wav': {
          meta: { title: 'Restored' } as never,
          normalize,
          declick: { mode: 'strong', noise: 'off' },
        },
      }),
    )

    expect(result.current.tracks[0]?.normalize).toEqual(normalize)
    expect(result.current.tracks[0]?.declick).toEqual({
      mode: 'strong',
      noise: 'off',
    })
  })

  // A reopened session's files are mostly already read, so their edits land on a read
  // taken from disk in the opening batch, not on a fresh one: they must come back the same.
  it('restores the edits of a file whose read was already on disk', async () => {
    const readMeta = vi.fn()
    setApi({
      readMeta,
      readMetaCached: vi.fn().mockResolvedValue({
        '/m/a.wav': {
          tags: { title: 'On disk', artist: '' },
          duration: 180,
          cover: null,
          foreignTags: [],
          partial: false,
        },
      }),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    await act(() =>
      result.current.addPaths(['/m/a.wav'], {
        '/m/a.wav': {
          meta: { title: 'Restored' } as never,
          declick: { mode: 'strong', noise: 'off' },
        },
      }),
    )

    expect(readMeta).not.toHaveBeenCalled()
    expect(result.current.tracks[0]?.meta.title).toBe('Restored')
    expect(result.current.tracks[0]?.declick).toEqual({ mode: 'strong', noise: 'off' })
  })

  it('restores the wanted rekordbox playlists with the membership they were edited against', async () => {
    setApi({
      readMeta: vi.fn().mockResolvedValue({
        tags: { title: '', artist: '' },
        duration: 180,
        cover: null,
        foreignTags: [],
      }),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    const saved: SessionEdit & LegacyOrigin = {
      meta: { title: 'Restored' } as never,
      rekordboxPlaylists: [{ name: 'Fijas' }],
      rekordboxPlaylistsBase: ['3000'],
      traktorPlaylists: [{ id: 'fri', name: 'Friday' }],
      traktorPlaylistsBase: ['old'],
      enginePlaylists: [],
      enginePlaylistsBase: ['7'],
    }
    await act(() => result.current.addPaths(['/m/a.wav'], { '/m/a.wav': saved }))

    expect(result.current.tracks[0]?.playlists?.rekordbox?.targets).toEqual([{ name: 'Fijas' }])
    expect(result.current.tracks[0]?.playlists?.rekordbox?.base).toEqual(['3000'])
    expect(result.current.tracks[0]).toMatchObject({
      playlists: {
        traktor: { targets: [{ id: 'fri', name: 'Friday' }], base: ['old'] },
        engine: { targets: [], base: ['7'] },
      },
    })
  })

  it('restores what the applied release wrote', async () => {
    setApi({
      readMeta: vi.fn().mockResolvedValue({
        tags: { title: '', artist: '' },
        duration: 180,
        cover: null,
        foreignTags: [],
      }),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    const appliedRelease = { before: { publisher: '' }, wrote: { publisher: 'Wrong Records' } }
    await act(() =>
      result.current.addPaths(['/m/a.wav'], {
        '/m/a.wav': { meta: { title: 'Restored' } as never, appliedRelease },
      }),
    )

    expect(result.current.tracks[0]?.appliedRelease).toEqual(appliedRelease)
  })

  // The sweep skips a hand-edited row only while it knows: a reopened session that forgot
  // the mark would let the release overwrite what the DJ typed before quitting.
  it('restores the mark of a track edited by hand', async () => {
    setApi({
      readMeta: vi.fn().mockResolvedValue({
        tags: { title: '', artist: '' },
        duration: 180,
        cover: null,
        foreignTags: [],
      }),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    await act(() =>
      result.current.addPaths(['/m/a.wav'], {
        '/m/a.wav': { meta: { title: 'Typed' } as never, handEdited: true },
      }),
    )

    expect(result.current.tracks[0]?.handEdited).toBe(true)
  })

  // A reopened track must not be filled again from its library copy nor have a cover the DJ
  // chose replaced by the copy's: the fill already ran once before the relaunch.
  it('restores what the library copy already lent and a cover picked by hand', async () => {
    setApi({
      readMeta: vi.fn().mockResolvedValue({
        tags: { title: '', artist: '' },
        duration: 180,
        cover: null,
        foreignTags: [],
      }),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    await act(() =>
      result.current.addPaths(['/m/a.wav'], {
        '/m/a.wav': {
          meta: { title: 'Typed' } as never,
          copyFilled: true,
          copyPlaylistsFilled: ['rekordbox'],
          coverPicked: true,
        },
      }),
    )

    expect(result.current.tracks[0]).toMatchObject({
      copyFilled: true,
      copyPlaylistsFilled: ['rekordbox'],
      coverPicked: true,
    })
  })

  it('restores that a track came from rekordbox, Engine DJ or Traktor, so converting it keeps its file name', async () => {
    setApi({
      readMeta: vi.fn().mockResolvedValue({
        tags: { title: '', artist: '' },
        duration: 180,
        cover: null,
        foreignTags: [],
      }),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    const saved: SessionEdit & LegacyOrigin = {
      meta: { title: 'Restored' } as never,
      fromRekordbox: true,
      fromEngine: true,
      fromTraktor: true,
    }
    await act(() => result.current.addPaths(['/m/a.wav'], { '/m/a.wav': saved }))

    expect(isFrom(result.current.tracks[0] ?? {}, 'rekordbox')).toBe(true)
    expect(isFrom(result.current.tracks[0] ?? {}, 'engine')).toBe(true)
    expect(isFrom(result.current.tracks[0] ?? {}, 'traktor')).toBe(true)
  })

  it('restores which library copy a track belongs to', async () => {
    setApi({
      readMeta: vi.fn().mockResolvedValue({
        tags: { title: '', artist: '' },
        duration: 180,
        cover: null,
        foreignTags: [],
      }),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    await act(() =>
      result.current.addPaths(['/m/a.wav'], {
        '/m/a.wav': {
          meta: { title: 'Restored' } as never,
          musicPersistentId: 'PID1',
          fromAppleMusic: true,
        },
      }),
    )

    expect(result.current.tracks[0]?.musicPersistentId).toBe('PID1')
    // Not cosmetic: this is what keeps the conversion on the source's own format.
    expect(result.current.tracks[0]?.fromAppleMusic).toBe(true)
  })

  // A per-tag delete staged before a crash/reopen must come back on the restored row,
  // exactly like metaCleared — otherwise the reopened session silently forgets which
  // foreign tags the user had already marked for removal.
  it('restores foreignRemoved from a saved session edit', async () => {
    setApi({
      readMeta: vi.fn().mockResolvedValue({
        tags: { title: '', artist: '' },
        duration: 180,
        cover: null,
        foreignTags: [{ name: 'SERATO_MARKERS_V2', value: 'x' }],
      }),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    await act(() =>
      result.current.addPaths(['/m/a.wav'], {
        '/m/a.wav': { meta: { title: 'Restored' } as never, foreignRemoved: ['SERATO_MARKERS_V2'] },
      }),
    )

    expect(result.current.tracks[0]?.foreignRemoved).toEqual(['SERATO_MARKERS_V2'])
  })
})

describe('useTrackLibrary meta read failures', () => {
  // A file whose tags can't be read still gets a row (parsed from its name), but the user
  // must be told the difference between "this file has no tags" and "the read failed" —
  // otherwise a corrupt or locked file quietly shows degraded data and gets tagged from
  // scratch when its real metadata was there all along.
  it('flags the track and reports the count when a batch finishes with failed reads', async () => {
    const onMetaReadFailed = vi.fn()
    setApi({
      readMeta: vi.fn((path: string) =>
        path.includes('broken')
          ? Promise.reject(new Error('EACCES'))
          : Promise.resolve({ tags: { title: 'Fine', artist: 'A' }, duration: 180, cover: null }),
      ),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed,
      }),
    )
    await act(() => result.current.addPaths(['/music/broken.wav', '/music/fine.wav']))

    const broken = result.current.tracks.find((t) => t.fileName.includes('broken'))
    const fine = result.current.tracks.find((t) => t.fileName.includes('fine'))
    expect(broken?.metaReadFailed).toBe(true)
    expect(broken?.loadingMeta).toBe(false)
    expect(fine?.metaReadFailed).toBeUndefined()
    expect(onMetaReadFailed).toHaveBeenCalledExactlyOnceWith([broken])
  })

  // What main answers for a file it could not read: no tags at all, not empty ones, and why. Taken
  // for a read that broke, a file that is only gone was told as one whose tags are damaged.
  it('says why a file could not be read, keeping the session edit it was waiting for', async () => {
    const onMetaReadFailed = vi.fn()
    setApi({
      readMeta: vi.fn((path: string) =>
        Promise.resolve({
          tags: {} as ReturnType<typeof emptyMetadata>,
          duration: null,
          cover: null,
          foreignTags: [],
          failed: true as const,
          ...(path.includes('gone') ? { missing: true as const } : { denied: true as const }),
        }),
      ),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed,
      }),
    )
    await act(() =>
      result.current.addPaths(['/music/gone.mp3', '/music/locked.mp3'], {
        '/music/gone.mp3': { meta: { ...emptyMetadata(), title: 'Typed by hand' } },
      }),
    )

    const [gone, locked] = result.current.tracks
    expect(gone).toMatchObject({ metaFileMissing: true, loadingMeta: false })
    expect(gone.meta.title).toBe('Typed by hand')
    expect(locked).toMatchObject({ metaDenied: true, metaReadFailed: true })
    expect(onMetaReadFailed).toHaveBeenCalledExactlyOnceWith([locked])
  })

  // The same flag, reached the other way. readMeta does NOT reject when the probe fails:
  // it resolves with empty fields so a transient failure never costs the row (see its
  // own comment). That left the catch above unreachable for the commonest case — a
  // 0-byte or unreadable file found inside a folder — and the row sat in the list with
  // no title, no duration and no mark, indistinguishable from a file that carries no
  // tags. A user sent exactly such a file among two "MP3s that keep failing"
  // (21/09/2026). The read now says so, and the row has to honour it.
  it('flags the track when the read reports a failure instead of rejecting', async () => {
    const onMetaReadFailed = vi.fn()
    setApi({
      readMeta: vi.fn((path: string) =>
        path.includes('empty')
          ? Promise.resolve({
              tags: emptyMetadata(),
              duration: null,
              cover: null,
              foreignTags: [],
              failed: true,
            })
          : Promise.resolve({
              tags: { ...emptyMetadata(), title: 'Fine', artist: 'A' },
              duration: 180,
              cover: null,
              foreignTags: [],
            }),
      ),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed,
      }),
    )
    await act(() => result.current.addPaths(['/music/empty.mp3', '/music/fine.wav']))

    const empty = result.current.tracks.find((t) => t.fileName.includes('empty'))
    const fine = result.current.tracks.find((t) => t.fileName.includes('fine'))
    expect(empty?.metaReadFailed).toBe(true)
    expect(empty?.loadingMeta, 'the row must not be left spinning').toBe(false)
    expect(fine?.metaReadFailed).toBeUndefined()
    expect(onMetaReadFailed).toHaveBeenCalledExactlyOnceWith([expect.any(Object)])
  })

  // A Tracks row restored from last session whose file was deleted or moved since fails
  // its read like a damaged file, and the notice said the tags could not be read. The file
  // is not damaged, it is gone: its row says so, and it is no file the notice counts.
  it('marks a file that is no longer there apart from a file it could not read', async () => {
    const onMetaReadFailed = vi.fn()
    setApi({
      readMeta: vi.fn((path: string) =>
        Promise.resolve({
          tags: emptyMetadata(),
          duration: null,
          cover: null,
          foreignTags: [],
          failed: true,
          ...(path.includes('gone') && { missing: true }),
        }),
      ),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed,
      }),
    )
    await act(() =>
      result.current.addPaths(['/music/gone one.mp3', '/music/gone two.mp3', '/music/bad.mp3']),
    )

    const gone = result.current.tracks.find((t) => t.fileName.includes('gone one'))
    const bad = result.current.tracks.find((t) => t.fileName.includes('bad'))
    expect(gone?.metaFileMissing).toBe(true)
    expect(bad?.metaFileMissing).toBeUndefined()
    expect(onMetaReadFailed).toHaveBeenCalledExactlyOnceWith([expect.any(Object)])
  })

  // A clean import must stay quiet — the aggregate notice exists for failures only, and a
  // second import's counter must not inherit the first one's failures.
  it('reports nothing for a clean batch and resets the count between batches', async () => {
    const onMetaReadFailed = vi.fn()
    let fail = true
    setApi({
      readMeta: vi.fn(() =>
        fail
          ? Promise.reject(new Error('EIO'))
          : Promise.resolve({ tags: { title: '', artist: '' }, duration: 180, cover: null }),
      ),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed,
      }),
    )
    await act(() => result.current.addPaths(['/music/one.wav']))
    expect(onMetaReadFailed).toHaveBeenCalledExactlyOnceWith([expect.any(Object)])

    fail = false
    await act(() => result.current.addPaths(['/music/two.wav']))
    expect(onMetaReadFailed).toHaveBeenCalledTimes(1)
  })
})

describe('useTrackLibrary streamed import batches', () => {
  // The whole point of streaming the walk: on an SMB crate (560 folders, ~20s to walk)
  // the first files are known after ~1s, and the list must fill from them instead of
  // staying empty — the "nothing happened" gap the user reported after dropping a folder.
  it('adds rows from a batch that arrives while the walk is still running', async () => {
    const { result, fireBatch } = setup()

    await act(async () => {
      fireBatch(['/music/a.wav', '/music/b.flac'])
    })

    expect(result.current.tracks.map((t) => t.inputPath)).toEqual(['/music/a.wav', '/music/b.flac'])
  })

  // Batches are an early view of what expandPaths finally resolves with, so the same
  // paths arrive twice by design. Without dedupe every streamed track would double when
  // the walk finished — the import must be idempotent, not merely fast.
  it('does not duplicate rows when the final result repeats the streamed paths', async () => {
    const { result, fireBatch } = setup()

    await act(async () => {
      fireBatch(['/music/a.wav'])
    })
    await act(() => result.current.addPaths(['/music/a.wav', '/music/b.flac']))

    expect(result.current.tracks.map((t) => t.inputPath)).toEqual(['/music/a.wav', '/music/b.flac'])
  })

  // "Already in the list, skipped" means the USER re-dropped something they already had.
  // A path Surco itself streamed moments earlier is not that: the final result repeating
  // the batches is our own plumbing, and warning about it accuses the user of a duplicate
  // they never made. One dropped folder must produce no skip notice at all.
  it('does not report the paths it streamed itself as skipped duplicates', async () => {
    const { result, fireBatch, onDuplicatesSkipped } = setup()

    await act(async () => {
      fireBatch(['/music/a.wav'])
    })
    await act(() => result.current.addPaths(['/music/a.wav', '/music/b.flac']))

    expect(onDuplicatesSkipped).not.toHaveBeenCalled()
  })

  // A real walk pays out many batches, and the reported bug was a *stack* of toasts — one
  // per batch — burying the UI on a large crate. Every batch is self-inflicted, so no
  // count of them may reach the user.
  it('stays silent across many streamed batches from one walk', async () => {
    const { result, fireBatch, onDuplicatesSkipped } = setup()

    await act(async () => {
      fireBatch(['/music/a.wav', '/music/b.flac'])
      fireBatch(['/music/c.aiff'])
      fireBatch(['/music/a.wav', '/music/d.mp3'])
    })
    await act(() =>
      result.current.addPaths(['/music/a.wav', '/music/b.flac', '/music/c.aiff', '/music/d.mp3']),
    )

    expect(onDuplicatesSkipped).not.toHaveBeenCalled()
  })

  // The notice still has a job: dropping a folder the user already imported is a genuine
  // no-op worth explaining. Killing the false positives must not kill the true one.
  it('still reports duplicates when the user re-drops paths already in the crate', async () => {
    const { result, onDuplicatesSkipped } = setup()

    await act(() => result.current.addPaths(['/music/a.wav', '/music/b.flac']))
    await act(() => result.current.addPaths(['/music/a.wav', '/music/b.flac']))

    expect(onDuplicatesSkipped).toHaveBeenCalledWith(2)
  })

  // A local folder pays out its batches back-to-back, so two land in the same tick with no
  // render in between. tracksRef only catches up when React repaints, so both batches read
  // the same stale crate, neither sees the other's rows, and a path in both is added twice —
  // the duplicated tracks users hit on 0.75.0/0.75.1. Dedupe must therefore happen against
  // the queued state inside setTracks, not against a render-time snapshot.
  it('does not duplicate a path shared by two batches in the same tick', async () => {
    const { result, fireBatch } = setup()

    await act(async () => {
      fireBatch(['/music/a.wav'])
      fireBatch(['/music/a.wav', '/music/b.flac'])
    })

    expect(result.current.tracks.map((t) => t.inputPath)).toEqual(['/music/a.wav', '/music/b.flac'])
  })

  // Only the paths two same-tick batches shared ever doubled, which is why the crate came
  // back with some tracks twice and most exactly once — the "hay algunas q solo mete una"
  // the user reported. Each path must land once regardless of how many batches carried it.
  it('adds each path once when overlapping batches carry different subsets', async () => {
    const { result, fireBatch } = setup()

    await act(async () => {
      fireBatch(['/music/a.wav', '/music/b.flac'])
      fireBatch(['/music/b.flac', '/music/c.aiff'])
      fireBatch(['/music/d.mp3'])
    })

    expect(result.current.tracks.map((t) => t.inputPath)).toEqual([
      '/music/a.wav',
      '/music/b.flac',
      '/music/c.aiff',
      '/music/d.mp3',
    ])
  })

  // Re-dropping a folder replays the whole import, streamed batches included, so the
  // second walk re-marks the very paths it is about to report. Unless each import's marks
  // are consumed by its own final pass, that second drop goes silent — which is how the
  // first cut of this fix broke the notice outright while the unit tests stayed green.
  it('reports the re-drop of a folder that was originally streamed in', async () => {
    const { result, fireBatch, onDuplicatesSkipped } = setup()

    await act(async () => {
      fireBatch(['/music/a.wav'])
    })
    await act(() => result.current.addPaths(['/music/a.wav', '/music/b.flac']))
    await act(async () => {
      fireBatch(['/music/a.wav'])
    })
    await act(() => result.current.addPaths(['/music/a.wav', '/music/b.flac']))

    expect(onDuplicatesSkipped).toHaveBeenCalledTimes(1)
    expect(onDuplicatesSkipped).toHaveBeenCalledWith(2)
  })
})

describe('useTrackLibrary streamed batches over a loaded crate', () => {
  it('adds three walk batches without rebuilding the crate index for each one', async () => {
    const N = 60
    const { result, fireBatch } = setup()
    await act(async () => {
      await result.current.addPaths(Array.from({ length: N }, (_, i) => `/m/${i}.wav`))
    })
    window.api.readMetaCached = vi.fn<Api['readMetaCached']>(() => new Promise(() => {}))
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
        fireBatch(['/n/0.wav', '/n/1.wav', '/m/3.wav'])
        fireBatch(['/n/1.wav', '/n/2.wav'])
        fireBatch(['/n/3.wav', '/m/5.wav'])
      })
    } finally {
      Array.prototype.map = realMap
      Array.prototype.filter = realFilter
    }

    expect(result.current.tracks.slice(N).map((t) => t.inputPath)).toEqual([
      '/n/0.wav',
      '/n/1.wav',
      '/n/2.wav',
      '/n/3.wav',
    ])
    expect(result.current.tracks).toHaveLength(N + 4)
    expect(bigVisits).toBeLessThan(N * 4)
  })
})

function setupWith(readMeta: ReturnType<typeof vi.fn>): {
  result: { current: ReturnType<typeof useTrackLibrary> }
} {
  setApi({ readMeta })
  const { result } = renderHook(() =>
    useTrackLibrary({
      setSelection: vi.fn(),
      onForget: vi.fn(),
      onRemove: vi.fn(),
      onClear: vi.fn(),
      onMetaLoaded: vi.fn(),
      onDuplicatesSkipped: vi.fn(),
      onNoAudioFound: vi.fn(),
      onMetaReadFailed: vi.fn(),
    }),
  )
  return { result }
}

describe('useTrackLibrary refresh after an in-place export', () => {
  // An in-place export rewrote the very file the row describes, so the row must be
  // re-read: otherwise it keeps the title and the artwork the file had before the
  // conversion, describing bytes that no longer exist.
  it('relabels the row and takes the new cover from the file', async () => {
    const { result } = setupWith(
      vi.fn().mockResolvedValue({
        tags: { title: 'From Absolom To Heaven', artist: 'Mike Absolom' },
        duration: 345,
        cover: { thumbUrl: 'data:image/jpeg;base64,NEW', width: 600, height: 600 },
        foreignTags: [],
      }),
    )
    await act(() => result.current.addPaths(['/m/a.wav']))
    const id = result.current.tracks[0].id

    await act(() => result.current.refreshTrackFromDisk(id, '/m/a.wav'))

    expect(result.current.tracks[0].listLabel).toBe('From Absolom To Heaven')
    expect(result.current.tracks[0].embeddedCover).toBe('data:image/jpeg;base64,NEW')
    expect(result.current.tracks[0].embeddedCoverDims).toEqual({ w: 600, h: 600 })
    expect(result.current.tracks[0].duration).toBe(345)
  })

  // The conversion that triggers this already succeeded, so a failed re-read means the
  // row is merely stale, not the file unreadable. Flagging it would tell the user their
  // freshly written file is broken when it is fine.
  it('leaves the row untouched and unflagged when the read fails', async () => {
    const { result } = setupWith(
      vi
        .fn()
        .mockResolvedValueOnce({
          tags: { title: 'Old', artist: 'Old Artist' },
          duration: 100,
          cover: { thumbUrl: 'data:image/jpeg;base64,OLD', width: 300, height: 300 },
          foreignTags: [],
        })
        .mockRejectedValueOnce(new Error('EBUSY')),
    )
    await act(() => result.current.addPaths(['/m/a.wav']))
    const id = result.current.tracks[0].id

    await act(() => result.current.refreshTrackFromDisk(id, '/m/a.wav'))

    expect(result.current.tracks[0].listLabel).toBe('Old')
    expect(result.current.tracks[0].embeddedCover).toBe('data:image/jpeg;base64,OLD')
    expect(result.current.tracks[0].metaReadFailed).toBeUndefined()
  })

  // The row and the editor read the artwork from two different fields — the list from
  // embeddedCover, the editor's preview from coverUrl — so refreshing only the first left
  // the editor showing the pre-conversion image. The user's fix was to remove the track,
  // load it again and update a second time, which is retouching the whole collection
  // twice. Both fields describe the same bytes on disk, so both have to be re-read.
  it('refreshes the cover the editor shows, not just the one in the list', async () => {
    const { result } = setupWith(
      vi.fn().mockResolvedValue({
        tags: { title: 'On Disk', artist: 'On Disk Artist' },
        duration: 200,
        cover: { thumbUrl: 'data:image/jpeg;base64,NEW', width: 700, height: 700 },
        foreignTags: [],
      }),
    )
    await act(() => result.current.addPaths(['/m/a.wav']))
    const id = result.current.tracks[0].id
    act(() => {
      result.current.updateTrack(id, { coverUrl: 'data:image/jpeg;base64,STALE' })
    })

    await act(() => result.current.refreshTrackFromDisk(id, '/m/a.wav'))

    expect(result.current.tracks[0].coverUrl).toBe('data:image/jpeg;base64,NEW')
  })

  // Removing the artwork and updating leaves the file with none, so the editor must show
  // none either. The staged "remove" flag has to clear too: it already happened, and a
  // flag that outlives its export makes the next one think the user wants it stripped
  // again — the row would keep claiming a removal the disk already reflects.
  it('clears the cover and the staged removal once the export has stripped it', async () => {
    const { result } = setupWith(
      vi.fn().mockResolvedValue({
        tags: { title: 'On Disk', artist: 'On Disk Artist' },
        duration: 200,
        cover: null,
        foreignTags: [],
      }),
    )
    await act(() => result.current.addPaths(['/m/a.wav']))
    const id = result.current.tracks[0].id
    act(() => {
      result.current.updateTrack(id, {
        coverUrl: 'data:image/jpeg;base64,OLD',
        coverRemoved: true,
      })
    })

    await act(() => result.current.refreshTrackFromDisk(id, '/m/a.wav'))

    expect(result.current.tracks[0].coverUrl).toBeUndefined()
    expect(result.current.tracks[0].coverRemoved).toBeFalsy()
  })

  it('does not ask to apply again a cover the export already wrote into the file', async () => {
    const { result } = setupWith(
      vi.fn().mockResolvedValue({
        tags: { title: 'On Disk', artist: 'On Disk Artist' },
        duration: 200,
        cover: { thumbUrl: 'surco://cover/new.jpg', width: 600, height: 600 },
        foreignTags: [],
      }),
    )
    await act(() => result.current.addPaths(['/m/a.wav']))
    const id = result.current.tracks[0].id
    act(() => {
      result.current.updateTrack(id, { coverUrl: 'https://i.discogs.com/release.jpg' })
    })
    const exported = trackSignature(result.current.tracks[0])
    act(() => {
      result.current.updateTrack(id, {
        status: 'done',
        processedSignature: exported,
        diskSignature: exported,
      })
    })

    await act(() => result.current.refreshTrackFromDisk(id, '/m/a.wav'))

    expect(isStale(result.current.tracks[0])).toBe(false)
    expect(result.current.tracks[0].diskSignature).toBe(trackSignature(result.current.tracks[0]))
  })

  it('keeps an edit typed during the export pending after the refresh', async () => {
    const { result } = setupWith(
      vi.fn().mockResolvedValue({
        tags: { title: 'On Disk', artist: 'On Disk Artist' },
        duration: 200,
        cover: { thumbUrl: 'surco://cover/new.jpg', width: 600, height: 600 },
        foreignTags: [],
      }),
    )
    await act(() => result.current.addPaths(['/m/a.wav']))
    const id = result.current.tracks[0].id
    act(() => {
      result.current.updateTrack(id, { coverUrl: 'https://i.discogs.com/release.jpg' })
    })
    const exported = trackSignature(result.current.tracks[0])
    act(() => {
      result.current.updateTrack(id, {
        status: 'done',
        processedSignature: exported,
        diskSignature: exported,
        meta: { ...result.current.tracks[0].meta, title: 'Typed While Converting' },
      })
    })

    await act(() => result.current.refreshTrackFromDisk(id, '/m/a.wav'))

    expect(isStale(result.current.tracks[0])).toBe(true)
    expect(result.current.tracks[0].diskSignature).not.toBe(
      trackSignature(result.current.tracks[0]),
    )
  })

  // The refresh describes the file, nothing else: whatever the user has staged in the
  // editor — typed metadata, an applied match — was not part of what changed on disk
  // and must survive a conversion untouched.
  it('keeps the editor state out of the refresh', async () => {
    const { result } = setupWith(
      vi.fn().mockResolvedValue({
        tags: { title: 'On Disk', artist: 'On Disk Artist' },
        duration: 200,
        cover: null,
        foreignTags: [],
      }),
    )
    await act(() => result.current.addPaths(['/m/a.wav']))
    const id = result.current.tracks[0].id
    act(() => {
      result.current.updateTrack(id, {
        meta: { ...result.current.tracks[0].meta, title: 'Typed By User' },
        matched: true,
      })
    })

    await act(() => result.current.refreshTrackFromDisk(id, '/m/a.wav'))

    expect(result.current.tracks[0].meta.title).toBe('Typed By User')
    expect(result.current.tracks[0].matched).toBe(true)
    expect(result.current.tracks[0].listLabel).toBe('On Disk')
  })
})

describe('useTrackLibrary conversion progress coalescing', () => {
  it('renders a burst of conversion stage events from parallel encodes once, showing the latest stage', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    try {
      setApi({
        readMeta: vi
          .fn()
          .mockResolvedValue({ tags: { title: '', artist: '' }, duration: 180, cover: null }),
      })
      let renders = 0
      const { result } = renderHook(() => {
        renders++
        return useTrackLibrary({
          setSelection: vi.fn(),
          onForget: vi.fn(),
          onRemove: vi.fn(),
          onClear: vi.fn(),
          onMetaLoaded: vi.fn(),
          onDuplicatesSkipped: vi.fn(),
          onNoAudioFound: vi.fn(),
          onMetaReadFailed: vi.fn(),
        })
      })
      await act(() => result.current.addPaths(['/m/a.flac']))
      const id = result.current.tracks[0].id
      act(() => result.current.updateTrack(id, { status: 'processing', stage: undefined }))
      await act(() => vi.advanceTimersByTimeAsync(100))
      const rendersBefore = renders
      const stages = ['cover', 'converting', 'cover', 'converting', 'appleMusic'] as const
      const events = Array.from({ length: 10 }, (_, i) => stages[i % stages.length])

      for (const stage of events) {
        await act(async () => {
          result.current.stageTrack({ id, stage })
          await vi.advanceTimersByTimeAsync(1)
        })
      }
      await act(() => vi.advanceTimersByTimeAsync(50))

      expect(result.current.tracks[0].stage).toBe('appleMusic')
      expect(result.current.tracksRef.current[0].stage).toBe('appleMusic')
      expect(renders - rendersBefore).toBe(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps a finished conversion done when its last stage event is flushed after the result', async () => {
    const { result } = setupWithTracks()
    await act(() => result.current.addPaths(['/m/a.flac']))
    const id = result.current.tracks[0].id
    act(() => result.current.updateTrack(id, { status: 'processing', stage: undefined }))

    await act(async () => {
      result.current.stageTrack({ id, stage: 'appleMusic' })
      result.current.updateTrack(id, { status: 'done', stage: undefined })
      await new Promise((r) => setTimeout(r, 100))
    })

    expect(result.current.tracks[0].status).toBe('done')
    expect(result.current.tracks[0].stage).toBeUndefined()
    expect(result.current.tracksRef.current[0].stage).toBeUndefined()
  })
})

describe('useTrackLibrary updateTrack within one tick', () => {
  // The replacement flow stamps musicPersistentId and replacesPath on the track and starts
  // the conversion immediately, with no render in between. The convert reads the track from
  // tracksRef, which the render-time assignment only refreshes on the next paint, so the job
  // was built from the track as it stood BEFORE the stamp: Apple Music imported a sibling
  // entry instead of updating the copy it was offering to replace, and rekordbox stayed on
  // the old MP3. Reported 14/09 as two entries in Music and two files on disk.
  it('publishes the patch to the live crate before the next render', async () => {
    const { result } = setupWithTracks()
    await act(() => result.current.addPaths(['/m/a.flac']))
    const id = result.current.tracks[0].id

    act(() => {
      result.current.updateTrack(id, { musicPersistentId: 'PID1', replacesPath: '/m/old.mp3' })
      const live = result.current.tracksRef.current.find((t) => t.id === id)
      expect(live?.musicPersistentId).toBe('PID1')
      expect(live?.replacesPath).toBe('/m/old.mp3')
    })
  })
})

// A user compared a FLAC before and after an update in mp3tag (17/09/2026): an
// ALBUMARTIST had appeared, copied from the artist. The import filled the field whenever
// the file left it empty, and every write path then put that guess on disk. For a duo or
// a collaboration the album artist is not the track artist, and a field the file never
// had is not Surco's to invent: an update that changes nothing must write nothing new.
describe('album artist on import', () => {
  it('stays empty when the file carries none', async () => {
    setApi({
      readMeta: vi.fn().mockResolvedValue({
        tags: { title: 'Rave Till My Grave', artist: 'Ashbreaker' },
        duration: 383,
        cover: null,
        foreignTags: [],
      }),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )

    await act(async () => {
      await result.current.addPaths(['/m/Ashbreaker - Rave Till My Grave.flac'])
      await new Promise((r) => setTimeout(r, 50))
    })

    expect(result.current.tracks).toHaveLength(1)
    expect(result.current.tracks[0].meta.artist).toBe('Ashbreaker')
    expect(result.current.tracks[0].meta.albumArtist).toBe('')
  })
})

// The flag the import leaves on an unreadable row has to be clearable by a read that
// succeeds later: a NAS hiccup at drop time is not a verdict on the file.
describe('rereadTrackMeta', () => {
  it('fills the row from the file and clears the failed mark once the read succeeds', async () => {
    const readMeta = vi
      .fn()
      .mockRejectedValueOnce(new Error('probe timed out'))
      .mockResolvedValue({
        tags: { title: 'Rave Till My Grave', artist: 'Ashbreaker', album: 'MQDRFREE015' },
        duration: 383,
        cover: null,
        foreignTags: [],
      })
    setApi({ readMeta })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    await act(async () => {
      await result.current.addPaths(['/m/Ashbreaker - Rave Till My Grave.flac'])
      await new Promise((r) => setTimeout(r, 50))
    })
    const flagged = result.current.tracks[0]
    expect(flagged.metaReadFailed).toBe(true)
    expect(flagged.meta.album).toBe('')

    let ok: boolean | undefined
    await act(async () => {
      ok = await result.current.rereadTrackMeta(flagged.id)
      await new Promise((r) => setTimeout(r, 50))
    })
    expect(ok).toBe(true)
    const reread = result.current.tracks[0]
    expect(reread.metaReadFailed).toBe(false)
    expect(reread.meta.album).toBe('MQDRFREE015')
  })

  it('reports false and keeps the mark when the read fails again', async () => {
    setApi({ readMeta: vi.fn().mockRejectedValue(new Error('probe timed out')) })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    await act(async () => {
      await result.current.addPaths(['/m/a.flac'])
      await new Promise((r) => setTimeout(r, 50))
    })
    let ok: boolean | undefined
    await act(async () => {
      ok = await result.current.rereadTrackMeta(result.current.tracks[0].id)
      await new Promise((r) => setTimeout(r, 50))
    })
    expect(ok).toBe(false)
    expect(result.current.tracks[0].metaReadFailed).toBe(true)
  })
})

describe('useTrackLibrary metadata-loaded callback', () => {
  // App's onMetaLoaded reads the live settings (auto-match, auto-analyze). An import that
  // outlives a settings change must answer to the settings the user has now: turning
  // auto-match off mid-import has to stop the rest of the crate from being enqueued, and
  // files opened at launch (before settings load) must still auto-match once they do.
  it('reports each finished read to the latest callback, not the one the import started with', async () => {
    const pending: (() => void)[] = []
    setApi({
      readMeta: vi.fn<Api['readMeta']>(
        () =>
          new Promise((resolve) => {
            pending.push(() =>
              resolve({ tags: emptyMetadata(), duration: 180, cover: null, foreignTags: [] }),
            )
          }),
      ),
    })
    const first = vi.fn()
    const latest = vi.fn()
    const { result, rerender } = renderHook(
      ({ onMetaLoaded }) =>
        useTrackLibrary({
          setSelection: vi.fn(),
          onForget: vi.fn(),
          onRemove: vi.fn(),
          onClear: vi.fn(),
          onMetaLoaded,
          onDuplicatesSkipped: vi.fn(),
          onNoAudioFound: vi.fn(),
          onMetaReadFailed: vi.fn(),
        }),
      { initialProps: { onMetaLoaded: first } },
    )
    await act(async () => {
      void result.current.addPaths(['/m/a.wav'])
      await new Promise((r) => setTimeout(r, 0))
    })

    rerender({ onMetaLoaded: latest })
    await act(async () => {
      for (const r of pending.splice(0)) r()
      await new Promise((r) => setTimeout(r, 0))
    })

    expect(first).not.toHaveBeenCalled()
    expect(latest).toHaveBeenCalledTimes(1)
  })
})

describe('useTrackLibrary announcing a finished read', () => {
  // onMetaLoaded is what queues an import for the auto-match sweep, and the sweep reads the
  // row back from tracksRef by id. Announced before the read's patch was published there,
  // it probed with the file-name guess and then threw the verdict away because the row's
  // meta had changed under it; the track left the queue counted as done and was never
  // probed again.
  it('publishes the read to tracksRef before announcing it', async () => {
    setApi({
      readMeta: vi.fn<Api['readMeta']>().mockResolvedValue({
        tags: { ...emptyMetadata(), title: 'Real Title', artist: 'Real Artist' },
        duration: 180,
        cover: null,
        foreignTags: [],
      }),
    })
    const seen: string[] = []
    const ref: { current: ReturnType<typeof useTrackLibrary> | null } = { current: null }
    const { result } = renderHook(() => {
      const library = useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: (t) =>
          seen.push(ref.current?.tracksRef.current.find((x) => x.id === t.id)?.meta.title ?? ''),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      })
      ref.current = library
      return library
    })

    await act(() => result.current.addPaths(['/m/a.wav']))

    expect(seen).toEqual(['Real Title'])
  })
})

describe('useTrackLibrary bulk edits', () => {
  // ⌘⏎ right after a multi-track edit flushes the edit and starts the batch in the same
  // tick, and each conversion reads its row from tracksRef. An edit that only reached
  // React state converted the first tracks with the value the DJ had just replaced.
  it('publishes every bulk edit to tracksRef at once', async () => {
    const { result } = setupWithTracks()
    await act(() => result.current.addPaths(['/m/a.wav', '/m/b.wav']))
    const ids = result.current.tracks.map((t) => t.id)
    const genres = (): string[] => result.current.tracksRef.current.map((t) => t.meta.genre)
    const seen: Record<string, string[] | boolean[]> = {}

    act(() => {
      result.current.updateTracksMeta(ids, { genre: 'House' })
      seen.updateTracksMeta = genres()
      result.current.deriveTracks(ids.map((id) => ({ id, meta: { genre: 'Techno' } })))
      seen.deriveTracks = genres()
      result.current.patchTracks(ids, { outputName: 'x' })
      seen.patchTracks = result.current.tracksRef.current.map((t) => t.outputName === 'x')
      result.current.clearExtrasTracks(ids)
      seen.clearExtrasTracks = result.current.tracksRef.current.map((t) => !!t.metaCleared)
    })

    expect(seen).toEqual({
      updateTracksMeta: ['House', 'House'],
      deriveTracks: ['Techno', 'Techno'],
      patchTracks: [true, true],
      clearExtrasTracks: [true, true],
    })
  })
})

describe('a playlist pick built from an earlier render', () => {
  function library() {
    setApi({
      readMeta: vi.fn().mockResolvedValue({
        tags: { title: '', artist: '' },
        duration: 180,
        cover: null,
        foreignTags: [],
      }),
    })
    return renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    ).result
  }

  it.each(['patchTracks', 'updateTrack'] as const)(
    'via %s, never brings back the Traktor playlists its queue cleared meanwhile, and still sets rekordbox’s',
    async (apply) => {
      const result = library()
      await act(() => result.current.addPaths(['/m/a.wav']))
      const id = result.current.tracks[0].id
      act(() =>
        result.current.patchTracks(
          [id],
          playlistsEdit(result.current.tracks[0], {}, [{ id: 'fri', name: 'Friday' }], 'traktor'),
        ),
      )
      const rendered = result.current.tracks[0]
      act(() =>
        result.current.setTracks((prev) => discardPlaylistEdits(prev, ['/m/a.wav'], 'traktor')),
      )
      const pick = playlistsEdit(rendered, {}, [{ name: 'Cierre' }], 'rekordbox')
      act(() =>
        apply === 'patchTracks'
          ? result.current.patchTracks([id], pick)
          : result.current.updateTrack(id, pick),
      )

      expect(result.current.tracks[0].playlists?.traktor).toBeUndefined()
      expect(result.current.tracks[0].playlists?.rekordbox).toEqual({
        targets: [{ name: 'Cierre' }],
        base: [],
      })
    },
  )
})

describe('useTrackLibrary queued reads and earlier renders', () => {
  const gc = (): void => {
    setFlagsFromString('--expose-gc')
    ;(runInNewContext('gc') as () => void)()
  }

  const setSelection = (): void => {}

  function callbacksHolding(crate: number[]): Parameters<typeof useTrackLibrary>[0] {
    return {
      setSelection,
      onForget: () => crate.length,
      onRemove: () => crate.length,
      onClear: () => crate.length,
      onMetaLoaded: () => crate.length,
      onDuplicatesSkipped: () => crate.length,
      onNoAudioFound: () => crate.length,
      onMetaReadFailed: () => crate.length,
      onSourceFilesGone: () => crate.length,
      onPathsAdded: () => crate.length,
    }
  }

  it('lets go of the render a still-queued read was started in', async () => {
    const unsubscribe = (): void => {}
    const subscribe = (): (() => void) => unsubscribe
    setApi({
      readMeta: () => new Promise(() => {}),
      onOpenFiles: subscribe,
      onExpandedBatch: subscribe,
      onFoldersChanged: subscribe,
      onFilesChanged: subscribe,
    })
    const { result, rerender } = renderHook(
      ({ holder }) => useTrackLibrary(callbacksHolding(holder.crate ?? [])),
      { initialProps: { holder: { crate: [] as number[] | null } } },
    )
    const box: { crate: number[] | null } = { crate: new Array(200_000).fill(1) }
    const queuedRendersCrate = new WeakRef(box.crate as number[])
    rerender({ holder: box })
    await act(async () => {
      void result.current.addPaths(Array.from({ length: 40 }, (_, i) => `/m/${i}.wav`))
      await new Promise((r) => setTimeout(r, 0))
    })
    box.crate = null
    for (let i = 0; i < 4; i++) rerender({ holder: { crate: new Array(10).fill(i) } })
    await new Promise((r) => setTimeout(r, 0))
    gc()

    expect(result.current.importProgress).not.toBeNull()
    expect(queuedRendersCrate.deref()).toBeUndefined()
  })
  // Undo has to give the DJ the list they had: in import order, a track that came back at
  // the end is a track that has to be hunted for.
  it('restores rows to the positions they stood at, whatever the order they are given in', async () => {
    const { result } = setupWithTracks()
    const names = ['a', 'b', 'c', 'd', 'e']
    await act(() => result.current.addPaths(names.map((n) => `/m/${n}.wav`)))
    const all = [...result.current.tracksRef.current]
    const removed = [all[3], all[1]]

    act(() => result.current.removeTracks(removed.map((t) => t.id)))
    act(() => result.current.restoreTracks(removed, [3, 1]))

    expect(result.current.tracks.map((t) => t.inputPath)).toEqual(names.map((n) => `/m/${n}.wav`))
  })

  // A row of the gesture that is back already (added again meanwhile) is not put back, so it
  // no longer stands before the others: the ones after it move up by one to keep their place.
  it('keeps the relative place of a row whose companion in the removal came back another way', async () => {
    const { result } = setupWithTracks()
    const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
    await act(() => result.current.addPaths(names.map((n) => `/m/${n}.wav`)))
    const all = [...result.current.tracksRef.current]
    const removed = [all[4], all[5]]

    act(() => result.current.removeTracks(removed.map((t) => t.id)))
    await act(() => result.current.addPaths(['/m/e.wav']))
    act(() => result.current.restoreTracks(removed, [4, 5]))

    expect(result.current.tracks.map((t) => t.inputPath)).toEqual(
      ['a', 'b', 'c', 'd', 'f', 'g', 'h', 'e'].map((n) => `/m/${n}.wav`),
    )
  })

  it('puts a row at the end when the list got shorter than its position', async () => {
    const { result } = setupWithTracks()
    const names = ['a', 'b', 'c', 'd', 'e']
    await act(() => result.current.addPaths(names.map((n) => `/m/${n}.wav`)))
    const all = [...result.current.tracksRef.current]

    act(() => result.current.removeTracks([all[3].id]))
    act(() => result.current.removeTracks([all[0].id, all[2].id]))
    act(() => result.current.restoreTracks([all[3]], [3]))

    expect(result.current.tracks.map((t) => t.inputPath)).toEqual([
      '/m/b.wav',
      '/m/e.wav',
      '/m/d.wav',
    ])
  })
})

// On a network disk, asking the cache about a whole collection took over a minute, and no row
// had its tags until then: not even the one selected, whatever was on screen.
describe('useTrackLibrary while the cache is still being asked', () => {
  const paths = Array.from({ length: 200 }, (_, i) => `/m/${i}.wav`)
  const readOf = (title: string) => ({
    tags: { ...emptyMetadata(), title },
    duration: 180,
    cover: null,
    foreignTags: [],
    partial: false,
  })
  const settle = () => new Promise((r) => setTimeout(r, 0))

  function setupAsks() {
    const asks: {
      paths: string[]
      onScreen: boolean
      answered: boolean
      answer: (known: string[], over?: object) => Promise<void>
    }[] = []
    const reads: { path: string; finish: (over?: object) => Promise<void> }[] = []
    const { fireChanged, fireBatch } = setApi({
      readMetaCached: vi.fn<Api['readMetaCached']>(
        (rows, onScreen = false) =>
          new Promise((resolve) => {
            const ask = {
              paths: rows.map((r) => r.path),
              onScreen,
              answered: false,
              answer: (known: string[], over?: object) =>
                act(async () => {
                  ask.answered = true
                  resolve(
                    Object.fromEntries(
                      known.map((p) => [p, over ?? readOf(`cached ${p}`)]),
                    ) as never,
                  )
                  await settle()
                }),
            }
            asks.push(ask)
          }),
      ),
      readMeta: vi.fn<Api['readMeta']>(
        (path) =>
          new Promise((resolve) => {
            reads.push({
              path,
              finish: (over) =>
                act(async () => {
                  resolve({ ...readOf(`read ${path}`), ...over })
                  await settle()
                }),
            })
          }),
      ),
    })
    const onMetaReadFailed = vi.fn()
    let writes = 0
    let last: unknown
    const { result } = renderHook(() => {
      const library = useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed,
      })
      if (library.tracks !== last) writes++
      last = library.tracks
      return library
    })
    const row = (path: string) => {
      const found = result.current.tracks.find((t) => t.inputPath === path)
      if (!found) throw new Error(`no row for ${path}`)
      return found
    }
    const add = (files: string[], edits?: Record<string, SessionEdit>) =>
      act(async () => {
        void result.current.addPaths(files, edits)
        await settle()
      })
    // Answers every call there is, and the ones each answer brings, from the first given on.
    const answerFrom = async (first: number, known = (path: string) => !!path) => {
      for (let i = first; i < asks.length; i++) await asks[i].answer(asks[i].paths.filter(known))
    }
    const stream = (files: string[]) =>
      act(async () => {
        for (const file of files) fireBatch([file])
        await settle()
      })
    const underWay = () => asks.filter((a) => !a.answered).flatMap((a) => a.paths)
    return {
      result,
      asks,
      reads,
      row,
      add,
      stream,
      answerFrom,
      underWay,
      fireChanged,
      onMetaReadFailed,
      writes: () => writes,
    }
  }

  it('shows the tags of the rows on screen as soon as the cache can be asked about them', async () => {
    const { result, asks, row, add } = setupAsks()
    await add(paths)
    const next = asks.length
    expect(asks.flatMap((a) => a.paths)).not.toContain('/m/150.wav')
    act(() => result.current.prioritizeReads([row('/m/150.wav').id, row('/m/149.wav').id]))

    await asks[0].answer(asks[0].paths)
    expect(asks[next].paths.slice(0, 2)).toEqual(['/m/150.wav', '/m/149.wav'])
    await asks[next].answer(asks[next].paths)

    expect(row('/m/150.wav').meta.title).toBe('cached /m/150.wav')
    expect(row('/m/199.wav').loadingMeta).toBe(true)
  })

  // Measured on a NAS (24/12): both calls under way took 9 s, and only then was the screen asked about.
  it('asks about the rows that come on screen at once, though every call of the disk is under way', async () => {
    const { result, asks, row, add } = setupAsks()
    await add(paths)
    const background = asks.length
    act(() => result.current.prioritizeReads(['/m/150.wav', '/m/149.wav'].map((p) => row(p).id)))

    expect(asks.slice(background)).toMatchObject([
      { paths: ['/m/150.wav', '/m/149.wav'], onScreen: true },
    ])
    expect(asks.slice(0, background).map((a) => a.onScreen)).toEqual([false, false])
    await asks[background].answer(asks[background].paths)

    expect(row('/m/150.wav').meta.title).toBe('cached /m/150.wav')
    expect(asks).toHaveLength(background + 1)
  })

  it('asks again, ahead this time, about a row that comes on screen with its call under way', async () => {
    const { result, asks, reads, row, add } = setupAsks()
    await add(paths)
    const background = asks.length
    act(() => result.current.prioritizeReads([row('/m/3.wav').id]))
    act(() => result.current.prioritizeReads([row('/m/3.wav').id]))

    expect(asks.slice(background)).toMatchObject([{ paths: ['/m/3.wav'], onScreen: true }])
    await asks[background].answer([])
    expect(reads.map((r) => r.path)).toEqual(['/m/3.wav'])
    await asks[0].answer(['/m/3.wav'])
    await reads[0].finish()

    expect(reads.filter((r) => r.path === '/m/3.wav')).toHaveLength(1)
    await waitFor(() => expect(row('/m/3.wav').loadingMeta).toBe(false), { timeout: 2000 })
    expect(row('/m/3.wav').meta.title).toBe('read /m/3.wav')
  })

  it('does not ask again about a row on screen already waiting to be read', async () => {
    const { result, asks, reads, row, add } = setupAsks()
    await add(paths.slice(0, 16))
    await asks[0].answer([])
    act(() => result.current.prioritizeReads([row('/m/12.wav').id]))
    expect(asks).toHaveLength(1)
    await reads[0].finish()

    expect(reads.at(-1)?.path).toBe('/m/12.wav')
  })

  it('goes on asking about the rest while the calls for rows on screen are under way', async () => {
    const { result, asks, row, add } = setupAsks()
    await add(paths)
    for (const path of ['/m/150.wav', '/m/151.wav'])
      act(() => result.current.prioritizeReads([row(path).id]))
    const before = asks.length
    await asks[0].answer(asks[0].paths)

    expect(asks.slice(before)).toMatchObject([{ onScreen: false }])
  })

  // Only a later call for rows on screen could tell it was lost, and once every row is asked about
  // none comes: the pill stayed for good, and the files that failed were never told.
  it('ends the import though a call for rows on screen never answers', async () => {
    const { result, asks, reads, row, add, onMetaReadFailed } = setupAsks()
    await add(paths.slice(0, 40))
    act(() => result.current.prioritizeReads([row('/m/39.wav').id]))
    const [first, second, onScreen] = asks
    await first.answer(first.paths.slice(1))
    await second.answer(second.paths)
    await asks[3].answer(asks[3].paths)
    expect(result.current.importProgress).not.toBeNull()
    await reads[0].finish({ failed: true })

    expect(result.current.importProgress).toBeNull()
    expect(onMetaReadFailed).toHaveBeenCalledExactlyOnceWith([expect.any(Object)])
    await onScreen.answer(onScreen.paths)
    expect(row('/m/39.wav').loadingMeta).toBe(false)
  })

  it('reads the rows on screen first when they came on screen before the cache answered', async () => {
    const { result, asks, reads, row, add } = setupAsks()
    await add(paths)
    const late = asks[0].paths[asks[0].paths.length - 1]
    act(() => result.current.prioritizeReads([row(late).id]))
    await asks[0].answer([])
    expect(reads[0].path).toBe(late)

    await asks[1].answer([])
    const next = asks.length
    act(() => result.current.prioritizeReads([row('/m/150.wav').id]))
    expect(asks[next].paths[0]).toBe('/m/150.wav')
    const before = reads.length
    await asks[next].answer([])
    await reads[0].finish()

    expect(reads.slice(before).map((r) => r.path)).toEqual(['/m/150.wav'])
  })

  it('writes a collection whose files are all known in a handful of renders', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    const { result, writes } = setupAsks()
    window.api.readMetaCached = vi.fn<Api['readMetaCached']>(async (rows) => {
      await new Promise((r) => setTimeout(r, 5))
      return Object.fromEntries(rows.map((r) => [r.path, readOf(r.path)]))
    })
    const many = Array.from({ length: 2000 }, (_, i) => `/big/${i}.wav`)
    await act(async () => {
      void result.current.addPaths(many)
      await vi.advanceTimersByTimeAsync(0)
    })
    const before = writes()
    for (let i = 0; i < 500 && result.current.tracks.some((t) => t.loadingMeta); i++)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5)
      })

    expect(result.current.tracks.every((t) => !t.loadingMeta)).toBe(true)
    expect(window.api.readMeta).not.toHaveBeenCalled()
    expect(result.current.importProgress).toBeNull()
    expect(writes() - before).toBeLessThanOrEqual(3)
  })

  it('keeps the read of a file that changed over the older answer the cache gives later', async () => {
    const { asks, reads, row, add, fireChanged } = setupAsks()
    await add(['/m/0.wav'])
    await act(async () => {
      fireChanged({ changed: ['/m/0.wav'], gone: [] })
      await settle()
    })
    await asks[0].answer(['/m/0.wav'])
    expect(row('/m/0.wav').loadingMeta).toBe(true)
    await reads[0].finish()

    expect(row('/m/0.wav').meta.title).toBe('read /m/0.wav')
    expect(reads).toHaveLength(1)
  })

  // A conversion reads a changed file on the spot, outside the import's queue.
  it('keeps the read a conversion made of a row over the answer the cache gives later', async () => {
    const { result, asks, reads, row, add } = setupAsks()
    await add(['/m/0.wav'])
    act(() => void result.current.refreshChangedTrack(row('/m/0.wav').id))
    await reads[0].finish({ duration: 200 })
    await asks[0].answer(['/m/0.wav'])

    expect(row('/m/0.wav')).toMatchObject({ duration: 200, meta: { title: 'read /m/0.wav' } })
    expect(reads).toHaveLength(1)
  })

  it('does not read again a file read meanwhile when the cache did not know it', async () => {
    const { result, asks, reads, add, fireChanged } = setupAsks()
    await add(['/m/0.wav'])
    await act(async () => {
      fireChanged({ changed: ['/m/0.wav'], gone: [] })
      await settle()
    })
    await reads[0].finish()
    await asks[0].answer([])

    expect(reads).toHaveLength(1)
    expect(result.current.importProgress).toBeNull()
  })

  it('keeps what the DJ typed before the cache answered', async () => {
    const { result, asks, row, add } = setupAsks()
    await add(['/m/0.wav'])
    const { id, meta } = row('/m/0.wav')
    act(() => result.current.updateTrack(id, { meta: { ...meta, album: 'Typed' } }))
    await asks[0].answer(['/m/0.wav'])

    expect(row('/m/0.wav').meta).toMatchObject({ title: 'cached /m/0.wav', album: 'Typed' })
  })

  it('stops asking when cancelled, and keeps only the rows that have their tags', async () => {
    const { result, asks, reads, add } = setupAsks()
    await add(paths)
    const known = asks[0].paths.slice(0, 4)
    await asks[0].answer(known)
    act(() => result.current.cancelImport())
    const asked = asks.length
    for (const ask of asks.slice(1)) await ask.answer(ask.paths)
    const started = reads.length
    for (const r of reads.slice()) await r.finish()

    expect(asks).toHaveLength(asked)
    expect(reads).toHaveLength(started)
    expect(result.current.importProgress).toBeNull()
    expect(result.current.tracks.map((t) => t.inputPath)).toEqual([
      ...known,
      ...reads.map((r) => r.path),
    ])
  })

  it('leaves nothing of a cancelled import in the read queue, which every later read walks', async () => {
    const queues = vi.mocked(createPriorityLimit).mock.results
    const first = queues.length
    const { result, asks, add } = setupAsks()
    const queue: ReturnType<typeof createPriorityLimit> = queues[first].value
    await add(paths)
    const ids = new Set(result.current.tracks.map((t) => t.id))
    expect(queue.reserved(ids, paths.length)).toHaveLength(paths.length)
    act(() => result.current.cancelImport())
    await asks[0].answer(asks[0].paths)

    expect(queue.reserved(ids, paths.length)).toEqual([])
  })

  it('ends the import that follows one cancelled while the cache was being asked', async () => {
    const { result, asks, reads, add } = setupAsks()
    await add(paths)
    act(() => result.current.cancelImport())
    const mine = asks.length
    await add(['/other/new.wav'])
    await asks[0].answer(asks[0].paths)
    await asks[mine].answer([])
    expect(result.current.importProgress).toEqual({ done: 0, total: 1 })
    await reads[0].finish()

    expect(result.current.importProgress).toBeNull()
    expect(result.current.tracks.map((t) => t.meta.title)).toEqual(['read /other/new.wav'])
  })

  it('shows the first tags read at once, not a window after the cache said it had none', async () => {
    vi.useFakeTimers({ toFake: ['performance'] })
    const { asks, reads, row, add } = setupAsks()
    await add(['/m/0.wav', '/m/1.wav'])
    await asks[0].answer([])
    await reads[0].finish()

    expect(row('/m/0.wav').meta.title).toBe('read /m/0.wav')
    expect(row('/m/1.wav').loadingMeta).toBe(true)
  })

  it('does not ask about rows removed meanwhile, and reads one put back with its saved edit', async () => {
    const { result, asks, reads, row, add } = setupAsks()
    const saved = { meta: { ...emptyMetadata(), title: 'Saved' } } as SessionEdit
    await add(paths, { '/m/0.wav': saved })
    const gone = result.current.tracks.filter((t) => t.inputPath !== '/m/1.wav')
    const first = row('/m/0.wav')
    act(() => result.current.removeTracks(gone.map((t) => t.id)))
    const asked = asks.length
    await asks[0].answer(['/m/0.wav', '/m/1.wav'])
    await asks[1].answer(asks[1].paths)
    expect(asks).toHaveLength(asked)
    expect(result.current.tracks.map((t) => t.meta.title)).toEqual(['cached /m/1.wav'])

    act(() => result.current.restoreTracks([first]))
    await reads[0].finish()

    await waitFor(() => expect(row('/m/0.wav').meta.title).toBe('Saved'))
  })

  it('counts one import, and reports its failures once, while part of it is still unasked', async () => {
    const { result, asks, reads, add, onMetaReadFailed } = setupAsks()
    await add(paths)
    const [failing] = asks[0].paths
    await asks[0].answer(asks[0].paths.slice(1))
    expect(result.current.importProgress).toEqual({ done: 0, total: 1 })
    await reads[0].finish({ failed: true })
    expect(reads[0].path).toBe(failing)
    expect(result.current.importProgress).not.toBeNull()
    expect(onMetaReadFailed).not.toHaveBeenCalled()

    for (let i = 1; i < asks.length; i++) await asks[i].answer(asks[i].paths)

    expect(result.current.importProgress).toBeNull()
    expect(onMetaReadFailed).toHaveBeenCalledExactlyOnceWith([expect.any(Object)])
  })

  // A network disk that stops answering used to leave its own import waiting, and no other.
  it('finishes an import on one disk while another disk never answers', async () => {
    const { result, asks, reads, row, add, onMetaReadFailed } = setupAsks()
    await add(paths.map((p) => `/Volumes/NAS${p}`))
    const hung = asks.length
    await add(['/m/a.wav', '/m/b.wav'])
    await asks[hung].answer(['/m/a.wav'])
    expect(row('/m/a.wav').meta.title).toBe('cached /m/a.wav')
    expect(result.current.importProgress).toEqual({ done: 0, total: 1 })
    await reads[0].finish({ failed: true })

    expect(result.current.importProgress).toBeNull()
    expect(onMetaReadFailed).toHaveBeenCalledExactlyOnceWith([expect.any(Object)])
  })

  it('goes on past files the disk never answers about, and still takes a late answer', async () => {
    const { result, asks, reads, row, add, answerFrom } = setupAsks()
    await add(paths)
    const [stuck] = asks
    const unknown = asks[1].paths[0]
    await answerFrom(1, (path) => path !== unknown)
    await reads[0].finish()

    expect(reads[0].path).toBe(unknown)
    expect(result.current.importProgress).toBeNull()
    expect(result.current.tracks.filter((t) => t.loadingMeta).map((t) => t.inputPath)).toEqual(
      stuck.paths,
    )

    await stuck.answer(stuck.paths)
    expect(row(stuck.paths[0]).meta.title).toBe(`cached ${stuck.paths[0]}`)
  })

  it('asks no more at once after a late answer than before it', async () => {
    const { asks, add, underWay } = setupAsks()
    await add(paths)
    await asks[1].answer(asks[1].paths)
    await asks[0].answer(asks[0].paths)

    expect(underWay().length).toBeLessThanOrEqual(32)
  })

  it('keeps the import open while its last files are being asked about', async () => {
    const { result, asks, reads, add, onMetaReadFailed } = setupAsks()
    await add(paths.slice(0, 20))
    await asks[0].answer(asks[0].paths.slice(1))
    await reads[0].finish({ failed: true })
    expect(result.current.importProgress).not.toBeNull()
    expect(onMetaReadFailed).not.toHaveBeenCalled()
    await asks[1].answer(asks[1].paths)

    expect(result.current.importProgress).toBeNull()
    expect(onMetaReadFailed).toHaveBeenCalledExactlyOnceWith([expect.any(Object)])
  })

  it('says nothing of the failures of an import that was cancelled', async () => {
    const { result, asks, reads, add, onMetaReadFailed } = setupAsks()
    await add(paths.slice(0, 20))
    await asks[0].answer(asks[0].paths.slice(1))
    await reads[0].finish({ failed: true })
    act(() => result.current.cancelImport())
    await asks[1].answer(asks[1].paths)

    expect(onMetaReadFailed).not.toHaveBeenCalled()
  })

  it('does not read in its turn a file that was read while it waited', async () => {
    const { result, asks, reads, row, add } = setupAsks()
    await add(paths.slice(0, 8))
    await asks[0].answer([])
    expect(reads).toHaveLength(6)
    act(() => void result.current.refreshChangedTrack(row('/m/7.wav').id))
    for (let i = reads.length - 1; i >= 0; i--) await reads[i].finish()
    for (const read of reads.slice(7)) await read.finish()

    expect(reads.filter((r) => r.path === '/m/7.wav')).toHaveLength(1)
    expect(result.current.importProgress).toBeNull()
  })

  it('counts once a file read twice at the same time', async () => {
    const { result, asks, reads, row, add } = setupAsks()
    await add(['/m/0.wav', '/m/1.wav'])
    await asks[0].answer([])
    act(() => void result.current.refreshChangedTrack(row('/m/0.wav').id))
    for (const read of reads.filter((r) => r.path === '/m/0.wav')) await read.finish()
    expect(result.current.importProgress?.total).toBe(2)
    await reads[1].finish()

    expect(result.current.importProgress).toBeNull()
  })

  // Files reported as changed, and conversions, read a row before its cache answer: it is
  // still a file of the import whose tags could not be read.
  it('reports a file of the import that someone else read and could not', async () => {
    const { result, asks, reads, add, fireChanged, onMetaReadFailed } = setupAsks()
    await add(['/m/0.wav', '/m/1.wav'])
    await act(async () => {
      fireChanged({ changed: ['/m/0.wav'], gone: [] })
      await settle()
    })
    expect(result.current.importProgress).toEqual({ done: 0, total: 1 })
    await asks[0].answer(['/m/1.wav'])
    await reads[0].finish({ failed: true })

    expect(result.current.importProgress).toBeNull()
    expect(onMetaReadFailed).toHaveBeenCalledExactlyOnceWith([expect.any(Object)])
  })

  it('lets the import go on while someone else is still reading one of its files', async () => {
    const { result, reads, row, fireChanged } = setupAsks()
    let over = false
    await act(async () => {
      void result.current.addPaths(['/m/0.wav']).then(() => {
        over = true
      })
      await settle()
    })
    await act(async () => {
      fireChanged({ changed: ['/m/0.wav'], gone: [] })
      await settle()
    })

    expect(reads).toHaveLength(1)
    expect(row('/m/0.wav').loadingMeta).toBe(true)
    expect(over).toBe(true)
  })

  it('writes at once the rows of every scroll step, not only of the last one', async () => {
    const { result, asks, row, add } = setupAsks()
    await add(paths)
    const second = asks[1]
    const seen = ['/m/150.wav', '/m/120.wav', second.paths[0]]
    for (const path of seen) act(() => result.current.prioritizeReads([row(path).id]))
    await asks[0].answer(asks[0].paths)
    for (const [step, path] of seen.entries()) {
      expect(row(path).loadingMeta).toBe(true)
      await asks[2 + step].answer([path])
      expect(row(path).loadingMeta).toBe(false)
    }
  })

  // Opening a playlist puts all of it first: written at once like a row on screen, each call
  // to the cache would re-render the App.
  it('puts the rows of a playlist first without a write for each answer', async () => {
    const { result, asks, row, add } = setupAsks()
    await add(paths)
    act(() => result.current.readNext(['/m/150.wav', '/m/151.wav'].map((p) => row(p).id)))
    const next = asks.length
    await asks[0].answer(asks[0].paths)
    expect(asks[next].paths.slice(0, 2)).toEqual(['/m/150.wav', '/m/151.wav'])
    await asks[next].answer(asks[next].paths)

    expect(row('/m/150.wav').loadingMeta).toBe(true)
  })

  // The App holds a removed row for its undo. The saved edit is used up by the answer, so one
  // still to be written when the row went would come back without it.
  it.each(['before', 'after'] as const)(
    'gives back a removed row with its saved edit, the undo coming %s the next write',
    async (when) => {
      const { result, asks, reads, row, add } = setupAsks()
      const late = '/m/18.wav'
      await add(paths, { [late]: { meta: { ...emptyMetadata(), title: 'Saved' } } })
      await asks[0].answer(asks[0].paths)
      await asks[1].answer(asks[1].paths)
      const held = row(late)
      expect(held.loadingMeta).toBe(true)
      act(() => {
        result.current.holdTracks([held])
        result.current.removeTracks([held.id])
      })
      if (when === 'after')
        await act(async () => {
          await new Promise((r) => setTimeout(r, 1050))
        })
      act(() => result.current.restoreTracks([held], [18]))
      for (const read of reads) await read.finish()

      await waitFor(() => expect(row(late).loadingMeta).toBe(false), { timeout: 2000 })
      expect(row(late).meta.title).toBe('Saved')
      expect(reads).toHaveLength(0)
    },
  )

  // expandPaths reports a loose file, or a folder, at a time, and each report is an import of
  // its own: thousands of them asked the cache at once, with nothing left to put first.
  it('asks about streamed files a few at a time, the ones on screen first', async () => {
    const { result, asks, row, stream, answerFrom, underWay } = setupAsks()
    await stream(paths)
    expect(result.current.tracks).toHaveLength(paths.length)
    expect(underWay().length).toBeLessThanOrEqual(32)
    const next = asks.length
    act(() => result.current.prioritizeReads([row('/m/150.wav').id]))
    expect(asks[next].paths).toEqual(['/m/150.wav'])
    await asks[0].answer(asks[0].paths)
    expect(underWay().length).toBeLessThanOrEqual(33)
    await answerFrom(1)

    expect(asks.flatMap((a) => a.paths).toSorted()).toEqual(paths.toSorted())
    expect(result.current.tracks.every((t) => !t.loadingMeta)).toBe(true)
  })

  it('counts the streamed files as one import', async () => {
    const { result, reads, stream, answerFrom, onMetaReadFailed } = setupAsks()
    await stream(paths.slice(0, 40))
    await answerFrom(0, () => false)
    expect(result.current.importProgress?.total).toBe(40)
    for (let i = 0; i < reads.length; i++) await reads[i].finish({ failed: true })

    expect(result.current.importProgress).toBeNull()
    expect(onMetaReadFailed).toHaveBeenCalledExactlyOnceWith(
      Array(40).fill(expect.objectContaining({ metaReadFailed: true })),
    )
  })

  it('drops the unread rows of a cancelled import even if the disk never answers', async () => {
    const { result } = setupAsks()
    let over = false
    await act(async () => {
      void result.current.addPaths(paths).then(() => {
        over = true
      })
      await settle()
    })
    act(() => result.current.cancelImport())
    await act(settle)

    expect(result.current.tracks).toEqual([])
    expect(over).toBe(true)
  })

  it('drops the unread rows of an open playlist when the list is cleared', async () => {
    const { result } = setupAsks()
    window.api.expandPaths = vi.fn<Api['expandPaths']>(async (files) => files)
    await act(async () => {
      void result.current.openSourcePlaylist(
        [{ path: '/m/0.wav', separator: false, meta: {} }],
        'rekordbox',
      )
      await settle()
    })
    act(() => result.current.clearTracks())

    expect(result.current.tracks).toEqual([])
  })

  it('reads a file the cache holds something unusable for, with its saved edit', async () => {
    const { result, asks, reads, row, add } = setupAsks()
    await add(['/m/0.wav', '/m/1.wav'], {
      '/m/0.wav': { meta: { ...emptyMetadata(), title: 'Saved' } },
    })
    await asks[0].answer(asks[0].paths, {})
    expect(result.current.importProgress).toEqual({ done: 0, total: 2 })
    await reads[0].finish()
    await reads[1].finish()

    expect(result.current.importProgress).toBeNull()
    expect(row('/m/0.wav').meta.title).toBe('Saved')
    expect(row('/m/1.wav').meta.title).toBe('read /m/1.wav')
  })

  it('keeps one row, read once, for a file added again before the cache answered', async () => {
    const { result, asks, reads, add } = setupAsks()
    await add(['/m/0.wav'])
    await add(['/m/0.wav'])
    await asks[0].answer([])
    await reads[0].finish()

    expect(asks).toHaveLength(1)
    expect(reads).toHaveLength(1)
    await waitFor(() =>
      expect(result.current.tracks.map((t) => t.meta.title)).toEqual(['read /m/0.wav']),
    )
  })

  // The cache answer also writes cover thumbnails, so a full disk can make it fail.
  it('reads the files themselves when the cache cannot answer', async () => {
    const { result, reads, add } = setupAsks()
    window.api.readMetaCached = vi
      .fn<Api['readMetaCached']>()
      .mockRejectedValue(new Error('ENOSPC'))
    await add(['/m/0.wav'])
    await reads[0]?.finish()

    await waitFor(() => expect(result.current.tracks[0].meta.title).toBe('read /m/0.wav'))
    expect(result.current.importProgress).toBeNull()
  })
})

// The row takes edits while its file is read, for as long as a network disk needs. The tags
// typed meanwhile already stood over the read; the rest of what the DJ did was lost to it.
describe('useTrackLibrary edits made while the file is read', () => {
  const path = '/m/a.wav'
  const fileArt = { thumbUrl: 'surco://cover/file.jpg', width: 600, height: 600 }
  const picked = { coverUrl: 'blob:picked', coverPath: '/art/picked.jpg', coverRemoved: false }

  function setupRead(
    from: 'cache' | 'file' | 'unreadable',
    {
      replaceLowResCover = false,
      ...over
    }: Partial<MetaRead> & {
      partial?: boolean
      replaceLowResCover?: boolean
    } = {},
  ) {
    let land: () => void = () => {}
    const read = {
      tags: { ...emptyMetadata(), title: 'Tagged', album: 'File album', genre: 'House' },
      duration: 180,
      cover: fileArt,
      foreignTags: [{ name: 'SERATO', value: 'x' }],
      partial: false,
      ...over,
    }
    setApi({
      readMetaCached: vi.fn<Api['readMetaCached']>(() =>
        from === 'cache'
          ? new Promise((resolve) => (land = () => resolve({ [path]: read })))
          : Promise.resolve({}),
      ),
      readMeta: vi.fn<Api['readMeta']>(
        () =>
          new Promise((resolve, reject) => {
            land = () => (from === 'unreadable' ? reject(new Error('unreadable')) : resolve(read))
          }),
      ),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
        replaceLowResCover,
      }),
    )
    const editThenLand = async (
      edit: (row: TrackItem) => Partial<TrackItem>,
      saved?: SessionEdit,
    ): Promise<TrackItem> => {
      await act(async () => {
        void result.current.addPaths([path], saved && { [path]: saved })
        await new Promise((r) => setTimeout(r, 0))
      })
      const row = result.current.tracks[0]
      expect(row.loadingMeta).toBe(true)
      act(() => result.current.updateTrack(row.id, edit(row)))
      await act(async () => {
        land()
        await new Promise((r) => setTimeout(r, 0))
      })
      expect(result.current.tracks[0].loadingMeta).toBe(false)
      return result.current.tracks[0]
    }
    return { result, editThenLand }
  }

  it.each(['cache', 'file'] as const)('keeps a cover picked meanwhile (%s)', async (from) => {
    const { editThenLand } = setupRead(from)
    const row = await editThenLand(() => ({ ...picked, coverPicked: true }))

    expect(row).toMatchObject({ ...picked, coverPicked: true, embeddedCover: fileArt.thumbUrl })
    expect(hasStagedEdits(row)).toBe(true)
  })

  it.each(['cache', 'file'] as const)('keeps the cover removed meanwhile (%s)', async (from) => {
    const { editThenLand } = setupRead(from)
    const row = await editThenLand(() => ({
      coverUrl: undefined,
      coverPath: undefined,
      coverRemoved: true,
    }))

    expect(row.coverRemoved).toBe(true)
    expect(row.coverUrl).toBeUndefined()
  })

  it('takes the cover of the file when the DJ touched something else', async () => {
    const { editThenLand } = setupRead('file')
    const row = await editThenLand(() => ({ outputName: 'Mine' }))

    expect(row).toMatchObject({ coverUrl: fileArt.thumbUrl, outputName: 'Mine' })
  })

  it('keeps a picked cover when the file is read again after changing outside Surco', async () => {
    const { result, editThenLand } = setupRead('file')
    const row = await editThenLand(() => ({ ...picked, coverPicked: true }))
    window.api.readMeta = vi.fn<Api['readMeta']>().mockResolvedValue({
      tags: { ...emptyMetadata(), title: 'New' },
      duration: 180,
      cover: { ...fileArt, thumbUrl: 'surco://cover/new.jpg' },
      foreignTags: [],
    })
    await act(async () => {
      await result.current.refreshChangedTrack(row.id)
    })

    expect(result.current.tracks[0]).toMatchObject({
      ...picked,
      embeddedCover: 'surco://cover/new.jpg',
    })
  })

  // Once an export wrote the pick into the file, the file's art is the pick.
  it('follows the art of a file that already carries the picked cover', async () => {
    const { result, editThenLand } = setupRead('file')
    const row = await editThenLand(() => ({}))
    act(() => result.current.updateTrack(row.id, { coverPicked: true }))
    window.api.readMeta = vi.fn<Api['readMeta']>().mockResolvedValue({
      tags: emptyMetadata(),
      duration: 180,
      cover: { ...fileArt, thumbUrl: 'surco://cover/new.jpg' },
      foreignTags: [],
    })
    await act(async () => {
      await result.current.refreshChangedTrack(row.id)
    })

    expect(result.current.tracks[0].coverUrl).toBe('surco://cover/new.jpg')
  })

  // A row still loading shows no art, so a release clicked on it brings its own. On a row already
  // read the art of the file stays, and the next export would write the release's over it.
  describe('a release clicked before the art of the file was known', () => {
    const release = { coverUrl: 'https://art/release.jpg' }
    const clicked = () => ({
      ...release,
      coverPicked: true,
      matched: true,
      appliedRelease: {
        before: {},
        wrote: {},
        cover: { before: {}, wrote: { url: release.coverUrl } },
      },
    })

    it.each(['cache', 'file'] as const)('leaves the art of the file (%s)', async (from) => {
      const { editThenLand } = setupRead(from)
      const row = await editThenLand(clicked)

      expect(row).toMatchObject({ coverUrl: fileArt.thumbUrl, matched: true })
      expect(row.coverPicked).toBeFalsy()
    })

    it('puts its image on a file with no art', async () => {
      const { editThenLand } = setupRead('file', { cover: null })

      expect(await editThenLand(clicked)).toMatchObject({ ...release, coverPicked: true })
    })

    it.each([
      [true, release.coverUrl],
      [false, fileArt.thumbUrl],
    ])('replaces a small art only when Settings asks for it (%s)', async (replace, shown) => {
      const small = { ...fileArt, width: 200, height: 200 }
      const { editThenLand } = setupRead('file', { cover: small, replaceLowResCover: replace })

      expect((await editThenLand(clicked)).coverUrl).toBe(shown)
    })

    it('leaves a large art though Settings replaces the small ones', async () => {
      const { editThenLand } = setupRead('file', { replaceLowResCover: true })

      expect((await editThenLand(clicked)).coverUrl).toBe(fileArt.thumbUrl)
    })

    it('keeps the cover picked after the release', async () => {
      const { editThenLand } = setupRead('file')

      expect(await editThenLand(() => ({ ...clicked(), ...picked }))).toMatchObject(picked)
    })

    it('replaces the cover saved last session, which was not the one of the file', async () => {
      const { editThenLand } = setupRead('file')
      const row = await editThenLand(clicked, {
        meta: emptyMetadata(),
        coverUrl: 'https://art/saved.jpg',
      })

      expect(row.coverUrl).toBe(release.coverUrl)
    })

    it('replaces the art of the file when the DJ had taken it off', async () => {
      const { editThenLand } = setupRead('file')
      const row = await editThenLand(() => ({ ...clicked(), coverRemoved: true }))

      expect(row.coverUrl).toBe(release.coverUrl)
    })

    it('replaces the saved cover too when the file is only read at the second try', async () => {
      const { result, editThenLand } = setupRead('unreadable')
      const row = await editThenLand(clicked, {
        meta: emptyMetadata(),
        coverUrl: 'https://art/saved.jpg',
      })
      artAppears()
      await act(async () => void (await result.current.rereadTrackMeta(row.id)))

      expect(result.current.tracks[0].coverUrl).toBe(release.coverUrl)
    })

    // The editor waits for the artwork of a row read without it, so a read that fails has to
    // say so or it would wait forever; the next one that lands takes it back.
    it('says the artwork left for later could not be read, until a read lands', async () => {
      const { result, editThenLand } = setupRead('cache', { cover: null, partial: true })
      const row = await editThenLand(clicked)
      window.api.readMeta = vi.fn<Api['readMeta']>().mockRejectedValue(new Error('gone'))
      await act(() => result.current.completeTrackMeta(row.id))
      expect(result.current.tracks[0]).toMatchObject({ metaPartial: true, artUnreadable: true })
      window.api.readMeta = vi.fn<Api['readMeta']>().mockResolvedValue({
        tags: emptyMetadata(),
        duration: 180,
        cover: fileArt,
        foreignTags: [],
      })
      await act(() => result.current.completeTrackMeta(row.id))
      expect(result.current.tracks[0].metaPartial).toBe(false)
      expect(result.current.tracks[0].artUnreadable).toBeFalsy()
    })

    it('waits for the artwork again once a row whose read failed is read again', async () => {
      const { result, editThenLand } = setupRead('cache', { cover: null, partial: true })
      const row = await editThenLand(clicked)
      window.api.readMeta = vi.fn<Api['readMeta']>().mockRejectedValue(new Error('gone'))
      await act(() => result.current.completeTrackMeta(row.id))
      window.api.readMeta = vi.fn<Api['readMeta']>().mockResolvedValue({
        tags: emptyMetadata(),
        duration: 180,
        cover: null,
        foreignTags: [],
      })
      await act(async () => void (await result.current.rereadTrackMeta(row.id)))
      expect(result.current.tracks[0].artUnreadable).toBeFalsy()
    })

    it('leaves the art of the file when the first read left it for later', async () => {
      const { result, editThenLand } = setupRead('cache', { cover: null, partial: true })
      const row = await editThenLand(clicked)
      expect(row.coverUrl).toBe(release.coverUrl)
      window.api.readMeta = vi.fn<Api['readMeta']>().mockResolvedValue({
        tags: emptyMetadata(),
        duration: 180,
        cover: fileArt,
        foreignTags: [],
      })
      await act(() => result.current.completeTrackMeta(row.id))

      expect(result.current.tracks[0]).toMatchObject({
        coverUrl: fileArt.thumbUrl,
        metaPartial: false,
      })
      expect(result.current.tracks[0].coverPicked).toBeFalsy()
    })

    const artAppears = () => {
      window.api.readMeta = vi.fn<Api['readMeta']>().mockResolvedValue({
        tags: emptyMetadata(),
        duration: 180,
        cover: fileArt,
        foreignTags: [],
      })
    }

    it('keeps the release cover restored from last session, chosen with the art in view', async () => {
      const { result, editThenLand } = setupRead('cache', { cover: null, partial: true })
      const { matched, appliedRelease } = clicked()
      const row = await editThenLand(() => ({}), {
        meta: emptyMetadata(),
        ...release,
        coverPicked: true,
        matched,
        appliedRelease,
      })
      artAppears()
      await act(() => result.current.completeTrackMeta(row.id))

      expect(result.current.tracks[0]).toMatchObject({ ...release, metaPartial: false })
    })

    it.each([
      ['clicked before', clicked, {}],
      ['clicked after', () => ({}), clicked()],
    ])(
      'keeps it on a file read without art that is given one later (%s)',
      async (_, before, after) => {
        const { result, editThenLand } = setupRead('file', { cover: null })
        const row = await editThenLand(before)
        act(() => result.current.updateTrack(row.id, after))
        artAppears()
        await act(async () => void (await result.current.refreshChangedTrack(row.id)))

        expect(result.current.tracks[0]).toMatchObject({
          ...release,
          embeddedCover: fileArt.thumbUrl,
        })
      },
    )

    // Surco closed with the art still unknown: taken for a chosen cover on reopening, the next
    // export wrote it over the art of the file.
    describe('when Surco reopens before the art was known', () => {
      const savedBy = async (from: 'cache' | 'unreadable'): Promise<SessionEdit> => {
        const { result, editThenLand } = setupRead(from, { cover: null, partial: true })
        await editThenLand(clicked)
        const saved = JSON.parse(JSON.stringify(sessionEdits(result.current.tracks)))[path]
        cleanup()
        return saved
      }

      it.each([
        ['cache', 'cache'],
        ['cache', 'file'],
        ['unreadable', 'file'],
      ] as const)('leaves the art of the file (%s, then %s)', async (first, then) => {
        const saved = await savedBy(first)
        expect(saved.coverUrl).toBe(release.coverUrl)
        const row = await setupRead(then).editThenLand(() => ({}), saved)

        expect(row).toMatchObject({ coverUrl: fileArt.thumbUrl, matched: true })
        expect([row.coverPath, row.coverPicked, row.releasedUnread]).toEqual([
          undefined,
          undefined,
          undefined,
        ])
      })

      it('leaves the art of the file when it is again left for later', async () => {
        const saved = await savedBy('cache')
        const { result, editThenLand } = setupRead('cache', { cover: null, partial: true })
        const row = await editThenLand(() => ({}), saved)
        expect(row.coverUrl).toBe(release.coverUrl)
        artAppears()
        await act(() => result.current.completeTrackMeta(row.id))

        expect(result.current.tracks[0].coverUrl).toBe(fileArt.thumbUrl)
      })

      it.each([
        ['whole', fileArt, false],
        ['light', null, true],
      ])('leaves the art of a row a playlist had already read (%s)', async (_, cover, partial) => {
        const saved = await savedBy('cache')
        const { result } = setupRead('file')
        window.api.expandPaths = async (files) => files
        window.api.readMetaLight = vi.fn<Api['readMetaLight']>().mockResolvedValue({
          tags: emptyMetadata(),
          duration: 180,
          cover,
          foreignTags: [],
          partial,
        })
        await act(async () => {
          await result.current.openSourcePlaylist(
            [{ path, separator: false, meta: {} }],
            'rekordbox',
          )
        })
        await waitFor(() => expect(result.current.tracks[0].loadingMeta).toBe(false))
        await act(() => result.current.addPaths([path], { [path]: saved }))
        artAppears()
        await act(() => result.current.completeTrackMeta(result.current.tracks[0].id))

        expect(result.current.tracks[0]).toMatchObject({
          inFiles: true,
          matched: true,
          coverUrl: fileArt.thumbUrl,
        })
      })

      // The file has no picture, so the export takes Music's from its own file: sent to the audio
      // file for it, it ended with no cover while the row showed one.
      it.each([
        ['clicked now', 'before the read'],
        ['saved', 'before the read'],
        ['saved', 'over the row read'],
      ])(
        'leaves the art Music holds, with the file it comes from (%s, %s)',
        async (cover, when) => {
          const saved = cover === 'saved' ? await savedBy('cache') : undefined
          const { result } = setupRead('file')
          window.api.expandPaths = async (files) => files
          let land: () => void = () => {}
          window.api.readMeta = vi.fn<Api['readMeta']>(
            () =>
              new Promise((resolve) => {
                land = () =>
                  resolve({ tags: emptyMetadata(), duration: 180, cover: null, foreignTags: [] })
              }),
          )
          const music = { coverUrl: 'surco://cover/music.jpg', coverPath: '/art/music.jpg' }
          await act(async () => {
            if (saved && when === 'before the read')
              result.current.seedRestoredEdits({ [path]: saved })
            await result.current.openSourcePlaylist(
              [{ path, separator: false, meta: music }],
              'appleMusic',
            )
          })
          if (!saved) act(() => result.current.updateTrack(result.current.tracks[0].id, clicked()))
          await act(async () => land())
          await waitFor(() => expect(result.current.tracks[0].loadingMeta).toBe(false))
          if (when === 'over the row read')
            await act(() => result.current.addPaths([path], saved && { [path]: saved }))

          expect(coverSourceOf(result.current.tracks[0])).toEqual(music)
          expect(result.current.tracks[0].matched).toBe(true)
        },
      )

      it('keeps the release on a file with no art', async () => {
        const saved = await savedBy('cache')
        const row = await setupRead('file', { cover: null }).editThenLand(() => ({}), saved)

        expect(row).toMatchObject({ ...release, coverPicked: true })
      })

      it('keeps the release over a small art when Settings asks for it', async () => {
        const saved = await savedBy('cache')
        const { editThenLand } = setupRead('file', {
          cover: { ...fileArt, width: 200, height: 200 },
          replaceLowResCover: true,
        })

        expect((await editThenLand(() => ({}), saved)).coverUrl).toBe(release.coverUrl)
      })

      it('keeps a cover picked while the reopened row loads', async () => {
        const saved = await savedBy('cache')
        const row = await setupRead('file').editThenLand(
          () => ({ ...picked, coverPicked: true }),
          saved,
        )

        expect(row).toMatchObject({ ...picked, coverPicked: true })
      })

      it('leaves the art when another release is clicked while the reopened row loads', async () => {
        const saved = await savedBy('cache')
        const other = 'https://art/other.jpg'
        const row = await setupRead('file').editThenLand(
          () => ({
            coverUrl: other,
            coverPicked: true,
            matched: true,
            appliedRelease: { before: {}, wrote: {}, cover: { before: {}, wrote: { url: other } } },
          }),
          saved,
        )

        expect(row.coverUrl).toBe(fileArt.thumbUrl)
      })
    })

    it('leaves the art of a file that could only be read at the second try', async () => {
      const { result, editThenLand } = setupRead('unreadable')
      const row = await editThenLand(clicked)
      window.api.readMeta = vi.fn<Api['readMeta']>().mockResolvedValue({
        tags: emptyMetadata(),
        duration: 180,
        cover: fileArt,
        foreignTags: [],
      })
      await act(async () => void (await result.current.rereadTrackMeta(row.id)))

      expect(result.current.tracks[0].coverUrl).toBe(fileArt.thumbUrl)
    })
  })

  // Field by field, two matches mixed: the release picked by hand came back marked as found by
  // Surco, with the confidence of the other.
  describe('a match saved last session', () => {
    const saved: SessionEdit = {
      meta: { ...emptyMetadata(), title: 'Saved' },
      matched: true,
      autoMatched: true,
      matchConfidence: 0.9,
      matchProvider: 'discogs',
      handEdited: true,
      appliedRelease: { before: {}, wrote: { title: 'Saved' } },
    }

    it.each(['cache', 'unreadable'] as const)(
      'gives way whole to a release picked meanwhile (%s)',
      async (from) => {
        const appliedRelease = { before: {}, wrote: { title: 'Now' } }
        const { editThenLand } = setupRead(from)
        const row = await editThenLand(
          () => ({ matched: true, matchProvider: 'bandcamp', appliedRelease }),
          saved,
        )

        expect(row).toMatchObject({ matched: true, matchProvider: 'bandcamp', appliedRelease })
        expect([row.autoMatched, row.matchConfidence, row.handEdited]).toEqual([
          undefined,
          undefined,
          undefined,
        ])
      },
    )

    it.each([
      [
        'one track',
        (r: ReturnType<typeof setupRead>['result'], row: TrackItem) =>
          r.current.updateTrack(row.id, clearedTrackPatch(row)),
      ],
      [
        'several tracks',
        (r: ReturnType<typeof setupRead>['result'], row: TrackItem) =>
          r.current.clearExtrasTracks([row.id]),
      ],
    ])('goes when %s are cleared meanwhile', async (_, clear) => {
      const { result, editThenLand } = setupRead('file')
      const row = await editThenLand((t) => {
        clear(result, t)
        return {}
      }, saved)

      expect(row.metaCleared).toBe(true)
      for (const field of [
        row.matched,
        row.autoMatched,
        row.handEdited,
        row.matchConfidence,
        row.appliedRelease,
      ])
        expect(field).toBeFalsy()
    })

    // The sweep leaves a doubtful match for the DJ to judge: nothing is applied to the row, and a
    // row already matched or typed on is never given one, so it goes.
    const review = (): Partial<TrackItem> => ({
      matchConfidence: 0.4,
      matchReview: true,
      reviewMatch: {} as TrackItem['reviewMatch'],
    })
    const reviewOf = (row: TrackItem) => [!!row.matchReview, row.reviewMatch, row.matchConfidence]

    it.each(['cache', 'unreadable'] as const)(
      'stays, without the suggestion the sweep left meanwhile (%s)',
      async (from) => {
        const row = await setupRead(from).editThenLand(review, saved)

        const { matched, autoMatched, matchProvider, handEdited, appliedRelease } = saved
        expect(row).toMatchObject({
          matched,
          autoMatched,
          matchProvider,
          handEdited,
          appliedRelease,
        })
        expect(reviewOf(row)).toEqual([false, undefined, 0.9])
      },
    )

    it.each([{ matched: true }, { autoMatched: true }, { handEdited: true }])(
      'takes the suggestion off a row saved with %o and no confidence',
      async (mark) => {
        const { meta } = saved
        const row = await setupRead('file').editThenLand(review, { meta, ...mark })

        expect(reviewOf(row)).toEqual([false, undefined, undefined])
      },
    )

    it('leaves the confidence of a release picked meanwhile, not the saved one', async () => {
      const row = await setupRead('file').editThenLand(
        () => ({
          ...review(),
          matched: true,
          appliedRelease: { before: {}, wrote: { title: 'Now' } },
        }),
        saved,
      )

      expect(row.matchConfidence).toBe(0.4)
    })

    it('leaves the suggestion on a row saved with neither a match nor a hand edit', async () => {
      const row = await setupRead('file').editThenLand(review, { meta: saved.meta })

      expect(reviewOf(row)).toEqual([true, {}, 0.4])
    })

    it('stays when only a field was typed meanwhile', async () => {
      const { editThenLand } = setupRead('file')
      const { handEdited: _, ...found } = saved
      const row = await editThenLand(
        (t) => ({ meta: { ...t.meta, album: 'Typed' }, handEdited: true }),
        found,
      )

      expect(row).toMatchObject({
        matched: true,
        autoMatched: true,
        matchConfidence: 0.9,
        handEdited: true,
        meta: { title: 'Saved', album: 'Typed' },
      })
    })
  })

  it('leaves empty a track cleared meanwhile, the tags only the file has included', async () => {
    const { editThenLand } = setupRead('file')
    const row = await editThenLand(clearedTrackPatch)

    expect(row.meta).toMatchObject({ title: '', album: '', genre: '' })
    expect(row).toMatchObject({ metaCleared: true, foreignRemoved: ['SERATO'] })
    expect(row.coverUrl).toBeUndefined()
  })

  it.each(['cache', 'file'] as const)(
    'keeps what was done meanwhile over the edits saved last session (%s)',
    async (from) => {
      const dial = (targetLufs: number): NormalizeConfig => ({
        mode: 'loudness',
        targetLufs,
        truePeakDb: -1,
        peakDb: -1,
      })
      const { editThenLand } = setupRead(from)
      const row = await editThenLand(
        () => ({
          ...picked,
          coverPicked: true,
          normalize: dial(-9),
          trim: { startSec: 2 },
          outputName: 'Now',
          playlists: { rekordbox: { targets: [{ id: 'now', name: 'Now' }], base: [] } },
        }),
        {
          meta: { ...emptyMetadata(), title: 'Saved' },
          coverUrl: 'https://art/saved.jpg',
          normalize: dial(-14),
          declick: { mode: 'strong', noise: 'off' },
          trim: { startSec: 1 },
          outputName: 'Before',
          playlists: { rekordbox: { targets: [{ id: 'old', name: 'Old' }], base: [] } },
        },
      )

      expect(row).toMatchObject({
        ...picked,
        meta: { title: 'Saved' },
        normalize: dial(-9),
        declick: { mode: 'strong', noise: 'off' },
        trim: { startSec: 2 },
        outputName: 'Now',
        playlists: { rekordbox: { targets: [{ id: 'now' }] } },
      })
    },
  )

  // Another version's playlists are staged by Surco, not by the DJ, whose saved pick stands.
  it('restores the saved playlists over the ones Surco lent meanwhile', async () => {
    const { editThenLand } = setupRead('file')
    const row = await editThenLand(
      () => ({
        copyPlaylistsFilled: ['rekordbox'],
        playlists: { rekordbox: { targets: [{ id: 'lent', name: 'Lent' }], base: [] } },
      }),
      {
        meta: emptyMetadata(),
        playlists: { rekordbox: { targets: [{ id: 'old', name: 'Old' }], base: [] } },
      },
    )

    expect(row.playlists?.rekordbox?.targets).toEqual([{ id: 'old', name: 'Old' }])
  })

  it('keeps what was done meanwhile over the saved edits when the file cannot be read', async () => {
    const { editThenLand } = setupRead('unreadable')
    const row = await editThenLand(() => ({ ...picked, coverPicked: true, outputName: 'Now' }), {
      meta: emptyMetadata(),
      coverUrl: 'https://art/saved.jpg',
      outputName: 'Before',
    })

    expect(row).toMatchObject({ ...picked, outputName: 'Now', metaReadFailed: true })
  })
})

// While an import runs, what the cache answered waits up to a second to be written. A reader
// that takes the row in that second sees one whose tags were never read.
describe('useTrackLibrary a row whose cached tags are still to be written', () => {
  const cachedRead = (over: object = {}) => ({
    tags: { ...emptyMetadata(), title: 'Old', album: 'Old album' },
    duration: 180,
    cover: null,
    foreignTags: [],
    partial: false,
    ...over,
  })

  // The first answer is written at once and opens the window; the second is caught inside it.
  async function setupWaiting(over: object = {}, fromPlaylist = false) {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    const answers: (() => void)[] = []
    const reads: ((title: string) => void)[] = []
    const { fireChanged } = setApi({
      readMetaCached: vi.fn<Api['readMetaCached']>(
        (rows) =>
          new Promise((resolve) => {
            answers.push(() =>
              resolve(Object.fromEntries(rows.map((r) => [r.path, cachedRead(over)]))),
            )
          }),
      ),
      readMeta: vi.fn<Api['readMeta']>(
        () =>
          new Promise((resolve) => {
            reads.push((title) =>
              resolve(cachedRead({ tags: { ...emptyMetadata(), title, album: title } })),
            )
          }),
      ),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    const tick = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
    const paths = Array.from({ length: 200 }, (_, i) => `/m/${i}.wav`)
    act(() => {
      if (fromPlaylist)
        void result.current.openSourcePlaylist(
          paths.map((path) => ({ path, separator: false, meta: {} })),
          'rekordbox',
        )
      else void result.current.addPaths(paths)
    })
    await tick()
    const opening = answers.length
    for (const answer of answers.slice()) answer()
    await tick()
    for (const answer of answers.slice(opening)) answer()
    await tick()
    const cached = vi.mocked(window.api.readMetaCached).mock.calls[opening][0][0].path
    const row = () => {
      const found = result.current.tracks.find((t) => t.inputPath === cached)
      if (!found) throw new Error('the row is gone')
      return found
    }
    expect(row().loadingMeta).toBe(true)
    return { result, reads, fireChanged, tick, cached, row }
  }

  it('takes the new tags of a file reported as changed, not the cached ones as if typed', async () => {
    const { reads, fireChanged, tick, cached, row } = await setupWaiting()
    act(() => fireChanged({ changed: [cached], gone: [] }))
    await tick()
    reads[0]('New')
    await tick()

    expect(row().meta).toMatchObject({ title: 'New', album: 'New' })
    expect(hasStagedEdits(row())).toBe(false)
  })

  it('reads the rest of a light row that was opened', async () => {
    const { result, reads, tick, row } = await setupWaiting({ partial: true })
    act(() => void result.current.completeTrackMeta(row().id))
    await tick()

    expect(reads).toHaveLength(1)
  })

  it('reads the rest of the light rows that were selected', async () => {
    const { result, reads, tick, row } = await setupWaiting({ partial: true })
    act(() => result.current.completeTracksMeta([row().id]))
    await tick()

    expect(reads).toHaveLength(1)
  })

  it('restores the saved edit of a playlist row that a reopened session brings to Files', async () => {
    const { result, tick, cached, row } = await setupWaiting({}, true)
    const meta = { ...emptyMetadata(), title: 'Saved' }
    act(() => void result.current.addPaths([cached], { [cached]: { meta } }))
    await tick(2000)

    expect(row()).toMatchObject({ inFiles: true, meta: { title: 'Saved' } })
  })

  it('fills the gaps of a row when its rekordbox playlist opens', async () => {
    const { result, tick, cached, row } = await setupWaiting()
    act(() => {
      void result.current.openSourcePlaylist(
        [{ path: cached, separator: false, meta: { bpm: '128' } }],
        'rekordbox',
        { fillLoaded: true },
      )
    })
    await tick()

    expect(row().meta).toMatchObject({ title: 'Old', bpm: '128' })
  })
})

// Music lends its art to a file with none, and the row then differs from the file. Taken for an edit
// of the DJ's, it used up the edit saved last session without applying it.
describe('useTrackLibrary a saved edit over a loaded row that shows the art of Music', () => {
  const path = '/m/a.wav'
  const music = { coverUrl: 'surco://cover/music.jpg', coverPath: '/art/music.jpg' }
  const release = 'https://art/release.jpg'

  async function join(saved: SessionEdit, before: Partial<TrackItem> = {}): Promise<TrackItem> {
    setApi({
      expandPaths: async (files: string[]) => files,
      readMeta: vi.fn<Api['readMeta']>().mockResolvedValue({
        tags: { ...emptyMetadata(), title: 'Tagged' },
        duration: 180,
        cover: null,
        foreignTags: [],
      }),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    await act(async () => {
      await result.current.openSourcePlaylist(
        [{ path, separator: false, meta: music }],
        'appleMusic',
      )
    })
    await waitFor(() => expect(result.current.tracks[0].loadingMeta).toBe(false))
    expect(result.current.tracks[0]).toMatchObject({ ...music, embeddedCover: music.coverUrl })
    act(() => result.current.updateTrack(result.current.tracks[0].id, before))
    await act(() => result.current.addPaths([path], { [path]: saved }))
    expect(result.current.tracks[0].inFiles).toBe(true)
    return result.current.tracks[0]
  }
  const meta = { ...emptyMetadata(), title: 'Saved' }

  it('applies the saved tags and leaves the art', async () => {
    const row = await join({ meta })

    expect(row.meta.title).toBe('Saved')
    expect(coverSourceOf(row)).toEqual(music)
  })

  it('exports the saved release cover, not the file of the art of Music', async () => {
    const row = await join({ meta, coverUrl: release, coverPicked: true })

    expect(coverSourceOf(row)).toEqual({ coverUrl: release, coverPath: undefined })
  })

  it('exports no cover when the saved edit took it off', async () => {
    const row = await join({ meta, coverRemoved: true })

    expect(row.coverRemoved).toBe(true)
    expect(coverSourceOf(row)).toEqual({ coverUrl: undefined, coverPath: undefined })
  })

  it.each([
    ['another', { coverUrl: 'blob:picked', coverPath: '/art/picked.jpg' }],
    ['the one of Music', music],
  ])('leaves a row whose cover the DJ picked as it is (%s)', async (_, cover) => {
    const row = await join({ meta }, { ...cover, coverPicked: true })

    expect(row).toMatchObject({ ...cover, meta: { title: 'Tagged' } })
  })

  it('leaves a row with a cover other than the art of Music as it is', async () => {
    const lent = { coverUrl: 'surco://cover/copy.jpg', coverPath: '/art/copy.jpg' }

    expect(await join({ meta }, lent)).toMatchObject({ ...lent, meta: { title: 'Tagged' } })
  })

  it('exports the saved cover file when its preview could not be made', async () => {
    const row = await join({ meta, coverPath: '/art/saved.jpg', coverPicked: true })

    expect(coverSourceOf(row).coverPath).toBe('/art/saved.jpg')
  })

  it('leaves a row whose tags were edited as it is', async () => {
    const edited = { ...emptyMetadata(), title: 'Typed' }

    expect((await join({ meta }, { meta: edited })).meta.title).toBe('Typed')
  })
})

describe('useTrackLibrary a row removed before its file was read', () => {
  function setupRemoved() {
    let land: () => void = () => {}
    setApi({
      readMeta: vi.fn<Api['readMeta']>(
        () =>
          new Promise((resolve) => {
            land = () =>
              resolve({
                tags: { ...emptyMetadata(), title: 'Tagged', album: 'File' },
                duration: 1,
                cover: null,
                foreignTags: [],
              })
          }),
      ),
    })
    const { result } = renderHook(() =>
      useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      }),
    )
    return async (edit: (row: TrackItem) => Partial<TrackItem>, saved?: SessionEdit) => {
      await act(() => result.current.addPaths(['/m/a.wav'], saved && { '/m/a.wav': saved }))
      const { id } = result.current.tracks[0]
      act(() => result.current.updateTrack(id, edit(result.current.tracks[0])))
      const removed = [...result.current.tracks]
      act(() => result.current.removeTracks([id]))
      act(() => {
        if (saved) result.current.seedRestoredEdits({ '/m/a.wav': saved })
        result.current.restoreTracks(removed)
      })
      await act(async () => {
        land()
        await new Promise((r) => setTimeout(r, 0))
      })
      await waitFor(() => expect(result.current.tracks[0].loadingMeta).toBe(false))
      return result.current.tracks[0]
    }
  }

  it('keeps what was typed on it when it is put back', async () => {
    const editRemoveAndPutBack = setupRemoved()
    const row = await editRemoveAndPutBack(({ meta }) => ({ meta: { ...meta, album: 'Typed' } }))

    expect(row.meta).toMatchObject({ title: 'Tagged', album: 'Typed' })
  })

  it('keeps the cut, name and playlists set before it left over the edits saved last session', async () => {
    const editRemoveAndPutBack = setupRemoved()
    const now = { rekordbox: { targets: [{ id: 'now', name: 'Now' }], base: [] } }
    const before = { rekordbox: { targets: [{ id: 'old', name: 'Old' }], base: [] } }
    const row = await editRemoveAndPutBack(
      () => ({ trim: { startSec: 2 }, outputName: 'Now', playlists: now }),
      {
        meta: { ...emptyMetadata(), title: 'Saved' },
        trim: { startSec: 1 },
        outputName: 'Before',
        playlists: before,
      },
    )

    expect(row).toMatchObject({
      trim: { startSec: 2 },
      outputName: 'Now',
      playlists: now,
      meta: { title: 'Saved' },
    })
  })
})

// A selection of a big rekordbox playlist, or a library retagged elsewhere, brings thousands of
// full reads. Each reply lands in its own task and wrote the crate on its own, which re-rendered
// the whole App once per file.
describe('useTrackLibrary writes while many loaded rows are read again', () => {
  const COUNT = 60
  const paths = Array.from({ length: COUNT }, (_, i) => `/m/${i}.wav`)

  async function setupLoaded(partial: boolean) {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    const answer = { duration: 180, cover: null, foreignTags: [] }
    const light = { ...answer, tags: { ...emptyMetadata(), title: 'Old' }, partial }
    const pending: { path: string; land: (failed?: boolean) => void }[] = []
    const { fireChanged } = setApi({
      readMetaCached: vi.fn<Api['readMetaCached']>(async (rows) =>
        Object.fromEntries(rows.map((r) => [r.path, light])),
      ),
      readMeta: vi.fn<Api['readMeta']>(
        (path) =>
          new Promise((resolve) => {
            pending.push({
              path,
              land: (failed = false) =>
                resolve({
                  ...answer,
                  tags: { ...emptyMetadata(), title: 'New' },
                  ...(failed && { failed: true as const }),
                }),
            })
          }),
      ),
    })
    let renders = 0
    const { result } = renderHook(() => {
      renders++
      return useTrackLibrary({
        setSelection: vi.fn(),
        onForget: vi.fn(),
        onRemove: vi.fn(),
        onClear: vi.fn(),
        onMetaLoaded: vi.fn(),
        onDuplicatesSkipped: vi.fn(),
        onNoAudioFound: vi.fn(),
        onMetaReadFailed: vi.fn(),
      })
    })
    const settle = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
    await act(async () => {
      void result.current.addPaths(paths)
      await vi.advanceTimersByTimeAsync(3000)
    })
    expect(result.current.tracks.every((t) => !t.loadingMeta && !!t.metaPartial === partial)).toBe(
      true,
    )
    // Outside act: act folds the renders together whatever the hook does.
    const landAll = async () => {
      while (pending.length > 0) {
        pending.shift()?.land()
        await vi.advanceTimersByTimeAsync(10)
      }
    }
    const ids = result.current.tracks.map((t) => t.id)
    return { result, ids, pending, fireChanged, landAll, settle, renders: () => renders }
  }

  it('writes a big selection about once a second', async () => {
    const { result, ids, landAll, settle, renders } = await setupLoaded(true)
    const before = renders()
    act(() => result.current.completeTracksMeta(ids))
    await landAll()
    await settle(1100)

    expect(result.current.tracks.every((t) => !t.metaPartial)).toBe(true)
    expect(renders() - before).toBeLessThanOrEqual(4)
  })

  it('writes the files changed on disk about once a second', async () => {
    const { result, fireChanged, landAll, settle, renders } = await setupLoaded(false)
    const before = renders()
    act(() => fireChanged({ changed: paths, gone: [] }))
    await settle(0)
    await landAll()
    await settle(1100)

    expect(result.current.tracks.every((t) => t.meta.title === 'New')).toBe(true)
    expect(renders() - before).toBeLessThanOrEqual(4)
  })

  // A conversion awaits the row and then reads it back: a write still held for the batch would
  // convert it without its foreign tags or its own art.
  it('has the row whole for who awaits it, though its read came with a big selection', async () => {
    const { result, ids, pending, settle } = await setupLoaded(true)
    act(() => result.current.completeTracksMeta(ids))
    await settle(0)
    pending.shift()?.land()
    await settle(0)
    const next = pending[0]
    const id = result.current.tracks.find((t) => t.inputPath === next.path)?.id as string
    let whole: boolean | undefined
    await act(async () => {
      const awaited = result.current.completeTrackMeta(id).then(() => {
        whole = !result.current.tracksRef.current.find((t) => t.id === id)?.metaPartial
      })
      next.land()
      await awaited
    })

    expect(whole).toBe(true)
  })

  // Every row read rebuilds the list of rows still to read, and a row whose file does not answer
  // was asked for again each time, ahead of the ones that do.
  it('asks once for a selected row whose read fails, until it is selected again', async () => {
    const { result, ids, pending, settle } = await setupLoaded(true)
    const [bad, good] = ids
    act(() => result.current.completeTracksMeta([bad, good]))
    await settle(0)
    const { path } = pending[0]
    pending.shift()?.land(true)
    await settle(0)
    pending.shift()?.land()
    await settle(100)
    act(() => result.current.completeTracksMeta([bad]))
    await settle(0)
    expect(pending).toHaveLength(0)

    act(() => result.current.completeTracksMeta([]))
    act(() => result.current.completeTracksMeta([bad]))
    await settle(0)
    expect(pending.map((p) => p.path)).toEqual([path])
  })

  // The covers of the rows on screen are read before any click: one that failed while the disk
  // woke left the editor without the file's cover and tags once the row was selected.
  it('reads a row just selected even when reading its cover on screen had failed', async () => {
    const { result, ids, pending, settle } = await setupLoaded(true)
    act(() => result.current.readCoversOnScreen([ids[0]], []))
    await settle(0)
    const { path } = pending[0]
    pending.shift()?.land(true)
    await settle(0)
    act(() => result.current.completeTracksMeta([ids[0]]))
    await settle(0)
    expect(pending.map((p) => p.path)).toEqual([path])
  })
})
