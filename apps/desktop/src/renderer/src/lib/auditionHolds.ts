// The auditions that stream a track through surco:// beside the mini-player (cues, trim).
// On Windows their open descriptor blocks a conversion's rename over that file just as the
// player's does, so the player's release stops them as well.
const holds = new Set<{ path: string; stop: () => void; group?: symbol }>()

// Registers an audition of `path` and returns its removal. Holds of one `group` are players that
// may share a file: starting one does not stop the others.
export function holdForAudition(path: string, stop: () => void, group?: symbol): () => void {
  const hold = { path, stop, group }
  holds.add(hold)
  return () => {
    holds.delete(hold)
  }
}

// Stops every audition of `path` outside `except`; true when there was one.
export function stopAuditionsOf(path: string, except?: symbol): boolean {
  const of = [...holds].filter(
    (h) => h.path === path && (except === undefined || h.group !== except),
  )
  for (const h of of) h.stop()
  return of.length > 0
}
