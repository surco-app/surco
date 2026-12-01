import log from 'electron-log/main'
import type { LibraryRemoveOutcome } from '../shared/types'
import { songIn } from './virtualdjCuesWrite'
import { withVirtualdjSongRemoved } from './virtualdjDatabaseWrite'
import { readVirtualdjLibrary, type VirtualdjRoot } from './virtualdjLibrary'
import {
  commitVirtualdjDraft,
  createVirtualdjDraft,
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
  // Asked the first time something has to be written, so a DJ who keeps VirtualDJ open is not
  // prompted for a song it never held.
  ensureClosed?: () => Promise<boolean>
}

export async function removeVirtualdjSongs(
  requested: string[],
  options: VirtualdjRemoveDeps,
): Promise<LibraryRemoveOutcome[]> {
  let asked = false
  const deps: VirtualdjCommitDeps = {
    ...options,
    virtualdjOpen: async () => {
      if (options.ensureClosed && !asked) {
        asked = true
        return !(await options.ensureClosed())
      }
      return options.virtualdjOpen()
    },
  }
  const paths = [...new Map(requested.map((p) => [virtualdjPathKey(p), p])).values()]
  const outcomes = await removeUnique(paths, deps)
  const byKey = new Map(paths.map((p, i) => [virtualdjPathKey(p), outcomes[i]]))
  return requested.map((p) => byKey.get(virtualdjPathKey(p)) as LibraryRemoveOutcome)
}

async function removeUnique(
  paths: string[],
  deps: VirtualdjCommitDeps,
): Promise<LibraryRemoveOutcome[]> {
  const all = (outcome: LibraryRemoveOutcome): LibraryRemoveOutcome[] => paths.map(() => outcome)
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
    if (written !== 'written' && written !== 'nothing') return all('skipped')
    const outcomes = paths.map((p, i): LibraryRemoveOutcome => {
      if (removed[i]) return 'removed'
      return listed.has(virtualdjPathKey(p)) ? 'unlisted' : 'none'
    })
    const touched = paths.filter((_p, i) => outcomes[i] !== 'none')
    if (touched.length === 0) return outcomes
    const lists = await dropVirtualdjListRows(touched, deps)
    if (lists !== 'written' && lists !== 'nothing') {
      log.warn(`VirtualDJ lists kept the removed songs' rows: ${lists}`)
      const refused = lists === 'cancelled' && written === 'nothing' ? 'skipped' : 'failed'
      return outcomes.map((o) => (o === 'none' ? o : refused))
    }
    return outcomes
  }
  log.info('VirtualDJ database kept changing while Surco removed songs, nothing written')
  return all('skipped')
}
