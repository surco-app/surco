import type React from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { fromLegacy } from '../../../shared/sessionLegacy'
import { isFrom, withPrograms } from '../../../shared/trackOrigin'
import type {
  AppleMusicTrackMeta,
  BakedDials,
  MetaRead,
  PlaylistSource,
  ProcessProgress,
  ReviewedFileUpdate,
  ReviewRawFields,
  SessionBaked,
  SessionEdit,
  SourcePlaylistEntry,
  SourcePreview,
  TrackMetadata,
} from '../../../shared/types'
import { appleMusicFillPatch, fillFromAppleMusic } from '../lib/appleMusicFill'
import { createPriorityLimit } from '../lib/concurrency'
import { trackSignature, withSignatureCover, withSignatureMeta } from '../lib/dirty'
import { diskOf } from '../lib/diskOf'
import { otherLength, replacedAudioPatch } from '../lib/export'
import { parseFileName } from '../lib/filename'
import { REVIEW_WRITE_FIELDS } from '../lib/incompleteReview'
import { diskMeta } from '../lib/listReviewEntries'
import { movedTrack } from '../lib/movedTrack'
import { newTrackPaths } from '../lib/newTracks'
import { trackIdOfKey } from '../lib/playlistView'
import {
  artOverRelease,
  clearedUnread,
  coverOver,
  mergeReadMeta,
  originUnder,
  restoredUnder,
} from '../lib/readMerge'
import { withReviewedFields } from '../lib/reviewedFields'
import { searchFromTags } from '../lib/search'
import type { Selection } from '../lib/selection'
import { hasStagedEdits } from '../lib/sessionEdits'
import { SOURCE_PROGRAMS } from '../lib/sourcePrograms'
import { mergedOrigin, patchedTrack } from '../lib/trackPrograms'
import type { TrackItem } from '../types'
import { clearMaximizedSection } from './useEditorSections'
import { useStableCallback } from './useStableCallback'

const AUDIO_EXT = /\.(wav|flac|aif|aiff|mp3|m4a|mp4|aac|ogg|oga|opus)$/i

// Cap on tracks read in parallel when files are dropped: each spawns taglib +
// ffprobe, so an unbounded drop of a full crate would flood the main process.
const READ_CONCURRENCY = 6

// How many files the disk cache is asked about in one call, and how many calls a disk has
// under way. A network disk answered one file every 28 ms. Two calls, so one file the disk
// never answers about does not stop the rest. The rows that come on screen do not wait for
// either: they are asked about on their own, ahead of these.
const CACHE_BATCH = 16
const ASKS_PER_DISK = 2

// How long finished metadata reads wait to be written to the crate together. Short enough
// that a row's tags land with no visible lag, long enough to fold a burst of replies.
const META_FLUSH_MS = 50
// The same while an import reads: each write re-renders the whole App and recounts the
// library, and at one every 50 ms a first read of 8,000 files was bound by the renders.
const IMPORT_FLUSH_MS = 1000

function newTrack(path: string): TrackItem {
  const { fileName, artist, title, query } = parseFileName(path)
  return {
    id: crypto.randomUUID(),
    inputPath: path,
    fileName,
    query,
    status: 'idle',
    listLabel: title || fileName,
    meta: {
      title,
      artist,
      album: '',
      albumArtist: '',
      year: '',
      genre: '',
      grouping: '',
      comment: '',
      trackNumber: '',
      discNumber: '',
      bpm: '',
      key: '',
      publisher: '',
      catalogNumber: '',
      remixArtist: '',
    },
  }
}

function listedIn(listed: ReadonlySet<string>, t: TrackItem): boolean {
  return (
    listed.has(t.inputPath.normalize('NFC')) ||
    (!!t.outputPath && listed.has(t.outputPath.normalize('NFC'))) ||
    (t.movedFrom ?? []).some((p) => listed.has(p.normalize('NFC')))
  )
}

function patchedRow(rows: TrackItem[], id: string, patch: Partial<TrackItem>): TrackItem[] {
  const row = rows.find((t) => t.id === id)
  if (!row) return rows
  const next = patchedTrack(row, patch)
  return next === row ? rows : rows.map((t) => (t === row ? next : t))
}

// The part of the running imports that is on one disk. Each disk is asked, counted and ended
// on its own: one that stopped answering holds back nothing that is on another.
interface DiskImport {
  key: string
  // The calls to the cache under way, oldest first. The ones for rows on screen are not among
  // them: one that never answered would hold the import open with nothing left to overtake it.
  asks: Set<symbol>
  done: number
  total: number
  failed: Set<string>
}

// A row whose tags an import has still to bring.
interface PendingRow {
  base: TrackItem
  disk: DiskImport
  asked?: boolean
  // Selected or on screen: written as soon as the cache gives its tags.
  watched?: boolean
  counted?: boolean
  reading?: boolean
  // Tells the addPaths that made the row that the cache has nothing more to say about it.
  onAnswered?: () => void
}

export interface LeftRow {
  id: string
  at: number
}

interface Params {
  // The library owns the selection consequences of its operations (deselect on remove,
  // id swap on start-over, first-track pick on import) through App's setter.
  setSelection: React.Dispatch<React.SetStateAction<Selection>>
  // Per-track registry cleanup, kept in App where the registries live: forget fires
  // when a row is rebuilt in place (start over), remove when a row leaves the list,
  // clear when the whole list does.
  onForget: (id: string, rebuiltAs: string) => void
  // The whole departing batch at once, not one call per row: freeing a shared cover blob
  // is a decision about the batch as a whole (see revokeDisplacedCovers). A lone removal
  // is simply a batch of one.
  onRemove: (tracks: TrackItem[]) => void
  // Every row that leaves the list, whoever takes it out and even in the middle of an import, with
  // the place it had: whoever counts places in the list has to hear of each one.
  onLeave?: (left: LeftRow[]) => void
  onClear: (tracks: TrackItem[]) => void
  // Fired once a fresh import's metadata read lands, with the read-merged track —
  // App gates the auto-match opt-in on it.
  onMetaLoaded: (track: TrackItem) => void
  // How many dropped/picked audio files were already in the list and skipped, so App
  // can tell the user instead of the silent no-op a re-dragged folder used to be.
  onDuplicatesSkipped: (count: number) => void
  // Fired when a user-initiated drop/pick carried no audio at all, so App can say so
  // instead of the drop being a total no-op. The same silence also covered a failed
  // stat() — a denied permission, a dropped network mount, a broken alias all collapse
  // to zero paths in expand.ts — leaving "there is nothing here" indistinguishable from
  // "I could not read it".
  onNoAudioFound: () => void
  // The rows of a finished import batch that failed their metadata read, so App can
  // say so — those rows silently showing only file-name data used to read as "this
  // file has no tags" when the real tags were just unreadable.
  onMetaReadFailed: (rows: TrackItem[]) => void
  // How many rows of an open playlist went because the background check found their files
  // gone, so App can count them with the ones missing when the playlist opens.
  onSourceFilesGone?: (count: number) => void
  // A row's cut went because its file was replaced by audio of another length.
  onTrimReplaced?: (id: string) => void
  // The Music tracks of a playlist being opened whose files the disk lacks, with those files.
  // Gives the ones Music has at a new file: the playlist is read again, so they are not missing.
  onMusicFilesGone?: (tracks: { persistentId: string; path: string }[]) => Promise<string[]>
  // Fired once per addPaths call with the deduped batch of genuinely new paths, right
  // after they're known and before their metadata reads resolve — App's hook for seeding
  // the disk-cached quality/clipping verdicts (seedCachedAnalyses) in one round trip so
  // the list shows them immediately instead of waiting on each track's own lazy probe.
  onPathsAdded?: (paths: string[]) => void
  filesOpen?: boolean
  // The setting that lets a release replace a small cover the file carries.
  replaceLowResCover?: boolean
}

// Tracks that appeared in a watched folder after it was loaded, waiting on the user to
// confirm. root is the folder they live under (its basename labels the offer); paths are
// the not-yet-loaded audio files.
export interface PendingNew {
  root: string
  paths: string[]
}

const NO_OFFER: PendingNew[] = []

interface TrackLibrary {
  tracks: TrackItem[]
  pendingNew: PendingNew[]
  loadPending: (add: (paths: string[]) => void) => void
  dismissPending: () => void
  // Cumulative metadata-read progress across overlapping drops (null when idle), so the top
  // bar can fill determinately and the toolbar can show a "212/319" counter instead of an
  // opaque animation while a big crate's tags load.
  importProgress: { done: number; total: number } | null
  cancelImport: () => void
  setTracks: React.Dispatch<React.SetStateAction<TrackItem[]>>
  // Live view for long-lived callbacks (sweeps, batch loops) that must read each
  // track at the moment of use rather than from a render snapshot.
  tracksRef: { readonly current: TrackItem[] }
  // `streamed` marks a batch the expand walk emitted, as opposed to the awaited call the
  // user's action made — it changes what counts as a duplicate worth reporting.
  addPaths: (
    paths: string[],
    restore?: Record<string, SessionEdit>,
    streamed?: boolean,
    toFiles?: boolean,
  ) => Promise<void>
  // For files that come to Files without the DJ asking: neither the selection nor the section at
  // full window changes for them.
  addQuietly: (paths: string[]) => Promise<void>
  // The file of a row is at another path now.
  followFile: (from: string, to: string) => void
  // Stages a reopen's saved edits before its paths are expanded. Measured in the app: the
  // walk streams the paths first, so by the time addPaths' own restore argument arrives
  // every row already exists and none is "fresh" — a reopened session restored one of four
  // saved tracks. Same fix the playlist import needed for its own seed.
  seedRestoredEdits: (edits: Record<string, SessionEdit>) => void
  // For files gone before anything read them: another at the same path must not take the edit.
  dropRestoredEdits: (paths: string[]) => void
  // The same for what each reopened file already carries.
  seedRestoredBaked: (baked: Record<string, SessionBaked>) => void
  holdTracks: (rows: TrackItem[]) => void
  heldTrack: (id: string) => TrackItem | undefined
  dropHeldTracks: (ids: string[]) => void
  restoreTracks: (rows: TrackItem[], positions?: number[]) => void
  // For the rows the DJ is looking at; readNext puts rows first without that urgency.
  prioritizeReads: (ids: string[]) => void
  readNext: (ids: string[]) => void
  openSourcePlaylist: (
    entries: SourcePlaylistEntry[],
    source: PlaylistSource,
    options?: { fillLoaded?: boolean; reread?: boolean },
  ) => Promise<number>
  updateTrack: (id: string, patch: Partial<TrackItem>) => void
  stageTrack: (progress: ProcessProgress) => void
  mapTracks: (patch: (t: TrackItem) => TrackItem) => void
  updateTracksMeta: (ids: string[], metaPatch: Partial<TrackMetadata>) => void
  patchTracks: (ids: string[], patch: Partial<TrackItem>) => void
  clearExtrasTracks: (ids: string[]) => void
  deriveTracks: (patches: { id: string; meta: Partial<TrackMetadata> }[]) => void
  startOverTrack: (track: TrackItem) => void
  // Reads the file again for a row whose import-time read failed, keeping whatever the
  // user typed on the row meanwhile (the read fills only the fields still at their
  // name-parsed value) and clearing the failed mark. Resolves true once the row holds the
  // file's tags; false leaves the mark in place, and the conversion refuses the row.
  rereadTrackMeta: (id: string) => Promise<boolean>
  refreshChangedTrack: (id: string) => Promise<boolean>
  completeTrackMeta: (id: string) => Promise<void>
  completeTracksMeta: (ids: string[]) => void
  // The art of rows that came on screen, after the tags still missing among all the rows the
  // DJ is looking at.
  readCoversOnScreen: (ids: string[], lookedAt: string[]) => void
  readCoversInBackground: (ids: string[]) => void
  // Re-reads the file after an in-place export rewrote it, so the row stops describing
  // bytes that no longer exist. Only the fields the row renders — everything the user
  // staged in the editor is left alone.
  refreshTrackFromDisk: (id: string, path: string) => Promise<void>
  refreshLengthFromDisk: (id: string, path: string) => Promise<void>
  // The review rewrote these fields on the file: rows of that file take the new values
  // and their disk snapshot moves with them, so the fix is not left looking like an edit.
  patchReviewedFields: (path: string, fields: ReviewedFileUpdate['fields']) => void
  removeTracks: (ids: string[], everywhere?: boolean) => void
  clearTracks: () => void
}

// The track collection: import pipeline (drop/picker/OS hand-over, instant rows with
// async metadata reads), the write paths every edit goes through, and removal.
export function useTrackLibrary({
  setSelection,
  onForget,
  onRemove,
  onLeave,
  onClear,
  onMetaLoaded,
  onDuplicatesSkipped,
  onNoAudioFound,
  onMetaReadFailed,
  onSourceFilesGone,
  onTrimReplaced,
  onMusicFilesGone,
  onPathsAdded,
  filesOpen = true,
  replaceLowResCover = false,
}: Params): TrackLibrary {
  const filesOpenRef = useRef(filesOpen)
  filesOpenRef.current = filesOpen
  const replaceLowResCoverRef = useRef(replaceLowResCover)
  replaceLowResCoverRef.current = replaceLowResCover
  const listedBySource = useRef(new Set<string>())
  const checkingDisk = useRef(new Map<string, Promise<Set<string>>>())
  // The playlist files the disk was found to lack, until the playlist is opened again.
  const goneFromDisk = useRef(new Set<string>())
  const [tracks, setTracks] = useState<TrackItem[]>([])
  const tracksRef = useRef<TrackItem[]>([])
  tracksRef.current = tracks
  // The ids of the crate as it is now, rebuilt only when the crate changes: each read asks
  // whether its row is still there, and walking 8,000 rows for each of 8,000 reads cost a
  // second and a half of a first read.
  const idIndex = useRef<{ of: TrackItem[]; ids: Set<string> } | null>(null)
  const isInCrate = (id: string): boolean => {
    if (idIndex.current?.of !== tracksRef.current)
      idIndex.current = { of: tracksRef.current, ids: new Set(tracksRef.current.map((t) => t.id)) }
    return idIndex.current.ids.has(id)
  }
  const pathIndex = useRef<{ of: TrackItem[]; paths: Set<string>; inFiles: Set<string> } | null>(
    null,
  )
  const crateByPath = (): { paths: Set<string>; inFiles: Set<string> } => {
    if (pathIndex.current?.of !== tracksRef.current)
      pathIndex.current = {
        of: tracksRef.current,
        paths: new Set(tracksRef.current.map((t) => t.inputPath)),
        inFiles: new Set(tracksRef.current.filter((t) => t.inFiles).map((t) => t.inputPath)),
      }
    return pathIndex.current
  }
  // The render mirror of what the disks count between them (see DiskImport): null once
  // everything in flight has landed, like the auto-match sweep.
  const [importProgress, setImportProgress] = useState<{ done: number; total: number } | null>(null)
  // Every row still waiting for its tags, whichever import brought it. A cancel empties it, so
  // a cancelled answer or read landing late finds no row of its own to fill or to count.
  const pending = useRef(new Map<string, PendingRow>())
  const disks = useRef(new Map<string, DiskImport>())
  const readSlot = useRef(createPriorityLimit(READ_CONCURRENCY))
  // Tracks the watcher found in a loaded folder, parked until the user accepts the prompt.
  const [pendingNew, setPendingNew] = useState<PendingNew[]>(NO_OFFER)
  // The offer as last merged, kept beside the state and changed with it. Taking it reads
  // here rather than inside a state updater: the add switches the list's tab and starts a
  // walk, which an updater must not do, and StrictMode runs one twice. An updater also runs
  // only at the next render, after a take in the same moment, which lost the file reported.
  const pendingNewRef = useRef<PendingNew[]>(NO_OFFER)
  const offerPending = useCallback((next: PendingNew[]): void => {
    const offers = next.length > 0 ? next : NO_OFFER
    pendingNewRef.current = offers
    setPendingNew(offers)
  }, [])
  // Paths the user said no to: removed from the crate (row X or the multi-delete button) or
  // offered by the watcher and declined. Their files are still
  // on disk, so without this the watcher's next report — the safety poll fires every minute
  // whether or not anything changed — would flag each one as "new" again and again.
  const ignoredPaths = useRef(new Set<string>())
  // Paths added by the in-flight walk's own streamed batches, awaiting the final expandPaths
  // result that repeats them. They are Surco's plumbing, not a user duplicate, so the skip
  // notice discounts them — and consumes the set, one import at a time. See addPaths.
  const streamedPaths = useRef(new Set<string>())
  const completing = useRef(new Map<string, Promise<void>>())
  const unreadable = useRef(new Set<string>())
  const selectedBefore = useRef(new Set<string>())
  const backgroundReads = useRef(0)
  // removeTracks must keep a stable identity (memoized rows depend on it) while App's
  // registry-cleanup callback is recreated every render; the ref bridges the two.
  const onRemoveRef = useRef(onRemove)
  onRemoveRef.current = onRemove
  const onLeaveRef = useRef(onLeave)
  onLeaveRef.current = onLeave
  const tellLeft = useCallback((before: TrackItem[], gone: ReadonlySet<string>): void => {
    const left = before.flatMap(({ id }, at) => (gone.has(id) ? [{ id, at }] : []))
    if (left.length > 0) onLeaveRef.current?.(left)
  }, [])
  // Same bridge for the read callback: an import's workers outlive the render that
  // started them, and App's callback gates on the settings of the render it came from.
  const onMetaLoadedRef = useRef(onMetaLoaded)
  onMetaLoadedRef.current = onMetaLoaded
  const onForgetRef = useRef(onForget)
  onForgetRef.current = onForget
  const onClearRef = useRef(onClear)
  onClearRef.current = onClear
  const onDuplicatesSkippedRef = useRef(onDuplicatesSkipped)
  onDuplicatesSkippedRef.current = onDuplicatesSkipped
  const onNoAudioFoundRef = useRef(onNoAudioFound)
  onNoAudioFoundRef.current = onNoAudioFound
  const onMetaReadFailedRef = useRef(onMetaReadFailed)
  onMetaReadFailedRef.current = onMetaReadFailed
  const onPathsAddedRef = useRef(onPathsAdded)
  onPathsAddedRef.current = onPathsAdded
  // Read through a ref like the others: captured as is, it ties every closure this hook makes
  // to App's render, so each read still queued kept that render's whole playlist view alive.
  const onMusicFilesGoneRef = useRef(onMusicFilesGone)
  onMusicFilesGoneRef.current = onMusicFilesGone

  // Staged edits from the reopened session, waiting for their track's metadata read
  // to land so the restore can be overlaid on top of the fresh file read. Keyed by
  // source path and consumed (once) by loadTrackMeta.
  const restoredEdits = useRef(new Map<string, SessionEdit>())
  const restoredBaked = useRef(new Map<string, SessionBaked>())
  const onTrimReplacedRef = useRef(onTrimReplaced)
  onTrimReplacedRef.current = onTrimReplaced

  // Coalesces finished metadata reads into a single array rewrite. Each read files a
  // per-row applier keyed by track id here instead of calling setTracks itself: a big
  // drop resolves many reads in the same tick, and React runs every queued updater to
  // fold the state — so per-file setTracks(prev.map) is N maps over the N-row array, i.e.
  // N² element copies (plus N discarded intermediate arrays) that froze the list while it
  // loaded. Buffering the appliers and flushing them in one prev.map keeps that work linear
  // in the file count. The applier still receives each row's live object, so a field the
  // user typed into mid-read keeps winning through mergeReadMeta exactly as before.
  // What the Music database knows about each imported path, consumed by the read below.
  // It rides here rather than on the row because the fill has to land ON the file's own
  // tags — applied to the row instead, the async read would arrive later and overwrite it.
  const appleMusicMeta = useRef(new Map<string, AppleMusicTrackMeta>())
  // Fields to stamp on a row the moment it is created, keyed by path. A ref rather than an
  // argument because the rows an import creates do not come from its own addPaths call:
  // onExpandedBatch fires with the same paths first (see the streaming comment below), and
  // the awaited call then dedupes against rows that already exist. A seed passed only to
  // that late call reached no row at all — measured in the app, imported tracks arrived
  // with no Apple Music identity and no format protection.
  const pendingSeed = useRef(new Map<string, Partial<TrackItem>>())
  // The ones addQuietly is adding, as the batches of the walk bring them too.
  const quiet = useRef(new Set<string>())
  // Rows out of the list that an undo can bring back, with the writes they get meanwhile.
  const heldRows = useRef(new Map<string, TrackItem>())
  const metaPatchBuffer = useRef(new Map<string, (t: TrackItem) => TrackItem>())
  const metaFlushTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const metaFlushScheduled = useRef(false)
  const lastMetaFlush = useRef(Number.NEGATIVE_INFINITY)
  // The import pill's count rides the same flush: bumped once per finished read, it
  // re-rendered the whole App per file just as the per-file patch did.
  const progressPending = useRef(false)
  // The reads to announce through onMetaLoaded, held until their patch is in tracksRef: the
  // auto-match sweep it feeds reads the row back by id, and before the flush it found the
  // file-name guess, probed with it and then discarded the verdict as stale.
  const loadedPending = useRef<TrackItem[]>([])
  const countedReads = useCallback((): { done: number; total: number } | null => {
    const counting = [...disks.current.values()].filter((d) => d.total > 0)
    if (counting.length === 0) return null
    return {
      done: counting.reduce((sum, d) => sum + d.done, 0),
      total: counting.reduce((sum, d) => sum + d.total, 0),
    }
  }, [])
  const flushMetaPatches = useCallback((): void => {
    if (metaFlushTimer.current) clearTimeout(metaFlushTimer.current)
    metaFlushTimer.current = null
    metaFlushScheduled.current = false
    // Nothing to write is no write: counted as one, the first tags after it waited a window.
    if (!progressPending.current && metaPatchBuffer.current.size === 0) return
    lastMetaFlush.current = performance.now()
    if (progressPending.current) {
      progressPending.current = false
      setImportProgress(countedReads())
    }
    const appliers = metaPatchBuffer.current
    if (appliers.size === 0) return
    metaPatchBuffer.current = new Map()
    // The ref first, eagerly: a caller that awaited the read (rereadTrackMeta before a
    // conversion) re-resolves its row from the ref in the very next microtask, before
    // React has rendered the state below. A copy patched in place rather than a second
    // map: the appliers are pure, so the row is the same either way, and the array work
    // per flush stays one pass (the linear-work test counts map visits).
    const patched = tracksRef.current.slice()
    for (let i = 0; i < patched.length; i++) {
      const applier = appliers.get(patched[i].id)
      if (applier) patched[i] = applier(patched[i])
    }
    tracksRef.current = patched
    for (const [id, applier] of appliers) {
      const held = heldRows.current.get(id)
      if (held) heldRows.current.set(id, applier(held))
    }
    setTracks((prev) => prev.map((t) => appliers.get(t.id)?.(t) ?? t))
    const loaded = loadedPending.current
    loadedPending.current = []
    for (const t of loaded) onMetaLoadedRef.current(t)
  }, [countedReads])
  // At most one write per window. The first read after a quiet spell flushes in a
  // microtask, so a lone read (or a batch resolving in the same tick) lands as before and
  // settles within the act() that awaited it. Reads landing right after a write wait for
  // the window to close: each IPC reply arrives in its own task, so flushing each one
  // re-rendered the whole App per file while a big import loaded. A caller that awaits its
  // read and then reads the row back (rereadTrackMeta, completeTrackMeta,
  // refreshTrackFromDisk) flushes at once instead.
  const scheduleMetaFlush = useCallback((): void => {
    if (metaFlushScheduled.current) return
    metaFlushScheduled.current = true
    const importing = [...disks.current.values()].some((d) => d.asks.size > 0 || d.total > 0)
    const manyReads = backgroundReads.current > 0 || completing.current.size > READ_CONCURRENCY
    const span = importing || manyReads ? IMPORT_FLUSH_MS : META_FLUSH_MS
    const wait = lastMetaFlush.current + span - performance.now()
    if (wait <= 0) queueMicrotask(flushMetaPatches)
    else metaFlushTimer.current = setTimeout(flushMetaPatches, wait)
  }, [flushMetaPatches])
  const enqueueMetaPatch = useCallback(
    (id: string, applier: (t: TrackItem) => TrackItem): void => {
      // Composed, not replaced: two reads of one row inside the window (an import read and
      // the full read that completes it) must both land.
      const earlier = metaPatchBuffer.current.get(id)
      metaPatchBuffer.current.set(id, earlier ? (t) => applier(earlier(t)) : applier)
      scheduleMetaFlush()
    },
    [scheduleMetaFlush],
  )
  const stageTrack = useCallback(
    (progress: ProcessProgress): void =>
      enqueueMetaPatch(progress.id, (t) =>
        t.status === 'processing' ? { ...t, stage: progress.stage } : t,
      ),
    [enqueueMetaPatch],
  )

  // `streamed` marks the call as one of the folder walk's own progress batches rather than a
  // user-initiated import, which is what tells the skip notice apart from a real re-drop.
  // Staged before the expand so whichever path creates the row — the walk's stream or the
  // awaited call — finds the edit already waiting. See the seedRestoredEdits doc above.
  function seedRestoredEdits(edits: Record<string, SessionEdit>): void {
    for (const [path, edit] of Object.entries(edits)) restoredEdits.current.set(path, edit)
  }

  function dropRestoredEdits(paths: string[]): void {
    for (const path of paths) restoredEdits.current.delete(path)
  }

  function seedRestoredBaked(baked: Record<string, SessionBaked>): void {
    for (const [path, entry] of Object.entries(baked)) restoredBaked.current.set(path, entry)
  }

  async function addPaths(
    paths: string[],
    restore?: Record<string, SessionEdit>,
    streamed = false,
    toFiles = true,
  ): Promise<void> {
    // Read the live list, not the render snapshot: the native picker can sit open for
    // a long time, and a file that arrived through the OS meanwhile must still dedupe.
    const { paths: existing, inFiles: alreadyInFiles } = crateByPath()
    const audio = paths.filter((p) => AUDIO_EXT.test(p))
    const fresh = audio.filter((p) => !existing.has(p))
    const asked = (path: string): boolean => !quiet.current.has(path.normalize('NFC'))
    // A user-initiated drop that yielded no audio at all: say so rather than doing nothing
    // visible. Only for real imports — the walk's own progress batches land one per
    // directory, and an artwork-only subfolder inside a crate is normal. The all-duplicates
    // case is excluded on purpose: those paths ARE audio, and the skip notice below covers
    // them; firing both would report one drop twice.
    if (!streamed && paths.length > 0 && audio.length === 0) onNoAudioFoundRef.current()
    // Only new rows and rows joining Files untouched restore: a path already in the list
    // with edits of its own is a live track whose current state must not be clobbered by a
    // stale saved edit. A reopen seeds its edits through seedRestoredEdits BEFORE
    // expanding, so the streamed rows find them waiting — see the ref's own comment.
    if (restore) {
      for (const path of fresh) {
        const edit = restore[path]
        if (edit) restoredEdits.current.set(path, edit)
      }
    }
    // Already-in-the-list audio files are skipped (re-dragging a folder is common);
    // report the count so App can surface it rather than the old silent no-op. A progress
    // batch never reports: it is Surco's own plumbing, and its paths are also in the final
    // result, so counting there would blame the user for a duplicate they never made — one
    // toast per batch, stacked over the UI on a big crate. The batch instead records what it
    // added, and the final call discounts exactly that before reporting the rest. Consuming
    // the record there keeps each import self-contained, so re-dropping the same folder
    // (which replays the batches too) still reports every path as the duplicate it is.
    if (streamed) {
      for (const path of fresh) streamedPaths.current.add(path)
    } else {
      const selfStreamed = audio.filter((p) => streamedPaths.current.has(p))
      streamedPaths.current = new Set()
      const joining = new Set(
        toFiles ? audio.filter((p) => existing.has(p) && !alreadyInFiles.has(p)) : [],
      )
      // A row whose tags are still to be written looks unread, and the edit would wait for
      // a read that is over.
      if (joining.size > 0) flushMetaPatches()
      const joined = new Map(
        tracksRef.current
          .filter((t) => joining.has(t.inputPath))
          .map((t) => [t.id, joinFiles(t, restore?.[t.inputPath])]),
      )
      if (joined.size > 0)
        mapTracks((t) => {
          const patch = joined.get(t.id)
          return patch ? { ...t, ...patch } : t
        })
      const skipped = audio.filter((p) => alreadyInFiles.has(p)).length - selfStreamed.length
      if (skipped > 0 && audio.some(asked)) onDuplicatesSkippedRef.current(skipped)
    }
    if (fresh.length === 0) return
    onPathsAddedRef.current?.(fresh)
    // Importing a new crate is a context change, not a track step: if a section was blown
    // up to the whole window, leave that view now so the freshly selected track's spectrum
    // doesn't render full-screen behind the editor while it analyzes. A playlist read again
    // under the editor (a cue save re-reads it) is no import: an entry whose file is gone
    // comes back as new on every read, and it closed the full editor after each save.
    if (toFiles && fresh.some(asked)) clearMaximizedSection()
    // Show the rows the instant they're dropped, parsed from the file name, then fill in
    // tags, duration and cover as each file's read resolves. Reading metadata up front used
    // to block the whole drop behind the slowest file — on a cloud/network folder that's
    // seconds of an empty list that looks broken even though the import is running.
    // Consumed here, so whichever call creates the row carries the stamp — and a path
    // re-imported later starts clean rather than inheriting a stale mark.
    const bases = fresh.map((path) => {
      const seeded = pendingSeed.current.get(path)
      pendingSeed.current.delete(path)
      return { ...newTrack(path), loadingMeta: true, ...(toFiles && { inFiles: true }), ...seeded }
    })
    // Publish the new rows to the live view immediately rather than waiting for the render
    // that setTracks schedules. A folder walk pays out batches back-to-back, so two can land
    // in the same tick: React has not repainted between them, tracksRef still holds the crate
    // as it was before the first batch, and the second would re-add every path they share —
    // the duplicated tracks a local (fast) import produced. Everything below counts on bases
    // being exactly what was added, so the dedupe has to settle before it, not inside
    // setTracks; the updater stays a plain append and the render overwrites this with the
    // identical array.
    const index = crateByPath()
    tracksRef.current = [...tracksRef.current, ...bases]
    for (const b of bases) {
      index.paths.add(b.inputPath)
      if (b.inFiles) index.inFiles.add(b.inputPath)
    }
    pathIndex.current = { ...index, of: tracksRef.current }
    setTracks((prev) => [...prev, ...bases])
    // Every import route (drop, picker, Open With, watched folder) funnels through
    // here after dedup, so this is the one bump for the lifetime "loaded" tally.
    window.api.recordStat('imported', bases.length)
    const first = bases.find((b) => asked(b.inputPath))
    if (first) setSelection((s) => (s.anchor ? s : { ids: [first.id], anchor: first.id }))
    // The rows wait in the read queue from the start, so the ones on screen are asked about
    // and read first even though which files need a read is not known yet.
    readSlot.current.reserve(bases.map((b) => b.id))
    const touched = new Set<DiskImport>()
    const answered = new Promise<void>((resolve) => {
      let left = bases.length
      const onAnswered = (): void => {
        left -= 1
        if (left === 0) resolve()
      }
      for (const base of bases) {
        const disk = diskFor(base.inputPath)
        touched.add(disk)
        pending.current.set(base.id, { base, disk, onAnswered })
      }
    })
    for (const disk of touched) askCache(disk)
    await answered
  }

  async function addQuietly(paths: string[]): Promise<void> {
    const keys = paths.map((path) => path.normalize('NFC'))
    for (const key of keys) quiet.current.add(key)
    try {
      await addPaths(await window.api.expandPaths(paths))
    } finally {
      for (const key of keys) quiet.current.delete(key)
    }
  }

  function diskFor(path: string): DiskImport {
    const key = diskOf(path)
    const known = disks.current.get(key)
    if (known) return known
    const disk: DiskImport = { key, asks: new Set(), done: 0, total: 0, failed: new Set() }
    disks.current.set(key, disk)
    return disk
  }

  function unasked(disk: DiskImport, count: number): PendingRow[] {
    const has = (id: string): boolean => {
      const row = pending.current.get(id)
      return row?.disk === disk && !row.asked
    }
    return readSlot.current
      .reserved({ has }, count)
      .map((id) => pending.current.get(id) as PendingRow)
  }

  // One queue for every import: a folder walk makes an import per folder and per loose file,
  // and asked by each on its own, thousands of files went out at once and none could go first.
  function askCache(disk: DiskImport): void {
    while (disk.asks.size < ASKS_PER_DISK) {
      const rows = unasked(disk, CACHE_BATCH)
      if (rows.length === 0) return
      void askAbout(disk, rows, false)
    }
  }

  // Asked again when a call is already asking: that one waits its turn behind whatever else
  // wants the disk, minutes on a big collection. The first answer to come fills the row.
  const askOnScreen = useStableCallback((ids: string[]): void => {
    const rows = ids.flatMap((id) => pending.current.get(id) ?? []).filter((r) => !r.watched)
    for (const row of rows) row.watched = true
    const held = new Set(
      readSlot.current.reserved(new Set(rows.map((r) => r.base.id)), rows.length),
    )
    const waiting = rows.filter((r) => held.has(r.base.id))
    for (const disk of new Set(waiting.map((r) => r.disk)))
      void askAbout(
        disk,
        waiting.filter((r) => r.disk === disk),
        true,
      )
  })

  // A file is read once, not once per launch or per tab: the ones whose read is already on
  // disk skip the queue and the import's count, and are written together. One by one, a
  // reopened collection of 8,000 read for over a minute.
  async function askAbout(disk: DiskImport, rows: PendingRow[], onScreen: boolean): Promise<void> {
    const ask = Symbol()
    if (!onScreen) disk.asks.add(ask)
    for (const row of rows) row.asked = true
    const known = await window.api
      .readMetaCached(
        rows.map(({ base }) => ({ path: base.inputPath, light: wantsLightRead(base) })),
        onScreen,
      )
      // Left out of the answer, the files are read.
      .catch((): Awaited<ReturnType<typeof window.api.readMetaCached>> => ({}))
    // A call overtaken by a later one may never come back: it stops counting as under way,
    // and its rows are filled if it does.
    if (disk.asks.has(ask))
      for (const earlier of disk.asks) {
        disk.asks.delete(earlier)
        if (earlier === ask) break
      }
    // Only the rows whose place is still held: one removed or cancelled meanwhile, or read by
    // someone else, is no longer this answer's to fill.
    const open = readSlot.current
      .reserved(new Set(rows.map((r) => r.base.id)), rows.length)
      .map((id) => pending.current.get(id) as PendingRow)
    const landed = open.filter((row) => landCached(row.base, known[row.base.inputPath]))
    readSlot.current.unreserve(new Set(landed.map((r) => r.base.id)))
    for (const row of landed) settle(row)
    const toRead = open.filter((row) => !landed.includes(row))
    if (toRead.length > 0) countReads(toRead)
    for (const row of toRead) {
      answeredFor(row)
      void readSlot.current.run(row.base.id, () => readImported(row))
    }
    askCache(disk)
    if (disk.asks.size === 0 || landed.some((r) => r.watched)) flushMetaPatches()
    endImportOn(disk)
  }

  // False leaves the file to be read: the cache did not know it, or held something that is no
  // read, which must not take the rest of its batch down with it.
  function landCached(
    base: TrackItem,
    read: (MetaRead & { partial: boolean }) | undefined,
  ): boolean {
    if (!read) return false
    const edit = takeRestoredEdit(base.inputPath)
    try {
      landRead(base, read, edit)
      return true
    } catch {
      if (edit) restoredEdits.current.set(base.inputPath, edit)
      return false
    }
  }

  function countReads(rows: PendingRow[]): void {
    const shown = countedReads() !== null
    for (const row of rows) {
      row.counted = true
      row.disk.total += 1
    }
    // The pill shows at once; after that its count rides the writes, like the tags.
    if (!shown) setImportProgress(countedReads())
    else {
      progressPending.current = true
      scheduleMetaFlush()
    }
  }

  async function readImported(row: PendingRow): Promise<void> {
    // Cancelled, removed or read by someone else while it was queued.
    if (pending.current.get(row.base.id) !== row) return
    if (isInCrate(row.base.id)) await loadTrackMeta(row.base)
    else settle(row)
  }

  function answeredFor(row: PendingRow): void {
    row.onAnswered?.()
    row.onAnswered = undefined
  }

  // The row waits for nothing more from its import: its tags are in, or it is gone.
  function settle(row: PendingRow, ok = true): void {
    const { base, disk } = row
    pending.current.delete(base.id)
    readSlot.current.unreserve(new Set([base.id]))
    answeredFor(row)
    if (!row.counted) return
    disk.done += 1
    if (!ok) disk.failed.add(base.id)
    progressPending.current = true
    if (!endImportOn(disk)) scheduleMetaFlush()
  }

  const settleAll = useStableCallback((ids: string[]): void => {
    const rows = ids.flatMap((id) => pending.current.get(id) ?? [])
    readSlot.current.unreserve(new Set(rows.map((r) => r.base.id)))
    for (const row of rows) settle(row)
  })

  // Not while the cache is still being asked: the reads known so far can all be done with
  // most of the import ahead, and the pill would come and go and the failures be told in parts.
  function endImportOn(disk: DiskImport): boolean {
    if (disks.current.get(disk.key) !== disk) return false
    if (disk.total === 0 || disk.done < disk.total) return false
    if (disk.asks.size > 0) return false
    const { failed: failedIds } = disk
    disk.done = 0
    disk.total = 0
    disk.failed = new Set()
    progressPending.current = false
    setImportProgress(countedReads())
    // The import is done: whatever reads are still waiting on the window land with
    // the pill's end, not a moment after it.
    flushMetaPatches()
    if (failedIds.size === 0) return true
    const failedRows = tracksRef.current.filter((t) => failedIds.has(t.id))
    // A file that is gone is not a file whose tags could not be read; its row says so.
    const failed = failedRows.filter((t) => !t.metaFileMissing)
    if (failed.length > 0) onMetaReadFailedRef.current(failed)
    return true
  }

  // embeddedCover is read as the file's own art: a write sends that file as the source, and
  // the cover picker lists it as the original. A web URL (a Discogs match) is never that, so
  // it stays on coverUrl only, or a file with no art is converted with none.
  function libraryArt(url: string | undefined): url is string {
    return !!url && !/^https?:/i.test(url)
  }

  // The session's word on a file, checked against the length the file has now and consumed once.
  // Another length is other audio: it carries none of that, and the saved cut goes with it.
  function takeRestored(
    path: string,
    duration: number | null | undefined,
    saved: SessionEdit | undefined,
    id: string,
    durationWithTags?: number,
  ): { saved: SessionEdit | undefined; dials?: BakedDials; duration?: number } {
    const held = restoredBaked.current.get(path)
    restoredBaked.current.delete(path)
    if (!held || !otherLength(held.duration, duration, durationWithTags)) return { saved, ...held }
    if (!saved?.trim) return { saved }
    onTrimReplacedRef.current?.(id)
    return { saved: { ...saved, trim: undefined } }
  }

  function joinFiles(t: TrackItem, edit: SessionEdit | undefined): Partial<TrackItem> {
    if (t.loadingMeta) {
      if (edit) restoredEdits.current.set(t.inputPath, edit)
      return { inFiles: true }
    }
    const { saved, dials } = takeRestored(
      t.inputPath,
      t.lengthUnread ? undefined : t.duration,
      edit,
      t.id,
      t.durationWithTags,
    )
    // What the file carries is not an edit the row's own could replace.
    const inputBaked = t.inputBaked ?? dials
    const carried = { inFiles: true, ...(inputBaked && { inputBaked }) }
    if (!saved) return carried
    restoredEdits.current.delete(t.inputPath)
    // The art Music lends a file with none is no edit of the DJ's, though the file lacks it.
    const lentArt = !!t.coverPath && t.coverUrl === t.embeddedCover && !t.coverPicked
    const edited = hasStagedEdits(lentArt ? { ...t, coverUrl: undefined, coverPath: undefined } : t)
    if (edited || t.normalize !== undefined || t.declick !== undefined) return carried
    const restored = restoredPatch(saved)
    return {
      ...restored,
      ...(saved.releasedUnread &&
        coverOver(t, t, {
          known: !t.metaPartial && !t.metaReadFailed,
          restored,
          replaceLowRes: replaceLowResCoverRef.current,
        })),
      ...mergedOrigin(t, fromLegacy(saved)),
      ...(!t.embeddedCover && libraryArt(saved.coverUrl) && { embeddedCover: saved.coverUrl }),
      meta: saved.meta,
      ...carried,
    }
  }

  // The fields of a reopened session's staged edit that overlay the fresh file read.
  // The saved metadata wins over the file's own tags — it is the newer truth the user
  // had staged but not applied when the last session ended.
  function restoredPatch(saved: SessionEdit): Partial<TrackItem> {
    const patch: Partial<TrackItem> = {}
    // A cover comes with its own path or none: the one left on the row, of the art Music lent,
    // would be exported in its place.
    if (saved.coverUrl || saved.coverRemoved) {
      patch.coverUrl = saved.coverUrl
      patch.coverPath = saved.coverPath
    } else if (saved.coverPath) patch.coverPath = saved.coverPath

    // Without these two a reopened row forgets it belongs to a library copy: the convert
    // button offers to ADD a track that is already there (a second copy of the same song),
    // and the conversion stops honouring the source's own format.
    if (saved.musicPersistentId) patch.musicPersistentId = saved.musicPersistentId
    if (saved.fromAppleMusic) patch.fromAppleMusic = true
    if (saved.coverRemoved) patch.coverRemoved = true
    if (saved.coverPicked) patch.coverPicked = true
    if (saved.releasedUnread) patch.releasedUnread = true
    if (saved.copyFilled) patch.copyFilled = true
    if (saved.copyPlaylistsFilled) patch.copyPlaylistsFilled = saved.copyPlaylistsFilled
    if (saved.metaCleared) patch.metaCleared = true
    if (saved.foreignRemoved) patch.foreignRemoved = saved.foreignRemoved
    if (saved.outputName) patch.outputName = saved.outputName
    if (saved.matched) patch.matched = true
    if (saved.autoMatched) patch.autoMatched = true
    if (saved.handEdited) patch.handEdited = true
    if (saved.matchConfidence !== undefined) patch.matchConfidence = saved.matchConfidence
    if (saved.matchProvider) patch.matchProvider = saved.matchProvider
    if (saved.appliedRelease) patch.appliedRelease = saved.appliedRelease
    if (saved.trim) patch.trim = saved.trim
    if (saved.normalize) patch.normalize = saved.normalize
    if (saved.declick) patch.declick = saved.declick
    return patch
  }

  // Consumed exactly once: a later start-over on the same path must rebuild from the file
  // alone, not resurrect the restored edit.
  function takeRestoredEdit(path: string): SessionEdit | undefined {
    const saved = restoredEdits.current.get(path)
    restoredEdits.current.delete(path)
    return saved
  }

  // The light read leaves the cover out because the library painted it already; a row the
  // library holds no art for needs the file's own, or it shows a placeholder until it is
  // clicked.
  // A DJ program's row takes it too even with no art from its library: the full read costs
  // three times the light one, and Serato and VirtualDJ hand Surco no art at all. Its file's
  // art is read once the row comes on screen (readCoversOnScreen).
  const wantsLightRead = (base: TrackItem): boolean =>
    !!base.sourcePreview?.coverUrl || (base.programs?.length ?? 0) > 0

  async function loadTrackMeta(base: TrackItem): Promise<boolean> {
    const row = pending.current.get(base.id)
    if (row) {
      // Whoever reads the row takes it: a cache answer still on its way is older than this read.
      readSlot.current.unreserve(new Set([base.id]))
      row.reading = true
      if (!row.counted) countReads([row])
      answeredFor(row)
    }
    const ok = await readTrackMeta(base)
    if (row && pending.current.get(base.id) === row) settle(row, ok)
    return ok
  }

  async function readTrackMeta(base: TrackItem): Promise<boolean> {
    const path = base.inputPath
    const saved = takeRestoredEdit(path)
    let why: Pick<MetaRead, 'missing' | 'denied'> = {}
    try {
      const read = wantsLightRead(base)
        ? await window.api.readMetaLight(path)
        : { ...(await window.api.readMeta(path)), partial: false }
      // A failed read carries no tags to land, only why there are none.
      if (!read.failed) {
        landRead(base, read, saved)
        return true
      }
      why = read
    } catch {
      // Unread all the same, for a reason nobody knows.
    }
    const savedOrigin = saved && fromLegacy(saved)
    // The row survives on its file-name parse, but flagged: without the mark, an
    // unreadable file is indistinguishable from a file that simply carries no tags.
    // A restored edit still applies — its metadata is better than the name parse,
    // and losing it to a transient read failure is exactly what the store prevents.
    // The disk snapshot is the name-parse state the row fell back to, so edits
    // typed on top of an unreadable file still count as staged.
    const patch: Partial<TrackItem> = {
      loadingMeta: false,
      metaReadFailed: true,
      metaFileMissing: why.missing,
      metaDenied: why.denied,
      diskSignature: trackSignature({ meta: base.meta }),
    }
    const { dials, duration } = takeRestored(path, undefined, saved, base.id)
    if (dials) Object.assign(patch, { inputBaked: dials, duration })
    const restored = saved ? restoredPatch(saved) : {}
    enqueueMetaPatch(base.id, (t) => ({
      ...t,
      ...patch,
      ...restoredUnder(base, t, restored),
      ...coverOver({}, t, {
        known: false,
        restored: restoredUnder(base, t, restored),
        replaceLowRes: replaceLowResCoverRef.current,
      }),
      ...(savedOrigin && originUnder(base, t, savedOrigin)),
      meta: saved ? mergeReadMeta(base.meta, t.meta, saved.meta) : t.meta,
      ...clearedUnread(t),
    }))
    return false
  }

  function landRead(
    base: TrackItem,
    read: MetaRead & { partial: boolean },
    edit: SessionEdit | undefined,
  ): void {
    const path = base.inputPath
    const { tags, duration, durationWithTags, cover, foreignTags } = read
    const { reviewRaw, fileDate } = read
    const s = searchFromTags(parseFileName(path), tags)
    const live = tracksRef.current.find((t) => t.id === base.id)
    const { saved, ...held } = takeRestored(path, duration, edit, base.id, durationWithTags)
    const savedOrigin = saved && fromLegacy(saved)
    // Whatever Music knows that this file does not. Consumed once, like the restored
    // edit above: a later start-over must rebuild from the file alone.
    const fromMusic = appleMusicMeta.current.get(path)
    appleMusicMeta.current.delete(path)
    const ownMeta: TrackMetadata = {
      ...base.meta,
      ...tags,
      title: s.title,
      artist: s.artist,
    }
    const readMeta: TrackMetadata = fillFromAppleMusic(ownMeta, fromMusic ?? {})
    const patch: Partial<TrackItem> = {
      query: s.query,
      queryTyped: false,
      // A read that gives none leaves the last one known, or the next would pass for the same
      // audio whatever it is.
      duration: duration ?? held.duration ?? live?.duration,
      ...(duration !== null && { durationWithTags, lengthUnread: undefined }),
      ...(held.dials && { inputBaked: held.dials }),
      foreignTags,
      // The file's own art wins; Music's copy fills the gap for the files that carry
      // none — over half a real library, almost all WAVs, which imported with an empty
      // cover slot even though Music held the picture.
      coverUrl: cover?.thumbUrl ?? fromMusic?.coverUrl,
      ...(cover?.thumbUrl ? {} : { coverPath: fromMusic?.coverPath }),
      // The row reads embeddedCover, the art captured once at import — so Music's copy
      // belongs here too for the files that carry none of their own, or the crate shows
      // a placeholder while the editor shows the cover. The file's own art still wins.
      embeddedCover: cover?.thumbUrl ?? fromMusic?.coverUrl,
      embeddedCoverDims: cover && cover.width > 0 ? { w: cover.width, h: cover.height } : undefined,
      listLabel: s.title || base.fileName,
      loadingMeta: false,
      metaPartial: read.partial,
      artUnreadable: undefined,
      // The pure read IS the file's state: everything staged on top of this
      // snapshot exists nowhere on disk, which is what the session store persists.
      // Stamped before the restored overlay below, so restored edits keep counting
      // as staged until they are actually converted.
      diskSignature: trackSignature({ meta: readMeta, coverUrl: cover?.thumbUrl }),
      fileDate,
    }
    // Only a spelling the row took from the file: a title parsed from the file name or
    // filled from Music is not the file's spelling of anything.
    const rawFields = Object.fromEntries(
      Object.entries(reviewRaw ?? {}).filter(
        ([field, value]) => value.trim() === readMeta[field as keyof ReviewRawFields],
      ),
    )
    if (Object.keys(rawFields).length > 0 && patch.diskSignature)
      patch.reviewRaw = { signature: patch.diskSignature, fields: rawFields }
    const notInFile = REVIEW_WRITE_FIELDS.filter(
      (f) => readMeta[f].trim() && !(tags[f] ?? '').trim(),
    )
    if (notInFile.length > 0 && patch.diskSignature)
      patch.notInFile = { signature: patch.diskSignature, fields: notInFile }
    if (readMeta !== ownMeta && patch.diskSignature) patch.fillSignature = patch.diskSignature
    const restored = saved ? restoredPatch(saved) : {}
    // The row paints from embeddedCover, so a cover restored from the session has to
    // land there too — otherwise reopening showed the placeholder in the crate while the
    // editor showed the art, for every track whose cover came from the library rather
    // than the file. The file's own art still wins: the row is a view of the file on
    // disk, and this only fills the gap when the file carries none.
    if (!cover?.thumbUrl && libraryArt(saved?.coverUrl)) patch.embeddedCover = saved?.coverUrl
    // A restored edit replaces the read wholesale (it was itself built on a read of
    // this same file, plus everything the user staged since); the matched flag rides
    // in the patch so the auto-match sweep skips the row instead of overwriting it.
    const finalMeta = saved ? saved.meta : readMeta
    // The row is editable while the read runs, so merge instead of overwriting:
    // a field the user typed into meanwhile keeps the user's value, and the read
    // fills only what was left untouched. Queued into the shared flush rather than
    // written on its own, so a batch of reads costs one array rewrite, not one each.
    loadedPending.current.push({
      ...base,
      ...patch,
      ...restored,
      ...(savedOrigin && mergedOrigin(base, savedOrigin)),
      meta: finalMeta,
    })
    if (live && 'trim' in replacedAudioPatch(live, duration, durationWithTags))
      onTrimReplacedRef.current?.(live.id)
    enqueueMetaPatch(base.id, (t) => ({
      ...t,
      ...replacedAudioPatch(t, duration, durationWithTags),
      ...patch,
      ...restoredUnder(base, t, restored),
      ...coverOver(patch, t, {
        known: !read.partial,
        restored: restoredUnder(base, t, restored),
        replaceLowRes: replaceLowResCoverRef.current,
      }),
      ...(savedOrigin && originUnder(base, t, savedOrigin)),
      // A read that succeeded clears the marks a failed one left.
      ...(t.metaReadFailed && { metaReadFailed: false }),
      ...(t.metaFileMissing && { metaFileMissing: false }),
      ...(t.metaDenied && { metaDenied: false }),
      ...(t.queryTyped && { query: t.query, queryTyped: true }),
      // Against the read the row holds by now: one can land between the start of this read
      // and its end, and its tags, compared with an older base, would pass for typed ones.
      meta: mergeReadMeta(diskMeta(t) ?? base.meta, t.meta, finalMeta),
      ...clearedUnread(t, foreignTags),
    }))
  }

  // Right-click "Start over": rebuild the row from the file alone, exactly as if it had
  // just been dropped — re-parse the name, re-read tags/duration/cover, and drop every
  // edit, match and conversion state. The rebuilt track gets a fresh id so the editor
  // remounts and re-seeds its own state (the Discogs search box included) from the new
  // read; the selection swaps to the new id so the row stays open.
  // useStableCallback so this keeps one identity across renders — it's passed straight
  // through to TrackList's memoized rows (see TrackList.tsx), and a plain function
  // declaration here would recreate it on every render of this hook (i.e. every render
  // of App), breaking that memo.
  const startOverTrack = useStableCallback((track: TrackItem): void => {
    const base = {
      ...newTrack(track.inputPath),
      loadingMeta: true,
      sourcePreview: track.sourcePreview,
      previewOf: track.previewOf,
      inFiles: track.inFiles,
    }
    onForgetRef.current(track.id, base.id)
    setTracks((prev) => prev.map((t) => (t.id === track.id ? base : t)))
    // The selection names rows: each row of the track keeps its place under the new id, so
    // the copy the menu was opened on stays the one selected.
    const renamed = (key: string): string =>
      trackIdOfKey(key) === track.id ? base.id + key.slice(track.id.length) : key
    setSelection((s) => ({ ids: s.ids.map(renamed), anchor: s.anchor && renamed(s.anchor) }))
    void loadTrackMeta(base)
  })

  // The base is a fresh name parse of the same path under the row's own id, not the row
  // itself: loadTrackMeta merges the read against that base, so a field the user typed on
  // the flagged row (anything differing from the name parse) keeps the user's value and
  // the read fills the rest.
  const rereadTrackMeta = useStableCallback(async (id: string): Promise<boolean> => {
    const current = tracksRef.current.find((t) => t.id === id)
    if (!current) return false
    const ok = await loadTrackMeta({ ...newTrack(current.inputPath), id: current.id })
    flushMetaPatches()
    return ok
  })

  // The file changed after the row was read: merged against that earlier read, so the fields
  // the user left alone take the file's new values and the ones they typed stay.
  const readChangedTrack = useStableCallback(async (id: string): Promise<boolean> => {
    const current = tracksRef.current.find((t) => t.id === id)
    if (!current) return false
    const read = diskMeta(current)
    return loadTrackMeta({
      ...newTrack(current.inputPath),
      id: current.id,
      ...(read && { meta: read }),
    })
  })
  const refreshChangedTrack = useStableCallback(async (id: string): Promise<boolean> => {
    const ok = await readChangedTrack(id)
    flushMetaPatches()
    return ok
  })

  const followFile = useStableCallback((from: string, to: string): void => {
    const isIt = (path: string): boolean => path.normalize('NFC') === from.normalize('NFC')
    const follow = (t: TrackItem): TrackItem => {
      if (!isIt(t.inputPath)) return t
      const moved = movedTrack(t, to)
      if (diskMeta(t)) return moved
      // Its tags are still to be read, and what it has by now comes from the name of the file.
      const { meta, query, listLabel } = newTrack(to)
      const was = newTrack(t.inputPath)
      return {
        ...moved,
        listLabel,
        query: t.query === was.query ? query : t.query,
        meta: mergeReadMeta(was.meta, t.meta, meta),
      }
    }
    // What the last session keeps for it and no row has taken yet.
    for (const saved of [restoredEdits.current, restoredBaked.current] as Map<string, unknown>[])
      for (const [path, entry] of [...saved])
        if (isIt(path) && saved.delete(path)) saved.set(to, entry)
    // The one an undo would bring back.
    for (const [id, held] of heldRows.current) heldRows.current.set(id, follow(held))
    const row = tracksRef.current.find((t) => isIt(t.inputPath))
    if (!row) return
    mapTracks(follow)
    void refreshChangedTrack(row.id)
  })

  // One in the background is written like an import's reads. The rest are written in short
  // windows, until a big selection queues more than the reads under way at once.
  function completeRow(current: TrackItem, urgent: boolean): Promise<void> {
    const inFlight = completing.current.get(current.id)
    if (inFlight) return inFlight
    if (!urgent) backgroundReads.current += 1
    const completion = readSlot.current
      .run(current.id, () => completeFromFullRead(current.id, current.inputPath))
      .finally(() => {
        if (!urgent) backgroundReads.current -= 1
      })
    completing.current.set(current.id, completion)
    return completion
  }
  const completeTrackMeta = useStableCallback(async (id: string): Promise<void> => {
    flushMetaPatches()
    const current = tracksRef.current.find((t) => t.id === id)
    if (!current?.metaPartial) return
    const queued = !completing.current.has(id)
    const completion = completeRow(current, true)
    if (queued) readSlot.current.prioritize([id])
    await completion
    flushMetaPatches()
  })

  const completeTracksMeta = useStableCallback((ids: string[]): void => {
    // Asked with the whole selection each time a row changes: a row whose read failed is left
    // alone while it stays selected, or a disk that does not answer is asked once per row read.
    const selected = new Set(ids)
    // A read asked for before the row was selected, for its cover on screen, does not count.
    for (const id of unreadable.current)
      if (!selected.has(id) || !selectedBefore.current.has(id)) unreadable.current.delete(id)
    selectedBefore.current = selected
    const waiting = ids.filter((id) => !completing.current.has(id) && !unreadable.current.has(id))
    if (waiting.length === 0) return
    flushMetaPatches()
    const byId = new Map(tracksRef.current.map((t) => [t.id, t]))
    const queued = waiting.filter((id) => byId.get(id)?.metaPartial)
    for (const id of queued) void completeRow(byId.get(id) as TrackItem, true)
    readSlot.current.prioritize(queued)
  })

  // The rows that came on screen with nothing to paint: a light read left their file's art
  // unread, and their library holds none.
  const artUnread = (t: TrackItem): boolean =>
    !!t.metaPartial && !t.sourcePreview?.coverUrl && !t.embeddedCover
  const readCoversOnScreen = useStableCallback((ids: string[], lookedAt: string[]): void => {
    const wanted = new Set(ids)
    const queued = tracksRef.current.filter(
      (t) => wanted.has(t.id) && artUnread(t) && !completing.current.has(t.id),
    )
    for (const t of queued) void completeRow(t, true)
    readSlot.current.prioritize(queued.map((t) => t.id))
    readSlot.current.prioritize(lookedAt.filter((id) => pending.current.has(id)))
  })
  // Every row of the list, behind whatever is already queued: the DJ asked for the rows
  // with no cover, and a row whose art is unread is not known to have none.
  const readCoversInBackground = useStableCallback((ids: string[]): void => {
    const wanted = new Set(ids)
    for (const t of tracksRef.current)
      if (wanted.has(t.id) && artUnread(t)) void completeRow(t, false)
  })

  async function completeFromFullRead(id: string, path: string): Promise<void> {
    try {
      const read = await window.api.readMeta(path).catch(() => null)
      if (!read || read.failed) {
        unreadable.current.add(id)
        enqueueMetaPatch(id, (t) => ({ ...t, artUnreadable: true }))
        return
      }
      unreadable.current.delete(id)
      const { cover, foreignTags } = read
      enqueueMetaPatch(id, (t) => {
        const art = {
          embeddedCover: cover?.thumbUrl ?? t.embeddedCover,
          embeddedCoverDims:
            cover && cover.width > 0 ? { w: cover.width, h: cover.height } : t.embeddedCoverDims,
        }
        const overReleased =
          !!t.releasedUnread && artOverRelease(art, t, replaceLowResCoverRef.current)
        const adopted =
          (t.coverUrl === undefined && !t.coverRemoved) || overReleased
            ? cover?.thumbUrl
            : undefined
        return {
          ...t,
          metaPartial: false,
          artUnreadable: undefined,
          foreignTags,
          ...art,
          ...(overReleased && { coverPicked: undefined }),
          releasedUnread: undefined,
          ...(adopted && {
            coverUrl: adopted,
            ...(t.processedSignature && {
              processedSignature: withSignatureCover(t.processedSignature, adopted),
            }),
            ...(t.diskSignature && {
              diskSignature: withSignatureCover(t.diskSignature, adopted),
            }),
          }),
          ...(t.metaCleared &&
            t.foreignRemoved && {
              foreignRemoved: [
                ...new Set([...t.foreignRemoved, ...foreignTags.map((tag) => tag.name)]),
              ],
            }),
        }
      })
    } finally {
      completing.current.delete(id)
    }
  }

  // An in-place export rewrote the file this row describes (possibly under a new name),
  // so the row's frozen label and the file's own artwork both went stale. Deliberately
  // not loadTrackMeta: that one merges into meta, consumes the restored-edit overlay and
  // restamps diskSignature — all editor state, none of it ours. A failed read is
  // swallowed and, notably, does not set metaReadFailed: the export that triggered this
  // succeeded, so the file is fine and the row is merely stale.
  //
  // Artwork is re-read into BOTH fields the UI paints from — the list reads
  // embeddedCover, the editor's preview reads coverUrl — because they describe the same
  // bytes. Refreshing only the first left the editor on the pre-conversion image, and the
  // only way out was removing the track and loading it again: the whole collection
  // retouched twice. The staged coverRemoved/metaCleared flags clear here for the same
  // reason: the export they asked for has happened, so leaving them set would make the
  // next export strip a cover the user has since put back.
  const refreshTrackFromDisk = useStableCallback(async (id: string, path: string) => {
    try {
      const { tags, duration, durationWithTags, cover } = await window.api.readMeta(path)
      const { fileName } = parseFileName(path)
      const s = searchFromTags(parseFileName(path), tags)
      enqueueMetaPatch(id, (t) => {
        const refreshed: TrackItem = {
          ...t,
          listLabel: s.title || fileName,
          duration: duration ?? undefined,
          durationWithTags,
          lengthUnread: undefined,
          embeddedCover: cover?.thumbUrl,
          coverUrl: cover?.thumbUrl,
          embeddedCoverDims:
            cover && cover.width > 0 ? { w: cover.width, h: cover.height } : undefined,
          coverRemoved: false,
          metaCleared: false,
        }
        const before = trackSignature(t)
        const after = trackSignature(refreshed)
        return {
          ...refreshed,
          ...(t.processedSignature === before && { processedSignature: after }),
          ...(t.diskSignature === before && { diskSignature: after }),
        }
      })
      flushMetaPatches()
    } catch {
      // Cosmetic: the row keeps the values it already had. Not the length, which was the old
      // file's or worked out from it: the next read would take this one for other audio.
      updateTrack(id, { duration: undefined, lengthUnread: undefined })
    }
  })

  // A row that moved to its copy shows a length worked out from the original. Only the length
  // is read: what the DJ staged since the copy, its cover included, is still on the row.
  const refreshLengthFromDisk = useStableCallback(async (id: string, path: string) => {
    const read = await window.api.readMetaLight(path).catch(() => null)
    updateTrack(id, {
      duration: read?.duration ?? undefined,
      durationWithTags: read?.durationWithTags,
      lengthUnread: undefined,
    })
  })

  const patchReviewedFields = useCallback(
    (path: string, fields: ReviewedFileUpdate['fields']): void =>
      setTracks((prev) =>
        prev.map((t) => (t.inputPath === path ? withReviewedFields(t, fields) : t)),
      ),
    [],
  )

  const addPathsRef = useRef(addPaths)
  addPathsRef.current = addPaths

  // The folder walk reports its audio files as it finds them, so rows appear during a slow
  // (network) import instead of only when the whole tree has been walked — a 560-folder SMB
  // crate takes ~20s to walk but yields its first files after ~1s. Subscribed here rather
  // than at each call site so every import route (drop, picker, Open With) streams alike.
  // The batches repeat paths the awaited expandPaths returns too; addPaths dedupes against
  // the live crate, so the late full result adds only what streaming had not already shown.
  // Flagged as streamed so that final pass recognises the repeats as self-inflicted instead
  // of reporting them to the user as skipped duplicates.
  useEffect(
    () => window.api.onExpandedBatch((paths) => void addPathsRef.current(paths, undefined, true)),
    [],
  )

  // What Surco holds of a watched folder, outputs included: converting into (or inside) it must
  // not offer Surco's own conversions back as "new tracks". Nor what the DJ already declined.
  const unloaded = useCallback((files: string[], held: TrackItem[]): string[] => {
    const loaded = held.flatMap((t) => [
      ...(t.inFiles ? [t.inputPath] : []),
      ...(t.outputPath ? [t.outputPath] : []),
    ])
    return newTrackPaths(files, loaded).filter((p) => !ignoredPaths.current.has(p))
  }, [])

  // The main process watches the folders a crate was loaded from and reports each one's
  // current audio list when it changes. Diff against the live crate (tracksRef, not a render
  // snapshot, since a watch can fire long after mount) and park anything genuinely new for
  // the user to accept.
  useEffect(() => {
    return window.api.onFoldersChanged((root, files) => {
      // An empty crate has no loaded folder to grow, so there is nothing to diff against —
      // every file would look "new". This happens on macOS, where closing the window keeps
      // the app (and its watches) alive: a watch from a prior session can fire against the
      // reopened window's empty list. Drop the event and release the orphaned watch.
      if (!tracksRef.current.some((t) => t.inFiles)) {
        void window.api.unwatchFolders()
        return
      }
      // A folder with no audio at all is a drive that went away: its offer waits for it.
      if (files.length === 0) return
      const was = pendingNewRef.current
      const before = was.find((offer) => offer.root === root)
      // A folder loaded inside another is reported by both, and its tracks are offered once.
      const elsewhere = new Set(was.flatMap((offer) => (offer === before ? [] : offer.paths)))
      const fresh = unloaded(files, tracksRef.current).filter((p) => !elsewhere.has(p))
      if (fresh.join('\n') === (before?.paths.join('\n') ?? '')) return
      // Each folder has its own offer, in the place it had: another that grows takes nothing away.
      const offer = { root, paths: fresh }
      const next = before ? was.map((o) => (o === before ? offer : o)) : [...was, offer]
      offerPending(next.filter((o) => o.paths.length > 0))
    })
  }, [offerPending, unloaded])

  // Files that come in by another way, dropped or picked, leave the offer, and with the crate
  // emptied there is no folder left to offer for.
  useEffect(() => {
    const was = pendingNewRef.current
    if (was.length === 0) return
    if (!tracks.some((t) => t.inFiles)) {
      offerPending(NO_OFFER)
      return
    }
    const next = was.map((offer) => {
      const paths = unloaded(offer.paths, tracks)
      return paths.length === offer.paths.length ? offer : { ...offer, paths }
    })
    if (next.some((offer, i) => offer !== was[i]))
      offerPending(next.filter((o) => o.paths.length > 0))
  }, [tracks, offerPending, unloaded])

  const offeredPaths = (): string[] => pendingNewRef.current.flatMap(({ paths }) => paths)

  const loadPending = useStableCallback((add: (paths: string[]) => void): void => {
    const paths = offeredPaths()
    offerPending(NO_OFFER)
    if (paths.length > 0) add(paths)
  })

  // Declining is remembered: the files stay on disk, so a forgotten offer would come
  // straight back on the watcher's next report. Dragging a declined file in by hand
  // still works — addPaths never consults the ignore set.
  const dismissPending = useStableCallback((): void => {
    for (const path of offeredPaths()) ignoredPaths.current.add(path)
    offerPending(NO_OFFER)
  })

  // A playlist opened from a source is browsing, not importing: the files go through the
  // same add path as a drop so every filter and analysis behaves alike, but stay out of
  // Files, and only the ones not already in the collection are passed on. That keeps a
  // track loaded from Files or another playlist with its edits, and keeps addPaths from
  // reporting it as a skipped duplicate — going back to a playlist is not something the
  // user did twice.
  //
  // The rows go in at once, without waiting for the disk; expandPaths then stats them in
  // the background and the rows whose file is not there are removed. Resolves how many of
  // the playlist's files are not on disk: the paths expandPaths drops are that set, without
  // a second stat per row (a network crate pays ~340 ms per 100 files for it). A re-read
  // landing while an earlier opening is still checking the disk finds those rows loaded and
  // nothing fresh, so it waits for that check and counts what it found: a 0 there spent the
  // playlist's one missing-file notice before the real count arrived.
  async function openSourcePlaylist(
    entries: SourcePlaylistEntry[],
    source: PlaylistSource,
    { fillLoaded = false, reread = false }: { fillLoaded?: boolean; reread?: boolean } = {},
  ): Promise<number> {
    // A row whose tags are still to be written looks unread below, and would get no fill.
    flushMetaPatches()
    // Compared composed: the NAS stores names decomposed while a drop is composed, and one
    // file under both spellings must stay the one row that holds the user's edits. Outputs
    // count as loaded too, as for the folder watcher: a conversion that is not in place
    // repoints the rekordbox row at the output, and the next re-read must not offer it
    // back as a new, unconverted track.
    const same = (p: string): string => p.normalize('NFC')
    const loadedNow = (): Set<string> =>
      new Set(
        tracksRef.current.flatMap((t) => [
          same(t.inputPath),
          ...(t.outputPath ? [same(t.outputPath)] : []),
          ...(t.movedFrom ?? []).map(same),
        ]),
      )
    const loaded = loadedNow()
    for (const e of entries) if (e.path && !e.separator) listedBySource.current.add(same(e.path))
    // The library behind the rows, for the ones that point at the file by path: their preview
    // follows what the library now holds, whichever program it is, and the rows it lists keep
    // their file name.
    const program = source === 'appleMusic' ? null : SOURCE_PROGRAMS[source]
    if (source !== 'appleMusic') {
      const previewOf = new Map(
        entries.flatMap((e) =>
          e.path && !e.separator && e.preview ? [[same(e.path), e.preview] as const] : [],
        ),
      )
      const nextPreview = (t: TrackItem): SourcePreview | undefined =>
        previewOf.get(same(t.inputPath)) ??
        (t.outputPath ? previewOf.get(same(t.outputPath)) : undefined)
      const stale = new Set(
        tracksRef.current
          .filter((t) => {
            const next = nextPreview(t)
            return (
              next !== undefined &&
              (t.previewOf !== source || JSON.stringify(next) !== JSON.stringify(t.sourcePreview))
            )
          })
          .map((t) => t.id),
      )
      if (stale.size > 0)
        mapTracks((t) =>
          stale.has(t.id) ? { ...t, sourcePreview: nextPreview(t), previewOf: source } : t,
        )
    }
    if (source !== 'appleMusic' && SOURCE_PROGRAMS[source].marksOrigin) {
      const listed = new Set(entries.flatMap((e) => (e.path && !e.separator ? [same(e.path)] : [])))
      const unmarked = new Set(
        tracksRef.current.filter((t) => !isFrom(t, source) && listedIn(listed, t)).map((t) => t.id),
      )
      if (unmarked.size > 0)
        mapTracks((t) => (unmarked.has(t.id) ? { ...t, programs: withPrograms(t, [source]) } : t))
    }
    // A row loaded before (from rekordbox, or dropped in) is the same file Music lists, so it
    // takes the identity a fresh row gets. Without it a Discogs retitle broke the tag match
    // and the button offered to add a song Music already held. By input path only: a row
    // whose output Music lists already carries the persistent ID its add returned.
    // It takes the fill a fresh row gets on import too: the editor's own ask to Music skips
    // a row marked as Music's. A row still reading its tags, cleared, or already filled is
    // left as the editor's ask would leave it.
    if (source === 'appleMusic') {
      const entryOf = new Map(
        entries.flatMap((e) => (e.path && !e.separator ? [[same(e.path), e] as const] : [])),
      )
      const unstamped = new Set(
        tracksRef.current
          .filter((t) => entryOf.has(same(t.inputPath)) && !t.fromAppleMusic)
          .map((t) => t.id),
      )
      if (unstamped.size > 0)
        mapTracks((t) => {
          if (!unstamped.has(t.id)) return t
          const entry = entryOf.get(same(t.inputPath))
          const id = entry?.musicPersistentId
          const fills = entry && !t.loadingMeta && !t.metaCleared && !t.appleMusicFilled
          return {
            ...t,
            ...(fills && appleMusicFillPatch(t, entry.meta)),
            fromAppleMusic: true,
            ...(id && !t.musicPersistentId && { musicPersistentId: id }),
          }
        })
    }
    // Every cue save, edit and refocus reads the playlist again, and a file the disk lacks is
    // never a row: offered as new each time, it was added, analysed and removed on every read.
    // A re-read leaves it out; an opening asks the disk again, so a file put back shows up.
    const named = new Set(entries.flatMap((e) => (e.path && !e.separator ? [same(e.path)] : [])))
    if (!reread) for (const p of named) goneFromDisk.current.delete(p)
    const knownGone = new Set([...named].filter((p) => goneFromDisk.current.has(p)))
    const fresh = entries.filter(
      (e): e is SourcePlaylistEntry & { path: string } =>
        !e.separator &&
        e.path !== null &&
        !loaded.has(same(e.path)) &&
        !knownGone.has(same(e.path)),
    )
    // A row loaded before its rekordbox or Traktor playlist was opened gets the BPM, key and
    // stars the entry holds, as a fresh one does: only its empty fields, so what it holds
    // wins, and as part of what was read (both snapshots take it), so it is not an edit to convert. Once
    // per opening (the caller says which): every edit re-reads the playlist, and a gap the
    // user cleared must not come back on the next reorder. Rows still reading their tags
    // are left to that read.
    if (program?.fillsLoaded && fillLoaded) {
      const fromEntry = new Map(
        entries.flatMap((e) => (e.path && !e.separator ? [[same(e.path), e.meta] as const] : [])),
      )
      const gaps = (t: TrackItem) => {
        const from = fromEntry.get(same(t.inputPath))
        return (meta: TrackMetadata): TrackMetadata =>
          from
            ? fillFromAppleMusic(meta, { bpm: from.bpm, key: from.key, rating: from.rating })
            : meta
      }
      const touched = new Set(
        tracksRef.current
          .filter((t) => !t.loadingMeta && gaps(t)(t.meta) !== t.meta)
          .map((t) => t.id),
      )
      if (touched.size > 0)
        mapTracks((t) => {
          if (!touched.has(t.id)) return t
          const fill = gaps(t)
          const diskSignature = t.diskSignature && withSignatureMeta(t.diskSignature, fill)
          return {
            ...t,
            meta: fill(t.meta),
            ...(diskSignature && { diskSignature, fillSignature: diskSignature }),
            ...(t.processedSignature && {
              processedSignature: withSignatureMeta(t.processedSignature, fill),
            }),
          }
        })
    }
    const checks = new Set([...named].flatMap((p) => checkingDisk.current.get(p) ?? []))
    const goneElsewhere = async (): Promise<number> => {
      const found = await Promise.all(checks)
      return new Set(found.flatMap((g) => [...g].filter((p) => named.has(p)))).size
    }
    if (fresh.length === 0) return knownGone.size + (await goneElsewhere())
    // Staged BEFORE adding: the rows created below must find the stamp waiting.
    for (const e of fresh) {
      appleMusicMeta.current.set(e.path, e.meta)
      if (source === 'appleMusic') {
        pendingSeed.current.set(e.path, {
          fromAppleMusic: true,
          ...(e.musicPersistentId ? { musicPersistentId: e.musicPersistentId } : {}),
        })
      }
      if (source !== 'appleMusic')
        pendingSeed.current.set(e.path, {
          programs: [source],
          ...(e.preview && { sourcePreview: e.preview, previewOf: source }),
        })
    }
    const freshPaths = [...new Map(fresh.map((e) => [same(e.path), e.path])).values()]
    let answer: (gone: Set<string>) => void = () => {}
    const check = new Promise<Set<string>>((resolve) => {
      answer = resolve
    })
    for (const p of freshPaths) checkingDisk.current.set(same(p), check)
    let gone = new Set<string>()
    try {
      await addPaths(freshPaths, undefined, false, false)
      const onDisk = new Set((await window.api.expandPaths(freshPaths)).map(same))
      gone = new Set(freshPaths.filter((p) => !onDisk.has(same(p))).map(same))
      for (const p of gone) goneFromDisk.current.add(p)
    } finally {
      for (const p of freshPaths)
        if (checkingDisk.current.get(same(p)) === check) checkingDisk.current.delete(same(p))
      answer(gone)
    }
    // A staged path the disk lacks may never have been consumed by a row, and would leak
    // into a later unrelated load of that same file.
    for (const e of fresh) {
      if (!gone.has(same(e.path))) continue
      appleMusicMeta.current.delete(e.path)
      pendingSeed.current.delete(e.path)
    }
    const goneRows = tracksRef.current.filter((t) => gone.has(same(t.inputPath))).map((t) => t.id)
    for (const p of gone) listedBySource.current.delete(p)
    if (goneRows.length > 0) {
      removeTracks(goneRows)
      const added = new Set(freshPaths.map(same))
      const firstKept = tracksRef.current.find(
        (t) => added.has(same(t.inputPath)) && !gone.has(same(t.inputPath)),
      )
      if (firstKept)
        setSelection((s) => (s.anchor ? s : { ids: [firstKept.id], anchor: firstKept.id }))
    }
    const goneTracks =
      source === 'appleMusic'
        ? fresh.flatMap((e) =>
            gone.has(same(e.path)) && e.musicPersistentId
              ? [{ persistentId: e.musicPersistentId, path: e.path }]
              : [],
          )
        : []
    const relocated = new Set(
      goneTracks.length > 0 && onMusicFilesGoneRef.current
        ? await onMusicFilesGoneRef.current(goneTracks).catch(() => [])
        : [],
    )
    const moved = new Set(
      goneTracks.filter((t) => relocated.has(t.persistentId)).map((t) => same(t.path)),
    )
    return gone.size - moved.size + knownGone.size + (await goneElsewhere())
  }

  // Publishes to the live crate as well as to state, for the same reason the import
  // batches do above: a caller that patches a track and then acts on it in the same tick
  // reads tracksRef, which the render-time assignment does not refresh until React
  // repaints. The replacement flow does exactly that — it stamps the copy to supersede and
  // converts immediately — and without this the conversion ran against the unstamped
  // track, adding a second Apple Music entry and leaving rekordbox on the old file.
  const updateTrack = useCallback((id: string, patch: Partial<TrackItem>): void => {
    const held = heldRows.current.get(id)
    if (held) heldRows.current.set(id, patchedTrack(held, patch))
    tracksRef.current = patchedRow(tracksRef.current, id, patch)
    setTracks((prev) => patchedRow(prev, id, patch))
  }, [])
  const holdTracks = useCallback((rows: TrackItem[]): void => {
    for (const t of rows) heldRows.current.set(t.id, t)
  }, [])
  const heldTrack = useCallback((id: string) => heldRows.current.get(id), [])
  const dropHeldTracks = useCallback((ids: string[]): void => {
    for (const id of ids) heldRows.current.delete(id)
  }, [])

  // The same ref-then-state publish as updateTrack, for a patch that depends on each row.
  const mapTracks = useCallback((patch: (t: TrackItem) => TrackItem): void => {
    tracksRef.current = tracksRef.current.map(patch)
    setTracks((prev) => prev.map(patch))
  }, [])

  // Writes a shared-field edit (or a dropped cover) onto every selected track at once —
  // the multi-select write path behind the editor's common-field form.
  // Through mapTracks like the rest: ⌘⏎ right after the edit converts from tracksRef in
  // the same tick, and the first rows went out with the value the DJ had just replaced.
  const updateTracksMeta = useCallback(
    (ids: string[], metaPatch: Partial<TrackMetadata>): void => {
      const targets = new Set(ids)
      mapTracks((t) => (targets.has(t.id) ? { ...t, meta: { ...t.meta, ...metaPatch } } : t))
    },
    [mapTracks],
  )

  const patchTracks = useCallback(
    (ids: string[], patch: Partial<TrackItem>): void => {
      const targets = new Set(ids)
      mapTracks((t) => (targets.has(t.id) ? patchedTrack(t, patch) : t))
    },
    [mapTracks],
  )

  // Bulk "clear everything": unlike patchTracks' flat patch, foreignRemoved must be
  // each track's OWN foreign tag names, so this reads t.foreignTags per row instead
  // of taking a shared patch.
  const clearExtrasTracks = useCallback(
    (ids: string[]): void => {
      const targets = new Set(ids)
      mapTracks((t) =>
        targets.has(t.id)
          ? {
              ...t,
              coverRemoved: true,
              // Off the preview as well as off the next export, matching the single-track
              // clear: a staged removal that still shows the artwork reads as a no-op.
              coverUrl: undefined,
              metaCleared: true,
              foreignRemoved: (t.foreignTags ?? []).map((tag) => tag.name),
              // A clear hands the tracks back to the sweep, like the single-track clear.
              handEdited: undefined,
            }
          : t,
      )
    },
    [mapTracks],
  )

  // Merges each track's own filename-derived tags into its metadata (one patch per id),
  // leaving fields the pattern didn't match untouched.
  const deriveTracks = useCallback(
    (patches: { id: string; meta: Partial<TrackMetadata> }[]): void => {
      const byId = new Map(patches.map((p) => [p.id, p.meta]))
      mapTracks((t) => (byId.has(t.id) ? { ...t, meta: { ...t.meta, ...byId.get(t.id) } } : t))
    },
    [mapTracks],
  )

  // Drops a subset of rows from the list (the selection, or the filtered-visible set) —
  // the "empty" action when a format filter or selection is active, so the hidden
  // FLAC/WAV rows survive. Unlike clearTracks this keeps the folder watcher: tracks
  // remain, so a later added file should still show up.
  const removeTracks = useCallback(
    (ids: string[], everywhere = false): void => {
      const drop = new Set(ids)
      const leaving = tracksRef.current.filter((t) => drop.has(t.id))
      const stays = new Set(
        !everywhere && filesOpenRef.current
          ? leaving.filter((t) => listedIn(listedBySource.current, t)).map((t) => t.id)
          : [],
      )
      const removed = leaving.filter((t) => !stays.has(t.id))
      const without = (list: TrackItem[]): TrackItem[] =>
        list.flatMap((t) =>
          stays.has(t.id) ? [{ ...t, inFiles: false }] : drop.has(t.id) ? [] : [t],
        )
      const before = tracksRef.current
      // At once in the ref too: new cuts can put another file at the path of one that leaves.
      tracksRef.current = without(before)
      setTracks(without)
      setSelection((s) => ({
        ids: s.ids.filter((id) => !drop.has(trackIdOfKey(id))),
        anchor: s.anchor && drop.has(trackIdOfKey(s.anchor)) ? null : s.anchor,
      }))
      for (const track of leaving) {
        ignoredPaths.current.add(track.inputPath)
        if (track.outputPath) ignoredPaths.current.add(track.outputPath)
      }
      settleAll(removed.map((t) => t.id))
      tellLeft(before, new Set(removed.map((t) => t.id)))
      onRemoveRef.current(removed)
    },
    [setSelection, settleAll, tellLeft],
  )

  // A row read under a date remembered from last launch shows the file as it was then; the
  // background check reports the ones changed or gone since. Those are read again (what the
  // user typed stays), except a playlist row whose file went: it goes, as it would have had
  // the file been missing when the playlist opened. A row being converted is left to it.
  const onSourceFilesGoneRef = useRef(onSourceFilesGone)
  onSourceFilesGoneRef.current = onSourceFilesGone
  useEffect(
    () =>
      window.api.onFilesChanged(({ changed, gone }) => {
        const same = (p: string): string => p.normalize('NFC')
        const went = new Set(gone.map(same))
        const touched = new Set([...changed.map(same), ...went])
        const dropped: string[] = []
        for (const t of tracksRef.current) {
          if (t.status === 'processing' || !touched.has(same(t.inputPath))) continue
          if (went.has(same(t.inputPath)) && !t.inFiles) {
            dropped.push(t.id)
            goneFromDisk.current.add(same(t.inputPath))
          } else {
            // Nobody waits on these, and a library retagged elsewhere reports thousands.
            backgroundReads.current += 1
            void readSlot.current
              .run(t.id, () => readChangedTrack(t.id))
              .finally(() => {
                backgroundReads.current -= 1
                if (backgroundReads.current === 0) flushMetaPatches()
              })
          }
        }
        if (dropped.length === 0) return
        for (const p of went) listedBySource.current.delete(p)
        removeTracks(dropped)
        onSourceFilesGoneRef.current?.(dropped.length)
      }),
    [readChangedTrack, removeTracks, flushMetaPatches],
  )

  // positions[i] is where rows[i] stood when it left. They go back smallest first. A position
  // past the end of the list as it is now (rows added or moved meanwhile) puts the row last.
  const restoreTracks = useStableCallback((rows: TrackItem[], positions?: number[]): void => {
    flushMetaPatches()
    const { paths, inFiles } = crateByPath()
    const given = rows.map((t, i) => ({ row: t, at: positions?.[i] ?? Number.MAX_SAFE_INTEGER }))
    // A row of the gesture that is back already does not go in again. Positions count the
    // gesture's earlier rows, so each one left out moves the ones after it up by one.
    const skipped = given.filter(({ row }) => paths.has(row.inputPath)).map(({ at }) => at)
    const placed = given
      .filter(({ row }) => !paths.has(row.inputPath))
      .map(({ row, at }) => ({ row, at: at - skipped.filter((s) => s < at).length }))
      .sort((a, b) => a.at - b.at)
      .map(({ row, at }) => ({ row: heldRows.current.get(row.id) ?? row, at }))
    const back = placed.map(({ row }) => row)
    for (const t of rows) heldRows.current.delete(t.id)
    const rejoin = new Set(
      rows
        .filter((t) => t.inFiles && paths.has(t.inputPath) && !inFiles.has(t.inputPath))
        .map((t) => t.inputPath),
    )
    const restore = (list: TrackItem[]): TrackItem[] => {
      const next = list.map((t) => (rejoin.has(t.inputPath) ? { ...t, inFiles: true } : t))
      for (const { row, at } of placed) next.splice(at, 0, row)
      return next
    }
    tracksRef.current = restore(tracksRef.current)
    setTracks(restore)
    // Merged against the row as an import makes it: whatever was done to it since stays.
    for (const t of back)
      if (t.loadingMeta) {
        const { id, sourcePreview, previewOf, programs } = t
        void loadTrackMeta({ ...newTrack(t.inputPath), id, sourcePreview, previewOf, programs })
      }
  })

  function clearTracks(): void {
    const cleared = tracksRef.current
    // An import still reading is reading for a crate that no longer exists: without
    // this the pill kept counting toward a total whose rows had just been emptied out.
    const unread = stopImports()
    offerPending(NO_OFFER)
    // Emptying the list is a context change like an import: drop any full-window maximized
    // view now, so it can't linger on the store and re-open over the next crate's still-
    // analyzing spectrum. Belt-and-braces with the clear in addPaths.
    clearMaximizedSection()
    // Stop watching the emptied crate's folders; the next folder load rebuilds the watcher.
    void window.api.unwatchFolders()
    if (filesOpenRef.current && cleared.some((t) => listedIn(listedBySource.current, t))) {
      removeTracks(cleared.map((t) => t.id))
      dropUnread(unread)
      return
    }
    setTracks([])
    setSelection({ ids: [], anchor: null })
    ignoredPaths.current.clear()
    tellLeft(cleared, new Set(cleared.map((t) => t.id)))
    onClearRef.current(cleared)
  }

  const readNext = useCallback((ids: string[]): void => readSlot.current.prioritize(ids), [])
  const prioritizeReads = useCallback(
    (ids: string[]): void => {
      readNext(ids)
      askOnScreen(ids)
    },
    [readNext, askOnScreen],
  )

  // Stops an import mid-flight: the reads already running finish (their results are
  // worth keeping) and nothing further is asked or read. Gives the rows that never got
  // their tags read.
  function stopImports(): Set<string> {
    const unread = new Set<string>()
    for (const [id, row] of pending.current) {
      if (!row.reading) unread.add(id)
      answeredFor(row)
    }
    pending.current.clear()
    disks.current.clear()
    readSlot.current.unreserve(unread)
    progressPending.current = false
    setImportProgress(null)
    return unread
  }

  // The rows that never got their tags read carry nothing but a filename, and leaving them
  // would put rows in the crate that look like tracks with no metadata. Rows already read are
  // finished work and stay — cancel means "stop working", not "undo".
  function dropUnread(unread: ReadonlySet<string>): void {
    const before = tracksRef.current
    tracksRef.current = before.filter((t) => !unread.has(t.id))
    setTracks((prev) => prev.filter((t) => !unread.has(t.id)))
    tellLeft(before, unread)
  }

  function cancelImport(): void {
    dropUnread(stopImports())
  }

  return {
    tracks,
    pendingNew,
    loadPending,
    dismissPending,
    importProgress,
    cancelImport,
    setTracks,
    tracksRef,
    addPaths,
    addQuietly,
    followFile,
    seedRestoredEdits,
    dropRestoredEdits,
    seedRestoredBaked,
    holdTracks,
    heldTrack,
    dropHeldTracks,
    restoreTracks,
    prioritizeReads,
    readNext,
    openSourcePlaylist,
    updateTrack,
    stageTrack,
    mapTracks,
    updateTracksMeta,
    patchTracks,
    clearExtrasTracks,
    deriveTracks,
    startOverTrack,
    rereadTrackMeta,
    refreshChangedTrack,
    completeTrackMeta,
    completeTracksMeta,
    readCoversOnScreen,
    readCoversInBackground,
    refreshTrackFromDisk,
    refreshLengthFromDisk,
    patchReviewedFields,
    removeTracks,
    clearTracks,
  }
}
