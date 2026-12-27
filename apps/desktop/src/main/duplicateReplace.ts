import type { LibraryProgram } from '../shared/djProgram'
import { programsInOrder } from '../shared/djProgram'
import { KEEPS_REPLACED } from '../shared/keepsReplaced'
import type { ReplaceShift } from '../shared/replaceShift'
import type {
  ActivityKind,
  DuplicatePair,
  DuplicateReplaceOutcome,
  LibraryReplaceOutcome,
  ListMusicOutcome,
} from '../shared/types'
import type { Activity } from './activity'
import { toNmlLocation } from './ffmpeg'
import type { DuplicateReplaceResult } from './rekordboxDuplicates'
import { type ReplacedStore, recordDuplicateMove } from './replacedStore'
import type { NmlLocation } from './traktorNml'
import type { DuplicateCollectionResult } from './traktorNmlLibrary'
import { logKeptOpen, TRAKTOR_SYNC_SKIP_KEYS } from './traktorSyncFlush'

export const LIBRARY_ORDER = programsInOrder([
  'traktor',
  'rekordbox',
  'engine',
  'serato',
  'virtualdj',
])

// After the review removes duplicate copies from Music, each DJ library with its sync on
// moves to the copy the user kept, and only then does a removed copy's file go to the
// Trash: never a file the kept copy shares, never one a library step left behind, never
// one a library still names. rekordbox and Engine DJ keep the removed copy's track (out of
// every playlist) when both copies were there, so that file always stays.

export type ReplacePair = DuplicatePair & { shared: boolean }

// What a Replace measures between the file it supersedes and the new one, here between the
// removed copy and the kept one: the shift of the audio, where rekordbox places the first
// sample of each with the kept file's rate (see rekordboxRepointFor), and Traktor's codec offset.
export interface PairMeasure {
  shift: ReplaceShift
  replaceAudio: { oldShiftMs: number; newShiftMs: number; sampleRateHz?: number }
  // The codec offset Traktor adds to a Replace's shift (traktorReplaceShift), none when unread.
  traktorCodecMs?: number
}

// Decoding both files costs seconds, and only a writer knows, once it has read its library,
// that it moves a pair as a Replace: it takes the measure then. However many writers take it,
// the pair is decoded once. A pair with no measure is moved as it always was: only its path
// changes.
// The kept file's exact length in samples costs a whole decode more, and only Engine DJ and
// VirtualDJ store it: samples() counts it for those, once per pair, in the same one-at-a-time
// line as the measures.
export type MeasuredPair = DuplicatePair & {
  measure?: () => Promise<PairMeasure>
  samples?: () => Promise<number | undefined>
}

type Library = LibraryProgram
type LibraryStep = (pairs: MeasuredPair[]) => Promise<LibraryReplaceOutcome[]>

export interface ReplaceDuplicatesDeps {
  libraries: Partial<Record<Library, LibraryStep>>
  usedByLibrary: (path: string) => Promise<boolean>
  // Says where the file went: the system Trash, or Surco's own on a disk without one.
  trash: (path: string) => Promise<'trash' | 'surco'>
  serial: <T>(task: () => Promise<T>) => Promise<T>
  warn: (message: string, error: unknown) => void
  // Decodes both files, so it runs one pair at a time while the removed file is still there.
  measure?: (pair: DuplicatePair) => Promise<PairMeasure>
  // A whole decode of the kept file, counting its samples as a Replace counts its output's.
  countSamples?: (path: string) => Promise<number | undefined>
  // To review, where a Replace leaves the track for the DJ to check its cues.
  review?: Pick<ReplacedStore, 'add' | 'list'>
  // The Activity row each removed copy opened, for its file's fate to join.
  log?: {
    track: Activity['track']
    copyOf: (path: string) => { group: string; label: string } | undefined
    // Apple Music when absent.
    kind?: ActivityKind
  }
  // The list review only: Apple Music lets go of the removed copy after the DJ libraries and
  // before the Trash, and a file Music still holds is not thrown away.
  musicStep?: (pair: ReplacePair) => Promise<ListMusicOutcome>
}

type FileFate =
  | { fate: 'shared' | 'unsettled' | 'used' | 'music' | 'unchecked' | 'trash' | 'surco' }
  | { fate: 'failed'; error: string }

const FATE: Record<FileFate['fate'], { detailKey: string; status?: 'warn' | 'error' }> = {
  shared: { detailKey: 'activity.reviewDuplicateFileShared' },
  unsettled: { detailKey: 'activity.reviewDuplicateFileUnsettled', status: 'warn' },
  used: { detailKey: 'activity.reviewDuplicateFileUsed' },
  music: { detailKey: 'activity.reviewDuplicateFileMusic', status: 'warn' },
  unchecked: { detailKey: 'activity.reviewDuplicateFileUnchecked', status: 'warn' },
  trash: { detailKey: 'activity.reviewDuplicateFileTrash' },
  surco: { detailKey: 'activity.reviewDuplicateFileSurco' },
  failed: { detailKey: 'activity.reviewDuplicateFileTrashFailed', status: 'error' },
}

const SETTLED: ReadonlySet<LibraryReplaceOutcome> = new Set(['repointed', 'replaced', 'none'])
// Serato keeps a track's cues in the file's own tags, so its row reaches the kept copy without
// them (seratoDuplicates.ts): To review shows it not moved whatever the measure said.
const LEAVES_CUES_BEHIND: readonly Library[] = ['serato']
const RUNNING_REASON: Record<LibraryProgram, string> = {
  rekordbox: 'rekordbox-running',
  engine: 'engine-running',
  traktor: 'traktor-running',
  serato: 'serato-running',
  virtualdj: 'virtualdj-running',
}
const SKIPPED = new Set([
  ...Object.values(RUNNING_REASON),
  'backup-failed',
  'unreadable',
  'read-only',
])

export function outcomeOf(result: DuplicateReplaceResult): LibraryReplaceOutcome {
  if (result.written) return result.outcome
  if (result.reason === 'no-match') return 'none'
  return SKIPPED.has(result.reason) ? 'skipped' : 'failed'
}

// The shared library flush (flushLibraryRepoints) owns the prompt to close the app and the
// Activity row; this keeps what the writer said about each pair. A flush that never ran the
// writer (the app left open, the user declining) leaves every pair skipped.
export async function libraryOutcomes(
  pairs: MeasuredPair[],
  flush: (
    run: (path: string, list: MeasuredPair[]) => Promise<DuplicateReplaceResult[]>,
  ) => Promise<unknown>,
  write: (path: string, list: MeasuredPair[]) => Promise<DuplicateReplaceResult[]>,
): Promise<LibraryReplaceOutcome[]> {
  let outcomes: LibraryReplaceOutcome[] = pairs.map(() => 'skipped')
  await flush(async (path, list) => {
    const results = await write(path, list)
    outcomes = results.map(outcomeOf)
    return results
  })
  return outcomes
}

export interface TraktorDuplicateDeps {
  nmlPath: string
  ensureTraktorClosed: () => Promise<boolean>
  showBlockedDialog: () => void
  track: Activity['track']
  replace: (
    nmlPath: string,
    pairs: { from: NmlLocation; to: NmlLocation; measure?: MeasuredPair['measure'] }[],
  ) => Promise<DuplicateCollectionResult>
}

export async function traktorDuplicateStep(
  pairs: MeasuredPair[],
  deps: TraktorDuplicateDeps,
): Promise<LibraryReplaceOutcome[]> {
  if (!(await deps.ensureTraktorClosed())) {
    deps.showBlockedDialog()
    await logKeptOpen(deps.track)
    return pairs.map(() => 'skipped')
  }
  const result = await deps.track(
    'export',
    'activity.traktorSync',
    () =>
      deps.replace(
        deps.nmlPath,
        pairs.map((p) => ({
          from: toNmlLocation(p.from),
          to: toNmlLocation(p.to),
          ...(p.measure ? { measure: p.measure } : {}),
        })),
      ),
    {
      summary: (r: DuplicateCollectionResult) => {
        if (r.written)
          return {
            detailKey: 'activity.duplicatesReplaced',
            detailParams: {
              count: r.outcomes.filter((o) => o === 'repointed' || o === 'replaced').length,
            },
          }
        if (!r.reason && r.outcomes.includes('failed'))
          return { detailKey: 'activity.duplicatesUnsettled' }
        return { detailKey: TRAKTOR_SYNC_SKIP_KEYS[r.reason ?? 'no-matches'] }
      },
    },
  )
  return result.outcomes
}

export const VIRTUALDJ_SKIP_KEYS: Record<string, string> = {
  'virtualdj-running': 'activity.virtualdjSyncRunning',
  'backup-failed': 'activity.virtualdjSyncBackupFailed',
}

export async function virtualdjDuplicateStep(
  pairs: MeasuredPair[],
  deps: {
    ensureClosed: () => Promise<boolean>
    track: Activity['track']
    replace: (pairs: MeasuredPair[]) => Promise<DuplicateReplaceResult[]>
  },
): Promise<LibraryReplaceOutcome[]> {
  const running = { detailKey: VIRTUALDJ_SKIP_KEYS['virtualdj-running'], status: 'warn' as const }
  if (!(await deps.ensureClosed())) {
    await deps.track('export', 'activity.virtualdjSync', async () => undefined, {
      summary: () => running,
    })
    return pairs.map(() => 'skipped')
  }
  const results = await deps.track('export', 'activity.virtualdjSync', () => deps.replace(pairs), {
    summary: (r: DuplicateReplaceResult[]) => {
      const moved = r.filter((x) => x.written).length
      if (moved > 0)
        return { detailKey: 'activity.duplicatesReplaced', detailParams: { count: moved } }
      const refused = r.find((x) => !x.written && x.reason !== 'no-match')
      if (!refused || refused.written) return { detailKey: 'activity.virtualdjSyncNothing' }
      return {
        detailKey: VIRTUALDJ_SKIP_KEYS[refused.reason] ?? 'activity.duplicatesUnsettled',
        status: 'warn' as const,
      }
    },
  })
  return results.map(outcomeOf)
}

export const SERATO_SKIP_KEYS: Record<string, string> = {
  'serato-running': 'activity.seratoSyncRunning',
  'backup-failed': 'activity.seratoSyncBackupFailed',
  unreadable: 'activity.seratoSyncUnreadable',
  'write-failed': 'activity.seratoSyncWriteFailed',
}

// No prompt to close Serato first: the commit itself refuses while Serato is open. It keeps
// no-match and other-volume for pairs it never meant to write, so one blocked pair is enough to
// say Serato was open.
export async function seratoDuplicateStep(
  pairs: MeasuredPair[],
  deps: {
    track: Activity['track']
    replace: (pairs: MeasuredPair[]) => Promise<DuplicateReplaceResult[]>
  },
): Promise<LibraryReplaceOutcome[]> {
  const results = await deps.track('export', 'activity.seratoSync', () => deps.replace(pairs), {
    summary: (r: DuplicateReplaceResult[]) => {
      const refusal = (x: DuplicateReplaceResult) => (x.written ? undefined : x.reason)
      if (r.some((x) => refusal(x) === 'serato-running'))
        return { detailKey: SERATO_SKIP_KEYS['serato-running'], status: 'warn' as const }
      const moved = r.filter((x) => x.written).length
      if (moved > 0)
        return { detailKey: 'activity.duplicatesReplaced', detailParams: { count: moved } }
      const refused = r.map(refusal).find((reason) => reason && reason !== 'no-match')
      if (!refused) return { detailKey: 'activity.seratoSyncNothing' }
      return {
        detailKey: SERATO_SKIP_KEYS[refused] ?? 'activity.duplicatesUnsettled',
        status: 'warn' as const,
      }
    },
  })
  return results.map(outcomeOf)
}

export function replaceDuplicates(
  pairs: ReplacePair[],
  deps: ReplaceDuplicatesDeps,
): Promise<DuplicateReplaceOutcome[]> {
  return deps.serial(async () => {
    const active = pairs.filter((p) => !p.shared)
    const { measured, taken } = lazyMeasures(active, deps)
    const byLibrary: Partial<Record<Library, LibraryReplaceOutcome[]>> = {}
    // Which libraries took each pair's measure: only those moved its row by it.
    const tookBy = active.map(() => new Set<Library>())
    for (const library of LIBRARY_ORDER) {
      const step = deps.libraries[library]
      if (!step || active.length === 0) continue
      const own = measured.map(({ measure, ...pair }, index): MeasuredPair => {
        if (!measure) return pair
        return {
          ...pair,
          measure: () => {
            tookBy[index].add(library)
            return measure()
          },
        }
      })
      try {
        byLibrary[library] = await step(own)
      } catch (error) {
        deps.warn(`library:replaceDuplicates ${library} failed`, error)
        byLibrary[library] = active.map(() => 'failed')
      }
    }
    for (const [index, pair] of active.entries())
      await reviewPair(pair, taken.get(index), index, byLibrary, tookBy[index], deps)
    const results: DuplicateReplaceOutcome[] = []
    for (const pair of pairs) {
      const result: DuplicateReplaceOutcome = {
        from: pair.from,
        fileTrashed: false,
        keptForLibrary: false,
      }
      results.push(result)
      const index = active.indexOf(pair)
      if (!pair.shared)
        for (const [library, outcomes] of Object.entries(byLibrary))
          result[library as Library] = outcomes[index]
      const kept = await keptFate(pair, index, byLibrary, deps)
      const music =
        kept || !deps.musicStep
          ? undefined
          : await deps.musicStep(pair).catch((error): ListMusicOutcome => {
              deps.warn('library:replaceDuplicates Music step failed', error)
              return { step: 'failed' }
            })
      const decide = async (): Promise<FileFate> => {
        if (kept) return kept
        if (music?.step === 'unchecked') return { fate: 'unchecked' }
        if (music && music.step !== 'none' && music.step !== 'removed') return { fate: 'music' }
        return trashFate(pair, deps)
      }
      const log = deps.log
      const copy = log?.copyOf(pair.from)
      const { fate } =
        log && copy
          ? await log.track(log.kind ?? 'applemusic', 'activity.reviewDuplicateFile', decide, {
              group: copy.group,
              groupLabel: copy.label,
              summary: (f) => ({
                ...FATE[f.fate],
                ...(f.fate === 'failed' ? { detailParams: { error: f.error } } : {}),
              }),
            })
          : await decide()
      if (music !== undefined) result.music = music.step
      if (music?.playlists !== undefined) result.musicPlaylists = music.playlists
      if (music?.entryRemoved) result.musicEntryRemoved = true
      result.keptForLibrary = fate === 'unsettled' || fate === 'used'
      if (fate === 'music' || fate === 'unchecked') result.keptForMusic = true
      result.fileTrashed = fate === 'trash' || fate === 'surco'
      if (fate === 'surco') result.inBackups = true
      if (fate === 'failed') result.trashFailed = true
    }
    return results
  })
}

// A pair that cannot be measured is what a Replace calls unreadable: its row still moves and
// its cues stay where they are. rekordbox, Engine DJ and VirtualDJ analyse the kept file again,
// while Traktor, as in a Replace, keeps its grid. One decode runs at a time, so a review of many
// copies never starves the analyses.
function lazyMeasures(active: ReplacePair[], deps: ReplaceDuplicatesDeps) {
  const taken = new Map<number, Promise<PairMeasure>>()
  const counted = new Map<number, Promise<number | undefined>>()
  let last: Promise<unknown> = Promise.resolve()
  // Each decode waits for the one before it, whichever pair or kind it was.
  const queued = <T>(run: () => Promise<T>, failed: (error: unknown) => T): Promise<T> => {
    const next = last.then(run).catch(failed)
    last = next
    return next
  }
  const measured = active.map(({ from, to }, index): MeasuredPair => {
    const { measure, countSamples } = deps
    if (!measure) return { from, to }
    const once = <T>(memo: Map<number, Promise<T>>, run: () => Promise<T>) => {
      const known = memo.get(index)
      if (known) return known
      const next = run()
      memo.set(index, next)
      return next
    }
    return {
      from,
      to,
      measure: () =>
        once(taken, () =>
          queued(
            () => measure({ from, to }),
            (error): PairMeasure => {
              deps.warn('library:replaceDuplicates measure failed', error)
              return {
                shift: { unmoved: 'unreadable' },
                replaceAudio: { oldShiftMs: 0, newShiftMs: 0 },
              }
            },
          ),
        ),
      ...(countSamples && {
        samples: () =>
          once(counted, () =>
            queued(
              () => countSamples(to),
              (error) => {
                deps.warn('library:replaceDuplicates samples not counted', error)
                return undefined
              },
            ),
          ),
      }),
    }
  })
  return { measured, taken }
}

// Only a library that took the pair's measure moved its row by it: one that moved the pair
// without it (VirtualDJ moving a copy only its lists name) has no cues to check. The libraries
// have moved by then: a store that cannot be written costs the entry, not the run.
async function reviewPair(
  pair: DuplicatePair,
  taken: Promise<PairMeasure> | undefined,
  index: number,
  byLibrary: Partial<Record<Library, LibraryReplaceOutcome[]>>,
  took: ReadonlySet<Library>,
  deps: ReplaceDuplicatesDeps,
): Promise<void> {
  const moved = LIBRARY_ORDER.filter(
    (library) => took.has(library) && byLibrary[library]?.[index] === 'repointed',
  )
  if (!deps.review || !taken || moved.length === 0) return
  const { shift } = await taken
  try {
    recordDuplicateMove(
      deps.review,
      { from: pair.from, to: pair.to, shift },
      moved,
      Date.now(),
      LEAVES_CUES_BEHIND,
    )
  } catch (error) {
    deps.warn('library:replaceDuplicates To review not recorded', error)
  }
}

// What keeps the file before Music is even asked: the kept copy's own file, or a DJ library.
async function keptFate(
  pair: ReplacePair,
  index: number,
  byLibrary: Partial<Record<Library, LibraryReplaceOutcome[]>>,
  deps: ReplaceDuplicatesDeps,
): Promise<FileFate | null> {
  if (pair.shared) return { fate: 'shared' }
  const settled = Object.values(byLibrary).every((o) => SETTLED.has(o[index]))
  if (!settled) return { fate: 'unsettled' }
  const stillHeld = LIBRARY_ORDER.some(
    (library) => KEEPS_REPLACED[library] && byLibrary[library]?.[index] === 'replaced',
  )
  // Fails closed: a library that cannot be read may still use the file, and a trashed
  // file shows there as a missing track with its cues out of reach.
  if (stillHeld || (await deps.usedByLibrary(pair.from).catch(() => true))) return { fate: 'used' }
  return null
}

async function trashFate(pair: ReplacePair, deps: ReplaceDuplicatesDeps): Promise<FileFate> {
  try {
    return { fate: await deps.trash(pair.from) }
  } catch (error) {
    deps.warn('library:replaceDuplicates trash failed', error)
    return { fate: 'failed', error: error instanceof Error ? error.message : String(error) }
  }
}
