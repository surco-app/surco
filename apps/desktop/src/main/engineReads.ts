import { realpathSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { engineTrackId } from '../shared/engineContent'
import type { LiveCues } from '../shared/types'
import { readEngineTrackCues } from './engineCues'
import { openEngineCopy, pastTheSwap } from './engineFile'
import {
  type EngineDb,
  type EngineMembership,
  engineDatabasePath,
  engineMembership,
  engineMembershipOf,
  openEngineDb,
  readEngineCollection,
  readEnginePlaylist,
  readEngineRecentCount,
  readEngineTrackCount,
  readEngineTree,
} from './enginePlaylists'
import { enginePlayYears } from './enginePlays'
import { pathKey } from './libraryPathKey'
import { threadLog } from './threadLog'

const stampOf = (dir: string): string =>
  [engineDatabasePath(dir), `${engineDatabasePath(dir)}-wal`]
    .map((file) => {
      try {
        const { mtimeMs, size } = statSync(file)
        return `${mtimeMs}:${size}`
      } catch {
        return ''
      }
    })
    .join('|')

let inMemory: { dir: string; stamp: string; db: EngineDb } | null = null

function libraryDb(dir: string, long: boolean): { db: EngineDb; kept: boolean } | null {
  const stamp = stampOf(dir)
  if (inMemory?.dir === dir && inMemory.stamp === stamp) return { db: inMemory.db, kept: true }
  inMemory?.db.close()
  inMemory = null
  const copy = long ? pastTheSwap(() => openEngineCopy(engineDatabasePath(dir))) : null
  if (copy) return { db: copy, kept: false }
  const db = pastTheSwap(() => {
    // Throws when Windows refuses it, which openEngineDb would take for a DJ without Engine.
    statSync(engineDatabasePath(dir), { throwIfNoEntry: false })
    return openEngineDb(dir)
  })
  if (!db) return null
  if (!db.memory) return { db, kept: false }
  inMemory = { dir, stamp, db }
  return { db, kept: true }
}

// `long` for a read that goes through the whole library or looks its files up on the disk, which
// would hold m.db open for as long as it takes. One of a few rows is over before a save notices.
function withLibrary<T>(dir: string, read: (db: EngineDb) => T, empty: T, long = false): T {
  const open = libraryDb(dir, long)
  if (!open) return empty
  try {
    return read(open.db)
  } catch (err) {
    threadLog.warn(`Engine DJ playlist read failed: ${String(err)}`)
    throw err
  } finally {
    if (!open.kept) open.db.close()
  }
}

let held: { dir: string; stamp: string; membership: EngineMembership } | null = null

function membershipOf(dir: string): EngineMembership | null {
  const stamp = stampOf(dir)
  if (held?.dir === dir && held.stamp === stamp) return held.membership
  held = null
  const membership = withLibrary<EngineMembership | null>(
    dir,
    (db) => engineMembership(db, dir),
    null,
    true,
  )
  if (membership) held = { dir, stamp, membership }
  return membership
}

const READS = {
  tree: { empty: [], run: (dir: string, _arg: undefined) => withLibrary(dir, readEngineTree, []) },
  recentCount: {
    empty: 0,
    run: (dir: string, _arg: undefined) => withLibrary(dir, (db) => readEngineRecentCount(db), 0),
  },
  trackCount: {
    empty: 0,
    run: (dir: string, _arg: undefined) => withLibrary(dir, readEngineTrackCount, 0),
  },
  collection: {
    empty: [],
    run: (dir: string, _arg: undefined) =>
      withLibrary(dir, (db) => readEngineCollection(db, dir), [], true),
  },
  playYears: {
    empty: [] as number[],
    run: (dir: string, _arg: undefined) =>
      withLibrary(dir, (db) => enginePlayYears(dir, db), [], true),
  },
  playlist: {
    empty: [],
    run: (dir: string, list: { id: string; artDir: string }) =>
      withLibrary(dir, (db) => readEnginePlaylist(db, dir, list.id, list.artDir), [], true),
  },
  liveCues: {
    empty: {},
    run: (dir: string, contentIds: string[]) =>
      withLibrary(
        dir,
        (db) => {
          const out: Record<string, LiveCues> = {}
          for (const contentId of contentIds) {
            const read = readEngineTrackCues(db, contentId, { wave: false })
            if (read) out[contentId] = { cues: read.cues, fingerprint: read.fingerprint }
          }
          return out
        },
        {},
        contentIds.length > 100,
      ),
  },
  trackCues: {
    empty: null,
    run: (dir: string, contentId: string) =>
      withLibrary(dir, (db) => readEngineTrackCues(db, contentId), null),
  },
  file: {
    empty: null,
    run: (dir: string, contentId: string): string | null => {
      const id = engineTrackId(contentId)
      if (id === null) return null
      const path = withLibrary(
        dir,
        (db) =>
          (
            db.prepare('SELECT path FROM Track WHERE id = ?').get(id) as
              | { path: string | null }
              | undefined
          )?.path ?? null,
        null,
      )
      return path ? resolve(dir, path) : null
    },
  },
  // Every file Engine lists, as it stores them, for main to tell whether one is Engine's
  // (librariesHolding). Read with SQLite itself, so the rows still in m.db-wal count too. A
  // library that cannot be opened throws rather than list nothing: read as empty, a file
  // Engine plays looked loose.
  trackPaths: {
    empty: [] as { path: string }[],
    run: (dir: string, _arg: undefined) => {
      const rows = withLibrary(
        dir,
        (db) =>
          db.prepare('SELECT path FROM Track WHERE path IS NOT NULL').all() as { path: string }[],
        null,
        true,
      )
      if (rows === null) throw new Error(`Engine DJ library cannot be opened: ${dir}`)
      return rows
    },
  },
  membership: {
    empty: {},
    run: (dir: string, paths: string[]) => {
      const membership = membershipOf(dir)
      return membership
        ? engineMembershipOf(
            membership,
            paths,
            pathKey({ realPath: (p: string) => realpathSync(p) }),
          )
        : {}
    },
  },
}

export type EngineReadName = keyof typeof READS
export type EngineReadArg<N extends EngineReadName> = Parameters<(typeof READS)[N]['run']>[1]
export type EngineReadAnswer<N extends EngineReadName> = ReturnType<(typeof READS)[N]['run']>

export function emptyEngineRead<N extends EngineReadName>(name: N): EngineReadAnswer<N> {
  return READS[name].empty as EngineReadAnswer<N>
}

export function runEngineRead<N extends EngineReadName>(
  dir: string,
  name: N,
  arg: EngineReadArg<N>,
): EngineReadAnswer<N> {
  const run = READS[name].run as (dir: string, arg: EngineReadArg<N>) => EngineReadAnswer<N>
  return run(dir, arg)
}
