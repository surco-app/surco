import type { TFunction } from 'i18next'
import { SEARCH_PROVIDERS } from '../../../shared/defaults'
import type { SearchProviderId } from '../../../shared/types'

export type WebSearchTarget = 'google' | SearchProviderId

// Up to this many searches sit in the menu as rows of their own; past it they fold into
// one "Search on" submenu, so a long list of sources never outweighs the file's actions.
export const INLINE_WEB_SEARCHES = 3

// The same sources, in the same order, the results filter offers: Beatport only once an
// account is connected.
export function webSearchTargets(
  enabled: readonly SearchProviderId[],
  beatportConnected: boolean,
): WebSearchTarget[] {
  const offered = SEARCH_PROVIDERS.filter(
    (p) => enabled.includes(p) && (p !== 'beatport' || beatportConnected),
  )
  return ['google', ...offered]
}

export const webSearchSite = (tr: TFunction, target: WebSearchTarget): string =>
  target === 'google' ? 'Google' : tr(`settings.provider.${target}`)

export function webSearchUrl(target: WebSearchTarget, query: string): string {
  const q = encodeURIComponent(query)
  switch (target) {
    case 'google':
      return `https://www.google.com/search?q=${q}`
    case 'discogs':
      return `https://www.discogs.com/search/?q=${q}&type=all`
    case 'bandcamp':
      return `https://bandcamp.com/search?q=${q}`
    case 'deezer':
      return `https://www.deezer.com/search/${q}`
    case 'beatport':
      return `https://www.beatport.com/search?q=${q}`
    case 'musicbrainz':
      return `https://musicbrainz.org/search?query=${q}&type=release`
    case 'itunes':
      return `https://music.apple.com/search?term=${q}`
  }
}

// The stored address comes from a file tag, and opening it hands it to the system, so only
// an https page on discogs.com is followed; otherwise the release id rebuilds the address.
export function discogsReleasePage(meta: {
  discogsUrl?: string
  discogsReleaseId?: string
}): string | null {
  const stored = meta.discogsUrl?.trim()
  if (stored) {
    try {
      const url = new URL(stored)
      if (url.protocol === 'https:' && /^(www\.)?discogs\.com$/.test(url.hostname)) return url.href
    } catch {}
  }
  const id = meta.discogsReleaseId?.trim()
  return id && /^\d+$/.test(id) ? `https://www.discogs.com/release/${id}` : null
}
