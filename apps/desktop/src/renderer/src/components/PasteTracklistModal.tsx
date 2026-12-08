import { useQuery } from '@tanstack/react-query'
import { Copy, Info, Search, X } from 'lucide-react'
import type React from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DjProgram } from '../../../shared/djProgram'
import type { CollectionTrack, PlaylistTrackRef, SourceNode } from '../../../shared/types'
import { SOURCE_PROGRAMS, sourceCollectionOptions } from '../lib/sourcePrograms'
import {
  absentLines,
  chosenTracks,
  type MatchLevel,
  matchTracklist,
  pickTrack,
  type ReviewRow,
  reviewRows,
  rowsTakenElsewhere,
  type SearchEntry,
  searchCollection,
  searchIndex,
  searchQuery,
  splitArtists,
} from '../lib/tracklistMatch'
import { parseTracklist, type TracklistLine } from '../lib/tracklistParse'
import { ModalShell } from './ModalShell'
import { Tooltip } from './Tooltip'
import { returnFocusTo } from './useFocusTrap'

interface Props {
  program: DjProgram
  node: SourceNode
  create: boolean
  onAdd: (tracks: PlaylistTrackRef[], newName: string | null) => void
  onClose: () => void
}

const DOT: Record<MatchLevel, string> = {
  found: 'bg-good',
  doubtful: 'bg-warn',
  similar: 'border border-fg-faint',
  absent: 'border border-dashed border-fg-faint',
}

const LEVELS = ['found', 'doubtful', 'similar', 'absent'] as const

const FILTER = 'press rounded-full px-2.5 py-0.5'
const FILTER_OFF = `${FILTER} text-fg-dim hover:bg-[var(--color-hover)] hover:text-fg`
const FILTER_ON = `${FILTER} bg-[var(--color-accent-soft)] text-fg`

function mixOf(title: string): string {
  return title.match(/[([]([^)\]]*)[)\]]\s*$/)?.[1] ?? ''
}

function Candidate({ line, track }: { line: string; track: CollectionTrack }): React.JSX.Element {
  const mix = mixOf(track.title)
  const differs = mix && mix !== mixOf(line)
  const head = differs ? track.title.slice(0, track.title.lastIndexOf(`(${mix})`)) : track.title
  return (
    <>
      {track.artist && `${track.artist} - `}
      {head}
      {differs && (
        <em
          data-testid="paste-tracklist-mix-diff"
          className="not-italic text-fg underline decoration-dotted decoration-fg-faint underline-offset-2"
        >
          ({mix})
        </em>
      )}
    </>
  )
}

function FindTrack({
  row,
  line,
  index,
  label,
  clearLabel,
  onPick,
  onClose,
}: {
  row: number
  line: TracklistLine
  index: SearchEntry[]
  label: string
  clearLabel: string
  onPick: (track: CollectionTrack) => void
  onClose: () => void
}): React.JSX.Element {
  const [query, setQuery] = useState(() => searchQuery(line))
  const [active, setActive] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [])
  const results = useMemo(() => searchCollection(query, index), [query, index])
  const listId = `paste-tracklist-results-${row}`
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const step = e.key === 'ArrowDown' ? 1 : -1
      setActive((a) => Math.min(Math.max(a + step, 0), Math.max(results.length - 1, 0)))
    } else if (e.key === 'Enter') {
      // Enter inside the dialog's form would submit it and add the playlist mid-search.
      e.preventDefault()
      if (results[active]) onPick(results[active])
    } else if (e.key === 'Escape') {
      // The app-wide Escape skips handled events, so this closes the search and not the dialog.
      e.preventDefault()
      onClose()
    }
  }
  return (
    <div data-control className="col-[-4/-1] mt-1.5">
      <div className="flex items-center gap-1.5 rounded-[7px] border border-[var(--color-accent)] bg-[var(--color-field)] px-2 py-1">
        <Search className="h-3 w-3 shrink-0 text-fg-faint" aria-hidden="true" />
        <input
          ref={input}
          data-testid={`paste-tracklist-query-${row}`}
          role="combobox"
          aria-label={label}
          aria-expanded={results.length > 0}
          aria-controls={listId}
          aria-activedescendant={results[active] ? `${listId}-${active}` : undefined}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setActive(0)
          }}
          onKeyDown={onKeyDown}
          spellCheck={false}
          className="min-w-0 flex-1 bg-transparent text-xs outline-none focus-visible:shadow-none"
        />
        {query && (
          <button
            type="button"
            data-testid={`paste-tracklist-query-clear-${row}`}
            aria-label={clearLabel}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setQuery('')
              setActive(0)
            }}
            className="press relative flex size-4 shrink-0 items-center justify-center rounded text-fg-faint after:absolute after:-inset-[3px] after:content-[''] hover:text-fg"
          >
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        )}
      </div>
      {results.length > 0 && (
        <div id={listId} role="listbox" aria-label={label} className="mt-1 grid gap-px">
          {results.map((track, j) => (
            <div key={track.contentId}>
              {/* biome-ignore lint/a11y/useKeyWithClickEvents: options are operated from the combobox input's keydown (arrows + Enter) via aria-activedescendant, not per-row */}
              {/* biome-ignore lint/a11y/useFocusableInteractive: options use virtual focus via aria-activedescendant, so they are intentionally not tab stops */}
              <div
                id={`${listId}-${j}`}
                role="option"
                aria-selected={j === active}
                data-testid={`paste-tracklist-result-${row}-${j}`}
                onMouseDown={(e) => e.preventDefault()}
                onMouseMove={() => setActive(j)}
                onClick={() => onPick(track)}
                className={`cursor-pointer truncate rounded-md px-2 py-0.5 text-xs ${j === active ? 'bg-[var(--color-accent-soft)] text-fg' : 'text-fg-dim'}`}
              >
                {track.artist && `${track.artist} - `}
                {track.title}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export function PasteTracklistModal({
  program,
  node,
  create,
  onAdd,
  onClose,
}: Props): React.JSX.Element {
  const { t: tr } = useTranslation()
  const [text, setText] = useState('')
  const [name, setName] = useState('')
  const [step, setStep] = useState<'paste' | 'review'>('paste')
  const [rows, setRows] = useState<ReviewRow[] | null>(null)
  const [filter, setFilter] = useState<'all' | MatchLevel>('all')
  const [finding, setFinding] = useState<number | null>(null)
  const [refocus, setRefocus] = useState<number | null>(null)
  const controls = useRef(new Map<number, HTMLElement>())
  useEffect(() => {
    if (refocus === null) return
    const next = [...controls.current]
      .filter(([j]) => j > refocus)
      .sort(([a], [b]) => a - b)[0]?.[1]
    returnFocusTo(controls.current.get(refocus) ?? next)
    setRefocus(null)
  }, [refocus])
  const parsed = useMemo(() => parseTracklist(text), [text])
  const collection = useQuery({
    ...sourceCollectionOptions(program),
    enabled: step === 'review',
  })
  const matches = useMemo(
    () => (collection.data ? matchTracklist(parsed.lines, collection.data) : null),
    [collection.data, parsed.lines],
  )
  const { repeats } = SOURCE_PROGRAMS[program]
  const review = rows ?? (matches ? reviewRows(matches, repeats) : null)
  const index = useMemo(
    () => (collection.data ? searchIndex(collection.data) : []),
    [collection.data],
  )
  const settled = collection.data !== undefined || collection.isError
  const chosen = useMemo(() => (review ? chosenTracks(review, repeats) : []), [review, repeats])
  const held = useMemo(
    () => (review && !repeats ? rowsTakenElsewhere(review) : []),
    [review, repeats],
  )
  const hasTimes = review?.some((row) => row.match.line.at) ?? false
  const playlistName = create ? name.trim() : node.name
  const canSearch = parsed.lines.length > 0 && playlistName !== ''

  const count = (level: MatchLevel): number =>
    review?.filter((row) => row.match.level === level).length ?? 0
  const control = (i: number) => (el: HTMLElement | null) => {
    if (el) controls.current.set(i, el)
    else controls.current.delete(i)
  }
  const showLevel = (level: 'all' | MatchLevel): void => {
    setFilter(level)
    setFinding(null)
  }
  const closeFind = (i: number): void => {
    setFinding(null)
    setRefocus(i)
  }
  const update = (i: number, patch: Partial<ReviewRow>): void => {
    if (!review) return
    const next = review.map((row, j) => (j === i ? { ...row, ...patch } : row))
    // A line another line now keeps the track of loses its tick for good, or it would come
    // back ticked by itself, and add its track, once that other line lets the track go.
    const taken = repeats ? [] : rowsTakenElsewhere(next)
    setRows(next.map((row, j) => (taken[j] && row.included ? { ...row, included: false } : row)))
  }
  const submit = (): void => {
    if (step === 'paste') {
      if (canSearch) setStep('review')
      return
    }
    if (chosen.length === 0) return
    onAdd(
      chosen.map((t) => ({ contentId: t.contentId, paths: t.path ? [t.path] : [] })),
      create ? playlistName : null,
    )
    onClose()
  }

  return (
    <ModalShell
      onClose={text.trim() ? () => {} : onClose}
      backdropTestId="paste-tracklist-backdrop"
      dialogTestId="paste-tracklist-dialog"
      labelledBy="paste-tracklist-title"
      className={`${step === 'paste' ? 'w-[560px]' : 'w-[760px]'} flex max-w-[calc(100vw-32px)] flex-col rounded-2xl border border-[var(--color-line-strong)] bg-[var(--color-panel)] p-6`}
      onSubmit={submit}
    >
      <div className="-mx-6 -mt-6 mb-4 border-b border-[var(--color-line)] px-6 pt-5 pb-3">
        <div className="flex items-center justify-between">
          <h2 id="paste-tracklist-title" className="text-base font-semibold">
            {create
              ? tr('pasteTracklist.titleNew')
              : tr('pasteTracklist.title', { name: node.name })}
          </h2>
          <button
            type="button"
            data-testid="paste-tracklist-close"
            onClick={onClose}
            aria-label={tr('common.close')}
            className="press flex h-7 w-7 items-center justify-center rounded-lg text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        {(step === 'paste' || collection.isError) && (
          <p data-testid="paste-tracklist-hint" className="mt-0.5 text-xs text-fg-dim">
            {step === 'paste' ? tr('pasteTracklist.hint') : tr('pasteTracklist.failed')}
          </p>
        )}
      </div>

      {step === 'paste' ? (
        <>
          <div
            data-testid="paste-tracklist-body"
            className="-mx-6 flex min-h-0 flex-1 flex-col overflow-y-auto px-6"
          >
            {create && (
              <label className="mb-3 block">
                <span className="mb-1 block text-label text-fg-dim">
                  {tr('pasteTracklist.name')}
                </span>
                <input
                  data-testid="paste-tracklist-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-lg border border-[var(--color-input-border)] bg-[var(--color-field)] px-3 py-2 text-sm outline-none focus:border-[var(--color-accent)]"
                />
              </label>
            )}
            <textarea
              data-testid="paste-tracklist-text"
              aria-label={tr('pasteTracklist.hint')}
              value={text}
              onChange={(e) => setText(e.target.value)}
              spellCheck={false}
              rows={12}
              className="w-full resize-y rounded-lg border border-[var(--color-input-border)] bg-[var(--color-field)] px-3 py-2 font-mono text-xs leading-relaxed outline-none focus:border-[var(--color-accent)]"
            />
          </div>
          <div className="mt-5 flex items-center gap-2">
            <span data-testid="paste-tracklist-count" className="mr-auto text-xs text-fg-dim">
              {tr('pasteTracklist.count', { count: parsed.lines.length })}
              {parsed.gaps > 0 && `, ${tr('pasteTracklist.gaps', { count: parsed.gaps })}`}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="press rounded-lg border border-[var(--color-line-strong)] px-4 py-2 text-sm font-medium hover:bg-[var(--color-hover)]"
            >
              {tr('common.cancel')}
            </button>
            <button
              type="submit"
              data-testid="paste-tracklist-search"
              disabled={!canSearch}
              className="press rounded-lg bg-[var(--color-accent)] px-4 py-2 text-sm font-medium text-[var(--color-on-accent)] hover:bg-[var(--color-accent-hover)] disabled:opacity-40"
            >
              {tr('pasteTracklist.search', { program: tr(`sources.${program}`) })}
            </button>
          </div>
        </>
      ) : (
        <>
          <div
            data-testid="paste-tracklist-body"
            className="-mx-6 flex min-h-0 flex-1 flex-col px-6"
          >
            {!settled ? (
              <p className="py-8 text-center text-sm text-fg-dim">{tr('pasteTracklist.loading')}</p>
            ) : (
              <>
                <div
                  data-testid="paste-tracklist-summary"
                  className="mb-2.5 flex flex-wrap items-center gap-x-1 gap-y-1 text-xs text-fg-dim"
                >
                  <button
                    type="button"
                    data-testid="paste-tracklist-filter-all"
                    aria-pressed={filter === 'all'}
                    onClick={() => showLevel('all')}
                    className={filter === 'all' ? FILTER_ON : FILTER_OFF}
                  >
                    {tr('pasteTracklist.total', { count: review?.length ?? 0 })}
                  </button>
                  {LEVELS.map((level) => (
                    <button
                      key={level}
                      type="button"
                      data-testid={`paste-tracklist-filter-${level}`}
                      aria-pressed={filter === level}
                      onClick={() => showLevel(level)}
                      className={filter === level ? FILTER_ON : FILTER_OFF}
                    >
                      <span className={`mr-1.5 inline-block size-2 rounded-full ${DOT[level]}`} />
                      {tr(`pasteTracklist.${level}`, { count: count(level) })}
                    </button>
                  ))}
                  {review && count('absent') > 0 && (
                    <button
                      type="button"
                      data-testid="paste-tracklist-copy-absent"
                      onClick={() =>
                        void window.api.copyText(absentLines(review.map((row) => row.match)))
                      }
                      aria-label={tr('pasteTracklist.copyAbsent')}
                      className="press flex size-4 shrink-0 items-center justify-center rounded text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg"
                    >
                      <Copy className="h-3 w-3" aria-hidden="true" />
                      <Tooltip label={tr('pasteTracklist.copyAbsent')} />
                    </button>
                  )}
                  <span
                    data-testid="paste-tracklist-rules"
                    role="note"
                    className="relative ml-auto flex h-5 w-5 items-center justify-center text-fg-dim after:absolute after:-inset-0.5 after:content-[''] hover:text-fg-muted"
                  >
                    <Info className="h-3 w-3" aria-hidden="true" />
                    <span className="sr-only">{tr('pasteTracklist.rules')}</span>
                    <Tooltip label={tr('pasteTracklist.rules')} />
                  </span>
                </div>
                <ul className="max-h-[440px] min-h-0 overflow-y-auto rounded-[10px] border border-[var(--color-line)] bg-[var(--color-field)]">
                  {review?.map((row, i) => {
                    const { match } = row
                    const level = match.level
                    if (filter !== 'all' && level !== filter) return null
                    return (
                      <li
                        // biome-ignore lint/suspicious/noArrayIndexKey: a row is its place in the pasted set, which never reorders, and a set can repeat the same line
                        key={`${i} ${match.line.raw}`}
                        data-testid={`paste-tracklist-row-${i}`}
                        className={`grid ${hasTimes ? 'grid-cols-[56px_8px_1fr_16px_16px]' : 'grid-cols-[8px_1fr_16px_16px]'} items-start gap-x-2.5 border-t border-[var(--color-line)] px-3 py-2 first:border-t-0${row.included ? '' : ' [&>*:not([data-control])]:opacity-45'}`}
                      >
                        {hasTimes && (
                          <span
                            data-testid={`paste-tracklist-at-${i}`}
                            className="font-mono text-label leading-[18px] text-fg-faint tabular-nums"
                          >
                            {match.line.at ?? ''}
                          </span>
                        )}
                        <span className={`mt-[5px] size-2 rounded-full ${DOT[level]}`} />
                        <div className="min-w-0">
                          <div className="truncate text-section">
                            {match.line.raw}
                            {match.line.suggested && (
                              <small className="ml-1.5 text-fg-faint">
                                {tr('pasteTracklist.suggestedMark')}
                              </small>
                            )}
                          </div>
                          {match.candidates.length === 0 ? null : match.candidates.length === 1 ? (
                            <div className="truncate text-xs text-fg-dim">
                              <Candidate line={match.line.title} track={match.candidates[0]} />
                              {level === 'similar' &&
                                splitArtists(match.line.artist).length > 0 && (
                                  <span className="text-fg-faint">
                                    {' '}
                                    · {tr('pasteTracklist.otherArtist')}
                                  </span>
                                )}
                            </div>
                          ) : (
                            <div className="mt-0.5 grid gap-0.5">
                              {match.candidates.map((c, j) => (
                                <label
                                  key={c.contentId}
                                  className="flex items-center gap-2 text-xs text-fg-dim"
                                >
                                  <input
                                    type="radio"
                                    data-testid={`paste-tracklist-pick-${i}-${j}`}
                                    name={`paste-tracklist-pick-${i}`}
                                    checked={row.picked === j}
                                    onChange={() => update(i, { picked: j })}
                                    className="accent-[var(--color-accent)]"
                                  />
                                  <span className="truncate">
                                    <Candidate line={match.line.title} track={c} />
                                  </span>
                                </label>
                              ))}
                            </div>
                          )}
                        </div>
                        {level === 'absent' ? (
                          <span />
                        ) : (
                          <input
                            type="checkbox"
                            data-control
                            data-testid={`paste-tracklist-include-${i}`}
                            checked={row.included}
                            disabled={held[i]}
                            onChange={(e) => update(i, { included: e.target.checked })}
                            aria-label={tr('pasteTracklist.include', { line: match.line.raw })}
                            className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-accent)] disabled:opacity-40"
                          />
                        )}
                        <button
                          type="button"
                          ref={control(i)}
                          data-control
                          data-testid={`paste-tracklist-find-${i}`}
                          aria-expanded={finding === i}
                          aria-label={tr('pasteTracklist.findLine', {
                            line: match.line.raw,
                            program: tr(`sources.${program}`),
                          })}
                          onClick={() => (finding === i ? closeFind(i) : setFinding(i))}
                          className="press mt-0.5 flex size-4 items-center justify-center rounded text-fg-muted hover:bg-[var(--color-hover)] hover:text-fg"
                        >
                          <Search className="h-3 w-3" aria-hidden="true" />
                          <Tooltip
                            label={tr('pasteTracklist.search', {
                              program: tr(`sources.${program}`),
                            })}
                          />
                        </button>
                        {finding === i && (
                          <FindTrack
                            row={i}
                            line={match.line}
                            index={index}
                            label={tr('pasteTracklist.search', {
                              program: tr(`sources.${program}`),
                            })}
                            clearLabel={tr('sidebar.search.clear')}
                            onPick={(track) => {
                              update(i, pickTrack(row, track))
                              closeFind(i)
                            }}
                            onClose={() => closeFind(i)}
                          />
                        )}
                      </li>
                    )
                  })}
                </ul>
              </>
            )}
          </div>
          <div className="mt-5 flex items-center justify-end gap-2">
            <button
              type="button"
              data-testid="paste-tracklist-back"
              onClick={() => {
                setRows(null)
                setFilter('all')
                setFinding(null)
                setStep('paste')
              }}
              className="press rounded-lg border border-[var(--color-line-strong)] px-4 py-2 text-sm font-medium hover:bg-[var(--color-hover)]"
            >
              {tr('pasteTracklist.back')}
            </button>
            <button
              type="submit"
              data-testid="paste-tracklist-add"
              disabled={!settled || chosen.length === 0}
              className="press rounded-lg bg-[var(--color-accent)] px-4 py-2 text-sm font-medium text-[var(--color-on-accent)] hover:bg-[var(--color-accent-hover)] disabled:opacity-40"
            >
              {tr('pasteTracklist.add', { count: chosen.length })}
            </button>
          </div>
        </>
      )}
    </ModalShell>
  )
}
