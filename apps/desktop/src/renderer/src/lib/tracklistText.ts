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

// Plain Artist - Title lines, unnumbered, as Mixcloud, SoundCloud and 1001Tracklists take
// them. Paste tracklist reads such lines back too, though not every one: it takes a text
// with a line led by a time (the band 2:54) for a timed set, and splits a title-only line
// at its first dash. A tag left empty is filled from a file name shaped Artist - Title. A
// track with no file that the collection does not know (Music's cloud-only ones) has
// nothing to be named by: it is counted in skipped for the notice. A rekordbox streaming
// track has no file either, but carries the name rekordbox holds for it.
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
      const tags: Named =
        known?.title && known.artist
          ? {}
          : entry.path
            ? await readTags(entry.path).catch(() => ({}))
            : {}
      const named: Named = {
        artist: known?.artist || tags.artist || entry.streamed?.artist,
        title: known?.title || tags.title || entry.streamed?.title,
      }
      const file = entry.path ? fileName(entry.path) : ''
      const title = named.title || file
      // Shaped Artist - Title: what follows the dash is the title the tag gives, if it gives
      // one ("808 State - Pacific", not "01 Pray - Radio Edit"), and no "01." or "01 - "
      // track number leads it.
      const numbered = /^\d+(\.|\s-\s)/.test(file)
      const confirmed = !named.title || file.endsWith(` - ${named.title}`)
      const shaped = !numbered && / - ./.test(file) && confirmed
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
