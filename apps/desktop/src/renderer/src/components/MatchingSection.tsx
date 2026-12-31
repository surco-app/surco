import { Clock, Play, Search, X } from 'lucide-react'
import type React from 'react'
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { keyIn } from '../../../shared/camelot'
import type { PairSuggestion } from '../../../shared/matchingSuggestions'
import type { CollectionTrack } from '../../../shared/types'
import { useFocusAfterRemoval } from '../hooks/useFocusAfterRemoval'
import { useKeyedChange } from '../hooks/useKeyedChange'
import { FLOAT_SURFACE } from '../lib/floatSurface'
import { lastInputWasKeyboard } from '../lib/inputModality'
import { LAYER } from '../lib/layers'
import type { MatchingPartner } from '../lib/matchingPartners'
import { menuItems, menuStep } from '../lib/menuStep'
import { foldText } from '../lib/normalizeText'
import { useAppSettings } from '../lib/settingsContext'
import { PILL_TEXT } from './ListRow'
import { SuggestionActions, TrackLine } from './MatchingSuggestions'
import { type MenuPlacement, placeMenu } from './menuPlacement'
import { SectionBody } from './SectionBody'
import { SectionHeader } from './SectionHeader'
import { SECTION_ROOT } from './SectionStrip'
import { MatchingIcon } from './SourceIcons'
import { Tooltip } from './Tooltip'

const RESULTS = 8

const STOP = '[data-matching-stop]'

// The rows sit in an overflow-hidden list that cuts the ring drawn outside them.
const INSET_RING = 'focus-visible:shadow-[inset_0_0_0_2px_var(--color-accent)]'

function TryButton({
  track,
  onTry,
}: {
  track: CollectionTrack
  onTry: (track: CollectionTrack) => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const label = tr('editor.matchingMix')
  return (
    <button
      type="button"
      data-testid="matching-mix"
      tabIndex={-1}
      onClick={() => onTry(track)}
      aria-label={`${label} · ${track.title}`}
      className="press relative col-start-1 row-start-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-fg-dim opacity-0 hover:bg-[var(--color-hover)] hover:text-fg focus-visible:opacity-100 group-focus-within/row:opacity-100 group-hover/row:opacity-100"
    >
      <Play size={13} fill="currentColor" aria-hidden="true" />
      <Tooltip label={label} />
    </button>
  )
}

function searchCollection(
  collection: readonly CollectionTrack[],
  query: string,
  skip: ReadonlySet<string>,
): CollectionTrack[] {
  const words = foldText(query).split(' ').filter(Boolean)
  if (words.length === 0) return []
  const found: CollectionTrack[] = []
  for (const track of collection) {
    if (track.path === null || skip.has(track.contentId.normalize('NFC'))) continue
    const text = foldText(`${track.artist} ${track.title}`)
    if (!words.every((w) => text.includes(w))) continue
    found.push(track)
    if (found.length === RESULTS) break
  }
  return found
}

export function MatchingSection({
  partners,
  program,
  selfIds,
  collection,
  pairsRead,
  suggested = [],
  onLeave,
  onTry,
  onPick,
  onRemove,
  onAdd,
  onDismiss,
  pairSelection,
  open,
  onToggle,
}: {
  partners: MatchingPartner[]
  program: string
  selfIds: readonly string[]
  collection: readonly CollectionTrack[] | undefined
  // Until then an empty list of partners is not yet a track without any.
  pairsRead: boolean
  suggested?: readonly (PairSuggestion & { track: CollectionTrack })[]
  // Set while a Similar to view is open: Esc in the empty search leaves it, the step after
  // Esc from a row brought the focus back to the search.
  onLeave?: () => void
  // Hears a suggested pair in the player, against the track in the editor.
  onTry?: (track: CollectionTrack) => void
  onPick: (partner: MatchingPartner) => void
  onRemove: (partner: MatchingPartner) => void
  onAdd: (track: CollectionTrack) => void
  onDismiss: (suggestion: PairSuggestion) => void
  // With several tracks selected: how many, and the pairing of them among themselves, null
  // when it would change nothing; `paired` tells that it is because they are paired already.
  pairSelection?: { count: number; onPair: (() => void) | null; paired: boolean }
  open: boolean
  onToggle: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const { keyNotation } = useAppSettings()
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLDivElement>(null)
  const skip = useMemo(
    () =>
      new Set([...selfIds, ...partners.map((p) => p.contentId)].map((id) => id.normalize('NFC'))),
    [selfIds, partners],
  )
  const results = useMemo(
    () => (collection ? searchCollection(collection, query, skip) : []),
    [query, collection, skip],
  )
  const inputRef = useRef<HTMLInputElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const resultsRef = useRef<HTMLDivElement>(null)
  const resultsId = useId()
  const rowsOf = (kind: string) => menuItems(bodyRef.current, `[data-matching-stop="${kind}"]`)
  // A row gone from the keyboard hands the focus to the row of its kind that took its place,
  // the one before it, or the search.
  const handoff = useFocusAfterRemoval(
    [...partners.map((p) => p.contentId), '|', ...suggested.map((s) => s.track.contentId)].join(
      ' ',
    ),
    (index, kind) => {
      const rows = rowsOf(kind)
      ;(rows[index] ?? rows[index - 1] ?? inputRef.current)?.focus()
    },
  )
  function markLeaving(from: HTMLElement): void {
    const el = from.closest('[data-matching-row]')?.querySelector<HTMLElement>(STOP)
    const kind = el?.dataset.matchingStop
    if (el && kind) handoff.mark(el, rowsOf(kind), kind)
  }
  // The search is the section's one Tab stop, as each field of the editor is; what it lists
  // is walked with the arrows from it: the results while something is typed, otherwise the
  // partners and then the suggestions.
  function stops(): HTMLElement[] {
    return menuItems(query === '' ? bodyRef.current : resultsRef.current, STOP)
  }
  function onStopKeyDown(e: React.KeyboardEvent<HTMLElement>): void {
    const stop = e.target as HTMLElement
    if (!stop.matches(STOP) || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return
    const items = stops()
    const current = items.indexOf(stop)
    const next =
      e.key === 'Escape' || (e.key === 'ArrowUp' && current === 0)
        ? inputRef.current
        : e.key === 'Enter'
          ? stop
          : items[menuStep(e.key, current, items.length) ?? -1]
    if (!next) return
    e.preventDefault()
    e.stopPropagation()
    if (e.key === 'Enter') stop.click()
    else next.focus()
  }
  function inSearch(target: EventTarget | null): boolean {
    return (
      target instanceof Node &&
      !!(searchRef.current?.contains(target) || resultsRef.current?.contains(target))
    )
  }
  // Fixed to the window, since the scrolling editor would cut them, so they are placed again
  // as the field moves under them. Out of the scroller's sight there is no field to hang from.
  const listed = open && results.length > 0
  const listedKeyed = useKeyedChange(listed)
  const [pos, setPos] = useState<MenuPlacement | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: each keystroke measures again, since the editor may have grown above the field
  useLayoutEffect(() => {
    if (!listed) return
    const field = inputRef.current?.closest('label')
    if (!field) return
    const place = (): void => setPos(placeMenu(field.getBoundingClientRect()))
    place()
    const onScroll = (e: Event): void => {
      if (!(e.target instanceof Node) || !e.target.contains(field)) return
      const at = field.getBoundingClientRect()
      const seen = e.target instanceof Element ? e.target.getBoundingClientRect() : null
      if (seen && (at.bottom <= seen.top || at.top >= seen.bottom)) setQuery('')
      else place()
    }
    const onPointerDown = (e: PointerEvent): void => {
      if (!inSearch(e.target)) setQuery('')
    }
    window.addEventListener('resize', place)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('pointerdown', onPointerDown, true)
    }
  }, [listed, query])
  // Which tracks it goes with, not how many: counters are kept to playlist track counts.
  const summary = pairSelection
    ? pairSelection.paired
      ? tr('editor.matchingPairedAll')
      : undefined
    : partners.length > 0
      ? partners.map((p) => p.title).join(' · ')
      : pairsRead
        ? tr('editor.matchingNone')
        : undefined
  function pickResult(track: CollectionTrack): void {
    setQuery('')
    onAdd(track)
    if (lastInputWasKeyboard()) inputRef.current?.focus()
  }
  return (
    <div data-testid="matching-section" className={SECTION_ROOT}>
      <SectionHeader
        sectionId="matching"
        title={tr('editor.matchingTitle')}
        open={open}
        onToggle={onToggle}
        summary={summary}
        summaryTestId="matching-summary"
        summaryTone={pairSelection || partners.length > 0 ? undefined : 'muted'}
      />
      <SectionBody open={open}>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the keys belong to the rows inside, walked in one place */}
        <div ref={bodyRef} onKeyDown={onStopKeyDown} onFocus={handoff.forget}>
          {/* The results' blur bubbles here too, portaled as they are. ⌘Tab to another app is
              also a blur, and the DJ comes back to the search they left, as a macOS search
              field keeps it. */}
          {/* biome-ignore lint/a11y/noStaticElementInteractions: it only hears the focus leave the field and its results */}
          <div
            ref={searchRef}
            className="mt-4"
            onBlur={(e) => {
              if (document.hasFocus() && !inSearch(e.relatedTarget)) setQuery('')
            }}
          >
            <label className="flex items-center gap-2 rounded-md border border-[var(--color-input-border)] bg-[var(--color-field)] px-2.5 py-1.5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--color-accent)]">
              <Search size={14} className="shrink-0 text-fg-faint" aria-hidden="true" />
              <input
                ref={inputRef}
                data-testid="matching-search"
                role="combobox"
                aria-autocomplete="list"
                aria-controls={listed ? resultsId : undefined}
                aria-expanded={listed}
                aria-label={tr('editor.matchingSearch', { program })}
                placeholder={tr('editor.matchingSearch', { program })}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return
                  if (e.key === 'Escape' && query !== '') {
                    e.stopPropagation()
                    setQuery('')
                    return
                  }
                  if (e.key === 'Escape' && onLeave) {
                    e.preventDefault()
                    e.stopPropagation()
                    onLeave()
                    return
                  }
                  if (e.key === 'Enter' && results.length > 0) {
                    e.preventDefault()
                    e.stopPropagation()
                    pickResult(results[0])
                    return
                  }
                  // ⌥↓ stays the step to the next track, as in every field of the editor.
                  if (e.key !== 'ArrowDown' || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey)
                    return
                  const first = stops()[0]
                  if (!first) return
                  e.preventDefault()
                  e.stopPropagation()
                  first.focus()
                }}
                className="min-w-0 flex-1 bg-transparent text-sm text-fg outline-none focus-visible:shadow-none placeholder:text-fg-faint"
              />
            </label>
            {listed &&
              pos &&
              createPortal(
                <div
                  ref={resultsRef}
                  id={resultsId}
                  role="listbox"
                  // Portaled out of the column, whose ⌘[ and ⌘] must still work from a result.
                  data-shortcut-scope="editor"
                  data-testid="matching-results"
                  data-bare={listedKeyed}
                  aria-label={tr('editor.matchingSearch', { program })}
                  // A press on its scrollbar is not one that leaves the search.
                  onMouseDown={(e) => {
                    if (e.target === e.currentTarget) e.preventDefault()
                  }}
                  style={{
                    zIndex: LAYER.overlay,
                    top: pos.top,
                    bottom: pos.bottom,
                    left: pos.left,
                    width: pos.minWidth,
                    maxHeight: pos.maxHeight,
                  }}
                  className={`${FLOAT_SURFACE} animate-pop-flat fixed flex flex-col overflow-y-auto ${pos.bottom !== undefined ? 'origin-bottom' : 'origin-top'}`}
                >
                  {results.map((track) => (
                    <button
                      key={track.contentId}
                      type="button"
                      role="option"
                      aria-selected={false}
                      data-testid="matching-result"
                      data-matching-stop="result"
                      tabIndex={-1}
                      onClick={() => pickResult(track)}
                      className={`press flex w-full min-w-0 shrink-0 flex-col px-3 py-1.5 text-left hover:bg-[var(--color-hover)] ${INSET_RING}`}
                    >
                      <span className="truncate text-sm text-fg">{track.title}</span>
                      <span className="truncate text-xs text-fg-dim">{track.artist}</span>
                    </button>
                  ))}
                </div>,
                document.body,
              )}
          </div>
          {pairSelection && (
            <button
              type="button"
              data-testid="matching-pair-selection"
              data-matching-stop="pair"
              tabIndex={-1}
              aria-disabled={pairSelection.onPair === null || undefined}
              aria-label={tr('editor.matchingPairSelectionCount', {
                count: pairSelection.count,
              })}
              onClick={() => pairSelection.onPair?.()}
              className="press relative mt-3 flex items-center gap-2 rounded-md border border-[var(--color-input-border)] bg-[var(--color-field)] px-2.5 py-1 text-sm text-fg hover:bg-[var(--color-hover)] aria-disabled:opacity-40 aria-disabled:hover:bg-[var(--color-field)]"
            >
              <MatchingIcon size={14} className="shrink-0 text-[var(--color-accent)]" />
              {tr('editor.matchingPairSelection')}
              {pairSelection.paired && <Tooltip label={tr('editor.matchingPairedAll')} />}
            </button>
          )}
          {partners.length > 0 && (
            <ul className="mt-4 flex flex-col gap-px overflow-hidden rounded-lg bg-[var(--color-line)]">
              {partners.map((p) => (
                // The remove button takes the key's place under the pointer, over the row's
                // button, which spans both columns: every row ends at the edge and opens whole.
                <li
                  key={p.contentId}
                  data-matching-row
                  className="group grid grid-cols-[minmax(0,1fr)_minmax(2.75rem,auto)] items-center bg-[var(--color-panel)] hover:bg-[var(--color-hover)]"
                >
                  <button
                    type="button"
                    data-testid="matching-partner"
                    data-matching-stop="partner"
                    data-queued={p.queued}
                    tabIndex={-1}
                    onClick={() => onPick(p)}
                    onKeyDown={(e) => {
                      if (e.key !== 'Delete' && e.key !== 'Backspace') return
                      e.preventDefault()
                      e.stopPropagation()
                      markLeaving(e.currentTarget)
                      onRemove(p)
                    }}
                    className={`press col-start-1 col-end-3 row-start-1 grid grid-cols-subgrid items-center px-3 py-2 text-left ${INSET_RING}`}
                  >
                    <span className="flex min-w-0 items-center gap-3 pr-1">
                      {p.queued ? (
                        <span
                          role="img"
                          aria-label={tr('editor.matchingQueued')}
                          className="relative flex shrink-0 text-fg-dim"
                        >
                          <Clock size={14} aria-hidden="true" />
                          <Tooltip label={tr('editor.matchingQueued')} />
                        </span>
                      ) : (
                        <MatchingIcon size={14} className="shrink-0 text-[var(--color-accent)]" />
                      )}
                      <span className={`min-w-0 flex-1 ${p.queued ? 'opacity-50' : ''}`}>
                        <span className="block truncate text-sm text-fg">{p.title}</span>
                        <span className="block truncate text-xs text-fg-dim">{p.artist}</span>
                      </span>
                    </span>
                    {p.key && (
                      <span
                        data-testid="matching-partner-key"
                        className={`col-start-2 ml-2 max-w-[5.5rem] justify-self-end truncate group-focus-within:opacity-0 group-hover:opacity-0 rounded px-[5px] text-fg-dim ring-1 ring-[var(--color-line-strong)] ring-inset ${PILL_TEXT}`}
                      >
                        {keyIn(p.key, keyNotation)}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    data-testid="matching-partner-remove"
                    tabIndex={-1}
                    aria-label={`${tr('editor.matchingRemove')} · ${p.title}`}
                    onClick={(e) => {
                      markLeaving(e.currentTarget)
                      onRemove(p)
                    }}
                    className="press relative col-start-2 row-start-1 mr-3 flex h-6 w-6 justify-self-end items-center justify-center rounded-md text-fg-dim opacity-0 hover:bg-[var(--color-hover)] hover:text-fg focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                    <Tooltip label={tr('editor.matchingRemove')} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {suggested.length > 0 && (
            <div className="mt-4 flex flex-col">
              <h4 className="py-1 text-xs font-medium text-fg-dim">
                {tr('sources.matchingSuggested')}
              </h4>
              <div className="flex flex-col gap-0.5 pt-1">
                {suggested.map((s) => (
                  <div
                    key={s.track.contentId}
                    data-testid="matching-suggested"
                    data-matching-row
                    className="group/row flex items-center gap-2.5 rounded-lg py-1.5 pr-1.5 pl-3 hover:bg-[var(--color-hover)]/85"
                  >
                    <span className="min-w-0 flex-1">
                      <TrackLine track={s.track} />
                    </span>
                    <SuggestionActions
                      times={s.times}
                      names={s.track.title}
                      walked
                      play={onTry && <TryButton track={s.track} onTry={onTry} />}
                      onDismiss={(el) => {
                        markLeaving(el)
                        onDismiss(s)
                      }}
                      onMatch={(el) => {
                        markLeaving(el)
                        onAdd(s.track)
                      }}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </SectionBody>
    </div>
  )
}
