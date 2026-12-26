import { Sparkles, X } from 'lucide-react'
import type React from 'react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PairSuggestion } from '../../../shared/matchingSuggestions'
import type { CollectionTrack } from '../../../shared/types'
import { useFocusAfterRemoval } from '../hooks/useFocusAfterRemoval'
import { SectionBody } from './SectionBody'
import { MatchingIcon } from './SourceIcons'
import { Tooltip } from './Tooltip'

const STEP = 3

const DOT = 'h-[7px] w-[7px] shrink-0 rounded-full border-[1.5px] border-[var(--color-accent)]'

export function TrackLine({ track }: { track: CollectionTrack }): React.JSX.Element {
  return (
    <span className="block min-w-0 compact:flex compact:items-baseline compact:gap-1.5">
      <span className="block truncate text-sm font-medium text-fg compact:min-w-[3ch]">
        {track.title}
      </span>
      <span className="block truncate text-xs text-fg-dim compact:min-w-0 compact:flex-1">
        {track.artist}
      </span>
    </span>
  )
}

// The count and the two buttons of a suggested pair, the same in the list as in the editor.
// Walked from the editor's search, the match button is the row's one stop and Delete on it
// dismisses, as it removes a partner there.
export function SuggestionActions({
  times,
  names,
  walked = false,
  play,
  onDismiss,
  onMatch,
}: {
  times: number
  names: string
  walked?: boolean
  // Seen in the place of the count while the row is pointed at: a place of its own, empty the
  // rest of the time, left the name of a narrow row with four letters.
  play?: React.ReactNode
  onDismiss: (el: HTMLElement) => void
  onMatch: (el: HTMLElement) => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  return (
    <span className="flex items-center gap-0.5">
      <span className="mr-0.5 grid items-center justify-items-end">
        <span
          data-testid="matching-suggestion-times"
          className={`col-start-1 row-start-1 min-w-[22px] text-right text-xs tabular-nums text-fg-dim ${
            play ? 'group-focus-within/row:opacity-0 group-hover/row:opacity-0' : ''
          }`}
        >
          <span aria-hidden="true">{times}×</span>
          <span className="sr-only">{tr('sources.matchingTimes', { count: times })}</span>
        </span>
        {play}
      </span>
      <button
        type="button"
        data-testid="matching-suggestion-dismiss"
        tabIndex={walked ? -1 : undefined}
        onClick={(e) => onDismiss(e.currentTarget)}
        aria-label={`${tr('sources.matchingDismiss')} · ${names}`}
        className="press relative flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-fg-dim opacity-0 hover:bg-[var(--color-hover)] hover:text-fg focus-visible:opacity-100 group-focus-within/row:opacity-100 group-hover/row:opacity-100"
      >
        <X className="h-3 w-3" aria-hidden="true" />
        <Tooltip label={tr('sources.matchingDismiss')} />
      </button>
      <button
        type="button"
        data-testid="matching-suggestion-match"
        data-matching-stop={walked ? 'suggested' : undefined}
        tabIndex={walked ? -1 : undefined}
        onClick={(e) => onMatch(e.currentTarget)}
        onKeyDown={
          walked
            ? (e) => {
                if (e.key !== 'Delete' && e.key !== 'Backspace') return
                e.preventDefault()
                e.stopPropagation()
                onDismiss(e.currentTarget)
              }
            : undefined
        }
        aria-label={`${tr('trackList.context.matching')} · ${names}`}
        className="press relative ml-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-transparent text-[var(--color-accent)] group-hover/row:border-[var(--color-accent)]/60 hover:bg-[var(--color-accent)] hover:text-[var(--color-on-accent)] focus-visible:border-[var(--color-accent)]/60"
      >
        <MatchingIcon size={15} />
        <Tooltip label={tr('trackList.context.matching')} />
      </button>
    </span>
  )
}

export function nameable(
  suggestions: readonly PairSuggestion[],
  tracks: ReadonlyMap<string, CollectionTrack>,
): PairSuggestion[] {
  return suggestions.filter((s) => tracks.has(s.pair[0]) && tracks.has(s.pair[1]))
}

function PairLines({
  first,
  second,
  onTry,
}: {
  first: CollectionTrack
  second: CollectionTrack
  onTry?: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const lines = (
    <>
      <span
        aria-hidden="true"
        className="flex flex-col items-center self-stretch pt-[6.5px] pb-[22.5px] compact:pb-[6.5px]"
      >
        <span className={DOT} />
        <span className="my-0.5 w-[1.5px] flex-1 bg-[var(--color-accent)]/45" />
        <span className={DOT} />
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <TrackLine track={first} />
        <TrackLine track={second} />
      </span>
    </>
  )
  if (!onTry) return lines
  return (
    <button
      type="button"
      data-testid="matching-suggestion-try"
      aria-label={`${tr('sources.matchingLoadDecks')} · ${first.title} · ${second.title}`}
      onClick={onTry}
      className="press col-span-2 grid grid-cols-subgrid items-center rounded-md text-left"
    >
      {lines}
    </button>
  )
}

export function MatchingSuggestionsToggle({
  open,
  disabled = false,
  pending = false,
  onToggle,
}: {
  open: boolean
  disabled?: boolean
  // No suggestions yet: they load after the list, so the toggle's place is held until then and
  // its arrival never pushes the list's buttons onto a second line.
  pending?: boolean
  onToggle: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  if (pending)
    return (
      <span
        data-testid="matching-suggestions-toggle-place"
        aria-hidden="true"
        className="w-8 shrink-0"
      />
    )
  return (
    <button
      type="button"
      data-testid="matching-suggestions-toggle"
      aria-pressed={open}
      aria-label={tr('sources.matchingSuggested')}
      disabled={disabled}
      onClick={onToggle}
      className="press relative flex h-8 w-8 compact:h-7 shrink-0 items-center justify-center rounded-md text-fg-faint outline-none transition-colors hover:bg-[var(--color-hover)] hover:text-fg disabled:opacity-40 aria-pressed:bg-[var(--color-accent-soft)] aria-pressed:text-[var(--color-accent)]"
    >
      <Sparkles className="h-4 w-4" aria-hidden="true" />
      <Tooltip label={tr('sources.matchingSuggested')} />
    </button>
  )
}

export function MatchingSuggestions({
  suggestions,
  tracks,
  open,
  onMatch,
  onDismiss,
  onFocusList,
  onTry,
  canTry = () => true,
}: {
  suggestions: readonly PairSuggestion[]
  tracks: ReadonlyMap<string, CollectionTrack>
  open: boolean
  onMatch: (suggestion: PairSuggestion) => void
  onDismiss: (suggestion: PairSuggestion) => void
  onFocusList: () => void
  // Only in the player, where there are decks to hear the pair on.
  onTry?: (suggestion: PairSuggestion) => void
  canTry?: (suggestion: PairSuggestion) => boolean
}): React.JSX.Element | null {
  const { t: tr } = useTranslation()
  const [shown, setShown] = useState(STEP)
  const named = nameable(suggestions, tracks)
  const sectionRef = useRef<HTMLElement>(null)
  const sameAs = (testId: string) =>
    Array.from(sectionRef.current?.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`) ?? [])
  // Pairing or dismissing from the keyboard hands the focus to the same button of the row
  // that took its place, so a run of rows goes by on the keyboard, or the one before it, and
  // with no row left to the list, never the page.
  const handoff = useFocusAfterRemoval(
    named
      .slice(0, shown)
      .map((s) => s.pair.join('|'))
      .join(' '),
    (index, testId) => {
      const same = sameAs(testId)
      const next = same[index] ?? same[index - 1]
      if (next) next.focus()
      else onFocusList()
    },
  )
  function markLeaving(el: HTMLElement): void {
    const testId = el.dataset.testid as string
    handoff.mark(el, sameAs(testId), testId)
  }
  if (named.length === 0) return null
  return (
    <SectionBody open={open}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: only listens for the focus moving on among its rows */}
      <section
        ref={sectionRef}
        onFocus={handoff.forget}
        data-testid="matching-suggestions"
        className="mx-3 mb-2 flex flex-col border-b border-[var(--color-line)] pb-1.5"
      >
        <h2 className="px-2.5 py-1 text-xs font-medium text-fg-dim">
          {tr('sources.matchingSuggested')}
        </h2>
        <div className="flex flex-col gap-0.5 pt-1">
          {named.slice(0, shown).map((s) => (
            <div
              key={s.pair.join('|')}
              data-testid="matching-suggestion"
              className="group/row grid grid-cols-[14px_minmax(0,1fr)_auto] items-center gap-x-2.5 rounded-lg py-1.5 pr-1.5 pl-2.5 hover:bg-[var(--color-hover)]/85"
            >
              <PairLines
                first={tracks.get(s.pair[0]) as CollectionTrack}
                second={tracks.get(s.pair[1]) as CollectionTrack}
                onTry={onTry && canTry(s) ? () => onTry(s) : undefined}
              />
              <SuggestionActions
                times={s.times}
                names={`${(tracks.get(s.pair[0]) as CollectionTrack).title} · ${(tracks.get(s.pair[1]) as CollectionTrack).title}`}
                onDismiss={(el) => {
                  markLeaving(el)
                  onDismiss(s)
                }}
                onMatch={(el) => {
                  markLeaving(el)
                  onMatch(s)
                }}
              />
            </div>
          ))}
          {shown < named.length && (
            <button
              type="button"
              data-testid="matching-suggestions-more"
              onClick={() => setShown((n) => n + STEP)}
              className="press ml-6.5 self-start rounded-md px-2 py-1 text-xs text-[var(--color-accent)] hover:bg-[var(--color-hover)]"
            >
              {tr('sources.matchingMore')}
            </button>
          )}
        </div>
      </section>
    </SectionBody>
  )
}
