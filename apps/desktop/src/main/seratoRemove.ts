import { join } from 'node:path'
import type { LibraryRemoveReport } from './libraryRemoveReport'
import { cratesDrop, seratoPathOn, seratoRootOf } from './seratoCrateFile'
import { seratoDatabaseTruncated } from './seratoDatabase'
import { withSeratoTrackRemoved } from './seratoDatabaseWrite'
import type { SeratoLibraryRoot } from './seratoLibrary'
import {
  commitSeratoDraft,
  createSeratoDraft,
  type SeratoCommitDeps,
  type SeratoDraft,
} from './seratoLibraryWrite'

// Takes a thrown-away file out of Serato's database and every crate, in one draft and one
// commit for the whole run. Measured 13/12/2026 on Serato 5.0.0, with Serato closed: deleting
// a track's otrk from database V2 plus its crate rows makes Serato drop the asset from
// root.sqlite and master.sqlite with no orphans. Crate rows go even when the database never
// had the file, because Serato adds any file a crate lists back into its database.

const DATABASE = 'database V2'

type Planned = 'removed' | 'unlisted' | 'none' | 'truncated'

function removeOne(draft: SeratoDraft, path: string, roots: SeratoLibraryRoot[]): Planned {
  const root = seratoRootOf(path, roots)
  if (!root) return 'none'
  const databaseFile = join(root.dir, DATABASE)
  const database = draft.read(databaseFile)
  if (database && seratoDatabaseTruncated(database)) return 'truncated'
  const pfil = seratoPathOn(path, root)
  const without = database && withSeratoTrackRemoved(database, pfil)
  if (without) draft.write(databaseFile, without)
  const crates = cratesDrop(draft, root, pfil)
  if (crates === 'truncated') return 'truncated'
  if (without) return 'removed'
  return crates ? 'unlisted' : 'none'
}

// Read only: a library cut short counts as listing, since the file may be past the cut.
export function seratoListsAny(paths: string[], roots: SeratoLibraryRoot[]): boolean {
  const draft = createSeratoDraft()
  return paths.some((path) => removeOne(draft, path, roots) !== 'none')
}

// Read only: whether removeSeratoTracks would refuse the run because a library of these files is
// cut short.
export function seratoCutShortFor(paths: string[], roots: SeratoLibraryRoot[]): boolean {
  const draft = createSeratoDraft()
  return paths.some((path) => removeOne(draft, path, roots) === 'truncated')
}

export async function removeSeratoTracks(
  paths: string[],
  deps: SeratoCommitDeps,
): Promise<LibraryRemoveReport[]> {
  const draft = createSeratoDraft()
  const roots = deps.roots()
  const planned = paths.map((path) => removeOne(draft, path, roots))
  if (planned.includes('truncated'))
    return paths.map(() => ({ outcome: 'failed', reason: 'unreadable' }))
  const outcomes = planned as Exclude<Planned, 'truncated'>[]
  // A file Serato never named was never in the draft, so a commit that refused says nothing
  // about it and it may still leave.
  const refused = (report: LibraryRemoveReport): LibraryRemoveReport[] =>
    outcomes.map((outcome) => (outcome === 'none' ? { outcome } : report))
  switch (await commitSeratoDraft(draft, deps)) {
    case 'written':
    case 'nothing':
      return outcomes.map((outcome) => ({ outcome }))
    case 'cancelled':
      return refused({ outcome: 'skipped', reason: 'serato-running' })
    case 'backup-failed':
      return refused({ outcome: 'skipped', reason: 'backup-failed' })
    default:
      return refused({ outcome: 'failed', reason: 'write-failed' })
  }
}
