import { type DjProgram, programOf } from '../../../shared/djProgram'
import type { GridReviewEntry } from '../../../shared/gridReview'
import type { ReplaceShift } from '../../../shared/replaceShift'
import { isMarked, type ToReviewEntry } from '../../../shared/toReview'
import type { SaveCuesRequest, SourcePlaylistEntry } from '../../../shared/types'

const nfc = (p: string) => p.normalize('NFC')

function pendingHere(entry: ToReviewEntry, program: DjProgram): boolean {
  return entry.pending.includes(program)
}

// A program whose cues stayed in the old file shows the not-moved state: the DJ sets them again,
// so the measure the other programs moved by says nothing there.
export function shiftShownIn(entry: ToReviewEntry, program: DjProgram): ReplaceShift | null {
  if (isMarked(entry) || entry.markedIn?.includes(program)) return null
  return entry.cuesLeftIn?.includes(program) ? { unmoved: 'cuesLeftBehind' } : entry.shift
}

export function replacedEntryOf(
  replaced: readonly ToReviewEntry[],
  path: string,
  program: DjProgram,
): ToReviewEntry | undefined {
  const p = nfc(path)
  const here = replaced.filter((entry) => pendingHere(entry, program))
  // A file can be one track's new copy and another's old one: it is the first's.
  return (
    here.find((entry) => nfc(entry.newPath) === p) ??
    here.find((entry) => entry.formerPaths?.some((f) => nfc(f) === p)) ??
    here.find((entry) => !isMarked(entry) && nfc(entry.oldPath) === p)
  )
}

// The list is recomputed on every tab, save and Reviewed, and a library holds tens of
// thousands of rows: each library is indexed by path once, then every entry is a lookup.
const indexes = new WeakMap<readonly SourcePlaylistEntry[], Map<string, SourcePlaylistEntry>>()

export function reviewableByPath(
  all: readonly SourcePlaylistEntry[],
): Map<string, SourcePlaylistEntry> {
  const known = indexes.get(all)
  if (known) return known
  const byPath = new Map<string, SourcePlaylistEntry>()
  for (const row of all) {
    if (row.separator || row.path === null) continue
    const p = nfc(row.path)
    if (!byPath.has(p)) byPath.set(p, row)
  }
  indexes.set(all, byPath)
  return byPath
}

const NO_GRIDS: readonly GridReviewEntry[] = []

// A grid is a track's in one program: the same file in another program has a grid of its own.
const gridsHere = (grids: readonly GridReviewEntry[], program: DjProgram): GridReviewEntry[] =>
  grids.filter((entry) => programOf(entry.contentId) === program)

// By the program's own handle and not by path: the entry was written with the path of the
// file in Surco's list, which a converted or renamed track does not share with its row.
export function rowsByContent(
  all: readonly SourcePlaylistEntry[],
): Map<string, SourcePlaylistEntry> {
  const byContent = new Map<string, SourcePlaylistEntry>()
  for (const row of all) {
    if (row.separator || row.path === null || row.contentId === undefined) continue
    if (!byContent.has(row.contentId)) byContent.set(row.contentId, row)
  }
  return byContent
}

// The grids Surco would not touch are the DJ's to judge, so they come first; of the ones it
// adjusted, the further a grid moved the more there is to check.
const adjustedLast = ({ state }: GridReviewEntry): number => (state.kind === 'aside' ? 0 : 1)
const movedMs = ({ state }: GridReviewEntry): number =>
  state.kind === 'aside' || state.beforeMs === null || state.afterMs === null
    ? 0
    : state.beforeMs - state.afterMs

export function toReviewEntriesFor(
  all: readonly SourcePlaylistEntry[],
  replaced: readonly ToReviewEntry[],
  program: DjProgram,
  grids: readonly GridReviewEntry[] = NO_GRIDS,
): SourcePlaylistEntry[] {
  const byPath = reviewableByPath(all)
  const ofProgram = gridsHere(grids, program)
  const byContent = ofProgram.length > 0 ? rowsByContent(all) : null
  const gridRows = ofProgram
    .sort((a, b) => adjustedLast(a) - adjustedLast(b) || movedMs(b) - movedMs(a))
    .flatMap((entry) => byContent?.get(entry.contentId) ?? [])
  const here = replaced
    .filter((entry) => pendingHere(entry, program))
    .map((entry) => ({
      entry,
      now: nfc(entry.newPath),
      before: [
        ...(entry.formerPaths ?? []).map(nfc).reverse(),
        ...(isMarked(entry) ? [] : [nfc(entry.oldPath)]),
      ],
    }))
  // A file that is one track's new copy and another's old one is listed for the first only.
  // Before the new copy come the paths a queued program may still show, latest first.
  const newCopies = new Set(here.map(({ now }) => now))
  const listed: { row: SourcePlaylistEntry; entry: ToReviewEntry }[] = []
  for (const { entry, now, before } of here) {
    const row =
      byPath.get(now) ??
      before.map((p) => (newCopies.has(p) ? undefined : byPath.get(p))).find(Boolean)
    if (row) listed.push({ row, entry })
  }
  const unmoved = (entry: ToReviewEntry) => {
    const shift = shiftShownIn(entry, program)
    return shift && ('unmoved' in shift || 'offBy' in shift) ? 0 : 1
  }
  const converted = listed
    .sort((a, b) => unmoved(a.entry) - unmoved(b.entry) || b.entry.replacedAt - a.entry.replacedAt)
    .map(({ row }) => row)
  // A track that was converted and had its grid adjusted is one row, where its grid puts it.
  return [...new Set([...gridRows, ...converted])]
}

// Vicent's call (option B): a track that leaves To review while the DJ has it selected keeps
// its row, in its place, until they pick another one. Reviewed or a save is their last look at
// it, and the editor closing under them hid the Saved mark and lost their place.
export function keepOpenRows(
  before: readonly SourcePlaylistEntry[],
  now: SourcePlaylistEntry[],
  open: ReadonlySet<string>,
): SourcePlaylistEntry[] {
  if (open.size === 0) return now
  const listed = new Set(now.flatMap((e) => (e.path ? [nfc(e.path)] : [])))
  const kept = [...now]
  before.forEach((e, i) => {
    if (e.path && open.has(nfc(e.path)) && !listed.has(nfc(e.path)))
      kept.splice(Math.min(i, kept.length), 0, e)
  })
  return kept.length === now.length ? now : kept
}

export function savedReviews(
  reqs: readonly Pick<SaveCuesRequest, 'contentId' | 'path'>[],
): [path: string, programs: DjProgram[]][] {
  const byPath = new Map<string, DjProgram[]>()
  for (const { contentId, path } of reqs) {
    const programs = byPath.get(path) ?? []
    const program = programOf(contentId)
    if (!programs.includes(program)) programs.push(program)
    byPath.set(path, programs)
  }
  return [...byPath]
}

export function shiftLabel(ms: number): string {
  if (ms > 0) return `+${ms} ms`
  if (ms < 0) return `−${-ms} ms`
  return '0 ms'
}
