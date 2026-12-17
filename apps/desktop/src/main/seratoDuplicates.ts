import { join } from 'node:path'
import type { DuplicatePair } from '../shared/types'
import type { MeasuredPair } from './duplicateReplace'
import type { DuplicateReplaceResult } from './rekordboxDuplicates'
import { cratesFollow, cratesList, seratoPathOn, seratoRootOf } from './seratoCrateFile'
import { seratoDatabaseTruncated } from './seratoDatabase'
import {
  seratoDatabaseHas,
  withSeratoTrackRemoved,
  withSeratoTrackRepointed,
} from './seratoDatabaseWrite'
import {
  commitSeratoDraft,
  createSeratoDraft,
  type SeratoCommitDeps,
  type SeratoDraft,
} from './seratoLibraryWrite'
import { readSeratoMarkers } from './seratoTags'

// Moves a removed duplicate's Serato entry and crate rows onto the kept copy, in one draft and
// one commit for the whole run, so a backup, the stamps and the Serato-closed guard cover it.
//
// When Serato holds both copies the removed one's entry is deleted rather than repointed:
// measured 13/12/2026 on Serato 5.0.0, with Serato closed, deleting a track's otrk from
// database V2 plus its crate rows makes Serato drop the asset from root.sqlite and
// master.sqlite with no orphans, and the kept entry keeps its BPM, key and plays untouched.
// repointSerato keeps refusing 'occupied' for conversions because there the new file can
// already carry its own analysis, which a merge would throw away; here the kept copy is the
// one the DJ chose to keep, so its entry wins.

const DATABASE = 'database V2'

const holdsSeratoCues = (file: string) => (readSeratoMarkers(file)?.cues.length ?? 0) > 0

type Outcome = DuplicateReplaceResult | 'truncated'

// A copy Serato never lists is no match wherever the kept one lives: a failure here keeps the
// removed copy unsettled, so 'other-volume' is only for a copy Serato does hold.
function replaceOne(draft: SeratoDraft, pair: DuplicatePair, deps: SeratoCommitDeps): Outcome {
  const roots = deps.roots()
  const root = seratoRootOf(pair.from, roots)
  if (!root) return { written: false, reason: 'no-match' }

  const databaseFile = join(root.dir, DATABASE)
  const database = draft.read(databaseFile)
  if (database && seratoDatabaseTruncated(database)) return 'truncated'
  const from = seratoPathOn(pair.from, root)
  const target = seratoRootOf(pair.to, roots)
  if (!target || target.dir !== root.dir) {
    const listed =
      (database !== null && seratoDatabaseHas(database, from)) || cratesList(draft, root, from)
    if (listed === 'truncated') return listed
    return { written: false, reason: listed ? 'other-volume' : 'no-match' }
  }
  const to = seratoPathOn(pair.to, root)
  const holdsFrom = database !== null && seratoDatabaseHas(database, from)
  const holdsBoth = holdsFrom && seratoDatabaseHas(database, to)
  if (holdsFrom) {
    const rewritten = holdsBoth
      ? withSeratoTrackRemoved(database, from)
      : withSeratoTrackRepointed(database, from, to)
    if (rewritten) draft.write(databaseFile, rewritten)
  }

  const crates = cratesFollow(draft, root, from, to)
  if (crates === 'truncated') return 'truncated'
  if (!holdsFrom && !crates) return { written: false, reason: 'no-match' }
  return { written: true, outcome: holdsBoth ? 'replaced' : 'repointed' }
}

// Serato keeps the DJ's cues in the removed file's own tags, and carrying them over would write
// the kept file the DJ chose: the row moves with its cues left behind. The measure a moved row
// takes is only for To review, where the DJ is told so. A kept copy with Serato cues of its own
// shows those on the moved row, so it takes none and To review leaves Serato out; one whose
// tags cannot be read is told as one without, since its cues may well be gone.
export async function replaceSeratoDuplicates(
  pairs: MeasuredPair[],
  deps: SeratoCommitDeps,
): Promise<DuplicateReplaceResult[]> {
  const all = (reason: string): DuplicateReplaceResult[] =>
    pairs.map(() => ({ written: false, reason }))
  const draft = createSeratoDraft()
  const outcomes = pairs.map((p) => replaceOne(draft, p, deps))
  if (outcomes.includes('truncated')) return all('unreadable')
  const results = outcomes as DuplicateReplaceResult[]
  switch (await commitSeratoDraft(draft, deps)) {
    case 'written':
    case 'nothing':
      for (const [i, r] of results.entries())
        if (r.written && r.outcome === 'repointed' && !holdsSeratoCues(pairs[i].to))
          await pairs[i].measure?.()
      return results
    case 'cancelled':
      return results.map((r) => (r.written ? { written: false, reason: 'serato-running' } : r))
    case 'backup-failed':
      return all('backup-failed')
    default:
      return all('write-failed')
  }
}
