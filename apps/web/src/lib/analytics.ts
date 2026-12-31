import { HOME, PAGES, type Page } from './nav'
import type { OS } from './os'
import { PRODUCT_PAGE_IDS, type ProductPageId, productAlternates } from './productPages'
import type { UseCaseFilters } from './useCases'

// Where on the site the download button was clicked. The same component renders in eight
// places, several of them on one page, so page_path alone cannot say which CTA converts.
export type DownloadLocation =
  | 'hero'
  | 'home-closing'
  | 'features'
  | 'guide'
  | 'use-cases'
  | 'changelog'
  | 'install'
  | 'convert-hero'
  | 'convert-closing'
  | 'product-hero'
  | 'product-closing'

// Which donate link left for PayPal. 'donate-retry' is the odd one out and the reason
// this is not just a boolean: it sits on the page PayPal returns a cancelled payment to,
// so it counts recovered donations rather than intent.
export type DonateLocation = 'footer' | 'donate-retry' | 'home' | 'changelog'

// Sections worth knowing a visitor reached.
export type SectionLocation =
  | 'home-closing'
  | 'install'
  | 'home-quality'
  | 'home-tag'
  | 'home-cues'
  | 'home-sync'
  | 'home-player'
  | 'home-review'
  | 'home-vinyl'

// Where a link to GitHub was clicked: the repository in the footer, or the two "ask for
// a use case" links that open a new issue.
export type GithubLocation = 'footer' | 'use-case-request' | 'use-case-outro'

// Sent with every page_view so GA4 can compare downloads by kind of landing page.
type ContentGroup =
  | 'home'
  | 'features'
  | 'guide'
  | 'use-case'
  | 'convert'
  | 'changelog'
  | 'product'
  | 'alternative'
  | 'compare'
  | 'facts'
  | 'marking-ways'
  | 'other'

const PAGE_GROUP: Partial<Record<Page, ContentGroup>> = {
  features: 'features',
  guide: 'guide',
  useCases: 'use-case',
  changelog: 'changelog',
  convert: 'convert',
  flacToAiff: 'convert',
  wavToAiff: 'convert',
  flacToMp3: 'convert',
  wavToMp3: 'convert',
  markingWays: 'marking-ways',
}

const PRODUCT_GROUP: Record<ProductPageId, ContentGroup> = {
  fakeFlacDetector: 'product',
  discogsTagger: 'product',
  fakinTheFunkAlternative: 'alternative',
  spekAlternative: 'alternative',
  compare: 'compare',
  facts: 'facts',
}

export function contentGroup(pathname: string): ContentGroup {
  const path = pathname.length > 1 ? pathname.replace(/\/$/, '') : pathname
  if (Object.values(HOME).includes(path)) return 'home'
  for (const id of PRODUCT_PAGE_IDS)
    if (Object.values(productAlternates(id)).includes(path)) return PRODUCT_GROUP[id]
  for (const [page, group] of Object.entries(PAGE_GROUP)) {
    const paths = Object.values(PAGES[page as Page])
    // Individual use cases live under the list's path, one level down.
    if (paths.some((p) => path === p || path.startsWith(`${p}/`))) return group
  }
  return 'other'
}

// An installer is a file the visitor can run; the releases page is the fallback link
// shown on a platform with no Surco build. Both are worth counting and they must not be
// added together, or the download report counts clicks that downloaded nothing.
type DownloadKind = 'installer' | 'releases_page'

export type DownloadEvent = {
  file_name: string
  file_extension: string
  link_url: string
  surco_kind: DownloadKind
  surco_location: DownloadLocation
  surco_os: OS
  surco_version?: string
}

export type DownloadClick = {
  href: string
  os: OS
  location: DownloadLocation
  version?: string
}

// GA4's file_download reports read file_name and file_extension, so both come from the
// asset URL rather than from the OS: the two macOS builds share a platform and differ
// only in the file name, which is the one place Analytics can tell arm64 from x64.
export function downloadEvent({ href, os, location, version }: DownloadClick): DownloadEvent {
  const name = href.split('/').pop() ?? ''
  const dot = name.lastIndexOf('.')
  const extension = href.includes('/releases/download/') && dot > 0 ? name.slice(dot + 1) : ''
  return {
    file_name: name,
    file_extension: extension,
    link_url: href,
    surco_kind: extension ? 'installer' : 'releases_page',
    surco_location: location,
    surco_os: os,
    ...(version ? { surco_version: version } : {}),
  }
}

// gtag is defined only in production, by GoogleAnalytics.tsx. In dev, in the prerender
// and behind an ad blocker it is absent, and every one of these events rides on a click
// that must still do its job — download, copy, navigate — rather than throw on a
// missing global. Measuring is never allowed to break the thing being measured.
function gtagCall(...args: unknown[]): void {
  const gtag = (globalThis as { gtag?: (...args: unknown[]) => void }).gtag
  if (typeof gtag !== 'function') return
  gtag(...args)
}

function sendEvent(name: string, params: Record<string, unknown>): void {
  gtagCall('event', name, params)
}

// GA4 scopes content_group to each event, so it is set on the page rather than passed
// with page_view alone: the download and GitHub clicks that follow inherit it.
export function trackPageView(pathname: string, search: string): void {
  gtagCall('set', { content_group: contentGroup(pathname) })
  sendEvent('page_view', { page_path: pathname + search })
}

export function trackDownload(click: DownloadClick): void {
  sendEvent('file_download', downloadEvent(click))
}

// Copying a package manager's command installs Surco without ever fetching a release asset
// here, so file_download cannot see it: it is the other half of the install story.
export function trackInstallCopy(location: SectionLocation, command: string): void {
  sendEvent(command.startsWith('winget') ? 'winget_copy' : 'brew_copy', {
    surco_location: location,
  })
}

// The donate links leave for PayPal, so this click is the last thing the site observes.
export function trackDonate(location: DonateLocation): void {
  sendEvent('donate_click', { surco_location: location })
}

export function trackGithubClick(location: GithubLocation): void {
  sendEvent('github_click', { surco_location: location })
}

// Fired once when a section scrolls into view, to measure how far down the page the
// visitors who convert actually get.
export function trackSectionView(location: SectionLocation): void {
  sendEvent('section_view', { surco_location: location })
}

// How a visitor's own file went on the detector page. Never which file: that stays with them.
export function trackOwnSpectrum(result: 'drawn' | 'unsupported' | 'failed'): void {
  sendEvent('own_spectrum', { surco_result: result })
}

export function searchEvent({ query, source }: UseCaseFilters, results: number) {
  return {
    ...(query.trim() ? { search_term: query.trim() } : {}),
    ...(source ? { surco_source: source } : {}),
    surco_results: results,
  }
}

export function trackUseCaseSearch(filters: UseCaseFilters, results: number): void {
  sendEvent('search', searchEvent(filters, results))
}
