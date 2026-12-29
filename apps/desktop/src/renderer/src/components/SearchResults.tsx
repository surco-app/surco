import { Loader2, SearchX, Sparkles } from 'lucide-react'
import type React from 'react'
import { useEffect, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import type { SearchProviderId, SearchResult } from '../../../shared/types'
import type { DiscogsBrowser } from '../hooks/useDiscogsBrowser'
import { resultIdentity, resultPressing } from '../lib/release'
import { Tooltip } from './Tooltip'

// What a release search shows, shared by the results column and by the window that splits a
// recorded side: a result's own lines, the waiting rows and the notices around a list.

const MORE_PILL =
  'press rounded-full border border-dashed border-[var(--color-line-strong)] px-3 py-1 text-label font-medium text-[var(--color-accent)] transition-colors hover:bg-[var(--color-hover)]'

// A thumbnail that fails to load (a MusicBrainz release without Cover Art Archive art
// answers 404, archive.org sometimes 500s) falls back to the empty slot instead of the
// browser's broken-image glyph, which reads as an app fault.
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

// A result's cover and lines, for the button of whichever list shows it.
export function ResultSummary({
  result: r,
  mark,
}: {
  result: SearchResult
  // The sparkle of the release the search itself would open.
  mark?: 'best' | 'suggested'
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  // Both empty for every Bandcamp row — its search returns no year, label or
  // catalogue — so each span is dropped rather than rendered blank, and the row
  // keeps its one-line height instead of paying for a line that says nothing.
  const identity = resultIdentity(r)
  const pressing = resultPressing(r)
  return (
    <>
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
          {mark && (
            // role="img" with the word as its name: the tooltip only answers a
            // pointer, and the name joins the row's so a screen reader hears
            // which release is suggested.
            <span
              data-testid="result-suggested"
              role="img"
              aria-label={tr(mark === 'best' ? 'editor.bestMatch' : 'editor.matchSuggested')}
              className="group/dot relative flex shrink-0 text-[var(--color-accent)]"
            >
              <Sparkles className="h-3 w-3" aria-hidden="true" />
              <Tooltip
                label={tr(mark === 'best' ? 'editor.bestMatch' : 'editor.matchSuggested')}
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
            <span className="min-w-0 truncate text-label text-fg-muted leading-4">{identity}</span>
          )}
        </span>
        {/* The pressing goes on its own line: with the country appended, all five
           facts overflowed one line for 19% of results and the ellipsis ate the
           country — the field that separates a UK 12" from its German repress.
           Only rendered when there is a pressing to describe, so a Bandcamp or
           Deezer row stays the same height it was. */}
        {pressing && (
          <span className="mt-px flex min-w-0 items-center">
            <span className="min-w-0 truncate text-label text-fg-muted leading-4">{pressing}</span>
          </span>
        )}
      </span>
    </>
  )
}

// Placeholder rows shaped like a result row, for a search with rows still to come, so the
// list never pops into an area that looked idle. The side padding adds up the card's own
// (its wrapper and its button) so the placeholder thumbnail lines up with the real ones.
export function SkeletonRows({
  testid,
  count,
}: {
  testid: string
  count: number
}): React.JSX.Element {
  return (
    <div data-testid={testid} aria-hidden="true">
      {[0, 1, 2, 3].slice(0, count).map((i) => (
        <div key={i} data-testid="skeleton-row" className="px-2 pt-0.5">
          <div className="flex items-center gap-2.5 rounded-lg px-2 py-2 compact:py-1">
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

// The seconds until the panel asks Discogs again after a rate limit, on a ring that empties
// with them. Amber reads as a wait, not a failure; a click asks at once. Remounted per wait
// (keyed on retryAt) so the ring starts full each time.
export function DiscogsWait({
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

export function MorePill({
  testid,
  label,
  onClick,
}: {
  testid: string
  label: string
  onClick: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  return (
    <div className="flex justify-center px-1.5 pt-1.5 pb-0.5">
      <button
        type="button"
        data-testid={testid}
        onClick={onClick}
        aria-label={label}
        className={`relative ${MORE_PILL}`}
      >
        {tr('editor.showMore')}
        <Tooltip label={label} />
      </button>
    </div>
  )
}

// What answered after the list showed waits at the foot of the list, where "Still
// searching" stood, so its arrival moves no row; showing it is the user's own click.
export function HeldResults({
  held,
  onShow,
}: {
  held: DiscogsBrowser['held']
  onShow: () => void
}): React.JSX.Element | null {
  const { t: tr } = useTranslation()
  if (held.count === 0) return null
  return (
    <MorePill
      testid="discogs-held"
      label={tr('editor.heldResults', {
        count: held.count,
        providers: held.providers.map((p) => tr(`settings.provider.${p}`)).join(', '),
      })}
      onClick={onShow}
    />
  )
}

// Settings can leave every catalog off; there is then nowhere to name. One that did not
// answer has its own notice under this: nothing is known of what it has.
export function noResultsText(
  tr: (key: string, values?: Record<string, string>) => string,
  catalogs: readonly SearchProviderId[],
  failed: readonly SearchProviderId[],
): string {
  const providers = catalogs
    .filter((p) => !failed.includes(p))
    .map((p) => tr(`settings.provider.${p}`))
    .join(', ')
  return providers ? tr('editor.noResultsInCatalogs', { providers }) : tr('editor.noResults')
}

export function NoResults({ text }: { text: string }): React.JSX.Element {
  return (
    <div
      data-testid="discogs-no-results"
      className="flex flex-col items-center justify-center gap-2 px-6 pt-12 text-center text-xs text-fg-dim"
    >
      <SearchX className="h-5 w-5 text-fg-faint" aria-hidden="true" />
      {text}
    </div>
  )
}

// The late notices of a search, at the foot of its list so none pushes a row.
export function SearchNotices({
  browser,
  listed,
  tokenMissing,
  onRetry,
  onOpenSettings,
}: {
  browser: DiscogsBrowser
  // Whether the list has rows: with none, the waits take the place of the list itself.
  listed: boolean
  tokenMissing: boolean
  onRetry: () => void
  // Left out by a window that Settings would open behind: the tip is then words alone.
  onOpenSettings?: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const { discogsRetryAt, pendingProviders, error, failedSources, discogsRateLimited } = browser
  const pendingLabel = tr('editor.stillSearching', {
    providers: pendingProviders.map((p) => tr(`settings.provider.${p}`)).join(', '),
  })
  return (
    <>
      {/* Discogs refused for now and asks again on its own: it takes the place the
         "still searching" line holds, which a settled search never shows. */}
      {listed && discogsRetryAt !== null && (
        <div className="px-2.5 py-1">
          <DiscogsWait key={discogsRetryAt} retryAt={discogsRetryAt} onRetry={onRetry} />
        </div>
      )}
      {/* A catalog still searching: its rows will wait behind the button, not land here,
         so the panel shows a spinner instead of drawing rows that will not come; the
         catalogs are named on hover. */}
      {listed && pendingProviders.length > 0 && (
        <div className="px-2.5 py-1">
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
        <p role="alert" className="px-4 py-1 text-xs text-danger">
          {error}{' '}
          <button
            type="button"
            data-testid="discogs-retry"
            onClick={onRetry}
            className="press underline underline-offset-2 hover:no-underline"
          >
            {tr('editor.retry')}
          </button>
        </p>
      )}
      {failedSources.length > 0 && (
        <p data-testid="discogs-failed-sources" className="px-4 py-1 text-xs text-fg-muted">
          {tr('editor.sourcesFailed', {
            providers: failedSources.map((p) => tr(`settings.provider.${p}`)).join(', '),
          })}{' '}
          <button
            type="button"
            data-testid="discogs-retry-failed"
            onClick={onRetry}
            className="press underline underline-offset-2 hover:no-underline"
          >
            {tr('editor.retry')}
          </button>
        </p>
      )}
      {tokenMissing && discogsRateLimited && (
        <p data-testid="discogs-token-tip" className="px-4 py-1 text-xs text-fg-muted">
          <Trans
            i18nKey="editor.tokenTip"
            components={[
              onOpenSettings ? (
                <button
                  key="settings"
                  type="button"
                  onClick={onOpenSettings}
                  className="underline underline-offset-2 hover:no-underline"
                />
              ) : (
                <span key="settings" />
              ),
            ]}
          />
        </p>
      )}
    </>
  )
}
