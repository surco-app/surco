import log from 'electron-log/main'
import type { LibraryRemoveOutcome } from '../shared/types'
import type { LibraryRemoveReport } from './libraryRemoveReport'
import { songIn } from './virtualdjCuesWrite'
import { withVirtualdjSongRemoved } from './virtualdjDatabaseWrite'
import { readVirtualdjLibrary, type VirtualdjRoot } from './virtualdjLibrary'
import {
  commitVirtualdjDraft,
  createVirtualdjDraft,
  type VirtualdjCommit,
  type VirtualdjCommitDeps,
  type VirtualdjDraft,
} from './virtualdjLibraryWrite'
import { dropVirtualdjListRows } from './virtualdjListsWrite'
import { virtualdjPathKey } from './virtualdjPaths'

const ATTEMPTS = 3

function removedSong(draft: VirtualdjDraft, roots: VirtualdjRoot[], path: string): boolean {
  const found = songIn(draft, roots, path)
  if (!found) return false
  const without = withVirtualdjSongRemoved(found.xml, found.song.path)
  if (without === null) return false
  draft.write(found.file, without)
  return true
}

export interface VirtualdjRemoveDeps extends VirtualdjCommitDeps {
  // Asked before the database is read, because a running VirtualDJ may hold songs it has not
  // saved yet. It answers true at once when VirtualDJ is not running.
  ensureClosed?: () => Promise<boolean>
}

// Why a commit wrote nothing, worded the way the Activity row tells it: a draft that kept
// changing and a write whose result is unknown both mean the database was not written.
function refusalOf(commit: VirtualdjCommit): string {
  if (commit === 'cancelled') return 'virtualdj-running'
  if (commit === 'backup-failed' || commit === 'unreadable') return commit
  return 'write-failed'
}

export async function removeVirtualdjSongs(
  requested: string[],
  deps: VirtualdjRemoveDeps,
): Promise<LibraryRemoveReport[]> {
  if (deps.ensureClosed && !(await deps.ensureClosed()))
    return requested.map(() => ({ outcome: 'skipped', reason: 'virtualdj-running' }))
  const paths = [...new Map(requested.map((p) => [virtualdjPathKey(p), p])).values()]
  const reports = await removeUnique(paths, deps)
  const byKey = new Map(paths.map((p, i) => [virtualdjPathKey(p), reports[i]]))
  return requested.map((p) => byKey.get(virtualdjPathKey(p)) as LibraryRemoveReport)
}

async function removeUnique(
  paths: string[],
  deps: VirtualdjCommitDeps,
): Promise<LibraryRemoveReport[]> {
  const skipped = (commit: VirtualdjCommit): LibraryRemoveReport[] =>
    paths.map(() => ({ outcome: 'skipped', reason: refusalOf(commit) }))
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const draft = createVirtualdjDraft()
    const roots = deps.roots()
    const listed = new Set(
      readVirtualdjLibrary(roots).lists.flatMap(function rows(n): string[] {
        return n.kind === 'playlist'
          ? n.paths.map(virtualdjPathKey)
          : (n.children ?? []).flatMap(rows)
      }),
    )
    const removed = paths.map((p) => removedSong(draft, roots, p))
    const written = await commitVirtualdjDraft(draft, deps)
    if (written === 'changed') continue
    if (written !== 'written' && written !== 'nothing') return skipped(written)
    const outcomes = paths.map((p, i): LibraryRemoveOutcome => {
      if (removed[i]) return 'removed'
      return listed.has(virtualdjPathKey(p)) ? 'unlisted' : 'none'
    })
    const touched = paths.filter((_p, i) => outcomes[i] !== 'none')
    if (touched.length === 0) return outcomes.map((outcome) => ({ outcome }))
    const lists = await dropVirtualdjListRows(touched, deps)
    if (lists !== 'written' && lists !== 'nothing') {
      log.warn(`VirtualDJ lists kept the removed songs' rows: ${lists}`)
      // With the database untouched nothing was written, so the lists' own refusal is the
      // whole story; once the songs left the database, the row must say the lists kept them.
      const refused: LibraryRemoveReport =
        written === 'nothing'
          ? { outcome: lists === 'cancelled' ? 'skipped' : 'failed', reason: refusalOf(lists) }
          : { outcome: 'failed', reason: 'lists-failed' }
      return outcomes.map((outcome) => (outcome === 'none' ? { outcome } : refused))
    }
    return outcomes.map((outcome) => ({ outcome }))
  }
  log.info('VirtualDJ database kept changing while Surco removed songs, nothing written')
  return skipped('changed')
}
