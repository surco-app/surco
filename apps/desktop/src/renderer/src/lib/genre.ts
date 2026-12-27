import type { Release } from '../../../shared/types'

export function genrePresets(release: Release | null): string[] {
  if (!release) return []
  const all = [...(release.genres ?? []), ...(release.styles ?? [])]
  return Array.from(new Set(all))
}

// The names the DJ listed in Settings as genres they do not want from a catalog, as the
// one test both the release apply and the chips ask. Case and outer spaces are ignored on
// both sides: the list is typed by hand and every provider cases its genres its own way.
export function ignoredGenreTest(ignoredGenres: readonly string[]): (genre: string) => boolean {
  const ignored = new Set(ignoredGenres.map((g) => g.trim().toLowerCase()))
  return (genre) => ignored.has(genre.trim().toLowerCase())
}

// The genre quick-pick chips: the user's presets first, then the release's genres/styles.
// Deduped case-insensitively so a preset ("Electronic") and a provider genre ("electronic")
// don't both show — the user's list comes first, so their casing is the one that survives.
// Ignored genres drop out of the release's half only: a preset is the DJ's own word.
export function genreChips(
  userPresets: string[],
  release: Release | null,
  ignoredGenres: readonly string[] = [],
): string[] {
  const isIgnored = ignoredGenreTest(ignoredGenres)
  const seen = new Set<string>()
  const out: string[] = []
  for (const genre of [...userPresets, ...genrePresets(release).filter((g) => !isIgnored(g))]) {
    const key = genre.trim().toLowerCase()
    if (key && !seen.has(key)) {
      seen.add(key)
      out.push(genre)
    }
  }
  return out
}
