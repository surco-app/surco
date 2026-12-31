import type { LostTrack } from '../../../shared/lostFiles'
import type { SourcePlaylistEntry } from '../../../shared/types'
import { foldText } from './normalizeText'

const same = (path: string): string => path.normalize('NFC')

// The lost tracks of the open playlist that the search leaves. By file and not by id, which in
// a playlist and in the whole library is not always the same one.
export function lostInView(
  tracks: LostTrack[],
  entries: SourcePlaylistEntry[] | null,
  search: string,
): LostTrack[] {
  const listed = entries && new Set(entries.flatMap((e) => (e.path ? [same(e.path)] : [])))
  const words = foldText(search).split(/\s+/).filter(Boolean)
  return tracks.filter((t) => {
    if (listed && !listed.has(same(t.path))) return false
    const text = foldText(`${t.artist} ${t.title} ${t.path}`)
    return words.every((w) => text.includes(w))
  })
}

// The rows of the open playlist that hold those tracks: one it lists twice has two.
export function linksOfLost(tracks: LostTrack[], entries: SourcePlaylistEntry[]): string[] {
  const paths = new Set(tracks.map((t) => same(t.path)))
  return entries.flatMap((e) => (e.path && e.linkId && paths.has(same(e.path)) ? [e.linkId] : []))
}
