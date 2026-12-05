import { AudioWaveform, Clock, Pause, Play, Search, X } from 'lucide-react'
import type React from 'react'
import { useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { camelotOf, keyIn } from '../../../shared/camelot'
import { EMBEDDING_TOTAL_MB } from '../../../shared/embeddingAssets'
import type { PairSuggestion } from '../../../shared/matchingSuggestions'
import { keysFit, tempoNear } from '../../../shared/mixable'
import type { CollectionTrack } from '../../../shared/types'
import { useMaximizedSection } from '../hooks/useEditorSections'
import { useFocusAfterRemoval } from '../hooks/useFocusAfterRemoval'
import type { MixDecks as Mix } from '../hooks/useMixDecks'
import { lastInputWasKeyboard } from '../lib/inputModality'
import type { MatchingPartner } from '../lib/matchingPartners'
import { menuItems, menuStep } from '../lib/menuStep'
import { foldText } from '../lib/normalizeText'
import { useAppSettings } from '../lib/settingsContext'
import { PILL_TEXT } from './ListRow'
import { SuggestionActions, TrackLine } from './MatchingSuggestions'
import { MixDecks, MixQuantize } from './MixDecks'
import { SectionBody } from './SectionBody'
import { SectionHeader } from './SectionHeader'
import { MatchingIcon } from './SourceIcons'
import { Tooltip } from './Tooltip'

const RESULTS = 8
export const SIMILAR_SHOWN = 5

const STOP = '[data-matching-stop]'

// The rows sit in an overflow-hidden list that cuts the ring drawn outside them.
const INSET_RING = 'focus-visible:shadow-[inset_0_0_0_2px_var(--color-accent)]'

function MixButton({
  track,
  playing,
  onMix,
}: {
  track: CollectionTrack
  playing: boolean
  onMix: (track: CollectionTrack) => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const label = tr(playing ? 'editor.matchingMixStop' : 'editor.matchingMix')
  return (
    <button
      type="button"
      data-testid="matching-mix"
      data-playing={playing}
      tabIndex={-1}
      onClick={() => onMix(track)}
      aria-label={`${label} · ${track.title}`}
      className={`press relative flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${
        playing
          ? 'bg-[var(--color-accent)] text-[var(--color-on-accent)]'
          : 'text-fg-dim opacity-0 hover:bg-[var(--color-hover)] hover:text-fg focus-visible:opacity-100 group-focus-within/row:opacity-100 group-hover/row:opacity-100'
      }`}
    >
      {playing ? (
        <Pause size={13} fill="currentColor" aria-hidden="true" />
      ) : (
        <Play size={13} fill="currentColor" aria-hidden="true" />
      )}
      <Tooltip label={label} />
    </button>
  )
}

// Full screen the decks grow into the window's height, which the folding body's measured
// height would not let them.
function FullBody({ children }: { open: boolean; children: React.ReactNode }): React.JSX.Element {
  return <div className="flex min-h-0 flex-1 flex-col">{children}</div>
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

// Under the full-screen decks: what goes on B next. The search reaches any track in the
// library, the chips are the ones the section offers, the one on B marked; the arrows walk
// them and, while B plays, swap the one heard on the same beat.
function MixNext({
  collection,
  program,
  skip,
  offered,
  onB,
  playing,
  onLoad,
  onSwap,
  onSave,
}: {
  collection: readonly CollectionTrack[] | undefined
  program: string
  skip: ReadonlySet<string>
  offered: readonly { track: CollectionTrack; alike: boolean }[]
  onB: CollectionTrack | undefined
  playing: boolean
  onLoad: (track: CollectionTrack) => void
  onSwap: (track: CollectionTrack) => void
  onSave: (track: CollectionTrack) => void
}): React.JSX.Element {
  const { t: tr } = useTranslation()
  const { keyNotation } = useAppSettings()
  const [query, setQuery] = useState('')
  const results = useMemo(
    () => (collection ? searchCollection(collection, query, skip) : []),
    [query, collection, skip],
  )
  const resultsId = useId()
  const searchRef = useRef<HTMLDivElement>(null)
  const resultsRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const chipsRef = useRef<HTMLDivElement>(null)
  const label = tr('editor.matchingSearch', { program })
  function pick(track: CollectionTrack): void {
    setQuery('')
    onLoad(track)
    if (lastInputWasKeyboard()) inputRef.current?.focus()
  }
  const current = offered.findIndex(({ track }) => track.contentId === onB?.contentId)
  return (
    <div
      data-testid="mix-next"
      className="mt-4 flex h-12 shrink-0 items-center gap-3 border-t border-[var(--color-line)] pt-3"
    >
      <span className="shrink-0 text-xs font-semibold text-fg-dim">
        {tr('editor.matchingMixNext')}
      </span>
      <div ref={searchRef} className="relative w-56 shrink-0">
        <label className="flex h-7 items-center gap-2 rounded-md border border-[var(--color-input-border)] bg-[var(--color-field)] px-2 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--color-accent)]">
          <Search size={12} className="shrink-0 text-fg-faint" aria-hidden="true" />
          <input
            ref={inputRef}
            data-testid="mix-search"
            role="combobox"
            aria-autocomplete="list"
            aria-controls={results.length > 0 ? resultsId : undefined}
            aria-expanded={results.length > 0}
            aria-label={label}
            placeholder={label}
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
                pick(results[0])
                return
              }
              // The results open above the field, so ↑ reaches the nearest of them.
              if (e.key !== 'ArrowUp' || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return
              const items = menuItems(resultsRef.current, '[role="option"]')
              if (items.length === 0) return
              e.preventDefault()
              e.stopPropagation()
              items[items.length - 1].focus()
            }}
            onBlur={(e) => {
              if (!document.hasFocus()) return
              if (!searchRef.current?.contains(e.relatedTarget)) setQuery('')
            }}
            className="min-w-0 flex-1 bg-transparent text-xs text-fg outline-none focus-visible:shadow-none placeholder:text-fg-faint"
          />
        </label>
        {results.length > 0 && (
          <div
            ref={resultsRef}
            id={resultsId}
            role="listbox"
            aria-label={label}
            onKeyDown={(e) => {
              const items = menuItems(resultsRef.current, '[role="option"]')
              const at = items.indexOf(e.target as HTMLElement)
              const to =
                e.key === 'Escape' || (e.key === 'ArrowDown' && at === items.length - 1)
                  ? inputRef.current
                  : items[menuStep(e.key, at, items.length) ?? -1]
              if (!to) return
              e.preventDefault()
              e.stopPropagation()
              to.focus()
            }}
            className="animate-pop-flat absolute bottom-full left-0 z-20 mb-1.5 flex w-80 origin-bottom-left flex-col overflow-hidden rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-panel)] p-1 shadow-[var(--shadow-float)]"
          >
            {results.map((track) => (
              <button
                key={track.contentId}
                type="button"
                role="option"
                aria-selected={false}
                data-testid="mix-result"
                tabIndex={-1}
                onClick={() => pick(track)}
                className={`flex w-full min-w-0 flex-col rounded px-2 py-1 text-left hover:bg-[var(--color-hover)] ${INSET_RING}`}
              >
                <span className="truncate text-sm text-fg">{track.title}</span>
                <span className="truncate text-xs text-fg-dim">{track.artist}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrows belong to the chips inside, walked in one place */}
      <div
        ref={chipsRef}
        onKeyDown={(e) => {
          if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return
          const chips = menuItems(chipsRef.current, '[data-testid="mix-chip"]')
          const at = chips.indexOf(e.target as HTMLElement)
          const key =
            e.key === 'ArrowRight' ? 'ArrowDown' : e.key === 'ArrowLeft' ? 'ArrowUp' : e.key
          const to = menuStep(key, at, chips.length)
          if (at < 0 || to === null || to === at) return
          e.preventDefault()
          e.stopPropagation()
          chips[to].focus()
          chips[to].scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
          if (playing) onSwap(offered[to].track)
        }}
        className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto [scrollbar-width:none]"
      >
        {offered.map(({ track, alike }, index) => {
          const on = index === current
          return (
            <button
              key={track.contentId}
              type="button"
              data-testid="mix-chip"
              aria-pressed={on}
              tabIndex={index === Math.max(current, 0) ? 0 : -1}
              onClick={() => onLoad(track)}
              className={`press flex h-7 min-w-24 max-w-56 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs transition-colors motion-reduce:transition-none ${
                on
                  ? 'bg-[var(--color-accent-soft)] text-fg shadow-[inset_0_0_0_1px_var(--color-accent)]'
                  : 'bg-[var(--color-panel-2)] text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg'
              }`}
            >
              {alike ? (
                <AudioWaveform size={12} className="shrink-0 text-fg-faint" aria-hidden="true" />
              ) : (
                <MatchingIcon size={12} className="shrink-0 text-fg-faint" />
              )}
              <span className="min-w-0 truncate">{track.title}</span>
              {(track.key || track.bpm) && (
                <span className="shrink-0 tabular-nums text-fg-faint">
                  {[track.key && keyIn(track.key, keyNotation), track.bpm && Math.round(track.bpm)]
                    .filter(Boolean)
                    .join(' ')}
                </span>
              )}
            </button>
          )
        })}
      </div>
      <button
        type="button"
        data-testid="mix-match"
        aria-disabled={!onB || undefined}
        onClick={() => onB && onSave(onB)}
        className="press flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-[var(--color-accent)]/60 px-2.5 text-xs font-semibold text-[var(--color-accent)] transition-colors hover:bg-[var(--color-accent)] hover:text-[var(--color-on-accent)] aria-disabled:pointer-events-none aria-disabled:opacity-40 motion-reduce:transition-none"
      >
        <MatchingIcon size={12} />
        {tr('editor.matchingMixSave')}
      </button>
    </div>
  )
}

export function MatchingSection({
  partners,
  program,
  selfIds,
  collection,
  suggested = [],
  similar,
  seedKey,
  seedBpm,
  similarInvite = false,
  onEnableSimilar,
  onDismissSimilar,
  onShowSimilar,
  onLeave,
  mixPlayingId = null,
  onMix: mixTrack,
  mix,
  mixSeed,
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
  suggested?: readonly (PairSuggestion & { track: CollectionTrack })[]
  similar?: readonly CollectionTrack[]
  seedKey?: string
  seedBpm?: number
  similarInvite?: boolean
  onEnableSimilar?: () => void
  onDismissSimilar?: () => void
  onShowSimilar?: () => void
  // Set while a view opened from the section is open: Esc in the empty search leaves it, the
  // step after Esc from a row brought the focus back to the search.
  onLeave?: () => void
  mixPlayingId?: string | null
  onMix?: (track: CollectionTrack) => void
  // The mix the section opens full screen, against the track in the editor.
  mix?: Mix
  mixSeed?: CollectionTrack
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
  const { maximized } = useMaximizedSection()
  const full = maximized === 'matching' && mix !== undefined && mixSeed !== undefined
  const Body = full ? FullBody : SectionBody
  const [mixed, setMixed] = useState<CollectionTrack>()
  const onMix = mixTrack
    ? (track: CollectionTrack) => {
        setMixed(track)
        mixTrack(track)
      }
    : undefined
  const searchRef = useRef<HTMLDivElement>(null)
  const skip = useMemo(
    () =>
      new Set([...selfIds, ...partners.map((p) => p.contentId)].map((id) => id.normalize('NFC'))),
    [selfIds, partners],
  )
  // A suggested track is already one click away above; listed again it would take the place
  // of a sound-alike the DJ has not seen.
  const alike = useMemo(() => {
    const offered = new Set(suggested.map(({ track }) => track.contentId.normalize('NFC')))
    return (similar ?? [])
      .filter((t) => {
        const id = t.contentId.normalize('NFC')
        return !skip.has(id) && !offered.has(id)
      })
      .slice(0, SIMILAR_SHOWN)
  }, [similar, skip, suggested])
  const results = useMemo(
    () => (collection ? searchCollection(collection, query, skip) : []),
    [query, collection, skip],
  )
  // B takes any track but the editor's own: a partner already paired is worth hearing again.
  const selfSkip = useMemo(() => new Set(selfIds.map((id) => id.normalize('NFC'))), [selfIds])
  const offered = useMemo(
    () => [
      ...suggested.map(({ track }) => ({ track, alike: false })),
      ...alike.map((track) => ({ track, alike: true })),
    ],
    [suggested, alike],
  )
  const candidate = mixed ?? suggested[0]?.track ?? alike[0]
  const inputRef = useRef<HTMLInputElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const resultsRef = useRef<HTMLDivElement>(null)
  const resultsId = useId()
  const rowsOf = (kind: string) => menuItems(bodyRef.current, `[data-matching-stop="${kind}"]`)
  // A row gone from the keyboard hands the focus to the row of its kind that took its place,
  // the one before it, or the search.
  const handoff = useFocusAfterRemoval(
    [
      ...partners.map((p) => p.contentId),
      '|',
      ...suggested.map((s) => s.track.contentId),
      '|',
      ...alike.map((t) => t.contentId),
    ].join(' '),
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
  // partners, the suggestions and then the sound-alikes.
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
  function pickResult(track: CollectionTrack): void {
    setQuery('')
    onAdd(track)
    if (lastInputWasKeyboard()) inputRef.current?.focus()
  }
  return (
    <div
      data-testid="matching-section"
      className={
        full
          ? 'flex h-full flex-col pt-6'
          : 'mt-6 border-t border-[var(--color-line)] pt-6 compact:mt-3 compact:pt-3'
      }
    >
      <SectionHeader
        sectionId="matching"
        title={tr('editor.matchingTitle')}
        open={open}
        onToggle={onToggle}
        maximizable={mix !== undefined && mixSeed !== undefined}
        right={full && mix ? <MixQuantize mix={mix} /> : undefined}
      />
      <Body open={open || full}>
        {full && mix && mixSeed ? (
          <MixDecks
            seed={mixSeed}
            candidate={candidate}
            mix={mix}
            next={
              <MixNext
                collection={collection}
                program={program}
                skip={selfSkip}
                offered={offered}
                onB={mix.b.track ?? candidate}
                playing={mixPlayingId !== null}
                onLoad={setMixed}
                onSwap={(track) => onMix?.(track)}
                onSave={(track) => {
                  setMixed(track)
                  onAdd(track)
                }}
              />
            }
          />
        ) : (
          <>
            {/* biome-ignore lint/a11y/noStaticElementInteractions: the keys belong to the rows inside, walked in one place */}
            <div ref={bodyRef} onKeyDown={onStopKeyDown} onFocus={handoff.forget}>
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
                  className="press relative mt-4 flex items-center gap-2 rounded-md border border-[var(--color-input-border)] bg-[var(--color-field)] px-2.5 py-1 text-sm text-fg hover:bg-[var(--color-hover)] aria-disabled:opacity-40 aria-disabled:hover:bg-[var(--color-field)]"
                >
                  <MatchingIcon size={14} className="shrink-0 text-[var(--color-accent)]" />
                  {tr('editor.matchingPairSelection')}
                  {pairSelection.paired && <Tooltip label={tr('editor.matchingPairedAll')} />}
                </button>
              )}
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
                        className={`press flex min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left ${INSET_RING}`}
                      >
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
                        {onMix && (
                          <MixButton
                            track={s.track}
                            playing={mixPlayingId === s.track.contentId}
                            onMix={onMix}
                          />
                        )}
                        <SuggestionActions
                          times={s.times}
                          names={s.track.title}
                          walked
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
              {similarInvite ? (
                <div
                  data-testid="matching-similar-invite"
                  className="mt-4 flex items-center gap-3 rounded-lg border border-dashed border-[var(--color-accent)]/45 px-3 py-2"
                >
                  <AudioWaveform
                    size={14}
                    className="shrink-0 text-[var(--color-accent)]"
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-fg">
                      {tr('editor.matchingSimilar')}
                    </span>
                    <span className="block truncate text-xs text-fg-dim">
                      {tr('editor.matchingSimilarSize', { mb: EMBEDDING_TOTAL_MB })}
                    </span>
                  </span>
                  <button
                    type="button"
                    data-testid="matching-similar-enable"
                    data-matching-stop="invite"
                    tabIndex={-1}
                    onClick={() => {
                      onEnableSimilar?.()
                      if (lastInputWasKeyboard()) inputRef.current?.focus()
                    }}
                    className={`press shrink-0 rounded-md border border-[var(--color-accent)]/60 px-2 py-1 text-xs text-[var(--color-accent)] hover:bg-[var(--color-hover)] ${INSET_RING}`}
                  >
                    {tr('editor.matchingSimilarEnable')}
                  </button>
                  <button
                    type="button"
                    data-testid="matching-similar-dismiss"
                    data-matching-stop="invite"
                    tabIndex={-1}
                    onClick={() => {
                      onDismissSimilar?.()
                      if (lastInputWasKeyboard()) inputRef.current?.focus()
                    }}
                    aria-label={tr('sources.matchingDismiss')}
                    className={`press relative flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-fg-dim hover:bg-[var(--color-hover)] hover:text-fg ${INSET_RING}`}
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                    <Tooltip label={tr('sources.matchingDismiss')} />
                  </button>
                </div>
              ) : (
                alike.length > 0 && (
                  <div data-testid="matching-similar" className="mt-4 flex flex-col">
                    <h4 className="py-1 text-xs font-medium text-fg-dim">
                      {tr('editor.matchingSimilar')}
                    </h4>
                    <div className="flex flex-col gap-0.5 pt-1">
                      {alike.map((track) => {
                        const fits = keysFit(track.key, seedKey)
                        const near = tempoNear(track.bpm, seedBpm)
                        return (
                          <div
                            key={track.contentId}
                            data-matching-row
                            className="group/row flex items-center gap-2.5 rounded-lg py-1.5 pr-1.5 pl-3 hover:bg-[var(--color-hover)]/85"
                          >
                            <span className="min-w-0 flex-1">
                              <TrackLine track={track} />
                            </span>
                            {/* 40px holds the widest key either notation writes (G#m, 36px) and the
                            Open Key or ♯/♭ spellings a tag can carry as is (12m, G♯m), so rows
                            with and without a key keep their tempo in one column. Only a free-text
                            tag is cut, and its tooltip reads it whole. */}
                            <span className="flex w-10 shrink-0 justify-end">
                              {track.key && (
                                <span
                                  data-testid="matching-similar-key"
                                  data-fits={fits}
                                  className={`max-w-10 truncate rounded px-[5px] ring-1 ring-inset ${PILL_TEXT} ${
                                    fits
                                      ? 'text-[var(--color-accent)] ring-[var(--color-accent)]/60'
                                      : 'text-fg-dim ring-[var(--color-line-strong)]'
                                  }`}
                                >
                                  {camelotOf(track.key) === null && (
                                    <Tooltip label={track.key} align="end" scope="dot" />
                                  )}
                                  {keyIn(track.key, keyNotation)}
                                </span>
                              )}
                            </span>
                            <span
                              data-testid="matching-similar-bpm"
                              data-near={near}
                              className={`w-[26px] shrink-0 text-right text-xs tabular-nums ${
                                near ? 'text-fg-dim' : 'text-fg-faint'
                              }`}
                            >
                              {track.bpm ? Math.round(track.bpm) : ''}
                            </span>
                            {onMix && (
                              <MixButton
                                track={track}
                                playing={mixPlayingId === track.contentId}
                                onMix={onMix}
                              />
                            )}
                            <button
                              type="button"
                              data-testid="matching-similar-match"
                              data-matching-stop="similar"
                              tabIndex={-1}
                              onClick={(e) => {
                                markLeaving(e.currentTarget)
                                onAdd(track)
                              }}
                              aria-label={`${tr('trackList.context.matching')} · ${track.title}`}
                              className="press relative ml-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-transparent text-[var(--color-accent)] group-hover/row:border-[var(--color-accent)]/60 hover:bg-[var(--color-accent)] hover:text-[var(--color-on-accent)] focus-visible:border-[var(--color-accent)]/60"
                            >
                              <MatchingIcon size={15} />
                              <Tooltip label={tr('trackList.context.matching')} />
                            </button>
                          </div>
                        )
                      })}
                    </div>
                    {onShowSimilar && (
                      <button
                        type="button"
                        data-testid="matching-similar-more"
                        data-matching-stop="more"
                        tabIndex={-1}
                        onClick={onShowSimilar}
                        className={`press self-start rounded px-3 py-0.5 text-xs text-fg-dim hover:text-fg ${INSET_RING}`}
                      >
                        {tr('sources.matchingMore')}
                      </button>
                    )}
                  </div>
                )
              )}
              <div ref={searchRef} className="mt-3 flex flex-col gap-1.5">
                <label className="flex items-center gap-2 rounded-md border border-[var(--color-input-border)] bg-[var(--color-field)] px-2.5 py-1.5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--color-accent)]">
                  <Search size={14} className="shrink-0 text-fg-faint" aria-hidden="true" />
                  <input
                    ref={inputRef}
                    data-testid="matching-search"
                    role="combobox"
                    aria-autocomplete="list"
                    aria-controls={results.length > 0 ? resultsId : undefined}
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
          </>
        )}
      </Body>
    </div>
  )
}
