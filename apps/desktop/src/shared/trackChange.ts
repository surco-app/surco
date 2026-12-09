import type { RekordboxPlaylistTarget } from './types'

export interface TrackChange {
  adds: { target: RekordboxPlaylistTarget; at: number }[]
  removes: string[]
}

// A track op's playlists read as the change the DJ made at that moment: what the field showed
// (`known`) against what it was left with (`wanted`). A target named without an id is a
// playlist to find or make by name, so it is never already known.
export function trackChange(
  wanted: readonly RekordboxPlaylistTarget[],
  known: readonly string[],
): TrackChange {
  const named = new Set(wanted.flatMap((t) => (t.id ? [t.id] : [])))
  return {
    adds: wanted.flatMap((target, at) =>
      (target.id ? !known.includes(target.id) : target.name.trim() !== '') ? [{ target, at }] : [],
    ),
    removes: [...new Set(known.filter((id) => !named.has(id)))],
  }
}
