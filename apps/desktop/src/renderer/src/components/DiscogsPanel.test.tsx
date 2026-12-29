// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { cloneElement, createRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '../i18n'
import type { DiscogsBrowser } from '../hooks/useDiscogsBrowser'
import { resetEditorPlace } from '../lib/editorPlace'
import { stubTextMeasure } from '../test/measureText'
import { hoverTooltip } from '../test/tooltip'
import { DiscogsPanel } from './DiscogsPanel'
import { listRowClass } from './ListRow'

afterEach(() => {
  cleanup()
  resetEditorPlace()
  fireEvent.pointerDown(window)
})

function browser(overrides: Partial<DiscogsBrowser>): DiscogsBrowser {
  return {
    query: '',
    setQuery: vi.fn(),
    doSearch: vi.fn(),
    results: [],
    providerCounts: [{ provider: 'discogs', count: 0 }],
    release: null,
    openKey: null,
    suggestedKey: null,
    suggestedConfident: false,
    pendingProviders: [],
    searchProgress: null,
    held: { count: 0, providers: [] },
    showHeld: vi.fn(),
    choosingBest: false,
    loading: false,
    busy: false,
    searchPending: false,
    run: 'r',
    noResults: false,
    error: '',
    failedSources: [],
    discogsRateLimited: false,
    discogsRetryAt: null,
    retrySearch: vi.fn(),
    previewRelease: vi.fn(),
    ...overrides,
  }
}

function panel(b: DiscogsBrowser, fileDurationSec?: number, discogsTokenMissing = false) {
  return (
    <DiscogsPanel
      browser={b}
      matchedTrack={undefined}
      matchTier={undefined}
      appliedTrack={undefined}
      fileDurationSec={fileDurationSec}
      discogsTokenMissing={discogsTokenMissing}
      isMulti={false}
      selectedTracks={undefined}
      onApplyMatches={undefined}
      selectTrack={vi.fn()}
      searchInputRef={createRef<HTMLInputElement>()}
      formatFilter={[]}
      catalogsEnabled={['discogs']}
      catalogsOffered={['discogs', 'bandcamp', 'deezer', 'beatport', 'musicbrainz', 'itunes']}
      onCatalogs={vi.fn()}
      onFormatFilter={vi.fn()}
      width={315}
      onResizeStart={vi.fn()}
      onFit={vi.fn()}
      onFold={vi.fn()}
    />
  )
}

function renderPanel(b: DiscogsBrowser, fileDurationSec?: number) {
  return render(panel(b, fileDurationSec))
}

describe('DiscogsPanel column width', () => {
  function renderSized(onResizeStart = vi.fn(), onFit = vi.fn<(deficit: number) => void>()) {
    render(
      <DiscogsPanel
        browser={browser({ results: [{ provider: 'discogs', id: 1, title: 'A long album' }] })}
        matchedTrack={undefined}
        matchTier={undefined}
        appliedTrack={undefined}
        fileDurationSec={undefined}
        discogsTokenMissing={false}
        isMulti={false}
        selectedTracks={undefined}
        onApplyMatches={undefined}
        selectTrack={vi.fn()}
        searchInputRef={createRef<HTMLInputElement>()}
        formatFilter={[]}
        catalogsEnabled={['discogs']}
        catalogsOffered={['discogs', 'bandcamp', 'deezer', 'beatport', 'musicbrainz', 'itunes']}
        onCatalogs={vi.fn()}
        onFormatFilter={vi.fn()}
        width={377}
        onResizeStart={onResizeStart}
        onFit={onFit}
        onFold={vi.fn()}
      />,
    )
    return { onResizeStart, onFit }
  }

  it('takes the width the window layout hands it, so resizing the window resizes the column', () => {
    renderSized()
    expect(screen.getByTestId('matches-column')).toHaveStyle({ width: '377px' })
  })

  it('hands the drag of its divider to the layout, which saves it as a share', () => {
    const { onResizeStart } = renderSized()
    fireEvent.pointerDown(screen.getByRole('separator'))
    expect(onResizeStart).toHaveBeenCalledTimes(1)
  })

  it('measures how far the widest title is clipped on double-click and asks the layout for that much', () => {
    const { onFit } = renderSized()
    const span = within(screen.getByTestId('discogs-result')).getByText('A long album')
    const fit = span.closest<HTMLElement>('[data-fit]') ?? span
    Object.defineProperty(fit, 'scrollWidth', { configurable: true, value: 260 })
    Object.defineProperty(fit, 'clientWidth', { configurable: true, value: 200 })
    fireEvent.doubleClick(screen.getByRole('separator'))
    expect(onFit).toHaveBeenCalledWith(60)
  })

  it('marks each result as a list row so it shows the arrow cursor', () => {
    renderSized()
    expect(screen.getByTestId('discogs-result')).toHaveAttribute('data-list-row')
  })
})

describe('DiscogsPanel result entrance', () => {
  function results(n: number) {
    return Array.from({ length: n }, (_, i) => ({
      provider: 'discogs' as const,
      id: i + 1,
      title: `Album ${i + 1}`,
    }))
  }

  // A search lands ~50 rows in one frame, which reads as a slab appearing rather than
  // results arriving. A short per-row delay turns that into an arrival — but the delay MUST
  // stop after the first handful: it is decoration, and a row 30 places down that waits its
  // turn would be invisible-but-pending when the user scrolls to it, which is decoration
  // blocking the actual content. Past the cap every row is at zero, i.e. already there.
  it('staggers only the first rows and leaves the rest with no delay', () => {
    renderPanel(browser({ results: results(20) }))
    const rows = screen.getAllByTestId('discogs-result')

    expect(rows[0].style.animationDelay).toBe('0ms')
    expect(rows[6].style.animationDelay).toBe('0ms')
    expect(rows[19].style.animationDelay).toBe('0ms')
  })

  it('closes the gap between rows as it goes, so the arrival reads as one wave and not a metronome', () => {
    renderPanel(browser({ results: results(20) }))
    const delays = screen
      .getAllByTestId('discogs-result')
      .slice(0, 6)
      .map((row) => Number.parseInt(row.style.animationDelay, 10))
    const gaps = delays.slice(1).map((d, i) => d - delays[i])

    expect(gaps.every((g, i) => i === 0 || g < gaps[i - 1])).toBe(true)
    expect(delays[5]).toBeLessThanOrEqual(100)
  })

  it('shows the results already there when the editor remounts on a track switch, so holding an arrow key does not replay the entrance on every step', () => {
    renderPanel(browser({ results: results(3) }))

    for (const row of screen.getAllByTestId('discogs-result')) {
      expect(row).toHaveAttribute('data-entering', 'false')
    }
  })

  it('still ramps in results that arrive after the panel is on screen', () => {
    const { rerender } = renderPanel(browser({ query: 'x', results: [] }))

    rerender(panel(browser({ query: 'x', results: results(3) })))

    for (const row of screen.getAllByTestId('discogs-result')) {
      expect(row).toHaveAttribute('data-entering', 'true')
    }
  })
})

// A late answer takes its ranked place among rows already on screen. Without a mark it
// slips in unnoticed between them; the row that just arrived says so for a moment.
describe('DiscogsPanel late arrivals', () => {
  const row = (id: number, provider: 'discogs' | 'bandcamp' = 'discogs') => ({
    provider,
    id,
    title: `Album ${id}`,
  })
  const fresh = () =>
    screen
      .getAllByTestId('discogs-result')
      .filter((b) => b.dataset.fresh === 'true')
      .map((b) => b.textContent?.match(/Album \d+/)?.[0])

  it('marks a row that joins a list already on screen', () => {
    const { rerender } = renderPanel(browser({ query: 'x', results: [row(1), row(2)] }))
    expect(fresh()).toEqual([])

    rerender(panel(browser({ query: 'x', results: [row(1), row(9, 'bandcamp'), row(2)] })))

    expect(fresh()).toEqual(['Album 9'])
  })

  // A new search is a new list, not a late arrival: nothing in it is marked.
  it('marks nothing in the list a new search brings', () => {
    const { rerender } = renderPanel(browser({ query: 'x', results: [row(1), row(2)] }))

    rerender(panel(browser({ query: 'y', results: [row(7), row(8)] })))

    expect(fresh()).toEqual([])
  })
})

describe('DiscogsPanel empty states', () => {
  // Before this split, an empty result set always showed the "choose an album" hint, so a
  // search that genuinely matched nothing looked identical to never having searched — the
  // user got no signal their query came up dry. The no-results placeholder is what tells
  // them the search ran and found nothing, and where it looked: saying only "no matches" let
  // the user conclude the album was in no catalog at all.
  it('shows the no-results placeholder when a search settled with zero rows', () => {
    renderPanel(browser({ query: 'zzz no such album', noResults: true }))

    expect(screen.getByTestId('discogs-no-results')).toHaveTextContent(
      'Nothing in Discogs for this search.',
    )
    expect(screen.queryByText(/choose an album/i)).not.toBeInTheDocument()
  })

  // The idle, never-searched state paints nothing: the no-results placeholder would be a
  // lie before any search has run, and a hint to choose an album has nothing to choose from.
  it('paints nothing when idle (no search run yet)', () => {
    renderPanel(browser({ noResults: false }))

    expect(screen.queryByText(/choose an album/i)).not.toBeInTheDocument()
    expect(screen.queryByTestId('discogs-no-results')).not.toBeInTheDocument()
  })
})

// A screen reader user pressing Enter in the search box heard nothing afterwards: the
// divider is a line, the skeleton is hidden and the rows just appear. A status region,
// mounted empty before any search so assistive tech is already listening, says each step,
// and an error interrupts as an alert.
describe('DiscogsPanel search announcements', () => {
  const results = [
    { provider: 'discogs', id: 1, title: 'Uno' },
    { provider: 'discogs', id: 2, title: 'Dos' },
  ] as unknown as DiscogsBrowser['results']

  it('keeps an empty status region mounted before any search', () => {
    renderPanel(browser({}))
    const status = screen.getByTestId('discogs-status')
    expect(status).toHaveAttribute('role', 'status')
    expect(status).toBeEmptyDOMElement()
  })

  it('says it is searching, then how many results arrived', () => {
    const { rerender } = renderPanel(browser({ query: 'uno', busy: true }))
    const status = screen.getByTestId('discogs-status')
    expect(status).toHaveTextContent('Searching…')
    rerender(panel(browser({ query: 'uno', results })))
    expect(screen.getByTestId('discogs-status')).toBe(status)
    expect(status).toHaveTextContent('2 results')
  })

  it('says a search came up empty', () => {
    renderPanel(browser({ query: 'zzz', noResults: true }))
    expect(screen.getByTestId('discogs-status')).toHaveTextContent(
      'Nothing in Discogs for this search.',
    )
  })

  it('does not call opening a release a search', () => {
    renderPanel(browser({ query: 'uno', results, busy: true, loading: true }))
    expect(screen.getByTestId('discogs-status')).toHaveTextContent('2 results')
  })

  it('announces a failed search as an alert', () => {
    renderPanel(browser({ query: 'uno', error: 'Discogs refused the token' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Discogs refused the token')
  })

  it('offers a retry on a failed search so a rate limit does not mean retyping the query', () => {
    const retrySearch = vi.fn()
    renderPanel(browser({ query: 'uno', error: 'Search failed', retrySearch }))
    fireEvent.click(screen.getByTestId('discogs-retry'))
    expect(retrySearch).toHaveBeenCalledTimes(1)
  })

  it('names a source that failed while others answered, with a retry, and no alert', () => {
    const retrySearch = vi.fn()
    renderPanel(browser({ query: 'uno', results, failedSources: ['discogs'], retrySearch }))
    expect(screen.getByTestId('discogs-failed-sources')).toHaveTextContent(/Discogs/)
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.click(screen.getByTestId('discogs-retry-failed'))
    expect(retrySearch).toHaveBeenCalledTimes(1)
  })

  // A source answering late must not shove the list down: its notice waits at the foot,
  // where the list already ends.
  it('puts the failed-sources notice after the last result', () => {
    renderPanel(browser({ query: 'uno', results, failedSources: ['discogs'] }))
    const rows = screen.getAllByTestId('discogs-result')
    const notice = screen.getByTestId('discogs-failed-sources')
    expect(
      rows[rows.length - 1].compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  // A release that fails to open sets the error with the list on screen: at the top it pushed
  // every row down under the pointer that had just pressed one. It waits at the foot too.
  it('puts the error after the last result', () => {
    renderPanel(browser({ query: 'uno', results, error: 'Release failed' }))
    const rows = screen.getAllByTestId('discogs-result')
    const alert = screen.getByRole('alert')
    expect(screen.getByTestId('discogs-results')).toContainElement(alert)
    expect(
      rows[rows.length - 1].compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('puts the token tip after the last result', () => {
    render(
      panel(
        browser({ query: 'uno', results, failedSources: ['discogs'], discogsRateLimited: true }),
        undefined,
        true,
      ),
    )
    const rows = screen.getAllByTestId('discogs-result')
    const tip = screen.getByTestId('discogs-token-tip')
    expect(
      rows[rows.length - 1].compareDocumentPosition(tip) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('gives a release title that the row cuts short its full text as a tooltip', () => {
    renderPanel(browser({ query: 'uno', results }))
    const title = screen.getAllByTestId('discogs-result-title')[0]
    expect(hoverTooltip(title)).toBe(results[0].title)
  })

  it('says nothing about choosing an album when the search failed', () => {
    renderPanel(browser({ query: 'uno', error: 'Search failed' }))
    expect(screen.queryByText(/choose an album/i)).toBeNull()
  })

  it('offers a personal Discogs token when the shared limit is what stopped the search', () => {
    render(
      panel(
        browser({ query: 'uno', results, failedSources: ['discogs'], discogsRateLimited: true }),
        undefined,
        true,
      ),
    )
    expect(screen.getByTestId('discogs-token-tip')).toHaveTextContent(/token/)
  })

  it('keeps the token out of the way while the shared limit is not in the way', () => {
    render(panel(browser({ query: 'uno', results }), undefined, true))
    expect(screen.queryByTestId('discogs-token-tip')).toBeNull()
  })

  it('does not offer a token to someone who already has one', () => {
    render(
      panel(
        browser({ query: 'uno', results, failedSources: ['discogs'], discogsRateLimited: true }),
        undefined,
        false,
      ),
    )
    expect(screen.queryByTestId('discogs-token-tip')).toBeNull()
  })

  it('shows no failure line when every source answered', () => {
    renderPanel(browser({ query: 'uno', results }))
    expect(screen.queryByTestId('discogs-failed-sources')).toBeNull()
  })

  describe('while Discogs waits out its rate limit', () => {
    afterEach(() => vi.useRealTimers())

    // The other catalogs' rows are already up; the line under them says Discogs is coming,
    // and when, so the panel never reads as frozen.
    it('counts down under the results to the automatic retry', () => {
      vi.useFakeTimers()
      renderPanel(browser({ query: 'uno', results, discogsRetryAt: Date.now() + 12_000 }))
      const wait = screen.getByTestId('discogs-wait')
      expect(wait).toHaveTextContent(/Discogs/)
      expect(wait).toHaveTextContent(/12/)
      act(() => vi.advanceTimersByTime(3000))
      expect(wait).toHaveTextContent(/9/)
      expect(wait).toHaveAccessibleName(/9/)
    })

    it('retries at once when clicked', () => {
      const retrySearch = vi.fn()
      renderPanel(
        browser({ query: 'uno', results, discogsRetryAt: Date.now() + 12_000, retrySearch }),
      )
      fireEvent.click(screen.getByTestId('discogs-wait'))
      expect(retrySearch).toHaveBeenCalledTimes(1)
    })

    // Nothing from the others: the hint to choose an album or a "no matches" would both
    // be wrong while Discogs has not answered yet.
    it('takes the empty list with the countdown when the others found nothing', () => {
      renderPanel(browser({ query: 'uno', discogsRetryAt: Date.now() + 12_000 }))
      expect(
        within(screen.getByTestId('discogs-results')).getByTestId('discogs-wait'),
      ).toBeVisible()
      expect(screen.queryByText(/album/i)).toBeNull()
    })
  })
})

// The sparkle marks were painted in accent or amber with their word only in a hover
// tooltip, so a screen reader met a bare row and a colour-blind user saw two identical
// marks. The words ride along as text: which result is suggested, and on the track,
// whether the match is confident or still needs confirming.
describe('DiscogsPanel suggestion marks', () => {
  const results = [
    { provider: 'discogs', id: 1, title: 'Uno' },
    { provider: 'discogs', id: 2, title: 'Dos' },
  ] as unknown as DiscogsBrowser['results']
  const release = {
    provider: 'discogs' as const,
    id: 1,
    title: 'Uno',
    artists: [],
    tracklist: [
      { position: '1', title: 'Cara A' },
      { position: '2', title: 'Cara B' },
    ],
  }

  function renderMatched(matchTier: 'high' | 'review') {
    render(
      <DiscogsPanel
        browser={browser({
          results,
          openKey: 'discogs:1',
          suggestedKey: 'discogs:1',
          release,
        })}
        matchedTrack={release.tracklist[1]}
        matchTier={matchTier}
        appliedTrack={undefined}
        fileDurationSec={undefined}
        discogsTokenMissing={false}
        isMulti={false}
        selectedTracks={undefined}
        onApplyMatches={undefined}
        selectTrack={vi.fn()}
        searchInputRef={createRef<HTMLInputElement>()}
        formatFilter={[]}
        catalogsEnabled={['discogs']}
        catalogsOffered={['discogs', 'bandcamp', 'deezer', 'beatport', 'musicbrainz', 'itunes']}
        onCatalogs={vi.fn()}
        onFormatFilter={vi.fn()}
        width={315}
        onResizeStart={vi.fn()}
        onFit={vi.fn()}
        onFold={vi.fn()}
      />,
    )
  }

  // The grid under an album already reads as the pairing of several files; a heading
  // repeating it was text the layout says.
  it('opens an album for several files without a heading band over the grid', () => {
    window.api = { recordStat: vi.fn() } as unknown as typeof window.api
    render(
      cloneElement(panel(browser({ results, openKey: 'discogs:1', suggestedKey: null, release })), {
        isMulti: true,
        selectedTracks: [],
        onApplyMatches: vi.fn(),
      }),
    )
    expect(screen.getByTestId('match-apply')).toBeInTheDocument()
    expect(screen.queryByText('Match album')).not.toBeInTheDocument()
  })

  it('names the suggested release in its row', () => {
    renderMatched('high')
    const [first, second] = screen.getAllByTestId('discogs-result')
    expect(first).toHaveAccessibleName(/suggested/i)
    expect(second).not.toHaveAccessibleName(/suggested/i)
  })

  it('tells a confident track match from one to confirm', () => {
    renderMatched('high')
    expect(screen.getByTestId('track-confidence')).toHaveAccessibleName('Suggested')
    cleanup()
    renderMatched('review')
    expect(screen.getByTestId('track-confidence')).toHaveAccessibleName('Match to confirm')
  })

  // Filled like the row open in the editor, the two selections side by side claimed the same
  // weight and neither said which one the form belonged to.
  it('wears a quieter fill than the row open in the editor, which leads', () => {
    renderMatched('review')
    const applied = screen
      .getAllByTestId('discogs-track')
      .find((row) => row.getAttribute('aria-current') === 'true')
    expect(applied).toHaveClass('bg-[var(--color-accent-soft)]')
    expect(listRowClass(true, false)).not.toContain('bg-[var(--color-accent-soft)]')
  })
})

describe('DiscogsPanel track length check', () => {
  const results = [
    { provider: 'bandcamp', id: 1, title: 'LCE' },
  ] as unknown as DiscogsBrowser['results']
  const release = {
    provider: 'bandcamp' as const,
    id: 1,
    title: 'LCE',
    artists: [],
    tracklist: [
      { position: '1', title: '01 Intro', duration: '0:36' },
      { position: '2', title: '02 Untitled Track', duration: '3:57' },
      { position: '3', title: '03 Outro' },
    ],
  }
  const openRelease = browser({ results, openKey: 'bandcamp:1', release })
  const mismatchOf = (title: string) =>
    within(
      screen
        .getAllByTestId('discogs-track')
        .find((row) => row.textContent?.includes(title)) as HTMLElement,
    ).queryByTestId('track-length-mismatch')

  it('warns on a track far longer than the file, so a different edit is not applied unnoticed', () => {
    renderPanel(openRelease, 35)
    expect(mismatchOf('02 Untitled Track')).toHaveAccessibleName(
      'Length differs from your file (0:35)',
    )
  })

  it('stays quiet on a track whose length agrees with the file', () => {
    renderPanel(openRelease, 35)
    expect(mismatchOf('01 Intro')).toBeNull()
  })

  it('claims no mismatch where either length is unknown', () => {
    renderPanel(openRelease, 35)
    expect(mismatchOf('03 Outro')).toBeNull()
    cleanup()
    renderPanel(openRelease)
    expect(screen.queryByTestId('track-length-mismatch')).toBeNull()
  })
})

describe('DiscogsPanel release tracks handoff', () => {
  const results = [
    { provider: 'bandcamp', id: 1, title: 'LCE' },
  ] as unknown as DiscogsBrowser['results']
  const release = {
    provider: 'bandcamp' as const,
    id: 1,
    title: 'LCE',
    artists: [],
    tracklist: [{ position: '1', title: '01 Intro', duration: '0:36' }],
  }

  it('fades the tracks in when they replace the placeholder rows, so the opened release arrives instead of cutting over them', () => {
    const { rerender } = renderPanel(browser({ results, openKey: 'bandcamp:1', loading: true }))
    rerender(panel(browser({ results, openKey: 'bandcamp:1', release })))
    expect(screen.getByTestId('discogs-release-tracks')).toHaveAttribute('data-arriving')
  })

  it('shows a release already read at once, since no placeholder stood in for it', () => {
    renderPanel(browser({ results, openKey: 'bandcamp:1', release }))
    expect(screen.getByTestId('discogs-release-tracks')).not.toHaveAttribute('data-arriving')
  })
})

describe('cursor de teclado', () => {
  const results = [
    { provider: 'discogs', id: 1, title: 'Uno', thumb: '' },
    { provider: 'discogs', id: 2, title: 'Dos', thumb: '' },
  ] as unknown as DiscogsBrowser['results']

  it('marca la columna para que los saltos ⌘←/⌘→ la reconozcan', () => {
    renderPanel(browser({ results }))
    expect(screen.getByTestId('matches-column')).toBeInTheDocument()
  })

  // La garantía de la decisión "foco ≠ despliegue": moverse por los resultados no puede
  // abrir ninguno, porque cada despliegue dispara una query de release a Discogs y el
  // contenido saltaría bajo el cursor mientras navegas. Solo Enter despliega.
  it('mover el foco no despliega ninguna tarjeta', () => {
    const previewRelease = vi.fn()
    renderPanel(browser({ results, previewRelease }))
    const cards = screen.getAllByTestId('discogs-result')
    cards[0].focus()
    fireEvent.keyDown(cards[0], { key: 'ArrowDown' })
    expect(previewRelease).not.toHaveBeenCalled()
    for (const c of cards) expect(c).toHaveAttribute('aria-expanded', 'false')
  })

  it('names each Beatport version by its mix, since they share the title', () => {
    const release = {
      provider: 'discogs' as const,
      id: 1,
      title: 'DESPECHÁ',
      artists: [],
      tracklist: [
        { position: '1', title: 'DESPECHÁ', mixName: 'Clean' },
        { position: '2', title: 'DESPECHÁ', mixName: 'Intro' },
      ],
    }
    renderPanel(browser({ results, openKey: 'discogs:1', release, loading: false }))
    expect(screen.getAllByTestId('discogs-track').map((t) => t.textContent)).toEqual([
      expect.stringContaining('DESPECHÁ (Clean)'),
      expect.stringContaining('DESPECHÁ (Intro)'),
    ])
  })
})

describe('long track titles of an open release', () => {
  afterEach(() => vi.unstubAllGlobals())

  // The A, B1 and B2 sides of one single all read "Pray (…": the mix name at the end is
  // the only part that tells them apart, and the end was the part cut.
  it('cuts the middle of each title so the mix names at the end still tell the tracks apart', () => {
    const fire = stubTextMeasure(154)
    const release = {
      provider: 'discogs' as const,
      id: 1,
      title: 'Pray',
      artists: [],
      tracklist: [
        { position: 'A', title: 'Pray (W.I.P. In The Church Mix)' },
        { position: 'B1', title: 'Pray (W.I.P. In The Dub Club Mix)' },
        { position: 'B2', title: 'Pray (W.I.P. Underground Dub Edit)' },
      ],
    }
    renderPanel(
      browser({
        results: [
          { provider: 'discogs', id: 1, title: 'Pray', thumb: '' },
        ] as unknown as DiscogsBrowser['results'],
        openKey: 'discogs:1',
        release,
        loading: false,
      }),
    )
    fire()
    const shown = screen
      .getAllByTestId('discogs-track')
      .map((row) => within(row).getByTestId('title-fit').textContent)
    expect(shown).toEqual([
      expect.stringMatching(/… Mix\)$/),
      expect.stringMatching(/… Mix\)$/),
      expect.stringMatching(/… Edit\)$/),
    ])
    expect(screen.getAllByTestId('discogs-track')[0]).toHaveTextContent(
      'Pray (W.I.P. In The Church Mix)',
    )
  })

  // In a narrow results column no letter of the title fits beside the mix, and the rows
  // fell back to "Pray (…" again. The release above already says it is Pray.
  it('shows the mix alone when the column has no room for any of the title before it', () => {
    const fire = stubTextMeasure(42)
    const release = {
      provider: 'discogs' as const,
      id: 1,
      title: 'Pray',
      artists: [],
      tracklist: [
        { position: 'A', title: 'Pray (W.I.P. In The Church Mix)' },
        { position: 'B1', title: 'Pray (W.I.P. In The Church Dub)' },
      ],
    }
    renderPanel(
      browser({
        results: [
          { provider: 'discogs', id: 1, title: 'Pray', thumb: '' },
        ] as unknown as DiscogsBrowser['results'],
        openKey: 'discogs:1',
        release,
        loading: false,
      }),
    )
    fire()
    expect(
      screen
        .getAllByTestId('discogs-track')
        .map((row) => within(row).getByTestId('title-fit').textContent),
    ).toEqual(['… Mix)', '… Dub)'])
  })

  // On a compilation the release is named after something else, so the start of a track's
  // title is nowhere else on screen and stays.
  it('keeps the start of a title the release does not share, even in a narrow column', () => {
    const fire = stubTextMeasure(42)
    renderPanel(
      browser({
        results: [
          { provider: 'discogs', id: 1, title: 'Hard House Nation', thumb: '' },
        ] as unknown as DiscogsBrowser['results'],
        openKey: 'discogs:1',
        release: {
          provider: 'discogs' as const,
          id: 1,
          title: 'Hard House Nation',
          artists: [],
          tracklist: [{ position: '1', title: 'Snap (Extended Mix)' }],
        },
        loading: false,
      }),
    )
    fire()
    expect(within(screen.getByTestId('discogs-track')).queryByTestId('title-fit')).toBeNull()
  })
})

describe('pistas de una tarjeta plegada', () => {
  const results = [
    { provider: 'discogs', id: 1, title: 'Uno', thumb: '' },
    { provider: 'discogs', id: 2, title: 'Dos', thumb: '' },
  ] as unknown as DiscogsBrowser['results']

  const release = {
    provider: 'discogs' as const,
    id: 1,
    title: 'Uno',
    artists: [],
    tracklist: [
      { position: '1', title: 'Cara A' },
      { position: '2', title: 'Cara B' },
    ],
  }

  // El colapso es puramente visual (grid-rows-[0fr] + overflow-hidden), y al plegar se
  // sigue renderizando la última tracklist para que la animación de cierre no parpadee.
  // Sin `inert`, esas pistas invisibles siguen siendo paradas de tabulador: el Tab se mete
  // en pistas que el usuario no ve y no puede saber dónde está.
  // Las pistas sangradas bajo la carátula ya dicen de qué disco son y cuántas hay: la
  // franja "Elige la pista para aplicar · 2 pistas" repetía con palabras lo que se ve.
  it('despliega las pistas sin una franja que las anuncie', () => {
    renderPanel(browser({ results, openKey: 'discogs:1', release, loading: false }))
    expect(screen.queryByText('Choose the track to apply')).toBeNull()
    expect(screen.queryByText('2 tracks')).toBeNull()
    expect(screen.getAllByTestId('discogs-track')).toHaveLength(2)
  })

  it('siguen siendo tabulables mientras la tarjeta está desplegada', () => {
    renderPanel(browser({ results, openKey: 'discogs:1', release, loading: false }))
    expect(screen.getAllByTestId('discogs-track')[0].closest('[inert]')).toBeNull()
  })

  it('quedan fuera del tabulador al plegar la tarjeta', () => {
    const { rerender } = renderPanel(
      browser({ results, openKey: 'discogs:1', release, loading: false }),
    )
    rerender(panel(browser({ results, openKey: null, release, loading: false })))

    expect(screen.getAllByTestId('discogs-track')[0].closest('[inert]')).not.toBeNull()
  })

  // jsdom no implementa `inert` (deja enfocar dentro igualmente), así que el tabulador en sí
  // se verifica en Chromium; aquí se cubre lo que sí es lógica nuestra: no dejar el foco
  // huérfano en el body al plegar con el cursor dentro de una pista.
  it('sube el foco a la tarjeta al plegarla con una pista enfocada', () => {
    const { rerender } = renderPanel(
      browser({ results, openKey: 'discogs:1', release, loading: false }),
    )
    screen.getAllByTestId('discogs-track')[0].focus()

    rerender(panel(browser({ results, openKey: null, release, loading: false })))

    expect(screen.getAllByTestId('discogs-result')[0]).toHaveFocus()
  })

  // El rescate del foco debe mirar SOLO su propia tarjeta. Buscando el botón en toda la
  // lista devolvía siempre el primer resultado, así que cada ↓ por los resultados rebotaba
  // al primer álbum y la columna parecía congelada.
  it('devuelve el foco a su propia tarjeta, no a la primera de la lista', () => {
    const dos = { ...release, id: 2, title: 'Dos' }
    const { rerender } = renderPanel(
      browser({ results, openKey: 'discogs:2', release: dos, loading: false }),
    )
    screen.getAllByTestId('discogs-track')[0].focus()

    rerender(panel(browser({ results, openKey: null, release: dos, loading: false })))

    expect(screen.getAllByTestId('discogs-result')[1]).toHaveFocus()
  })

  // Return that closes an IME composition must not also launch the search.
  it('does not search on an Enter that confirms a composition', () => {
    const doSearch = vi.fn()
    renderPanel(browser({ doSearch, query: 'にほん' }))
    const input = screen.getByTestId('discogs-query')
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    expect(doSearch).not.toHaveBeenCalled()
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(doSearch).toHaveBeenCalledTimes(1)
  })

  // El roving de ↑/↓ no puede parar en las pistas de una tarjeta plegada: siguen montadas
  // por la animación, así que ↓ se detenía en una pista invisible y la columna parecía
  // congelada en el primer álbum. Sólo cuentan los elementos fuera de un contenedor `inert`.
  it('no cuenta las pistas plegadas al recorrer los resultados', () => {
    const { rerender } = renderPanel(
      browser({ results, openKey: 'discogs:1', release, loading: false }),
    )
    rerender(panel(browser({ results, openKey: null, release, loading: false })))

    const navegables = [
      ...screen.getByTestId('matches-column').querySelectorAll('[data-testid]'),
    ].filter(
      (el) =>
        ['discogs-result', 'discogs-track'].includes(el.getAttribute('data-testid') ?? '') &&
        !el.closest('[inert]'),
    )
    expect(navegables).toHaveLength(results.length)
  })
})

// The list waits for every catalog (up to a hold) and then shows once; what answers later
// waits behind a button instead of sliding in among the rows being read (12/10).
describe('DiscogsPanel stable results', () => {
  const rows = [
    { provider: 'bandcamp', id: 9, title: 'Javier Fig - Fast Food / Slow Kids' },
    { provider: 'deezer', id: 5, title: 'Javier Fig - Other' },
  ] as unknown as DiscogsBrowser['results']

  // On a NAS the tag read takes seconds and the search waits for it, then for the typing
  // pause: telling the user to choose an album from a list that is about to fill reads as
  // if nothing was found.
  it('shows the skeleton, not the choose-an-album hint, while a search is about to run', () => {
    renderPanel(browser({ query: 'x', searchPending: true }))
    expect(screen.getByTestId('discogs-skeleton')).toBeInTheDocument()
    expect(screen.queryByText('Choose an album from the list to see its tracks.')).toBeNull()
  })

  // The divider above already fills as the catalogs answer, so a written count on top of
  // the skeleton would only say it twice.
  it('waits on skeleton rows alone, leaving the count to the divider', () => {
    renderPanel(browser({ query: 'x', busy: true, searchProgress: { answered: 2, total: 5 } }))
    expect(screen.queryByTestId('discogs-progress')).toBeNull()
    expect(screen.queryByText('2 of 5 sources answered')).toBeNull()
    expect(screen.getByTestId('discogs-skeleton')).toBeInTheDocument()
  })

  // The count sat in small grey text under the box; the divider above the list fills as
  // the catalogs answer, the way the toolbar's line shows an import.
  it('fills the divider under the search box as the catalogs answer', () => {
    renderPanel(browser({ query: 'x', busy: true, searchProgress: { answered: 3, total: 5 } }))
    const bar = within(screen.getByTestId('matches-column')).getByTestId('top-progress')
    expect((bar.firstElementChild as HTMLElement).style.transform).toBe('scaleX(0.6)')
  })

  // Once the list shows, a slow catalog keeps searching behind it: the line keeps counting
  // it instead of turning into an endless slide.
  it('keeps counting a catalog that answers after the list showed', () => {
    renderPanel(
      browser({
        query: 'x',
        busy: true,
        results: rows,
        providerCounts: [
          { provider: 'discogs', count: 1 },
          { provider: 'bandcamp', count: 1 },
          { provider: 'deezer', count: 1 },
          { provider: 'beatport', count: 0 },
        ],
        pendingProviders: ['beatport'],
      }),
    )
    const bar = within(screen.getByTestId('matches-column')).getByTestId('top-progress')
    expect((bar.firstElementChild as HTMLElement).style.transform).toBe('scaleX(0.75)')
  })

  // The divider and the skeleton already say a search is running; a spinner in the box was
  // a third indicator for the same wait, moving in a corner the eye is not on.
  it('keeps the magnifier still while searching, leaving the wait to the divider', () => {
    renderPanel(browser({ query: 'x', busy: true }))
    expect(screen.getByTestId('discogs-query-icon')).toBeInTheDocument()
    expect(screen.queryByTestId('discogs-query-spinner')).toBeNull()
  })

  it('slides the divider while a single catalog or the best match is still working', () => {
    renderPanel(browser({ query: 'x', busy: true }))
    const bar = within(screen.getByTestId('matches-column')).getByTestId('top-progress')
    expect(bar).toHaveAttribute('data-indeterminate', 'true')
  })

  // Opening a release is not a search: the list is there and the tracks show their own
  // placeholder, so the line stays still.
  it('leaves the divider still while a release opens and when idle', () => {
    renderPanel(browser({ query: 'x', busy: true, loading: true }))
    expect(screen.queryByTestId('top-progress')).not.toBeInTheDocument()
    cleanup()
    renderPanel(browser({ query: 'x' }))
    expect(screen.queryByTestId('top-progress')).not.toBeInTheDocument()
  })

  // No placeholder rows below the list: a late catalog's rows no longer land there, so the
  // panel names it instead of promising rows in a spot they will not fill.
  // Only the catalog's name shows, beside a spinner, like the Discogs countdown in the same
  // spot: a sentence under the rows was text the spinner already says.
  it('names the catalog still searching below the rows shown', () => {
    renderPanel(browser({ query: 'x', results: rows, busy: true, pendingProviders: ['discogs'] }))
    const pending = screen.getByTestId('discogs-pending')
    expect(pending).toHaveAccessibleName('Still searching Discogs…')
    expect(pending).toHaveTextContent('')
    expect(within(pending).queryAllByTestId('skeleton-row')).toHaveLength(0)
  })

  it('shows no pending line once every catalog has answered', () => {
    renderPanel(browser({ query: 'x', results: rows }))
    expect(screen.queryByTestId('discogs-pending')).toBeNull()
  })

  // The release the auto-match opens is the one the user came for: it has a fixed place at
  // the top, held open while it is being chosen, so nobody scrolls to find it.
  it('keeps the top slot while a suggestion is being chosen without calling it the best match before its match is confirmed', () => {
    renderPanel(browser({ query: 'x', results: rows, choosingBest: true }))
    const slot = screen.getByTestId('best-match-slot')
    expect(slot).not.toHaveTextContent('Best match')
    expect(within(slot).getAllByTestId('skeleton-row')).toHaveLength(1)
    expect(slot.compareDocumentPosition(screen.getAllByTestId('result-card')[0])).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
  })

  // A probe that finds nothing gives the slot back without touching the order, so the rows
  // were left to jump up its height in one frame, seconds after the list had settled. They
  // slide into the freed slot instead, as they do when the probe's pick reorders them.
  it('slides the rows up into the top slot when the probe gives it back empty', () => {
    const offsetTop = vi
      .spyOn(HTMLElement.prototype, 'offsetTop', 'get')
      .mockImplementation(function (this: HTMLElement) {
        const cards = Array.from(document.querySelectorAll('[data-testid="result-card"]'))
        const slot = document.querySelector('[data-testid="best-match-slot"]') ? 43 : 0
        return slot + cards.indexOf(this) * 50
      })
    const animate = vi.fn()
    HTMLElement.prototype.animate = animate as unknown as HTMLElement['animate']
    try {
      const { rerender } = renderPanel(browser({ query: 'x', results: rows, choosingBest: true }))
      rerender(panel(browser({ query: 'x', results: rows })))

      const first = animate.mock.contexts.indexOf(screen.getAllByTestId('result-card')[0])
      expect(first).toBeGreaterThanOrEqual(0)
      expect(animate.mock.calls[first][0]).toEqual([
        { transform: 'translateY(43px)' },
        { transform: 'none' },
      ])
    } finally {
      offsetTop.mockRestore()
      delete (HTMLElement.prototype as Partial<HTMLElement>).animate
    }
  })

  // A confident pick on top is the best match; the sparkle says so instead of a heading
  // line that pushed the first result below the track list's first row.
  it('names a confident suggestion on top the best match on its sparkle, with no heading line', () => {
    renderPanel(
      browser({ query: 'x', results: rows, suggestedKey: 'bandcamp:9', suggestedConfident: true }),
    )
    const mark = screen.getByTestId('result-suggested')
    expect(mark).toHaveAccessibleName('Best match')
    expect(hoverTooltip(mark)).toBe('Best match')
    expect(screen.queryByTestId('best-match-label')).toBeNull()
  })

  it('calls no unconfirmed suggestion the best match, so an unrelated release is not vouched for', () => {
    renderPanel(browser({ query: 'x', results: rows, suggestedKey: 'bandcamp:9' }))
    expect(screen.getByTestId('result-suggested')).toHaveAccessibleName('Suggested')
  })

  it('calls a suggestion that is not the first row only suggested', () => {
    renderPanel(
      browser({ query: 'x', results: rows, suggestedKey: 'deezer:5', suggestedConfident: true }),
    )
    expect(screen.getByTestId('result-suggested')).toHaveAccessibleName('Suggested')
  })

  // Late answers wait at the foot of the list, where "Still searching" stood: inserted
  // at the top they pushed every row down under the pointer the moment Discogs answered.
  it('offers what answered late behind a button, after the rows', () => {
    const showHeld = vi.fn()
    renderPanel(
      browser({
        query: 'x',
        results: rows,
        suggestedKey: 'bandcamp:9',
        held: { count: 4, providers: ['discogs'] },
        showHeld,
      }),
    )
    const button = screen.getByTestId('discogs-held')
    expect(button).toHaveTextContent(/^Show more$/)
    expect(button).toHaveAccessibleName('4 more from Discogs')
    const cards = screen.getAllByTestId('result-card')
    expect(cards.at(-1)?.compareDocumentPosition(button)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    fireEvent.click(button)
    expect(showHeld).toHaveBeenCalled()
  })

  // The sparkle and the heading are visual; a screen reader hears which release is suggested.
  it('names the suggested release in the status once the search settled', () => {
    renderPanel(browser({ query: 'x', results: rows, suggestedKey: 'bandcamp:9' }))
    expect(screen.getByTestId('discogs-status')).toHaveTextContent(
      '2 results. Suggested: Javier Fig - Fast Food / Slow Kids',
    )
  })
})

describe('DiscogsPanel result thumbnail', () => {
  // A MusicBrainz thumbnail is a Cover Art Archive URL asked on faith: a release without
  // art answers 404 and archive.org sometimes 500s. The browser then paints its broken-image
  // glyph in the row, which reads as an app fault; the empty cover slot is the honest look.
  it('falls back to the empty cover slot when the thumbnail fails to load', () => {
    renderPanel(
      browser({
        results: [
          {
            provider: 'musicbrainz',
            id: 1,
            title: 'Jewel - La Morta!',
            thumb: 'https://coverartarchive.org/release/ad66faf4/front-250',
          },
        ],
      }),
    )
    const thumb = screen.getByTestId('result-thumb')
    expect(screen.queryByTestId('result-thumb-empty')).toBeNull()
    fireEvent.error(thumb)
    expect(screen.queryByTestId('result-thumb')).toBeNull()
    expect(screen.getByTestId('result-thumb-empty')).toBeInTheDocument()
  })
})

describe('DiscogsPanel while the pointer is over the results', () => {
  const a = { provider: 'discogs' as const, id: 1, title: 'Album A' }
  const b = { provider: 'discogs' as const, id: 2, title: 'Album B' }
  const c = { provider: 'discogs' as const, id: 3, title: 'Album C' }
  const keys = (): string[] =>
    screen.getAllByTestId('result-card').map((r) => r.getAttribute('data-key') ?? '')
  const releaseC = {
    provider: 'discogs' as const,
    id: 3,
    title: 'Album C',
    artists: [],
    tracklist: [{ position: '1', title: 'One' }],
  }

  // The best-match pick lands seconds after the list shows. Pinning it to the top and
  // unfolding its tracklist moved every row under a user about to click one, and the
  // click opened a different album. Nothing moves until the pointer leaves the list.
  it('holds the order and the auto-open until the pointer leaves', () => {
    const { rerender } = renderPanel(
      browser({ query: 'x', results: [a, b, c], choosingBest: true }),
    )
    fireEvent.pointerEnter(screen.getByTestId('discogs-results'))
    rerender(
      panel(
        browser({
          query: 'x',
          results: [c, a, b],
          suggestedKey: 'discogs:3',
          openKey: 'discogs:3',
          release: releaseC,
        }),
      ),
    )
    expect(keys()).toEqual(['discogs:1', 'discogs:2', 'discogs:3'])
    expect(screen.getByTestId('best-match-slot')).toBeInTheDocument()
    expect(screen.queryByTestId('discogs-track')).toBeNull()
    fireEvent.pointerLeave(screen.getByTestId('discogs-results'))
    expect(keys()).toEqual(['discogs:3', 'discogs:1', 'discogs:2'])
    expect(screen.getAllByTestId('discogs-track')).toHaveLength(1)
  })

  // Holding the whole view carried the old search's open disc and "Suggested" tag into the
  // new search, leaving that disc unfolded on a skeleton for good.
  it('does not carry the previous search open disc into a new search', () => {
    const { rerender } = renderPanel(
      browser({
        query: 'x',
        results: [a, b],
        suggestedKey: 'discogs:1',
        openKey: 'discogs:1',
        release: { ...releaseC, id: 1, title: 'Album A' },
      }),
    )
    fireEvent.pointerEnter(screen.getByTestId('discogs-results'))
    rerender(panel(browser({ query: 'x', run: 'r2', results: [a, b] })))
    expect(screen.getAllByTestId('discogs-result')[0]).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByTestId('result-suggested')).toBeNull()
  })

  // The user's own click is never held: it opens the row under the pointer at once.
  it('opens a row the user clicks right away', () => {
    const previewRelease = vi.fn()
    const { rerender } = renderPanel(browser({ query: 'x', results: [a, b, c], previewRelease }))
    fireEvent.pointerEnter(screen.getByTestId('discogs-results'))
    fireEvent.click(screen.getAllByTestId('discogs-result')[2])
    expect(previewRelease).toHaveBeenCalled()
    rerender(
      panel(
        browser({
          query: 'x',
          results: [a, b, c],
          previewRelease,
          openKey: 'discogs:3',
          release: releaseC,
        }),
      ),
    )
    expect(screen.getAllByTestId('discogs-track')).toHaveLength(1)
  })
})

describe('DiscogsPanel compilation tracklist', () => {
  // On a compilation every track has its own artist, and the version that tells two
  // tracks apart ("Extended Mix") sits at the end of a title the column cuts. Without
  // both, matching the right track to the file was guesswork.
  it('shows each track artist that differs from the album and the full title on hover', () => {
    const release = {
      provider: 'discogs' as const,
      id: 1,
      title: 'Hard House Nation',
      artists: [{ name: 'Various' }],
      tracklist: [
        { position: '1', title: 'Snap (Extended Mix)', artists: [{ name: 'DJ Lara' }] },
        { position: '2', title: 'Other', artists: [{ name: 'Various' }] },
      ],
    }
    renderPanel(
      browser({
        query: 'x',
        results: [{ provider: 'discogs', id: 1, title: 'Hard House Nation' }],
        openKey: 'discogs:1',
        release,
      }),
    )
    const [first, second] = screen.getAllByTestId('discogs-track')
    expect(first).toHaveTextContent('DJ Lara')
    expect(hoverTooltip(within(first).getByTestId('discogs-track-title'))).toBe(
      'DJ Lara - Snap (Extended Mix)',
    )
    expect(second).not.toHaveTextContent('Various')
  })
})

describe('DiscogsPanel last applied album', () => {
  const hardHouse = { provider: 'discogs' as const, id: 1, title: 'Hard House Nation' }
  const release = {
    provider: 'discogs' as const,
    id: 1,
    title: 'Hard House Nation',
    artists: [{ name: 'Various' }],
    tracklist: [{ position: '1', title: 'Snap', artists: [{ name: 'Various' }] }],
  }

  function applyFromHardHouse(): void {
    renderPanel(browser({ query: 'x', results: [hardHouse], openKey: 'discogs:1', release }))
    fireEvent.click(screen.getByTestId('discogs-track'))
    cleanup()
  }

  function shownKeys(): string[] {
    return screen.getAllByTestId('result-card').map((c) => c.dataset.key ?? '')
  }

  // Tagging an album means the same release track after track, and the next track's search
  // rarely put it first: finding it again was a scroll through near-identical pressings.
  it('lifts the album applied on the last track to the top when the next search finds it too', () => {
    applyFromHardHouse()
    const b = browser({
      query: 'y',
      results: [{ provider: 'discogs', id: 2, title: 'Other' }, hardHouse],
    })
    renderPanel(b)
    expect(shownKeys()).toEqual(['discogs:1', 'discogs:2'])
    expect(screen.getByTestId('last-applied-label')).toBeInTheDocument()
    expect(b.previewRelease).not.toHaveBeenCalled()
    fireEvent.click(screen.getAllByTestId('discogs-result')[0])
    expect(b.previewRelease).toHaveBeenCalledWith(hardHouse)
  })

  it('lifts it even when it is the only result', () => {
    applyFromHardHouse()
    renderPanel(browser({ query: 'y', results: [hardHouse] }))
    expect(shownKeys()).toEqual(['discogs:1'])
    expect(screen.getByTestId('last-applied-label')).toBeInTheDocument()
  })

  // Moving on to another record, the old album sat above the real matches and read as the
  // answer for a track it had nothing to do with.
  it('leaves the last album out when the search for this track does not find it', () => {
    applyFromHardHouse()
    renderPanel(
      browser({
        query: 'y',
        results: [
          { provider: 'discogs', id: 2, title: 'Other' },
          { provider: 'discogs', id: 3, title: 'Another' },
        ],
      }),
    )
    expect(shownKeys()).toEqual(['discogs:2', 'discogs:3'])
    expect(screen.queryByTestId('last-applied-label')).not.toBeInTheDocument()
  })

  // The source filter row lands above the list with the first results; a pinned card drawn
  // before them slid down under the pointer the moment they arrived.
  it('waits for the results to show the pinned album with them', () => {
    applyFromHardHouse()
    renderPanel(browser({ query: 'y', results: [], busy: true }))
    expect(screen.queryByTestId('last-applied-label')).not.toBeInTheDocument()
    expect(screen.getByTestId('discogs-skeleton')).toBeInTheDocument()
  })

  it('pins nothing before an album was applied', () => {
    renderPanel(browser({ query: 'y', results: [{ provider: 'discogs', id: 2, title: 'Other' }] }))
    expect(screen.queryByTestId('last-applied-label')).not.toBeInTheDocument()
  })
})

describe('DiscogsPanel catalog menu', () => {
  type Id = DiscogsBrowser['providerCounts'][number]['provider']

  function renderMenu(on: Id[] = ['discogs', 'beatport'], over: Partial<DiscogsBrowser> = {}) {
    const onCatalogs = vi.fn()
    render(
      cloneElement(
        panel(
          browser({
            query: 'x',
            results: [
              { provider: 'discogs', id: 1, title: 'Album' },
              { provider: 'beatport', id: 2, title: 'Other' },
            ],
            providerCounts: on.map((provider) => ({ provider, count: 1 })),
            ...over,
          }),
        ),
        { catalogsEnabled: on, onCatalogs },
      ),
    )
    fireEvent.click(screen.getByTestId('discogs-catalogs'))
    return onCatalogs
  }

  // Which catalogs to ask changes from one search to the next; going to Settings for it
  // every time was the slow part. Every catalog is listed, so one turned off in Settings can
  // be turned on from here too.
  it('lists every catalog with a mark on each one it searches', () => {
    renderMenu()
    expect(screen.getByTestId('view-menu-discogs')).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByTestId('view-menu-bandcamp')).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByTestId('view-menu-itunes')).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByTestId('view-menu-all')).toHaveAttribute('aria-checked', 'false')
  })

  // The menu replaced the source filter row, so it carries the counts that row showed.
  it('counts what each catalog it searches brought back', () => {
    renderMenu()
    expect(screen.getByTestId('view-menu-discogs-count')).toHaveTextContent('1')
    expect(screen.getByTestId('view-menu-all-count')).toHaveTextContent('2')
    expect(screen.queryByTestId('view-menu-bandcamp-count')).not.toBeInTheDocument()
    expect(screen.queryByTestId('provider-filter')).not.toBeInTheDocument()
  })

  // The menu writes the same setting Settings shows, so the two never disagree. Several
  // catalogs are usually changed in one go; a menu that closed on every click would have to
  // be opened once per catalog.
  it('turns a catalog on in the setting Settings shows and stays open', () => {
    const onCatalogs = renderMenu()
    fireEvent.click(screen.getByTestId('view-menu-bandcamp'))
    expect(onCatalogs).toHaveBeenCalledWith(['discogs', 'beatport', 'bandcamp'])
    expect(screen.getByTestId('view-menu')).toBeInTheDocument()
  })

  it('turns a catalog off', () => {
    const onCatalogs = renderMenu()
    fireEvent.click(screen.getByTestId('view-menu-beatport'))
    expect(onCatalogs).toHaveBeenCalledWith(['discogs'])
  })

  // A search with no catalog to ask could only ever come back empty.
  it('never turns off the last catalog', () => {
    const onCatalogs = renderMenu(['discogs'])
    fireEvent.click(screen.getByTestId('view-menu-discogs'))
    expect(onCatalogs).not.toHaveBeenCalled()
  })

  it('keeps only the catalog picked with Option', () => {
    const onCatalogs = renderMenu()
    fireEvent.click(screen.getByTestId('view-menu-deezer'), { altKey: true })
    expect(onCatalogs).toHaveBeenCalledWith(['deezer'])
  })

  it('turns every catalog on from All', () => {
    const onCatalogs = renderMenu()
    fireEvent.click(screen.getByTestId('view-menu-all'))
    expect(onCatalogs).toHaveBeenCalledWith([
      'discogs',
      'bandcamp',
      'deezer',
      'beatport',
      'musicbrainz',
      'itunes',
    ])
  })

  it('names the catalogs it searches on hover and when read out', () => {
    renderMenu()
    expect(hoverTooltip(screen.getByTestId('discogs-catalogs'))).toBe('Discogs, Beatport')
    expect(screen.getByTestId('discogs-catalogs')).toHaveAccessibleName('Discogs, Beatport')
  })

  // A 0 before anything was asked reads as "nothing found" in a catalog that was never asked.
  it('counts nothing before a search has answered', () => {
    renderMenu(undefined, { results: [] })
    expect(screen.queryByTestId('view-menu-all-count')).not.toBeInTheDocument()
    expect(screen.queryByTestId('view-menu-discogs-count')).not.toBeInTheDocument()
  })

  it('counts nothing for a catalog still searching', () => {
    renderMenu(undefined, { pendingProviders: ['beatport'] })
    expect(screen.getByTestId('view-menu-discogs-count')).toHaveTextContent('1')
    expect(screen.queryByTestId('view-menu-beatport-count')).not.toBeInTheDocument()
  })

  // The choice outlives the track and the launch. Saying only "no matches" let the user
  // conclude the album was in no catalog at all.
  it('names the catalogs it searched when a narrowed search finds nothing', () => {
    renderMenu(undefined, { results: [], noResults: true })
    expect(screen.getByTestId('discogs-no-results')).toHaveTextContent(
      'Nothing in Discogs, Beatport for this search.',
    )
  })

  // «Nothing in Beatport» over «No answer from Beatport» says both things of one catalog.
  it('leaves out of the empty sentence a catalog that did not answer', () => {
    renderMenu(undefined, { results: [], noResults: true, failedSources: ['beatport'] })
    expect(screen.getByTestId('discogs-no-results')).toHaveTextContent(
      'Nothing in Discogs for this search.',
    )
    expect(screen.getByTestId('discogs-failed-sources')).toHaveTextContent('Beatport')
  })

  // Without a Beatport account every search would list Beatport as failed.
  it('lists only the catalogs it is given, and All turns those on', () => {
    const onCatalogs = vi.fn()
    render(
      cloneElement(panel(browser({ query: 'x' })), {
        catalogsEnabled: ['discogs'],
        catalogsOffered: ['discogs', 'bandcamp'],
        onCatalogs,
      }),
    )
    fireEvent.click(screen.getByTestId('discogs-catalogs'))
    expect(screen.queryByTestId('view-menu-beatport')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('view-menu-all'))
    expect(onCatalogs).toHaveBeenCalledWith(['discogs', 'bandcamp'])
  })

  // With one catalog on, the menu is still the way to turn the others on.
  it('is offered with a single catalog on', () => {
    renderPanel(browser({ query: 'x' }))
    expect(screen.getByTestId('discogs-catalogs')).toBeInTheDocument()
  })
})

describe('DiscogsPanel format menu', () => {
  function renderFormats(formatFilter: string[], catalogsEnabled = ['discogs', 'bandcamp']) {
    const onFormatFilter = vi.fn()
    render(
      cloneElement(panel(browser({ query: 'x' })), {
        formatFilter,
        catalogsEnabled,
        onFormatFilter,
      }),
    )
    return onFormatFilter
  }

  // Which formats to see changes from one search to the next, like the catalogs; going to
  // Settings for it every time was the slow part. The menu writes the same setting, so
  // Settings shows what was picked here.
  it('opens a menu with a mark on each format it shows', () => {
    renderFormats(['Vinyl'])
    fireEvent.click(screen.getByTestId('discogs-format-filter'))
    expect(screen.getByTestId('view-menu-Vinyl')).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByTestId('view-menu-CD')).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByTestId('view-menu-all')).toHaveAttribute('aria-checked', 'false')
  })

  it('adds a format to the ones it shows and stays open for the next', () => {
    const onFormatFilter = renderFormats(['Vinyl'])
    fireEvent.click(screen.getByTestId('discogs-format-filter'))
    fireEvent.click(screen.getByTestId('view-menu-CD'))
    expect(onFormatFilter).toHaveBeenCalledWith(['Vinyl', 'CD'])
    expect(screen.getByTestId('view-menu')).toBeInTheDocument()
  })

  // Unlike the catalogs, no format is not an empty search: it is the filter off, every
  // format shown, the same as All.
  it('shows every format again when the last one is unticked', () => {
    const onFormatFilter = renderFormats(['Vinyl'])
    fireEvent.click(screen.getByTestId('discogs-format-filter'))
    fireEvent.click(screen.getByTestId('view-menu-Vinyl'))
    expect(onFormatFilter).toHaveBeenCalledWith([])
  })

  it('shows every format again from All', () => {
    const onFormatFilter = renderFormats(['Vinyl', 'CD'])
    fireEvent.click(screen.getByTestId('discogs-format-filter'))
    fireEvent.click(screen.getByTestId('view-menu-all'))
    expect(onFormatFilter).toHaveBeenCalledWith([])
  })

  it('keeps only the format picked with Option, as the catalogs menu does', () => {
    const onFormatFilter = renderFormats(['Vinyl'])
    fireEvent.click(screen.getByTestId('discogs-format-filter'))
    fireEvent.click(screen.getByTestId('view-menu-File'), { altKey: true })
    expect(onFormatFilter).toHaveBeenCalledWith(['File'])
  })

  // With no filter set the control used to be gone, so the only way to start one was Settings.
  it('is offered with no filter set, marked as narrowed only once one is', () => {
    renderFormats([])
    expect(screen.getByTestId('discogs-format-filter')).toBeInTheDocument()
    expect(screen.queryByTestId('discogs-format-filter-dot')).not.toBeInTheDocument()
    cleanup()
    renderFormats(['Vinyl'])
    expect(screen.getByTestId('discogs-format-filter-dot')).toBeInTheDocument()
  })

  // Only Discogs and MusicBrainz know a release's format; with neither on, the filter does
  // nothing, and a control that does nothing reads as broken.
  it('stays visible but disabled, saying why, when no catalog on knows formats', () => {
    const onFormatFilter = renderFormats([], ['bandcamp', 'beatport'])
    const button = screen.getByTestId('discogs-format-filter')
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button).toHaveAccessibleName('Turn on Discogs or MusicBrainz to filter by format')
    fireEvent.click(button)
    expect(screen.queryByTestId('view-menu-all')).not.toBeInTheDocument()
    expect(onFormatFilter).not.toHaveBeenCalled()
  })

  // A screen reader announced the disabled button as opening a menu, collapsed, that never opens.
  it('promises no menu while disabled', () => {
    renderFormats([], ['bandcamp', 'beatport'])
    const button = screen.getByTestId('discogs-format-filter')
    expect(button).not.toHaveAttribute('aria-haspopup')
    expect(button).not.toHaveAttribute('aria-expanded')
  })

  it('is not marked disabled when a catalog on knows formats', () => {
    renderFormats([])
    const button = screen.getByTestId('discogs-format-filter')
    expect(button).not.toHaveAttribute('aria-disabled')
    expect(button).toHaveAttribute('aria-haspopup', 'menu')
    expect(button).toHaveAttribute('aria-expanded', 'false')
  })
})

describe('DiscogsPanel toolbar', () => {
  function renderToolbar() {
    render(
      cloneElement(panel(browser({ query: 'x' })), {
        formatFilter: ['vinyl'],
        catalogsEnabled: ['discogs', 'bandcamp'],
      }),
    )
  }

  // The column sits beside the track list and reads as one toolbar with it: the query gets
  // the whole first row, as the track search does, and the controls go on the row below.
  // Squeezed beside them, the query lost most of its width in a narrow column.
  it('gives the query the whole row and puts the controls on the row below', () => {
    renderToolbar()
    const toolbar = screen.getByTestId('results-fold').parentElement as HTMLElement
    expect(within(toolbar).getByTestId('discogs-catalogs')).toBeInTheDocument()
    expect(within(toolbar).getByTestId('discogs-format-filter')).toBeInTheDocument()
    expect(within(toolbar).queryByTestId('discogs-query')).not.toBeInTheDocument()
  })

  // The track list beside it has no divider under its header, only a fade once the list
  // scrolls under it; a line on one column and not the other split the toolbar in two.
  it('fades its edge only once the results scroll under it, like the track list', () => {
    renderToolbar()
    const header = screen.getByTestId('matches-header')
    expect(header).toHaveAttribute('data-scrolled', 'false')
    const results = screen.getByTestId('discogs-results')
    results.scrollTop = 40
    fireEvent.scroll(results)
    expect(header).toHaveAttribute('data-scrolled', 'true')
  })
})

describe('DiscogsPanel once a match is applied', () => {
  const results = [
    { provider: 'discogs', id: 1, title: 'Uno' },
    { provider: 'discogs', id: 2, title: 'Dos' },
    { provider: 'discogs', id: 3, title: 'Tres' },
    { provider: 'discogs', id: 4, title: 'Cuatro' },
  ] as unknown as DiscogsBrowser['results']
  const dos = {
    provider: 'discogs' as const,
    id: 2,
    title: 'Dos',
    artists: [],
    tracklist: [{ position: '1', title: 'Cara A' }],
  }

  function renderApplied(applied: boolean, found = results, state: Partial<DiscogsBrowser> = {}) {
    return render(appliedPanel(applied, found, state))
  }

  function appliedPanel(applied: boolean, found = results, state: Partial<DiscogsBrowser> = {}) {
    return (
      <DiscogsPanel
        browser={browser({ results: found, openKey: 'discogs:2', release: dos, ...state })}
        matchedTrack={undefined}
        matchTier={undefined}
        appliedTrack={applied ? dos.tracklist[0] : undefined}
        fileDurationSec={undefined}
        discogsTokenMissing={false}
        isMulti={false}
        selectedTracks={undefined}
        onApplyMatches={undefined}
        selectTrack={vi.fn()}
        searchInputRef={createRef<HTMLInputElement>()}
        formatFilter={[]}
        catalogsEnabled={['discogs']}
        catalogsOffered={['discogs', 'bandcamp', 'deezer', 'beatport', 'musicbrainz', 'itunes']}
        onCatalogs={vi.fn()}
        onFormatFilter={vi.fn()}
        width={315}
        onResizeStart={vi.fn()}
        onFit={vi.fn()}
        onFold={vi.fn()}
      />
    )
  }

  // The match was already applied, so 23 other releases competing with it for the eye made
  // the DJ choose again what the app had chosen: the applied release stays, the rest wait
  // behind one counted button instead of being thrown away.
  it('keeps the applied release and folds the other results behind a counted button', () => {
    renderApplied(true)
    const cards = screen.getAllByTestId('result-card')
    expect(cards).toHaveLength(1)
    expect(cards[0]).toHaveTextContent('Dos')
    const rest = screen.getByTestId('discogs-show-rest')
    expect(rest).toHaveTextContent(/^Show more$/)
    expect(rest).toHaveAccessibleName('Show 3 more results')
  })

  // A search that found only the applied release has nothing waiting behind it: a button
  // promising "0 more results" opens onto nothing.
  it('offers no button when the applied release was the only result', () => {
    renderApplied(true, [results[1]])
    expect(screen.getAllByTestId('result-card')).toHaveLength(1)
    expect(screen.queryByTestId('discogs-show-rest')).toBeNull()
  })

  // A slow catalog answering after the rest folded put a second identical pill under the
  // first: one pill lets in both, and its name counts both.
  it('lets the late answers in with the folded rest behind one pill', () => {
    const showHeld = vi.fn()
    renderApplied(true, results, { held: { count: 2, providers: ['bandcamp'] }, showHeld })
    expect(screen.queryByTestId('discogs-held')).toBeNull()
    const rest = screen.getByTestId('discogs-show-rest')
    expect(rest).toHaveAccessibleName('Show 5 more results')
    fireEvent.click(rest)
    expect(showHeld).toHaveBeenCalled()
    expect(screen.getAllByTestId('result-card')).toHaveLength(4)
  })

  it('keeps a late answer behind its own pill once the rest is shown', () => {
    const { rerender } = renderApplied(true)
    fireEvent.click(screen.getByTestId('discogs-show-rest'))
    rerender(appliedPanel(true, results, { held: { count: 2, providers: ['bandcamp'] } }))
    expect(screen.queryByTestId('discogs-show-rest')).toBeNull()
    expect(screen.getByTestId('discogs-held')).toHaveAccessibleName('2 more from Bandcamp')
  })

  it('shows every result once the button is pressed', () => {
    renderApplied(true)
    fireEvent.click(screen.getByTestId('discogs-show-rest'))
    expect(screen.getAllByTestId('result-card')).toHaveLength(4)
    expect(screen.queryByTestId('discogs-show-rest')).toBeNull()
  })

  // The other results leaving pulled the applied card up in one frame while its tracklist
  // was still unfolding: a jump, then a grow. It slides up from where it was instead, so the
  // fold reads as the same gesture as the tracklist opening.
  it('slides the applied card up from where it sat when the other results fold away', () => {
    const offsetTop = vi
      .spyOn(HTMLElement.prototype, 'offsetTop', 'get')
      .mockImplementation(function (this: HTMLElement) {
        const cards = Array.from(document.querySelectorAll('[data-testid="result-card"]'))
        return cards.indexOf(this) * 50
      })
    const animate = vi.fn()
    HTMLElement.prototype.animate = animate as unknown as HTMLElement['animate']
    try {
      const { rerender } = renderApplied(false)
      rerender(appliedPanel(true))

      const slid = animate.mock.contexts.indexOf(screen.getByTestId('result-card'))
      expect(slid).toBeGreaterThanOrEqual(0)
      expect(animate.mock.calls[slid][0]).toEqual([
        { transform: 'translateY(50px)' },
        { transform: 'none' },
      ])
    } finally {
      offsetTop.mockRestore()
      delete (HTMLElement.prototype as Partial<HTMLElement>).animate
    }
  })

  // Nothing is applied yet: the DJ still has to pick, so folding would hide the choice.
  it('lists every result while nothing has been applied', () => {
    renderApplied(false)
    expect(screen.getAllByTestId('result-card')).toHaveLength(4)
    expect(screen.queryByTestId('discogs-show-rest')).toBeNull()
  })
})

// Enter on a result unfolds its tracks from the keyboard, and a keystroke expects its answer
// on the next frame: the tracks land without the grow. The click keeps it.
describe('unfolding a result', () => {
  const results = [
    { provider: 'discogs', id: 1, title: 'Uno', thumb: '' },
  ] as unknown as DiscogsBrowser['results']

  it('unfolds without the grow when a key opened it', () => {
    const { rerender } = renderPanel(browser({ results }))
    fireEvent.keyDown(window, { key: 'Enter' })
    rerender(panel(browser({ results, openKey: 'discogs:1' })))
    expect(screen.getByTestId('discogs-tracks-collapse')).toHaveAttribute('data-bare', 'true')
  })

  it('keeps the grow when a click opened it', () => {
    fireEvent.keyDown(window, { key: 'Enter' })
    const { rerender } = renderPanel(browser({ results }))
    fireEvent.pointerDown(window)
    rerender(panel(browser({ results, openKey: 'discogs:1' })))
    expect(screen.getByTestId('discogs-tracks-collapse')).toHaveAttribute('data-bare', 'false')
  })
})

// What a key does answers on the next frame: the chevron turns, the rest of the list folds
// and the rows it reveals land with no slide, no FLIP and no entrance. A new search keeps its
// staggered arrival, which is not an answer to a key.
describe('DiscogsPanel keyboard answers without motion', () => {
  const results = [
    { provider: 'discogs', id: 1, title: 'Uno', thumb: '' },
    { provider: 'discogs', id: 2, title: 'Dos', thumb: '' },
    { provider: 'discogs', id: 3, title: 'Tres', thumb: '' },
  ] as unknown as DiscogsBrowser['results']
  const dos = {
    provider: 'discogs' as const,
    id: 2,
    title: 'Dos',
    artists: [],
    tracklist: [{ position: '1', title: 'Cara A' }],
  }
  const applied = (state: Partial<DiscogsBrowser>): React.JSX.Element =>
    cloneElement(panel(browser({ results, openKey: 'discogs:2', release: dos, ...state })), {
      appliedTrack: dos.tracklist[0],
    })
  const renderFolded = () => {
    const view = render(panel(browser({ results: [] })))
    view.rerender(applied({}))
    return view
  }

  it('turns the chevron without a transition when a key opened the release', () => {
    const { rerender } = renderPanel(browser({ results }))
    fireEvent.keyDown(window, { key: 'Enter' })
    rerender(panel(browser({ results, openKey: 'discogs:1' })))
    expect(screen.getAllByTestId('discogs-chevron')[0]).toHaveAttribute('data-bare', 'true')
  })

  it('keeps the chevron transition when a click opened the release', () => {
    fireEvent.keyDown(window, { key: 'Enter' })
    const { rerender } = renderPanel(browser({ results }))
    fireEvent.pointerDown(window)
    rerender(panel(browser({ results, openKey: 'discogs:1' })))
    expect(screen.getAllByTestId('discogs-chevron')[0]).toHaveAttribute('data-bare', 'false')
  })

  it('lands the rows Enter reveals without the entrance', () => {
    renderFolded()
    fireEvent.keyDown(window, { key: 'Enter' })
    fireEvent.click(screen.getByTestId('discogs-show-rest'))
    const rows = screen.getAllByTestId('discogs-result')
    expect(rows).toHaveLength(3)
    for (const row of rows) expect(row).toHaveAttribute('data-entering', 'false')
  })

  // The flag that a key revealed them clears as soon as the list has changed; the rows must
  // still count as on screen at the next render, or the entrance plays on them late.
  it('keeps the rows Enter revealed still on the next render', () => {
    const { rerender } = renderFolded()
    fireEvent.keyDown(window, { key: 'Enter' })
    fireEvent.click(screen.getByTestId('discogs-show-rest'))
    rerender(applied({}))
    for (const row of screen.getAllByTestId('discogs-result'))
      expect(row).toHaveAttribute('data-entering', 'false')
  })

  it('keeps the entrance of the rows a click reveals', () => {
    fireEvent.keyDown(window, { key: 'Enter' })
    renderFolded()
    fireEvent.pointerDown(window)
    fireEvent.click(screen.getByTestId('discogs-show-rest'))
    expect(screen.getAllByTestId('discogs-result')[0]).toHaveAttribute('data-entering', 'true')
  })

  it('lands the held rows Enter brings in without the entrance', () => {
    const { rerender } = renderPanel(
      browser({
        query: 'x',
        results: [results[0], results[2]],
        held: { count: 1, providers: ['discogs'] },
      }),
    )
    fireEvent.keyDown(window, { key: 'Enter' })
    fireEvent.click(screen.getByTestId('discogs-held'))
    rerender(panel(browser({ query: 'x', results })))
    for (const row of screen.getAllByTestId('discogs-result')) {
      expect(row).toHaveAttribute('data-entering', 'false')
    }
  })

  it('still ramps in a new search after Enter revealed rows', () => {
    const { rerender } = renderFolded()
    fireEvent.keyDown(window, { key: 'Enter' })
    fireEvent.click(screen.getByTestId('discogs-show-rest'))
    const later = [
      { provider: 'discogs', id: 7, title: 'Siete', thumb: '' },
    ] as unknown as DiscogsBrowser['results']
    rerender(panel(browser({ results: later, run: 'next' })))
    expect(screen.getByTestId('discogs-result')).toHaveAttribute('data-entering', 'true')
  })

  it('skips the slide of the cards when a key folded the rest away', () => {
    const offsetTop = vi
      .spyOn(HTMLElement.prototype, 'offsetTop', 'get')
      .mockImplementation(function (this: HTMLElement) {
        const cards = Array.from(document.querySelectorAll('[data-testid="result-card"]'))
        return cards.indexOf(this) * 50
      })
    const animate = vi.fn()
    HTMLElement.prototype.animate = animate as unknown as HTMLElement['animate']
    try {
      fireEvent.keyDown(window, { key: 'Enter' })
      const { rerender } = render(
        cloneElement(panel(browser({ results, openKey: 'discogs:2' })), {
          appliedTrack: undefined,
        }),
      )
      rerender(applied({}))
      expect(animate).not.toHaveBeenCalled()
    } finally {
      offsetTop.mockRestore()
      delete (HTMLElement.prototype as Partial<HTMLElement>).animate
    }
  })

  function spyCards() {
    const offsetTop = vi
      .spyOn(HTMLElement.prototype, 'offsetTop', 'get')
      .mockImplementation(function (this: HTMLElement) {
        const cards = Array.from(document.querySelectorAll('[data-testid="result-card"]'))
        return cards.indexOf(this) * 50
      })
    const animate = vi.fn()
    HTMLElement.prototype.animate = animate as unknown as HTMLElement['animate']
    return {
      animate,
      restore: () => {
        offsetTop.mockRestore()
        delete (HTMLElement.prototype as Partial<HTMLElement>).animate
      },
    }
  }

  it('skips the slide of the cards when a key let the held rows in', () => {
    const { animate, restore } = spyCards()
    try {
      const { rerender } = renderPanel(
        browser({
          query: 'x',
          results: [results[0], results[2]],
          held: { count: 1, providers: ['discogs'] },
        }),
      )
      fireEvent.keyDown(window, { key: 'Enter' })
      fireEvent.click(screen.getByTestId('discogs-held'))
      rerender(panel(browser({ query: 'x', results })))
      expect(animate).not.toHaveBeenCalled()
    } finally {
      restore()
    }
  })

  // The best match settles seconds after the DJ walked the rows with ↓: the reorder answers
  // the search, not the key, so the cards slide.
  it('slides the cards when the best match settles on its own after a key', () => {
    const { animate, restore } = spyCards()
    try {
      const { rerender } = renderPanel(browser({ query: 'x', results, choosingBest: true }))
      fireEvent.keyDown(window, { key: 'ArrowDown' })
      rerender(
        panel(
          browser({
            query: 'x',
            results: [results[2], results[0], results[1]],
            choosingBest: false,
          }),
        ),
      )
      expect(animate).toHaveBeenCalled()
    } finally {
      restore()
    }
  })
})

// Ctrl+↑/↓ steps to the next track while editing, from anywhere in the editor. The column's
// own arrows swallowed it, so with focus in the results the shortcut did nothing.
describe('DiscogsPanel keys the app owns', () => {
  const results = [
    { provider: 'discogs', id: 1, title: 'Uno', thumb: '' },
    { provider: 'discogs', id: 2, title: 'Dos', thumb: '' },
  ] as unknown as DiscogsBrowser['results']

  it('lets Ctrl+↓ in the search box through to the track step', () => {
    renderPanel(browser({ query: 'uno', results }))
    const box = screen.getByTestId('discogs-query')
    box.focus()
    expect(fireEvent.keyDown(box, { key: 'ArrowDown', ctrlKey: true })).toBe(true)
    expect(box).toHaveFocus()
  })

  it('lets Ctrl+↓ on a result through to the track step', () => {
    renderPanel(browser({ query: 'uno', results }))
    const [first] = screen.getAllByTestId('discogs-result')
    first.focus()
    expect(fireEvent.keyDown(first, { key: 'ArrowDown', ctrlKey: true })).toBe(true)
    expect(first).toHaveFocus()
  })

  // ↓ in an input method's candidate list picks a candidate, not a result.
  it('keeps the ↓ of a composition in the search box', () => {
    renderPanel(browser({ query: 'uno', results }))
    const box = screen.getByTestId('discogs-query')
    box.focus()
    expect(fireEvent.keyDown(box, { key: 'ArrowDown', isComposing: true })).toBe(true)
    expect(box).toHaveFocus()
  })

  it('keeps ⇧↓ in the search box for the text', () => {
    renderPanel(browser({ query: 'uno', results }))
    const box = screen.getByTestId('discogs-query')
    box.focus()
    expect(fireEvent.keyDown(box, { key: 'ArrowDown', shiftKey: true })).toBe(true)
    expect(box).toHaveFocus()
  })
})

// Escape works as in the track list's box: the first press empties a search and stays in the
// field to type the next one, the second leaves it.
describe('DiscogsPanel Escape in the search box', () => {
  it('empties the box and keeps focus there, without reaching the app', () => {
    const setQuery = vi.fn()
    const onWindowKey = vi.fn()
    window.addEventListener('keydown', onWindowKey)
    try {
      renderPanel(browser({ query: 'uno', setQuery }))
      const box = screen.getByTestId('discogs-query')
      box.focus()
      fireEvent.keyDown(box, { key: 'Escape' })
      expect(setQuery).toHaveBeenCalledWith('')
      expect(box).toHaveFocus()
      expect(onWindowKey).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener('keydown', onWindowKey)
    }
  })

  // Escape during a composition cancels the candidate; the search and the focus stay.
  it.each(['uno', ''])(
    'leaves the Escape that cancels a composition in the box (query %j)',
    (query) => {
      const setQuery = vi.fn()
      renderPanel(browser({ query, setQuery }))
      const box = screen.getByTestId('discogs-query')
      box.focus()
      fireEvent.keyDown(box, { key: 'Escape', isComposing: true })
      expect(setQuery).not.toHaveBeenCalled()
      expect(box).toHaveFocus()
    },
  )

  // The app's Escape clears the selection once focus is out of the editor, so letting this
  // press through would also drop the track being edited.
  it('leaves an empty box without reaching the app', () => {
    const setQuery = vi.fn()
    const onWindowKey = vi.fn()
    window.addEventListener('keydown', onWindowKey)
    try {
      renderPanel(browser({ query: '', setQuery }))
      const box = screen.getByTestId('discogs-query')
      box.focus()
      fireEvent.keyDown(box, { key: 'Escape' })
      expect(box).not.toHaveFocus()
      expect(setQuery).not.toHaveBeenCalled()
      expect(onWindowKey).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener('keydown', onWindowKey)
    }
  })
})

// These buttons unmount when pressed, and the focus they held fell to the body: a keyboard
// user lost their place. Focus goes to what the press brought, or back to the search box.
describe('DiscogsPanel focus after a button that goes away', () => {
  const results = [
    { provider: 'discogs', id: 1, title: 'Uno', thumb: '' },
    { provider: 'discogs', id: 2, title: 'Dos', thumb: '' },
    { provider: 'discogs', id: 3, title: 'Tres', thumb: '' },
  ] as unknown as DiscogsBrowser['results']
  const dos = {
    provider: 'discogs' as const,
    id: 2,
    title: 'Dos',
    artists: [],
    tracklist: [{ position: '1', title: 'Cara A' }],
  }

  it('lands on the first row the rest button shows', () => {
    render(
      cloneElement(panel(browser({ results, openKey: 'discogs:2', release: dos })), {
        appliedTrack: dos.tracklist[0],
      }),
    )
    const rest = screen.getByTestId('discogs-show-rest')
    rest.focus()
    fireEvent.click(rest)
    const [first] = screen.getAllByTestId('discogs-result')
    expect(first).toHaveTextContent('Uno')
    expect(first).toHaveFocus()
  })

  it('lands on the first row the held button brings in', () => {
    const { rerender } = renderPanel(
      browser({
        query: 'x',
        results: [results[0], results[2]],
        held: { count: 1, providers: ['discogs'] },
      }),
    )
    const held = screen.getByTestId('discogs-held')
    held.focus()
    fireEvent.click(held)
    rerender(panel(browser({ query: 'x', results })))
    const rows = screen.getAllByTestId('discogs-result')
    expect(rows[1]).toHaveTextContent('Dos')
    expect(rows[1]).toHaveFocus()
  })

  it.each([
    ['discogs-retry', { error: 'Discogs failed' }],
    ['discogs-retry-failed', { results, failedSources: ['bandcamp'] }],
    ['discogs-wait', { discogsRetryAt: Date.now() + 12_000 }],
  ] as const)('goes back to the search box from %s pressed with a key', (testid, state) => {
    renderPanel(browser({ query: 'x', ...(state as Partial<DiscogsBrowser>) }))
    const button = screen.getByTestId(testid)
    button.focus()
    fireEvent.keyDown(button, { key: 'Enter' })
    fireEvent.click(button)
    expect(screen.getByTestId('discogs-query')).toHaveFocus()
  })

  // A click leaves no focus to hand on: lit up under a pointer already elsewhere, the box
  // reads as asking for typing the DJ never meant to do.
  it.each([
    ['discogs-retry', { error: 'Discogs failed' }],
    ['discogs-retry-failed', { results, failedSources: ['bandcamp'] }],
    ['discogs-wait', { discogsRetryAt: Date.now() + 12_000 }],
  ] as const)('leaves the search box alone when %s is clicked', (testid, state) => {
    renderPanel(browser({ query: 'x', ...(state as Partial<DiscogsBrowser>) }))
    const button = screen.getByTestId(testid)
    fireEvent.pointerDown(button)
    fireEvent.click(button)
    expect(screen.getByTestId('discogs-query')).not.toHaveFocus()
  })
})
