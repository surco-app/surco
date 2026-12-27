import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import log from 'electron-log/main'
import { DJ_PROGRAMS, type DjProgram } from '../shared/djProgram'
import { DJ_REACH_SETTINGS } from '../shared/djSettings'
import type { ReplaceShift } from '../shared/replaceShift'
import { isMarked, type ToReviewEntry } from '../shared/toReview'
import type { Settings } from '../shared/types'

export interface ReplacedStore {
  list(): ToReviewEntry[]
  add(entry: ToReviewEntry): void
  markedFor(path: string, program: DjProgram): void
  review(path: string, programs?: DjProgram[]): ToReviewEntry | null
  restore(entry: ToReviewEntry): void
  movePath(from: string, to: string): void
}

interface StoreFile {
  version: 1
  entries: ToReviewEntry[]
}

const nfc = (p: string): string => p.normalize('NFC')

function isEntry(e: unknown): e is ToReviewEntry {
  if (typeof e !== 'object' || e === null) return false
  const x = e as Record<string, unknown>
  if (x.marked === true)
    return (
      typeof x.newPath === 'string' &&
      typeof x.replacedAt === 'number' &&
      Array.isArray(x.pending) &&
      x.pending.length > 0 &&
      (x.formerPaths === undefined || Array.isArray(x.formerPaths))
    )
  return (
    typeof x.newPath === 'string' &&
    typeof x.oldPath === 'string' &&
    typeof x.replacedAt === 'number' &&
    typeof x.shift === 'object' &&
    x.shift !== null &&
    Array.isArray(x.pending) &&
    (x.formerPaths === undefined || Array.isArray(x.formerPaths)) &&
    (x.markedIn === undefined || Array.isArray(x.markedIn)) &&
    (x.cuesLeftIn === undefined || Array.isArray(x.cuesLeftIn))
  )
}

const formerPathsOf = (e: ToReviewEntry): string[] => e.formerPaths ?? []

const normalized = (e: ToReviewEntry): ToReviewEntry => {
  const paths = {
    newPath: nfc(e.newPath),
    ...(e.formerPaths ? { formerPaths: e.formerPaths.map(nfc) } : {}),
  }
  return isMarked(e) ? { ...e, ...paths } : { ...e, ...paths, oldPath: nfc(e.oldPath) }
}

// A file edited by hand may hold anything among the earlier paths, and every reader
// normalizes them: only strings are kept.
const withPathsOnly = (e: ToReviewEntry): ToReviewEntry =>
  e.formerPaths ? { ...e, formerPaths: e.formerPaths.filter((p) => typeof p === 'string') } : e

type Read = { entries: ToReviewEntry[]; state: 'ok' | 'absent' | 'corrupt' | 'unreadable' }

// The same track replaced again: from its new copy, or from the old file or an earlier path a
// queued repoint still shows. Its review starts over under the newest entry. An old file the new
// one lands on is another track's, so it stays. Both entries are normalized.
const supersededBy = (next: ToReviewEntry, e: ToReviewEntry): boolean =>
  e.newPath === next.newPath ||
  (!isMarked(next) &&
    (e.newPath === next.oldPath ||
      (!isMarked(e) && e.oldPath === next.oldPath) ||
      formerPathsOf(e).includes(next.oldPath)))

export function createReplacedStore(file: string): ReplacedStore {
  const read = (): Read => {
    let text: string
    try {
      text = readFileSync(file, 'utf8')
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === 'ENOENT'
        ? { entries: [], state: 'absent' }
        : { entries: [], state: 'unreadable' }
    }
    try {
      const data = JSON.parse(text) as Partial<StoreFile>
      if (Array.isArray(data.entries))
        return { entries: data.entries.filter(isEntry).map(withPathsOnly), state: 'ok' }
    } catch {}
    return { entries: [], state: 'corrupt' }
  }
  const load = (): ToReviewEntry[] => read().entries
  const save = (entries: ToReviewEntry[]): void => {
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify({ version: 1, entries } satisfies StoreFile))
    renameSync(tmp, file)
  }
  // A write built on a failed read would erase every pending review: a transient read
  // error refuses the mutation, and a broken file is moved aside before it is replaced.
  const mutate = <T>(
    change: (entries: ToReviewEntry[]) => { entries: ToReviewEntry[]; out: T },
    none: T,
  ): T => {
    const { entries, state } = read()
    if (state === 'unreadable') {
      log.warn(`replaced-tracks store unreadable, change skipped: ${file}`)
      return none
    }
    if (state === 'corrupt') {
      const aside = `${file}.corrupt-${Date.now()}`
      renameSync(file, aside)
      log.warn(`replaced-tracks store was corrupt, kept as ${aside}`)
    }
    const { entries: next, out } = change(entries)
    save(next)
    return out
  }
  return {
    list: load,
    add: (entry) => {
      const next = normalized(entry)
      mutate(
        (all) => ({
          entries: [...all.filter((e) => !supersededBy(next, e)), next],
          out: undefined,
        }),
        undefined,
      )
    },
    markedFor: (path, program) => {
      const p = nfc(path)
      mutate(
        (all) => ({
          entries: all.some((e) => e.newPath === p)
            ? all.map((e) =>
                e.newPath !== p || e.pending.includes(program)
                  ? e
                  : isMarked(e)
                    ? { ...e, pending: [...e.pending, program] }
                    : {
                        ...e,
                        pending: [...e.pending, program],
                        markedIn: [...(e.markedIn ?? []), program],
                      },
              )
            : [...all, { newPath: p, marked: true, replacedAt: Date.now(), pending: [program] }],
          out: undefined,
        }),
        undefined,
      )
    },
    review: (path, programs) => {
      const p = nfc(path)
      return mutate((all) => {
        // A save reviews what its programs still have pending, as the editor shows it. A
        // file can be one track's new copy and another's old one: it is the first's.
        const here = programs ? all.filter((e) => e.pending.some((x) => programs.includes(x))) : all
        const found =
          here.find((e) => e.newPath === p) ??
          here.find((e) => formerPathsOf(e).includes(p)) ??
          here.find((e) => !isMarked(e) && e.oldPath === p)
        if (!found) return { entries: all, out: null }
        const pending = programs ? found.pending.filter((x) => !programs.includes(x)) : []
        return {
          entries:
            pending.length === 0
              ? all.filter((e) => e !== found)
              : all.map((e) => (e === found ? { ...e, pending } : e)),
          out: found,
        }
      }, null)
    },
    restore: (entry) => {
      const next = normalized(entry)
      mutate(
        (all) => ({
          entries: [...all.filter((e) => e.newPath !== next.newPath), next],
          out: undefined,
        }),
        undefined,
      )
    },
    movePath: (from, to) => {
      const [f, t] = [nfc(from), nfc(to)]
      mutate(
        (all) => ({
          // Two entries at one path would make a review find the wrong one, so the entry
          // that was moved wins over whatever already sat at the destination.
          entries: all
            .filter((e) => e.newPath !== t || e.newPath === f || !all.some((x) => x.newPath === f))
            .map((e) =>
              e.newPath === f
                ? { ...e, newPath: t, formerPaths: [...(e.formerPaths ?? []), f] }
                : e,
            ),
          out: undefined,
        }),
        undefined,
      )
    },
  }
}

type FollowSettings = Pick<
  Settings,
  | 'syncRekordbox'
  | 'syncEngineDj'
  | 'syncTraktor'
  | 'syncSerato'
  | 'syncVirtualdj'
  | 'addToRekordbox'
  | 'addToEngineDj'
  | 'addToTraktor'
  | 'addToSerato'
  | 'addToVirtualdj'
>

export function followingPrograms(settings: FollowSettings): DjProgram[] {
  return DJ_PROGRAMS.filter(
    (p) => settings[DJ_REACH_SETTINGS[p].sync] || settings[DJ_REACH_SETTINGS[p].add],
  )
}

export function recordReplacement(
  store: Pick<ReplacedStore, 'add'>,
  job: { inputPath?: string; replacesPath?: string; reviewAgainst?: string },
  result: {
    outputPath: string
    replacementLandedPath?: string
    skipped?: boolean
    replaceShift?: ReplaceShift
    seratoCarryFailed?: true
  },
  programs: DjProgram[],
  now: number,
): void {
  const landed = result.outputPath || result.replacementLandedPath
  const repointed = result.seratoCarryFailed ? programs.filter((p) => p !== 'serato') : programs
  const oldPath = job.replacesPath ?? job.reviewAgainst
  if (!oldPath || result.skipped || !landed || repointed.length === 0) return
  if (!job.replacesPath && (oldPath === landed || landed === job.inputPath)) return
  store.add({
    newPath: landed,
    oldPath,
    replacedAt: now,
    // Beside a copy nothing measures a shift, so its cues read as unmoved.
    shift:
      result.replaceShift ??
      (job.replacesPath ? { unmoved: 'unreadable' } : { unmoved: 'noMatch' }),
    pending: repointed,
  })
}

// A removed duplicate moved only some programs' rows as a Replace, while the entries its own
// supersedes may still wait for the DJ in other programs, or hold cues Surco marked there or
// left behind in the old file: those carry over to the kept file instead of leaving To review
// unseen. cuesLeftIn names the programs among the movers whose row moved without its cues.
export function recordDuplicateMove(
  store: Pick<ReplacedStore, 'add' | 'list'>,
  move: { from: string; to: string; shift: ReplaceShift },
  programs: DjProgram[],
  now: number,
  cuesLeftIn: readonly DjProgram[] = [],
): void {
  const next: ToReviewEntry = {
    newPath: nfc(move.to),
    oldPath: nfc(move.from),
    replacedAt: now,
    shift: move.shift,
    pending: programs,
  }
  const dropped = store.list().filter((e) => supersededBy(next, normalized(e)))
  const carried = new Set(dropped.flatMap((e) => e.pending).filter((p) => !programs.includes(p)))
  const left = new Set(dropped.flatMap((e) => (isMarked(e) ? [] : (e.cuesLeftIn ?? []))))
  const leftIn = DJ_PROGRAMS.filter(
    (p) => (programs.includes(p) && cuesLeftIn.includes(p)) || (carried.has(p) && left.has(p)),
  )
  // A carried program took none of this pair's measure: its cues were never checked against
  // this shift, so it shows none, as a track Surco marked shows none. One whose cues stayed in
  // the old file keeps saying so.
  const markedIn = DJ_PROGRAMS.filter((p) => carried.has(p) && !leftIn.includes(p))
  store.add({
    ...next,
    pending: DJ_PROGRAMS.filter((p) => programs.includes(p) || carried.has(p)),
    ...(markedIn.length > 0 ? { markedIn } : {}),
    ...(leftIn.length > 0 ? { cuesLeftIn: leftIn } : {}),
  })
}

export function leaveOutWhereStayed(
  store: ReplacedStore,
  program: DjProgram,
  paths: string[],
): boolean {
  let changed = false
  for (const path of paths) {
    try {
      if (store.review(path, [program])) changed = true
    } catch (e) {
      log.error(`replaced-tracks store: could not leave ${program} out of ${path}`, e)
    }
  }
  return changed
}

export function followReplaced(
  store: ReplacedStore,
  job: { inputPath: string },
  result: { outputPath: string; skipped?: boolean },
  exists: (path: string) => boolean,
): void {
  if (result.skipped) return
  if (job.inputPath !== result.outputPath && !exists(job.inputPath))
    store.movePath(job.inputPath, result.outputPath)
}

export function keepReplacedForReview(
  store: ReplacedStore,
  job: { inputPath: string; replacesPath?: string; reviewAgainst?: string },
  result: Parameters<typeof recordReplacement>[2],
  programs: DjProgram[],
  now: number,
  exists: (path: string) => boolean,
): void {
  // The file has landed and the programs are repointed: a store that cannot be written
  // (a full disk, a broken file that cannot be moved aside) is logged, never a failed job,
  // and an older entry that cannot follow does not cost this job's own entry.
  try {
    followReplaced(store, job, result, exists)
  } catch (e) {
    log.error('replaced-tracks store: could not follow the converted file', e)
  }
  try {
    recordReplacement(store, job, result, programs, now)
  } catch (e) {
    log.error('replaced-tracks store: could not record the replacement', e)
  }
}
