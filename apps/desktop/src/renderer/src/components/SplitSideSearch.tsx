import { Loader2 } from 'lucide-react'
import type React from 'react'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SearchResult } from '../../../shared/types'
import { useDiscogsBrowser } from '../hooks/useDiscogsBrowser'
import { useScrollAffordance } from '../hooks/useScrollAffordance'
import { lastInputWasKeyboard } from '../lib/inputModality'
import { menuStep } from '../lib/menuStep'
import { useAppSettings } from '../lib/settingsContext'
import { WINDOW_SCROLL } from '../lib/windowScroll'
import type { TrackItem } from '../types'
import { ScrollFade } from './ScrollFade'
import { SearchInput } from './SearchInput'
import {
  DiscogsWait,
  HeldResults,
  NoResults,
  noResultsText,
  ResultSummary,
  SearchNotices,
  SkeletonRows,
} from './SearchResults'

export interface SideSearch {
  query: string
  typed: boolean
}

const keyOf = ({ provider, id }: SearchResult): string => `${provider}:${id}`

// Finds the release a recorded side belongs to, with the settings of the results column.
// Mounted only while it is open, so that opening the window alone asks no catalog anything.
export function SplitSideSearch({
  track,
  search,
  loading,
  className,
  onSearch,
  onPick,
}: {
  track: TrackItem
  // What the field said the last time, kept by the window: the recording's own search is the
  // results column's and is left as it was.
  search: SideSearch
  // The result whose release is on its way.
  loading: SearchResult | null
  className: string
  onSearch: (search: SideSearch) => void
  onPick: (result: SearchResult) => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const {
    searchProviders,
    discogsMaxResults,
    titleFormat,
    searchIgnoreWords,
    searchByAlbumFirst,
    discogsFormats,
    discogsToken,
  } = useAppSettings()
  // The recording is a side and not a song: its title would rank the songs called like it
  // first and open their releases one by one to look for it, and its own stored release
  // would push the search aside. The id of its own keeps those answers out of the column.
  const [item] = useState(
    (): TrackItem => ({
      ...track,
      id: `split:${track.id}`,
      query: search.query,
      queryTyped: search.typed,
      loadingMeta: false,
      meta: { ...track.meta, title: '', discogsReleaseId: undefined },
    }),
  )
  const cleanup = useMemo(
    () => ({ titleFormat, ignoreWords: searchIgnoreWords }),
    [titleFormat, searchIgnoreWords],
  )
  const browser = useDiscogsBrowser(
    item,
    tr,
    undefined,
    searchProviders,
    discogsMaxResults,
    cleanup,
    searchByAlbumFirst,
    discogsFormats,
  )
  const { results, busy, searchPending, noResults, discogsRetryAt } = browser
  const listed = results.length > 0
  const waiting = (busy || searchPending) && !listed

  const fieldRef = useRef<HTMLInputElement>(null)
  const { ref: listRef, moreBelow } = useScrollAffordance([results, waiting, browser.held])
  useLayoutEffect(() => {
    fieldRef.current?.focus()
    fieldRef.current?.select()
  }, [])
  // The button pressed goes away with the failure it answers.
  function retry(): void {
    browser.retrySearch()
    if (lastInputWasKeyboard()) fieldRef.current?.focus()
  }
  function write(query: string): void {
    browser.setQuery(query)
    onSearch({ query, typed: true })
  }
  const rows = (): HTMLElement[] =>
    Array.from(
      listRef.current?.querySelectorAll<HTMLElement>('[data-testid="split-side-result"]') ?? [],
    )
  function onListKey(e: React.KeyboardEvent): void {
    const all = rows()
    const at = all.indexOf(document.activeElement as HTMLElement)
    if (at < 0) return
    if (e.key === 'ArrowUp' && at === 0) {
      e.preventDefault()
      fieldRef.current?.focus()
      return
    }
    const next =
      e.key === 'ArrowDown' ? Math.min(at + 1, all.length - 1) : menuStep(e.key, at, all.length)
    if (next === null) return
    e.preventDefault()
    all[next].focus()
  }

  const empty = noResultsText(tr, searchProviders)
  return (
    <div data-testid="split-side-search" className={`flex flex-col ${className}`}>
      <SearchInput
        testid="split-side-query"
        value={browser.query}
        inputRef={fieldRef}
        placeholder={tr('editor.searchPlaceholder')}
        ariaLabel={tr('editor.searchPlaceholder')}
        clearLabel={tr('editor.searchClear')}
        onChange={write}
        onClear={() => write('')}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter') browser.doSearch()
          if (e.key !== 'ArrowDown') return
          e.preventDefault()
          rows()[0]?.focus()
        }}
        className="mt-2 mb-1 shrink-0"
      />
      <p role="status" className="sr-only">
        {waiting
          ? tr('editor.searching')
          : noResults
            ? empty
            : listed
              ? tr('editor.resultsCount', { count: results.length })
              : ''}
      </p>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrows walk the result buttons inside, which keep their own Enter, Space and Tab */}
      <div
        ref={listRef}
        data-testid="split-side-results"
        onKeyDown={onListKey}
        className={`flex-1 ${WINDOW_SCROLL}`}
      >
        {/* The rows carry the results column's own side padding, which this window does not want. */}
        <div className="-mx-1.5">
          {waiting ? (
            <SkeletonRows testid="split-side-searching" count={3} />
          ) : discogsRetryAt !== null && !listed ? (
            <div className="flex justify-center px-6 pt-12">
              <DiscogsWait key={discogsRetryAt} retryAt={discogsRetryAt} onRetry={retry} />
            </div>
          ) : noResults ? (
            <NoResults text={empty} />
          ) : (
            <>
              {results.map((result) => {
                const opening = loading !== null && keyOf(loading) === keyOf(result)
                return (
                  <div key={keyOf(result)} className="px-1.5 pt-0.5">
                    <button
                      type="button"
                      data-testid="split-side-result"
                      data-list-row
                      aria-busy={opening || undefined}
                      onClick={() => onPick(result)}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-[var(--color-hover)]/85 focus-visible:bg-[var(--color-row-selected)] focus-visible:shadow-none focus-visible:outline-none"
                    >
                      <ResultSummary result={result} />
                      <span className="h-4 w-4 shrink-0">
                        {opening && (
                          <Loader2
                            className="h-4 w-4 animate-spin text-fg-faint motion-reduce:animate-none"
                            aria-hidden="true"
                          />
                        )}
                      </span>
                    </button>
                  </div>
                )
              })}
              <HeldResults
                held={browser.held}
                onShow={() => {
                  browser.showHeld()
                  // Its button goes away with the press.
                  if (lastInputWasKeyboard()) rows()[0]?.focus()
                }}
              />
            </>
          )}
          <SearchNotices
            browser={browser}
            listed={listed}
            tokenMissing={discogsToken === ''}
            onRetry={retry}
          />
        </div>
      </div>
      <ScrollFade testid="split-side-results-fade" show={moreBelow} />
    </div>
  )
}
