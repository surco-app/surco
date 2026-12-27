import { type Dirent, existsSync, readdirSync, readlinkSync } from 'node:fs'
import { readFile, stat, unlink, utimes, writeFile } from 'node:fs/promises'
import log from 'electron-log/main'
import type { LibraryRemoveOutcome } from '../shared/types'
import type { MeasuredPair } from './duplicateReplace'
import { backupOf } from './libraryBackups'
import { type SessionBackup, writeBackup } from './rekordboxSessionBackup'
import { renameWithRetry } from './renameRetry'
import { replacedCueShift, traktorReplaceShift } from './replaceCueShift'
import { readEmbeddedCover } from './tags'
import { refreshCachedCoverArt } from './traktorCoverCache'
import {
  applyPatches,
  cuesUnmoved,
  cuesWritten,
  detachedOutputPaths,
  matchedEntryFacts,
  matchedPatchCount,
  type NmlLocation,
  type NmlPatch,
  type NmlReplaceOutcome,
  namesKept,
  type OnDisk,
  refreshedCoverIds,
  removeFromNml,
  replaceDuplicateInNml,
  stayedRelocations,
  writtenKeys,
} from './traktorNml'
import { type LostList, listsLost, playlistsNaming } from './traktorPlaylistModel'
import { traktorFileOf, traktorPathOf } from './traktorPlaylists'
import { isTraktorRunning } from './traktorProcess'

// Writes converted tracks back into the user's real collection.nml — the whole Traktor
// library (every track, playlist and play-count) in one file. Best-effort like tags.ts's
// cue handling: the audio conversion already succeeded on disk by the time this runs, so
// nothing here throws to its caller. Every failure path returns a reason instead.

// One backup, always the same name, overwritten on every write — the same bargain
// engineLibrary.ts strikes with m.db.surco-backup. Dated copies were the first shape,
// but every lone conversion writes the collection, so converting three tracks one by
// one left three .bak files beside it: clutter in the user's own folder for something
// he only wants as a safety net. What he can lose is the state before the previous
// write, which the write he is undoing had already replaced anyway.

// …and one dated copy per momento, taken through the session each writer is handed before
// its first write and left alone until the next momento (see rekordboxSessionBackup.ts):
// the per-write copy above no longer holds the DJ's collection after a second save, this
// one still does.

// How far ahead of the collection a detached conversion's timestamp is placed. Seconds
// rather than milliseconds because the comparison has to survive a filesystem that
// stores whole-second mtimes, and because Traktor reads it on a later launch, not now.
const MTIME_LEAD_MS = 5000

export interface SyncResult {
  written: boolean
  matched: number
  reason?: 'traktor-running' | 'backup-failed' | 'no-matches' | 'unreadable' | 'write-failed'
  // Once the collection was read: the FILE of the entry each patch matched in it, in the
  // order given, null where Traktor had none (see matchedEntryFacts).
  before?: (string | null)[]
  // What the write did to the cues of those same entries (cuesWritten, cuesUnmoved).
  cuesKept?: (boolean | null)[]
  cuesUnmoved?: (boolean | null)[]
  // The playlists naming those same entries, read at the same time.
  lists?: ({ id: string; name: string }[] | null)[]
  // The ones among them that no longer name the entry in what was written (listsLost).
  listsLost?: (LostList[] | null)[]
  stayed?: string[]
  // The tracks whose name Traktor spells its own way, left as they were (namesKept).
  namesKept?: number
}

export async function syncCollection(
  nmlPath: string,
  patches: NmlPatch[],
  session: SessionBackup,
  bootVolume = bootVolumeName(),
): Promise<SyncResult> {
  // Traktor loads collection.nml once at launch and rewrites it whole on quit, so a
  // write while it's open is invisible until restart at best, silently reverted at
  // worst — see traktorProcess.ts. Checked again below, right before the swap.
  if (await isTraktorRunning()) {
    return { written: false, matched: 0, reason: 'traktor-running' }
  }

  let original: string
  try {
    original = await readFile(nmlPath, 'utf8')
  } catch {
    return { written: false, matched: 0, reason: 'unreadable' }
  }

  const located = patches.map((p) =>
    withoutLostMove(
      {
        ...p,
        volume: p.volume || bootVolume,
        outputVolume: p.outputVolume || bootVolume,
      },
      bootVolume,
    ),
  )
  const onDisk: OnDisk = (entry) =>
    existsSync(traktorFileOf(original.slice(entry.start, entry.end), bootVolume))
  const patched = applyPatches(original, located, onDisk)
  const { before, cues, keys } = matchedEntryFacts(original, located, onDisk)
  const cuesKept = cuesWritten(patched, located, before, cues, bootVolume)
  const unmoved = cuesUnmoved(patched, located, before, cues, bootVolume)
  const lists = playlistsNaming(original, keys)
  // Every sync comes through here, a tag fix included: the written collection is read again
  // only when a patch moves an entry some playlist names, the one way a key can stop naming it.
  const moves = located.some((p) => p.newFile !== undefined || p.relocates === true)
  const lost = listsLost(
    patched,
    lists,
    moves && lists.some((named) => named?.length)
      ? writtenKeys(patched, located, before, bootVolume)
      : [],
  )
  const unmovable = located.filter((p, i) => patches[i].relocates && !p.relocates)
  const stayed = [...stayedRelocations(original, located, onDisk), ...unmovable].map((p) =>
    traktorPathOf(p.outputVolume ?? '', p.outputDir ?? '', p.outputFile ?? '', bootVolume),
  )
  const ownNames = namesKept(original, located, bootVolume)
  const facts = {
    before,
    cuesKept,
    cuesUnmoved: unmoved,
    lists,
    listsLost: lost,
    ...(stayed.length > 0 ? { stayed } : {}),
    ...(ownNames > 0 ? { namesKept: ownNames } : {}),
  }
  if (patched === original) {
    // A patch that matched nothing is the normal "Traktor doesn't have this track"
    // case, not a failure — no backup, no write, disk untouched.
    return { written: false, matched: 0, reason: 'no-matches', ...facts }
  }

  const failure = await writeCollection(nmlPath, patched, session)
  if (failure) return { written: false, matched: 0, reason: failure }

  // Only now the collection is actually on disk. Traktor draws the library's artwork
  // from its own thumbnail cache, never from the audio file, so a converted track keeps
  // showing the old picture until those cached files carry the new one — clearing
  // COVERARTID would only send it back to the same stale cache (see
  // traktorCoverCache.ts). Read off `original`, which still has the ids, and after the
  // rename so a sync that never landed leaves a matching cache alone.
  refreshCachedCoverArt(nmlPath, refreshedCoverIds(original, located, onDisk), readEmbeddedCover)

  // A conversion that coexists with its source just had the inherited AUDIO_ID and
  // COVERARTID stripped, so Traktor knows no artwork for it and has nothing cached to
  // refresh above. It builds an independent id and cache entry only when it finds the
  // audio newer than the collection it just read, so without this the converted track
  // shows no cover at all rather than the one embedded in the file.
  //
  await markNewerThanCollection(nmlPath, detachedOutputPaths(original, located, onDisk))

  return { written: true, matched: matchedPatchCount(original, located, onDisk), ...facts }
}

// A replace's patch is recorded as soon as the conversion lands, before the steps that can
// still fail it: with Apple Music only and Music not copying files into its folder, the
// entry and the temp file are deleted after it. Moving the entry onto an output that is gone
// would leave the DJ's track, cues and playlists on nothing, so the move is dropped and the
// entry stays on the old file, where the check finds it still old and keeps that file. Same
// reasoning as the onDisk guard above and rekordbox's output-missing.
function withoutLostMove(patch: NmlPatch, bootVolume: string): NmlPatch {
  const { outputVolume, outputDir, outputFile } = patch
  if (!patch.relocates || outputVolume === undefined || !outputDir || !outputFile) return patch
  if (existsSync(traktorPathOf(outputVolume, outputDir, outputFile, bootVolume))) return patch
  const { relocates: _relocates, ...kept } = patch
  return kept
}

// Traktor builds a track's cover only when it finds the audio newer than the collection it
// read (measured 29/10/2026 with Traktor Play 4.5.1), so a file the collection names with
// no cover id of its own is dated past the collection's last write.
//
// Ahead of the NML's own timestamp, not merely "now": the collection was written
// microseconds earlier, and on a filesystem with coarse timestamps the two would
// otherwise land on the same second and Traktor would not count the file as newer.
export async function markNewerThanCollection(nmlPath: string, files: string[]): Promise<void> {
  if (files.length === 0) return
  try {
    const writtenAt = (await stat(nmlPath)).mtimeMs
    const newer = new Date(Math.max(Date.now(), writtenAt) + MTIME_LEAD_MS)
    for (const file of files) {
      // Per file: a read-only or missing output must not stop the rest from being
      // touched, and the collection on disk is already correct either way.
      await utimes(file, newer, newer).catch(() => {})
    }
  } catch {
    // The collection is written and the sync succeeded. A failure to read its timestamp
    // only postpones Traktor noticing the new cover; it must not report the sync failed.
  }
}

// The backup, the second check that Traktor is closed and the write-then-rename every
// collection write goes through.
export function writeCollection(
  nmlPath: string,
  patched: string,
  session: SessionBackup,
): Promise<SyncResult['reason'] | null>
export function writeCollection(
  nmlPath: string,
  patched: string,
  session: SessionBackup,
  stillAsRead: () => Promise<boolean>,
): Promise<SyncResult['reason'] | 'changed' | null>
export async function writeCollection(
  nmlPath: string,
  patched: string,
  session: SessionBackup,
  stillAsRead?: () => Promise<boolean>,
): Promise<SyncResult['reason'] | 'changed' | null> {
  try {
    await session.ensure(nmlPath)
    await writeBackup(nmlPath, backupOf(nmlPath, 'backup'))
  } catch (e) {
    log.warn(`Traktor collection: backup of ${nmlPath} failed: ${(e as Error).message}`)
    // No backup, no write. A write without a recoverable copy behind it is the one
    // outcome this whole module exists to rule out.
    return 'backup-failed'
  }

  // Traktor can have launched during the read/backup above; check again right before
  // the swap so the vulnerable window shrinks to the rename itself. Mirrors
  // engineLibrary.ts's writeBatch, which checks Engine DJ at the same two points.
  if (await isTraktorRunning()) return 'traktor-running'

  // Write-then-rename so a crash mid-write can never leave a truncated collection.
  // The conversion on disk already succeeded by the time we get here (see the module
  // comment), so a write/rename failure — disk full, read-only volume — must return a
  // reason like every other failure path here, not throw past a caller that already
  // told the DJ their files were converted.
  const tmp = `${nmlPath}.surco-tmp`
  try {
    await writeFile(tmp, patched)
    // What was patched was worked out off the main process; a save that landed meanwhile is
    // left in place rather than overwritten.
    if (stillAsRead && !(await stillAsRead())) {
      await unlink(tmp).catch(() => {})
      return 'changed'
    }
    await renameWithRetry(tmp, nmlPath)
  } catch (e) {
    log.warn(`Traktor collection: write of ${nmlPath} failed: ${(e as Error).message}`)
    // The backup taken above is what actually protects the collection; the leftover
    // tmp file is not — left behind, it would keep shadowing every later sync at the
    // same path, so clear it before reporting the failure. Best-effort: if even the
    // unlink fails, the reason returned still stands.
    await unlink(tmp).catch(() => {})
    return 'write-failed'
  }
  return null
}

export interface DuplicateCollectionResult {
  written: boolean
  outcomes: (NmlReplaceOutcome | 'skipped')[]
  reason?: SyncResult['reason']
}

interface VolumesFs {
  readdir: () => Pick<Dirent, 'name' | 'isSymbolicLink'>[]
  readlink: (path: string) => string
}

const volumesFs: VolumesFs = {
  readdir: () => readdirSync('/Volumes', { withFileTypes: true }),
  readlink: (path) => readlinkSync(path),
}

export function bootVolumeName(fs: VolumesFs = volumesFs): string {
  try {
    for (const entry of fs.readdir()) {
      if (!entry.isSymbolicLink()) continue
      try {
        if (fs.readlink(`/Volumes/${entry.name}`) === '/') return entry.name
      } catch {}
    }
  } catch {}
  return ''
}

// When the user removes duplicate copies from Music, the collection moves to the copies
// they kept (see replaceDuplicateInNml), in one write with the same guards as a sync.
export async function replaceDuplicatesInCollection(
  nmlPath: string,
  pairs: { from: NmlLocation; to: NmlLocation; measure?: MeasuredPair['measure'] }[],
  session: SessionBackup,
): Promise<DuplicateCollectionResult> {
  const skipped = (reason: SyncResult['reason']): DuplicateCollectionResult => ({
    written: false,
    reason,
    outcomes: pairs.map(() => 'skipped'),
  })
  const read = async (): Promise<{ nml: string } | { reason: SyncResult['reason'] }> => {
    if (await isTraktorRunning()) return { reason: 'traktor-running' }
    return readFile(nmlPath, 'utf8').then(
      (nml) => ({ nml }),
      () => ({ reason: 'unreadable' as const }),
    )
  }
  const bootVolume = bootVolumeName()
  // Decoding takes seconds a pair, and a Traktor opened, edited and quit meanwhile has saved its
  // collection: the measures are taken on a first read, and the write is built from the file
  // read again after them, as it is right before the write.
  const first = await read()
  if ('reason' in first) return skipped(first.reason)
  const cueShifts = new Map<number, NmlPatch['cueShift']>()
  let scan = first.nml
  for (const [i, { from, to, measure }] of pairs.entries()) {
    const result = replaceDuplicateInNml(scan, { from, to }, bootVolume)
    scan = result.nml
    // Only an entry the collection moves takes a measure: a pair Traktor does not hold, or holds
    // on both files, costs no decode.
    if (result.outcome !== 'repointed' || !measure) continue
    const { shift, traktorCodecMs } = await measure()
    cueShifts.set(i, replacedCueShift(traktorReplaceShift(shift, traktorCodecMs ?? 0)))
  }
  const again = cueShifts.size > 0 ? await read() : first
  if ('reason' in again) return skipped(again.reason)
  const original = again.nml
  let patched = original
  const outcomes: DuplicateCollectionResult['outcomes'] = []
  for (const [i, { from, to, measure }] of pairs.entries()) {
    let result = replaceDuplicateInNml(patched, { from, to }, bootVolume)
    if (result.outcome === 'repointed' && measure) {
      // The collection saved meanwhile moves an entry the first read did not: it waits for a
      // run that measures it rather than moving blindly.
      if (!cueShifts.has(i)) {
        outcomes.push('skipped')
        continue
      }
      const asReplace = { cueShift: cueShifts.get(i) }
      result = replaceDuplicateInNml(patched, { from, to, asReplace }, bootVolume)
    }
    patched = result.nml
    outcomes.push(result.outcome)
  }
  if (patched === original) return { written: false, outcomes }
  const failure = await writeCollection(nmlPath, patched, session)
  if (!failure) return { written: true, outcomes }
  const lost = failure === 'write-failed' ? 'failed' : 'skipped'
  return {
    written: false,
    reason: failure,
    outcomes: outcomes.map((o) => (o === 'repointed' || o === 'replaced' ? lost : o)),
  }
}

// When the user throws files away from Music, the collection forgets them (see
// removeFromNml), in one write with the same guards as a sync.
export async function removeFromCollection(
  nmlPath: string,
  locs: NmlLocation[],
  session: SessionBackup,
  ensureClosed?: () => Promise<boolean>,
): Promise<{ written: boolean; reason?: SyncResult['reason']; outcomes: LibraryRemoveOutcome[] }> {
  const skipped = (reason: SyncResult['reason']) => ({
    written: false,
    reason,
    outcomes: locs.map((): LibraryRemoveOutcome => 'skipped'),
  })
  // Traktor holds the collection in memory and saves it on quit, so the prompt comes before the
  // read: a read taken while it runs may be stale, and a patch built from it would overwrite
  // what Traktor saves on closing. The asker answers true at once when Traktor is not running.
  const closed = ensureClosed ? await ensureClosed() : !(await isTraktorRunning())
  if (!closed) return skipped('traktor-running')
  let original: string
  try {
    original = await readFile(nmlPath, 'utf8')
  } catch {
    return skipped('unreadable')
  }
  let patched = original
  const bootVolume = bootVolumeName()
  const outcomes = locs.map((loc): LibraryRemoveOutcome => {
    const result = removeFromNml(patched, loc, bootVolume)
    patched = result.nml
    return result.outcome
  })
  if (patched === original) return { written: false, outcomes }
  const failure = await writeCollection(nmlPath, patched, session)
  if (!failure) return { written: true, outcomes }
  const lost = failure === 'write-failed' ? 'failed' : 'skipped'
  return {
    written: false,
    reason: failure,
    outcomes: outcomes.map((o) => (o === 'removed' ? lost : o)),
  }
}
