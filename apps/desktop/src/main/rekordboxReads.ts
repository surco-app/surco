import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { freePlaylistIds } from './queueMade'
import { createQueueView, type QueueViewAnswer, type QueueViewArg } from './queueView'
import { collectionMemo, withCollection } from './rekordboxCollection'
import {
  type AmbiguousMatch,
  type FindOptions,
  isAmbiguous,
  type openRekordboxDb,
  type RekordboxTrack,
  rekordboxShareDir,
  trackFinder,
} from './rekordboxDb'
import { playlistXmlPath, xmlNodeIds } from './rekordboxMasterXml'
import { readMatchingPairs, readPlayedSequences } from './rekordboxMatching'
import { membershipFrom, membershipSnapshot } from './rekordboxMembership'
import { separatorContent } from './rekordboxPlaylistEdit'
import {
  readRecentlyAddedCount,
  readRekordboxCollection,
  readRekordboxPlaylistWithPreview,
  readRekordboxTrackCount,
  readRekordboxTree,
} from './rekordboxPlaylists'
import { isRekordbox7 } from './rekordboxVersion'

type Db = NonNullable<ReturnType<typeof openRekordboxDb>>

export const markedIds = (db: Db): string[] =>
  (
    db
      .prepare(
        'SELECT DISTINCT ContentID FROM djmdCue WHERE coalesce(rb_local_deleted, 0) = 0 AND Kind = 0',
      )
      .all() as { ContentID: string }[]
  ).map((r) => String(r.ContentID))

// SQLite caps the parameters of one statement at 32766, older builds at 999.
const IDS_PER_QUERY = 500

// Where rekordbox keeps the analysis of each of these tracks, for those it still lists.
function analysisPathsOf(db: Db, ids: string[]): { contentId: string; analysisPath: string }[] {
  const rows: { contentId: string; analysisPath: string }[] = []
  for (let at = 0; at < ids.length; at += IDS_PER_QUERY) {
    const chunk = ids.slice(at, at + IDS_PER_QUERY)
    rows.push(
      ...(db
        .prepare(
          `SELECT ID AS contentId, coalesce(AnalysisDataPath, '') AS analysisPath FROM djmdContent
            WHERE ID IN (${chunk.map(() => '?').join(', ')}) AND coalesce(rb_local_deleted, 0) = 0`,
        )
        .all(...chunk) as { contentId: string; analysisPath: string }[]),
    )
  }
  return rows.map((r) => ({ contentId: String(r.contentId), analysisPath: r.analysisPath }))
}

const membership = collectionMemo(membershipSnapshot)
const queueView = createQueueView(undefined, membership)
// A memory loop is no drop (readCollectionMarks), so a track with only loops is not counted.
const marked = collectionMemo(
  (db) =>
    (
      db
        .prepare(
          `SELECT COUNT(DISTINCT ContentID) AS n FROM djmdCue
            WHERE coalesce(rb_local_deleted, 0) = 0 AND Kind = 0
              AND (OutMsec IS NULL OR OutMsec = -1)`,
        )
        .get() as { n: number }
    ).n,
)

const collectionDump = collectionMemo(readRekordboxCollection)

const finder = collectionMemo(trackFinder)

export function trackOfCollection(
  path: string,
  key: string | undefined,
  file: string,
  options: FindOptions,
): RekordboxTrack | AmbiguousMatch | null {
  return finder(path, key)?.(file, options) ?? null
}

// For each file, the analysis rekordbox keeps for it, or null for a file it does not hold or holds
// twice. The rows of a whole list in one read: one ask per row queued ahead of the DJ's own reads.
function analysisPathsOfFiles(
  path: string,
  key: string | undefined,
  lookup: { files: string[]; resolve: boolean },
): (string | null)[] {
  const find = finder(path, key)
  if (!find) return lookup.files.map(() => null)
  const options = {
    ...(lookup.resolve ? { realPath: (p: string) => realpathSync(p) } : {}),
    quiet: true,
  }
  const ids = lookup.files.map((file) => {
    const match = find(file, options)
    return match === null || isAmbiguous(match) ? null : match.id
  })
  const known = ids.filter((id): id is string => id !== null)
  const rows =
    known.length === 0 ? [] : withCollection(path, (db) => analysisPathsOf(db, known), [], key)
  const analysisOf = new Map(rows.map((r) => [r.contentId, r.analysisPath]))
  return ids.map((id) => (id === null ? null : analysisOf.get(id) || null))
}

export interface TrackLookup {
  file: string
  resolve: boolean
  homeMusicDir?: string
  quiet?: boolean
}

const fresh =
  <A, T>(read: (db: Db, arg: A, path: string) => T) =>
  (path: string, key: string | undefined, arg: A): T =>
    withCollection(path, (db) => read(db, arg, path), undefined as T, key)

const READS = {
  tree: { empty: [], run: fresh((db, _arg: undefined) => readRekordboxTree(db)) },
  recentCount: { empty: 0, run: fresh((db, _arg: undefined) => readRecentlyAddedCount(db)) },
  trackCount: { empty: 0, run: fresh((db, _arg: undefined) => readRekordboxTrackCount(db)) },
  collection: {
    empty: [],
    run: (path: string, key: string | undefined, _arg: undefined) =>
      collectionDump(path, key) ?? [],
  },
  matching: { empty: [], run: fresh((db, _arg: undefined) => readMatchingPairs(db)) },
  playedTogether: {
    empty: [],
    run: fresh((db, playlistIds: string[]) => readPlayedSequences(db, playlistIds)),
  },
  playlist: {
    empty: [],
    run: fresh((db, id: string, path) =>
      readRekordboxPlaylistWithPreview(db, rekordboxShareDir(path), id),
    ),
  },
  // Surco brings its own separator to a collection without one, so any collection that
  // reads can take one; ownSeparator says whether Surco's is needed.
  hasSeparator: {
    empty: false,
    run: fresh((_db, _arg: undefined) => true),
  },
  ownSeparator: {
    empty: false,
    run: fresh((db, _arg: undefined) => separatorContent(db) !== null),
  },
  // The tree, a playlist or the playlists of some files, with what waits in the queue replayed.
  queueView: {
    // Never answered: the empty read depends on the ask, so rekordboxQueueReads answers it
    // without a collection before asking the worker.
    empty: [] as QueueViewAnswer,
    run: (path: string, key: string | undefined, arg: QueueViewArg) => queueView(path, key, arg),
  },
  // Ids for the playlists a queued op will make, free in the collection and in the XML now.
  freePlaylistIds: {
    empty: [] as string[],
    run: fresh((db, arg: { count: number; avoid: string[] }, path): string[] => {
      const xmlPath = playlistXmlPath(path)
      const xmlIds = existsSync(xmlPath)
        ? xmlNodeIds(readFileSync(xmlPath, 'utf8'))
        : new Set<string>()
      return freePlaylistIds(db, xmlIds, arg.count, arg.avoid)
    }),
  },
  membership: {
    empty: {},
    run: (path: string, key: string | undefined, paths: string[]) => {
      const snapshot = membership(path, key)
      return snapshot
        ? membershipFrom(snapshot, paths, { realPath: (p: string) => realpathSync(p) })
        : {}
    },
  },
  track: {
    empty: null,
    run: (path: string, key: string | undefined, lookup: TrackLookup) =>
      trackOfCollection(path, key, lookup.file, {
        ...(lookup.resolve ? { realPath: (p: string) => realpathSync(p) } : {}),
        homeMusicDir: lookup.homeMusicDir,
        quiet: lookup.quiet,
      }),
  },
  analysisPathsOfFiles: {
    empty: [] as (string | null)[],
    run: analysisPathsOfFiles,
  },
  // Whether Surco's own analysis can be written there at all: asked once per run of additions.
  rekordbox7: { empty: false, run: fresh((db, _arg: undefined) => isRekordbox7(db)) },
  // A collection that does not read throws, so that is never taken for every track gone.
  ownAnalysisPaths: {
    empty: null,
    run: (path: string, key: string | undefined, ids: string[]) =>
      withCollection<{ contentId: string; analysisPath: string }[] | null>(
        path,
        (db) => analysisPathsOf(db, ids),
        null,
        key,
      ),
  },
  marked: {
    empty: 0,
    run: (path: string, key: string | undefined, _arg: undefined) => marked(path, key) ?? 0,
  },
}

export type RekordboxReadName = keyof typeof READS
export type RekordboxReadArg<N extends RekordboxReadName> = Parameters<(typeof READS)[N]['run']>[2]
export type RekordboxReadAnswer<N extends RekordboxReadName> = ReturnType<(typeof READS)[N]['run']>

export function emptyRekordboxRead<N extends RekordboxReadName>(name: N): RekordboxReadAnswer<N> {
  return READS[name].empty as RekordboxReadAnswer<N>
}

export function runRekordboxRead<N extends RekordboxReadName>(
  path: string,
  key: string | undefined,
  name: N,
  arg: RekordboxReadArg<N>,
): RekordboxReadAnswer<N> {
  const run = READS[name].run as (
    path: string,
    key: string | undefined,
    arg: RekordboxReadArg<N>,
  ) => RekordboxReadAnswer<N>
  return run(path, key, arg)
}
