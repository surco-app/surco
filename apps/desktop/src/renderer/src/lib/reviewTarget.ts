import type { TFunction } from 'i18next'
import type { PlaylistSource, SourcePlaylistEntry } from '../../../shared/types'
import type { ReviewFilter } from '../hooks/useMusicReview'
import type { TrackItem } from '../types'
import type { MusicScopeMode } from './reviewSource'

// What "Revisar metadatos" would read with the source rail as it is: the working list, the
// rows of an open rekordbox playlist (reviewed through their files), or the entries of an
// open Music playlist (reviewed in Apple Music). The count is what that review loads.
export type ReviewTarget =
  | { kind: 'list'; count: number }
  | {
      kind: 'playlist'
      // Null for part of the working list, which has no name.
      name: string | null
      paths: ReadonlySet<string>
      count: number
      narrowed?: true
    }
  | { kind: 'music'; name: string; ids: ReadonlySet<string>; count: number; narrowed?: true }

// The review App keeps open: which engine, which filter it opened on, and the rows it was
// opened for. No paths is the whole working list; no scope is the whole Music library.
export type ReviewOpening =
  | { source: 'list'; filter: ReviewFilter; paths?: ReadonlySet<string>; name?: string }
  | {
      source: 'music'
      filter: ReviewFilter
      scope?: { ids: ReadonlySet<string>; mode: MusicScopeMode }
    }

export interface ReviewParams {
  reviewKind: ReviewOpening['source'] | undefined
  reviewPaths: ReadonlySet<string> | undefined
  reviewIds: ReadonlySet<string> | undefined
  reviewMode: MusicScopeMode | undefined
}

export function reviewParamsOf(review: ReviewOpening | null): ReviewParams {
  const reviewKind = review?.source
  const reviewPaths = review?.source === 'list' ? review.paths : undefined
  const reviewIds = review?.source === 'music' ? review.scope?.ids : undefined
  const reviewMode = review?.source === 'music' ? review.scope?.mode : undefined
  return { reviewKind, reviewPaths, reviewIds, reviewMode }
}

// playlistTracks is the open playlist's rows once they are applied (App's playlistScope):
// until then workingCount is the rows shown, none in a source, and a click acts on them.
export function reviewTarget({
  source,
  playlistName,
  entries,
  playlistTracks,
  workingCount,
}: {
  source: PlaylistSource | null
  playlistName: string | null
  entries: SourcePlaylistEntry[] | undefined
  playlistTracks: TrackItem[] | null
  workingCount: number
}): ReviewTarget {
  if (!playlistTracks || playlistName === null) return { kind: 'list', count: workingCount }
  if (source === 'appleMusic') {
    // One per Music entry: a row with no file has no ID and the Music review never sees it.
    const ids = new Set(
      (entries ?? []).flatMap((e) => (e.musicPersistentId ? [e.musicPersistentId] : [])),
    )
    return { kind: 'music', name: playlistName, ids, count: ids.size }
  }
  return {
    kind: 'playlist',
    name: playlistName,
    paths: new Set(playlistTracks.map((t) => t.inputPath)),
    count: playlistTracks.length,
  }
}

// The part of the target a filter, a search or a selection leaves, which is what Analyze and
// Match beside it act on. The target itself when nothing is left out, since the working list
// is read live and would lose the rows that land later if it were pinned to its paths, and a
// Music playlist holds entries with no row at all, like those of an unplugged drive.
export function narrowedTarget(
  target: ReviewTarget,
  tracks: TrackItem[],
  all: TrackItem[],
  entries: SourcePlaylistEntry[] | undefined,
): ReviewTarget {
  const paths = new Set(tracks.map((t) => t.inputPath))
  if (paths.size === new Set(all.map((t) => t.inputPath)).size) return target
  if (target.kind === 'music') {
    // A converted row is still listed in Music by the path it had before.
    const known = new Set(
      tracks.flatMap((t) =>
        [t.inputPath, t.outputPath, ...(t.movedFrom ?? [])].flatMap((p) =>
          p ? [p.normalize('NFC')] : [],
        ),
      ),
    )
    const ids = new Set(
      (entries ?? []).flatMap((e) =>
        e.musicPersistentId && e.path && known.has(e.path.normalize('NFC'))
          ? [e.musicPersistentId]
          : [],
      ),
    )
    return { kind: 'music', name: target.name, ids, count: ids.size, narrowed: true }
  }
  return {
    kind: 'playlist',
    name: target.kind === 'playlist' ? target.name : null,
    paths,
    count: paths.size,
    narrowed: true,
  }
}

// Null when there is nothing to review: opening anyway would show the review's empty state,
// which for Music says the whole library is empty.
export function reviewOpening(
  target: ReviewTarget,
  filter: 'all' | 'duplicates' | 'incomplete',
): ReviewOpening | null {
  if (target.count === 0) return null
  if (target.kind === 'music')
    return {
      source: 'music',
      filter,
      scope: { ids: target.ids, mode: filter === 'duplicates' ? 'duplicates' : 'tracks' },
    }
  return target.kind === 'playlist'
    ? { source: 'list', filter, paths: target.paths, name: target.name ?? undefined }
    : { source: 'list', filter }
}

// What a toolbar button takes, said after its verb.
export function bulkScopeLabel(
  tr: TFunction,
  { count, name, selected }: { count: number; name: string | null; selected: boolean },
): string {
  if (selected) return tr('sidebar.selectedCount', { count })
  return name === null
    ? tr('listReview.scope', { count })
    : tr('listReview.scopePlaylist', { count, name })
}

// The scope is the label of a narrowed target: "The 3 tracks in" would claim them all.
export function reviewDetail(tr: TFunction, target: ReviewTarget, scope = ''): string {
  if (target.kind !== 'list' && target.narrowed)
    return tr(
      target.kind === 'music'
        ? 'header.menu.scope.narrowedMusic'
        : 'header.menu.scope.narrowedFiles',
      { count: target.count, scope },
    )
  if (target.kind === 'list') return tr('header.menu.scope.list', { count: target.count })
  if (target.kind === 'playlist')
    return tr('header.menu.scope.playlistFiles', { count: target.count, name: target.name })
  return tr('header.menu.scope.playlistMusic', { count: target.count, name: target.name })
}

export function duplicatesDetail(tr: TFunction, name: string): string {
  return tr('header.menu.scope.duplicates', { name })
}
