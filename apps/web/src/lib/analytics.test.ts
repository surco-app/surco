import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  contentGroup,
  downloadEvent,
  searchEvent,
  trackDonate,
  trackDownload,
  trackGithubClick,
  trackInstallCopy,
  trackPageView,
  trackSectionView,
  trackUseCaseSearch,
} from './analytics'
import { INDEXABLE_PATHS } from './sitemap'

const RELEASE = 'https://github.com/surco-app/surco-releases/releases/latest'
const DMG =
  'https://github.com/surco-app/surco-releases/releases/download/v0.90.3/Surco-0.90.3-arm64.dmg'

describe('downloadEvent', () => {
  // GA4's own file_download reports key on file_name and file_extension. Deriving both
  // from the asset URL rather than the OS is what keeps the report readable when a
  // release renames an asset, and what distinguishes the two macOS builds: the big
  // button hands out arm64, the discreet link below hands out x64, and only the file
  // name tells them apart in Analytics.
  it('names the file and extension from the installer URL', () => {
    expect(downloadEvent({ href: DMG, os: 'mac', location: 'hero' })).toMatchObject({
      file_name: 'Surco-0.90.3-arm64.dmg',
      file_extension: 'dmg',
      link_url: DMG,
    })
  })

  // The same button sits in eight places on the site, several of them on one page. Without
  // this the report can only say "someone downloaded from /", which cannot answer whether
  // the hero CTA or the closing section is doing the work.
  it('carries the section that was clicked and the detected OS', () => {
    expect(downloadEvent({ href: DMG, os: 'mac', location: 'changelog' })).toMatchObject({
      surco_location: 'changelog',
      surco_os: 'mac',
    })
  })

  it('records the release version when one is known', () => {
    expect(
      downloadEvent({ href: DMG, os: 'mac', location: 'hero', version: '0.90.3' }),
    ).toMatchObject({ surco_version: '0.90.3' })
  })

  // A visitor on a phone or an unrecognised OS gets a link to the GitHub releases page,
  // not an installer. Counting that as a file_download would inflate the download report
  // with clicks that never downloaded anything, so it is reported as a distinct kind.
  it('marks the releases-page link as a listing, not an installer', () => {
    const event = downloadEvent({ href: RELEASE, os: 'other', location: 'hero' })
    expect(event.surco_kind).toBe('releases_page')
    expect(event.file_extension).toBe('')
  })

  // The macOS 12 link opens the v1.2.3 release page when the browser can't tell the CPU.
  // Its last path segment "v1.2.3" has a dot, and reading "3" as a file extension counted
  // a page visit as an installer download.
  it('marks a tagged release page as a listing, not an installer', () => {
    const event = downloadEvent({
      href: 'https://github.com/surco-app/surco-releases/releases/tag/v1.2.3',
      os: 'mac',
      location: 'hero',
    })
    expect(event.surco_kind).toBe('releases_page')
    expect(event.file_extension).toBe('')
  })

  it('marks a real installer as an installer', () => {
    expect(downloadEvent({ href: DMG, os: 'mac', location: 'hero' }).surco_kind).toBe('installer')
  })
})

describe('trackDownload', () => {
  afterEach(() => {
    delete (globalThis as { gtag?: unknown }).gtag
  })

  it('sends a GA4 file_download event with the payload', () => {
    const gtag = vi.fn()
    ;(globalThis as { gtag?: unknown }).gtag = gtag

    trackDownload({ href: DMG, os: 'mac', location: 'hero' })

    expect(gtag).toHaveBeenCalledWith(
      'event',
      'file_download',
      expect.objectContaining({ file_name: 'Surco-0.90.3-arm64.dmg', surco_location: 'hero' }),
    )
  })

  // gtag only exists in production, where GoogleAnalytics.tsx defines it. In dev, in the
  // prerender and behind an ad blocker it is simply absent, and a click on the download
  // button must still download rather than throw on a missing global.
  it('does nothing when gtag was never loaded', () => {
    expect(() => trackDownload({ href: DMG, os: 'mac', location: 'hero' })).not.toThrow()
  })
})

describe('trackInstallCopy', () => {
  afterEach(() => {
    delete (globalThis as { gtag?: unknown }).gtag
  })

  // Copying the Homebrew command is a download that never touches a release asset, so it
  // is invisible to file_download. Left uncounted, every Mac visitor who installs the way
  // the install section recommends looks like a visitor who bounced.
  it('reports the copy as its own event with the section', () => {
    const gtag = vi.fn()
    ;(globalThis as { gtag?: unknown }).gtag = gtag

    trackInstallCopy('install', 'brew install --cask surco')

    expect(gtag).toHaveBeenCalledWith('event', 'brew_copy', { surco_location: 'install' })
    trackInstallCopy('install', 'winget install SurcoApp.Surco')
    expect(gtag).toHaveBeenCalledWith('event', 'winget_copy', { surco_location: 'install' })
  })

  it('does nothing when gtag was never loaded', () => {
    expect(() => trackInstallCopy('install', 'brew install --cask surco')).not.toThrow()
  })
})

describe('trackDonate', () => {
  afterEach(() => {
    delete (globalThis as { gtag?: unknown }).gtag
  })

  // PayPal is a different domain, so the click is the last thing this site can observe.
  // The donate links sit in different places, and only the location separates the
  // footer link from the retry on the cancelled-donation page.
  it('reports the outbound click with the section', () => {
    const gtag = vi.fn()
    ;(globalThis as { gtag?: unknown }).gtag = gtag

    trackDonate('footer')

    expect(gtag).toHaveBeenCalledWith('event', 'donate_click', { surco_location: 'footer' })
  })

  it('does nothing when gtag was never loaded', () => {
    expect(() => trackDonate('footer')).not.toThrow()
  })
})

describe('trackSectionView', () => {
  afterEach(() => {
    delete (globalThis as { gtag?: unknown }).gtag
  })

  // The home carries two download CTAs with a full walkthrough between them. How many
  // visitors reach the closing one is what says whether that walkthrough persuades or
  // merely delays, and it is the denominator its downloads are measured against.
  it('reports the section that came into view', () => {
    const gtag = vi.fn()
    ;(globalThis as { gtag?: unknown }).gtag = gtag

    trackSectionView('home-closing')

    expect(gtag).toHaveBeenCalledWith('event', 'section_view', { surco_location: 'home-closing' })
  })

  it('does nothing when gtag was never loaded', () => {
    expect(() => trackSectionView('home-closing')).not.toThrow()
  })
})

// The use cases page is where people say in their own words what they came to do. A
// search that finds nothing is a recipe we are missing, and only GA can collect them.
describe('searchEvent', () => {
  it('uses GA4 search_term so the built-in search report reads it', () => {
    expect(searchEvent({ query: ' karaoke ', source: null }, 0)).toEqual({
      search_term: 'karaoke',
      surco_results: 0,
    })
  })

  it('carries the source picked, so a filter that answers nothing shows up too', () => {
    expect(searchEvent({ query: '', source: 'nas' }, 1)).toEqual({
      surco_source: 'nas',
      surco_results: 1,
    })
  })
})

describe('trackUseCaseSearch', () => {
  afterEach(() => {
    delete (globalThis as { gtag?: unknown }).gtag
  })

  it('sends a GA4 search event', () => {
    const gtag = vi.fn()
    ;(globalThis as { gtag?: unknown }).gtag = gtag

    trackUseCaseSearch({ query: 'karaoke', source: null }, 0)

    expect(gtag).toHaveBeenCalledWith('event', 'search', {
      search_term: 'karaoke',
      surco_results: 0,
    })
  })

  it('does nothing when gtag was never loaded', () => {
    expect(() => trackUseCaseSearch({ query: 'nas', source: null }, 1)).not.toThrow()
  })
})

// GA4 can only compare downloads by kind of landing page when every page_view says which
// kind it is. The comparison that matters is whether the product pages written for
// search bring visitors who install, against the home and the use cases.
describe('contentGroup', () => {
  it('groups the same page the same way in every language', () => {
    expect(contentGroup('/')).toBe('home')
    expect(contentGroup('/en')).toBe('home')
    expect(contentGroup('/guia')).toBe('guide')
    expect(contentGroup('/ja/guide')).toBe('guide')
    expect(contentGroup('/convertir/flac-a-aiff')).toBe('convert')
    expect(contentGroup('/pt/convert')).toBe('convert')
  })

  it('puts the use-case list and every use case in one group', () => {
    expect(contentGroup('/casos-de-uso')).toBe('use-case')
    expect(contentGroup('/en/use-cases/check-audio-quality')).toBe('use-case')
  })

  it('tells the product pages apart by the intent they answer', () => {
    expect(contentGroup('/en/fake-flac-detector')).toBe('product')
    expect(contentGroup('/en/discogs-tagger')).toBe('product')
    expect(contentGroup('/en/fakin-the-funk-alternative')).toBe('alternative')
    expect(contentGroup('/en/spek-alternative')).toBe('alternative')
    expect(contentGroup('/en/compare')).toBe('compare')
    expect(contentGroup('/en/facts')).toBe('facts')
    expect(contentGroup('/detector-flac-falsos')).toBe('product')
    expect(contentGroup('/de/spek-alternative')).toBe('alternative')
    expect(contentGroup('/datos')).toBe('facts')
  })

  it('counts the marking ways DJs share apart from the rest of the site', () => {
    expect(contentGroup('/maneras-de-marcar')).toBe('marking-ways')
    expect(contentGroup('/ja/marking-ways')).toBe('marking-ways')
  })

  it('ignores a trailing slash', () => {
    expect(contentGroup('/en/facts/')).toBe('facts')
  })

  // A page left in "other" drops out of every comparison by page type, so a new section
  // of the site has to be given its group when it is added.
  it('leaves only privacy and stats among the indexed pages in other', () => {
    const other = INDEXABLE_PATHS.filter((path) => contentGroup(path) === 'other')
    expect(other.every((path) => /privac|estad|stats/.test(path))).toBe(true)
  })
})

describe('trackGithubClick', () => {
  afterEach(() => {
    delete (globalThis as { gtag?: unknown }).gtag
  })

  // An open-source project is judged on its repository. The click leaves for github.com,
  // so it is the last thing the site sees of a visitor who went to read the code or ask
  // for a use case.
  it('reports the outbound click with where it came from', () => {
    const gtag = vi.fn()
    ;(globalThis as { gtag?: unknown }).gtag = gtag

    trackGithubClick('footer')

    expect(gtag).toHaveBeenCalledWith('event', 'github_click', { surco_location: 'footer' })
  })

  it('does nothing when gtag was never loaded', () => {
    expect(() => trackGithubClick('footer')).not.toThrow()
  })
})

describe('trackPageView', () => {
  afterEach(() => {
    delete (globalThis as { gtag?: unknown }).gtag
  })

  // GA4 scopes the content group to the event that carries it. Set only on page_view,
  // the downloads that follow on the same page would read "(not set)", and comparing
  // downloads by landing page, the reason the group exists, would show nothing.
  it('sets the page type before the page view, so the clicks that follow carry it', () => {
    const gtag = vi.fn()
    ;(globalThis as { gtag?: unknown }).gtag = gtag

    trackPageView('/en/spek-alternative', '?ref=x')

    expect(gtag.mock.calls).toEqual([
      ['set', { content_group: 'alternative' }],
      ['event', 'page_view', { page_path: '/en/spek-alternative?ref=x' }],
    ])
  })

  it('does nothing when gtag was never loaded', () => {
    expect(() => trackPageView('/', '')).not.toThrow()
  })
})
