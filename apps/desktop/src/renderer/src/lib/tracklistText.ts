import type { CollectionTrack, SourcePlaylistEntry } from '../../../shared/types'

interface Named {
  artist?: string
  title?: string
}

// Tags are read a few files at a time: one by one, a long Music set on a NAS took tens of
// seconds, and all at once would open hundreds of files together.
const TAG_READS = 8

// Composed (NFC) as tags are: macOS can store a name decomposed.
const fileName = (path: string): string =>
  (path.split(/[\\/]/).pop() ?? path).replace(/\.[^.]+$/, '').normalize('NFC')

// Plain Artist - Title lines, unnumbered: Mixcloud, SoundCloud and 1001Tracklists take them
// as they are, and Paste tracklist reads them back, so a set copied from one program pastes
// into another. A tag left empty is filled from a file name shaped Artist - Title; a track
// with no artist and no such name has its title alone, a line Paste tracklist leaves out. A track with no file the collection does not know (Music's cloud-only ones)
// has nothing to be named by: it is counted in skipped so the notice can say so.
export async function tracklistText(
  entries: SourcePlaylistEntry[],
  collection: CollectionTrack[] | undefined,
  readTags: (path: string) => Promise<Named>,
  signal?: AbortSignal,
): Promise<{ text: string; skipped: number }> {
  const byId = new Map((collection ?? []).map((t) => [t.contentId, t]))
  const byPath = new Map((collection ?? []).map((t) => [t.path, t]))
  const tracks = entries.filter((e) => !e.separator)
  const lines: (string | null)[] = new Array(tracks.length).fill(null)
  let next = 0
  const name = async (): Promise<void> => {
    while (next < tracks.length) {
      signal?.throwIfAborted()
      const at = next++
      const entry = tracks[at]
      const known = byId.get(entry.contentId ?? '') ?? byPath.get(entry.path ?? '')
      const named: Named = known?.title
        ? known
        : entry.path
          ? await readTags(entry.path).catch(() => ({}))
          : {}
      const file = entry.path ? fileName(entry.path) : ''
      const title = named.title || file
      // Shaped Artist - Title, with an artist in front rather than a track number.
      const shaped = /^(?!\d+[\s.-]).+ - ./.test(file)
      const ownName = named.artist
        ? file.toLowerCase().startsWith(`${named.artist.toLowerCase()} - `)
        : false
      if (named.artist && !named.title && ownName) lines[at] = file
      else if (named.artist) lines[at] = `${named.artist} - ${title}`
      else if (shaped) lines[at] = file
      else if (title) lines[at] = title
    }
  }
  await Promise.all(Array.from({ length: Math.min(TAG_READS, tracks.length) }, name))
  const named = lines.filter((l) => l !== null)
  return { text: named.join('\n'), skipped: lines.length - named.length }
}
