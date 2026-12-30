import type { Release, SearchPriority, SearchResult } from '../../../shared/types'
import { openIndexRows } from './indexRows'
import { releaseKey } from './release'

// Loads the full release a search result points at. A result is addressed by its page URL
// when it carries one (Bandcamp, whose parsed release id can differ from the autocomplete
// id, so only the URL reliably re-fetches it) and by its id otherwise (Discogs). This is
// the one place that fallback lives, so the editor browser and the auto-match sweep
// resolve a result to its release identically — a drift here would fetch the wrong
// release for one of them.
export async function fetchRelease(
  result: SearchResult,
  priority: SearchPriority,
): Promise<Release> {
  const ref = result.releaseUrl ?? result.id
  return openIndexRows(await window.api.getRelease(ref, result.provider, priority))
}

export function releaseQueryOptions(result: SearchResult, priority: SearchPriority) {
  return {
    queryKey: releaseKey(result),
    queryFn: () => fetchRelease(result, priority),
    // The one read that waits for the network: its callers load it once and never ask again.
    networkMode: 'online' as const,
  }
}
