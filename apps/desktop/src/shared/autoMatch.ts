import type { Settings } from './types'

// Whether the auto-match sweep can run at all (independent of the on/off toggle). It needs
// at least one search source, and — because Discogs is rate-limited on a key shared across
// all users — a personal token whenever Discogs is one of those sources, so a whole-import
// sweep doesn't exhaust the shared budget. Bandcamp-only auto-match needs no token. The
// single source of truth shared by the settings store, the App sweep gate and the UI.
type ProviderLists = Pick<Settings, 'searchProviders' | 'autoMatchProviders'>

export function autoMatchProviders(s: ProviderLists): Settings['searchProviders'] {
  return s.autoMatchProviders ?? s.searchProviders
}

export function usableProviders(
  s: ProviderLists & { beatportUsername?: string },
): Settings['searchProviders'] {
  const providers = autoMatchProviders(s)
  return s.beatportUsername ? providers : providers.filter((p) => p !== 'beatport')
}

export function autoMatchAvailable(
  s: ProviderLists & Pick<Settings, 'discogsToken'> & { beatportUsername?: string },
): boolean {
  const usable = usableProviders(s)
  if (usable.length === 0) return false
  return !usable.includes('discogs') || s.discogsToken.trim() !== ''
}
