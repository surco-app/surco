import { Search, X } from 'lucide-react'
import type React from 'react'
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { keyIn } from '../../../shared/camelot'
import type { CollectionTrack } from '../../../shared/types'
import type { MatchingPartner } from '../lib/matchingPartners'
import { menuItems, menuStep } from '../lib/menuStep'
import { foldText } from '../lib/normalizeText'
import { useAppSettings } from '../lib/settingsContext'
import { PILL_TEXT } from './ListRow'
import { SectionBody } from './SectionBody'
import { SectionHeader } from './SectionHeader'
import { MatchingIcon } from './SourceIcons'
import { Tooltip } from './Tooltip'

const RESULTS = 8

const STOP = '[data-matching-stop]'

// The rows sit in an overflow-hidden list that cuts the ring drawn outside them.
const INSET_RING = 'focus-visible:shadow-[inset_0_0_0_2px_var(--color-accent)]'

function searchCollection(
  collection: readonly CollectionTrack[],
  query: string,
  skip: ReadonlySet<string>,
): CollectionTrack[] {
  const words = foldText(query).split(' ').filter(Boolean)
  if (words.length === 0) return []
  const found: CollectionTrack[] = []
  for (const track of collection) {
    if (track.path === null || skip.has(track.contentId)) continue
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
  selfId,
  collection,
  suggested = [],
  onPick,
  onRemove,
  onAdd,
  open,
  onToggle,
}: {
  partners: MatchingPartner[]
  program: string
  selfId: string
  collection: readonly CollectionTrack[] | undefined
  suggested?: readonly { track: CollectionTrack; times: number }[]
  onPick: (partner: MatchingPartner) => void
  onRemove: (partner: MatchingPartner) => void
  onAdd: (track: CollectionTrack) => void
  open: boolean
  onToggle: () => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const { keyNotation } = useAppSettings()
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLDivElement>(null)
  const skip = useMemo(
    () => new Set([selfId, ...partners.map((p) => p.contentId)]),
    [selfId, partners],
  )
  const results = useMemo(
    () => (collection ? searchCollection(collection, query, skip) : []),
    [query, collection, skip],
  )
  const inputRef = useRef<HTMLInputElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const resultsRef = useRef<HTMLDivElement>(null)
  const resultsId = useId()
  // The row an action is about to take away: once it is gone the focus goes to the row of
  // its kind that took its place, the one before it, or the search, rather than to the page,
  // where the next key would reach the app's shortcuts instead of the section.
  const leaving = useRef<{ el: HTMLElement; kind: string; index: number } | null>(null)
  useLayoutEffect(() => {
    const gone = leaving.current
    if (!gone || gone.el.isConnected) return
    leaving.current = null
    const at = document.activeElement
    if (at && at !== document.body) return
    const rows = menuItems(bodyRef.current, `[data-matching-stop="${gone.kind}"]`)
    ;(rows[gone.index] ?? rows[gone.index - 1] ?? inputRef.current)?.focus()
  })
  function markLeaving(from: HTMLElement): void {
    const el = from.closest('[data-matching-row]')?.querySelector<HTMLElement>(STOP)
    const kind = el?.dataset.matchingStop
    if (!el || !kind) return
    const index = menuItems(bodyRef.current, `[data-matching-stop="${kind}"]`).indexOf(el)
    leaving.current = { el, kind, index }
  }
  // The search is the section's one Tab stop, as each field of the editor is; what it lists
  // is walked with the arrows from it: the results while something is typed, otherwise the
  // partners and then the suggestions.
  function stops(): HTMLElement[] {
    return menuItems(query === '' ? bodyRef.current : resultsRef.current, STOP)
  }
  function onStopKeyDown(e: React.KeyboardEvent<HTMLElement>): void {
    const stop = e.target as HTMLElement
    if (!stop.matches(STOP)) return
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
  function pickResult(track: CollectionTrack): void {
    setQuery('')
    onAdd(track)
    inputRef.current?.focus()
  }
  return (
    <div
      data-testid="matching-section"
      className="mt-6 border-t border-[var(--color-line)] pt-6 compact:mt-3 compact:pt-3"
    >
      <SectionHeader
        sectionId="matching"
        title={tr('editor.matchingTitle')}
        open={open}
        onToggle={onToggle}
        summary={partners.length > 0 ? String(partners.length) : undefined}
      />
      <SectionBody open={open}>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the keys belong to the rows inside, walked in one place */}
        <div ref={bodyRef} onKeyDown={onStopKeyDown}>
          {partners.length > 0 && (
            <ul className="mt-4 flex flex-col gap-px overflow-hidden rounded-lg bg-[var(--color-line)]">
              {partners.map((p) => (
                <li
                  key={p.contentId}
                  data-matching-row
                  className="group flex items-center bg-[var(--color-panel)] hover:bg-[var(--color-hover)]"
                >
                  <button
                    type="button"
                    data-testid="matching-partner"
                    data-matching-stop="partner"
                    tabIndex={-1}
                    onClick={() => onPick(p)}
                    onKeyDown={(e) => {
                      if (e.key !== 'Delete' && e.key !== 'Backspace') return
                      e.preventDefault()
                      e.stopPropagation()
                      markLeaving(e.currentTarget)
                      onRemove(p)
                    }}
                    className={`press flex min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left ${INSET_RING}`}
                  >
                    <MatchingIcon size={14} className="shrink-0 text-[var(--color-accent)]" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-fg">{p.title}</span>
                      <span className="block truncate text-xs text-fg-dim">{p.artist}</span>
                    </span>
                    {p.key && (
                      <span
                        data-testid="matching-partner-key"
                        className={`max-w-[5.5rem] shrink-0 truncate rounded px-[5px] text-fg-dim ring-1 ring-[var(--color-line-strong)] ring-inset ${PILL_TEXT}`}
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
                    className="press relative mr-2 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-fg-dim opacity-0 hover:bg-[var(--color-hover)] hover:text-fg focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                    <Tooltip label={tr('editor.matchingRemove')} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {suggested.length > 0 && (
            <div className="mt-4 flex flex-col gap-1.5">
              <p className="text-xs text-fg-dim">{tr('editor.matchingPlayedWith')}</p>
              {suggested.map(({ track, times }) => (
                <div
                  key={track.contentId}
                  data-testid="matching-suggested"
                  data-matching-row
                  className="flex items-center gap-3 rounded-lg border border-dashed border-[var(--color-accent)]/45 px-3 py-2"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-fg">{track.title}</span>
                    <span className="block truncate text-xs text-fg-dim">
                      {track.artist} · {tr('editor.matchingTimesShort', { count: times })}
                    </span>
                  </span>
                  <button
                    type="button"
                    data-testid="matching-suggested-match"
                    data-matching-stop="suggested"
                    tabIndex={-1}
                    onClick={(e) => {
                      markLeaving(e.currentTarget)
                      onAdd(track)
                    }}
                    className="press shrink-0 rounded-md border border-[var(--color-accent)]/60 px-2 py-1 text-xs text-[var(--color-accent)] hover:bg-[var(--color-hover)]"
                  >
                    {tr('trackList.context.matching')}
                  </button>
                </div>
              ))}
            </div>
          )}
          <div ref={searchRef} className="mt-3 flex flex-col gap-1.5">
            <label className="flex items-center gap-2 rounded-md border border-[var(--color-input-border)] bg-[var(--color-field)] px-2.5 py-1.5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--color-accent)]">
              <Search size={14} className="shrink-0 text-fg-faint" aria-hidden="true" />
              <input
                ref={inputRef}
                data-testid="matching-search"
                role="combobox"
                aria-autocomplete="list"
                aria-controls={resultsId}
                aria-expanded={results.length > 0}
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
                // ⌘Tab to another app blurs the field too, and the DJ comes back to the
                // search they left, as a macOS search field keeps it.
                onBlur={(e) => {
                  if (!document.hasFocus()) return
                  if (!searchRef.current?.contains(e.relatedTarget)) setQuery('')
                }}
                className="min-w-0 flex-1 bg-transparent text-sm text-fg outline-none focus-visible:shadow-none placeholder:text-fg-faint"
              />
            </label>
            {results.length > 0 && (
              <div
                ref={resultsRef}
                id={resultsId}
                role="listbox"
                aria-label={tr('editor.matchingSearch', { program })}
                className="flex flex-col overflow-hidden rounded-lg border border-[var(--color-line)]"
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
                    className={`press flex w-full min-w-0 flex-col px-3 py-1.5 text-left hover:bg-[var(--color-hover)] ${INSET_RING}`}
                  >
                    <span className="truncate text-sm text-fg">{track.title}</span>
                    <span className="truncate text-xs text-fg-dim">{track.artist}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </SectionBody>
    </div>
  )
}
