import type { CollectionTrack, SourcePlaylistEntry } from '../../../shared/types'

interface Named {
  artist?: string
  title?: string
}

const fileName = (path: string): string =>
  (path.split(/[\\/]/).pop() ?? path).replace(/\.[^.]+$/, '')

// Plain Artist - Title lines, unnumbered: Mixcloud, SoundCloud and 1001Tracklists take them
// as they are, and Paste tracklist reads them back, so a set copied from one program pastes
// into another.
export async function tracklistText(
  entries: SourcePlaylistEntry[],
  collection: CollectionTrack[] | undefined,
  readTags: (path: string) => Promise<Named>,
): Promise<string> {
  const byId = new Map((collection ?? []).map((t) => [t.contentId, t]))
  const byPath = new Map((collection ?? []).map((t) => [t.path, t]))
  const lines: string[] = []
  for (const entry of entries) {
    if (entry.separator) continue
    const known = byId.get(entry.contentId ?? '') ?? byPath.get(entry.path ?? '')
    const named: Named = known?.title
      ? known
      : entry.path
        ? await readTags(entry.path).catch(() => ({}))
        : {}
    const title = named.title || (entry.path ? fileName(entry.path) : '')
    if (!title) continue
    lines.push(named.artist ? `${named.artist} - ${title}` : title)
  }
  return lines.join('\n')
}
