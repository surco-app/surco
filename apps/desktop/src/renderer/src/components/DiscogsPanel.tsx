import {
  ChevronDown,
  ChevronRight,
  ListFilter,
  Loader2,
  PanelLeftClose,
  SearchX,
  SlidersHorizontal,
  Sparkles,
  TriangleAlert,
} from 'lucide-react'
import type React from 'react'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { DISCOGS_FORMATS } from '../../../shared/defaults'
import type { ReleaseTrack, SearchProviderId, SearchResult } from '../../../shared/types'
import type { DiscogsBrowser } from '../hooks/useDiscogsBrowser'
import { useKeyedChange } from '../hooks/useKeyedChange'
import { fitOverflow } from '../hooks/useMiddleTruncatedTitle'
import { useSkeletonHandoff } from '../hooks/useSkeletonHandoff'
import { catalogsAfter } from '../lib/catalogScope'
import { formatTime } from '../lib/duration'
import { editorPlace } from '../lib/editorPlace'
import { lastInputWasKeyboard } from '../lib/inputModality'
import { panelDurationMs, standardEasing } from '../lib/motion'
import { useOpenSettings } from '../lib/openSettingsContext'
import {
  durationDiffers,
  isTitleWithVersion,
  joinArtists,
  type ReleaseMetaPatch,
  resultIdentity,
  resultPressing,
  trackDisplayTitle,
} from '../lib/release'
import { contentDeficit } from '../lib/resize'
import { holdOrder } from '../lib/triage'
import type { TrackItem } from '../types'
import { AlbumMatchRows } from './AlbumMatchRows'
import { MiddleTruncatedTitle } from './MiddleTruncated'
import { ResizeHandle } from './ResizeHandle'
import { SearchInput } from './SearchInput'
import { Tooltip } from './Tooltip'
import { TopProgressBar } from './TopProgressBar'
import { SEARCH_ROW } from './TrackListHeader'
import { ViewMenu } from './ViewMenu'

// How many result rows ramp in, and how far apart. Six covers roughly what the column shows
// before the fold, which is the whole point: the stagger exists to make a resolved search
// read as results arriving, and a row nobody can see yet has nothing to announce. The gaps
// shrink so the six read as one wave rather than a metronome, all in within 300ms.
const STAGGER_DELAYS_MS = [0, 30, 55, 75, 90, 100]

const resultKeyOf = (r: { provider: string; id: number | string }): string =>
  `${r.provider}:${r.id}`

const MORE_PILL =
  'press rounded-full border border-dashed border-[var(--color-line-strong)] px-3 py-1 text-label font-medium text-[var(--color-accent)] transition-colors hover:bg-[var(--color-hover)]'

interface Props {
  browser: DiscogsBrowser
  // The tracklist entry that best matches the shown track and its confidence tier,
  // computed by the Editor — which also feeds the same suggestion to the Apple Music
  // lookup — so the highlight and the library badge can never disagree. Already gated:
  // a 'low'-tier match arrives as undefined, since one incidental shared word must not
  // badge a random mix and invite the user to apply the wrong one.
  matchedTrack: ReleaseTrack | undefined
  matchTier: 'high' | 'review' | 'low' | undefined
  // The entry the file's tags currently spell out — the user's applied pick. Kept apart
  // from the suggestion: a deliberate pick must stay highlighted even when the fuzzy
  // score is too weak to suggest anything (e.g. a rip whose length misses the printed
  // duration), while the badge stays the matcher's own verdict.
  appliedTrack: ReleaseTrack | undefined
  fileDurationSec: number | undefined
  // The open track, so the folded rest of the results opens again on the next one.
  trackId?: string
  discogsTokenMissing: boolean
  isMulti: boolean
  selectedTracks: TrackItem[] | undefined
  onApplyMatches:
    | ((patches: { id: string; patch: ReleaseMetaPatch }[], provider: SearchProviderId) => void)
    | undefined
  selectTrack: (track: ReleaseTrack) => void
  searchInputRef: React.RefObject<HTMLInputElement | null>
  // The release formats search is restricted to (Settings → Sources). Empty = no filter.
  // Its menu here writes the same setting, so the two never disagree.
  formatFilter: string[]
  onFormatFilter: (formats: string[]) => void
  // The catalogs searched (Settings → Search). The column's menu writes the same setting.
  catalogsEnabled: SearchProviderId[]
  // The catalogs its menu lists: all of them, but Beatport only with an account.
  catalogsOffered: readonly SearchProviderId[]
  onCatalogs: (on: SearchProviderId[]) => void
  width: number | string
  onResizeStart: (e: React.PointerEvent) => void
  onFit: (deficit: number) => void
  foldButtonRef?: React.Ref<HTMLButtonElement>
  onFold: () => void
}

// The Discogs column: the search box, its results, and the expanded release's
// tracklist (or the album-match grid in multi-select). All search/release state lives
// in the useDiscogsBrowser hook passed in as `browser`; this component is the view.
// Memoized so a keystroke in a metadata field (which doesn't touch any Discogs
// state) skips reconciling the panel's results/tracklist subtree — useDiscogsBrowser
// itself memoizes `browser` for this reason. Not a complete guarantee: matchedTrack/
// matchTier still derive from the editor's library-verdict effect and can change
// identity independently; this closes the browser-driven half of the re-renders.
export const DiscogsPanel = memo(function DiscogsPanel({
  browser,
  matchedTrack,
  matchTier,
  appliedTrack,
  fileDurationSec,
  trackId,
  discogsTokenMissing,
  isMulti,
  selectedTracks,
  onApplyMatches,
  selectTrack,
  searchInputRef,
  formatFilter,
  catalogsEnabled,
  catalogsOffered,
  onCatalogs,
  onFormatFilter,
  width,
  onResizeStart,
  onFit,
  foldButtonRef,
  onFold,
}: Props): React.JSX.Element {
  const { t: tr } = useTranslation()
  const onOpenSettings = useOpenSettings()
  const {
    query,
    setQuery,
    doSearch,
    results: liveResults,
    providerCounts,
    release,
    openKey: liveOpenKey,
    suggestedKey: liveSuggestedKey,
    suggestedConfident: liveSuggestedConfident,
    pendingProviders,
    searchProgress,
    held,
    showHeld: liveShowHeld,
    choosingBest: liveChoosingBest,
    loading,
    busy,
    searchPending,
    run,
    noResults,
    error,
    failedSources,
    discogsRateLimited,
    discogsRetryAt,
    retrySearch,
    previewRelease: livePreviewRelease,
  } = browser
  // While the pointer is over the list, nothing the search does on its own moves a row:
  // the best-match pin, its slot and its auto-open wait until the pointer leaves, so a row
  // never slides away from a user about to click it. The user's own clicks apply at once.
  const [pointerIn, setPointerIn] = useState(false)
  const userActed = useRef(false)
  const liveView = {
    results: liveResults,
    openKey: liveOpenKey,
    suggestedKey: liveSuggestedKey,
    suggestedConfident: liveSuggestedConfident,
    choosingBest: liveChoosingBest,
  }
  const view = useRef(liveView)
  const viewRun = useRef(run)
  const searchChanged = viewRun.current !== run
  viewRun.current = run
  if (!pointerIn || userActed.current || searchChanged) {
    view.current = liveView
    userActed.current = false
  } else {
    // When the list differs the order can't be held, so the whole live view replaces the
    // frozen one instead of dragging the old open disc and suggestion along.
    const ordered = holdOrder(view.current.results, liveResults, resultKeyOf)
    view.current = ordered === liveResults ? liveView : { ...view.current, results: ordered }
  }
  const { results, openKey, suggestedKey, suggestedConfident, choosingBest } = view.current
  // Only the open card shows the placeholder rows, so one handoff serves the whole list.
  const tracksHandoff = useSkeletonHandoff(
    openKey !== null && !(openKey === liveOpenKey && !!release && !loading),
    openKey !== null && openKey === liveOpenKey && !!release && !loading,
  )
  // The album applied before this track opened rides first when this track's search finds
  // it too, so tagging a release track after track never means finding it again, and an
  // album from another record never sits above the real matches. Fixed for the mount, and
  // shown with the results so the filter row arriving above them never slides it down.
  const [lastAlbum] = useState(() => editorPlace.lastAlbum)
  const lastAlbumKey = lastAlbum ? resultKeyOf(lastAlbum) : null
  const pinned = results.some((r) => resultKeyOf(r) === lastAlbumKey) ? lastAlbum : null
  const pinnedKey = pinned ? lastAlbumKey : null
  const listed = pinned ? results.filter((r) => resultKeyOf(r) !== pinnedKey) : results
  // Once a match is applied, the release it came from stays and the other results wait behind
  // one button, so the choice the app already made is not offered again. Opened by the button
  // or by the user's own search, and closed again on the next track. With no other result
  // there is nothing to wait behind it, so no button.
  const [openedFor, setOpenedFor] = useState<{ id: string | undefined } | null>(null)
  const restOpen = openedFor !== null && openedFor.id === trackId
  const foldRest =
    !restOpen &&
    !isMulti &&
    !!appliedTrack &&
    listed.length > 1 &&
    listed.some((r) => resultKeyOf(r) === openKey)
  const shown = foldRest ? listed.filter((r) => resultKeyOf(r) === openKey) : listed
  const applyTrack = (track: ReleaseTrack): void => {
    const open = [...(pinned ? [pinned] : []), ...results].find(
      (r) => resultKeyOf(r) === liveOpenKey,
    )
    if (open) editorPlace.lastAlbum = open
    selectTrack(track)
  }
  const previewRelease = (r: SearchResult): void => {
    userActed.current = true
    livePreviewRelease(r)
  }
  const showHeld = (): void => {
    userActed.current = true
    revealedByKey.current = lastInputWasKeyboard()
    focusFirstNew()
    liveShowHeld()
  }
  const suggestedTitle = suggestedKey
    ? results.find((r) => resultKeyOf(r) === suggestedKey)?.title
    : undefined
  // Double-clicking the divider fits the Discogs column to its results: measure how far each
  // release and track title is clipped (or has to spare) and resize by the widest, so long
  // album names stop truncating — and a column left too wide tightens back up.
  const autoFitDiscogs = useCallback((): void => {
    const spans = document.querySelectorAll<HTMLElement>(
      '[data-testid="discogs-result"] [data-fit], [data-testid="discogs-track"] [data-fit]',
    )
    onFit(contentDeficit(Array.from(spans, fitOverflow)))
  }, [onFit])

  const providerTotal = providerCounts.reduce((n, p) => n + p.count, 0)
  const [catalogMenu, setCatalogMenu] = useState<{ x: number; y: number } | null>(null)
  const [formatMenu, setFormatMenu] = useState<{ x: number; y: number } | null>(null)
  const [resultsScrolled, setResultsScrolled] = useState(false)
  const catalogsNamed = catalogsEnabled.map((p) => tr(`settings.provider.${p}`)).join(', ')
  // A count is only shown once there is an answer to count: a 0 before the search, or while a
  // catalog is still searching, reads as "nothing found" where nothing was asked yet.
  const answeredSearch = liveResults.length > 0 || noResults
  const countOf = (p: SearchProviderId): number | undefined =>
    answeredSearch && !pendingProviders.includes(p)
      ? providerCounts.find((c) => c.provider === p)?.count
      : undefined
  const pickCatalog = (picked: SearchProviderId | 'all', e: React.MouseEvent): void => {
    const next = catalogsAfter(catalogsEnabled, picked, e.altKey, catalogsOffered)
    if (next !== catalogsEnabled) onCatalogs(next)
  }
  // Only these two catalogs know a release's format, so with neither on the filter does nothing.
  const formatsKnown = catalogsEnabled.some((p) => p === 'discogs' || p === 'musicbrainz')
  const formatsShown =
    formatFilter.length > 0
      ? formatFilter.map((f) => tr(`settings.format.${f}`)).join(', ')
      : undefined
  const pickFormat = (picked: string, e: React.MouseEvent): void =>
    onFormatFilter(
      e.altKey
        ? [picked]
        : formatFilter.includes(picked)
          ? formatFilter.filter((f) => f !== picked)
          : [...formatFilter, picked],
    )
  const catalogsLabel = catalogsNamed || tr('editor.searchScope')
  const formatsLabel = formatsKnown
    ? (formatsShown ?? tr('settings.discogsFormats'))
    : tr('editor.formatFilterOff')
  // Late answers wait behind the folded rest's pill instead of a second identical one under
  // it, so that pill lets both in and counts both.
  const restLabel = tr('editor.showRest', { count: listed.length - shown.length + held.count })
  // Settings can leave every catalog off; there is then nowhere to name.
  const noResultsText = catalogsNamed
    ? tr('editor.noResultsInCatalogs', { providers: catalogsNamed })
    : tr('editor.noResults')

  // Keyboard navigation through the results, so picking a release is keyboard-only once
  // ⌘2 lands focus here: ↑/↓ (and the j/k vim aliases, matching the track list) rove the
  // result rows and the expanded release's tracks (in DOM order, so a track sits right after
  // the release it belongs to), while Enter/Space on the focused button natively expands a
  // release or applies a track. ↑/k off the top row returns to the search box; the box's ↓
  // dives back into the first result. Handling j/k here (and preventing default) stops them
  // leaking to the global handler, which would otherwise move the track list behind this column.
  const resultsRef = useRef<HTMLDivElement>(null)
  // A late answer takes its ranked place among the rows on screen (useDiscogsBrowser). The
  // rows it lands above slide down from where they were instead of jumping, and the rows
  // that just arrived are marked for a moment so they don't slip in unnoticed. A new search
  // is a new list, not a late arrival: when none of its rows was on screen, nothing is marked.
  const shownKeys = useRef<ReadonlySet<string>>(new Set())
  const [mountedKeys] = useState(() => new Set(results.map(resultKeyOf)))
  // Rows that Enter reveals (the rest button, the held button) answer a key, so they count as
  // already on screen and skip the entrance and the slide. Cleared once the list has changed, so
  // the next search ramps in as usual; the rows it let in join mountedKeys then, or the entrance
  // would play on them at the next render.
  const revealedByKey = useRef(false)
  const alreadyShown = (key: string): boolean => revealedByKey.current || mountedKeys.has(key)
  const openedByKey = useKeyedChange(openKey)
  const freshKeys = useMemo(() => {
    const keys = results.map(resultKeyOf)
    const shown = shownKeys.current
    return keys.some((k) => shown.has(k))
      ? new Set(keys.filter((k) => !shown.has(k)))
      : new Set<string>()
  }, [results])
  const cardTops = useRef(new Map<string, number>())
  const slidFor = useRef(results)
  const slidFolded = useRef(foldRest)
  const slidChoosing = useRef(choosingBest)
  const foldedByKey = useKeyedChange(foldRest)
  useLayoutEffect(() => {
    const cards =
      resultsRef.current?.querySelectorAll<HTMLElement>('[data-testid="result-card"]') ?? []
    const listChanged =
      slidFor.current !== results ||
      slidFolded.current !== foldRest ||
      slidChoosing.current !== choosingBest
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    // Only a change the key itself made lands bare. The last input stays a key long after,
    // and a best match settling on its own seconds later still slides.
    const movedByKey = revealedByKey.current || (slidFolded.current !== foldRest && foldedByKey)
    const tops = new Map<string, number>()
    const duration = panelDurationMs()
    const easing = standardEasing()
    for (const card of cards) {
      const key = card.dataset.key ?? ''
      const top = card.offsetTop
      tops.set(key, top)
      const was = cardTops.current.get(key)
      if (listChanged && !still && !movedByKey && was !== undefined && was !== top) {
        card.animate?.([{ transform: `translateY(${was - top}px)` }, { transform: 'none' }], {
          duration,
          easing,
        })
      }
    }
    cardTops.current = tops
    slidFor.current = results
    slidFolded.current = foldRest
    slidChoosing.current = choosingBest
    if (revealedByKey.current) for (const r of results) mountedKeys.add(resultKeyOf(r))
    if (listChanged) revealedByKey.current = false
    shownKeys.current = new Set(results.map(resultKeyOf))
  })
  const moveResultFocus = useCallback(
    (to: -1 | 1 | 'first' | 'last'): void => {
      // Las pistas de una tarjeta plegada siguen montadas (para que la animación de cierre
      // no parpadee) pero están `inert`: si se contaran aquí, ↓ pararía en pistas invisibles
      // y la columna parecería congelada en el primer álbum.
      const items = Array.from(
        resultsRef.current?.querySelectorAll<HTMLElement>(
          '[data-testid="discogs-result"], [data-testid="discogs-track"]',
        ) ?? [],
      ).filter((el) => !el.closest('[inert]'))
      if (items.length === 0) return
      if (to === 'first') {
        items[0].focus()
        return
      }
      if (to === 'last') {
        items[items.length - 1].focus()
        return
      }
      const current = items.indexOf(document.activeElement as HTMLElement)
      if (to === -1 && current <= 0) {
        searchInputRef.current?.focus()
        return
      }
      items[current < 0 ? 0 : Math.min(items.length - 1, current + to)]?.focus()
    },
    [searchInputRef],
  )
  // The rest and held buttons unmount when pressed, and their focus would fall to the body:
  // it goes to the first row the press brought in, so a keyboard user reads on from there.
  const focusNewAfter = useRef<ReadonlySet<string> | null>(null)
  const cardsOnScreen = (): HTMLElement[] =>
    Array.from(
      resultsRef.current?.querySelectorAll<HTMLElement>('[data-testid="result-card"]') ?? [],
    )
  const focusFirstNew = (): void => {
    focusNewAfter.current = new Set(cardsOnScreen().map((card) => card.dataset.key ?? ''))
  }
  useEffect(() => {
    const before = focusNewAfter.current
    if (!before) return
    // One look, on the render the press caused: left waiting, a later search would pull the
    // focus out of the box the DJ is typing in.
    focusNewAfter.current = null
    const fresh = cardsOnScreen().find((card) => !before.has(card.dataset.key ?? ''))
    fresh?.querySelector<HTMLElement>('[data-testid="discogs-result"]')?.focus()
  })
  // The retry buttons go away with the failure they answer, and a key press on one would lose
  // its focus to the body: the search box is where the next step starts. A click had no focus
  // to lose.
  const retryFromButton = (): void => {
    retrySearch()
    if (lastInputWasKeyboard()) searchInputRef.current?.focus()
  }
  const pendingLabel = tr('editor.stillSearching', {
    providers: pendingProviders.map((p) => tr(`settings.provider.${p}`)).join(', '),
  })
  const tierLabel = tr(matchTier === 'high' ? 'editor.matchSuggested' : 'match.toConfirm')
  const lengthMismatchLabel =
    fileDurationSec !== undefined
      ? tr('editor.lengthMismatch', { length: formatTime(fileDurationSec) })
      : ''
  // What answered after the list showed waits at the foot of the list, where "Still
  // searching" stood, so its arrival moves no row; showing it is the user's own click.
  const heldLabel = tr('editor.heldResults', {
    count: held.count,
    providers: held.providers.map((p) => tr(`settings.provider.${p}`)).join(', '),
  })
  const heldButton = held.count > 0 && !foldRest && (
    <div className="flex justify-center px-1.5 pt-1.5 pb-0.5">
      <button
        type="button"
        data-testid="discogs-held"
        onClick={showHeld}
        aria-label={heldLabel}
        className={`relative ${MORE_PILL}`}
      >
        {tr('editor.showMore')}
        <Tooltip label={heldLabel} />
      </button>
    </div>
  )
  const renderCard = (r: SearchResult, i: number): React.JSX.Element => {
    const rk = resultKeyOf(r)
    const expanded = openKey === rk
    const suggested = suggestedKey === rk
    const best = suggested && suggestedConfident && i === 0 && rk !== pinnedKey
    const loaded = expanded && openKey === liveOpenKey && !!release && !loading
    // Both empty for every Bandcamp row — its search returns no year, label or
    // catalogue — so each span is dropped rather than rendered blank, and the row
    // keeps its one-line height instead of paying for a line that says nothing.
    const identity = resultIdentity(r)
    const pressing = resultPressing(r)
    return (
      <div key={rk} data-testid="result-card" data-key={rk} className="px-1.5 pt-0.5">
        {/* Result as a card, matching the track list's rows so both columns read as the
                      same component. The title keeps one line, its full text in a tooltip, and the
                      release line shows year · label · catalogue no · format ·
                      country in full — the catalogue number and the pressing country being the
                      surest ways to tell two near-identical results apart. */}
        <button
          type="button"
          data-testid="discogs-result"
          data-list-row
          data-fresh={freshKeys.has(rk) || undefined}
          aria-expanded={expanded}
          onClick={() => previewRelease(r)}
          // Only the rows above the fold ramp in; past the sixth the delay is
          // zero, so a result the user scrolls down to is already there instead of
          // waiting on a queue of animations it can't see. Decoration must never
          // make content arrive later than it could.
          style={{
            animationDelay: `${STAGGER_DELAYS_MS[i] ?? 0}ms`,
          }}
          data-entering={alreadyShown(rk) ? 'false' : 'true'}
          className={`${alreadyShown(rk) ? '' : 'result-in'} ${freshKeys.has(rk) ? 'result-new' : ''} group relative flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors compact:py-1 is-cursor focus-visible:bg-[var(--color-row-selected)] focus-visible:shadow-none focus-visible:outline-none ${
            // The open card takes no fill: the tracklist unfolding under it already
            // says which one is open, and the applied track keeps the column's only fill.
            expanded ? '' : 'hover:bg-[var(--color-hover)]/85'
          }`}
        >
          <ResultThumb src={r.thumb} />
          <span className="min-w-0 flex-1">
            <span
              data-fit
              data-testid="discogs-result-title"
              className="block truncate text-sm font-medium leading-snug tracking-[-0.01em]"
            >
              <Tooltip label={r.title} />
              {r.title}
            </span>
            {/* Origin, suggestion and release facts share one line under the title.
                          Stacked on three lines they set the row's height at nearly twice the
                          track list's for the same one line of content — and for a Bandcamp
                          result, which carries no year/label/catalogue at all, two of those
                          lines said nothing. The facts truncate so one long Discogs row can't
                          blow up the card. */}
            <span className="mt-0.5 flex min-w-0 items-center gap-1.5">
              {/* The provider is an origin label, so it stays quiet in the muted text
                            colour, a step below the facts beside it; the track list's format
                            tag is a little stronger (dim, medium weight) because it is data
                            about the file, not where a result came from. */}
              <span
                data-testid="result-provider"
                data-provider={r.provider}
                className="shrink-0 text-label leading-4 text-fg-muted"
              >
                {tr(`settings.provider.${r.provider}`)}
              </span>
              {/* The suggestion is the track list's match sparkle, not a filled
                            chip: a signal, marked like the row's quality tick, with its
                            "Suggested" or "Best match" in the tooltip. Never a check — nothing is
                            applied until the user opens the release and picks a track. */}
              {suggested && (
                // role="img" with the word as its name: the tooltip only answers a
                // pointer, and the name joins the row's so a screen reader hears
                // which release is suggested.
                <span
                  data-testid="result-suggested"
                  role="img"
                  aria-label={tr(best ? 'editor.bestMatch' : 'editor.matchSuggested')}
                  className="group/dot relative flex shrink-0 text-[var(--color-accent)]"
                >
                  <Sparkles className="h-3 w-3" aria-hidden="true" />
                  <Tooltip
                    label={tr(best ? 'editor.bestMatch' : 'editor.matchSuggested')}
                    align="start"
                    scope="dot"
                  />
                </span>
              )}
              {/* Curated, not raw: the first label only (Discogs' label[] also lists
                            publishers, distributors and studios — a wall of noise), and just the
                            base format (medium + size, e.g. "Vinyl, 12\"") dropping RPM/Single/
                            Stereo. */}
              {identity && (
                <span className="min-w-0 truncate text-label text-fg-muted leading-4">
                  {identity}
                </span>
              )}
            </span>
            {/* The pressing goes on its own line: with the country appended, all five
                          facts overflowed one line for 19% of results and the ellipsis ate the
                          country — the field that separates a UK 12" from its German repress.
                          Only rendered when there is a pressing to describe, so a Bandcamp or
                          Deezer row stays the same height it was. */}
            {pressing && (
              <span className="mt-px flex min-w-0 items-center">
                <span className="min-w-0 truncate text-label text-fg-muted leading-4">
                  {pressing}
                </span>
              </span>
            )}
          </span>
          <ChevronRight
            aria-hidden="true"
            data-testid="discogs-chevron"
            data-bare={openedByKey}
            className={`h-3 w-3 shrink-0 text-fg-faint ${openedByKey ? 'transition-none' : 'transition-transform'} ${
              expanded
                ? 'rotate-90'
                : 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100'
            }`}
          />
        </button>
        <CollapsibleTracks open={expanded}>
          <div className="flex flex-col gap-0.5 pb-1">
            {loaded && release ? (
              <div
                data-testid="discogs-release-tracks"
                className="flex flex-col gap-0.5"
                {...tracksHandoff}
              >
                {isMulti && selectedTracks && onApplyMatches ? (
                  <AlbumMatchRows
                    files={selectedTracks}
                    release={release}
                    onApply={onApplyMatches}
                  />
                ) : (
                  release.tracklist.map((t) => {
                    // A compilation credits each track to its own artist; shown
                    // only where it differs from the album's, so a one-artist
                    // album keeps its single-line rows.
                    const trackArtist = joinArtists(t.artists)
                    const ownArtist =
                      trackArtist !== '' && trackArtist !== joinArtists(release.artists)
                        ? trackArtist
                        : ''
                    const fullTitle = ownArtist
                      ? `${ownArtist} - ${trackDisplayTitle(t)}`
                      : trackDisplayTitle(t)
                    return (
                      <button
                        key={`${t.position}-${t.title}`}
                        type="button"
                        data-testid="discogs-track"
                        aria-current={t === appliedTrack || t === matchedTrack ? 'true' : undefined}
                        onClick={() => applyTrack(t)}
                        className={`flex w-full items-center gap-3 rounded-lg py-1.5 pr-3 pl-4 text-left is-cursor focus-visible:bg-[var(--color-row-selected)] focus-visible:shadow-none focus-visible:outline-none ${
                          // Same selection fill and rounded shape as the library row, so the
                          // applied track reads with equal weight in both columns (was a faint
                          // tint that looked second-class next to the filled library row).
                          t === appliedTrack || t === matchedTrack
                            ? 'is-applied bg-[var(--color-row-selected)]'
                            : 'hover:bg-[var(--color-hover)]'
                        }`}
                      >
                        <span
                          data-testid="discogs-track-position"
                          className="min-w-8 shrink-0 text-xs tabular-nums text-fg-dim"
                        >
                          {t.position}
                        </span>
                        <span
                          data-fit
                          data-testid="discogs-track-title"
                          className="min-w-0 flex-1 truncate text-sm text-fg"
                        >
                          <Tooltip label={fullTitle} />
                          <MiddleTruncatedTitle
                            title={trackDisplayTitle(t)}
                            tailAlone={isTitleWithVersion(trackDisplayTitle(t), release.title)}
                          />
                          {ownArtist && (
                            <span className="block truncate text-xs text-fg-dim">{ownArtist}</span>
                          )}
                        </span>
                        {/* The suggestion mark mirrors the track list's match sparkle
                                  (not a tick: a check reads as "already applied", but the
                                  metadata is only applied when the row is clicked). Accent
                                  for a confident tier, amber for a review-tier one, so the
                                  colour tells the user whether to trust it — the same
                                  vocabulary the left column uses. Sits in a fixed slot so a
                                  row without a suggestion keeps the duration aligned. */}
                        <span className="flex w-3 shrink-0 justify-center">
                          {t === matchedTrack && matchTier && (
                            // Accent versus amber was the whole difference between the
                            // tiers, so the name and tooltip say which one it is, for a
                            // screen reader and for anyone who can't tell the colours apart.
                            <span
                              data-testid="track-confidence"
                              data-confidence={matchTier}
                              role="img"
                              aria-label={tierLabel}
                              className={`group/dot relative flex ${
                                matchTier === 'high' ? 'text-[var(--color-accent)]' : 'text-warn'
                              }`}
                            >
                              <Sparkles className="h-3 w-3" aria-hidden="true" />
                              <Tooltip label={tierLabel} align="end" scope="dot" />
                            </span>
                          )}
                        </span>
                        {fileDurationSec !== undefined &&
                          durationDiffers(fileDurationSec, t.duration) && (
                            <span
                              data-testid="track-length-mismatch"
                              role="img"
                              aria-label={lengthMismatchLabel}
                              className="group/dot relative flex shrink-0 text-warn"
                            >
                              <TriangleAlert className="h-3 w-3" aria-hidden="true" />
                              <Tooltip label={lengthMismatchLabel} align="end" scope="dot" />
                            </span>
                          )}
                        <span className="min-w-[34px] shrink-0 text-right text-xs tabular-nums text-fg-dim">
                          {t.duration}
                        </span>
                      </button>
                    )
                  })
                )}
              </div>
            ) : (
              <TrackSkeleton />
            )}
          </div>
        </CollapsibleTracks>
      </div>
    )
  }
  function onResultsKeyDown(e: React.KeyboardEvent): void {
    // Modified arrows belong to the app: Ctrl+↑/↓ steps to the next track while editing.
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
    const map = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1, Home: 'first', End: 'last' } as const
    const to = map[e.key as keyof typeof map]
    if (to === undefined) return
    e.preventDefault()
    moveResultFocus(to)
  }

  return (
    <>
      <div
        data-testid="matches-column"
        style={{ width }}
        className="flex shrink-0 flex-col border-r border-[var(--color-line)]"
      >
        <div
          data-testid="matches-header"
          data-scrolled={resultsScrolled}
          className="scroll-edge relative z-10 bg-[var(--color-ink)] pb-2 compact:pb-0.5"
        >
          {/* The bar along the header's bottom edge fills as the catalogs answer, and slides while one catalog or the
              best match is still working. Opening a release is not a search. */}
          {busy && !loading && (
            <TopProgressBar
              fraction={
                searchProgress && searchProgress.total > 1
                  ? searchProgress.answered / searchProgress.total
                  : pendingProviders.length > 0 && providerCounts.length > 1
                    ? 1 - pendingProviders.length / providerCounts.length
                    : null
              }
            />
          )}
          {/* Mirrors the track list's header (its search row + toolbar row) so the two
              columns read as one toolbar side by side: same shared SearchInput chrome.
              Enter searches. */}
          <div className={SEARCH_ROW}>
            <SearchInput
              className="flex-1"
              testid="discogs-query"
              inputRef={searchInputRef}
              value={query}
              onChange={setQuery}
              onClear={() => setQuery('')}
              onKeyDown={(e) => {
                // Return, ↓ and Escape inside an input method composition confirm, pick or
                // cancel its candidate; none of them is meant for the box.
                if (e.nativeEvent.isComposing) return
                const bare = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey
                if (e.key === 'Enter') {
                  setOpenedFor({ id: trackId })
                  doSearch()
                }
                // ↓ from the search box dives into the results, so search → pick is one
                // continuous keyboard motion.
                else if (bare && e.key === 'ArrowDown') {
                  e.preventDefault()
                  moveResultFocus('first')
                }
                // As in the track list's box: Escape empties a search, and a second press
                // (or one on an empty box) leaves the field. Neither reaches the app, whose
                // Escape would clear the selection once focus is out and close this editor.
                else if (e.key === 'Escape') {
                  e.stopPropagation()
                  if (query) setQuery('')
                  else e.currentTarget.blur()
                }
              }}
              ariaLabel={tr('editor.searchPlaceholder')}
              placeholder={tr('editor.searchPlaceholder')}
              clearLabel={tr('editor.searchClear')}
            />
          </div>
          <div className="flex items-center gap-0.5 px-1.5 pt-2 compact:pt-0.5">
            {/* No dot here, unlike the formats: a catalog left off is the usual state
                (Beatport needs an account), so a dot would be on for nearly everyone. */}
            <button
              type="button"
              data-testid="discogs-catalogs"
              aria-haspopup="menu"
              aria-expanded={catalogMenu !== null}
              aria-label={catalogsLabel}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect()
                setCatalogMenu({ x: r.left, y: r.bottom + 4 })
              }}
              className="press relative flex h-8 compact:h-7 shrink-0 items-center gap-1 rounded-md pr-1 pl-1.5 text-fg-dim outline-none hover:bg-[var(--color-hover)] hover:text-fg aria-expanded:bg-[var(--color-hover)] aria-expanded:text-fg"
            >
              <ListFilter className="h-4 w-4 shrink-0" aria-hidden="true" />
              <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
              <Tooltip label={catalogsLabel} />
            </button>
            {catalogMenu && (
              <ViewMenu
                x={catalogMenu.x}
                y={catalogMenu.y}
                label={tr('editor.searchScope')}
                stayOpen
                onClose={() => setCatalogMenu(null)}
                items={[
                  {
                    id: 'all',
                    label: tr('editor.providerFilterAll'),
                    checked: catalogsOffered.every((p) => catalogsEnabled.includes(p)),
                    count: answeredSearch ? providerTotal : undefined,
                    onToggle: (e) => pickCatalog('all', e),
                  },
                  ...catalogsOffered.map((p) => ({
                    id: p,
                    label: tr(`settings.provider.${p}`),
                    checked: catalogsEnabled.includes(p),
                    count: catalogsEnabled.includes(p) ? countOf(p) : undefined,
                    onToggle: (e: React.MouseEvent) => pickCatalog(p, e),
                  })),
                ]}
              />
            )}
            {/* Sliders, not a funnel: the funnel is the catalogs menu beside it. Narrowed, it
                carries a dot, so a thin result list reads as the filter at work, not a broken
                search; the formats are named on hover. With neither catalog that knows
                formats on it stays, dimmed, and says so on hover; aria-disabled keeps it
                hoverable for that. */}
            <button
              type="button"
              data-testid="discogs-format-filter"
              aria-haspopup={formatsKnown ? 'menu' : undefined}
              aria-expanded={formatsKnown ? formatMenu !== null : undefined}
              aria-disabled={!formatsKnown || undefined}
              aria-label={formatsLabel}
              onClick={(e) => {
                if (!formatsKnown) return
                const r = e.currentTarget.getBoundingClientRect()
                setFormatMenu({ x: r.left, y: r.bottom + 4 })
              }}
              className="press relative flex h-8 compact:h-7 shrink-0 items-center gap-1 rounded-md pr-1 pl-1.5 text-fg-dim outline-none hover:bg-[var(--color-hover)] hover:text-fg aria-disabled:opacity-40 aria-disabled:hover:bg-transparent aria-disabled:hover:text-fg-dim aria-expanded:bg-[var(--color-hover)] aria-expanded:text-fg"
            >
              <span className="relative shrink-0">
                <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
                {formatsKnown && formatsShown && (
                  <span
                    data-testid="discogs-format-filter-dot"
                    className="absolute -right-1 -top-1 h-1.5 w-1.5 rounded-full bg-[var(--color-accent)]"
                  />
                )}
              </span>
              <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
              <Tooltip label={formatsLabel} />
            </button>
            {formatMenu && (
              <ViewMenu
                x={formatMenu.x}
                y={formatMenu.y}
                label={tr('settings.discogsFormats')}
                stayOpen
                onClose={() => setFormatMenu(null)}
                items={[
                  {
                    id: 'all',
                    label: tr('editor.providerFilterAll'),
                    checked: formatFilter.length === 0,
                    onToggle: () => onFormatFilter([]),
                  },
                  ...DISCOGS_FORMATS.map((f) => ({
                    id: f,
                    label: tr(`settings.format.${f}`),
                    checked: formatFilter.includes(f),
                    onToggle: (e: React.MouseEvent) => pickFormat(f, e),
                  })),
                ]}
              />
            )}
            <button
              type="button"
              ref={foldButtonRef}
              data-testid="results-fold"
              onClick={onFold}
              aria-label={tr('editor.resultsFold')}
              className="press relative ml-auto flex h-8 w-8 compact:h-7 shrink-0 items-center justify-center rounded-md text-fg-faint outline-none transition-colors hover:bg-[var(--color-hover)] hover:text-fg"
            >
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
              <Tooltip label={tr('editor.resultsFold')} />
            </button>
          </div>
          {/* Nothing about a search is audible otherwise: the divider is a line, the
              skeleton is hidden and rows just appear. Mounted empty from the start so
              assistive tech is already listening when the first search runs. Opening a
              release also sets busy, but that is not a search, so it says nothing. */}
          <p data-testid="discogs-status" role="status" className="sr-only">
            {busy && !loading
              ? tr('editor.searching')
              : noResults
                ? noResultsText
                : results.length > 0
                  ? [
                      tr('editor.resultsCount', { count: results.length }),
                      suggestedTitle && tr('editor.suggestedStatus', { title: suggestedTitle }),
                    ]
                      .filter(Boolean)
                      .join('. ')
                  : ''}
          </p>
        </div>

        {/* biome-ignore lint/a11y/noStaticElementInteractions: keyboard roving for the result/track buttons inside; they keep their own native Enter/Space activation and Tab order */}
        <div
          ref={resultsRef}
          data-testid="discogs-results"
          onKeyDown={onResultsKeyDown}
          onPointerEnter={() => setPointerIn(true)}
          onPointerLeave={() => setPointerIn(false)}
          onScroll={(e) => setResultsScrolled(e.currentTarget.scrollTop > 0)}
          className="min-h-0 flex-1 overflow-y-auto"
        >
          {pinned && (
            <>
              <SectionLabel testid="last-applied-label" label={tr('editor.lastApplied')} />
              {renderCard(pinned, 0)}
            </>
          )}
          {(busy || searchPending) && listed.length === 0 ? (
            // The list waits for every catalog before it shows, so nothing appears only to
            // move: skeleton rows mirror the result-row shape. A search still held by the
            // tag read or the typing pause is on its way too, so it waits the same way.
            <SkeletonRows testid="discogs-skeleton" count={4} />
          ) : discogsRetryAt !== null && listed.length === 0 ? (
            <div className="flex justify-center px-6 pt-12">
              <DiscogsWait
                key={discogsRetryAt}
                retryAt={discogsRetryAt}
                onRetry={retryFromButton}
              />
            </div>
          ) : noResults ? (
            <div
              data-testid="discogs-no-results"
              className="flex flex-col items-center justify-center gap-2 px-6 pt-12 text-center text-xs text-fg-dim"
            >
              <SearchX className="h-5 w-5 text-fg-faint" aria-hidden="true" />
              {noResultsText}
            </div>
          ) : listed.length === 0 ? null : (
            <>
              {choosingBest && (
                <div data-testid="best-match-slot">
                  <SkeletonRows testid="best-match-skeleton" count={1} />
                </div>
              )}
              {shown.map(renderCard)}
              {foldRest && (
                <div className="flex justify-center px-1.5 pt-1.5 pb-0.5">
                  <button
                    type="button"
                    data-testid="discogs-show-rest"
                    onClick={() => {
                      revealedByKey.current = lastInputWasKeyboard()
                      focusFirstNew()
                      setOpenedFor({ id: trackId })
                      if (held.count > 0) showHeld()
                    }}
                    aria-label={restLabel}
                    className={`relative ${MORE_PILL}`}
                  >
                    {tr('editor.showMore')}
                    <Tooltip label={restLabel} />
                  </button>
                </div>
              )}
              {heldButton}
            </>
          )}
          {/* Discogs refused for now and asks again on its own: it takes the place the
              "still searching" line holds, which a settled search never shows. */}
          {listed.length > 0 && discogsRetryAt !== null && (
            <div className="px-1.5 py-1">
              <DiscogsWait
                key={discogsRetryAt}
                retryAt={discogsRetryAt}
                onRetry={retryFromButton}
              />
            </div>
          )}
          {/* A catalog still searching: its rows will wait behind the button, not land here,
              so the panel shows a spinner instead of drawing rows that will not come; the
              catalogs are named on hover. */}
          {listed.length > 0 && pendingProviders.length > 0 && (
            <div className="px-1.5 py-1">
              <p
                data-testid="discogs-pending"
                role="note"
                aria-label={pendingLabel}
                className="relative flex w-fit items-center px-1.5 py-1 text-fg-faint"
              >
                <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
                <Tooltip label={pendingLabel} />
              </p>
            </div>
          )}
          {/* A release that fails to open, a source that fails after the list showed, and the
              token tip that goes with a rate limit wait at the foot with the other late notices
              so none pushes a row. */}
          {error && (
            <p role="alert" className="px-1.5 py-1 text-xs text-danger">
              {error}
              <button
                type="button"
                data-testid="discogs-retry"
                onClick={retryFromButton}
                className="press ml-2 underline underline-offset-2 hover:no-underline"
              >
                {tr('editor.retry')}
              </button>
            </p>
          )}
          {failedSources.length > 0 && (
            <p data-testid="discogs-failed-sources" className="px-1.5 py-1 text-xs text-fg-muted">
              {tr('editor.sourcesFailed', {
                providers: failedSources.map((p) => tr(`settings.provider.${p}`)).join(', '),
              })}
              <button
                type="button"
                data-testid="discogs-retry-failed"
                onClick={retryFromButton}
                className="press ml-2 underline underline-offset-2 hover:no-underline"
              >
                {tr('editor.retry')}
              </button>
            </p>
          )}
          {discogsTokenMissing && discogsRateLimited && (
            <p data-testid="discogs-token-tip" className="px-1.5 py-1 text-xs text-fg-muted">
              <Trans
                i18nKey="editor.tokenTip"
                components={[
                  <button
                    key="settings"
                    type="button"
                    onClick={() => onOpenSettings('search')}
                    className="underline underline-offset-2 hover:no-underline"
                  />,
                ]}
              />
            </p>
          )}
        </div>
      </div>

      <ResizeHandle
        onPointerDown={onResizeStart}
        onDoubleClick={autoFitDiscogs}
        title={tr('editor.fitHint')}
      />
    </>
  )
})

// Placeholder rows shaped like a result row, for a search with rows still to come, so the
// list never pops into an area that looked idle. The side padding adds up the card's own
// (its wrapper and its button) so the placeholder thumbnail lines up with the real ones.
// A thumbnail that fails to load (a MusicBrainz release without Cover Art Archive art
// answers 404, archive.org sometimes 500s) falls back to the empty slot instead of the
// browser's broken-image glyph, which reads as an app fault.
// The seconds until the panel asks Discogs again after a rate limit, on a ring that empties
// with them. Amber reads as a wait, not a failure; a click asks at once. Remounted per wait
// (keyed on retryAt) so the ring starts full each time.
function DiscogsWait({
  retryAt,
  onRetry,
}: {
  retryAt: number
  onRetry: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const left = (): number => Math.max(0, Math.ceil((retryAt - Date.now()) / 1000))
  const [seconds, setSeconds] = useState(left)
  const [total] = useState(left)
  // biome-ignore lint/correctness/useExhaustiveDependencies: left reads retryAt, which never changes for a mounted wait.
  useEffect(() => {
    const id = setInterval(() => setSeconds(left()), 1000)
    return () => clearInterval(id)
  }, [])
  const label = tr('editor.discogsWait', { seconds })
  const circumference = 2 * Math.PI * 5
  return (
    <button
      type="button"
      data-testid="discogs-wait"
      onClick={onRetry}
      aria-label={label}
      className="press relative flex items-center gap-1.5 rounded-md px-1.5 py-1 text-label text-fg-faint transition-colors hover:bg-[var(--color-hover)] hover:text-fg"
    >
      <svg viewBox="0 0 12 12" className="h-3 w-3 shrink-0 -rotate-90" aria-hidden="true">
        <circle cx="6" cy="6" r="5" fill="none" stroke="var(--color-line)" strokeWidth="2" />
        <circle
          cx="6"
          cy="6"
          r="5"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeDasharray={circumference}
          strokeDashoffset={total > 0 ? circumference * (1 - seconds / total) : circumference}
          className="text-warn"
        />
      </svg>
      <span>{tr('settings.provider.discogs')}</span>
      <span className="min-w-[5ch] font-medium text-warn tabular-nums">
        {tr('editor.waitSeconds', { seconds })}
      </span>
      <Tooltip label={label} />
    </button>
  )
}

function ResultThumb({ src }: { src: string | undefined }): React.JSX.Element {
  const [failed, setFailed] = useState(false)
  if (!src || failed)
    return (
      <div
        data-testid="result-thumb-empty"
        className="h-[30px] w-[30px] shrink-0 rounded-md bg-[var(--color-panel-2)]"
      />
    )
  return (
    <img
      data-testid="result-thumb"
      src={src}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
      className="h-[30px] w-[30px] shrink-0 rounded-md object-cover outline outline-1 -outline-offset-1 outline-on-scrim/10"
    />
  )
}

function SkeletonRows({ testid, count }: { testid: string; count: number }): React.JSX.Element {
  return (
    <div data-testid={testid} aria-hidden="true">
      {[0, 1, 2, 3].slice(0, count).map((i) => (
        <div key={i} data-testid="skeleton-row" className="px-1.5 pt-0.5">
          <div className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 compact:py-1">
            <span className="skeleton-sweep h-[30px] w-[30px] shrink-0 rounded-md bg-[var(--color-panel-2)]" />
            <span className="min-w-0 flex-1">
              {/* The bar has no text, so the line box is set by hand to the card title's
                  text-sm leading-snug (1.375em), or the skeleton ends shorter than the card. */}
              <span className="flex h-[1.375em] items-center text-sm">
                <span className="skeleton-sweep h-3 w-3/4 rounded bg-[var(--color-panel-2)]" />
              </span>
              <span className="mt-0.5 flex h-4 items-center">
                <span className="skeleton-sweep h-2.5 w-1/2 rounded bg-[var(--color-panel-2)]" />
              </span>
              {/* A Discogs card, the usual best match, carries the pressing line too: shaped
                  like it, the best-match slot keeps its height when the pick lands. */}
              <span className="mt-px flex h-4 items-center">
                <span className="skeleton-sweep h-2.5 w-2/5 rounded bg-[var(--color-panel-2)]" />
              </span>
            </span>
          </div>
        </div>
      ))}
    </div>
  )
}

function CollapsibleTracks({
  open,
  children,
}: {
  open: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const lastContent = useRef<React.ReactNode>(null)
  if (open && children) lastContent.current = children
  const inner = useRef<HTMLDivElement>(null)
  // Enter on a result unfolds it on the next frame: a keystroke gets no grow.
  const keyed = useKeyedChange(open)

  // Al plegar, el contenido sigue montado para que la animación de cierre no parpadee, y
  // `inert` lo saca del tabulador: si no, el Tab entra en pistas invisibles. `inert` no
  // mueve el foco que ya estuviera dentro — lo deja huérfano en el body — así que lo
  // devolvemos al botón de la tarjeta, que comparte contenedor con este colapsable y es
  // donde el usuario acaba de pulsar para cerrar.
  useEffect(() => {
    if (open) return
    if (!inner.current?.contains(document.activeElement)) return
    // El botón de ESTA tarjeta, acotando la búsqueda a su contenedor: buscarlo desde un
    // ancestro más alto devolvía el primer resultado de toda la lista, y entonces cada ↓
    // por los resultados rebotaba al primer álbum.
    const card = inner.current
      .closest('[data-testid="result-card"]')
      ?.querySelector('[data-testid="discogs-result"]')
    if (card instanceof HTMLElement) card.focus()
  }, [open])

  return (
    <div
      data-testid="discogs-tracks-collapse"
      data-bare={keyed}
      className={`grid ${keyed ? 'transition-none' : 'transition-[grid-template-rows] duration-240 ease-standard motion-reduce:transition-none'} ${
        open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
      }`}
    >
      <div
        ref={inner}
        inert={!open}
        className={`overflow-hidden ${keyed ? 'transition-none' : 'transition-opacity duration-240'} ${
          open ? 'opacity-100' : 'opacity-0'
        }`}
      >
        {open ? children : lastContent.current}
      </div>
    </div>
  )
}

function TrackSkeleton(): React.JSX.Element {
  const widths = ['62%', '48%', '70%']
  return (
    <div aria-hidden="true">
      {widths.map((w) => (
        <div key={w} className="flex items-center gap-3 py-1.5 pr-3 pl-4">
          <span className="skeleton-sweep h-3 w-6 shrink-0 rounded bg-[var(--color-panel-2)]" />
          <span
            className="skeleton-sweep h-3 rounded bg-[var(--color-panel-2)]"
            style={{ width: w }}
          />
        </div>
      ))}
    </div>
  )
}

// Heads the last applied album, pinned above the results.
function SectionLabel({ label, testid }: { label: string; testid?: string }): React.JSX.Element {
  return (
    <p
      data-testid={testid}
      className="px-3 pt-2 pb-0.5 text-label font-semibold uppercase tracking-wide text-fg-faint"
    >
      {label}
    </p>
  )
}
